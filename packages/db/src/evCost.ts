import type { Classification } from "./reviewClassify.js";
import { gtowEvLoss } from "./gtowPreflop.js";
import type { ReviewedDecision } from "./review.js";

/**
 * 1つの決定で失った額(bb)。履歴の「EVロス」と総括の「総ロスEV」の元(オーナー確定 2026-12-28)。
 *  - 悪いバッジ(緩手・悪手・大悪手)の付いた手だけを数える。バッジが良いのに損、とは言わない。
 *  - プリフロップは解の EV の差(本物の数字)。
 *  - フロップ以降は EV を持つ解が無いので、バッジを目安の額に直す(`reviewClassify.ts` の EV_BANDS の幅の真ん中。大悪手は下限)。
 *  - プリフロップで解の無い場面(スクイーズ・リンプなど)は、解のある場面の同じバッジの、損のまん中あたりの値で代える。
 */
const POSTFLOP: Partial<Record<Classification, number>> = { inaccuracy: 0.5, mistake: 1.4, blunder: 2 };
const PREFLOP: Partial<Record<Classification, number>> = { inaccuracy: 0.05, mistake: 0.05, blunder: 0.5 };

export function evCostOf(d: ReviewedDecision, handClass: string | null): number {
  const c = d.classification;
  if (!c || !(c in POSTFLOP)) return 0;
  if (d.street !== "preflop") return POSTFLOP[c]!;
  const real = d.gtowScene && handClass ? gtowEvLoss(d.gtowScene, d.gtowStack ?? 70, handClass, d.actionTaken.kind) : d.evLossBb;
  return real ?? PREFLOP[c]!;
}

export const roundBb = (n: number) => Math.round(n * 100) / 100;
