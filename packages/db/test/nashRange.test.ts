import { describe, expect, it } from "vitest";
import { analyzeExtractedHand } from "../src/review.js";
import { nashRange, vsJamGtoActions } from "../src/reviewGto.js";
import { EV_LABELS } from "../src/preflopEvModel.js";

const hand = (stack: number, acts: [number, string, number | null][], hole: string[]) =>
  ({
    buttonFixedPos: 0,
    levelBigBlind: 100,
    board: [],
    seats: [0, 1, 2, 3, 4, 5].map((i) => ({ seatIndex: i, userId: `u${i}`, startingStack: stack, holeCards: hole })),
    actions: [[1, "postBlind", 50], [2, "postBlind", 100], [2, "postAnte", 100], ...acts].map(([seatIndex, kind, toAmount], sequenceNumber) => ({
      sequenceNumber, seatIndex, street: "preflop", kind, toAmount, potBefore: 0,
    })),
  }) as unknown as Parameters<typeof analyzeExtractedHand>[0];

describe("短いスタックのレンジは評価と同じ解から作る", () => {
  it("オールインへのコールの頻度が、169通りすべてで評価と一致する", () => {
    for (const [jammerPos, heroPos, stackBb] of [["SB", "BB", 2], ["BTN", "BB", 8], ["UTG", "CO", 14]] as const) {
      const r = nashRange({ heroPos, jammerPos, stackBb })!;
      EV_LABELS.forEach((handClass, i) => {
        const f = vsJamGtoActions({ jammerPos, heroPos, riskBb: stackBb, handClass })!.find((a) => a.bucket === "call")!.frequency;
        expect(Math.abs(Number(r.hero[i]) / 9 - f)).toBeLessThan(0.06);
      });
    }
  });
  it("オールインに直面した決定と、10bb 未満のオープンに付く", () => {
    const facing = analyzeExtractedHand(hand(800, [[3, "allIn", 800], [4, "fold", null]], ["Ah", "10c"]), "u4")!.decisions[0]!;
    expect(facing.nashRange).toMatchObject({ kind: "call", stackBb: 8, opponents: [{ pos: "UTG" }] });
    const open = analyzeExtractedHand(hand(800, [[3, "allIn", 800]], ["Ah", "Kc"]), "u3")!.decisions[0]!;
    expect(open.nashRange!.kind).toBe("jam");
    expect(open.nashRange!.opponents[0]!.pos).toBe("BB");
    // 帯の頻度もレンジと同じ(オールインかフォールドだけ)
    expect(open.gtoActions!.filter((a) => a.frequency > 0 && a.bucket !== "allIn" && a.bucket !== "fold")).toEqual([]);
    expect(open.gtoActions!.find((a) => a.bucket === "allIn")!.frequency).toBeGreaterThan(0.9);
    expect(analyzeExtractedHand(hand(4000, [[3, "raise", 200]], ["Ah", "Kc"]), "u3")!.decisions[0]!.nashRange).toBeUndefined();
  });
});
