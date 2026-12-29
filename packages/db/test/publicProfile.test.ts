import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPublicProfile, prisma } from "../src/index.js";

/** プレイヤー詳細の数字(実 Postgres)。誰でも実際のハンドから同じ計算で出る。 */
const PREFIX = "pubprof-";
let tournamentId = "";
const ids: string[] = [];

beforeAll(async () => {
  for (const [i, isBot] of [false, true].entries()) {
    ids.push((await prisma.user.create({ data: { displayName: `${PREFIX}${i}`, isBot }, select: { id: true } })).id);
  }
  tournamentId = (await prisma.tournament.create({ data: { gameType: "sng", seatCount: 6, startingStack: 20_000, status: "finished", buyIn: 1000, tier: "normal" } })).id;
  await prisma.tournamentEntry.createMany({
    data: ids.map((userId, i) => ({ tournamentId, userId, seatIndex: i, finishPosition: i + 1, payout: i === 1 ? 3000 : 0 })),
  });
  // 4ハンドとも、席1(自動の席)がレイズし、席0 が最初の1回だけコールする。
  for (let n = 1; n <= 4; n++) {
    await prisma.hand.create({
      data: {
        tournamentId, handNumber: n, levelSmallBlind: 50, levelBigBlind: 100, levelAnte: 100, buttonFixedPos: 0, board: [], potTotal: 0, wonByFold: true,
        seats: { create: ids.map((userId, seatIndex) => ({ userId, seatIndex, startingStack: 10_000, holeCards: ["As", "Kd"], isBigBlind: seatIndex === 0, resultStackDelta: 0 })) },
        actions: {
          create: [
            { sequenceNumber: 1, seatIndex: 1, street: "preflop", kind: "raise", toAmount: 250, potBefore: 250 },
            { sequenceNumber: 2, seatIndex: 0, street: "preflop", kind: n === 1 ? "call" : "fold", potBefore: 500 },
          ],
        },
      },
    });
  }
});

afterAll(async () => {
  await prisma.handAction.deleteMany({ where: { hand: { tournamentId } } });
  await prisma.handSeat.deleteMany({ where: { hand: { tournamentId } } });
  await prisma.hand.deleteMany({ where: { tournamentId } });
  await prisma.tournamentEntry.deleteMany({ where: { tournamentId } });
  await prisma.tournament.delete({ where: { id: tournamentId } });
  await prisma.playerProfileCache.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
});

describe("getPublicProfile", () => {
  it("自動の席も、実際に打ったハンドと結果の数字になる。収支・偏差値・順位だけ出さない", async () => {
    const p = await getPublicProfile(ids[1]!, false);
    expect(p.stats).toMatchObject({ vpipRate: 1, pfrRate: 1, hands: 4, tournamentsPlayed: 1, itmRate: 1, roi: 3, profit: null, nationalRank: null });
    expect(p.rrRating.rrRating).toBeNull();
  });

  it("人間と同じ項目・同じ形で返る", async () => {
    const [human, auto] = [await getPublicProfile(ids[0]!, true), await getPublicProfile(ids[1]!, false)];
    expect(human.stats).toMatchObject({ vpipRate: 0.25, pfrRate: 0, hands: 4 });
    expect(Object.keys(auto.stats).sort()).toEqual(Object.keys(human.stats).sort());
    expect(Object.keys(auto.rrRating).sort()).toEqual(Object.keys(human.rrRating).sort());
    expect(auto.stats.totalRankedPlayers).toBe(human.stats.totalRankedPlayers);
  });
});
