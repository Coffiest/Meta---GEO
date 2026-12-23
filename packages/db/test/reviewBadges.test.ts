import { describe, expect, it } from "vitest";
import { averageBadge, worstBadge } from "../src/reviewBadges.js";

describe("履歴に出すバッジ", () => {
  it("ハンドはいちばん悪いバッジ", () => {
    expect(worstBadge(["best", "mistake", "book"])).toBe("mistake");
    expect(worstBadge(["best", "blunder", "inaccuracy"])).toBe("blunder");
    expect(worstBadge(["best", "best", null])).toBe("best");
  });
  it("「!!」が1つでもあれば、ハンドもトーナメントも「!!」", () => {
    expect(worstBadge(["blunder", "artistic"])).toBe("artistic");
    expect(averageBadge(["blunder", "blunder", "artistic"])).toBe("artistic");
  });
  it("トーナメントは平均", () => {
    expect(averageBadge(["best", "good", "blunder"])).toBe("good"); // (1 + 4 + 8) / 3 = 4.3
    expect(averageBadge(["mistake", "blunder", "blunder"])).toBe("blunder");
  });
  it("バッジの付いた決定が無ければ無し", () => {
    expect([worstBadge([null]), averageBadge([])]).toEqual([null, null]);
  });
});
