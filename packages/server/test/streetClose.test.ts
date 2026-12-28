import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HandEngine, createOrderedDeck, type PlayerAction, type PublicHandState } from "@meta-geo/engine";
import { STREET_CLOSE_PAUSE_MS, TableSession } from "../src/gameServer.js";
import { MttSession } from "../src/mttSession.js";

/**
 * ストリートを締めたアクション(IP のチェックバック・コールなど)が、次のカードが開く前に見えること。
 * 同時に配っていたため、画面では一度も表示されずに次のストリートへ進んでいた(オーナー指摘 2026-12-28)。
 */
const newHand = () =>
  new HandEngine({
    seats: [0, 1, 2].map((i) => ({ seatIndex: i, playerId: `P${i}`, stack: 10_000 })),
    seatCount: 3, buttonFixedPos: 0, smallBlindSeat: 1, bigBlindSeat: 2, smallBlind: 50, bigBlind: 100, bbAnte: 0,
    deck: createOrderedDeck(),
  });

type Sent = { event: string; at: number; payload: unknown };
interface Table {
  act: (seat: number, kind: PlayerAction["kind"], toAmount?: number) => void;
  sent: Sent[];
  hand: HandEngine;
  finished: () => number;
}

/** 卓の本物の処理に、DB を使わない最小限の状態だけを持たせる。 */
function table(kind: "sng" | "mtt"): Table {
  const sent: Sent[] = [];
  const io = { to: () => ({ emit: (event: string, payload: unknown) => sent.push({ event, at: Date.now(), payload }) }) };
  const hand = newHand();
  let finished = 0;
  const finishHand = () => void finished++;
  if (kind === "sng") {
    const s = Object.assign(Object.create(TableSession.prototype), {
      io, roomId: "r", hand, finished: false, finishHand, turnTimer: null, humansBySeat: new Map(), isAccelerated: () => false,
      broadcastSpectatorCards: () => {}, scheduleTurn: () => sent.push({ event: "turn", at: Date.now(), payload: null }),
    });
    return { sent, hand, finished: () => finished, act: (seat, k, to) => expect(s.handlePlayerAction(seat, { kind: k, toAmount: to })).toBe("OK") };
  }
  const rt = { tableId: 1, hand, turnTimer: null, streetPause: false };
  const m = Object.assign(Object.create(MttSession.prototype), {
    io, finished: false, finishHand, humans: new Map(), tableHasHuman: () => true, tableRoom: () => "r",
    broadcastStateForTable: () => sent.push({ event: "state", at: Date.now(), payload: hand.getPublicState() }),
    scheduleTurn: () => sent.push({ event: "turn", at: Date.now(), payload: null }),
  });
  return { sent, hand, finished: () => finished, act: (seat, k, to) => expect(m.handleAction(rt, seat, { kind: k, toAmount: to })).toBe("OK") };
}

const states = (sent: Sent[]) => sent.filter((s) => s.event === "state").map((s) => s.payload as PublicHandState);

describe.each(["sng", "mtt"] as const)("ストリートを締めたアクション(%s)", (kind) => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const toFlop = () => {
    const t = table(kind);
    t.act(0, "raise", 250);
    t.act(1, "fold");
    t.act(2, "call");
    vi.advanceTimersByTime(STREET_CLOSE_PAUSE_MS);
    t.sent.length = 0;
    return t;
  };

  it("チェックバックを見せてから、ターンを開いて次の人の時計を動かす", () => {
    const t = toFlop();
    t.act(2, "check");
    expect(t.sent.map((s) => s.event)).toEqual(["seatAction", "state", "turn"]); // 途中のアクションは待たせない
    t.sent.length = 0;
    t.act(0, "check");
    expect(t.sent.map((s) => s.event)).toEqual(["seatAction", "state"]);
    expect(t.sent[0]!.payload).toMatchObject({ seatIndex: 0, kind: "check" });
    expect(states(t.sent)[0]).toMatchObject({ street: "flop", actingSeatIndex: null });
    expect(states(t.sent)[0]!.board).toHaveLength(3);
    vi.advanceTimersByTime(STREET_CLOSE_PAUSE_MS - 1);
    expect(t.sent).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(t.sent.slice(2).map((s) => s.event)).toEqual(["state", "turn"]);
    expect(states(t.sent)[1]!.board).toHaveLength(4);
  });

  it("コールした人のチップが前に出た盤面を見せる", () => {
    const t = toFlop();
    t.act(2, "bet", 300);
    t.sent.length = 0;
    t.act(0, "call");
    const s = states(t.sent)[0]!;
    expect(s.board).toHaveLength(3);
    expect(s.seats.find((x) => x.seatIndex === 0)).toMatchObject({ streetContribution: 300, stack: 10_000 - 250 - 300 });
    expect(s.potTotal).toBe(250 * 2 + 50 + 600);
  });

  it("リバーのコールも、見せてから精算する。全員降りたら待たない", () => {
    const t = toFlop();
    for (let i = 0; i < 2; i++) {
      t.act(2, "check");
      t.act(0, "check");
      vi.advanceTimersByTime(STREET_CLOSE_PAUSE_MS);
    }
    t.act(2, "bet", 300);
    t.act(0, "call");
    expect(t.hand.isHandComplete()).toBe(true);
    expect(t.finished()).toBe(0);
    vi.advanceTimersByTime(STREET_CLOSE_PAUSE_MS);
    expect(t.finished()).toBe(1);

    const f = toFlop();
    f.act(2, "bet", 300);
    f.act(0, "fold");
    expect(f.finished()).toBe(1);
  });
});
