/**
 * 棋譜解析のプリフロップで、どんな手順でも必ず自分と相手のレンジを出す(オーナー指示 2026-12-28)。
 *
 * サーバーの判定に使う場面(`gtowScene`)は、コールの入った手順や、オールインから始まる手順などを持っていない。
 * そこで、特訓と同じ解の木(`public/trainer/<スタック>.json`)の全部の場面と、実際の手順の違いを点数にして、
 * いちばん近い場面を選ぶ。同じ手順があれば必ずそれになる。場面ごとの条件分けではないので、出ない手順が残らない。
 * 相手のレンジも同じやり方で、その人が最後に行動した場面から作る。
 * 実際の頻度がほぼ 0 の行動は、空の表にならないよう次に近い場面へ送る。
 * **表示だけに使う。バッジの判定には使わない。**
 */
import { normalizeCallLikeAggression } from "@meta-geo/engine/src/review/normalizeActions.js";
import { reviewPositions } from "@meta-geo/engine/src/review/reviewPositions.js";
import { actorsOf, combosOfHand, trainerColor, trainerOpponentRanges, trainerOwnRange, type RangeView } from "./rangeView";
import { actionLabel, TRAINER_POSITIONS, type TrainerData } from "./trainer";

export const LINE_STACKS = [100, 60, 40, 30, 20, 12] as const;

type Kind = "F" | "C" | "R" | "J";
/** seat は 8人卓の席(UTG=0 … BB=7)。to はレイズの額(bb)。 */
type Move = { seat: number; kind: Kind; to: number };
export type PreflopLine = { hero: number; moves: Move[]; stack: number; callOnly: boolean };

/** 6人卓の席の名前を、8人卓の席にする(後ろの6席を使う)。 */
const SEAT: Record<string, number> = { UTG: 2, HJ: 3, CO: 4, BTN: 5, SB: 6, BB: 7 };
const NAME = ["UTG", "UTG", "UTG", "HJ", "CO", "BTN", "SB", "BB"];

/** 実際のハンドから、この決定の直前までの手順を作る。 */
export function preflopLineOf(
  ctx: {
    actions: readonly { sequenceNumber?: number; seatIndex: number; street: string; kind: string; toAmount?: number | null }[];
    buttonFixedPos: number;
    seatCount: number;
    /** 配られた席。解き直しのように手順が途中で切れているときに要る。 */
    seatIndexes?: readonly number[];
  },
  decision: { sequenceNumber: number; seatIndex: number; effStackBb: number; callOnly?: unknown },
): PreflopLine | null {
  const pre = normalizeCallLikeAggression(ctx.actions.filter((a) => a.street === "preflop").map((a) => ({ ...a, toAmount: a.toAmount ?? null })));
  const bb = Math.max(0, ...pre.filter((a) => a.kind === "postBlind").map((a) => a.toAmount ?? 0));
  if (!bb) return null;
  const { strategy } = reviewPositions({
    seatIndexes: ctx.seatIndexes ?? [...new Set(pre.map((a) => a.seatIndex))],
    buttonFixedPos: ctx.buttonFixedPos,
    seatCount: ctx.seatCount,
    actions: pre,
  });
  const hero = SEAT[strategy.get(decision.seatIndex) ?? ""];
  if (hero === undefined) return null;
  const moves: Move[] = [];
  for (const a of pre) {
    if ((a.sequenceNumber ?? Infinity) >= decision.sequenceNumber) break;
    if (a.kind.startsWith("post")) continue;
    const seat = SEAT[strategy.get(a.seatIndex) ?? ""];
    if (seat === undefined) continue;
    const kind: Kind = a.kind === "fold" ? "F" : a.kind === "allIn" ? "J" : a.kind === "raise" || a.kind === "bet" ? "R" : "C";
    moves.push({ seat, kind, to: (a.toAmount ?? 0) / bb });
  }
  // 短いオールインに向き合うときは、そのオールインの額が実際に懸かるスタック。
  const last = moves.filter((m) => m.kind === "R" || m.kind === "J").at(-1);
  const stack = last?.kind === "J" ? Math.min(decision.effStackBb, last.to) : decision.effStackBb;
  return { hero, moves, stack, callOnly: !!decision.callOnly };
}

/** いちばん近いスタックの解(比で比べる)。 */
export function lineStack(stackBb: number): number {
  const off = (s: number) => Math.abs(Math.log(s / Math.max(1, stackBb)));
  return LINE_STACKS.reduce((a, b) => (off(b) < off(a) ? b : a));
}

