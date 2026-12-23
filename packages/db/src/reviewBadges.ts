import type { Prisma } from "@prisma/client";
import { prisma } from "./client.js";
import { CLASSIFICATION_ORDER, type Classification } from "./reviewClassify.js";

/**
 * 履歴の一覧に出すバッジ(オーナー指示 2026-12-23)。
 *  - ハンド: そのハンドの自分の決定のうち、いちばん悪いバッジ。ただし「!!」が1つでもあれば「!!」。
 *  - トーナメント: 棋譜解析に出る全決定のバッジの平均(9段階の番号の平均を四捨五入)。ただし「!!」が1つでもあれば「!!」。
 *
 * 一覧を開くたびに解析すると重いので、結果を1トーナメント1行で保存しておく。棋譜解析を開くと最新の結果で上書きする。
 * **バッジの判定の規則を変えたら `REVIEW_BADGE_VERSION` を1つ上げる**(古い作り置きを、次に見たときに作り直す)。
 */
export const REVIEW_BADGE_VERSION = 1;

export interface TournamentBadges {
  /** トーナメントの平均。バッジの付いた決定が無ければ null。 */
  badge: Classification | null;
  /** ハンドの id → バッジ。バッジの付いた決定が無いハンドは入らない。 */
  hands: Record<string, Classification>;
}

const BY_ORDER = (Object.keys(CLASSIFICATION_ORDER) as Classification[]).sort((a, b) => CLASSIFICATION_ORDER[a] - CLASSIFICATION_ORDER[b]);

/** いちばん悪いバッジ。「!!」が1つでもあれば「!!」。 */
export function worstBadge(grades: readonly (Classification | null)[]): Classification | null {
  const g = grades.filter((c): c is Classification => c !== null);
  if (g.length === 0) return null;
  if (g.includes("artistic")) return "artistic";
  return g.reduce((a, b) => (CLASSIFICATION_ORDER[b] > CLASSIFICATION_ORDER[a] ? b : a));
}

/** バッジの平均。「!!」が1つでもあれば「!!」。 */
export function averageBadge(grades: readonly (Classification | null)[]): Classification | null {
  const g = grades.filter((c): c is Classification => c !== null);
  if (g.length === 0) return null;
  if (g.includes("artistic")) return "artistic";
  return BY_ORDER[Math.round(g.reduce((s, c) => s + CLASSIFICATION_ORDER[c], 0) / g.length)]!;
}

export async function saveTournamentBadges(tournamentId: string, userId: string, handCount: number, badges: TournamentBadges): Promise<void> {
  const row = { data: badges as unknown as Prisma.InputJsonValue, handCount, version: REVIEW_BADGE_VERSION, computedAt: new Date() };
  await prisma.reviewBadge.upsert({
    where: { tournamentId_userId: { tournamentId, userId } },
    create: { tournamentId, userId, ...row },
    update: row,
    select: { tournamentId: true },
  });
}

/** 作り置きのうち、そのまま使えるもの。続いているトーナメントは、ハンドが増えていたら使わない。 */
export async function readTournamentBadges(userId: string, tournamentIds: readonly string[]): Promise<Map<string, TournamentBadges>> {
  const rows = await prisma.reviewBadge.findMany({
    where: { userId, tournamentId: { in: [...tournamentIds] }, version: REVIEW_BADGE_VERSION },
    select: { tournamentId: true, data: true, handCount: true },
  });
  const running = new Set(
    (await prisma.tournament.findMany({ where: { id: { in: rows.map((r) => r.tournamentId) }, status: { not: "finished" } }, select: { id: true } })).map((t) => t.id),
  );
  const out = new Map<string, TournamentBadges>();
  for (const r of rows) {
    if (running.has(r.tournamentId)) {
      const n = await prisma.hand.count({ where: { tournamentId: r.tournamentId, seats: { some: { userId } } } });
      if (n !== r.handCount) continue;
    }
    out.set(r.tournamentId, r.data as unknown as TournamentBadges);
  }
  return out;
}
