import { afterAll, describe, expect, it } from "vitest";
import type Stripe from "stripe";
import { getPassState, getSubscriptionStatusForUser, prisma } from "@meta-geo/db";
import { createPassCheckout, isPayPayAvailable, rememberPassCheckout, resolvePendingPass, settlePassSession } from "../src/paypayPass.js";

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
    await createPassCheckout(stripe, { userId: "u", customerId: "cus", plan: "platinum", successUrl: "s", cancelUrl: "c" });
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
});
