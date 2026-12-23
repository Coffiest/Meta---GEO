import { describe, expect, it } from "vitest";
import { pickReviewOpponent } from "../src/geoTree.js";

const d = (sequenceNumber: number, seatIndex: number, street: string, bucket: string) => ({ sequenceNumber, seatIndex, street, bucket });

describe("棋譜解析で見比べる相手の選び方", () => {
  const hand = [d(1, 0, "preflop", "fold"), d(2, 1, "preflop", "raise2-5"), d(3, 2, "preflop", "call"), d(4, 3, "preflop", "call"), d(5, 2, "flop", "checkOrCall"), d(6, 3, "flop", "bet20-40"), d(7, 1, "flop", "fold"), d(8, 2, "flop", "checkOrCall"), d(9, 2, "turn", "checkOrCall")];
  it("今の街のベット → 前の街の順。降りた人は選ばない", () => {
    expect(pickReviewOpponent(hand, 3)?.sequenceNumber).toBe(2);
    expect(pickReviewOpponent(hand, 8)?.sequenceNumber).toBe(6);
    expect(pickReviewOpponent(hand, 9)?.sequenceNumber).toBe(6);
    expect(pickReviewOpponent(hand, 5)?.sequenceNumber).toBe(2);
  });
  it("誰も参加していなければ null", () => expect(pickReviewOpponent(hand, 2)).toBeNull());
});
