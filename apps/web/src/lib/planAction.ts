import type { PlanId, SubscriptionStatus } from "./subscription";

/** 下から上への並び。 */
const RANK: Record<PlanId, number> = { silver: 0, gold: 1, platinum: 2 };

/**
 * 料金の画面で、選んだプランのボタンが何をするか。
 *  current   … いま使っているプラン
 *  upgrade   … 上のプランへ
 *  downgrade … 下のプランへ(支払いの契約がある人だけ)
 *  covered   … 無料の付与で、もっと上のプランを使っている。加入しても料金がかかるだけなので押させない
 *  join      … 新しく加入する
 */
export type PlanAction = "current" | "upgrade" | "downgrade" | "covered" | "join";

/** 管理者の付与で使っている(支払いの契約も請求も無い)。招待のクーポン(referral)は含めない。 */
export function isGrantedPlan(status: SubscriptionStatus | null): boolean {
  return Boolean(status?.active && !status.canChangePlan && status.status !== "referral");
}

export function planAction(status: SubscriptionStatus | null, selected: PlanId): PlanAction {
  const plan = status?.plan;
  if (!status?.active || !plan) return "join";
  // 招待のクーポン(シルバー相当)の人は、同じシルバーにも加入できる(期間が終わっても続けて使うため)。
  if (status.status === "referral") return RANK[selected] > RANK[plan] ? "upgrade" : "join";
  if (selected === plan) return "current";
  if (RANK[selected] > RANK[plan]) return "upgrade";
  return status.canChangePlan ? "downgrade" : "covered";
}

export const PLAN_ACTION_LABEL = {
  upgrade: "プランをグレードアップする",
  downgrade: "プランをグレードダウンする",
  join: "さあプレミアム会員に",
} as const;
