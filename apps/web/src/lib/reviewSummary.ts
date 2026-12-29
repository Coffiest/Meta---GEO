import { CLASSIFICATION_ORDER, type Classification } from "@/lib/classification";

/** 棋譜解析のまとめ(`ReviewReport`)に出す数字とグラフの形。 */
export interface StackPoint {
  /** ハンドを始めたときの自分のスタック(BB)。 */
  stack: number;
  badge: Classification | null;
}

/** バッジごとの数。一覧からも、途中までの数からも作れる。 */
export function countGrades(from: (Classification | null)[] | Partial<Record<Classification, number>>): Record<Classification, number> {
  const out = Object.fromEntries(CLASSIFICATION_ORDER.map((c) => [c, 0])) as Record<Classification, number>;
  if (Array.isArray(from)) for (const c of from) c && (out[c] += 1);
  else Object.assign(out, from);
  return out;
}

/** スタックの線と塗り(100×100 の箱の中)。下端は 0BB、上端はいちばん多かったとき。 */
export function stackLine(points: StackPoint[]): { line: string; area: string; max: number; y: (stack: number) => number } {
  const top = Math.max(1, ...points.map((p) => p.stack));
  const y = (stack: number) => 100 - (stack / top) * 100;
  const last = Math.max(1, points.length - 1);
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${((i / last) * 100).toFixed(2)} ${y(p.stack).toFixed(2)}`).join("");
  return { line, area: `${line}L100 100L0 100Z`, max: Math.round(Math.max(0, ...points.map((p) => p.stack))), y };
}
