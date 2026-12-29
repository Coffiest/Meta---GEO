import type { PlayerAction } from "@meta-geo/engine";
import {
  PREFLOP_BANDS,
  bandOfStack,
  buildPreflopOpenerVs3betNode,
  defenseGtoActions,
  eqMatrixAvailable,
  eqVsRange,
  openGtoActions,
  vsJamGtoActions,
  type GtoActionEV,
} from "@meta-geo/db";
import { handClassOf, type BotAction, type BotContext } from "./context.js";
import { GTOW_BANDS, gtowSceneOf, judgeGtow, type ExtractHand } from "@meta-geo/db";
import { pickByDial } from "./persona.js";
import { idxOf, jamRange, openRange, percentileRange, strengthOf, unionRange } from "./ranges.js";

/**
 * プリフロップの意思決定。リポジトリにある計算済みの GTO の表(`@meta-geo/db` の reviewGto.ts と同じデータ)から、
 * 頻度と、その人の乱数の値(`persona.ts`)で手を選ぶ。表の無い局面は null を返し、呼び出し側が従来の判断に任せる。
 *
 * - 誰も参加していない(オープン): openGtoActions。15bb 未満の帯はジャムかフォールド(Nash)。BvB の SB も同じ表。
 * - オープンに直面(15bb 以上): defenseGtoActions(コール / 3ベット / ジャム / フォールド)。
 * - オープンに直面(15bb 未満): オープンレンジに対する勝率でリシャブ / コール / フォールド。
 * - オールインに直面: Nash のコールレンジ(25bb 以下)。25bb を超える深いオールインは、相手のジャムのレンジを
 *   Nash の 25bb より広く見積もり、勝率がポットオッズを上回ればコールする(強い手だけだと決めつけて降りすぎない)。
 * - オープンして3ベットされた: openerVs3 の表。無い帯は手の強さで決める。
 * - リンプに直面: アイソレート / チェック / オーバーリンプを手の強さで決める。
 */

const VOLUNTARY = new Set(["fold", "check", "call", "bet", "raise", "allIn"]);
const AGGRESSIVE = new Set(["bet", "raise", "allIn"]);

/** 頻度の混ざった選択肢から、その人の乱数の値(`dial`)で1つ選ぶ。全部 0 なら null。 */
const pickByFrequency = (options: GtoActionEV[], dial: number): string | null => pickByDial(options, dial)?.bucket ?? null;

function isRaiseBucket(b: string): boolean {
  return b.startsWith("raise");
}

/** toAmount(チップ)のレイズ/ベット。最小に満たなければ最小、残りが少なければオールイン。 */
function raiseTo(ctx: BotContext, toChips: number): PlayerAction {
  const to = Math.max(ctx.minRaiseTo, Math.round(toChips));
  if (!ctx.canRaise || ctx.minRaiseTo > ctx.maxTo) return ctx.toCall > 0 ? { kind: "call" } : { kind: "check" };
  if (to >= ctx.maxTo || ctx.maxTo - to <= ctx.bb * 1.5 || to >= ctx.maxTo * 0.45) return { kind: "allIn" };
  return { kind: "raise", toAmount: to };
}

function allIn(ctx: BotContext): PlayerAction {
  // 相手のオールインに残りで足りる/足りない場合はコール(記録がレイズにならないように)。
  if (ctx.toCall >= ctx.hero.stack) return { kind: "call" };
  if (!ctx.canRaise) return ctx.toCall > 0 ? { kind: "call" } : { kind: "check" };
  return { kind: "allIn" };
}

function foldOrCheck(ctx: BotContext): PlayerAction {
  return ctx.toCall > 0 ? { kind: "fold" } : { kind: "check" };
}

/** 表の一般的なオープンのサイズ(bb)。 */
function openSizeBb(pos: string, effBb: number): number {
  const p = PREFLOP_BANDS[bandOfStack(effBb)]?.[pos];
  if (p?.raiseSize) return p.raiseSize;
  return pos === "SB" ? 3 : pos === "BTN" ? 2.5 : 2.2;
}

interface PreflopShape {
  before: BotAction[];
  raises: BotAction[];
  limps: BotAction[];
  heroActed: boolean;
}

