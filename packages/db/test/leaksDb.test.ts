import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/client.js";
import { backfillLeaks, saveTournamentLeaks } from "../src/leakCount.js";
import { getLeaksBefore } from "../src/leaks.js";
import { analyzeTournamentForHero, getTournamentBadges } from "../src/review.js";

/** 席3(UTG)が広くオープンする大会 → 次の大会で、その人への対応が「!!」になる。 */
const DAY = 86_400_000;
let users: string[] = [];
const tournaments: string[] = [];

async function play(gameType: string, at: number, hands: { cards: Record<number, string[]>; acts: [number, string, string, number | null][] }[]): Promise<string> {
  const t = await prisma.tournament.create({ data: { gameType, seatCount: 6, startingStack: 20000, status: "finished", createdAt: new Date(at) } });
  tournaments.push(t.id);
  for (const [i, h] of hands.entries()) {
    const pot = 300;
    const acts = [[1, "preflop", "postBlind", 100], [2, "preflop", "postBlind", 200], ...h.acts] as typeof h.acts;
    await prisma.hand.create({
      data: {
        tournamentId: t.id, handNumber: i + 1, buttonFixedPos: 0, levelSmallBlind: 100, levelBigBlind: 200, levelAnte: 0, board: [], potTotal: 300, wonByFold: true, createdAt: new Date(at + i),
        seats: { create: users.map((userId, seatIndex) => ({ userId, seatIndex, startingStack: 20000, holeCards: h.cards[seatIndex] ?? ["2c", "7d"], isSmallBlind: seatIndex === 1, isBigBlind: seatIndex === 2, resultStackDelta: 0 })) },
        actions: { create: acts.map(([seatIndex, street, kind, toAmount], n) => ({ sequenceNumber: n + 1, seatIndex, street, kind, toAmount, potBefore: n < 2 ? n * 100 : pot })) },
      },
    });
  }
  return t.id;
}
const opened = (cards: string[]) => ({
  cards: { 3: cards },
  acts: [[3, "preflop", "raise", 460], ...[4, 5, 0, 1, 2].map((s) => [s, "preflop", "fold", null])] as [number, string, string, number | null][],
});

beforeAll(async () => {
  users = await Promise.all([0, 1, 2, 3, 4, 5].map(async (i) => (await prisma.user.create({ data: { displayName: `leak${i}` } })).id));
});
afterAll(async () => {
  await prisma.leakStat.deleteMany({ where: { tournamentId: { in: tournaments } } });
  await prisma.reviewBadge.deleteMany({ where: { tournamentId: { in: tournaments } } });
  await prisma.handAction.deleteMany({ where: { hand: { tournamentId: { in: tournaments } } } });
  await prisma.handSeat.deleteMany({ where: { hand: { tournamentId: { in: tournaments } } } });
  await prisma.hand.deleteMany({ where: { tournamentId: { in: tournaments } } });
  await prisma.tournament.deleteMany({ where: { id: { in: tournaments } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
});

describe("相手の癖の保存と読み出し(実 Postgres)", () => {
  it("前の大会で数えた癖が、次の大会の「!!」になる。同じ大会・後の大会・フレンド対戦の分は使わない", async () => {
    const now = Date.now() - 10 * DAY;
    // 40ハンド中20回は、オープンしてはいけない Q4o。
    const wide = Array.from({ length: 40 }, (_, i) => opened(i % 2 ? ["Qh", "4d"] : ["Ah", "Ad"]));
    const first = await play("sng", now, wide);
    const target = await play("sng", now + DAY, [
      {
        cards: { 2: ["9h", "9d"], 3: ["Ah", "Ad"] },
        acts: [[3, "preflop", "raise", 460], [4, "preflop", "fold", null], [5, "preflop", "fold", null], [0, "preflop", "fold", null], [1, "preflop", "fold", null], [2, "preflop", "raise", 2000]],
      },
    ]);
    const priv = await play("private", now - DAY, wide);
    await saveTournamentLeaks(priv);
    expect(await prisma.leakStat.count({ where: { tournamentId: priv } })).toBe(0);

    // まだ数えていないうちは付かない。履歴のバッジの作り置きもできる。
    const before = (await getTournamentBadges(users[2]!, [target]))[target]!;
    expect(before.badge).not.toBe("artistic");

    expect(await backfillLeaks(async () => {})).toBeGreaterThanOrEqual(2);
    const leak = (await getLeaksBefore(target, users)).get(users[3]!)!;
    expect(leak.open).toMatchObject({ actual: 40, spots: 40, hands: 40 });
    expect(leak.open!.ratio).toBeGreaterThan(1.5);
    expect(await getLeaksBefore(first, users)).toEqual(new Map());

    const review = await analyzeTournamentForHero(target, users[2]!, { skipGeo: true });
    const d = review.hands[0]!.decisions[0]!;
    expect(d.classification).toBe("artistic");
    expect(d.exploit).toMatchObject({ play: "threeBet", pos: "UTG" });
    // 見せていない Q4o は、プラチナ以外には渡らない。
    expect(d.exploit!.leak.examples).toEqual([]);
    const full = await analyzeTournamentForHero(target, users[2]!, { skipGeo: true, opponents: "full" });
    expect(full.hands[0]!.decisions[0]!.exploit!.leak.examples[0]).toMatchObject({ hand: "Q4o", shown: false });
    // 1ハンドだけ先に開いても同じバッジ。履歴のバッジも作り直される。
    const one = await analyzeTournamentForHero(target, users[2]!, { skipGeo: true, onlyHandId: review.hands[0]!.handId });
    expect(one.hands[0]!.decisions[0]!.classification).toBe("artistic");
    expect((await getTournamentBadges(users[2]!, [target]))[target]!.badge).toBe("artistic");

    // 規則が変わる前の作り置きも、待たせずにすぐ返す(古い「!!」は最善と読む)。裏で新しいものに作り直す。
    const handId = review.hands[0]!.handId;
    const old = (hands: object) => prisma.reviewBadge.updateMany({ where: { tournamentId: target }, data: { version: 0, data: { badge: "artistic", hands } } });
    await old({ [handId]: "artistic" });
    expect(await getTournamentBadges(users[2]!, [target])).toEqual({ [target]: { badge: "best", hands: { [handId]: "best" } } });
    await vi.waitFor(async () => expect((await getTournamentBadges(users[2]!, [target]))[target]).toMatchObject({ badge: "artistic", ev: {} }), 5000);
    // 広くオープンした人は、Q4o などのオープンの分だけ EV を失っている(AA のハンドは入らない)。
    const lost = (await getTournamentBadges(users[3]!, [first]))[first]!.ev!;
    expect(Object.keys(lost)).toHaveLength(20);
    for (const bb of Object.values(lost)) expect(bb).toBeGreaterThan(0.05);

    // 作り置きが無いときは、待つ時間を過ぎたらできた分だけ返し、もう一度頼めば届く。
    await prisma.reviewBadge.deleteMany({ where: { tournamentId: target } });
    expect(await getTournamentBadges(users[2]!, [target], 0)).toEqual({});
    await vi.waitFor(async () => expect((await getTournamentBadges(users[2]!, [target], 0))[target]?.badge).toBe("artistic"), 5000);
    // 2回目は数え直さない。
    expect(await backfillLeaks(async () => {})).toBe(0);
  });
});
