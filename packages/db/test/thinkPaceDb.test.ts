import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getThinkPace, prisma, THINK_QUANTILES } from "../src/index.js";

/** 考えた時間の分布の読み出し(実 Postgres)。 */
const NAME = "pace-test";
let tournamentId = "";

beforeAll(async () => {
  tournamentId = (await prisma.tournament.create({ data: { gameType: "sng", seatCount: 6, startingStack: 20_000, status: "finished" } })).id;
  const hand = await prisma.hand.create({
    data: { tournamentId, handNumber: 1, levelSmallBlind: 50, levelBigBlind: 100, levelAnte: 100, buttonFixedPos: 0, board: [], potTotal: 0, wonByFold: true },
  });
  const row = (i: number, over: object) => ({
    handId: hand.id, tournamentId, userId: NAME, gameType: "sng", handNumber: 1, sequenceNumber: i, street: "zz-test", kind: "call",
    actionClass: "passive", firstInHand: false, handVpip: false, handPfr: false, thinkMs: null as number | null, thinkBucket: "x", timedOut: false, timeBankUsed: false,
    position: "BB", playersInHand: 2, playersActive: 2, bigBlind: 100, potBb: 1, betSizeBucket: "none", stackBb: 40, effStackBb: 40, stackBucket: "x",
    hasDraw: false, spot: "other", bubbleStage: "x", winProbBucket: "x", itmProbBucket: "x", prevBigPot: "none", lastBigPotKind: "none", lossStreak: 0,
    handIndexInTournament: 1, handResultBb: 0, wentToShowdown: false, wonHand: false,
    ...over,
  });
  await prisma.decisionFact.createMany({
    data: [
      // 1〜300 → 10〜3000ms。
      ...Array.from({ length: 300 }, (_, i) => row(i, { thinkMs: (i + 1) * 10 })),
      // 数えないもの: 時間の記録が無い・時間切れ・タイムバンク・記録が少なすぎる種類。
      ...Array.from({ length: 50 }, (_, i) => row(1000 + i, {})),
      ...Array.from({ length: 50 }, (_, i) => row(2000 + i, { thinkMs: 20_000, timedOut: true })),
      ...Array.from({ length: 50 }, (_, i) => row(3000 + i, { thinkMs: 19_000, timeBankUsed: true })),
      ...Array.from({ length: 50 }, (_, i) => row(4000 + i, { thinkMs: 500, kind: "fold" })),
    ],
  });
});

afterAll(async () => {
  await prisma.hand.deleteMany({ where: { tournamentId } });
  await prisma.tournament.delete({ where: { id: tournamentId } });
});

describe("getThinkPace", () => {
  it("時間切れなどを除いた分位点を、ストリート×行動ごとに返す。少なすぎる種類は返さない", async () => {
    const pace = await getThinkPace();
    const q = pace.get("zz-test:call")!;
    expect(q).toHaveLength(THINK_QUANTILES.length);
    expect(q[THINK_QUANTILES.indexOf(0.5)]).toBeCloseTo(1505, 0);
    expect(Math.max(...q)).toBeLessThan(3000);
    expect(pace.has("zz-test:fold")).toBe(false);
  });
});