function shapeOf(ctx: BotContext): PreflopShape {
  const before = ctx.actions.filter((a) => a.street === "preflop" && VOLUNTARY.has(a.kind));
  const raises = before.filter((a) => AGGRESSIVE.has(a.kind));
  const firstRaiseIdx = before.findIndex((a) => AGGRESSIVE.has(a.kind));
  const limps = before.filter((a, i) => a.kind === "call" && (firstRaiseIdx < 0 || i < firstRaiseIdx));
  return { before, raises, limps, heroActed: before.some((a) => a.seatIndex === ctx.seatIndex) };
}

function seatOf(ctx: BotContext, seatIndex: number) {
  return ctx.seats.find((s) => s.seatIndex === seatIndex);
}

/** その席はオールインしているか(残りが 0)。 */
function isAllInSeat(ctx: BotContext, seatIndex: number): boolean {
  const s = seatOf(ctx, seatIndex);
  return !!s && (s.status === "allIn" || s.stack === 0);
}

/**
 * GTO Wizard の解がある場面(オープン・オープンへの対応・3ベット以降)は、解の頻度と `dial` で選ぶ。
 * ごくまれにしか選ばれない手(20% 未満で最多でもない = 棋譜解析で定石手にならない手)は混ぜない。
 * 解の無い場面は null(呼び出し側は計算済みの表へ)。`doubt` は、いちばん多い手の頻度が低いほど大きい。
 */
export function decideFromSolution(ctx: BotContext, soFar: ExtractHand, dial: number): { action: PlayerAction; doubt: number } | null {
  if (ctx.street !== "preflop" || ctx.bb <= 0) return null;
  const scene = gtowSceneOf(soFar, ctx.seatIndex, Infinity, ctx.positions);
  const f = scene
    ? judgeGtow({ scene, handClass: handClassOf(ctx.hole), effStackBb: ctx.effStackBb, chosenKind: "fold", chosenBucket: "fold" })?.gtoActions
    : null;
  if (!scene || !f) return null;
  const max = Math.max(...f.map((o) => o.frequency));
  const b = pickByFrequency(f.filter((o) => o.frequency >= GTOW_BANDS.book || o.frequency >= max - 1e-9), dial);
  if (!b) return null;
  const action = ((): PlayerAction => {
    if (b === "fold") return foldOrCheck(ctx);
    if (b === "allIn") return allIn(ctx);
    if (b === "call") return ctx.toCall > 0 ? { kind: "call" } : { kind: "check" };
    if (scene.startsWith("RFI_")) return raiseTo(ctx, openSizeBb(ctx.heroPos, ctx.effStackBb) * ctx.bb);
    const ip = ctx.heroPos !== "SB" && ctx.heroPos !== "BB";
    return raiseTo(ctx, ctx.currentBetToMatch * (scene.startsWith("vsOpen_") ? (ip ? 3 : 4) : 2.5));
  })();
  return { action, doubt: Math.min(1, (1 - max) * 2) };
}

