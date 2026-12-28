import type { TrainerView } from "@/components/lesson/TrainerPlayer";
import type { RedoView } from "@/components/review/RedoPlayer";

/** フレンドの特訓を見るときに届く、本人の画面の状態。同じ部品でそのまま描く。 */
export type DrillView = ({ kind: "trainer" } & TrainerView) | ({ kind: "redo" } & RedoView);

/**
 * 見ている側の進み方(オーナー指示 2026-12-28)。判定(解説・レンジ)が出たら、本人が先へ進んでも手元に留め、
 * 見ている人が「次へ」を押すまで替えない。その間に出た判定は順番に取っておく。
 */
export interface DrillPace {
  /** 本人のいまの画面。 */
  live: DrillView | null;
  /** 手元に留めている判定。 */
  held: DrillView | null;
  /** まだ見ていない判定(古い順)。 */
  queue: DrillView[];
}
export const EMPTY_PACE: DrillPace = { live: null, held: null, queue: [] };
/** 取っておく判定の上限(超えたら古いものから捨てる)。 */
const MAX_QUEUE = 50;

/** 判定が出ているとき、その判定の目印。出ていなければ null。 */
const judgeKey = (v: DrillView | null): string | null => {
  if (v?.kind === "trainer") return v.paused && `t:${v.handsPlayed}:${v.count}:${v.paused.code}`;
  return v?.judged ? `r:${v.mode}:${v.index}:${v.at}` : null;
};

export function receiveDrill(p: DrillPace, view: DrillView): DrillPace {
  const key = judgeKey(view);
  // 同じ判定のまま送り直されたもの(つなぎ直し・見る人が増えたとき)は数えない。
  if (!key || key === judgeKey(p.live)) return { ...p, live: view };
  return p.held ? { ...p, live: view, queue: [...p.queue, view].slice(-MAX_QUEUE) } : { live: view, held: view, queue: [] };
}

/** 次の判定へ。もう無ければ、本人のいまの画面へ。 */
export const nextDrill = (p: DrillPace): DrillPace => ({ ...p, held: p.queue[0] ?? null, queue: p.queue.slice(1) });

/** 途中を飛ばして、本人のいまの画面へ。 */
export const latestDrill = (p: DrillPace): DrillPace => ({ ...p, held: judgeKey(p.live) ? p.queue.at(-1) ?? p.held : null, queue: [] });

/** 先へ進めるか。本人がまだ同じ判定を見ている間は、先が無い。 */
export const canAdvance = (p: DrillPace): boolean => p.queue.length > 0 || judgeKey(p.held) !== judgeKey(p.live);
