import type { Socket } from "socket.io";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FriendWatch, type WatchableSession } from "../src/friendWatch.js";
import { sanitizeDmText } from "../src/friendsApi.js";
import { RateLimiter } from "../src/rateLimiter.js";

/** フレンドの「プレイを見る」の決まり(friendWatch.ts の冒頭)。 */
function fakeSocket() {
  const sent: [string, unknown][] = [];
  const rooms = new Set<string>();
  const off: (() => void)[] = [];
  const socket = {
    emit: (e: string, p: unknown) => sent.push([e, p]),
    join: (r: string) => rooms.add(r),
    leave: (r: string) => rooms.delete(r),
    on: (_: string, fn: () => void) => off.push(fn),
  } as unknown as Socket;
  return { socket, sent, rooms, disconnect: () => off.forEach((f) => f()), reasons: () => sent.filter(([e]) => e === "watchEnded").map(([, p]) => (p as { reason: string }).reason) };
}
const session = (room: string | null, inGame: string[] = []): WatchableSession & { room: string | null } => ({
  room,
  watchRoom() {
    return this.room;
  },
  syncWatcher: () => {},
  blocksWatching: (v) => inGame.includes(v),
});

describe("FriendWatch", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("手札は見ている相手のものだけ届き、見られている人に名前が伝わる", () => {
    const w = new FriendWatch();
    const names: string[][] = [];
    w.onChange = (_, n) => names.push(n);
    w.lookup = () => session("t1");
    const a = fakeSocket();
    w.start({ userId: "v", displayName: "V" }, "x", a.socket);
    w.sendCards("x", { seatIndex: 2, cards: ["As", "Ah"] });
    w.sendCards("y", { seatIndex: 3, cards: ["Ks", "Kh"] });
    expect(a.sent).toEqual([["yourCards", { seatIndex: 2, cards: ["As", "Ah"] }]]);
    expect([...a.rooms]).toEqual(["t1"]);
    a.disconnect();
    expect(names).toEqual([["V"], []]);
  });

  it("同じ大会に出ている間は見られず、見ている途中で席に着いたら止まる", () => {
    const w = new FriendWatch();
    const inGame = ["v"];
    w.lookup = () => session("t1", inGame);
    const a = fakeSocket();
    w.start({ userId: "v", displayName: "V" }, "x", a.socket);
    expect(a.reasons()).toEqual(["SAME_GAME"]);
    expect(a.rooms.size).toBe(0);
    inGame.length = 0;
    w.start({ userId: "v", displayName: "V" }, "x", a.socket);
    expect(a.rooms.size).toBe(1);
    inGame.push("v");
    w.viewerSeated("v");
    expect(a.reasons()).toEqual(["SAME_GAME", "SAME_GAME"]);
    expect(a.rooms.size).toBe(0);
  });

  it("一度に見られるのは1人だけ。設定を切る・フレンドをやめると止まる", () => {
    const w = new FriendWatch();
    w.lookup = (id) => session(`room-${id}`);
    const [a, b] = [fakeSocket(), fakeSocket()];
    w.start({ userId: "v", displayName: "V" }, "x", a.socket);
    w.start({ userId: "v", displayName: "V" }, "y", b.socket);
    expect(a.reasons()).toEqual(["REPLACED"]);
    w.endTarget("y", "OFF");
    expect(b.reasons()).toEqual(["OFF"]);
    w.start({ userId: "v", displayName: "V" }, "y", b.socket);
    w.endPair("y", "v");
    expect(b.reasons()).toEqual(["OFF", "NOT_FRIENDS"]);
    expect(b.rooms.size).toBe(0);
  });

  it("卓の移動に付いていき、終わったら少し待ってから止まる(戻ったら続ける)", () => {
    const w = new FriendWatch();
    const s = session("t1");
    w.lookup = () => s;
    const a = fakeSocket();
    w.start({ userId: "v", displayName: "V" }, "x", a.socket);
    w.move("x", "t2");
    expect([...a.rooms]).toEqual(["t2"]);
    w.targetFinished("x");
    vi.advanceTimersByTime(10_000);
    expect(a.reasons()).toEqual([]);
    s.room = null;
    w.targetFinished("x");
    expect(a.reasons()).toEqual([]);
    vi.advanceTimersByTime(10_000);
    expect(a.reasons()).toEqual(["ENDED"]);
  });
});

describe("プレイを始めた知らせ", () => {
  it("卓に着いて最初の手札で1回だけ。次の大会ではまた知らせる", () => {
    const w = new FriendWatch();
    const told: string[] = [];
    w.onPlayStarted = (id) => told.push(id);
    let s = session(null);
    w.lookup = () => s;
    const deal = (id: string) => w.sendCards(id, { seatIndex: 0, cards: ["As", "Ah"] });
    deal("x");
    expect(told).toEqual([]);
    s.room = "t1";
    deal("x");
    deal("x");
    deal("y");
    expect(told).toEqual(["x", "y"]);
    s = session("t2");
    deal("x");
    expect(told).toEqual(["x", "y", "x"]);
  });
});

describe("DM", () => {
  it("本文を整え、空なら送らない。連投は止める", () => {
    expect(sanitizeDmText("  a \r\n\n\n\nb  ")).toBe("a \n\nb");
    expect(sanitizeDmText(" \n ")).toBeNull();
    expect(sanitizeDmText("x".repeat(999))!.length).toBe(300);
    const l = new RateLimiter(2, 1000);
    expect([l.allow("a", 0), l.allow("a", 1), l.allow("a", 2), l.allow("b", 2), l.allow("a", 1500)]).toEqual([true, true, false, true, true]);
  });
});
