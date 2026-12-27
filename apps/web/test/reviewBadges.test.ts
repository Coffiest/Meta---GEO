import { beforeEach, expect, it, vi } from "vitest";

const fetchReviewBadges = vi.fn();
vi.mock("../src/lib/reviewApi", () => ({ fetchReviewBadges }));

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  fetchReviewBadges.mockReset();
});

it("まだできていない・通信に失敗したバッジは、画面を開き直さなくても取り直す", async () => {
  const b = { badge: "best", hands: {} };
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
