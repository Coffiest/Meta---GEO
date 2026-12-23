"use client";

import { useCallback, useSyncExternalStore } from "react";
import { fetchPlayerMarkings, PLAYER_NOTE_COLOR_HEX, type PlayerNoteColor } from "./playerNotes";

/**
 * 自分が相手に付けた印(マーキング)の色。アプリのどの画面でも、アイコンの輪と名前をこの色にする(オーナー指示 2026-12-23)。
 * 起動時に1回だけまとめて読み、色を変えたらその場で全画面に効かせる。相手には見えない。
 */
let colors: Readonly<Record<string, PlayerNoteColor>> = {};
let loadedFor: string | null = null;
const listeners = new Set<() => void>();
/** 読み込み中に付けた色を、あとから届いた古い一覧で消さないための控え。 */
const touched = new Map<string, PlayerNoteColor | null>();

function publish(next: Record<string, PlayerNoteColor>): void {
  colors = next;
  listeners.forEach((f) => f());
}

export function setMarking(userId: string, color: PlayerNoteColor | null): void {
  touched.set(userId, color);
  if ((colors[userId] ?? null) === color) return;
  const next = { ...colors };
  if (color) next[userId] = color;
  else delete next[userId];
  publish(next);
}

/** 自分の印を読む。同じ人では1回だけ(`owner` はログインしている人の id)。 */
export async function loadMarkings(accessToken: string, owner: string): Promise<void> {
  if (loadedFor === owner) return;
  const switched = loadedFor !== null;
  loadedFor = owner;
  if (switched) {
    touched.clear();
    publish({});
  }
  const got = await fetchPlayerMarkings(accessToken).catch(() => null);
  if (loadedFor !== owner) return;
  if (!got) {
    loadedFor = null; // 次に画面を開いたときに読み直す
    return;
  }
  for (const [id, c] of touched) {
    if (c) got[id] = c;
    else delete got[id];
  }
  publish(got);
}

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};

/** その人に付けた印の色(HEX)。付けていなければ null。 */
export function useMarking(userId: string | null | undefined): string | null {
  const get = useCallback(() => (userId ? colors[userId] ?? null : null), [userId]);
  const c = useSyncExternalStore(subscribe, get, () => null);
  return c ? PLAYER_NOTE_COLOR_HEX[c] : null;
}
