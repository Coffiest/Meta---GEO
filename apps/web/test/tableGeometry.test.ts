import { describe, expect, it } from "vitest";
import {
  centerRects,
  DEALER_BUTTON_SIZE,
  DESIGN_HEIGHT,
  MIN_DESIGN_HEIGHT,
  DESIGN_WIDTH,
  designHeightFor,
  distanceToRect,
  seatRects,
  tableLayout,
} from "../src/components/table3d/geometry";

/**
 * 3D の卓の投影。DOM の席・ボード・ポット・ディーラーボタンは、3D と同じカメラで基準点を投影した位置に置く。
 * 設計枠の高さは端末の縦横比で変わる(604〜860)。どの高さでも卓が枠に収まり、席が重ならないことを確かめる。
 */
const HEIGHTS = [597, 680, 760, 860];

describe("designHeightFor", () => {
  it("縦長の画面ほど枠を高くする(604〜860、10px 刻み)", () => {
    expect(designHeightFor(386, 520)).toBe(MIN_DESIGN_HEIGHT);
    expect(designHeightFor(386, 620)).toBe(720);
    expect(designHeightFor(386, 2000)).toBe(860);
    expect(designHeightFor(800, 500)).toBe(MIN_DESIGN_HEIGHT);
  });
});

describe.each(HEIGHTS)("tableLayout(%i)", (H) => {
  const l = tableLayout(H);

  it("卓の外周は設計枠の中に収まり、上下の余白は奥の席の手札と自席のブロックのぶんだけ", () => {
    expect(l.bounds.left).toBeGreaterThanOrEqual(0);
    expect(l.bounds.right).toBeLessThanOrEqual(DESIGN_WIDTH);
    expect(l.bounds.top).toBeGreaterThanOrEqual(74);
    expect(l.bounds.bottom).toBeLessThanOrEqual(H - 50);
    // 卓が枠の縦を使い切っている(上下に帯を余らせない)。
    expect(l.bounds.bottom - l.bounds.top).toBeGreaterThan(H - 140);
  });

  it("相手の席は枠の中にあり、重ならない", () => {
    const seats = [1, 2, 3, 4, 5].map((s) => l.seats[s]!);
    for (const p of seats) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(DESIGN_WIDTH);
      expect(p.y).toBeGreaterThan(40);
      expect(p.y).toBeLessThan(H * 0.75);
    }
    for (let i = 0; i < seats.length; i++) {
      for (let j = i + 1; j < seats.length; j++) {
        expect(Math.hypot(seats[i]!.x - seats[j]!.x, seats[i]!.y - seats[j]!.y)).toBeGreaterThan(110);
      }
    }
  });

  it("奥ほど小さく、左右は対称。ポットはボードより奥", () => {
    expect(l.seats[3]!.depthScale).toBeLessThan(l.seats[1]!.depthScale);
    expect(l.seats[1]!.x + l.seats[5]!.x).toBeCloseTo(DESIGN_WIDTH, 3);
    expect(l.pot.y).toBeLessThan(l.board.y);
    expect(l.boardTiltDeg).toBeGreaterThan(0);
    expect(l.boardTiltDeg).toBeLessThan(60);
  });
});

/** 取りうる枠の高さすべて(10px 刻み)× 6人卓・8人卓で、重なりが起こりえないことを確かめる。 */
describe.each([6, 8])("ディーラーボタン(%i人卓)", (n) => {
  const min = designHeightFor(1000, 1, n);
  const heights = [min, ...Array.from({ length: 27 }, (_, i) => 600 + i * 10).filter((h) => h > min)];
  it.each(heights)("高さ %i: 席・勝率・ポット・ボードが使いうる場所と絶対に重ならず、自分の席に一番近い", (H) => {
    const l = tableLayout(H, n);
    const slots = Object.keys(l.seats).map(Number);
    for (const s of slots) {
      const d = l.dealer[s];
      expect(d, `席 ${s} の置き場所`).toBeDefined();
      const all = [...centerRects(l.pot, l.board), ...slots.flatMap((o) => seatRects(o, l.seats[o]!, H))];
      for (const r of all) expect(distanceToRect(d!.x, d!.y, r), `席 ${s}`).toBeGreaterThan(DEALER_BUTTON_SIZE / 2);
      const near = (o: number) => distanceToRect(d!.x, d!.y, seatRects(o, l.seats[o]!, H)[0]!);
      for (const o of slots) if (o !== s) expect(near(s), `席 ${s} と ${o}`).toBeLessThan(near(o));
      expect(near(s), `席 ${s} から離れすぎない`).toBeLessThan(90);
    }
  });
});
