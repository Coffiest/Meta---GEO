import type { BotContext } from "./context.js";

/**
 * 選べるベット・レイズの額。画面の操作バー(`apps/web/src/components/ActionBar.tsx` の `computePresets`)のボタンと同じ額だけにする。
 * 以前は「ポットの 45%」「3.7倍」など、ボタンに無い半端な額を毎回打っていて、そこだけ見れば分かってしまった。
 * 操作バーのボタンを変えたら、ここも同じにする。
 */
const OPEN_BB = [2, 2.3, 2.5, 3, 4, 5];
const RAISE_X = [2, 2.5, 3, 4, 5, 6];
const POT_PCT = [0.1, 0.2, 0.33, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5];
const STREETS_LEFT: Record<string, number> = { flop: 3, turn: 2, river: 1 };

export function buttonSizes(ctx: BotContext): number[] {
  const mine = ctx.hero.streetContribution;
  let raw: number[];
  if (ctx.street === "preflop" && ctx.currentBetToMatch <= ctx.bb) raw = OPEN_BB.map((x) => ctx.bb * x);
  else if (ctx.toCall > 0) raw = RAISE_X.map((x) => ctx.currentBetToMatch * x);
  else {
    raw = POT_PCT.map((x) => Math.round(ctx.pot * x) + mine);
    const behind = Math.min(ctx.hero.stack, ...ctx.opponents.map((o) => o.stack));
    const n = STREETS_LEFT[ctx.street];
    if (n && ctx.pot > 0 && behind > 0) raw.push(Math.round((ctx.pot * (Math.pow((ctx.pot + 2 * behind) / ctx.pot, 1 / n) - 1)) / 2) + mine);
  }
  const clamped = raw.map((v) => Math.max(ctx.minRaiseTo, Math.round(v))).filter((v) => v < ctx.maxTo);
  return [...new Set(clamped)].sort((a, b) => a - b);
}

/** いちばん近いボタンの額。 */
export function toButtonSize(ctx: BotContext, to: number): number {
  return buttonSizes(ctx).reduce((best, v) => (Math.abs(v - to) < Math.abs(best - to) ? v : best), ctx.maxTo);
}
