import { describe, expect, it } from "vitest";
import { RANKS, SUITS, cardToString } from "../src/types/card.js";
import { bmcbBoardOf } from "../src/review/bmcb.js";
import { cbPlanForFlop } from "../src/review/flopCb.js";
import { handInRange, handKeyOf } from "../src/review/articleRules.js";

/** 記録の 10 は "10h"(`cardToString`)。解説・格付けの側で "Th" と同じに読めているかを、全フロップで確かめる。 */
const deck = SUITS.flatMap((suit) => RANKS.map((rank) => cardToString({ rank, suit })));
const asT = (c: string) => c.replace(/^10/, "T");

describe("10 の札を正しく読む", () => {
  it("全フロップで、10 を含むボードの分類と CB の計画が T 表記と同じ", () => {
    let withTen = 0;
    const wrong = { bmcb: 0, plan: 0 };
    for (let i = 0; i < deck.length; i++)
      for (let j = i + 1; j < deck.length; j++)
        for (let k = j + 1; k < deck.length; k++) {
          const f = [deck[i]!, deck[j]!, deck[k]!];
          if (!f.some((c) => c.startsWith("10"))) continue;
          withTen++;
          if (bmcbBoardOf(f) !== bmcbBoardOf(f.map(asT))) wrong.bmcb++;
          if (JSON.stringify(cbPlanForFlop(f)) !== JSON.stringify(cbPlanForFlop(f.map(asT)))) wrong.plan++;
        }
    expect(withTen).toBe(4804);
    expect(wrong).toEqual({ bmcb: 0, plan: 0 });
  });

  it("10 を含む手札が、記事のルールのレンジに当たる", () => {
    expect(handKeyOf(["10h", "10d"])).toEqual(handKeyOf(["Th", "Td"]));
    expect(handKeyOf(["10h", "10d"])).not.toBeNull();
    expect(handInRange(["Ah", "10h"], ["ATs+"])).toBe(true);
    expect(handInRange(["Ah", "10d"], ["ATs+"])).toBe(false);
  });
});
