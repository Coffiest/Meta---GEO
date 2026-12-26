import type Stripe from "stripe";
import { grantPlanPass, parsePlan, PLAN_LABEL_JA, PLAN_PRICE_JPY, type PlanId } from "@meta-geo/db";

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
  p: { userId: string; customerId: string; plan: PlanId; successUrl: string; cancelUrl: string },
): Promise<Stripe.Checkout.Session> {
  return stripe.checkout.sessions.create(
    {
      mode: "payment",
      customer: p.customerId,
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
