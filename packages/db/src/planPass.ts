import type { Prisma } from "@prisma/client";
import { prisma } from "./client.js";
import { parsePlan, PLAN_RANK, planAtLeast, type PlanId } from "./plans.js";
import { compPeriodEnd, type SubscriptionStatus } from "./subscriptions.js";

/**
 * PayPay で買う、1か月分の買い切り(自動更新なし。オーナー指示 2026-12-26)。
 *  - 同じプランをもう一度買うと、その分だけ延びる
 *  - 上のプランを買うとその場で始まり、下のプランの残りは後ろへ回る(残りの日数は減らない)
 *  - 下のプランを買うと、上のプランが終わってから始まる
 *  - 返金したものは無かったことにして、後ろの分を前へ詰める
 */

type Span = { id: string; plan: string; startsAt: Date; expiresAt: Date };

/** 買い切りだけで有効になっている状態。 */
export const PASS_STATUS = "pass";

const rank = (plan: string) => PLAN_RANK[parsePlan(plan) ?? "silver"];

/** 残っている買い切りを、上のプランから順に、いまから隙間なく並べ直す。残りの長さは変えない。 */
export function layoutPasses(spans: Span[], now: Date): Span[] {
  let at = now.getTime();
  return spans
    .filter((s) => s.expiresAt > now)
    .sort((a, b) => rank(b.plan) - rank(a.plan) || a.startsAt.getTime() - b.startsAt.getTime())
    .map((s) => {
      const running = s.startsAt <= now;
      const left = s.expiresAt.getTime() - (running ? now.getTime() : s.startsAt.getTime());
      // いま使っている分がそのまま先頭なら、始まりの日は書き換えない。
      const startsAt = running && at === now.getTime() ? s.startsAt : new Date(at);
      at += left;
      return { ...s, startsAt, expiresAt: new Date(at) };
    });
}

async function lockUser(tx: Prisma.TransactionClient, userId: string): Promise<boolean> {
  // 同じ人の決済が同時に届いても、期間が重ならないようにする。
  const rows = await tx.$queryRaw<{ deletedAt: Date | null }[]>`SELECT "deletedAt" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
  return rows.length > 0 && rows[0]!.deletedAt === null;
}

async function relayout(tx: Prisma.TransactionClient, userId: string, now: Date): Promise<void> {
  const rows = await tx.planPass.findMany({ where: { userId, refundedAt: null, expiresAt: { gt: now } } });
  for (const s of layoutPasses(rows, now)) {
    await tx.planPass.update({ where: { id: s.id }, data: { startsAt: s.startsAt, expiresAt: s.expiresAt } });
  }
}

/** 支払いの済んだ1か月分を付ける。同じ決済で何度呼んでも1回分にしかならない。 */
export async function grantPlanPass(p: {
  userId: string;
  plan: PlanId;
  amountJpy: number;
  stripeSessionId: string;
  stripePaymentIntentId: string | null;
  now?: Date;
}): Promise<void> {
  const now = p.now ?? new Date();
  await prisma.$transaction(async (tx) => {
    if (!(await lockUser(tx, p.userId))) return;
    if (await tx.planPass.findUnique({ where: { stripeSessionId: p.stripeSessionId }, select: { id: true } })) return;
    // 同じ・上のプランが残っていれば、その後ろから1か月。上のプランを買ったときは、いまから1か月。
    const before = await tx.planPass.findMany({ where: { userId: p.userId, refundedAt: null, expiresAt: { gt: now } } });
    const start = before.filter((s) => rank(s.plan) >= rank(p.plan)).reduce((t, s) => (s.expiresAt > t ? s.expiresAt : t), now);
    await tx.planPass.create({
      data: {
        userId: p.userId,
        plan: p.plan,
        startsAt: start,
        expiresAt: compPeriodEnd("month", 1, start),
        amountJpy: p.amountJpy,
        stripeSessionId: p.stripeSessionId,
        stripePaymentIntentId: p.stripePaymentIntentId,
      },
    });
    await relayout(tx, p.userId, now);
  });
}

/** 全額返金された1か月分を取り消す。買い切りの決済でなければ何もしない。 */
export async function refundPlanPass(stripePaymentIntentId: string, now = new Date()): Promise<void> {
  const pass = await prisma.planPass.findUnique({ where: { stripePaymentIntentId }, select: { id: true, userId: true } });
  if (!pass) return;
  await prisma.$transaction(async (tx) => {
    await lockUser(tx, pass.userId);
    const { count } = await tx.planPass.updateMany({ where: { id: pass.id, refundedAt: null }, data: { refundedAt: now } });
    if (count > 0) await relayout(tx, pass.userId, now);
  });
}

export interface PassState {
  /** いま使っているプラン。 */
  plan: PlanId;
  /** そのプランが終わる時刻(続けて買った分を含む)。 */
  until: Date;
  /** そのあとに控えている下のプラン。 */
  next: { plan: PlanId; from: Date; until: Date }[];
}

/** 残っている買い切りから、いまの状態を作る。 */
export function passState(rows: Pick<Span, "plan" | "startsAt" | "expiresAt">[], now = new Date()): PassState | null {
  const spans: { plan: PlanId; from: Date; until: Date }[] = [];
  for (const r of rows.filter((r) => r.expiresAt > now).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())) {
    const plan = parsePlan(r.plan) ?? "silver";
    const last = spans[spans.length - 1];
    if (last?.plan === plan) last.until = r.expiresAt;
    else spans.push({ plan, from: r.startsAt, until: r.expiresAt });
  }
  const [first, ...next] = spans;
  return first && first.from <= now ? { plan: first.plan, until: first.until, next } : null;
}

export async function getPassState(userId: string, now = new Date()): Promise<PassState | null> {
  return passState(
    await prisma.planPass.findMany({ where: { userId, refundedAt: null, expiresAt: { gt: now } }, select: { plan: true, startsAt: true, expiresAt: true } }),
    now,
  );
}

/** 買い切りを会員の状態に重ねる。すでに同じか上のプランが有効なら、そちらのまま。 */
export function withPass(base: SubscriptionStatus, pass: PassState | null): SubscriptionStatus {
  // 招待の特典(シルバー相当)とシルバーの買い切りが重なるときは、払っている方を出す。
  if (!pass || (base.active && base.status !== "referral" && planAtLeast(base.plan, pass.plan))) return base;
  return { active: true, status: PASS_STATUS, currentPeriodEnd: pass.until, plan: pass.plan };
}
