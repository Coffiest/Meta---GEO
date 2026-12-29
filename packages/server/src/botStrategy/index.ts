import type { HandEngine, PlayerAction } from "@meta-geo/engine";
import { decideBotAction, type BotDecisionInput } from "../bot.js";
import { buildBotContext, type BotContext } from "./context.js";
import { leaksOf } from "./opponentLeaks.js";
import { decidePostflop, sampleRange, valueOf } from "./postflop.js";
import { decideFromSolution, decidePreflop } from "./preflop.js";
import { randomPersona, type BotPersona } from "./persona.js";
import { graderOf, handSoFar, pickBestGraded } from "./reviewPick.js";
import { toButtonSize } from "./sizes.js";

export { buildBotContext } from "./context.js";
export { randomPersona, type BotPersona } from "./persona.js";
export { startThinkPace, thinkMs } from "./thinkTime.js";

export interface BotDecision {
  action: PlayerAction;
  /** 迷いやすさ(0〜1)。考える時間だけに使う。 */
  doubt: number;
}

/**
 * 自動の席の意思決定の入口。
 *  1. 土台の手: プリフロップは GTO の解(無ければ計算済みの表)、ポストフロップは相手のレンジに対する勝率。
 *  2. その手を棋譜解析と同じ規則で採点し、もっと良い手があれば取り替える(`reviewPick.ts`)。
 * どこかで失敗しても手番は止めない(従来の判断 `bot.ts` に任せる)。どの経路でも、エンジンが受け付ける手に整えて返す。
 */
export function decideStrongBotAction(params: {
  hand: HandEngine;
  seatIndex: number;
  seatCount: number;
  canRaise: boolean;
  legacy: BotDecisionInput;
  random?: () => number;
  persona?: BotPersona | null;
  /** 誰も見ていない卓(人間がいない卓)の早送り用。採点を省き、期待値の見積もりだけで選ぶ(サーバーの計算を減らす)。 */
  quick?: boolean;
}): BotDecision {
  const rand = params.random ?? Math.random;
  const persona = params.persona ?? randomPersona(rand);
  let ctx: BotContext | null = null;
  try {
    ctx = buildBotContext(params.hand, params.seatIndex, params.seatCount, params.canRaise);
  } catch {
    ctx = null;
  }
  const legacy = () => decideBotAction({ ...params.legacy, random: rand });
  if (!ctx) return { action: legacy(), doubt: 0.5 };
  let decision: BotDecision | null = null;
  try {
    const soFar = handSoFar(params.hand, ctx);
    const solved = decideFromSolution(ctx, soFar, persona.dial);
    const samples = ctx.street === "preflop" ? null : sampleRange(ctx, rand);
    const base = solved?.action ?? (ctx.street === "preflop" ? decidePreflop(ctx, rand, persona.dial) : decidePostflop(ctx, rand, samples ?? [])) ?? legacy();
    decision = { action: sanitize(base, ctx), doubt: solved?.doubt ?? 0.5 };
    // 誰も見ていない卓では採点だけを省き、期待値の見積もりで選ぶ(土台の手をそのまま打つより強い)。
    const grade = params.quick ? () => null : graderOf(soFar, ctx, leaksOf(ctx.opponents.map((o) => o.playerId)));
    const best = pickBestGraded(ctx, decision.action, grade, persona.dial, samples?.length ? (a) => valueOf(ctx!, a, samples) : undefined);
    decision = { action: sanitize(best.action, ctx), doubt: solved?.doubt ?? best.doubt };
  } catch (err) {
    console.error("[bot] strategy failed (fallback):", err);
  }
  return decision ?? { action: sanitize(legacy(), ctx), doubt: 0.5 };
}

/** エンジンが受け付ける形に整える(チェックできないのにチェック、コールが要らないのにコール等を直す)。 */
export function sanitize(a: PlayerAction, ctx: BotContext): PlayerAction {
  if (a.kind === "check" && ctx.toCall > 0) return { kind: "fold" };
  if (a.kind === "fold" && ctx.toCall <= 0) return { kind: "check" };
  if (a.kind === "call" && ctx.toCall <= 0) return { kind: "check" };
  if (a.kind === "bet" || a.kind === "raise") {
    if (!ctx.canRaise || ctx.minRaiseTo > ctx.maxTo) return ctx.toCall > 0 ? { kind: "call" } : { kind: "check" };
    const want = Math.max(ctx.minRaiseTo, Math.min(ctx.maxTo, a.toAmount ?? ctx.minRaiseTo));
    const to = want >= ctx.maxTo ? want : toButtonSize(ctx, want);
    if (to >= ctx.maxTo) return ctx.toCall >= ctx.hero.stack ? { kind: "call" } : { kind: "allIn" };
    // ベットに直面しているときは raise、そうでなければ bet。
    return ctx.currentBetToMatch > 0 ? { kind: "raise", toAmount: to } : { kind: "bet", toAmount: to };
  }
  if (a.kind === "allIn") {
    // 残りで相手の額に届かない/ちょうど届くならコール(記録がレイズにならない)。
    if (ctx.toCall >= ctx.hero.stack) return { kind: "call" };
    if (!ctx.canRaise) return ctx.toCall > 0 ? { kind: "call" } : { kind: "check" };
  }
  return a;
}
