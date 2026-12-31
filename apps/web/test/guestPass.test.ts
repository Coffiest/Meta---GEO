import { describe, expect, it } from "vitest";
import { forgetGuestPass, pendingGuestPasses, rememberGuestPass } from "../src/lib/guestPass";

const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

describe("ログインせずに買った分の控え", () => {
  it("あとから来た番号で、前に払った分の控えが消えない", () => {
    const s = store();
    rememberGuestPass(s, "cs_live_paid1");
    rememberGuestPass(s, "cs_live_paid2");
    rememberGuestPass(s, "cs_live_paid1");
    rememberGuestPass(s, "でたらめ");
    expect(pendingGuestPasses(s)).toEqual(["cs_live_paid1", "cs_live_paid2"]);
    for (let i = 0; i < 50; i++) rememberGuestPass(s, `cs_x${i}`);
    expect(pendingGuestPasses(s)).toHaveLength(20);
    expect(pendingGuestPasses(s)[0]).toBe("cs_live_paid1");
    forgetGuestPass(s, "cs_live_paid1");
    expect(pendingGuestPasses(s)).not.toContain("cs_live_paid1");
    expect(pendingGuestPasses(s)).toContain("cs_live_paid2");
  });
  it("壊れた控えでも落ちない", () => {
    const s = store();
    s.setItem("pokerart.guestPass.v1", "{");
    expect(pendingGuestPasses(s)).toEqual([]);
  });
});
