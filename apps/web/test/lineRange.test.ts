import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LINE_STACKS, lineRanges, lineStack, preflopLineOf, type PreflopLine } from "@/lib/lineRange";
import { actorsOf, combosOfHand, nashViews, type RangeView } from "@/lib/rangeView";
import { TRAINER_POSITIONS, type TrainerData } from "@/lib/trainer";

/** 棋譜解析のプリフロップは、どんな手順でも自分と相手のレンジが出る(オーナー指示 2026-12-28)。 */
const DATA = Object.fromEntries(
  LINE_STACKS.map((s) => [s, JSON.parse(readFileSync(join(__dirname, `../public/trainer/${s}.json`), "utf8")) as TrainerData]),
) as Record<number, TrainerData>;

function mulberry32(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const share = (v: RangeView) => v.cells.reduce((n, c, h) => n + c.reduce((a, s) => a + s.w, 0) * combosOfHand(h), 0) / 1326;

/** でたらめに打った手順(2〜6人・1〜250bb。リンプ・コール・オールインが何回入ってもよい)の、すべての手番。 */
function* randomLines(seed: number, hands: number): Generator<PreflopLine> {
  const rand = mulberry32(seed);
  for (let i = 0; i < hands; i++) {
    const seats = [2, 3, 4, 5, 6, 7].slice(Math.floor(rand() * 5));
    const stack = Math.exp(rand() * Math.log(250));
    const bet = new Map(seats.map((s) => [s, s === 6 ? 0.5 : s === 7 ? 1 : 0]));
    const out = new Set<number>();
    const moves: PreflopLine["moves"] = [];
    let top = 1;
    let owe = new Set(seats);
    let k = 0;
    while (owe.size && seats.length - [...out].filter((s) => (bet.get(s) ?? 0) < stack).length > 1 && moves.length < 24) {
      const seat = seats[k++ % seats.length]!;
      if (!owe.delete(seat)) continue;
      // 全員が降りて回ってきた BB に決定は無い
      if (seat === 7 && moves.every((m) => m.kind === "F")) break;
      yield { hero: seat, moves: [...moves], stack, callOnly: top >= stack };
      const r = rand();
      if (r < 0.35 && bet.get(seat)! < top) {
        moves.push({ seat, kind: "F", to: 0 });
        out.add(seat);
      } else if (r < 0.65 || top >= stack) {
        moves.push({ seat, kind: "C", to: top });
        bet.set(seat, top);
      } else {
        const jam = r > 0.92 || top * 2.5 >= stack;
        top = jam ? stack : top * (2 + rand());
        moves.push({ seat, kind: jam ? "J" : "R", to: top });
        bet.set(seat, top);
        owe = new Set(seats.filter((s) => s !== seat && !out.has(s) && bet.get(s)! < stack));
      }
    }
  }
}

describe("どんな手順でもレンジが出る", () => {
  it("でたらめに打った手順のすべての手番で、自分も相手も空にならない", () => {
    let n = 0;
    const bad: string[] = [];
    for (const line of randomLines(7, 900)) {
      n++;
      const r = lineRanges(DATA[lineStack(line.stack)]!, line);
      const live = new Set<number>();
      for (const m of line.moves) if (m.seat !== line.hero) m.kind === "F" ? live.delete(m.seat) : live.add(m.seat);
      const ok =
        r &&
        r.mine.cells.length === 169 &&
        share(r.mine) > 0.01 &&
        r.opponents.length >= Math.max(1, live.size) &&
        r.opponents.every((o) => share(o) >= 0.004 && o.cells.every((c) => c.reduce((a, s) => a + s.w, 0) <= 1.01)) &&
        new Set([r.mine.pos, ...r.opponents.map((o) => o.pos)]).size === r.opponents.length + 1;
      if (!ok) bad.push(JSON.stringify(line));
    }
    expect(n).toBeGreaterThan(3000);
    expect(bad.slice(0, 3)).toEqual([]);
  }, 60_000);

  it("データに同じ手順があれば、その場面そのものを使う", () => {
    const data = DATA[40]!;
    const bad: string[] = [];
    for (const [pa, node] of Object.entries(data.nodes)) {
      if (!pa.startsWith("F-F")) continue;
      const line: PreflopLine = {
        hero: TRAINER_POSITIONS.indexOf(node.actor),
        moves: actorsOf(pa).map(({ code, seat }) => ({ seat, kind: code === "F" ? "F" : code === "RAI" ? "J" : code.startsWith("R") ? "R" : "C", to: code === "RAI" ? 40 : Number(code.slice(1)) || 0 })),
        stack: 40,
        callOnly: false,
      };
      const r = lineRanges(data, line)!;
      // 自分がそこまで残る手がほとんど無い場面だけは、近い場面に送ってよい
      if (r.pa !== pa && !line.moves.some((m) => m.seat === line.hero)) bad.push(`${pa} → ${r.pa}`);
    }
    expect(bad).toEqual([]);
  });

  it("コールかフォールドしか選べない場面で、レイズの色を出さない", () => {
    const line: PreflopLine = { hero: 7, moves: [{ seat: 5, kind: "R", to: 2 }, { seat: 6, kind: "F", to: 0 }], stack: 12, callOnly: true };
    const labels = new Set(lineRanges(DATA[12]!, line)!.mine.cells.flat().map((s) => s.label));
    expect([...labels].sort()).toEqual(["コール", "フォールド"]);
  });

  it("実際のハンドの手順を読む(短いオールインは、その額をスタックとみなす)", () => {
    const act = (sequenceNumber: number, seatIndex: number, kind: string, toAmount: number | null) => ({ sequenceNumber, seatIndex, street: "preflop", kind, toAmount });
    const actions = [act(0, 1, "postBlind", 50), act(1, 2, "postBlind", 100), act(2, 2, "postAnte", 100), act(3, 3, "call", 100), act(4, 4, "allIn", 800), act(5, 5, "fold", null), act(6, 0, "fold", null), act(7, 1, "call", 800)];
    const l = preflopLineOf({ actions, buttonFixedPos: 0, seatCount: 6 }, { sequenceNumber: 7, seatIndex: 1, effStackBb: 60 })!;
    expect(l).toMatchObject({ hero: 6, stack: 8 });
    expect(l.moves.map((m) => m.seat + m.kind)).toEqual(["2C", "3J", "4F", "5F"]);
  });
});

describe("短いスタックのレンジ", () => {
  it("自分は全部の手、相手はオールインした手だけ", () => {
    const v = nashViews({ kind: "call", heroPos: "BB", stackBb: 2, hero: "9".repeat(168) + "0", opponents: [{ pos: "SB", range: "9" + "0".repeat(168) }] });
    expect(v.mine.cells[0]!.map((s) => s.label)).toEqual(["コール"]);
    expect(v.mine.cells[168]!.map((s) => s.label)).toEqual(["フォールド"]);
    expect(v.opponents[0]!.cells[168]).toEqual([]);
  });
});
