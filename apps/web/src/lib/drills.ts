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

/** ランダムな順に n 問ぶん並べる。全部を一巡するまで同じ場面は出さず、周のつなぎ目でも続けて出さない。 */
export function lapOrder(list: readonly DrillSpot[], n: number, avoidFirst?: string): DrillSpot[] {
  const out: DrillSpot[] = [];
  while (list.length > 0 && out.length < n) {
    const lap = [...list];
    for (let i = lap.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [lap[i], lap[j]] = [lap[j]!, lap[i]!];
    }
    if (lap.length > 1 && lap[0]!.key === (out[out.length - 1]?.key ?? avoidFirst)) lap.push(lap.shift()!);
    out.push(...lap);
  }
  return out.slice(0, n);
}

// ---------- お気に入りとミスの一覧(アプリ全体で1つ) ----------

export type DrillMiss = DrillSpot & { streak: number };
/** ミスした場面を、続けてこの回数正解したら外す(サーバーの DRILL_CLEAR_STREAK と同じ)。 */
const CLEAR_STREAK = 2;

type State = { token: string | null; favorites: DrillSpot[] | null; misses: DrillMiss[] | null; failed: boolean };
const EMPTY: State = { token: null, favorites: null, misses: null, failed: false };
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
  set({ token, failed: false, ...(state.token === token ? {} : { favorites: null, misses: null }) });
  const res = await fetch(`${SERVER_URL}/api/lessons/drills`, { headers: { authorization: `Bearer ${token}` } }).catch(() => null);
  if (state.token !== token) return;
  if (!res?.ok) return set({ failed: true });
  const got = (await res.json()) as { favorites: DrillSpot[]; misses?: DrillMiss[] };
  set({ favorites: got.favorites, misses: got.misses ?? [] });
}

export function useDrills(accessToken: string | undefined): Omit<State, "token"> {
  useEffect(() => {
    if (accessToken) void load(accessToken);
  }, [accessToken]);
  const s = useSyncExternalStore(subscribe, () => state, () => EMPTY);
  return s.token === (accessToken ?? null) ? s : EMPTY;
}

export type FavoriteResult = "saved" | "removed" | "full" | "login" | "error";

function post(accessToken: string, path: string, body: unknown): Promise<Response | null> {
  return fetch(`${SERVER_URL}/api/lessons/drills/${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
}

/** 答えの結果を残す。ミスから外れた(続けて2回正解した)なら true。 */
export function recordDrillResult(accessToken: string | undefined, spot: DrillSpot, correct: boolean): boolean {
  const before = state.misses?.find((m) => m.key === spot.key);
  if (!accessToken || (correct && !before)) return false;
  const streak = correct ? before!.streak + 1 : 0;
  const cleared = streak >= CLEAR_STREAK;
  const rest = (state.misses ?? []).filter((m) => m.key !== spot.key);
  if (state.misses) set({ misses: cleared ? rest : [{ ...spot, streak }, ...rest].slice(0, 100) });
  void post(accessToken, "result", { ...spot, correct });
  return cleared;
}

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
  const res = await post(accessToken, "favorite", { ...spot, on });
  if (res?.ok) return on ? "saved" : "removed";
  if (on) apply(false);
  else set({ favorites: before });
  return res?.status === 409 ? "full" : "error";
}
