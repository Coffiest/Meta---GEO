import type { Prisma } from "@prisma/client";
import { prisma } from "./client.js";
import { getPreflopStats, type PreflopStats } from "./bankroll.js";
import { RANKED_TOURNAMENT } from "./rankedGame.js";
import { getPlayerTendencies, type PlayerTendencies } from "./playerTendencies.js";

/**
 * プレイヤー詳細に出す「ハンドを数えて出す数字」の作り置き。
 *
 * 以前は詳細を開くたびに、その人の全ハンドを数え直していた。遊んだ数が多い人ほど遅かった(オーナー指摘)。
 *  - 大会を終えたときと、サーバーの起動後にまだ無い人の分を作る。
 *  - 作り置きが古ければ、いまある値をすぐ返してから、裏で作り直す。
 *  - 収支・順位・偏差値は軽く、すぐ変わってほしいので、ここには含めない。
 */
export interface ProfileNumbers {
  preflop: PreflopStats;
  tendencies: PlayerTendencies;
}

/** 人間は大会を終えるたびに作り直すので、これは主に自動の席の分。1日1回にして、読み出す量を抑える。 */
const STALE_MS = 24 * 60 * 60 * 1000;
const running = new Map<string, Promise<ProfileNumbers>>();

/** 数え直して保存する。同じ人の計算は1つにまとめる。 */
export function refreshPlayerProfile(userId: string): Promise<ProfileNumbers> {
  const current = running.get(userId);
  if (current) return current;
  const job = (async () => {
    const [preflop, tendencies] = await Promise.all([getPreflopStats(userId), getPlayerTendencies(userId)]);
    const numbers: ProfileNumbers = { preflop, tendencies };
    const data = numbers as unknown as Prisma.InputJsonValue;
    await prisma.playerProfileCache.upsert({
      where: { userId },
      create: { userId, data },
      update: { data, computedAt: new Date() },
      select: { userId: true },
    });
    return numbers;
  })().finally(() => running.delete(userId));
  running.set(userId, job);
  return job;
}

export async function getProfileNumbers(userId: string): Promise<ProfileNumbers> {
  const row = await prisma.playerProfileCache.findUnique({ where: { userId } });
  if (!row) return refreshPlayerProfile(userId);
  if (Date.now() - row.computedAt.getTime() > STALE_MS) {
    refreshPlayerProfile(userId).catch((err) => console.error("[profile] refresh failed:", err));
  }
  return row.data as unknown as ProfileNumbers;
}

/** まだ作り置きの無い人の分を、1人ずつ間を空けて作る(DB に負荷を集中させない)。作った人数を返す。 */
export async function backfillPlayerProfiles(pauseMs = 1500): Promise<number> {
  const users = await prisma.user.findMany({
    where: { deletedAt: null, profileCache: null, tournamentEntries: { some: { tournament: RANKED_TOURNAMENT } } },
    select: { id: true },
  });
  let made = 0;
  for (const { id } of users) {
    await refreshPlayerProfile(id).then(
      () => (made += 1),
      (err) => console.error("[profile] backfill failed:", err),
    );
    await new Promise((r) => setTimeout(r, pauseMs));
  }
  return made;
}
