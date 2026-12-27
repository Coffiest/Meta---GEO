import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { HandEngine } from "@meta-geo/engine";
import { prisma, recordHand } from "@meta-geo/db";

const authId = `review-stream-${Date.now()}`;
vi.mock("../src/auth.js", () => ({ verifyAccessToken: async (t?: string) => (t ? { authId: t, email: null } : null) }));
const { handleReviewApiRequest } = await import("../src/reviewApi.js");

describe("棋譜解析の応答(実DB・実際の通信)", () => {
  let server: Server;
  let url = "";
  let tournamentId = "";
  let handId = "";
  let users: string[] = [];

  beforeAll(async () => {
    users = [
      (await prisma.user.create({ data: { displayName: "RS0", authId } })).id,
      (await prisma.user.create({ data: { displayName: "RS1" } })).id,
      (await prisma.user.create({ data: { displayName: "RS2" } })).id,
    ];
    tournamentId = (await prisma.tournament.create({ data: { seatCount: 3, startingStack: 20_000, status: "finished" } })).id;
    const hand = new HandEngine({
      seats: users.map((playerId, seatIndex) => ({ seatIndex, playerId, stack: 20_000 })),
      seatCount: 3,
      buttonFixedPos: 0,
      smallBlindSeat: 1,
      bigBlindSeat: 2,
      smallBlind: 100,
      bigBlind: 200,
      bbAnte: 200,
    });
    hand.applyAction(0, { kind: "raise", toAmount: 500 });
    hand.applyAction(1, { kind: "fold" });
    hand.applyAction(2, { kind: "fold" });
    handId = await recordHand({
      tournamentId,
      handNumber: 1,
      buttonFixedPos: 0,
      levelSmallBlind: 100,
      levelBigBlind: 200,
      levelAnte: 200,
      seats: users.map((userId, seatIndex) => ({ seatIndex, userId, startingStack: 20_000, isSmallBlind: seatIndex === 1, isBigBlind: seatIndex === 2 })),
      hand,
    });
    // 自分は1回だけ打っている。定型フォールドではないので、振り返る対象に入る。
    server = createServer((req, res) => void handleReviewApiRequest(req, res));
    await new Promise<void>((r) => server.listen(0, r));
    url = `http://localhost:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.close();
    const where = { hand: { tournamentId } };
    await prisma.geoDecision.deleteMany({ where });
    await prisma.handPot.deleteMany({ where });
    await prisma.handAction.deleteMany({ where });
    await prisma.handSeat.deleteMany({ where });
    await prisma.hand.deleteMany({ where: { tournamentId } });
    await prisma.tournament.delete({ where: { id: tournamentId } });
    await prisma.reviewUsage.deleteMany({ where: { userId: { in: users } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  const post = (path: string, body: object) =>
    fetch(`${url}/api/review/${path}`, { method: "POST", headers: { authorization: `Bearer ${authId}` }, body: JSON.stringify(body) });

  it("stream は、札 → 終わったハンド → 結果の順に届き、相手の手札を含まない", async () => {
    const res = await post("tournament", { tournamentId, light: true, stream: true });
    expect(res.headers.get("content-type")).toContain("ndjson");
    const lines = (await res.text()).trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.map((l) => Object.keys(l)[0])).toEqual(["hands", "done", "review"]);
    expect(lines[0].hands[0].cards).toHaveLength(2);
    const plain = await (await post("tournament", { tournamentId, light: true })).json();
    expect(lines[2].review).toEqual(plain);
    const h = plain.hands[0];
    expect(h.timeline.seats.map((s: { holeCards: string[] }) => s.holeCards.length)).toEqual([2, 0, 0]);
    // 無料の人には、相手の解説は位置だけ。
    expect(h.opponentDecisions).toBeUndefined();
    expect(h.opponentLocked).toHaveLength(2);
  });

  it("1ハンドだけ・GEO の集計は、無料枠の関門を通る", async () => {
    const one = await (await post("tournament", { tournamentId, handId, only: true, light: true })).json();
    expect(one.hands.map((h: { handId: string }) => h.handId)).toEqual([handId]);
    expect((await post("geo", { tournamentId, handId })).status).toBe(200);
    // 今日の1回はこのトーナメントに使った。別のトーナメントは 402(stream でも、札を送る前に断る)。
    expect((await post("geo", { tournamentId: "other", handId })).status).toBe(402);
    expect((await post("tournament", { tournamentId: "other", stream: true })).status).toBe(402);
  });
});
