"use client";

import { useEffect, useSyncExternalStore } from "react";
import { TRAINER_POSITIONS, actionLabel, applyAction, dealCards, type TrainerHand, type TrainerPosition } from "./trainer";

const SERVER_URL = process.env["NEXT_PUBLIC_SERVER_URL"] ?? "http://localhost:4000";

/**
 * 特訓の1場面(お気に入りの単位)。仕様は docs/drill-spec.md。
 * key = "<スタック>|<席>|<それまでの行動>|<自分の手札>"、deal = 8席ぶんの手札(UTG から順に16枚)。
 */
export type DrillSpot = { key: string; deal: string };

export function spotOf(h: TrainerHand): DrillSpot {
  const me = h.seats[TRAINER_POSITIONS.indexOf(h.heroPos)]!;
  return { key: [h.stack, h.heroPos, h.pa, [...me.cards].sort().join("")].join("|"), deal: h.seats.map((s) => s.cards.join("")).join("") };
}

/** 場面をそのまま作り直す。 */
export function handOf(spot: DrillSpot): TrainerHand {
  const [stack, pos, pa] = spot.key.split("|") as [string, TrainerPosition, string];
  const start = dealCards(Number(stack), pos, spot.deal.match(/../g)!);
  return pa ? pa.split("-").reduce(applyAction, start) : start;
}

/** 一覧に出す、それまでの行動(フォールドは省く)。 */
export function spotStory(spot: DrillSpot): string {
  const [stack, pos, pa] = spot.key.split("|") as [string, TrainerPosition, string];
  let h = dealCards(Number(stack), pos, spot.deal.match(/../g)!);
  const out: string[] = [];
  for (const code of pa ? pa.split("-") : []) {
    const who = TRAINER_POSITIONS[h.toAct ?? 0]!;
    if (code !== "F") out.push(`${who === pos ? "あなた" : who} ${actionLabel(code, h.stack)}`);
    h = applyAction(h, code);
  }
  return out.length ? out.join(" → ") : "まだ誰も参加していない";
}

// ---------- お気に入りの一覧(アプリ全体で1つ) ----------

type State = { token: string | null; favorites: DrillSpot[] | null; failed: boolean };
const EMPTY: State = { token: null, favorites: null, failed: false };
let state = EMPTY;
const listeners = new Set<() => void>();
const set = (next: Partial<State>) => {
  state = { ...state, ...next };
  listeners.forEach((f) => f());
};
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};

async function load(token: string): Promise<void> {
  set({ token, failed: false, ...(state.token === token ? {} : { favorites: null }) });
  const res = await fetch(`${SERVER_URL}/api/lessons/drills`, { headers: { authorization: `Bearer ${token}` } }).catch(() => null);
  if (state.token !== token) return;
  if (!res?.ok) return set({ failed: true });
  set({ favorites: ((await res.json()) as { favorites: DrillSpot[] }).favorites });
}

export function useDrillFavorites(accessToken: string | undefined): { favorites: DrillSpot[] | null; failed: boolean } {
  useEffect(() => {
    if (accessToken) void load(accessToken);
  }, [accessToken]);
  const s = useSyncExternalStore(subscribe, () => state, () => EMPTY);
  return s.token === (accessToken ?? null) ? s : EMPTY;
}

export type FavoriteResult = "saved" | "removed" | "full" | "login" | "error";

/** 入っていなければ入れ、入っていれば外す。先に画面を変え、失敗したら戻す。 */
export async function toggleDrillFavorite(accessToken: string | undefined, spot: DrillSpot): Promise<FavoriteResult> {
  if (!accessToken) return "login";
  const before = state.favorites;
  if (!before) return "error";
  const on = !before.some((f) => f.key === spot.key);
  const apply = (want: boolean) => {
    const rest = (state.favorites ?? []).filter((f) => f.key !== spot.key);
    set({ favorites: want ? [spot, ...rest] : rest });
  };
  apply(on);
  const res = await fetch(`${SERVER_URL}/api/lessons/drills/favorite`, {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: JSON.stringify({ ...spot, on }),
  }).catch(() => null);
  if (res?.ok) return on ? "saved" : "removed";
  if (on) apply(false);
  else set({ favorites: before });
  return res?.status === 409 ? "full" : "error";
}
