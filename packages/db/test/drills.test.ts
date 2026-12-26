import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../src/client.js";
import { DRILL_LIMIT, getDrills, recordDrillResult, setDrillFavorite, validDrillSpot } from "../src/drills.js";

/** 特訓のお気に入り。実 DB が必要。 */
const DEAL = "AsKsQsJsTs9s8s7s6s5s4s3s2sAhKhQh";
const spot = (n: number) => ({ key: `12|LJ|R${n}|9sTs`, deal: DEAL });
let me = "";
beforeAll(async () => {
  me = (await prisma.user.create({ data: { displayName: `Dr-${Date.now()}` } })).id;
});
afterAll(async () => {
  await prisma.drillSpot.deleteMany({ where: { userId: me } });
  await prisma.user.delete({ where: { id: me } });
});

describe("特訓のお気に入り", () => {
  it("形のおかしい場面・手札の食い違う場面は受け付けない", () => {
    expect(validDrillSpot("12|LJ|F-F|9sTs", DEAL)).toBe(true);
    expect(validDrillSpot("100|UTG||AsKs", DEAL)).toBe(true);
    expect(validDrillSpot("20|BB|F-R2.1-F-RAI-F-C-F|KhQh", DEAL)).toBe(true);
    expect(validDrillSpot("12|LJ|F-F|AsKs", DEAL)).toBe(false);
    expect(validDrillSpot("13|LJ|F-F|9sTs", DEAL)).toBe(false);
    expect(validDrillSpot("12|LJ|<b>|9sTs", DEAL)).toBe(false);
    expect(validDrillSpot("12|LJ|F-F|9sTs", DEAL.replace("Kh", "As"))).toBe(false);
  });

  it("入れる・同じ場面は1つ・外すと消える", async () => {
    await setDrillFavorite(me, spot(1), true);
    await setDrillFavorite(me, spot(1), true);
    expect((await getDrills(me)).favorites).toEqual([spot(1)]);
    await setDrillFavorite(me, spot(1), false);
    expect(await prisma.drillSpot.count({ where: { userId: me } })).toBe(0);
  });

  it("いっぱいなら入れず、前のものも消さない", async () => {
    await prisma.drillSpot.createMany({ data: Array.from({ length: DRILL_LIMIT }, (_, i) => ({ userId: me, ...spot(i), favoriteAt: new Date() })) });
    expect(await setDrillFavorite(me, spot(999), true)).toBe(false);
    expect(await setDrillFavorite(me, spot(5), true)).toBe(true);
    expect((await getDrills(me)).favorites.length).toBe(DRILL_LIMIT);
  });

  it("ミスは続けて2回正解で外れる。間違えたら数え直し。お気に入りは残る", async () => {
    await prisma.drillSpot.deleteMany({ where: { userId: me } });
    const misses = async () => (await getDrills(me)).misses.map((m) => m.streak);
    await recordDrillResult(me, spot(1), true); // ミスしていない場面の正解は記録しない
    expect(await prisma.drillSpot.count({ where: { userId: me } })).toBe(0);
    await recordDrillResult(me, spot(1), false);
    await recordDrillResult(me, spot(1), true);
    expect(await misses()).toEqual([1]);
    await recordDrillResult(me, spot(1), false);
    expect(await misses()).toEqual([0]);
    await setDrillFavorite(me, spot(1), true);
    await recordDrillResult(me, spot(1), true);
    await recordDrillResult(me, spot(1), true);
    expect(await misses()).toEqual([]);
    expect((await getDrills(me)).favorites).toEqual([spot(1)]);
  });

  it("ミスは新しい100件だけ残す", async () => {
    await prisma.drillSpot.deleteMany({ where: { userId: me } });
    await prisma.drillSpot.createMany({ data: Array.from({ length: DRILL_LIMIT }, (_, i) => ({ userId: me, ...spot(i), missedAt: new Date(1e12 + i) })) });
    await recordDrillResult(me, spot(999), false);
    const keys = (await getDrills(me)).misses.map((m) => m.key);
    expect(keys.length).toBe(DRILL_LIMIT);
    expect(keys[0]).toBe(spot(999).key);
    expect(keys).not.toContain(spot(0).key);
    expect(await prisma.drillSpot.count({ where: { userId: me } })).toBe(DRILL_LIMIT);
  });
});
