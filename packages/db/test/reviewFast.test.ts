import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Tournament, STARTING_STACK } from "@meta-geo/engine";
import { prisma } from "../src/client.js";
import { recordHand } from "../src/recordHand.js";
import { readTournamentBadges } from "../src/reviewBadges.js";
import { analyzeTournamentForHero, getReviewGeo } from "../src/review.js";

/** 棋譜解析を速く開くための省き方(1ハンドだけ・相手は位置だけ)が、全部解析したときと食い違わないこと。 */
describe("棋譜解析の先出し(実DB)", () => {
  let users: string[] = [];
  let tournamentId = "";

  beforeAll(async () => {
    let a = 11;
    const rand = () => (a = (Math.imul(a, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
    users = await Promise.all([0, 1, 2, 3].map(async (i) => (await prisma.user.create({ data: { displayName: `ReviewFast-${i}` } })).id));
    tournamentId = (await prisma.tournament.create({ data: { seatCount: 4, startingStack: STARTING_STACK, status: "finished" } })).id;
    await prisma.tournamentEntry.createMany({ data: users.map((userId, seatIndex) => ({ tournamentId, userId, seatIndex })) });
    const tour = new Tournament({ seatCount: 4, players: users.map((playerId, seatIndex) => ({ playerId, displayName: "x", seatIndex })) });
    for (let n = 1; n <= 8 && !tour.isTournamentOver(); n++) {
      const stacks = tour.getSeats().map((s) => ({ seatIndex: s.seatIndex, startingStack: s.stack }));
      const hand = tour.startNextHand();
      const start = [...tour.getEvents()].reverse().find((e) => e.type === "handStarted") as { buttonFixedPos: number };
      while (!hand.isHandComplete()) {
        const seat = hand.getActingSeatIndex()!;
        const r = rand();
        // 降りる・コール(チェック)・最小のレイズを混ぜる。規則に合わない手は、合う手に落とす。
        const tries = [
          ...(r < 0.2 ? [{ kind: "raise", toAmount: hand.getMinRaiseToAmount() }, { kind: "bet", toAmount: hand.getMinRaiseToAmount() }] : []),
          ...(r < 0.85 ? [{ kind: "check" }, { kind: "call" }] : []),
          { kind: "fold" },
          { kind: "check" },
        ] as Parameters<typeof hand.applyAction>[1][];
        for (const t of tries) {
          try {
            hand.applyAction(seat, t);
            break;
          } catch {
            continue;
          }
        }
      }
      await recordHand({
        tournamentId,
        handNumber: n,
        buttonFixedPos: start.buttonFixedPos,
        levelSmallBlind: 100,
        levelBigBlind: 200,
        levelAnte: 200,
        seats: stacks.map((s) => ({ ...s, userId: users[s.seatIndex]!, isSmallBlind: false, isBigBlind: false })),
        hand,
      });
      tour.settleFinishedHand();
    }
  }, 30_000);

  afterAll(async () => {
    const where = { hand: { tournamentId } };
    await prisma.geoDecision.deleteMany({ where });
    await prisma.handPot.deleteMany({ where });
    await prisma.handAction.deleteMany({ where });
    await prisma.handSeat.deleteMany({ where });
    await prisma.hand.deleteMany({ where: { tournamentId } });
    await prisma.tournamentEntry.deleteMany({ where: { tournamentId } });
    await prisma.tournament.delete({ where: { id: tournamentId } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  it("相手の位置だけの応答は、全部解析したときの位置と同じで、中身を持たない", async () => {
    const full = await analyzeTournamentForHero(tournamentId, users[0]!, { opponents: "full", skipGeo: true });
    const locked = await analyzeTournamentForHero(tournamentId, users[0]!, { opponents: "locked", skipGeo: true });
    expect(full.hands.length).toBeGreaterThan(2);
    expect(full.hands.some((h) => h.opponentDecisions!.length > 0)).toBe(true);
    expect(locked.hands.map((h) => h.opponentLocked)).toEqual(
      full.hands.map((h) => h.opponentDecisions!.map(({ sequenceNumber, seatIndex }) => ({ sequenceNumber, seatIndex }))),
    );
    expect(locked.hands.every((h) => h.opponentDecisions === undefined)).toBe(true);
    expect(locked.hands.every((h) => h.timeline.seats.every((s) => s.userId === users[0] || s.holeCards.length === 0))).toBe(true);
  });

  it("1ハンドだけの解析は、全部解析したときのそのハンドと同じ。バッジの作り置きは変えない", async () => {
    const all = await analyzeTournamentForHero(tournamentId, users[0]!, { opponents: "locked", skipGeo: true });
    const before = await readTournamentBadges(users[0]!, [tournamentId]);
    const target = all.hands[1]!;
    const one = await analyzeTournamentForHero(tournamentId, users[0]!, { opponents: "locked", skipGeo: true, onlyHandId: target.handId });
    expect(one.hands).toEqual([target]);
    expect(await readTournamentBadges(users[0]!, [tournamentId])).toEqual(before);
  });

  it("参加していないハンド・別のトーナメントのハンドの集計は返さない", async () => {
    const handId = (await prisma.hand.findFirstOrThrow({ where: { tournamentId } })).id;
    expect(await getReviewGeo(tournamentId, handId, "someone-else")).toEqual({});
    expect(await getReviewGeo("other", handId, users[0]!)).toEqual({});
  });
});
