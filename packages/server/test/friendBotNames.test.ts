import { describe, expect, it } from "vitest";
import { BOT_PROFILES, FRIEND_BOT_NAME_PREFIX, pickBotProfiles } from "../src/gameServer.js";
import { BOT_NAME_GROUPS } from "../src/seatNames.js";

/** フレンド対戦の「ボット1」〜の名前は、通常の対戦の自動の席の名前と絶対に重ならない(オーナー指示 2026-11-05)。 */
describe("自動の席の名前", () => {
  it("通常の名前に「ボット」で始まる名前・bot を含む名前が無い", () => {
    const names = pickBotProfiles(2000).map((p) => p.name);
    for (const n of names) {
      expect(n.startsWith(FRIEND_BOT_NAME_PREFIX)).toBe(false);
      expect(/bot|ボット|ﾎﾞｯﾄ/i.test(n)).toBe(false);
    }
  });

  it("474個以上(以前の3倍)あり、重複せず、登録できる長さ(16文字)に収まる", () => {
    const names = BOT_PROFILES.map((p) => p.name);
    expect(names.length).toBeGreaterThanOrEqual(474);
    expect(new Set(names).size).toBe(names.length);
    expect(names.filter((n) => n.length > 16 || n !== n.trim())).toEqual([]);
  });

  it("大会の人数ぶん選んでも同じ名前が重ならず、6系統が混ざる", () => {
    const names = pickBotProfiles(24).map((p) => p.name);
    expect(new Set(names).size).toBe(24);
    for (const g of BOT_NAME_GROUPS) expect(names.filter((n) => g.includes(n)).length).toBe(4);
  });
});
