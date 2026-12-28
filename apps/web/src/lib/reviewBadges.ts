"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { Classification } from "./classification";
import { fetchReviewBadges, type TournamentBadges } from "./reviewApi";

/**
 * 履歴の一覧に出すバッジ(サーバーの作り置き)。画面に入った行の分だけ、まとめて少しずつ取りに行く。
 */
const store = new Map<string, TournamentBadges>();
const asked = new Set<string>();
const listeners = new Set<() => void>();
let queue: string[] = [];
let busy = false;
/** 届くたびに増える。 */
let changed = 0;
const BATCH = 4;
/** まだできていない・通信に失敗したものを、もう一度頼む回数。 */
const RETRIES = 20;
const tries = new Map<string, number>();

async function pump(accessToken: string): Promise<void> {
  if (busy) return;
  busy = true;
  // 同時に画面へ入った行をまとめるため、少しだけ待つ。
  await new Promise((r) => setTimeout(r, 60));
  while (queue.length > 0) {
    const ids = queue.slice(0, BATCH);
    queue = queue.slice(BATCH);
    const got = await fetchReviewBadges(ids, accessToken).catch(() => null);
    if (got) for (const [id, b] of Object.entries(got)) store.set(id, b);
    changed++;
    listeners.forEach((f) => f());
    // 届かなかったもの(サーバーで作っている途中・通信の失敗)は、少し待って後ろに並べ直す。
    const left = ids.filter((id) => !got?.[id]?.ev);
    for (const id of left) {
      const n = (tries.get(id) ?? 0) + 1;
      tries.set(id, n);
      if (n < RETRIES) queue.push(id);
      else asked.delete(id);
    }
    if (left.some((id) => !asked.has(id))) {
      changed++; // 頼むのをやめたことも伝える(「計算中」のまま残さない)
      listeners.forEach((f) => f());
    }
    if (left.length > 0) await new Promise((r) => setTimeout(r, got ? 1000 : 3000));
  }
  busy = false;
}

export function wantReviewBadges(tournamentId: string, accessToken: string): void {
  if (asked.has(tournamentId)) return;
  asked.add(tournamentId);
  queue.push(tournamentId);
  void pump(accessToken);
}

/** 棋譜解析を開いたあとは、新しい結果になっていることがあるので取り直す。 */
export function refreshReviewBadges(tournamentId: string, accessToken: string): void {
  asked.delete(tournamentId);
  tries.delete(tournamentId);
  wantReviewBadges(tournamentId, accessToken);
}

/** 絞り込み・並べ替えのために、一覧の全部の大会のバッジをそろえる。まだ届いていない大会の数も返す。 */
export function useAllReviewBadges(tournamentIds: readonly string[], accessToken: string, wanted: boolean): { of: (id: string) => TournamentBadges | undefined; waiting: number } {
  const version = useSyncExternalStore(subscribe, () => changed, () => 0);
  useEffect(() => {
    if (wanted) for (const id of tournamentIds) if (!store.get(id)?.ev) wantReviewBadges(id, accessToken);
  }, [wanted, tournamentIds, accessToken]);
  return useMemo(
    () => ({ of: (id) => store.get(id), waiting: wanted ? tournamentIds.filter((id) => !store.get(id)?.ev && asked.has(id)).length : 0 }),
    // store の中身が変わったら作り直す。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version, wanted, tournamentIds],
  );
}

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};

/** トーナメント全体の EV ロス(bb)。undefined = まだ届いていない / null = 評価の付いた決定が無い。 */
export function useTournamentEvLoss(tournamentId: string): number | null | undefined {
  const get = () => {
    const b = store.get(tournamentId);
    return b?.ev && (b.badge === null ? null : Object.values(b.ev).reduce((s, n) => s + n, 0));
  };
  return useSyncExternalStore(subscribe, get, () => undefined);
}

/** undefined = まだ届いていない / null = バッジの付いた決定が無い。 */
export function useReviewBadge(tournamentId: string, handId?: string): Classification | null | undefined {
  const get = () => {
    const b = store.get(tournamentId);
    return b && (handId ? b.hands[handId] ?? null : b.badge);
  };
  return useSyncExternalStore(subscribe, get, () => undefined);
}