export function decidePreflop(ctx: BotContext, rand: () => number, dial: number): PlayerAction | null {
  if (!eqMatrixAvailable() || ctx.bb <= 0) return null;
  const hand = handClassOf(ctx.hole);
  const h = idxOf(hand);
  if (h === undefined) return null;
  const shape = shapeOf(ctx);
  const effBb = ctx.effStackBb;
  const pos = ctx.heroPos;

  // --- 誰も参加していない: オープン ---
  if (shape.raises.length === 0 && shape.limps.length === 0) {
    if (pos === "BB") return { kind: "check" }; // 全員降りて BB まで来ることは無いが念のため
    const opts = openGtoActions({ heroPos: pos, handClass: hand, effStackBb: effBb });
    if (!opts) return null;
    const b = pickByFrequency(opts, dial) ?? "fold";
    if (b === "fold") return foldOrCheck(ctx);
    if (b === "allIn") return allIn(ctx);
    if (b === "call") return ctx.toCall > 0 ? { kind: "call" } : { kind: "check" }; // SB のリンプ
    if (isRaiseBucket(b)) return raiseTo(ctx, openSizeBb(pos, effBb) * ctx.bb);
    return null;
  }

  const lastRaise = shape.raises[shape.raises.length - 1];

  // --- オールインに直面(直前の攻撃的な手が、残りを全部入れたもの) ---
  if (lastRaise && isAllInSeat(ctx, lastRaise.seatIndex) && ctx.toCall > 0) {
    return decideVsAllIn(ctx, hand, h, lastRaise, shape, dial);
  }

  // --- オープン1回に直面(自分はまだ動いていない) ---
  if (shape.raises.length === 1 && !shape.heroActed && lastRaise) {
    const openerPos = ctx.positions.get(lastRaise.seatIndex) ?? "CO";
    const callers = shape.before.filter((a, i) => a.kind === "call" && i > shape.before.indexOf(lastRaise));
    if (callers.length > 0) return decideSqueeze(ctx, hand, h, lastRaise, openerPos, rand);
    if (effBb >= 15) {
      const opts = defenseGtoActions({ openerPos, heroPos: pos, handClass: hand, effStackBb: effBb });
      if (opts) {
        const b = pickByFrequency(opts, dial) ?? "fold";
        if (b === "fold") return { kind: "fold" };
        if (b === "call") return { kind: "call" };
        if (b === "allIn") return allIn(ctx);
        if (isRaiseBucket(b)) {
          const ip = pos !== "SB" && pos !== "BB";
          return raiseTo(ctx, (lastRaise.toAmount ?? ctx.currentBetToMatch) * (ip ? 3 : 4));
        }
      }
    }
    // 15bb 未満(または表が無い): オープンレンジに対する勝率で、リシャブ / コール / フォールド。
    const eq = eqVsRange(h, openRange(openerPos, effBb));
    const potOdds = ctx.toCall / (ctx.pot + ctx.toCall);
    if (eq >= 0.5) return allIn(ctx);
    if (pos === "BB" && eq >= potOdds + 0.04) return { kind: "call" };
    if (effBb < 15 && eq >= 0.46 && rand() < 0.5) return allIn(ctx);
    return { kind: "fold" };
  }

  // --- オープンして3ベットされた ---
  if (shape.raises.length === 2 && shape.raises[0]!.seatIndex === ctx.seatIndex && lastRaise) {
    const threeBettorPos = ctx.positions.get(lastRaise.seatIndex) ?? "BB";
    const node = buildPreflopOpenerVs3betNode(bandOfStack(effBb), pos, threeBettorPos);
    if (!node.unsupported) {
      const cell = node.matrix.cells.flat().find((c) => c.label === hand);
      if (cell && cell.count > 0) {
        const opts: GtoActionEV[] = Object.entries(cell.byBucket).map(([bucket, frequency]) => ({ bucket, frequency, evBb: 0 }));
        const b = pickByFrequency(opts, dial) ?? "fold";
        if (b === "allIn") return allIn(ctx);
        if (b === "call") return { kind: "call" };
        return { kind: "fold" };
      }
    }
    const s = strengthOf(h);
    if (s >= 0.74 || ["AKs", "AKo", "QQ", "KK", "AA"].includes(hand)) return allIn(ctx);
    if (s >= 0.64 && effBb >= 30) return { kind: "call" };
    return { kind: "fold" };
  }

  // --- リンプに直面 ---
  if (shape.raises.length === 0 && shape.limps.length > 0) {
    const s = strengthOf(h);
    const isoTo = (3.5 + shape.limps.length) * ctx.bb;
    if (pos === "BB") {
      if (s >= 0.6 && rand() < 0.8) return raiseTo(ctx, isoTo);
      if (s >= 0.66) return raiseTo(ctx, isoTo);
      return { kind: "check" };
    }
    if (effBb < 15 && s >= 0.6) return allIn(ctx);
    if (s >= 0.6) return raiseTo(ctx, isoTo);
    if (s >= 0.53 && (pos === "BTN" || pos === "SB") && rand() < 0.4) return { kind: "call" };
    return foldOrCheck(ctx);
  }

  return decideVsReraise(ctx, h, shape);
}

