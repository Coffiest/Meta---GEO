import { prisma } from "./client.js";

/** 考えた時間(ms)の分位点。`THINK_QUANTILES` の並び。 */
export type ThinkQuantiles = readonly number[];
export const THINK_QUANTILES = [0.02, 0.1, 0.25, 0.4, 0.5, 0.6, 0.75, 0.9, 0.98] as const;
/** これより少ない記録しか無い場面は使わない。 */
const MIN_SAMPLES = 200;
const RECENT = 60_000;

/**
 * 実際のプレイヤーが考えた時間の分布を、ストリート×行動ごとに読む(キーは "flop:call" など)。
 * 時間切れ・タイムバンクの手は除く(自動の席の行には、そもそも時間が入っていない)。集計は DB の中で済ませ、受け取るのは20行ほどの数字だけ(転送量を使わない)。
 */
export async function getThinkPace(): Promise<Map<string, ThinkQuantiles>> {
  const rows = await prisma.$queryRaw<{ street: string; act: string; q: number[] }[]>`
    SELECT street, act, percentile_cont(${[...THINK_QUANTILES]}::float8[]) WITHIN GROUP (ORDER BY "thinkMs") AS q
    FROM (
      SELECT street, "thinkMs", CASE WHEN kind IN ('bet', 'raise', 'allIn') THEN 'raise' ELSE kind END AS act
      FROM "DecisionFact"
      WHERE "thinkMs" IS NOT NULL AND NOT "timedOut" AND NOT "timeBankUsed" AND "thinkMs" <= 20000
      ORDER BY "createdAt" DESC LIMIT ${RECENT}
    ) t
    GROUP BY street, act HAVING count(*) >= ${MIN_SAMPLES}`;
  return new Map(rows.map((r) => [`${r.street}:${r.act}`, r.q]));
}
