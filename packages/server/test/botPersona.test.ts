import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HandEngine, cardToString, createOrderedDeck, type Card } from "@meta-geo/engine";
import { analyzeExtractedHand, type ExtractHand } from "@meta-geo/db";
import { buildBotContext, decideStrongBotAction, randomPersona } from "../src/botStrategy/index.js";
import { gaussian, pickByDial } from "../src/botStrategy/persona.js";
import { handSoFar } from "../src/botStrategy/reviewPick.js";
import { buttonSizes } from "../src/botStrategy/sizes.js";

/** 自動の席の個性と、「棋譜解析で最善になる手を打つ」こと(オーナー指示 2026-12-28)。 */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function newHand(rand: () => number, stackBb: number): HandEngine {
  const deck = createOrderedDeck();
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [deck[i], deck[j]] = [deck[j]!, deck[i]!];
  }
  return new HandEngine({
    seats: [0, 1, 2, 3, 4, 5].map((i) => ({ seatIndex: i, playerId: `P${i}`, stack: stackBb * 100 })),
    seatCount: 6, buttonFixedPos: 0, smallBlindSeat: 1, bigBlindSeat: 2, smallBlind: 50, bigBlind: 100, bbAnte: 100,
    deck: deck as Card[],
  });
}

/** 全席が自動で1ハンドを打ち切る。打つたびに `onAct` を呼ぶ。 */
function playHand(rand: () => number, stackBb: number, onAct?: (hand: HandEngine, seat: number, to: number | undefined, kind: string) => void): HandEngine {
  const hand = newHand(rand, stackBb);
  const personas = [0, 1, 2, 3, 4, 5].map(() => randomPersona(rand));
  for (let guard = 0; guard < 200; guard++) {
    const st = hand.getPublicState();
    if (st.isComplete || st.actingSeatIndex === null) break;
    const seat = st.actingSeatIndex;
    const s = st.seats.find((x) => x.seatIndex === seat)!;
    const { action } = decideStrongBotAction({
      hand, seatIndex: seat, seatCount: 6, canRaise: !s.hasActedThisStreet, random: rand, persona: personas[seat]!,
      legacy: {
        street: st.street, holeCards: hand.getSeatHoleCards(seat) as unknown as readonly [Card, Card], board: st.board,
        currentBetToMatch: st.currentBetToMatch, streetContribution: s.streetContribution, minRaiseToAmount: hand.getMinRaiseToAmount(),
        potBefore: st.potTotal, stack: s.stack, canRaise: !s.hasActedThisStreet, bigBlind: 100, random: rand,
      },
    });
    onAct?.(hand, seat, action.toAmount, action.kind);
    hand.applyAction(seat, action); // 受け付けない手なら例外で落ちる
  }
  return hand;
}

describe("乱数の値(1〜100)", () => {
  const three = [{ bucket: "allIn", frequency: 1 }, { bucket: "call", frequency: 1 }, { bucket: "raise2-5", frequency: 1 }];
  it("大きいほど攻める手: 30 = コール、60 = レイズ、90 = オールイン", () => {
    expect([30, 60, 90].map((d) => pickByDial(three, d)!.bucket)).toEqual(["call", "raise2-5", "allIn"]);
  });

  it("全員を合わせると、元の頻度どおりになる", () => {
    const mix = [{ bucket: "fold", frequency: 0.25 }, { bucket: "call", frequency: 0.6 }, { bucket: "raise5+", frequency: 0.15 }];
    const got = Array.from({ length: 100 }, (_, i) => pickByDial(mix, i + 1)!.bucket);
    expect(["fold", "call", "raise5+"].map((b) => got.filter((x) => x === b).length)).toEqual([25, 60, 15]);
  });

  it("1〜100 の整数で、偏りなく引かれる", () => {
    const rand = mulberry32(3);
    const dials = Array.from({ length: 20_000 }, () => randomPersona(rand).dial);
    expect(Math.min(...dials)).toBe(1);
    expect(Math.max(...dials)).toBe(100);
    expect(dials.reduce((a, b) => a + b, 0) / dials.length).toBeCloseTo(50.5, -0.3);
    expect(Number.isFinite(gaussian(() => 0))).toBe(true);
  });
});

describe("打つ手", () => {
  it("棋譜解析で、悪手・大悪手がほとんど付かず、バッジの付いたポストフロップの9割以上が最善級", () => {
    const rand = mulberry32(5);
    const post: string[] = [];
    let bad = 0;
    let all = 0;
    for (let i = 0; i < 160; i++) {
      const stackBb = [12, 20, 40, 70][i % 4]!;
      const hand = playHand(rand, stackBb);
      const holes = hand.getAllHoleCards();
      const record = {
        buttonFixedPos: 0, levelBigBlind: 100, board: hand.getResult().board.map(cardToString),
        seats: [0, 1, 2, 3, 4, 5].map((s) => ({ seatIndex: s, userId: `P${s}`, startingStack: stackBb * 100, holeCards: (holes.get(s) ?? []).map(cardToString) })),
        actions: hand.getEvents().filter((e) => typeof e["seatIndex"] === "number" && typeof e["street"] === "string").map((e) => ({
          sequenceNumber: e["sequenceNumber"], seatIndex: e["seatIndex"], street: e["street"], kind: e["type"],
          toAmount: e["toAmount"] ?? e["amount"] ?? null, potBefore: e["potBefore"] ?? 0,
        })),
      } as ExtractHand;
      for (let s = 0; s < 6; s++) {
        for (const d of analyzeExtractedHand(record, `P${s}`)?.decisions ?? []) {
          if (!d.classification) continue;
          all++;
          if (d.classification === "mistake" || d.classification === "blunder") bad++;
          if (d.street !== "preflop") post.push(d.classification);
        }
      }
    }
    expect(all).toBeGreaterThan(500);
    expect(bad / all).toBeLessThan(0.01);
    expect(post.filter((c) => c === "best" || c === "great" || c === "artistic").length / post.length).toBeGreaterThan(0.9);
  }, 60_000);

  it("額は、画面の操作バーのボタンにあるものだけ", () => {
    const src = readFileSync(new URL("../../../apps/web/src/components/ActionBar.tsx", import.meta.url), "utf8");
    // 操作バーのボタンを変えたら、botStrategy/sizes.ts も同じにする。
    expect(src).toContain("const POT_PCT_PRESETS = [0.1, 0.2, 0.33, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5];");
    expect(src).toContain("[2, 2.3, 2.5, 3, 4, 5].map((mult) => clamp(Math.round(bigBlind * mult)))");
    expect(src).toContain("for (const mult of [2, 2.5, 3, 4, 5, 6])");
    const rand = mulberry32(8);
    let seen = 0;
    for (let i = 0; i < 60; i++) {
      playHand(rand, 60, (hand, seat, to, kind) => {
        if (kind !== "bet" && kind !== "raise") return;
        seen++;
        expect(buttonSizes(buildBotContext(hand, seat, 6, true)!)).toContain(to);
      });
    }
    expect(seen).toBeGreaterThan(50);
  }, 60_000);

  it("採点に渡すのは自分の手札だけ(ほかの席の手札を見ない)", () => {
    const hand = newHand(mulberry32(9), 40);
    const ctx = buildBotContext(hand, 3, 6, true)!;
    const seats = handSoFar(hand, ctx).seats;
    expect(seats.filter((s) => s.holeCards.length > 0).map((s) => s.seatIndex)).toEqual([3]);
  });
});
