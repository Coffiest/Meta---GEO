import { describe, expect, it } from "vitest";
import type { TournamentReviewHand } from "@/lib/reviewApi";
import { buildReviewReport, reviewReportText } from "@/lib/reviewReport";

const act = (sequenceNumber: number, seatIndex: number, street: string, kind: string, toAmount: number | null, potBefore: number) => ({ sequenceNumber, seatIndex, street, kind, toAmount, potBefore });
const decision = (sequenceNumber: number, seatIndex: number, bucket: string) => ({
  sequenceNumber, seatIndex, street: "preflop", analyzable: true, outOfScopeReason: null, heroPos: "BTN", effStackBb: 50, potBb: 2.5, facingSizeBb: null,
  actionTaken: { kind: bucket, bucket, toAmount: null }, gtoActions: [{ bucket, frequency: 1, evBb: 0 }], evLossBb: 0, classification: "best", actionName: bucket,
  geo: { sampleSize: 9000, options: [], matrix: { big: "x".repeat(1000) } }, strategy: null,
});
const hand = {
  handId: "h1", handNumber: 3, heroUserId: "me", decisions: [decision(4, 0, "raise2-5")], opponentDecisions: [decision(5, 1, "fold")],
  timeline: {
    buttonFixedPos: 0, levelSmallBlind: 100, levelBigBlind: 200, levelAnte: 200, board: [], potTotal: 0,
    seats: [
      { seatIndex: 0, userId: "me", displayName: "わたしの名前", avatarKey: null, startingStack: 10000, holeCards: ["Ah", "Kd"] },
      { seatIndex: 1, userId: "opponent-id", displayName: "相手の名前", avatarKey: null, startingStack: 10000, holeCards: [] },
      { seatIndex: 2, userId: "opponent-2", displayName: "相手の名前2", avatarKey: null, startingStack: 10000, holeCards: [] },
    ],
    actions: [act(1, 2, "preflop", "postAnte", 200, 0), act(2, 1, "preflop", "postBlind", 100, 200), act(3, 2, "preflop", "postBlind", 200, 300), act(4, 0, "preflop", "raise", 500, 500), act(5, 1, "preflop", "fold", null, 1000), act(6, 2, "preflop", "fold", null, 1000)],
  },
} as unknown as TournamentReviewHand;

describe("解説の報告", () => {
  const r = buildReviewReport({
    tournamentId: "t", hand, heroUserId: "me", target: { seq: 4, parts: ["line", "badge"] },
    context: { board: [], heroHoleCards: ["Ah", "Kd"], actions: hand.timeline.actions, buttonFixedPos: 0, seatCount: 6 },
  });
  it("指摘された手だけでなく、全部の手と表示した台詞が入る(強制の投入は入れない)", () => {
    expect(r.moves.map((m) => m.seq)).toEqual([4, 5, 6]);
    expect(r.moves[0]).toMatchObject({ hero: true, speaker: "バリィ", badge: "best" });
    expect(r.moves[0]!.line!.length).toBeGreaterThan(0);
    expect(r.moves[1]!.speaker).toBe("ラフくん");
    expect(r.moves[2]!.line).toBeUndefined();
  });
  it("相手の名前と ID、大きいレンジの表は入れない", () => {
    const s = JSON.stringify(r);
    expect(s).not.toMatch(/相手の名前|opponent|xxxx/);
  });
  it("コピーの文章に、指摘された手と場所が分かる印が付く", () => {
    expect(reviewReportText(r, "本文")).toContain("指摘された手(セリフ・バッジ) BTN Raise 2.5bb");
  });
});
