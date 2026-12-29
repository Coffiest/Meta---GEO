import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma, recordHand } from "@meta-geo/db";
import { HandEngine, parseCard, type Card } from "@meta-geo/engine";
import { sendHandExport } from "../src/handExport.js";

/** ハンド履歴の書き出し(実 Postgres + HTTP)。 */
const PREFIX = "handexp-";
const users: string[] = [];
const handIds: string[] = [];
let tournamentId = "";
let server: Server;
let base = "";

async function ask(userId: string, only?: string[]): Promise<{ status: number; count: string | null; text: string }> {
  const res = await fetch(`${base}?u=${userId}${only ? `&ids=${only.join(",")}` : ""}`);
  return { status: res.status, count: res.headers.get("x-hand-count"), text: await res.text() };
}

beforeAll(async () => {
  for (const n of ["はなこ", "Taro", "Ken", "Outsider"]) users.push((await prisma.user.create({ data: { displayName: `${PREFIX}${n}` }, select: { id: true } })).id);
  tournamentId = (await prisma.tournament.create({ data: { gameType: "sng", seatCount: 6, startingStack: 20_000, buyIn: 1000 } })).id;
  // 席1(SB): AsAd / 席2(BB): 10h9h / 席0(BTN): 7c2d。リバーまでチェックで進み、席1 が AA で勝つ。
  const deck = "As 10h 7c Ad 9h 2d 3c Kc 8d 4s 3h Qc 3s 5d".split(" ").map((c) => parseCard(c)!) as Card[];
  for (let n = 1; n <= 3; n++) {
    const hand = new HandEngine({
      seats: users.slice(0, 3).map((playerId, seatIndex) => ({ seatIndex, playerId, stack: 20_000 })),
      seatCount: 6, buttonFixedPos: 0, smallBlindSeat: 1, bigBlindSeat: 2, smallBlind: 100, bigBlind: 200, bbAnte: 200, deck: [...deck],
    });
    hand.applyAction(0, { kind: "fold" });
    hand.applyAction(1, { kind: "call" });
    hand.applyAction(2, { kind: "check" });
    for (let i = 0; i < 3; i++) for (const seat of [1, 2]) hand.applyAction(seat, { kind: "check" });
    handIds.push(
      await recordHand({
        tournamentId, handNumber: n, buttonFixedPos: 0, levelSmallBlind: 100, levelBigBlind: 200, levelAnte: 200, hand,
        seats: users.slice(0, 3).map((userId, seatIndex) => ({ seatIndex, userId, startingStack: 20_000, isSmallBlind: seatIndex === 1, isBigBlind: seatIndex === 2 })),
      }),
    );
  }
  server = createServer((req, res) => {
    const q = new URL(req.url!, "http://x").searchParams;
    void sendHandExport(res, q.get("u")!, q.get("ids")?.split(","), {});
  });
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://localhost:${(server.address() as AddressInfo).port}/`;
});

afterAll(async () => {
  server.close();
  const hand = { hand: { tournamentId } };
  await prisma.geoDecision.deleteMany({ where: hand });
  await prisma.decisionFact.deleteMany({ where: hand });
  await prisma.handPot.deleteMany({ where: hand });
  await prisma.handAction.deleteMany({ where: hand });
  await prisma.handSeat.deleteMany({ where: hand });
  await prisma.hand.deleteMany({ where: { tournamentId } });
  await prisma.tournament.delete({ where: { id: tournamentId } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
});

describe("ハンド履歴の書き出し", () => {
  it("全部なら古い順に全ハンド、選んだものならそれだけを返す", async () => {
    const all = await ask(users[0]!);
    expect(all).toMatchObject({ status: 200, count: "3" });
    expect(all.text.match(/^PokerStars Hand #/gm)).toHaveLength(3);
    const one = await ask(users[0]!, [handIds[1]!]);
    expect(one.count).toBe("1");
    expect(all.text).toContain(one.text);
  });

  it("自分の手札と、見えた手札だけを書く", async () => {
    const mine = (await ask(users[0]!, [handIds[0]!])).text;
    expect(mine).toContain(`Dealt to ${PREFIX}はなこ [7c 2d]`);
    expect(mine).toContain(`${PREFIX}Taro: shows [As Ad] (`);
    // 負けて伏せた人の手札は、ほかの人のファイルには出ない。本人のファイルには出る。
    expect(mine).toContain(`${PREFIX}Ken: mucks hand`);
    expect(mine).not.toContain("Th 9h");
    expect((await ask(users[2]!, [handIds[0]!])).text).toContain("mucked [Th 9h]");
  });

  it("座っていないハンドは、id を知っていても書き出せない", async () => {
    expect((await ask(users[3]!, handIds)).status).toBe(404);
    expect((await ask(users[3]!)).status).toBe(404);
  });
});
