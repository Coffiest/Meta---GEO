import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** 発熱対策(オーナー指示 2026-12-23)。端末を熱くする作り方が戻ってこないように見張る。 */
const SRC = join(__dirname, "../src");
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [];
  });

describe("発熱対策", () => {
  it("framer-motion の repeat: Infinity を使わない(閉じた画面の裏でも回り続ける)", () => {
    const hits = files(SRC).filter((f) => /repeat:\s*Infinity/.test(readFileSync(f, "utf8")));
    expect(hits).toEqual([]);
  });

  it("プレイ中のガラスと押すボタンに、ぼかしを付けない", () => {
    const css = readFileSync(join(SRC, "app/globals.css"), "utf8");
    for (const sel of [".table-glass", ".table-bg .glass-bar", ".glass-btn,"]) {
      const at = css.indexOf(`\n${sel}`);
      expect(at, sel).toBeGreaterThan(-1);
      expect(css.slice(at, css.indexOf("}", at)), sel).not.toMatch(/backdrop-filter:(?!\s*none)/);
    }
  });
});
