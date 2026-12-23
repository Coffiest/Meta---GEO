import { describe, expect, it } from "vitest";
import { positionLabelsForState } from "../src/lib/position";
import { buildTournamentReplay } from "../src/lib/replay";
import type { TournamentReviewHand } from "../src/lib/reviewApi";

/** 4人・ボタンは席2。BB(席5)は残り 300(0.3bb)しか無く、出せるだけ出してオールイン。 */
function handWithShortBb(): TournamentReviewHand {
  const seat = (seatIndex: number, startingStack: number) => ({
    seatIndex,
    userId: `u${seatIndex}`,
    startingStack,
    holeCards: [],
    displayName: `P${seatIndex}`,
    avatarKey: null,
  });
  const act = (sequenceNumber: number, seatIndex: number, kind: string, toAmount: number | null, potBefore: number) => ({
    sequenceNumber,
    seatIndex,
    street: "preflop",
    kind,
    toAmount,
    potBefore,
  });
  return {
    handId: "h",
    handNumber: 44,
    heroUserId: "u0",
    decisions: [],
    timeline: {
      buttonFixedPos: 2,
      levelSmallBlind: 500,
      levelBigBlind: 1000,
      levelAnte: 1000,
      board: [],
      potTotal: 1300,
      seats: [seat(0, 80_000), seat(2, 19_000), seat(3, 13_500), seat(5, 300)],
      actions: [act(0, 3, "postBlind", 500, 0), act(1, 5, "postBlind", 300, 500), act(2, 0, "call", 500, 800), act(3, 2, "fold", null, 1300)],
    },
  } as unknown as TournamentReviewHand;
}

describe("棋譜解析の卓のポジション", () => {
  it("BB のチップが足りなくても、席の名前が手の表記(UTG call)と同じになる", () => {
    const hand = handWithShortBb();
    const { steps } = buildTournamentReplay([hand], "u0");
    const { snapshot } = steps[steps.length - 1]!;
    expect(snapshot.smallBlindSeat).toBe(3);
    expect(snapshot.bigBlindSeat).toBe(5);
    const labels = positionLabelsForState(snapshot, 6);
    expect([0, 2, 3, 5].map((seat) => labels.get(seat))).toEqual(["UTG", "BTN", "SB", "BB"]);
  });
});
