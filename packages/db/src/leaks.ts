import { prisma } from "./client.js";
import { isMistake } from "./reviewClassify.js";
import type { ReviewedDecision } from "./review.js";

/**
 * プレイヤーごとの、均衡からのズレ(絶妙手「!!」の材料。オーナー確定 2026-12-27。仕様は docs/exploit-spec.md)。
 *
 *  - 広さ = 実際にした回数 ÷ 正しく打っていればした回数。プリフロップの正しい回数は、配られた手の GTO の頻度の合計。
 *    ポストフロップは棋譜解析の判定で、「?!・?・??」の付いた手を直した回数。
 *  - 使うのは、その対戦より前の直近 LEAK_HANDS ハンド。フレンド対戦は数えない。
 *  - 全ハンドの読み直しを避けるため、大会ごとに集計して1人1行で残す(`LeakStat`。数えるのは leakCount.ts)。棋譜解析はこの行だけを読む。
 *  - 席の持ち主によって分岐しない(人間も自動の席も同じ)。
 */
export const LEAK_VERSION = 1;
export const LEAK_HANDS = 500;
const MIN_HANDS = 30;
const MIN_SPOTS = 20;
export const LEAK_OVER = 1.25;
export const LEAK_UNDER = 0.8;
/** 回数の差がこれ未満なら、割合が線を超えていても偶然とみなす(正しい回数が少ない場面で、1回の違いを癖と呼ばない)。 */
const MIN_DIFF = 2;

/**
 * open = 誰も参加していない所でのレイズ / vsOpen = オープンに対して降りない / threeBet = オープンに対するレイズ /
 * foldTo3bet = 自分のオープンに 3ベットされて降りる / fold・bet = ポストフロップの各ストリート。
 */
export type LeakKey =
  | "open"
  | "vsOpen"
  | "threeBet"
  | "foldTo3bet"
  | `${"fold" | "bet"}:${"flop" | "turn" | "river"}`;

export interface LeakExample {
  hand: string;
  pos: string;
  /** ショーダウンで全員に見えた手か。見えていない手の名前は、プラチナの人にだけ出す。 */
  shown: boolean;
}

export interface LeakCount {
  /** 機会の数・実際にした数・正しく打っていればした数。 */
  n: number;
  act: number;
  exp: number;
  ex?: LeakExample[];
}
export type LeakCounts = Partial<Record<LeakKey, LeakCount>>;

export interface Leak {
  key: LeakKey;
  ratio: number;
  spots: number;
  actual: number;
  expected: number;
  hands: number;
  examples: LeakExample[];
}
export type Leaks = Partial<Record<LeakKey, Leak>>;

/** 打つこと自体が間違いだったベットか(サイズだけの間違いは「打ちすぎ」に数えない)。 */
export function isWrongToBet(d: ReviewedDecision): boolean {
  if (!d.classification || !isMistake(d.classification)) return false;
  const c = d.coach;
  if (c?.grade) {
    if (c.id === "flopCb") return ["low", "check", "typeC"].includes(c.flopCb?.group ?? "");
    return c.id === "thinValue" || c.id === "oopFlopCheck" || c.id === "oopKingCb";
  }
  const s = d.strategy;
  if (!s?.grade) return false;
  if (s.barrel) return ["betCheckHand", "betShowdown", "betAir"].includes(s.barrel.situation);
  if (s.spot) return ["betRepeat", "betNotListed"].includes(s.spot.situation) || s.tag === "badDonk";
  return s.tag === "badDonk" || s.reason === "marginalWeakHand" || s.reason === "marginalFlushBoard";
}

/** 新しい順に足し合わせた集計から、癖と呼べるものだけを取り出す。 */
export function leaksFrom(rows: readonly { hands: number; counts: LeakCounts }[]): Leaks {
  const hands = rows.reduce((s, r) => s + r.hands, 0);
  if (hands < MIN_HANDS) return {};
  const out: Leaks = {};
  for (const key of new Set(rows.flatMap((r) => Object.keys(r.counts) as LeakKey[]))) {
    const all = rows.flatMap((r) => (r.counts[key] ? [r.counts[key]!] : []));
    const sum = (f: (c: LeakCount) => number) => all.reduce((s, c) => s + f(c), 0);
    const [spots, actual, expected] = [sum((c) => c.n), sum((c) => c.act), sum((c) => c.exp)];
    if (spots < MIN_SPOTS || Math.abs(actual - expected) < MIN_DIFF) continue;
    const ratio = actual / Math.max(1, expected);
    if (ratio < LEAK_OVER && ratio > LEAK_UNDER) continue;
    out[key] = { key, ratio, spots, actual, expected, hands, examples: all.flatMap((c) => c.ex ?? []) };
  }
  return out;
}

/** その大会が始まる前の、直近 LEAK_HANDS ハンドから読んだ、各プレイヤーの癖。 */
export async function getLeaksBefore(tournamentId: string, userIds: readonly string[]): Promise<Map<string, Leaks>> {
  if (userIds.length === 0) return new Map();
  const first = await prisma.hand.aggregate({ where: { tournamentId }, _min: { createdAt: true } });
  const start = first._min.createdAt;
  return start ? readLeaks(userIds, start, tournamentId) : new Map();
}

/** いま時点の、直近 LEAK_HANDS ハンドから読んだ、各プレイヤーの癖(集計済みの行だけを読む)。 */
export const getRecentLeaks = (userIds: readonly string[]): Promise<Map<string, Leaks>> =>
  userIds.length === 0 ? Promise.resolve(new Map()) : readLeaks(userIds, new Date(), "");

async function readLeaks(userIds: readonly string[], start: Date, tournamentId: string): Promise<Map<string, Leaks>> {
  const out = new Map<string, Leaks>();
  // 新しい順に、足して LEAK_HANDS ハンドに届く所までの行だけを受け取る。
  const rows = await prisma.$queryRaw<{ userId: string; hands: number; data: unknown }[]>`
    SELECT "userId", "hands", "data" FROM (
      SELECT "userId", "hands", "data", "playedAt",
             SUM("hands") OVER (PARTITION BY "userId" ORDER BY "playedAt" DESC, "tournamentId") - "hands" AS seen
      FROM "LeakStat"
      WHERE "userId" = ANY(${[...new Set(userIds)]}) AND "version" = ${LEAK_VERSION}
        AND "playedAt" < ${start} AND "tournamentId" <> ${tournamentId}
    ) x WHERE seen < ${LEAK_HANDS} ORDER BY "playedAt" DESC`;
  const byUser = new Map<string, { hands: number; counts: LeakCounts }[]>();
  for (const r of rows) byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), { hands: r.hands, counts: r.data as LeakCounts }]);
  for (const [userId, list] of byUser) out.set(userId, leaksFrom(list));
  return out;
}
