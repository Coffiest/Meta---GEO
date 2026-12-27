import type { Card, Rank } from "./types/card.js";

export const HAND_CATEGORY = {
  highCard: 0,
  onePair: 1,
  twoPair: 2,
  threeOfAKind: 3,
  straight: 4,
  flush: 5,
  fullHouse: 6,
  fourOfAKind: 7,
  straightFlush: 8,
} as const;

export type HandCategory = (typeof HAND_CATEGORY)[keyof typeof HAND_CATEGORY];

export interface HandRank {
  readonly category: HandCategory;
  /** カテゴリ内での強さ比較用キッカー配列(降順、重要度が高い順) */
  readonly ranks: readonly number[];
}

export function compareHandRank(a: HandRank, b: HandRank): number {
  if (a.category !== b.category) return a.category - b.category;
  const len = Math.max(a.ranks.length, b.ranks.length);
  for (let i = 0; i < len; i++) {
    const av = a.ranks[i] ?? 0;
    const bv = b.ranks[i] ?? 0;
    if (av !== bv) return av - bv;
  }
  return 0;
}

function findStraightHigh(uniqueRanksDesc: readonly Rank[]): number | null {
  for (let i = 0; i <= uniqueRanksDesc.length - 5; i++) {
    const a = uniqueRanksDesc[i]!;
    const e = uniqueRanksDesc[i + 4]!;
    if (a - e === 4) return a;
  }
  // ホイール(A-5-4-3-2)。Aは1として扱い、5がストレートの最高位。
  const wheel: readonly Rank[] = [14, 5, 4, 3, 2];
  if (wheel.every((r) => uniqueRanksDesc.includes(r))) return 5;
  return null;
}

/** ちょうど5枚のカードを評価する */
export function evaluate5(cards: readonly Card[]): HandRank {
  if (cards.length !== 5) {
    throw new Error(`evaluate5 requires exactly 5 cards, got ${cards.length}`);
  }
  const ranksDesc = [...cards].map((c) => c.rank).sort((a, b) => b - a);
  const isFlush = cards.every((c) => c.suit === cards[0]!.suit);
  const uniqueRanksDesc = [...new Set(ranksDesc)].sort((a, b) => b - a);
  const straightHigh = findStraightHigh(uniqueRanksDesc);

  if (isFlush && straightHigh !== null) {
    return { category: HAND_CATEGORY.straightFlush, ranks: [straightHigh] };
  }

  const counts = new Map<Rank, number>();
  for (const r of ranksDesc) counts.set(r, (counts.get(r) ?? 0) + 1);
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const [g0, g1] = groups;

  if (g0![1] === 4) {
    const kicker = groups.find((g) => g[1] === 1)![0];
    return { category: HAND_CATEGORY.fourOfAKind, ranks: [g0![0], kicker] };
  }
  if (g0![1] === 3 && g1 && g1[1] >= 2) {
    return { category: HAND_CATEGORY.fullHouse, ranks: [g0![0], g1[0]] };
  }
  if (isFlush) {
    return { category: HAND_CATEGORY.flush, ranks: ranksDesc };
  }
  if (straightHigh !== null) {
    return { category: HAND_CATEGORY.straight, ranks: [straightHigh] };
  }
  if (g0![1] === 3) {
    const kickers = groups
      .filter((g) => g[1] === 1)
      .map((g) => g[0])
      .sort((a, b) => b - a);
    return { category: HAND_CATEGORY.threeOfAKind, ranks: [g0![0], ...kickers] };
  }
  if (g0![1] === 2 && g1 && g1[1] === 2) {
    const pairRanks = [g0![0], g1[0]].sort((a, b) => b - a);
    const kicker = groups.find((g) => g[1] === 1)![0];
    return { category: HAND_CATEGORY.twoPair, ranks: [...pairRanks, kicker] };
  }
  if (g0![1] === 2) {
    const kickers = groups
      .filter((g) => g[1] === 1)
      .map((g) => g[0])
      .sort((a, b) => b - a);
    return { category: HAND_CATEGORY.onePair, ranks: [g0![0], ...kickers] };
  }
  return { category: HAND_CATEGORY.highCard, ranks: ranksDesc };
}

