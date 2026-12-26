import { PLAN_LABEL, type PlanId, type SubscriptionStatus } from "./subscription";

/** 下から上への並び。 */
const RANK: Record<PlanId, number> = { silver: 0, gold: 1, platinum: 2 };

/**
 * 料金の画面で、選んだプランのボタンが何をするか。
 *  current   … いま使っているプラン
 *  upgrade   … 上のプランへ
 *  downgrade … 下のプランへ(支払いの契約がある人だけ)
 *  covered   … 無料の付与で、もっと上のプランを使っている。加入しても料金がかかるだけなので押させない
 *  join      … 新しく加入する
 *  pass      … PayPay で買った分が残っている。終わるまでカードの契約は始められない(PayPay の買い足しはできる)
 */
export type PlanAction = "current" | "upgrade" | "downgrade" | "covered" | "join" | "pass";

/** 管理者の付与で使っている(支払いの契約も請求も無い)。招待のクーポン(referral)は含めない。 */
export function isGrantedPlan(status: SubscriptionStatus | null): boolean {
  return Boolean(status?.active && !status.canChangePlan && status.status !== "referral" && !status.pass);
}

export function planAction(status: SubscriptionStatus | null, selected: PlanId): PlanAction {
  const plan = status?.plan;
  if (!status?.active || !plan) return "join";
  if (status.pass && !status.canChangePlan) return "pass";
  // 招待のクーポン(シルバー相当)の人は、同じシルバーにも加入できる(期間が終わっても続けて使うため)。
  if (status.status === "referral") return RANK[selected] > RANK[plan] ? "upgrade" : "join";
  if (selected === plan) return "current";
  if (RANK[selected] > RANK[plan]) return "upgrade";
  return status.canChangePlan ? "downgrade" : "covered";
}

/** PayPay のボタンの文字と、押すとどうなるか。出さないときは null。 */
export function payPayOffer(status: SubscriptionStatus | null, selected: PlanId): { label: string; note: string } | null {
  if (!status?.paypay || status.canChangePlan || (isGrantedPlan(status) && RANK[status.plan ?? "silver"] >= RANK[selected])) return null;
  const pass = status.pass;
  if (!pass) return { label: "PayPayで1か月分を買う", note: "自動では更新されません。クーポンと無料体験は使えません。" };
  if (selected === pass.plan) return { label: "PayPayで1か月延ばす", note: "いまの期限の後ろに、1か月分を足します。" };
  if (RANK[selected] > RANK[pass.plan]) {
    return { label: "PayPayですぐに切り替える", note: `いまから1か月使えます。${PLAN_LABEL[pass.plan]}の残りは減らず、そのあとに続きます。` };
  }
  return { label: "PayPayで次の1か月分を買う", note: `${PLAN_LABEL[pass.plan]}が終わってから始まります。` };
}

export const PLAN_ACTION_LABEL = {
  upgrade: "プランをグレードアップする",
  downgrade: "プランをグレードダウンする",
  join: "さあプレミアム会員に",
} as const;
