import { describe, expect, it } from "vitest";
import { countGrades, stackLine } from "@/lib/reviewSummary";

describe("棋譜解析のまとめ", () => {
  it("待っている間の数と、結果から数えた数が同じ形になる", () => {
    expect(countGrades({ best: 2, blunder: 1 })).toEqual(countGrades(["best", null, "blunder", "best"]));
  });
  it("線は左端から右端まで、いちばん多いときが上端・0BB が下端", () => {
    const g = stackLine([{ stack: 50, badge: null }, { stack: 100, badge: null }, { stack: 0, badge: "blunder" }]);
    expect(g.line).toBe("M0.00 50.00L50.00 0.00L100.00 100.00");
    expect(g.max).toBe(100);
  });
  it("全部 0BB でも数にならない値を出さない", () => {
    expect(stackLine([{ stack: 0, badge: null }]).line).toBe("M0.00 100.00");
  });
});
