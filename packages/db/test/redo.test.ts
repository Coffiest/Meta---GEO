import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../src/client.js";
import { answerRedo, getRedoHand, getRedoList, handWithAnswer } from "../src/redo.js";
import type { ExtractHand } from "../src/reviewExtract.js";

/** 実戦の解き直し。実 DB が必要。AA を BTN で降りた(大悪手)1ハンドで確かめる。 */
const users: string[] = [];
let tid = "";
let handId = "";
let me = "";
const acts = [
  { seatIndex: 1, kind: "postBlind", toAmount: 100, potBefore: 0 },
  { seatIndex: 2, kind: "postBlind", toAmount: 200, potBefore: 100 },
  { seatIndex: 2, kind: "postAnte", toAmount: 200, potBefore: 300 },
  { seatIndex: 3, kind: "fold", toAmount: null, potBefore: 500 },
  { seatIndex: 4, kind: "fold", toAmount: null, potBefore: 500 },
  { seatIndex: 5, kind: "fold", toAmount: null, potBefore: 500 },
  { seatIndex: 0, kind: "fold", toAmount: null, potBefore: 500 },
  { seatIndex: 1, kind: "fold", toAmount: null, potBefore: 500 },
].map((a, i) => ({ ...a, street: "preflop", sequenceNumber: i + 1 }));
const FOLD = 7;

beforeAll(async () => {
  for (let i = 0; i < 6; i++) users.push((await prisma.user.create({ data: { displayName: `Redo${i}-${Date.now()}` } })).id);
  me = users[0]!;
  tid = (await prisma.tournament.create({ data: { seatCount: 6, startingStack: 6000, status: "finished" } })).id;
  const cards = [["As", "Ah"], ["2c", "7d"], ["3c", "8d"], ["4c", "9d"], ["5c", "Td"], ["6c", "Jd"]];
  handId = (
    await prisma.hand.create({
      data: {
        tournamentId: tid,
        handNumber: 1,
        levelSmallBlind: 100,
        levelBigBlind: 200,
        levelAnte: 200,
        buttonFixedPos: 0,
        board: [],
        potTotal: 500,
        wonByFold: true,
        seats: { create: users.map((userId, i) => ({ userId, seatIndex: i, startingStack: 6000, holeCards: cards[i]!, isSmallBlind: i === 1, isBigBlind: i === 2, resultStackDelta: 0 })) },
        actions: { create: acts },
      },
    })
  ).id;
});
afterAll(async () => {
  await prisma.handRedo.deleteMany({ where: { userId: me } });
  await prisma.reviewUsage.deleteMany({ where: { userId: me } });
  await prisma.reviewBadge.deleteMany({ where: { tournamentId: tid } });
  await prisma.handAction.deleteMany({ where: { handId } });
  await prisma.handSeat.deleteMany({ where: { handId } });
  await prisma.hand.delete({ where: { id: handId } });
  await prisma.tournament.delete({ where: { id: tid } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
});

describe("実戦の解き直し", () => {
  it("無料の人は、棋譜解析を開いたトーナメントのハンドだけ", async () => {
    expect(await getRedoList(me, "blunder")).toEqual({ handIds: [], limited: true });
    expect(await getRedoHand(me, handId, "blunder")).toBeNull();
    expect(await answerRedo(me, handId, FOLD, { kind: "fold" }, true)).toBeNull();
    await prisma.reviewUsage.create({ data: { userId: me, tournamentId: tid } });
    expect((await getRedoList(me, "blunder")).handIds).toEqual([handId]);
  });

  it("大悪手のところで止まり、ほかの人の手札は届かない", async () => {
    const got = (await getRedoHand(me, handId, "blunder"))!;
    expect(got.targets).toEqual([FOLD]);
    expect(got.hand.timeline.seats.filter((s) => s.holeCards.length > 0).map((s) => s.userId)).toEqual([me]);
  });

  it("続けて2回正解すると外れる。間違えたら数え直し。「もう一度」の正解は数えない", async () => {
    const raise = { kind: "raise" as const, toAmount: 420 };
    expect(await answerRedo(me, handId, FOLD, raise, true)).toMatchObject({ correct: true, cleared: false });
    expect(await answerRedo(me, handId, FOLD, { kind: "fold" }, true)).toMatchObject({ correct: false, decision: { classification: "blunder" } });
    expect(await answerRedo(me, handId, FOLD, raise, false)).toMatchObject({ correct: true, cleared: false });
    expect(await answerRedo(me, handId, FOLD, raise, true)).toMatchObject({ cleared: false });
    expect(await answerRedo(me, handId, FOLD, raise, true)).toMatchObject({ cleared: true });
    expect((await getRedoList(me, "blunder")).handIds).toEqual([]);
  });

  it("お気に入りのハンドは、評価の付く判断を全部出す(2回正解しても外さない)", async () => {
    expect((await getRedoList(me, "favorite")).handIds).toEqual([]);
    await prisma.handSeat.updateMany({ where: { handId, userId: me }, data: { isFavorite: true } });
    expect((await getRedoList(me, "favorite")).handIds).toEqual([handId]);
    expect((await getRedoHand(me, handId, "favorite"))!.targets).toEqual([FOLD]);
  });

  it("答えの額は、出せる範囲に直す。出せない額・自分の番でない所は受け付けない", () => {
    const hand: ExtractHand = {
      buttonFixedPos: 0,
      levelBigBlind: 200,
      board: [],
      seats: users.map((userId, i) => ({ seatIndex: i, userId, startingStack: 6000, holeCards: ["As", "Ah"] })),
      actions: acts,
    };
    const last = (a: Parameters<typeof handWithAnswer>[2], seq = FOLD) => handWithAnswer(hand, seq, a)?.actions.at(-1);
    expect(last({ kind: "check" })).toMatchObject({ kind: "call", toAmount: 200 });
    expect(last({ kind: "raise", toAmount: 99_999 })).toMatchObject({ kind: "allIn", toAmount: 6000 });
    expect(last({ kind: "raise", toAmount: 150 })).toBeUndefined();
    expect(last({ kind: "raise", toAmount: Number.NaN })).toBeUndefined();
    expect(last({ kind: "fold" }, 2)).toBeUndefined();
  });
});
