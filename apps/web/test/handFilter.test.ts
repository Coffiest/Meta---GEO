import { describe, expect, it } from "vitest";
import { applyHandFilter, NO_FILTER, type HandFilter } from "../src/lib/handFilter";

const row = (handId: string, day: number, position: string, bb: number, joined: boolean, tournamentId = "t") => ({
  handId, tournamentId, playedAt: `2026-12-0${day}T00:00:00Z`, position, deltaChips: bb * 200, bigBlind: 200, joined,
});
const rows = [row("a", 4, "BTN", 5, true), row("b", 3, "BB", 0, false), row("c", 2, "SB", -12, true), row("d", 1, "BTN", 30, true), row("e", 5, "CO", -1, true, "まだ")];
const grades = { hands: { a: "best", b: "good", c: "blunder", d: "artistic" }, ev: { c: 2, d: 0.3 } } as const;
const run = (f: Partial<HandFilter>) => applyHandFilter(rows, { ...NO_FILTER, ...f }, (t) => (t === "t" ? grades : undefined)).map((h) => h.handId).join("");

describe("履歴のハンドの絞り込みと並べ替え", () => {
  it("並べ替え", () => {
    expect(run({})).toBe("eabcd");
    expect(run({ sort: "evLoss" })).toBe("cdabe"); // 損の無いものは新しい順、まだ計算中のものは最後
    expect(run({ sort: "won" })).toBe("dabec");
    expect(run({ sort: "lost" })).toBe("cebad");
  });
  it("絞り込み。同じ種類はどれか、違う種類はすべて", () => {
    expect(run({ joined: true })).toBe("eacd");
    expect(run({ result: "won" })).toBe("ad");
    expect(run({ result: "lost" })).toBe("ec");
    expect(run({ positions: ["BTN", "SB"] })).toBe("acd");
    expect(run({ badges: ["artistic"] })).toBe("d");
    expect(run({ badges: ["excellent", "blunder"] })).toBe("bc"); // 好手は良手として扱う
    expect(run({ badges: ["blunder", "best"], positions: ["BTN"], result: "won" })).toBe("a");
  });
});