// ---------- 手順の近さ ----------

type Shape = {
  actor: number;
  raises: number;
  jam: boolean;
  first: number;
  last: number;
  lastTo: number;
  /** 自分の最後の行動(まだなら空)と、自分がレイズした回数。 */
  own: string;
  ownRaises: number;
  limps: number;
  /** 最後のレイズのあとのコール。 */
  callers: number[];
  live: number[];
};

function shapeOf(actor: number, moves: readonly Move[]): Shape {
  const s: Shape = { actor, raises: 0, jam: false, first: -1, last: -1, lastTo: 1, own: "", ownRaises: 0, limps: 0, callers: [], live: [] };
  const live = new Set<number>();
  for (const m of moves) {
    if (m.kind === "F") live.delete(m.seat);
    else if (m.seat !== actor) live.add(m.seat);
    if (m.seat === actor) s.own = m.kind === "J" ? "R" : m.kind;
    if (m.kind === "C") {
      if (s.raises === 0) s.limps++;
      else s.callers.push(m.seat);
    } else if (m.kind !== "F") {
      s.raises++;
      if (s.first < 0) s.first = m.seat;
      s.last = m.seat;
      s.lastTo = m.to || s.lastTo;
      s.jam = m.kind === "J";
      s.callers = [];
      if (m.seat === actor) s.ownRaises++;
    }
  }
  s.live = [...live];
  return s;
}

const seatGap = (a: number, b: number, w: number) => (a === b || a < 0 || b < 0 ? 0 : w * (1 + Math.abs(a - b)));

/** 2つの手順の違い。大事なものほど重い(オールインか > 自分がもう動いたか > レイズの回数 > 誰が > いくら)。 */
function distance(a: Shape, b: Shape): number {
  return (
    (a.jam !== b.jam ? 120 : 0) +
    (a.own !== b.own ? 90 : 0) +
    Math.abs(Math.min(a.raises, 5) - Math.min(b.raises, 5)) * 70 +
    Math.abs(a.ownRaises - b.ownRaises) * 20 +
    Math.abs(a.callers.length - b.callers.length) * 12 +
    (a.callers.join() === b.callers.join() ? 0 : 2) +
    ((a.limps > 0) !== (b.limps > 0) ? 10 : 0) +
    Math.abs(a.limps - b.limps) * 2 +
    seatGap(a.last, b.last, 3) +
    seatGap(a.first, b.first, 2) +
    Math.abs(a.live.length - b.live.length) * 4 +
    [...a.live.filter((x) => !b.live.includes(x)), ...b.live.filter((x) => !a.live.includes(x))].length * 1.5 +
    (a.jam && b.jam ? 0 : 6 * Math.abs(Math.log(a.lastTo / b.lastTo)))
  );
}

const shapes = new WeakMap<TrainerData, { pa: string; shape: Shape }[]>();
function shapesOf(data: TrainerData) {
  let list = shapes.get(data);
  if (!list) {
    list = Object.entries(data.nodes).map(([pa, n]) => ({
      pa,
      shape: shapeOf(
        TRAINER_POSITIONS.indexOf(n.actor),
        actorsOf(pa).map(({ code, seat }) => ({
          seat,
          kind: code === "F" ? "F" : code === "RAI" ? "J" : code.startsWith("R") ? "R" : "C",
          to: code === "RAI" ? data.stack : code.startsWith("R") ? Number(code.slice(1)) : 0,
        })),
      ),
    }));
    shapes.set(data, list);
  }
  return list;
}

/**
 * その行動に当たるデータの行動。レイズは額のいちばん近いもの。
 * 解がその行動を持たない場面(オープンの代わりのリンプ、3ベットへのコールなど)は、降りずに続ける手の全部で代える。
 */
function codesFor(data: TrainerData, pa: string, m: Move): string[] {
  const codes = data.nodes[pa]!.a.map((x) => x.c).filter((c) => c !== "F");
  const passive = codes.filter((c) => c === "C" || c === "X");
  if (m.kind === "C") return passive.length ? passive : codes;
  const sized = codes.filter((c) => c.startsWith("R") && c !== "RAI");
  if (codes.includes("RAI") && (m.kind === "J" || sized.length === 0)) return ["RAI"];
  if (sized.length === 0) return codes;
  const off = (c: string) => Math.abs(Math.log(Number(c.slice(1)) / Math.max(m.to, 0.1)));
  return [sized.reduce((a, b) => (off(b) < off(a) ? b : a))];
}

