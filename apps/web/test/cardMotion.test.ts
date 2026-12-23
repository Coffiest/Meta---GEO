import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCardMotion } from "@/lib/cardMotion";

const src = (f: string) => readFileSync(join(__dirname, "../src", f), "utf8");
/** コメントは除いて調べる。 */
const code = (f: string) => src(f).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");

describe("札は、動きが止まっても必ず見えている(オーナー指示 2026-12-23)", () => {
  it("札を透明から出さない・端末に描画面を分けさせない", () => {
    for (const f of ["components/PlayingCard.tsx", "lib/cardMotion.ts"]) expect(code(f), f).not.toMatch(/framer-motion|opacity|visibility|will-?change/i);
    const seat = code("components/Seat.tsx");
    const flip = seat.slice(seat.indexOf("function FlipRevealCard"), seat.indexOf("const FLIP_SECONDS"));
    expect(flip).not.toMatch(/motion\.|preserve-3d|backface|rotateY/);
  });

  describe("画面の描き直しが止まった端末", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.stubGlobal("requestAnimationFrame", () => 1);
      vi.stubGlobal("cancelAnimationFrame", () => {});
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });
    it("時間が来たら、動きのスタイルが必ず外れる", () => {
      const el = { style: { transform: "" } } as HTMLElement;
      runCardMotion(el, { delay: 0.1, duration: 0.2, frame: () => "scale(0.5)" });
      expect(el.style.transform).toBe("scale(0.5)");
      vi.advanceTimersByTime(500);
      expect(el.style.transform).toBe("");
    });
  });
});
