import { describe, expect, it } from "vitest";
import { cardToAssetName } from "@/components/PlayingCard";
import { CARD_BACK_SRC, CARD_FACE_NAMES, cardFaceSrc } from "@/data/cardImages";

describe("カードの画像(アプリに埋め込み。1枚も欠けない)", () => {
  it("どの書き方の札でも、必ず中身のある絵が引ける", () => {
    expect(CARD_FACE_NAMES).toHaveLength(52);
    const seen = new Set<string>();
    for (const r of ["A", "K", "Q", "J", "T", "10", "9", "8", "7", "6", "5", "4", "3", "2"])
      for (const s of ["s", "h", "d", "c"]) {
        const src = cardFaceSrc(cardToAssetName(r + s));
        expect(Buffer.from(src.split(",")[1]!, "base64").subarray(8, 12).toString()).toBe("WEBP");
        seen.add(src);
      }
    expect(seen.size).toBe(52);
    expect(CARD_BACK_SRC.length).toBeGreaterThan(1000);
  });
});
