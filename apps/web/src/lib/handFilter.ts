import type { Classification } from "./classification";

/** 履歴の「ハンド」の絞り込みと並べ替え(オーナー指示 2026-12-28)。同じ種類の中は「どれか」、種類どうしは「すべて」満たすもの。 */
export type HandSort = "date" | "evLoss" | "won" | "lost";
export interface HandFilter {
  sort: HandSort;
  /** プリフロップで自分からチップを入れたハンドだけ。 */
  joined: boolean;
  result: "won" | "lost" | null;
  positions: string[];
  badges: Classification[];
}
export const NO_FILTER: HandFilter = { sort: "date", joined: false, result: null, positions: [], badges: [] };
export const HAND_SORTS: readonly HandSort[] = ["date", "evLoss", "won", "lost"];
export const HAND_POSITIONS = ["UTG", "HJ", "CO", "BTN", "SB", "BB"] as const;

export const filterCount = (f: HandFilter): number => Number(f.joined) + Number(f.result !== null) + f.positions.length + f.badges.length;
export const isFiltered = (f: HandFilter): boolean => f.sort !== "date" || filterCount(f) > 0;
/** バッジか EV ロスが届いていないと決められない条件か。 */
export const needsBadges = (f: HandFilter): boolean => f.sort === "evLoss" || f.badges.length > 0;

export interface FilterableHand {
  handId: string;
  tournamentId: string;
  playedAt: string;
  position: string;
  deltaChips: number;
  bigBlind: number;
  joined?: boolean;
}
type Grades = { hands: Record<string, Classification>; ev?: Record<string, number> };

const deltaBb = (h: FilterableHand) => (h.bigBlind > 0 ? h.deltaChips / h.bigBlind : 0);
/** 「好手」は「良手」と同じ見た目なので、同じものとして絞る。 */
const shown = (c: Classification | undefined) => (c === "good" ? "excellent" : c);

export function applyHandFilter<T extends FilterableHand>(rows: readonly T[], f: HandFilter, gradesOf: (tournamentId: string) => Grades | undefined): T[] {
  const lossOf = (h: T) => {
    const ev = gradesOf(h.tournamentId)?.ev;
    return ev ? ev[h.handId] ?? 0 : -1; // まだ届いていないものは最後
  };
  const key: Record<HandSort, (h: T) => number> = { date: () => 0, evLoss: lossOf, won: deltaBb, lost: (h) => -deltaBb(h) };
  const by = key[f.sort];
  return rows
    .filter(
      (h) =>
        (!f.joined || h.joined === true) &&
        (f.result === null || (f.result === "won" ? h.deltaChips > 0 : h.deltaChips < 0)) &&
        (f.positions.length === 0 || f.positions.includes(h.position)) &&
        (f.badges.length === 0 || f.badges.includes(shown(gradesOf(h.tournamentId)?.hands[h.handId])!)),
    )
    .map((h) => ({ h, k: by(h) }))
    .sort((a, b) => b.k - a.k || b.h.playedAt.localeCompare(a.h.playedAt))
    .map((x) => x.h);
}
