import { THINK_QUANTILES, getThinkPace, type ThinkQuantiles } from "@meta-geo/db";
import type { PlayerAction } from "@meta-geo/engine";
import { gaussian } from "./persona.js";

/**
 * 行動するまでの時間(オーナー指示 2026-12-28)。
 *
 * 以前は「受け身の手は 0.5〜1.5 秒・攻める手は 2〜4 秒の一様な乱数」で、全員が同じ範囲にそろっていた。
 * いまは、このアプリで実際のプレイヤーが考えた時間の分布(ストリート×行動ごと。`getThinkPace`)から引く。
 *  - 位置は、その人の速さ(大会の間は同じ)・場面の迷いやすさ・その都度のゆらぎの3つで決める。
 *  - **手の強さでは変えない**(変えると、時間で手が読めてしまう)。
 *  - 記録がまだ足りない場面だけ、下の目安(対数正規分布)を使う。中央値は仮の値で、記録が貯まれば使われなくなる。
 */
const FALLBACK_MEDIAN_MS: Record<string, number> = { fold: 1700, check: 1900, call: 2900, raise: 3900 };
const STREET_X: Record<string, number> = { preflop: 0.9, flop: 1, turn: 1.15, river: 1.35 };
const FALLBACK_SIGMA = 0.55;
/** 速すぎると何をしたか分からない(オーナー指示)ので、これより短くしない。 */
export const MIN_THINK_MS = 600;
const REFRESH_MS = 24 * 60 * 60_000;

let measured: ReadonlyMap<string, ThinkQuantiles> = new Map();

/** 起動時と、その後1日1回、実測の分布を読む。 */
export function startThinkPace(): void {
  const load = () =>
    getThinkPace()
      .then((m) => {
        measured = m;
        console.log(`[pace] measured spots: ${m.size}`);
      })
      .catch((err) => console.error("[pace] load failed (using defaults):", err));
  void load();
  setInterval(load, REFRESH_MS).unref();
}

export const setThinkPaceForTest = (m: ReadonlyMap<string, ThinkQuantiles>) => void (measured = m);

/** 標準正規分布の累積(Zelen & Severo の近似)。 */
function phi(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const tail = (Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI)) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - tail : tail;
}

function atQuantile(q: ThinkQuantiles, u: number): number {
  const p = THINK_QUANTILES;
  if (u <= p[0]) return q[0]!;
  for (let i = 1; i < p.length; i++) {
    if (u <= p[i]!) return q[i - 1]! + ((q[i]! - q[i - 1]!) * (u - p[i - 1]!)) / (p[i]! - p[i - 1]!);
  }
  return q[q.length - 1]!;
}

export function thinkMs(p: { street: string; action: PlayerAction; doubt: number; pace: number; rand: () => number }): number {
  const kind = p.action.kind === "bet" || p.action.kind === "allIn" ? "raise" : p.action.kind;
  // 3つを足しても標準正規分布に近いままになる重み(二乗の合計がおよそ1)。
  const z = 0.5 * p.pace + 0.4 * (p.doubt * 2 - 0.8) + 0.8 * gaussian(p.rand);
  const q = measured.get(`${p.street}:${kind}`);
  const ms = q ? atQuantile(q, phi(z)) : (FALLBACK_MEDIAN_MS[kind] ?? 2000) * (STREET_X[p.street] ?? 1) * Math.exp(FALLBACK_SIGMA * z);
  // 持ち時間(20秒)の手前で必ず動く。上限に張り付かないよう、上限の近くはばらす。
  return ms > 17_000 ? 14_000 + p.rand() * 4_000 : Math.max(MIN_THINK_MS + p.rand() * 250, ms);
}
