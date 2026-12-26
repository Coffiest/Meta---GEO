import { describe, expect, it } from "vitest";
import { isGrantedPlan, payPayOffer, planAction } from "../src/lib/planAction";
import type { PlanId, SubscriptionStatus } from "../src/lib/subscription";

const s = (over: Partial<SubscriptionStatus>): SubscriptionStatus => ({
  active: true,
  status: "active",
  currentPeriodEnd: null,
  reviewsRemaining: 0,
  reviewLimit: 1,
  nextFreeAt: null,
  ...over,
});
const all = (status: SubscriptionStatus | null) => (["platinum", "gold", "silver"] as PlanId[]).map((p) => planAction(status, p));

describe("料金の画面のボタン", () => {
  it("未加入なら、どれも新しい加入", () => {
    expect(all(null)).toEqual(["join", "join", "join"]);
    expect(all(s({ active: false, plan: null }))).toEqual(["join", "join", "join"]);
  });
  it("契約がある人は、上げる・下げるを言い分ける", () => {
    expect(all(s({ plan: "platinum", canChangePlan: true }))).toEqual(["current", "downgrade", "downgrade"]);
    expect(all(s({ plan: "gold", canChangePlan: true }))).toEqual(["upgrade", "current", "downgrade"]);
  });
  it("無料の付与の人には、下のプランを買わせない", () => {
    const granted = s({ status: "admin", plan: "platinum", canChangePlan: false });
    expect(isGrantedPlan(granted)).toBe(true);
    expect(all(granted)).toEqual(["current", "covered", "covered"]);
    expect(all(s({ status: "comp", plan: "silver", canChangePlan: false }))).toEqual(["upgrade", "upgrade", "current"]);
  });
  it("招待のクーポンの人は、同じシルバーにも加入できる", () => {
    const coupon = s({ status: "referral", plan: "silver", canChangePlan: false });
    expect(isGrantedPlan(coupon)).toBe(false);
    expect(all(coupon)).toEqual(["upgrade", "upgrade", "join"]);
  });
  it("PayPay は、使えるときだけ、買うとどうなるかを言い分けて出す", () => {
    const label = (st: SubscriptionStatus | null, p: PlanId) => payPayOffer(st, p)?.label ?? null;
    const none = s({ active: false, plan: null, paypay: true });
    expect(label(none, "gold")).toBe("PayPayで1か月分を買う");
    expect(label({ ...none, paypay: false }, "gold")).toBeNull();
    // カードの契約がある人・同じか上のプランを無料で使っている人には出さない
    expect(label(s({ plan: "gold", canChangePlan: true, paypay: true }), "platinum")).toBeNull();
    expect(label(s({ status: "admin", plan: "gold", paypay: true }), "gold")).toBeNull();
    expect(label(s({ status: "admin", plan: "gold", paypay: true }), "platinum")).toBe("PayPayで1か月分を買う");
    const pass = s({ status: "pass", plan: "gold", paypay: true, pass: { plan: "gold", until: "2027-01-26T00:00:00Z", next: [] } });
    expect(isGrantedPlan(pass)).toBe(false);
    expect(all(pass)).toEqual(["pass", "pass", "pass"]);
    expect(label(pass, "gold")).toBe("PayPayで1か月延ばす");
    expect(label(pass, "platinum")).toBe("PayPayですぐに切り替える");
    expect(label(pass, "silver")).toBe("PayPayで次の1か月分を買う");
  });
});
