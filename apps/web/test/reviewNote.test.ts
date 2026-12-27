import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ARTICLE_RULES } from "@meta-geo/engine/src/review/articleRules.generated.js";
import { isNegativeGrade, type Classification } from "../src/lib/classification";
import { preflopComment } from "../src/lib/preflopComment";
import type { ReviewedDecision } from "../src/lib/reviewApi";
import { GRADE_LINE, selectReviewNote } from "../src/lib/reviewNote";

/** バッジと台詞を絶対に食い違わせない(オーナー指示)。 */
const GRADES = Object.keys(GRADE_LINE) as Classification[];
const PRAISE = /定石どおり|どちらもあり/;
const CRITICISM = /ではなく|しようね|しよう。|しないよ/;

const decision = (over: Partial<ReviewedDecision>): ReviewedDecision =>
  ({
    sequenceNumber: 1,
    street: "preflop",
    analyzable: true,
    outOfScopeReason: null,
    heroPos: "UTG",
    seatIndex: 3,
    effStackBb: 19,
    potBb: 0.8,
    facingSizeBb: 0.5,
    actionTaken: { kind: "call", bucket: "call", toAmount: 500 },
    gtoActions: null,
    evLossBb: null,
    classification: null,
    strategy: null,
    article: null,
    coach: null,
    powerNumber: null,
    ...over,
  }) as ReviewedDecision;

describe("バッジと台詞の一致", () => {
  it("GTO の全レンジ × 全アクション × 良い/悪いバッジで、プリフロップの台詞の向きがバッジと同じ", () => {
    const root = fileURLToPath(new URL("../../../packages/engine/data/gtow/", import.meta.url));
    const wrong: string[] = [];
    let checked = 0;
    for (const stack of readdirSync(root).filter((d) => /^\d+$/.test(d))) {
      for (const file of readdirSync(`${root}${stack}`).filter((f) => f.endsWith(".json"))) {
        const { hands } = JSON.parse(readFileSync(`${root}${stack}/${file}`, "utf8")) as {
          hands: Record<string, { raise: number; call: number; fold: number; allIn: number; weight: number }>;
        };
        const facingSizeBb = file.startsWith("RFI") ? 1 : 2.5;
        for (const [hand, f] of Object.entries(hands)) {
          if (f.weight <= 0) continue;
          const gtoActions = [
            { bucket: "raise2-5", frequency: f.raise, evBb: 0 },
            { bucket: "call", frequency: f.call, evBb: 0 },
            { bucket: "fold", frequency: f.fold, evBb: 0 },
            { bucket: "allIn", frequency: f.allIn, evBb: 0 },
          ];
          for (const a of gtoActions) {
            for (const classification of ["book", "mistake", "blunder"] as const) {
              const d = decision({
                facingSizeBb,
                gtoActions,
                classification,
                actionTaken: { kind: "call", bucket: a.bucket, toAmount: null } as ReviewedDecision["actionTaken"],
              });
              const text = preflopComment(d, { pos: "UTG", hand })?.summary;
              if (!text) continue;
              checked++;
              if ((isNegativeGrade(classification) ? PRAISE : CRITICISM).test(text)) wrong.push(`${stack}/${file} ${hand} ${a.bucket} ${classification}: ${text}`);
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(100_000);
    expect(wrong.slice(0, 5)).toEqual([]);
  });

  it("バッジの理由ではない記事は、どのバッジでも吹き出しで話さない(「詳しく見る」に断り書きつきで置く)", () => {
    for (const rule of ARTICLE_RULES) {
      for (const c of GRADES) {
        if (rule.grade === c) continue;
        const { line, note } = selectReviewNote(
          decision({ street: "flop", classification: c, article: { id: rule.id, grade: rule.grade ?? null, keepGto: false } as ReviewedDecision["article"] }),
          { notation: "BB call" }
        );
        expect(line).toBe(GRADE_LINE[c]);
        expect(note?.body).toContain("この手の評価の理由ではない");
      }
    }
  });

  it("GTO が 100% 降りる T6s のリンプ(大悪手)は「フォールドしよう」と言う", () => {
    const gtoActions = [
      { bucket: "raise2-5", frequency: 0, evBb: 0 },
      { bucket: "call", frequency: 0, evBb: 0 },
      { bucket: "fold", frequency: 1, evBb: 0 },
    ];
    const { line } = selectReviewNote(decision({ gtoActions, classification: "blunder" }), { notation: "UTG call" });
    expect(line).toContain("フォールドしよう");
  });

  it("GTO が混ぜる手(62% 降りて 38% 開く)を開いて定石手なら、間違いのようには言わない", () => {
    const gtoActions = [
      { bucket: "raise2-5", frequency: 0.38, evBb: 0 },
      { bucket: "fold", frequency: 0.62, evBb: 0 },
    ];
    const d = decision({ gtoActions, classification: "book", facingSizeBb: 1, actionTaken: { kind: "raise", bucket: "raise2-5", toAmount: 2300 } });
    expect(selectReviewNote(d, { notation: "BTN raise" }).line).toBe(
      "BTNは、GTOではフォールド62%・オープン38%で混ぜるハンドだよ。オープンを選んだのも定石どおりだね。"
    );
  });

  it("「!!」の台詞は、相手の癖を数字で言い、普段の判定(悪手)の台詞を混ぜない", () => {
    const plays = ["threeBet", "open", "continue", "fold", "bluff", "thinValue", "bluffCatch", "laydown"] as const;
    for (const play of plays) {
      const ratio = play === "fold" || play === "thinValue" || play === "laydown" || play === "open" ? 0.7 : 1.48;
      const key = play === "bluff" || play === "thinValue" ? "fold:river" : play === "bluffCatch" || play === "laydown" ? "bet:river" : play === "open" ? "vsOpen" : "open";
      const d = decision({
        street: key.includes(":") ? "river" : "preflop",
        analyzable: false,
        classification: "artistic",
        actionTaken: { kind: "call", bucket: "call", toAmount: 500 },
        exploit: { play, seatIndex: 5, pos: "CO", base: "blunder", leak: { key, ratio, spots: 40, actual: 30, expected: 20.27, hands: 300, examples: [] } },
      });
      const { line, note } = selectReviewNote(d, { notation: "BB call" });
      expect(line).toMatch(ratio > 1 ? /普段より 48% (広い|多い)/ : /普段より 30% (狭い|少ない)/);
      expect(line).toContain("CO");
      expect(line).toContain("絶妙手！");
      expect(line).not.toMatch(/悪手だ|損をし|マルチウェイ|undefined/);
      expect(note!.points!.map((p) => p.text).join()).toContain("300 ハンド");
    }
  });
});