/** ランクの集合(ビット r = ランク r)に含まれる、いちばん高いストレートの最高位。無ければ 0。 */
function straightHighOf(mask: number): number {
  const m = mask & (1 << 14) ? mask | 2 : mask; // A は 1 としても使う
  const run = m & (m >> 1) & (m >> 2) & (m >> 3) & (m >> 4);
  return run === 0 ? 0 : 31 - Math.clz32(run) + 4;
}

/** out に、集合の高い方から n 個のランクを足す。 */
function pushTop(out: number[], mask: number, n: number): number[] {
  for (let m = mask, k = n; k > 0 && m !== 0; k--) {
    const r = 31 - Math.clz32(m);
    out.push(r);
    m &= ~(1 << r);
  }
  return out;
}

const top = (mask: number) => 31 - Math.clz32(mask);

/**
 * 5枚以上(通常7枚: ホール2+ボード5)のカードから最強の5枚の役を求める。
 * 21通りの5枚を総当たりせず、枚数とスートの集計から直接決める(棋譜解析の計算のほとんどがここだった)。
 * 総当たりと同じ答えになることは `test/handEvaluator.test.ts` が確かめる。
 */
export function evaluateBest(cards: readonly Card[]): HandRank {
  if (cards.length < 5) {
    throw new Error(`evaluateBest requires at least 5 cards, got ${cards.length}`);
  }
  // s1〜s4 = その枚数以上あるランクの集合。c/d/h/s = スートごとのランクの集合。
  let s1 = 0;
  let s2 = 0;
  let s3 = 0;
  let s4 = 0;
  let c = 0;
  let d = 0;
  let h = 0;
  let s = 0;
  let nc = 0;
  let nd = 0;
  let nh = 0;
  let ns = 0;
  for (let i = 0; i < cards.length; i++) {
    const card = cards[i]!;
    const bit = 1 << card.rank;
    s4 |= s3 & bit;
    s3 |= s2 & bit;
    s2 |= s1 & bit;
    s1 |= bit;
    if (card.suit === "clubs") (c |= bit), nc++;
    else if (card.suit === "diamonds") (d |= bit), nd++;
    else if (card.suit === "hearts") (h |= bit), nh++;
    else (s |= bit), ns++;
  }
  const flush = nc >= 5 ? c : nd >= 5 ? d : nh >= 5 ? h : ns >= 5 ? s : 0;
  if (flush !== 0) {
    const high = straightHighOf(flush);
    if (high > 0) return { category: HAND_CATEGORY.straightFlush, ranks: [high] };
  }
  if (s4 !== 0) {
    const q = top(s4);
    return { category: HAND_CATEGORY.fourOfAKind, ranks: pushTop([q], s1 & ~(1 << q), 1) };
  }
  if (s3 !== 0) {
    const t = top(s3);
    const pairs = s2 & ~(1 << t);
    if (pairs !== 0) return { category: HAND_CATEGORY.fullHouse, ranks: [t, top(pairs)] };
  }
  if (flush !== 0) return { category: HAND_CATEGORY.flush, ranks: pushTop([], flush, 5) };
  const high = straightHighOf(s1);
  if (high > 0) return { category: HAND_CATEGORY.straight, ranks: [high] };
  if (s3 !== 0) {
    const t = top(s3);
    return { category: HAND_CATEGORY.threeOfAKind, ranks: pushTop([t], s1 & ~(1 << t), 2) };
  }
  if (s2 !== 0) {
    const p = top(s2);
    const rest = s2 & ~(1 << p);
    if (rest !== 0) {
      const q = top(rest);
      return { category: HAND_CATEGORY.twoPair, ranks: pushTop([p, q], s1 & ~(1 << p) & ~(1 << q), 1) };
    }
    return { category: HAND_CATEGORY.onePair, ranks: pushTop([p], s1 & ~(1 << p), 3) };
  }
  return { category: HAND_CATEGORY.highCard, ranks: pushTop([], s1, 5) };
}
