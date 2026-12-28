import { beforeEach, expect, it, vi } from "vitest";

const fetchReviewBadges = vi.fn();
vi.mock("../src/lib/reviewApi", () => ({ fetchReviewBadges }));

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  fetchReviewBadges.mockReset();
});

it("まだできていない・通信に失敗したバッジは、画面を開き直さなくても取り直す", async () => {
  const b = { badge: "best", hands: {}, ev: {} };
  fetchReviewBadges.mockResolvedValueOnce({ a: b }).mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ b });
  const { wantReviewBadges } = await import("../src/lib/reviewBadges");
  wantReviewBadges("a", "t");
  wantReviewBadges("b", "t");
  await vi.advanceTimersByTimeAsync(20_000);
  // a は1回で届き、b だけを頼み直して、届いたら止まる。
  expect(fetchReviewBadges.mock.calls.map((c) => c[0])).toEqual([["a", "b"], ["b"], ["b"]]);
});

it("ずっと届かないときは、いつまでも頼み続けない", async () => {
  fetchReviewBadges.mockResolvedValue(null);
  const { wantReviewBadges } = await import("../src/lib/reviewBadges");
  wantReviewBadges("a", "t");
  await vi.advanceTimersByTimeAsync(600_000);
  expect(fetchReviewBadges).toHaveBeenCalledTimes(20);
});

it("EVロスの色は、バッジと同じ色で少ないほど緑・多いほど赤", async () => {
  const { evLossColor, evLossText } = await import("../src/lib/classification");
  expect([0, 1.4, 3, 6, 10, 20].map(evLossColor)).toEqual(["#22a06b", "#22a06b", "#34a853", "#f2c744", "#ef8a3c", "#f06a6e"]);
  expect([0, 0.04, 0.5, 12.34].map(evLossText)).toEqual(["0.0", "0.0", "-0.5", "-12.3"]);
});

it("EVロスは、まだ計算されていない間(古い作り置き)は頼み直す", async () => {
  const old = { badge: "best", hands: {} };
  fetchReviewBadges.mockResolvedValueOnce({ a: old }).mockResolvedValue({ a: { ...old, ev: { h: 0.5 } } });
  const { wantReviewBadges } = await import("../src/lib/reviewBadges");
  wantReviewBadges("a", "t");
  await vi.advanceTimersByTimeAsync(20_000);
  expect(fetchReviewBadges).toHaveBeenCalledTimes(2);
});
