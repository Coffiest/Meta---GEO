import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { handOf, lapOrder, spotOf, spotStory } from "../src/lib/drills";
import { TRAINER_POSITIONS, applyAction, dealHand, handIndex, sampleAction, type TrainerData } from "../src/lib/trainer";

const data = JSON.parse(readFileSync(new URL("../public/trainer/20.json", import.meta.url), "utf8")) as TrainerData;

describe("特訓のお気に入りの場面", () => {
  it("保存した場面から、手札・額・手番まで全く同じ場面が作り直せる", () => {
    let checked = 0;
    for (let i = 0; i < 400; i++) {
      const pos = TRAINER_POSITIONS[i % 8]!;
      let h = dealHand(20, pos);
      while (!h.done) {
        const node = data.nodes[h.pa];
        if (!node) break;
        if (TRAINER_POSITIONS[h.toAct!] === pos) {
          expect(handOf(spotOf(h))).toEqual(h);
          checked++;
        }
        const c = h.seats[h.toAct!]!.cards;
        h = applyAction(h, sampleAction(node, handIndex(c[0], c[1])));
      }
    }
    expect(checked).toBeGreaterThan(200);
  });

  it("一覧の説明は、フォールドを省いて席の名前で出す", () => {
    let h = dealHand(20, "LJ");
    expect(spotStory(spotOf(h))).toBe("まだ誰も参加していない");
    h = applyAction(applyAction(h, "R2"), "F");
    expect(spotStory(spotOf(h))).toBe("UTG レイズ 2");
  });
});

describe("出す順番", () => {
  const list = ["a", "b", "c"].map((key) => ({ key, deal: "" }));
  it("一巡するまで同じ場面を出さず、続けても出さない", () => {
    for (let k = 0; k < 200; k++) {
      const keys = lapOrder(list, 10, "a").map((s) => s.key);
      expect(keys.length).toBe(10);
      expect(keys[0]).not.toBe("a");
      for (let i = 0; i < 9; i += 3) expect(new Set(keys.slice(i, i + 3)).size).toBe(3);
      for (let i = 1; i < 10; i++) expect(keys[i]).not.toBe(keys[i - 1]);
    }
    expect(lapOrder([], 5)).toEqual([]);
    expect(lapOrder(list.slice(0, 1), 3).length).toBe(3);
  });
});
