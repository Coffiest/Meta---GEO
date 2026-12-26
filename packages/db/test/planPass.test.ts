import { afterAll, describe, expect, it } from "vitest";
import { getPassState, getSubscriptionStatusForUser, grantPlanPass, prisma, refundPlanPass, type PlanId } from "../src/index.js";

const RUN = Date.now();
const ids: string[] = [];
let n = 0;
async function user() {
  const u = await prisma.user.create({ data: { displayName: "Pass", email: `pass-${RUN}-${n++}@test.invalid` } });
  ids.push(u.id);
  return u.id;
}
const buy = (userId: string, plan: PlanId, now: Date, key: string) =>
  grantPlanPass({ userId, plan, amountJpy: 1, stripeSessionId: `cs_${RUN}_${key}`, stripePaymentIntentId: `pi_${RUN}_${key}`, now });
const d = (s: string) => new Date(`${s}T03:00:00Z`);

afterAll(async () => {
  await prisma.planPass.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
});

describe("PayPay の1か月分", () => {
  it("同じ決済は1回だけ。同じプランをもう一度買うと1か月延びる", async () => {
    const u = await user();
    await Promise.all([buy(u, "gold", d("2026-01-10"), "a"), buy(u, "gold", d("2026-01-10"), "a")]).catch(() => undefined);
    await buy(u, "gold", d("2026-01-10"), "a");
    expect(await getPassState(u, d("2026-01-11"))).toEqual({ plan: "gold", until: d("2026-02-10"), next: [] });
    await buy(u, "gold", d("2026-01-20"), "b");
    expect(await getPassState(u, d("2026-01-21"))).toEqual({ plan: "gold", until: d("2026-03-10"), next: [] });
    expect(await getPassState(u, d("2026-03-11"))).toBeNull();
  });
  it("上のプランはすぐ始まり、下のプランの残りは減らずに後ろへ回る", async () => {
    const u = await user();
    await buy(u, "silver", d("2026-01-10"), "c");
    await buy(u, "platinum", d("2026-01-20"), "d");
    expect(await getPassState(u, d("2026-01-21"))).toEqual({
      plan: "platinum",
      until: d("2026-02-20"),
      next: [{ plan: "silver", from: d("2026-02-20"), until: d("2026-03-13") }],
    });
  });
  it("下のプランは、上のプランが終わってから始まる", async () => {
    const u = await user();
    await buy(u, "platinum", d("2026-01-10"), "e");
    await buy(u, "gold", d("2026-01-15"), "f");
    expect(await getPassState(u, d("2026-01-16"))).toEqual({
      plan: "platinum",
      until: d("2026-02-10"),
      next: [{ plan: "gold", from: d("2026-02-10"), until: d("2026-03-10") }],
    });
  });
  it("返金すると無くなり、後ろの分が前へ詰まる。会員の状態にも出る", async () => {
    const u = await user();
    const now = new Date();
    await buy(u, "platinum", now, "g");
    await buy(u, "silver", now, "h");
    expect(await getSubscriptionStatusForUser(u)).toMatchObject({ active: true, plan: "platinum", status: "pass" });
    await refundPlanPass(`pi_${RUN}_g`);
    await refundPlanPass(`pi_${RUN}_g`);
    expect(await getSubscriptionStatusForUser(u)).toMatchObject({ active: true, plan: "silver" });
    await refundPlanPass(`pi_${RUN}_h`);
    expect((await getSubscriptionStatusForUser(u)).active).toBe(false);
    await refundPlanPass("pi_other");
  });
  it("退会した人には付けない", async () => {
    const u = await user();
    await prisma.user.update({ where: { id: u }, data: { deletedAt: new Date() } });
    await buy(u, "gold", new Date(), "i");
    expect(await getPassState(u)).toBeNull();
  });
});
