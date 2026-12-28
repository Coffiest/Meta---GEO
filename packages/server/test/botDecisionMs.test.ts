import { afterEach, describe, expect, it } from "vitest";
import type { PlayerAction } from "@meta-geo/engine";
import { ACTION_CLOCK_MS, botDecisionMs } from "../src/gameServer.js";
import { MIN_THINK_MS, setThinkPaceForTest } from "../src/botStrategy/thinkTime.js";

/** 行動するまでの時間(オーナー指示 2026-12-28)。実際のプレイヤーの分布から引き、人ごとの速さと場面の迷いで動かす。 */
const act = (kind: PlayerAction["kind"]) => ({ kind, ...(kind === "bet" || kind === "raise" ? { toAmount: 400 } : {}) }) as PlayerAction;
const sample = (street: string, kind: PlayerAction["kind"], o: { doubt?: number; pace?: number; timeBank?: boolean; n?: number } = {}) =>
  Array.from({ length: o.n ?? 4_000 }, () => botDecisionMs(street, { action: act(kind), doubt: o.doubt ?? 0.4 }, o.pace ?? 0, o.timeBank ?? false));
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

afterEach(() => setThinkPaceForTest(new Map()));

describe("botDecisionMs", () => {
  it("速すぎず、タイムバンクの無い卓では必ず持ち時間の中で動く", () => {
    for (const street of ["preflop", "flop", "turn", "river"]) {
      for (const kind of ["fold", "check", "call", "bet", "raise", "allIn"] as const) {
        const xs = sample(street, kind, { doubt: 1, pace: 2.5 }).concat(sample(street, kind, { doubt: 0, pace: -2.5 }));
        expect(Math.min(...xs)).toBeGreaterThanOrEqual(MIN_THINK_MS);
        expect(Math.max(...xs)).toBeLessThan(ACTION_CLOCK_MS);
      }
    }
  });

  it("人によって速さが違い、迷う場面ほど長い", () => {
    expect(median(sample("flop", "call", { pace: 1 }))).toBeGreaterThan(median(sample("flop", "call", { pace: -1 })) * 1.3);
    expect(median(sample("flop", "call", { doubt: 1 }))).toBeGreaterThan(median(sample("flop", "call", { doubt: 0 })) * 1.2);
  });

  it("実測の分布があれば、それに従う", () => {
    setThinkPaceForTest(new Map([["turn:call", [900, 1500, 3000, 4500, 6000, 7500, 10_000, 14_000, 16_500]]]));
    const xs = Array.from({ length: 6_000 }, (_, i) => botDecisionMs("turn", { action: act("call"), doubt: 0.4 }, [-1.2, -0.4, 0.4, 1.2][i % 4]!, false));
    expect(median(xs)).toBeGreaterThan(5_200);
    expect(median(xs)).toBeLessThan(6_800);
  });

  it("タイムバンクは、ある卓のターン/リバーのチェック以外で、ごく稀", () => {
    const over = (xs: number[]) => xs.filter((x) => x > ACTION_CLOCK_MS).length / xs.length;
    expect(over(sample("flop", "call", { timeBank: true, n: 20_000 }))).toBe(0);
    expect(over(sample("river", "check", { timeBank: true, n: 20_000 }))).toBe(0);
    const rate = over(sample("river", "call", { timeBank: true, n: 40_000 }));
    expect(rate).toBeGreaterThan(0);
    expect(rate).toBeLessThan(0.015);
  });
});
