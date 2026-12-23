import { describe, expect, it } from "vitest";
import { squeezeFacts, squeezeRange } from "../src/reviewGto.js";

describe("スクイーズの判定材料(オープンレンジの上位半分)", () => {
  it("AA は上位半分、72o は入らない", () => {
    const aa = squeezeFacts({ openerPos: "CO", heroPos: "BB", handClass: "AA", effStackBb: 60 });
    const trash = squeezeFacts({ openerPos: "CO", heroPos: "BB", handClass: "72o", effStackBb: 60 });
    expect(aa?.inTopHalf).toBe(true);
    expect(trash?.inTopHalf).toBe(false);
  });
});

describe("スクイーズのレンジ表", () => {
  const LABELS = Array.from({ length: 169 }, (_, h) => {
    const R = "AKQJT98765432";
    const [r, c] = [Math.floor(h / 13), h % 13];
    return r === c ? R[r]! + R[r]! : r < c ? `${R[r]}${R[c]}s` : `${R[c]}${R[r]}o`;
  });

  it.each([
    ["CO", "BTN", "BB", 60],
    ["UTG", "BTN", "SB", 30],
    ["HJ", "CO", "BTN", 18],
  ])("%s のオープンに %s がコール、%s(%ibb): 169手すべてで判定と同じ", (openerPos, callerPos, heroPos, effStackBb) => {
    const t0 = performance.now();
    const t = squeezeRange({ openerPos, callerPos, heroPos, effStackBb })!;
    expect(performance.now() - t0).toBeLessThan(1000);
    expect([t.hero.length, t.opener.length]).toEqual([169, 169]);
    LABELS.forEach((handClass, i) => {
      const f = squeezeFacts({ openerPos, heroPos, handClass, effStackBb })!;
      const want = f.inTopHalf ? "s" : /^A[54]s$/.test(handClass) ? "b" : f.inCallRange ? "c" : "f";
      expect(t.hero[i], handClass).toBe(want);
    });
    expect(t.opener).toContain("1");
    expect(t.opener).toContain("2");
  });
});
