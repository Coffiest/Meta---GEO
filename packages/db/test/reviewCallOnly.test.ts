import { describe, expect, it } from "vitest";
import { ARTICLE_RULES, judgeCoach } from "@meta-geo/engine";
import { applyNotionGrades, attachStrategies } from "../src/reviewStrategy.js";

const act = (sequenceNumber: number, seatIndex: number, street: string, kind: string, toAmount: number | null, potBefore: number) => ({ sequenceNumber, seatIndex, street, kind, toAmount, potBefore });

/** セットで、残りを全部入れるコール。以前は「チェックレイズする手だよ」と言って緩手にしていた。 */
const hand = {
  buttonFixedPos: 0, levelBigBlind: 200, board: ["7s", "Kd", "2c", "9h", "3d"],
  seats: [
    { seatIndex: 0, startingStack: 20000, holeCards: ["Ah", "Kh"] },
    { seatIndex: 1, startingStack: 10000, holeCards: [] },
    { seatIndex: 2, startingStack: 4000, holeCards: ["7h", "7d"] },
  ],
  actions: [
    act(1, 1, "preflop", "postBlind", 100, 0), act(2, 2, "preflop", "postBlind", 200, 100),
    act(3, 0, "preflop", "raise", 500, 300), act(4, 1, "preflop", "fold", null, 800), act(5, 2, "preflop", "call", 500, 800),
    act(6, 2, "flop", "check", null, 1100), act(7, 0, "flop", "bet", 9000, 1100), act(8, 2, "flop", "call", 3500, 10100),
  ],
};

describe("レイズできない場面の判定(オーナー指摘)", () => {
  it("レイズしなかったことを咎めない。必要勝率は本当に払う額で計算する", () => {
    const v = judgeCoach({ ...hand, seatCount: 6, bigBlind: 200 }, 8)!;
    expect(v).toMatchObject({ id: "oddsCall", grade: "best", callOnly: true, raiseOption: false });
    expect(v.callBb).toBeCloseTo(17.5);
    expect(v.requiredEquity).toBeCloseTo(3500 / (1100 + 3500 + 3500), 5);
  });
  it("チェックレイズの表でも緩手にならず、最善になる", () => {
    const d = {
      sequenceNumber: 8, street: "flop", seatIndex: 2, heroPos: "BB", effStackBb: 17.5, potBb: 50.5, facingSizeBb: 45, analyzable: true, outOfScopeReason: "facingAllIn",
      actionTaken: { kind: "call", bucket: "checkOrCall", toAmount: 3500 }, gtoActions: null, classification: null, evLossBb: null, strategy: null, article: null, coach: null,
    };
    const list = [d] as unknown as Parameters<typeof attachStrategies>[1];
    attachStrategies(hand as unknown as Parameters<typeof attachStrategies>[0], list);
    applyNotionGrades(list);
    expect(list[0]!.classification).toBe("best");
    expect(list[0]!.article?.id).toBe("spot-call-only-post-call");
  });
  it("レイズできない場面用の解説は、オールインやレイズを勧めない", () => {
    const rules = ARTICLE_RULES.filter((r) => r.when.callOnly);
    expect(rules).toHaveLength(4);
    for (const r of rules) expect(r.summary).not.toMatch(/オールイン|レイズしよう|3ベット|4ベット/);
  });
});
