import { describe, expect, it } from "vitest";
import { compPeriodEnd, withAdminPlan } from "../src/subscriptions.js";

/** 管理者が付与したプランは、Stripe の契約とは別に持ち、高い方が効く。 */
describe("withAdminPlan", () => {
  const now = new Date("2026-10-07T00:00:00Z");
  const later = new Date("2026-11-07T00:00:00Z");
  const free = { active: false, status: null, currentPeriodEnd: null, plan: null } as const;
  const silverPaid = { active: true, status: "active", currentPeriodEnd: later, plan: "silver" } as const;

  it("未加入の人に付与すると有効になる", () => {
    expect(withAdminPlan(free, { adminPlan: "gold", adminPlanUntil: later }, now)).toMatchObject({ active: true, plan: "gold", status: "admin" });
  });
  it("支払い中のシルバーにプラチナを付与すると、プラチナが効き、状態は支払い中のまま", () => {
    expect(withAdminPlan(silverPaid, { adminPlan: "platinum", adminPlanUntil: later }, now)).toMatchObject({ plan: "platinum", status: "active" });
  });
  it("低いプランの付与・期限切れの付与は効かない", () => {
    expect(withAdminPlan({ ...silverPaid, plan: "gold" }, { adminPlan: "silver", adminPlanUntil: later }, now).plan).toBe("gold");
    expect(withAdminPlan(free, { adminPlan: "gold", adminPlanUntil: now }, now).active).toBe(false);
  });
});

/** 1ヶ月付与したら、ちょうど1ヶ月後に切れる(月末からの加算で翌月に繰り上がらない)。 */
describe("compPeriodEnd", () => {
  it("月末からの1ヶ月は、短い翌月の末日にクランプする(1/31 + 1ヶ月 → 2/28、3へ繰り上がらない)", () => {
    const end = compPeriodEnd("month", 1, new Date("2027-01-31T00:00:00Z"));
    expect(end.getUTCMonth()).toBe(1); // 2月(0始まり)
    expect(end.getUTCDate()).toBe(28);
  });
  it("通常の日は1ヶ月後の同じ日になる", () => {
    const end = compPeriodEnd("month", 1, new Date("2026-10-07T00:00:00Z"));
    expect(end.getUTCMonth()).toBe(10); // 11月
    expect(end.getUTCDate()).toBe(7);
  });
  it("日・週は単純な加算", () => {
    const from = new Date("2026-10-07T00:00:00Z");
    expect(compPeriodEnd("day", 5, from).getTime() - from.getTime()).toBe(5 * 24 * 60 * 60 * 1000);
    expect(compPeriodEnd("week", 2, from).getTime() - from.getTime()).toBe(14 * 24 * 60 * 60 * 1000);
  });
});
