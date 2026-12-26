import { prisma } from "./client.js";

/** 特訓の場面(お気に入り)。仕様は docs/drill-spec.md(オーナー確定 2026-12-26)。 */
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

export async function getDrillFavorites(userId: string): Promise<DrillSpotRow[]> {
  return prisma.drillSpot.findMany({
    where: { userId, favoriteAt: { not: null } },
    orderBy: { favoriteAt: "desc" },
    take: DRILL_LIMIT,
    select: { key: true, deal: true },
  });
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
