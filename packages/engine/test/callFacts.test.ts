import { describe, expect, it } from "vitest";
import { readCallFacts } from "../src/review/callFacts.js";

const act = (sequenceNumber: number, seatIndex: number, street: string, kind: string, toAmount: number | null, potBefore: number) => ({ sequenceNumber, seatIndex, street, kind, toAmount, potBefore });
const seats = (...stacks: number[]) => stacks.map((startingStack, seatIndex) => ({ seatIndex, startingStack }));

describe("レイズできるか・本当に払う額(readCallFacts)", () => {
  const blinds = [act(1, 1, "preflop", "postBlind", 100, 0), act(2, 2, "preflop", "postBlind", 200, 100)];
  it("残りより大きいベットには、コールしかできない。払うのは残りだけで、張り合えない分はポットに数えない", () => {
    const actions = [...blinds, act(3, 0, "preflop", "raise", 5000, 300), act(4, 1, "preflop", "fold", null, 5300), act(5, 2, "preflop", "call", 1000, 5300)];
    // BB は 200 出して残り 800。相手の 5000 のうち 4000 は張り合えない。
    expect(readCallFacts({ bigBlind: 200, seats: seats(10000, 10000, 1000), actions }, 5)).toEqual({ canRaise: false, call: 800, pot: 1300 });
  });
  it("相手が全員オールインなら、自分に残りがあってもレイズできない", () => {
    const actions = [...blinds, act(3, 0, "preflop", "allIn", 1000, 300), act(4, 1, "preflop", "fold", null, 1300), act(5, 2, "preflop", "call", 1000, 1300)];
    expect(readCallFacts({ bigBlind: 200, seats: seats(1000, 10000, 10000), actions }, 5)).toMatchObject({ canRaise: false, call: 800, pot: 1300 });
  });
  it("後ろにチップのある相手がいれば、レイズできる", () => {
    const actions = [...blinds, act(3, 0, "preflop", "allIn", 1000, 300), act(4, 1, "preflop", "call", 1000, 1300)];
    expect(readCallFacts({ bigBlind: 200, seats: seats(1000, 10000, 10000), actions }, 4)).toMatchObject({ canRaise: true, call: 900 });
  });
  it("最小レイズに届かないオールインでは、もう行動した人はレイズし直せない", () => {
    const actions = [...blinds, act(3, 0, "preflop", "raise", 600, 300), act(4, 1, "preflop", "allIn", 800, 900), act(5, 2, "preflop", "call", 800, 1600), act(6, 0, "preflop", "call", 800, 2200)];
    const hand = { bigBlind: 200, seats: seats(10000, 800, 10000), actions };
    expect(readCallFacts(hand, 5)).toMatchObject({ canRaise: true });
    expect(readCallFacts(hand, 6)).toMatchObject({ canRaise: false, call: 200 });
  });
  it("ベットに直面していなければ null", () => {
    expect(readCallFacts({ bigBlind: 200, seats: seats(9000, 9000, 9000), actions: [...blinds, act(3, 0, "preflop", "call", 200, 300), act(4, 1, "preflop", "call", 200, 500), act(5, 2, "preflop", "check", null, 600)] }, 5)).toBeNull();
  });
});
