import { describe, expect, it } from "vitest";
import { evCostOf } from "../src/evCost.js";
import { gtowEvLoss } from "../src/gtowPreflop.js";
import type { ReviewedDecision } from "../src/review.js";

const d = (x: Partial<ReviewedDecision>) => ({ street: "preflop", evLossBb: null, actionTaken: { kind: "fold" }, ...x }) as ReviewedDecision;

describe("1手で失った額", () => {
  it("プリフロップは解の EV の差", () => {
    // 40bb の BTN で AA を降りる: いちばん良いレイズの EV 11.4bb をまるごと失う
    expect(gtowEvLoss("RFI_BTN", 40, "AA", "fold")).toBeCloseTo(11.4);
    expect(gtowEvLoss("RFI_BTN", 40, "AA", "raise")).toBe(0);
    expect(evCostOf(d({ classification: "blunder", gtowScene: "RFI_BTN", gtowStack: 40 }), "AA")).toBeCloseTo(11.4);
    // EV の無いスタック(50bb)は、近いスタックの同じ場面で代える
    expect(gtowEvLoss("RFI_BTN", 50, "AA", "fold")).toBeGreaterThan(8);
    // 解に無い行動(オープンの代わりのリンプ)
    expect(gtowEvLoss("RFI_BTN", 40, "AA", "call")).toBeNull();
  });
  it("フロップ以降は、バッジを目安の額に直す", () => {
    const at = (classification: ReviewedDecision["classification"]) => evCostOf(d({ street: "turn", classification, evLossBb: 9 }), "AA");
    expect([at("inaccuracy"), at("mistake"), at("blunder")]).toEqual([0.5, 1.4, 2]);
    expect([at("best"), at("book"), at("artistic"), at(null)]).toEqual([0, 0, 0, 0]);
  });
});
