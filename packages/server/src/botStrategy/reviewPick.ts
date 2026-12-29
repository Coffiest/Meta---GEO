import { CLASSIFICATION_ORDER, gradeLastDecision, type Classification, type ExtractHand, type Leaks } from "@meta-geo/db";
import { cardToString, normalizeCallLikeAggression, type HandEngine, type PlayerAction } from "@meta-geo/engine";
import type { BotContext } from "./context.js";
import { pickByDial } from "./persona.js";
import { buttonSizes } from "./sizes.js";

/**
 * 打てる手を、打つ前に棋譜解析と同じ規則で採点して、いちばん良いバッジの手を選ぶ(オーナー指示 2026-12-28)。
 * 採点は `gradeLastDecision`(棋譜解析そのもの)なので、採点の規則を変えれば打ち方も一緒に変わる。
 * 見るのは自分の手札・開いているボード・これまでの手順だけ。ほかの席の手札は採点に渡さない。
 */
const TOP: ReadonlySet<Classification> = new Set(["artistic", "best", "great"]);
/** バッジの付かない手は、定石手と同じ扱い(悪い手より良く、最善より下)。 */
const scoreOf = (c: Classification | null) => (c === null ? CLASSIFICATION_ORDER.book : TOP.has(c) ? 0 : CLASSIFICATION_ORDER[c]);

/** いま分かっていることだけで作った、途中までのハンド。 */
export function handSoFar(hand: HandEngine, ctx: BotContext): ExtractHand {
  const actions = hand.getEvents().flatMap((e) =>
    typeof e["seatIndex"] === "number" && typeof e["street"] === "string"
      ? [
          {
            sequenceNumber: e["sequenceNumber"] as number,
            seatIndex: e["seatIndex"],
            street: e["street"],
            kind: e["type"] as string,
            toAmount: ((e["toAmount"] ?? e["amount"]) as number | undefined) ?? null,
            potBefore: (e["potBefore"] as number | undefined) ?? 0,
          },
        ]
      : [],
  );
  return {
    buttonFixedPos: hand.getPublicState().buttonFixedPos,
    levelBigBlind: ctx.bb,
    board: ctx.board.map(cardToString),
    seats: ctx.seats.map((s) => ({
      seatIndex: s.seatIndex,
      userId: s.playerId,
      startingStack: s.startStack,
      holeCards: s.seatIndex === ctx.seatIndex ? ctx.hole.map(cardToString) : [],
    })),
    actions: normalizeCallLikeAggression(actions),
  };
}

export type Grader = (a: PlayerAction) => Classification | null;

export function graderOf(base: ExtractHand, ctx: BotContext, leaks: ReadonlyMap<string, Leaks>): Grader {
  const bySeat = new Map(ctx.seats.flatMap((s) => (leaks.has(s.playerId) ? [[s.seatIndex, leaks.get(s.playerId)!] as const] : [])));
  const sequenceNumber = Math.max(-1, ...base.actions.map((a) => a.sequenceNumber)) + 1;
  return (a) => {
    const toAmount = a.kind === "allIn" ? ctx.maxTo : a.kind === "call" ? Math.min(ctx.currentBetToMatch, ctx.maxTo) : (a.toAmount ?? null);
    const next = { sequenceNumber, seatIndex: ctx.seatIndex, street: ctx.street, kind: a.kind, toAmount, potBefore: ctx.pot };
    return gradeLastDecision({ ...base, actions: [...base.actions, next] }, ctx.hero.playerId, bySeat)?.classification ?? null;
  };
}