/** オールインに直面。25bb 以下は Nash のコールレンジ、深いオールインは勝率とポットオッズ。 */
function decideVsAllIn(
  ctx: BotContext,
  hand: string,
  h: number,
  jam: BotAction,
  shape: PreflopShape,
  dial: number,
): PlayerAction {
  const jammerPos = ctx.positions.get(jam.seatIndex) ?? "BTN";
  const riskBb = Math.min(ctx.toCall, ctx.hero.stack) / ctx.bb;
  const potOdds = ctx.toCall / (ctx.pot + ctx.toCall);
  const multiway = shape.before.filter((a, i) => i > shape.before.indexOf(jam) && a.kind === "call").length > 0;
  const firstAggression = shape.raises.length === 1;

  if (riskBb <= 25 && firstAggression && !multiway) {
    const opts = vsJamGtoActions({ jammerPos, heroPos: ctx.heroPos, riskBb, handClass: hand });
    if (opts) {
      const b = pickByFrequency(opts, dial) ?? "fold";
      return b === "call" ? { kind: "call" } : { kind: "fold" };
    }
  }
  // 深いオールイン・3ベット以降のオールイン: 相手のジャムのレンジを見積もり、勝率とポットオッズで決める。
  // 人間の極端なオーバーシャブに降りすぎないよう、Nash の 25bb のレンジを BTN の 25bb のレンジと合わせて広げる。
  const jamStack = Math.min(25, Math.max(8, riskBb));
  const base = jamRange(jammerPos, jamStack) ?? percentileRange(0, 0.2);
  const wide = jamRange("BTN", jamStack) ?? percentileRange(0, 0.35);
  // 3ベット・4ベットのオールインは、深いほど・回数が多いほど強い手だけになる。
  const villain = firstAggression ? unionRange(base, wide.map((v) => v * 0.6)) : percentileRange(0, shape.raises.length >= 3 ? (riskBb > 25 ? 0.035 : 0.06) : riskBb > 25 ? 0.08 : 0.12);
  const eq = eqVsRange(h, villain);
  const margin = multiway || (!firstAggression && ctx.opponents.length > 1) ? 0.06 : 0;
  return eq >= potOdds + margin ? { kind: "call" } : { kind: "fold" };
}

/** オープン+コーラーがいる所(スクイーズ / オーバーコール)。 */
function decideSqueeze(
  ctx: BotContext,
  hand: string,
  h: number,
  open: BotAction,
  openerPos: string,
  rand: () => number,
): PlayerAction {
  const eq = eqVsRange(h, openRange(openerPos, ctx.effStackBb));
  const s = strengthOf(h);
  const callers = ctx.actions.filter((a) => a.street === "preflop" && a.kind === "call").length;
  if (eq >= 0.58 || s >= 0.72) return raiseTo(ctx, (open.toAmount ?? ctx.currentBetToMatch) * (3.5 + callers));
  if (ctx.effStackBb < 20 && eq >= 0.52) return allIn(ctx);
  const potOdds = ctx.toCall / (ctx.pot + ctx.toCall);
  if (eq >= potOdds + 0.12 && s >= 0.52) return { kind: "call" };
  // 低頻度のスクイーズブラフ(ブロッカーのあるスーテッドエース)。
  if (/^A[2-5]s$/.test(hand) && ctx.effStackBb >= 30 && rand() < 0.3) {
    return raiseTo(ctx, (open.toAmount ?? ctx.currentBetToMatch) * (3.5 + callers));
  }
  return { kind: "fold" };
}

/** レイズの回数ごとの、最後にレイズした人のレンジの広さ(強い方からの割合)。 */
const RERAISE_RANGE = [0.3, 0.3, 0.1, 0.04, 0.025];

/**
 * 解にも表にも無い、レイズに直面した場面(3ベットを後ろで受けた・コールした後に 3ベットされた・リンプした後にレイズされた・4ベット以降)。
 * 最後にレイズした人のレンジに対する勝率を、人数と位置の分だけ割り引き、必要な勝率と比べる。
 * 以前はここだけ古い判断に任せていて、T5o や K5s で大きな 3ベットにコールしていた(オーナー指摘「下手な席がいる」)。
 */
function decideVsReraise(ctx: BotContext, h: number, shape: PreflopShape): PlayerAction | null {
  const last = shape.raises.at(-1);
  if (!last || ctx.toCall <= 0) return ctx.toCall <= 0 ? { kind: "check" } : null;
  const n = shape.raises.length;
  const eq = eqVsRange(h, percentileRange(0, RERAISE_RANGE[Math.min(n, RERAISE_RANGE.length - 1)]!));
  const call = Math.min(ctx.toCall, ctx.hero.stack);
  const potOdds = call / (ctx.pot + call);
  // 残りの大半を入れる場面では、コールしてフロップで降りる手は無い。オールインかフォールド。
  const committed = call >= ctx.hero.stack * 0.3;
  if (eq >= (n === 1 ? 0.6 : 0.55)) {
    if (committed || n >= 3 || ctx.effStackBb <= 40) return allIn(ctx);
    return raiseTo(ctx, ctx.currentBetToMatch * 2.4);
  }
  if (committed) return eq >= potOdds + 0.05 ? allIn(ctx) : { kind: "fold" };
  const others = ctx.opponents.length - 1;
  const ip = ctx.heroPos !== "SB" && ctx.heroPos !== "BB";
  return eq * (ip ? 0.9 : 0.8) - others * 0.05 >= potOdds ? { kind: "call" } : { kind: "fold" };
}
