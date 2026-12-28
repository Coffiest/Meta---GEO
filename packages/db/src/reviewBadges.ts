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
export const REVIEW_BADGE_VERSION = 5;

export interface TournamentBadges {
  /** トーナメントの平均。バッジの付いた決定が無ければ null。 */
  badge: Classification | null;
  /** ハンドの id → バッジ。バッジの付いた決定が無いハンドは入らない。 */
  hands: Record<string, Classification>;
  /** ハンドの id → 失った額(bb)。損の無いハンドは入らない。版 4 以前の作り置きには無い。 */
  ev?: Record<string, number>;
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

/** 古い規則で付いた「!!」は、いまの意味(相手の癖に合わせた手)ではないので「最善」と読む。 */
function withoutOldBrilliant(b: TournamentBadges): TournamentBadges {
  const hands = Object.fromEntries(Object.entries(b.hands).map(([id, c]) => [id, c === "artistic" ? "best" : c])) as TournamentBadges["hands"];
  return { badge: b.badge === "artistic" ? averageBadge(Object.values(hands)) ?? "best" : b.badge, hands, ...(b.ev ? { ev: b.ev } : {}) };
}

/**
 * 作り置き。続いているトーナメントは、ハンドが増えていたら使わない。
 * 規則が変わる前のもの(`stale`)も返す。作り直しを待たせてバッジを消さず、先に見せて裏で作り直すため。
 */
export async function readTournamentBadges(userId: string, tournamentIds: readonly string[]): Promise<Map<string, TournamentBadges & { stale?: true }>> {
  const rows = await prisma.reviewBadge.findMany({
    where: { userId, tournamentId: { in: [...tournamentIds] } },
    select: { tournamentId: true, data: true, handCount: true, version: true },
  });
  const running = new Set(
    (await prisma.tournament.findMany({ where: { id: { in: rows.map((r) => r.tournamentId) }, status: { not: "finished" } }, select: { id: true } })).map((t) => t.id),
  );
  const out = new Map<string, TournamentBadges & { stale?: true }>();
  for (const r of rows) {
    if (running.has(r.tournamentId)) {
      const n = await prisma.hand.count({ where: { tournamentId: r.tournamentId, seats: { some: { userId } } } });
      if (n !== r.handCount) continue;
    }
    const data = r.data as unknown as TournamentBadges;
    out.set(r.tournamentId, r.version === REVIEW_BADGE_VERSION ? data : { ...withoutOldBrilliant(data), stale: true });
  }
  return out;
}
