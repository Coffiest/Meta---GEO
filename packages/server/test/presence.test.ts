import { describe, expect, it } from "vitest";
import { activeGames } from "../src/activeGames.js";
import { playerPresence, presenceSnapshot, touchPresence, touchSeated } from "../src/presence.js";

describe("管理者画面のアクティブユーザー", () => {
  it("最近見えた人と、卓で遊んでいる人を数える(遊んでいる人を先に並べる)", async () => {
    touchPresence("u-home", "ホームの人");
    activeGames.setActive("u-table", "sng");
    const snap = await presenceSnapshot(async (ids) => new Map(ids.map((id) => [id, `名前:${id}`])));
    const ids = snap.users.map((u) => u.userId);
    expect(ids).toContain("u-home");
    expect(ids).toContain("u-table");
    expect(snap.users[0]!.userId).toBe("u-table");
    expect(snap.users.find((u) => u.userId === "u-table")!.displayName).toBe("名前:u-table");
    expect(snap.playingCount).toBeGreaterThanOrEqual(1);
    expect(snap.activeCount).toBe(snap.users.length);
    activeGames.clearActive("u-table");
  });
});

describe("プレイヤー詳細のオンライン表示", () => {
  it("アプリを開いた人も、ハンドを配られた人も、同じ形でオンラインになる", () => {
    touchPresence("p-app", "開いた人");
    touchSeated(["p-dealt"]);
    for (const id of ["p-app", "p-dealt"]) {
      const p = playerPresence(id, [null, undefined]);
      expect(p.online).toBe(true);
      expect(Object.keys(p).sort()).toEqual(["lastLoginAt", "online"]);
      expect(Date.now() - Date.parse(p.lastLoginAt!)).toBeLessThan(5000);
    }
  });
  it("見えていない人はオフラインで、保存済みの時刻のうち新しいほうを返す", () => {
    const older = new Date("2026-12-01T00:00:00Z");
    const newer = new Date("2026-12-05T00:00:00Z");
    expect(playerPresence("p-gone", [older, newer])).toEqual({ online: false, lastLoginAt: newer.toISOString() });
    expect(playerPresence("p-never", [null, undefined])).toEqual({ online: false, lastLoginAt: null });
  });
  it("配られた記録は、管理者画面の人数に入れない", async () => {
    touchSeated(["p-seat-only"]);
    const snap = await presenceSnapshot(async () => new Map());
    expect(snap.users.map((u) => u.userId)).not.toContain("p-seat-only");
  });
});
