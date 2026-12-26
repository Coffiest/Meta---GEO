import type { ReviewedDecision, TournamentReviewHand } from "./reviewApi";

const SERVER_URL = process.env["NEXT_PUBLIC_SERVER_URL"] ?? "http://localhost:4000";

/** 実戦の解き直し(サーバーは packages/db/src/redo.ts)。blunder = 直近100ハンドの大悪手だけ / favorite = お気に入りのハンドの全判断。 */
export type RedoMode = "blunder" | "favorite";
export interface RedoHand {
  hand: TournamentReviewHand;
  /** 止まって出題する判断(sequenceNumber)。 */
  targets: number[];
}
export interface RedoResult {
  decision: ReviewedDecision;
  /** null = 評価の付かない答え。 */
  correct: boolean | null;
  cleared: boolean;
}

async function post<T>(accessToken: string, step: string, body: unknown): Promise<T | null> {
  const res = await fetch(`${SERVER_URL}/api/review/redo/${step}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}` },
    body: JSON.stringify(body),
  }).catch(() => null);
  return res?.ok ? ((await res.json()) as T) : null;
}

export const fetchRedoList = (accessToken: string, mode: RedoMode) => post<{ handIds: string[]; limited: boolean }>(accessToken, "list", { mode });
export const fetchRedoHand = (accessToken: string, mode: RedoMode, handId: string) => post<RedoHand>(accessToken, "hand", { mode, handId });
export const answerRedo = (
  accessToken: string,
  a: { handId: string; sequenceNumber: number; kind: string; toAmount?: number | undefined; retry: boolean },
) => post<RedoResult>(accessToken, "answer", a);