/** その場面まで残っていて、`codes` の行動をする手の重み(`codes` が無ければ、残っている手)。 */
function weightsAt(data: TrainerData, pa: string, codes?: readonly string[]): number[] {
  const node = data.nodes[pa]!;
  const actor = TRAINER_POSITIONS.indexOf(node.actor);
  const w = Array.from({ length: 169 }, (_, h) => (codes ? node.a.reduce((n, a) => n + (codes.includes(a.c) ? (a.s[h] ?? 0) : 0), 0) : 1));
  for (const s of actorsOf(pa)) {
    if (s.seat !== actor) continue;
    const a = data.nodes[s.before]?.a.find((x) => x.c === s.code);
    if (a) for (let h = 0; h < 169; h++) w[h]! *= a.s[h] ?? 0;
  }
  return w;
}

/** これより少ない(全1326通りのうちの割合)レンジは、ほぼ空の表になるので使わない。 */
const MIN_SHARE = 0.005;
const shareOf = (w: readonly number[]) => w.reduce((n, x, h) => n + x * combosOfHand(h), 0) / 1326;

/** 同じ席の、いちばん近い場面。`move` があれば、その行動をする手がある場面から選ぶ。 */
function nearest(data: TrainerData, want: Shape, move?: Move): string | null {
  const near = shapesOf(data)
    .filter((x) => x.shape.actor === want.actor)
    .map((x) => ({ pa: x.pa, d: distance(want, x.shape) }))
    .sort((a, b) => a.d - b.d);
  return (near.find(({ pa }) => shareOf(weightsAt(data, pa, move && codesFor(data, pa, move))) >= MIN_SHARE) ?? near[0])?.pa ?? null;
}

// ---------- レンジ ----------

/** その人が最後にした行動から、いま持っている手。 */
function heldRange(data: TrainerData, moves: readonly Move[], seat: number): RangeView | null {
  const k = moves.map((m) => m.seat).lastIndexOf(seat);
  const move = moves[k]!;
  const pa = nearest(data, shapeOf(seat, moves.slice(0, k)), move);
  if (pa === null) return null;
  const w = weightsAt(data, pa, codesFor(data, pa, move));
  const code = move.kind === "C" ? "C" : move.kind === "J" ? "RAI" : "R";
  const label = move.kind === "C" ? "コール" : move.kind === "J" ? "オールイン" : "レイズ";
  return { pos: NAME[seat]!, cells: w.map((x) => (x > 0 ? [{ label, color: trainerColor(code), w: Math.min(1, x) }] : [])) };
}

/** この手順での、自分と相手のレンジ。 */
export function lineRanges(data: TrainerData, line: PreflopLine): { pa: string; mine: RangeView; opponents: RangeView[] } | null {
  const want = shapeOf(line.hero, line.moves);
  const pa = nearest(data, want);
  const own = pa === null ? null : trainerOwnRange(data, pa, data.stack);
  if (pa === null || !own) return null;
  const mine: RangeView = { ...own, pos: NAME[line.hero]!, stack: data.stack };
  if (line.callOnly) {
    // コールかフォールドしか選べないので、レイズする手はコールに含める(できない行動を勧めない)。
    const node = data.nodes[pa]!;
    mine.cells = node.a[0]!.s.map((_, h) => {
      const fold = Math.min(1, node.a.find((a) => a.c === "F")?.s[h] ?? 0);
      const any = node.a.some((a) => (a.s[h] ?? 0) > 0);
      return [
        { label: actionLabel("C", data.stack), color: trainerColor("C"), w: any ? 1 - fold : 0 },
        { label: actionLabel("F", data.stack), color: trainerColor("F"), w: fold },
      ].filter((s) => s.w > 0.0005);
    });
  }
  // 最後にレイズした人を先頭に、残っている相手を並べる。誰も参加していなければ、これから動く人の対応。
  const live = want.live.sort((a, b) => Number(b === want.last) - Number(a === want.last) || a - b);
  const opponents = live.length
    ? live.flatMap((s) => heldRange(data, line.moves, s) ?? [])
    : trainerOpponentRanges(data, pa, data.stack).map((v) => ({ ...v, pos: NAME[TRAINER_POSITIONS.indexOf(v.pos as (typeof TRAINER_POSITIONS)[number])]! }));
  return { pa, mine, opponents };
}
