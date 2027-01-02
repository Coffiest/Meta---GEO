import type Stripe from "stripe";
import { grantPlanPass, parsePlan, PLAN_LABEL_JA, PLAN_PRICE_JPY, prisma, type PlanId } from "@meta-geo/db";

/**
 * PayPay で買う、1か月分の買い切り(自動更新なし。オーナー指示 2026-12-26)。
 * PayPay は Stripe の定期課金に使えないので、1回払いの決済として作り、期間は自分の DB(PlanPass)に持つ。
 */

/** PayPay を扱える API の版。ほかの処理の版は変えずに、PayPay の呼び出しだけに付ける。 */
const PAYPAY_API: Stripe.RequestOptions = { apiVersion: "2026-12-16.endive" };

const KIND = "planPass";
const AVAILABLE_TTL_MS = 10 * 60_000;
let available: { value: boolean; at: number } | null = null;

/** Stripe で PayPay が使えるようになっているか(審査が通り、設定がオン)。使えない間は、画面にボタンを出さない。 */
export async function isPayPayAvailable(stripe: Stripe, now = Date.now()): Promise<boolean> {
  if (available && now - available.at < AVAILABLE_TTL_MS) return available.value;
  let value = false;
  try {
    const list = await stripe.paymentMethodConfigurations.list({ limit: 20 }, PAYPAY_API);
    // いまの SDK の型には paypay がまだ無い。
    value = list.data.some((c) => c.active && (c as { paypay?: { available?: boolean } }).paypay?.available === true);
  } catch (err) {
    console.error("[paypayPass] availability check failed:", err);
  }
  available = { value, at: now };
  return value;
}

export async function createPassCheckout(
  stripe: Stripe,
  p: { userId: string; email: string | null; plan: PlanId; successUrl: string; cancelUrl: string },
): Promise<Stripe.Checkout.Session> {
  return stripe.checkout.sessions.create(
    {
      mode: "payment",
      ...(p.email ? { customer_email: p.email } : {}),
      locale: "ja",
      // @ts-expect-error いまの SDK の型には paypay がまだ無い(API は受け付ける)。
      payment_method_types: ["paypay"],
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "jpy",
            unit_amount: PLAN_PRICE_JPY[p.plan],
            product_data: { name: `Poker ART ${PLAN_LABEL_JA[p.plan]}(1か月分)` },
          },
        },
      ],
      custom_text: { submit: { message: "1か月分の買い切りです。自動では更新されません。" } },
      metadata: { kind: KIND, userId: p.userId, plan: p.plan },
      payment_intent_data: { metadata: { kind: KIND, userId: p.userId, plan: p.plan } },
      success_url: p.successUrl,
      cancel_url: p.cancelUrl,
    },
    PAYPAY_API,
  );
}

const GUEST_KIND = "guestPlanPass";

/**
 * ログインしていない人の、1か月分の買い切り(オーナー指示 2026-12-31。PayPay の審査は「ログイン不要で決済画面に
 * 進めること」を求める)。支払いの後に登録・ログインすると、`claimGuestPass` でその人に付く。
 * 自動更新は付けない(登録しないままの人に、請求だけが続くのを防ぐ)。
 */
export async function createGuestCheckout(
  stripe: Stripe,
  p: { plan: PlanId; paypay: boolean; successUrl: string; cancelUrl: string },
): Promise<Stripe.Checkout.Session> {
  return stripe.checkout.sessions.create(
    {
      mode: "payment",
      locale: "ja",
      // @ts-expect-error いまの SDK の型には paypay がまだ無い(API は受け付ける)。
      payment_method_types: p.paypay ? ["card", "paypay"] : ["card"],
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "jpy",
            unit_amount: PLAN_PRICE_JPY[p.plan],
            product_data: { name: `Poker ART ${PLAN_LABEL_JA[p.plan]}(1か月分)` },
          },
        },
      ],
      custom_text: {
        submit: { message: "1か月分の買い切りです。自動では更新されません。お支払いのあと、登録またはログインすると使えます。" },
      },
      metadata: { kind: GUEST_KIND, plan: p.plan },
      payment_intent_data: { metadata: { kind: GUEST_KIND, plan: p.plan } },
      success_url: p.successUrl,
      cancel_url: p.cancelUrl,
    },
    PAYPAY_API,
  );
}

export type ClaimResult = "ok" | "unpaid" | "invalid" | "refunded" | "claimed";

/** ログインせずに買った1か月分を、ログインした人に付ける。1つの決済は1人にしか付かない。 */
export async function claimGuestPass(stripe: Stripe, userId: string, sessionId: string): Promise<ClaimResult> {
  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ["payment_intent.latest_charge"] });
  } catch (err) {
    // 無い決済だけを「無効」にする。通信の失敗などは投げ直し、画面が後でもう一度試せるようにする。
    if ((err as { type?: string }).type === "StripeInvalidRequestError") return "invalid";
    throw err;
  }
  const plan = parsePlan(session.metadata?.["plan"]);
  if (session.mode !== "payment" || session.metadata?.["kind"] !== GUEST_KIND || !plan) return "invalid";
  if (session.payment_status !== "paid") return session.status === "expired" ? "invalid" : "unpaid";
  const intent = typeof session.payment_intent === "object" ? session.payment_intent : null;
  const charge = intent && typeof intent.latest_charge === "object" ? intent.latest_charge : null;
  // 返金の後も決済の状態は「支払い済み」のままなので、請求のほうで確かめる。
  if (charge?.refunded) return "refunded";
  await grantPlanPass({
    userId,
    plan,
    amountJpy: session.amount_total ?? PLAN_PRICE_JPY[plan],
    stripeSessionId: session.id,
    stripePaymentIntentId: intent?.id ?? (typeof session.payment_intent === "string" ? session.payment_intent : null),
  });
  const pass = await prisma.planPass.findUnique({ where: { stripeSessionId: session.id }, select: { userId: true } });
  return pass?.userId === userId ? "ok" : "claimed";
}

/** 支払いの済んだ買い切りの決済なら、1か月分を付けて true。何度呼んでも1回分にしかならない。 */
export async function settlePassSession(session: Stripe.Checkout.Session): Promise<boolean> {
  if (session.mode !== "payment" || session.metadata?.["kind"] !== KIND || session.payment_status !== "paid") return false;
  const plan = parsePlan(session.metadata["plan"]);
  const userId = session.metadata["userId"];
  if (!plan || !userId) return false;
  await grantPlanPass({
    userId,
    plan,
    amountJpy: session.amount_total ?? PLAN_PRICE_JPY[plan],
    stripeSessionId: session.id,
    stripePaymentIntentId: typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id ?? null,
  });
  return true;
}

/**
 * 決済へ進んだまま、結果の届いていない人。PayPay のアプリから元の画面へ戻れなかったときも、
 * アプリを開き直せば会員になるように、状態を見るたびに確かめる。
 */
const CHECK_INTERVAL_MS = 5_000;
const pending = new Map<string, { sessionId: string; checkedAt: number }>();
export const rememberPassCheckout = (userId: string, sessionId: string) => void pending.set(userId, { sessionId, checkedAt: 0 });

export async function resolvePendingPass(stripe: Stripe, userId: string, now = Date.now()): Promise<void> {
  const p = pending.get(userId);
  if (!p || now - p.checkedAt < CHECK_INTERVAL_MS) return;
  p.checkedAt = now;
  const session = await stripe.checkout.sessions.retrieve(p.sessionId);
  const settled = await settlePassSession(session);
  if ((settled || session.status === "expired") && pending.get(userId) === p) pending.delete(userId);
}