/** 打てる手の一覧(額は画面のボタンにあるものだけ)。プリフロップの額は土台の判断に任せるので、レイズは1つ。 */
function candidates(ctx: BotContext, base: PlayerAction, grade: Grader): PlayerAction[] {
  const out: PlayerAction[] = ctx.toCall > 0 ? [{ kind: "fold" }, { kind: "call" }] : [{ kind: "check" }];
  if (!ctx.canRaise || ctx.toCall >= ctx.hero.stack || !ctx.opponents.some((o) => o.status === "active")) return out;
  // フロップで、プリフロップのレイザーより先には打たない(ドンクしない)。採点が付かないだけのチェックを、打つ手に取り替えない。
  const raiser = ctx.actions.filter((a) => a.street === "preflop" && ["raise", "bet", "allIn"].includes(a.kind)).at(-1)?.seatIndex;
  const donk =
    ctx.street === "flop" && ctx.toCall === 0 && raiser !== undefined && raiser !== ctx.seatIndex &&
    ctx.opponents.some((o) => o.seatIndex === raiser && o.status === "active") &&
    !ctx.actions.some((a) => a.street === "flop" && a.seatIndex === raiser);
  // 例外は、チェックそのものが緩手以下と採点される場面(低くつながったボードなど)だけ。
  if (donk && scoreOf(grade({ kind: "check" })) <= CLASSIFICATION_ORDER.book) return out;
  const kind = ctx.currentBetToMatch > 0 ? "raise" : "bet";
  let sizes = buttonSizes(ctx);
  if (ctx.street === "preflop") {
    const want = base.toAmount ?? (ctx.currentBetToMatch <= ctx.bb ? ctx.bb * 2.3 : ctx.currentBetToMatch * 3);
    sizes = sizes.sort((a, b) => Math.abs(a - want) - Math.abs(b - want)).slice(0, 1);
  }
  // ポットの2割に届かないベットは打たない(上手い人はまず使わない額で、下手に見える)。
  if (ctx.street !== "preflop" && kind === "bet") sizes = sizes.filter((to) => to - ctx.hero.streetContribution >= ctx.pot * MIN_BET);
  out.push(...sizes.map((toAmount) => ({ kind, toAmount }) as PlayerAction));
  // ポットの2.5倍を超えるオールインは、採点が「サイズは何でもよい」とする手でも選ばない(降りられるだけの手になる)。
  if (ctx.street === "preflop" ? ctx.effStackBb <= 25 : ctx.hero.stack <= ctx.pot * 2.5) out.push({ kind: "allIn" });
  return out;
}

const same = (a: PlayerAction, b: PlayerAction) => a.kind === b.kind && (a.toAmount ?? 0) === (b.toAmount ?? 0);
/** 期待値の差がこれ以内(ポットの割合)なら「どれでもよい」とみなし、乱数の値で決める。 */
const CLOSE = 0.03;
/** ベットの下限(ポットの割合)。 */
const MIN_BET = 0.195;
const AGGRESSIVE: ReadonlySet<string> = new Set(["bet", "raise", "allIn"]);
/** バッジの差より期待値を取る、見積もりの差(ポットの割合)。 */
const MUCH_BETTER = 0.15;

/**
 * 打てる手を全部採点し、いちばん良いバッジの手の中から選ぶ。
 * バッジが同点の手は、期待値の見積もり `value` が高い手。差がほとんど無ければ `dial`(大きいほど攻める手)で決める。
 * プリフロップ(`value` なし)は、土台の手が同点に入っていればそのまま(GTO の頻度で選んであるため)。
 * @returns 選んだ手と、迷いやすさ(0 = 一目で決まる 〜 1 = どれでもよい)。
 */
export function pickBestGraded(
  ctx: BotContext,
  base: PlayerAction,
  grade: Grader,
  dial: number,
  value?: (a: PlayerAction) => number,
): { action: PlayerAction; doubt: number } {
  const baseScore = scoreOf(grade(base));
  if (!value && baseScore === 0) return { action: base, doubt: 0.4 };
  const graded = [base, ...candidates(ctx, base, grade).filter((c) => !same(c, base))].map((a, i) => ({ a, s: i === 0 ? baseScore : scoreOf(grade(a)) }));
  const best = Math.min(...graded.map((g) => g.s));
  const valued = graded.map((g) => ({ ...g, v: value?.(g.a) ?? 0 }));
  const topValue = Math.max(...valued.filter((g) => g.s === best).map((g) => g.v));
  // 最善のバッジの手が、悪くない別の手より見積もりで大きく損なら(勝率の無い手での多人数へのブラフなど)、打たない方も候補に入れる。
  const top = valued.filter((g) => g.s === best || (!AGGRESSIVE.has(g.a.kind) && g.s <= CLASSIFICATION_ORDER.book && g.v >= topValue + MUCH_BETTER));
  if (!value && baseScore === best) return { action: base, doubt: Math.min(1, top.length / 4) };
  const max = Math.max(...top.map((t) => t.v));
  const close = top.filter((t) => t.v >= max - CLOSE);
  const kind = pickByDial([...new Set(close.map((t) => t.a.kind))].map((bucket) => ({ bucket, frequency: 1 })), dial)!.bucket;
  const action = close.filter((t) => t.a.kind === kind).reduce((x, y) => (y.v > x.v ? y : x)).a;
  return { action, doubt: Math.min(1, (close.length - 1) / 3) };
}
