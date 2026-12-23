"use client";

import { useSyncExternalStore } from "react";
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
const BATCH = 4;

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
    else ids.forEach((id) => asked.delete(id)); // 次に画面へ入ったときに取り直す
    listeners.forEach((f) => f());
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
  wantReviewBadges(tournamentId, accessToken);
}

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};

/** undefined = まだ届いていない / null = バッジの付いた決定が無い。 */
export function useReviewBadge(tournamentId: string, handId?: string): Classification | null | undefined {
  const get = () => {
    const b = store.get(tournamentId);
    return b && (handId ? b.hands[handId] ?? null : b.badge);
  };
  return useSyncExternalStore(subscribe, get, () => undefined);
}
