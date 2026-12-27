import { normalizeCallLikeAggression } from "./normalizeActions.js";

/**
 * ベットに直面した決定で、レイズが規則上できるか・コールに本当に払う額・勝てるポット(オーナー指摘 2026-12-27)。
 *
 * 「コールしかできない場面なのに、オールインやレイズを勧める」解説と、それを根拠にした緩手のバッジが出ていた。
 * また、相手が自分の残りより多く賭けたとき、払えない額のまま必要勝率を計算していた。
 *
 * レイズできないのは次のどれか(`handEngine` と同じ規則):
 *  - 残りがコール額以下(コール=全額)
 *  - ほかに、まだチップの残っている相手がいない
 *  - 自分が行動したあとに来たのが、最小レイズに届かないオールインだけ(ベットが再開されていない)
 */
export interface CallFacts {
  canRaise: boolean;
  /** 実際に払うコール額(残りが上限)。 */
  call: number;
  /** コールしたときに勝てる、いまのポット(自分が張り合えない分は除く)。 */
  pot: number;
}

export interface CallFactsHand {
  bigBlind: number;
  seats: readonly { seatIndex: number; startingStack: number }[];
  actions: readonly { sequenceNumber: number; seatIndex: number; street: string; kind: string; toAmount: number | null; potBefore: number }[];
}

/** ベットに直面していない決定・記録に無い手なら null。 */
export function readCallFacts(hand: CallFactsHand, sequenceNumber: number): CallFacts | null {
  const actions = normalizeCallLikeAggression(hand.actions);
  const me = actions.find((a) => a.sequenceNumber === sequenceNumber);
  if (!me) return null;
  const left = new Map(hand.seats.map((s) => [s.seatIndex, s.startingStack]));
  const folded = new Set<number>();
  let street = "";
  let put = new Map<number, number>();
  let top = 0;
  let fullRaise = hand.bigBlind;
  let shortRaises = 0;
  /** 最後にベットが開いてから行動した席。 */
  let acted = new Set<number>();
  for (const a of actions) {
    if (a.street !== street) {
      street = a.street;
      put = new Map();
      top = street === "preflop" ? hand.bigBlind : 0;
      fullRaise = hand.bigBlind;
      shortRaises = 0;
      acted = new Set();
    }
    if (a.sequenceNumber === sequenceNumber) break;
    const seat = a.seatIndex;
    if (a.kind === "postAnte") {
      left.set(seat, (left.get(seat) ?? 0) - (a.toAmount ?? 0));
      continue;
    }
    const before = put.get(seat) ?? 0;
    // ブラインドの記録は投入額、それ以外はそのストリートの合計額。
    const to = a.kind === "postBlind" ? before + (a.toAmount ?? 0) : (a.toAmount ?? before);
    left.set(seat, (left.get(seat) ?? 0) - (to - before));
    put.set(seat, to);
    if (a.kind === "postBlind") {
      top = Math.max(top, to);
      continue;
    }
    if (a.kind === "fold") folded.add(seat);
    if (to > top) {
      const up = to - top;
      shortRaises += up;
      if (up >= fullRaise || shortRaises >= fullRaise) {
        fullRaise = Math.max(up, up >= fullRaise ? 0 : shortRaises);
        shortRaises = 0;
        acted = new Set();
      }
      top = to;
    }
    acted.add(seat);
  }
  const hero = me.seatIndex;
  const mine = put.get(hero) ?? 0;
  let facing = 0;
  for (const [s, v] of put) if (s !== hero && !folded.has(s)) facing = Math.max(facing, v - mine);
  if (facing <= 0) return null;
  const mineLeft = left.get(hero) ?? 0;
  const call = Math.min(facing, mineLeft);
  let unmatched = 0;
  for (const [s, v] of put) if (s !== hero) unmatched += Math.max(0, v - (mine + call));
  const someoneLeft = hand.seats.some((s) => s.seatIndex !== hero && !folded.has(s.seatIndex) && (left.get(s.seatIndex) ?? 0) > 0);
  return { canRaise: mineLeft > facing && someoneLeft && !acted.has(hero), call, pot: me.potBefore - unmatched };
}
