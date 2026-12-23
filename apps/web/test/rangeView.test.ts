import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  actorsOf,
  geoOpponentSpot,
  HAND_NAMES,
  opponentScenes,
  SCENE_STACK_FALLBACK,
  sceneRange,
  trainerOpponentRanges,
  trainerOwnRange,
} from "@/lib/rangeView";
import { TRAINER_POSITIONS, type TrainerData } from "@/lib/trainer";

const data = JSON.parse(readFileSync(join(__dirname, "../public/trainer/20.json"), "utf8")) as TrainerData;
const GTOW = join(__dirname, "../../../packages/engine/data/gtow");

describe("相手のレンジ(特訓)", () => {
  it("手順から割り出した席が、データの手番の席とすべて一致する", () => {
    const bad: string[] = [];
    for (const pa of Object.keys(data.nodes))
      for (const s of actorsOf(pa)) {
        const n = data.nodes[s.before];
        if (n && TRAINER_POSITIONS[s.seat] !== n.actor) bad.push(pa);
      }
    expect(bad).toEqual([]);
  });
  it("すべての場面で自分の表が作れ、相手の表は自分以外・割合は0〜1", () => {
    let withOpp = 0;
    const bad: string[] = [];
    for (const pa of Object.keys(data.nodes)) {
      const mine = trainerOwnRange(data, pa, 20)!;
      const opp = trainerOpponentRanges(data, pa, 20);
      if (opp.length) withOpp++;
      for (const o of opp) {
        const over = o.cells.some((c) => c.reduce((a, s) => a + s.w, 0) > 1.01);
        if (o.pos === mine.pos || o.cells.length !== 169 || over) bad.push(`${pa}/${o.pos}`);
      }
    }
    expect(bad).toEqual([]);
    expect(withOpp / Object.keys(data.nodes).length).toBeGreaterThan(0.95);
  });
  it("オープンの場面は、BB の対応が先頭", () => {
    const o = trainerOpponentRanges(data, "F-F-F-F", 20, "R2");
    expect(o[0]!.pos).toBe("BB");
    // データの無いサイズ(オールイン)を選んでも、相手の表は必ず出る
    expect(trainerOpponentRanges(data, "F-F", 20, "RAI")[0]!.pos).toBe("BB");
    expect(o.map((x) => x.pos)).toEqual(["BB", "SB", "BTN"]);
  });
  it("レイズに直面した場面は、レイズした人が実際に選んだ手だけ", () => {
    const o = trainerOpponentRanges(data, "F-F-F-F-R2-F-F", 20)[0]!;
    expect(o.pos).toBe("CO");
    expect(o.cells[HAND_NAMES.indexOf("72o")]).toEqual([]);
    const co = data.nodes["F-F-F-F"]!.a.find((x) => x.c === "R2")!;
    const h = HAND_NAMES.indexOf("KQs");
    expect(o.cells[h]![0]?.w ?? 0).toBeCloseTo(co.s[h]!, 5);
  });
});

describe("相手のレンジ(棋譜解析・レッスンの場面)", () => {
  it("すべてのスタック・すべての場面に、中身のある相手の表がある", () => {
    for (const stack of readdirSync(GTOW))
      for (const f of readdirSync(join(GTOW, stack))) {
        const scene = f.replace(".json", "");
        const found = opponentScenes(scene).flatMap((o) => {
          const s = (SCENE_STACK_FALLBACK[Number(stack)] ?? [Number(stack)]).find((x) => existsSync(join(GTOW, String(x), `${o.scene}.json`)));
          return s ? [sceneRange(o.scene, JSON.parse(readFileSync(join(GTOW, String(s), `${o.scene}.json`), "utf8")).hands, o)] : [];
        });
        expect(found.length, `${stack}/${scene}`).toBeGreaterThan(0);
        expect(found[0]!.cells.some((c) => c.length > 0), `${stack}/${scene}`).toBe(true);
      }
  });
});

describe("相手の場面の選び方(GEO)", () => {
  const order = ["UTG", "HJ", "CO", "BTN", "SB", "BB"];
  const f = (position: string) => ({ position, bucket: "fold" });
  const pre = [f("UTG"), f("HJ"), { position: "CO", bucket: "raise2-5" }, f("BTN"), f("SB"), { position: "BB", bucket: "call" }];
  it("今の街の相手のベットを優先し、無ければ前の街へ戻る", () => {
    expect(geoOpponentSpot("BB", [{ street: "preflop", line: pre.slice(0, 5) }], order, "raise2-5")).toEqual({
      street: "preflop", line: pre.slice(0, 2), pos: "CO", take: "raise2-5",
    });
    const flop = [{ position: "BB", bucket: "checkOrCall" }, { position: "CO", bucket: "bet20-40" }];
    expect(geoOpponentSpot("BB", [{ street: "preflop", line: pre }, { street: "flop", line: flop }], order, "x")).toMatchObject({ street: "flop", pos: "CO", take: "bet20-40" });
    expect(geoOpponentSpot("BB", [{ street: "preflop", line: pre }, { street: "flop", line: [] }], order, "x")).toMatchObject({ street: "preflop", pos: "CO" });
  });
  it("誰も参加していなければ、オープンへの BB の対応", () => {
    expect(geoOpponentSpot("CO", [{ street: "preflop", line: pre.slice(0, 2) }], order, "raise2-5")).toEqual({
      street: "preflop", line: [...pre.slice(0, 2), { position: "CO", bucket: "raise2-5" }, f("BTN"), f("SB")], pos: "BB",
    });
  });
});
