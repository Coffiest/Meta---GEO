import { describe, expect, it } from "vitest";
import { readReviewStream, type ReviewPreview } from "@/lib/reviewApi";

const bytes = new TextEncoder().encode(
  [
    { hands: [{ handNumber: 1, cards: ["As", "Kd"], board: [] }, { handNumber: 2, cards: ["2c", "2d"], board: [] }] },
    { done: 0, badge: "best", grades: ["best", "best", "good"] },
    { done: 1, badge: null, grades: ["best"] },
    { review: { tournamentId: "日本語も切れない" } },
  ]
    .map((v) => `${JSON.stringify(v)}\n`)
    .join(""),
);
const streamOf = (size: number, end = bytes.length) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < end; i += size) c.enqueue(bytes.slice(i, Math.min(end, i + size)));
      c.close();
    },
  });

describe("解析を待つ間の応答", () => {
  it.each([1, 7, 50, 10_000])("%i バイトずつ届いても、札・バッジ・結果を読める", async (size) => {
    const seen: ReviewPreview[] = [];
    const review = await readReviewStream(streamOf(size), (p) => seen.push(p));
    expect(review?.tournamentId).toBe("日本語も切れない");
    if (size < 100) {
      expect(seen[0]!.hands).toHaveLength(2);
      expect(seen.at(-1)!.badges).toEqual({ 0: "best", 1: null });
      expect(seen.at(-1)!.counts).toEqual({ best: 3, good: 1 });
    }
  });

  it("結果の行の前で切れたら null(失敗として扱う)", async () => {
    expect(await readReviewStream(streamOf(9, bytes.length - 20), () => {})).toBeNull();
  });
});
