import { describe, expect, it } from "vitest";
import { canAdvance, EMPTY_PACE, latestDrill, nextDrill, receiveDrill, type DrillView } from "../src/lib/drillView";

/** フレンドの特訓を見る側が、自分のペースで判定を見られること。 */
const view = (n: number, judged: boolean) =>
  ({ kind: "redo", mode: "blunder", index: n, at: 3, judged: judged ? { correct: false } : null }) as unknown as DrillView;
const feed = (...views: DrillView[]) => views.reduce(receiveDrill, EMPTY_PACE);

describe("見ている側の進み方", () => {
  it("本人が次へ進んでも、見ている判定は閉じない", () => {
    const first = view(0, true);
    let p = feed(view(0, false), first);
    expect(p.held).toBe(first);
    expect(canAdvance(p)).toBe(false); // 本人もまだ同じ判定を見ている
    p = [view(1, false), view(1, true), view(2, false), view(2, true), view(3, false)].reduce(receiveDrill, p);
    expect(p.held).toBe(first);
    expect(canAdvance(p)).toBe(true);
    p = nextDrill(p);
    expect((p.held as { index: number }).index).toBe(1);
    p = nextDrill(p);
    expect((p.held as { index: number }).index).toBe(2);
    p = nextDrill(p);
    expect(p.held).toBeNull(); // 追いついた。以後は本人のいまの画面
    expect((p.live as { index: number }).index).toBe(3);
  });

  it("最新へは、本人のいまの画面へ飛ぶ(判定を見ている最中なら、その判定)", () => {
    const p = feed(view(0, true), view(1, false), view(1, true), view(2, false));
    expect(latestDrill(p)).toMatchObject({ held: null, queue: [] });
    const now = view(2, true);
    const q = latestDrill(receiveDrill(p, now));
    expect(q.held).toBe(now);
    expect(q.queue).toEqual([]);
    expect(canAdvance(q)).toBe(false);
  });

  it("同じ判定が送り直されても、二重に数えない", () => {
    const p = feed(view(0, true), view(0, true), view(0, true));
    expect(p.queue).toEqual([]);
    // 「もう一度」で打ち直した判定は、別の判定として数える
    expect(receiveDrill(receiveDrill(p, view(0, false)), view(0, true)).queue).toHaveLength(1);
  });
});
