import { afterAll, describe, expect, it } from "vitest";
import type Stripe from "stripe";
import { getPassState, getSubscriptionStatusForUser, prisma } from "@meta-geo/db";
import { claimGuestPass, createGuestCheckout, createPassCheckout, isPayPayAvailable, rememberPassCheckout, resolvePendingPass, settlePassSession } from "../src/paypayPass.js";
import { handlePassEvent } from "../src/subscriptionApi.js";

/** PayPay の1か月分(実DB + 偽の Stripe)。 */
const RUN = Date.now();
const ids: string[] = [];
async function user(n: string) {
  const u = await prisma.user.create({ data: { displayName: "PP", email: `pp-${RUN}-${n}@test.invalid` } });
  ids.push(u.id);
  return u.id;
}
afterAll(async () => {
  await prisma.planPass.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
});
const session = (userId: string, over: object = {}) =>
  ({ id: `cs_test_${RUN}_${userId}`, mode: "payment", status: "complete", payment_status: "paid", amount_total: 1380, payment_intent: `pi_${RUN}_${userId}`, metadata: { kind: "planPass", userId, plan: "gold" }, ...over }) as unknown as Stripe.Checkout.Session;

describe("PayPay の決済", () => {
  it("買い切り用のアカウントの通知で付き、全額返金で取り消す", async () => {
    const u = await user("hook");
    const ev = (type: string, object: object) => ({ type, data: { object } }) as unknown as Stripe.Event;
    await handlePassEvent(ev("checkout.session.completed", session(u)));
    expect((await getPassState(u))?.plan).toBe("gold");
    await handlePassEvent(ev("charge.refunded", { refunded: false, payment_intent: `pi_${RUN}_${u}` }));
    expect(await getPassState(u)).not.toBeNull();
    await handlePassEvent(ev("charge.refunded", { refunded: true, payment_intent: `pi_${RUN}_${u}` }));
    expect(await getPassState(u)).toBeNull();
  });
  it("支払いが済んでいて、買い切りの決済のときだけ付ける", async () => {
    const u = await user("a");
    expect(await settlePassSession(session(u, { payment_status: "unpaid" }))).toBe(false);
    expect(await settlePassSession(session(u, { metadata: {} }))).toBe(false);
    expect(await settlePassSession(session(u, { mode: "subscription" }))).toBe(false);
    expect(await getPassState(u)).toBeNull();
    expect(await settlePassSession(session(u))).toBe(true);
    expect(await settlePassSession(session(u))).toBe(true);
    expect(await getSubscriptionStatusForUser(u)).toMatchObject({ active: true, plan: "gold", status: "pass" });
    expect(await prisma.planPass.count({ where: { userId: u } })).toBe(1);
  });
  it("元の画面へ戻れなかった人も、次に状態を見たときに会員になる", async () => {
    const u = await user("b");
    let paid = false;
    let calls = 0;
    const stripe = {
      checkout: { sessions: { retrieve: async () => (calls++, session(u, paid ? {} : { payment_status: "unpaid", status: "open" })) } },
    } as unknown as Stripe;
    rememberPassCheckout(u, "cs_x");
    await resolvePendingPass(stripe, u, 10_000);
    expect(await getPassState(u)).toBeNull();
    paid = true;
    await resolvePendingPass(stripe, u, 11_000); // 続けては問い合わせない
    expect(calls).toBe(1);
    await resolvePendingPass(stripe, u, 20_000);
    expect((await getPassState(u))?.plan).toBe("gold");
    await resolvePendingPass(stripe, u, 40_000); // 反映したら終わり
    expect(calls).toBe(2);
  });
  it("PayPay だけの1回払いで、税込みの額・自動更新なしの断りを付けて決済を作る", async () => {
    let got: [Stripe.Checkout.SessionCreateParams, Stripe.RequestOptions] | null = null;
    const stripe = { checkout: { sessions: { create: async (...a: typeof got & object) => ((got = a), { id: "cs_1", url: "u" }) } } } as unknown as Stripe;
    await createPassCheckout(stripe, { userId: "u", email: "a@test.invalid", plan: "platinum", successUrl: "s", cancelUrl: "c" });
    const [p, o] = got!;
    expect(p).toMatchObject({ mode: "payment", payment_method_types: ["paypay"], line_items: [{ quantity: 1, price_data: { currency: "jpy", unit_amount: 1890 } }] });
    expect(p.custom_text).toMatchObject({ submit: { message: expect.stringContaining("自動では更新されません") } });
    expect(o.apiVersion).toBeTruthy();
  });
  it("Stripe の設定で使える状態のときだけ、使えると答える", async () => {
    const stripe = (list: () => unknown) => ({ paymentMethodConfigurations: { list: async () => list() } }) as unknown as Stripe;
    expect(await isPayPayAvailable(stripe(() => ({ data: [{ active: true, paypay: { available: false } }] })), 0)).toBe(false);
    expect(await isPayPayAvailable(stripe(() => ({ data: [{ active: true, paypay: { available: true } }] })), 11 * 60_000)).toBe(true);
    expect(await isPayPayAvailable(stripe(() => { throw new Error("x"); }), 30 * 60_000)).toBe(false);
  });
  it("ログインなしの決済は、PayPay が使えるときだけ PayPay を足し、持ち主を持たない", async () => {
    let got: Stripe.Checkout.SessionCreateParams | null = null;
    const stripe = { checkout: { sessions: { create: async (p: Stripe.Checkout.SessionCreateParams) => ((got = p), { id: "cs_1", url: "u" }) } } } as unknown as Stripe;
    await createGuestCheckout(stripe, { plan: "gold", paypay: false, successUrl: "s", cancelUrl: "c" });
    expect(got!).toMatchObject({ mode: "payment", payment_method_types: ["card"], metadata: { kind: "guestPlanPass", plan: "gold" }, line_items: [{ price_data: { unit_amount: 1380 } }] });
    expect(got!.metadata).not.toHaveProperty("userId");
    await createGuestCheckout(stripe, { plan: "gold", paypay: true, successUrl: "s", cancelUrl: "c" });
    expect(got!.payment_method_types).toEqual(["card", "paypay"]);
  });
  it("ログインせずに買った1か月分は、支払い済み・未返金のときに、最初に受け取った1人だけに付く", async () => {
    const [a, b] = [await user("g1"), await user("g2")];
    const guest = (over: object = {}) =>
      ({ checkout: { sessions: { retrieve: async () => session("guest", { metadata: { kind: "guestPlanPass", plan: "gold" }, payment_intent: { id: `pi_${RUN}_guest`, latest_charge: { refunded: false } }, ...over }) } } }) as unknown as Stripe;
    expect(await claimGuestPass(guest({ payment_status: "unpaid", status: "open" }), a, "cs_g")).toBe("unpaid");
    expect(await claimGuestPass(guest({ payment_intent: { id: "pi_r", latest_charge: { refunded: true } } }), a, "cs_g")).toBe("refunded");
    // ログインして買った決済の番号では受け取れない。
    expect(await claimGuestPass(guest({ metadata: { kind: "planPass", userId: b, plan: "gold" } }), a, "cs_g")).toBe("invalid");
    expect(await getPassState(a)).toBeNull();
    // 持ち主のいない決済は、Webhook だけでは誰にも付かない。
    expect(await settlePassSession(session("guest", { metadata: { kind: "guestPlanPass", plan: "gold" } }))).toBe(false);
    expect(await claimGuestPass(guest(), a, "cs_g")).toBe("ok");
    expect(await claimGuestPass(guest(), a, "cs_g")).toBe("ok");
    expect(await claimGuestPass(guest(), b, "cs_g")).toBe("claimed");
    expect((await getPassState(a))?.plan).toBe("gold");
    expect(await getPassState(b)).toBeNull();
    expect(await prisma.planPass.count({ where: { userId: a } })).toBe(1);
  });
  it("通信の失敗は「無効」にしない(後でもう一度受け取れるようにする)", async () => {
    const fail = (type: string) => ({ checkout: { sessions: { retrieve: async () => { throw Object.assign(new Error("x"), { type }); } } } }) as unknown as Stripe;
    expect(await claimGuestPass(fail("StripeInvalidRequestError"), "u", "cs_x")).toBe("invalid");
    await expect(claimGuestPass(fail("StripeConnectionError"), "u", "cs_x")).rejects.toThrow();
  });
});
