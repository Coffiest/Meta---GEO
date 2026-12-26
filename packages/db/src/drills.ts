import { prisma } from "./client.js";

/** 特訓の場面(お気に入りとミス)。仕様は docs/drill-spec.md(オーナー確定 2026-12-26)。 */
export const DRILL_LIMIT = 100;

const STACKS = new Set(["100", "60", "40", "30", "20", "12"]);
const POSITIONS = ["UTG", "UTG1", "LJ", "HJ", "CO", "BTN", "SB", "BB"];

/** 画面から届いた場面が正しい形か。手札は席の並びから読み直して、場面の名前と食い違わないことも確かめる。 */
export function validDrillSpot(key: unknown, deal: unknown): boolean {
  if (typeof key !== "string" || typeof deal !== "string" || !/^([AKQJT2-9][shdc]){16}$/.test(deal)) return false;
  const [stack, pos, pa, cards, ...rest] = key.split("|");
  const seat = POSITIONS.indexOf(pos ?? "");
  if (rest.length > 0 || !STACKS.has(stack ?? "") || seat < 0) return false;
  if (!/^([FCX]|RAI|R\d{1,3}(\.\d{1,3})?)?(-([FCX]|RAI|R\d{1,3}(\.\d{1,3})?)){0,40}$/.test(pa ?? "")) return false;
  const all = deal.match(/../g)!;
  return new Set(all).size === 16 && all.slice(seat * 2, seat * 2 + 2).sort().join("") === cards;
}

export interface DrillSpotRow {
  key: string;
  deal: string;
}

export async function getDrills(userId: string): Promise<{ favorites: DrillSpotRow[]; misses: (DrillSpotRow & { streak: number })[] }> {
  const rows = await prisma.drillSpot.findMany({
    where: { userId },
    select: { key: true, deal: true, favoriteAt: true, missedAt: true, streak: true },
  });
  const pick = (at: "favoriteAt" | "missedAt") =>
    rows.filter((r) => r[at]).sort((a, b) => b[at]!.getTime() - a[at]!.getTime()).slice(0, DRILL_LIMIT);
  return {
    favorites: pick("favoriteAt").map(({ key, deal }) => ({ key, deal })),
    misses: pick("missedAt").map(({ key, deal, streak }) => ({ key, deal, streak })),
  };
}

/** ミスした場面を、続けてこの回数正解したら外す(オーナー確定)。 */
export const DRILL_CLEAR_STREAK = 2;

/** 特訓の答えの結果。間違えたらミスに入れて数え直し、ミスの場面に続けて2回正解したら外す。 */
export async function recordDrillResult(userId: string, spot: DrillSpotRow, correct: boolean): Promise<void> {
  const drop = () => prisma.drillSpot.deleteMany({ where: { userId, favoriteAt: null, missedAt: null } });
  if (correct) {
    const hit = await prisma.drillSpot.updateMany({ where: { userId, key: spot.key, missedAt: { not: null } }, data: { streak: { increment: 1 } } });
    if (hit.count === 0) return;
    await prisma.drillSpot.updateMany({ where: { userId, key: spot.key, streak: { gte: DRILL_CLEAR_STREAK } }, data: { missedAt: null, streak: 0 } });
    await drop();
    return;
  }
  const missedAt = new Date();
  await prisma.drillSpot.upsert({
    where: { userId_key: { userId, key: spot.key } },
    update: { missedAt, streak: 0 },
    create: { userId, key: spot.key, deal: spot.deal, missedAt },
    select: { id: true },
  });
  // 新しい100件だけ残す(お気に入りにも入っている場面は、ミスの印だけ外す)。
  const old = await prisma.drillSpot.findMany({
    where: { userId, missedAt: { not: null } },
    orderBy: { missedAt: "desc" },
    skip: DRILL_LIMIT,
    select: { id: true },
  });
  if (old.length === 0) return;
  await prisma.drillSpot.updateMany({ where: { id: { in: old.map((o) => o.id) } }, data: { missedAt: null, streak: 0 } });
  await drop();
}

/** お気に入りに入れる・外す。いっぱいで入れられなければ false(勝手に古いものを消さない)。 */
export async function setDrillFavorite(userId: string, spot: DrillSpotRow, on: boolean): Promise<boolean> {
  if (!on) {
    await prisma.drillSpot.updateMany({ where: { userId, key: spot.key }, data: { favoriteAt: null } });
    await prisma.drillSpot.deleteMany({ where: { userId, key: spot.key, favoriteAt: null, missedAt: null } });
    return true;
  }
  const others = await prisma.drillSpot.count({ where: { userId, favoriteAt: { not: null }, key: { not: spot.key } } });
  if (others >= DRILL_LIMIT) return false;
  const favoriteAt = new Date();
  await prisma.drillSpot.upsert({
    where: { userId_key: { userId, key: spot.key } },
    update: { favoriteAt },
    create: { userId, key: spot.key, deal: spot.deal, favoriteAt },
    select: { id: true },
  });
  return true;
}
