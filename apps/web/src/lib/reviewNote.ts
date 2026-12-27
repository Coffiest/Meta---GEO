import { REVIEW_KNOWLEDGE } from "@/data/reviewKnowledge";
import { articleRuleById, fillTemplate, isFallbackRule, type TemplateVars } from "@/lib/articleRules";
import { barrelComment } from "@/lib/barrelComment";
import { outOfScopeLabel, type Classification } from "@/lib/classification";
import { coachComment } from "@/lib/coachComment";
import { handCategory, handLabel } from "@/lib/handCategory";
import { preflopComment } from "@/lib/preflopComment";
import type { ReviewedDecision } from "@/lib/reviewApi";
import { EMPTY_FACTS, matchKnowledge, type KnowledgeContext, type KnowledgeFacts } from "@/lib/reviewKnowledge";
import { spotComment } from "@/lib/spotComment";

/**
 * 棋譜解析の1手に出す解説(吹き出しの台詞と「詳しく見る」の中身)を選ぶ。
 *
 * **バッジと台詞を絶対に食い違わせない(オーナー指示)。** バッジの付いた手の吹き出しで話すのは、
 *   1. そのバッジを決めた判定そのものの理由(`reasonNote`)
 *   2. 理由の文章が無ければ、バッジどおりの一言(`GRADE_LINE`)
 * のどちらかだけ。記事や Notion の一般論は、バッジと別の条件で選ばれるので評価のようには話さず、
 * 「詳しく見る」の中に、評価の理由ではないと断って置く。
 */
export interface Note {
  title?: string;
  summary: string;
  body?: string;
  points?: { label: string; text: string }[];
  sourceUrl?: string;
  /** 「詳しく見る」にパワーナンバー表を出すときの、自分の手札の種類。 */
  powerNumberHand?: string;
}

/** バッジどおりの一言。どの手でもコーチの台詞が必ず出るようにする(chess.com の局後検討と同じ)。 */
export const GRADE_LINE: Record<Classification, string> = {
  artistic: "絶妙手！なかなか見つけられない一手だよ。",
  best: "最善の一手だよ。この場面でいちばんいい選択だね。",
  great: "Great！ここはこの一手しかない場面だったよ。",
  excellent: "良い手だね。最善とほとんど変わらないよ。",
  good: "悪くない手だよ。もう少しいい選択肢もあったけどね。",
  book: "定石どおりの手だね。",
  inaccuracy: "ちょっともったいない手かも。もう少しいい選択肢があったよ。",
  mistake: "ここは悪手だね。ほかの選択肢を考えてみよう。",
  blunder: "ここは大きく損をしちゃう手だよ。次は気をつけようね。",
};

export interface SelectedNote {
  /** 吹き出しの台詞。必ず何か入る。 */
  line: string;
  /** 「詳しく見る」の中身。 */
  note: Note | undefined;
}

export function selectReviewNote(
  decision: ReviewedDecision,
  opts: { context?: KnowledgeContext | undefined; facts?: KnowledgeFacts; notation: string }
): SelectedNote {
  const c = decision.classification;
  if (c === null && decision.outOfScopeReason === "solving") {
    return { line: "いまソルバーで解析しているよ。終わったら自動で出てくるからね。", note: undefined };
  }
  const vars = templateVarsOf(decision, opts.context, opts.notation);
  const facts = opts.facts ?? EMPTY_FACTS;
  const general = generalNote(decision, opts.context, facts, vars);

  if (c === null) {
    if (!general) {
      return { line: `この手は解析の対象外だよ。理由: ${outOfScopeLabel(decision.outOfScopeReason, decision.analyzable)}`, note: undefined };
    }
    return { line: withMultiway(decision, general.summary), note: general };
  }

  const reason = reasonNote(decision, c, opts.context, facts, vars);
  if (reason) return { line: withMultiway(decision, reason.summary), note: reason };
  return { line: GRADE_LINE[c], note: general ? asReference(general) : undefined };
}

/** バッジを決めた判定そのものの理由。判定の格付けが実際のバッジと違うものは、上書きされた判定なので使わない。 */
function reasonNote(
  d: ReviewedDecision,
  c: Classification,
  context: KnowledgeContext | undefined,
  facts: KnowledgeFacts,
  vars: TemplateVars
): Note | undefined {
  // 並びは、サーバーが格付けを決める順(`applyNotionGrades`)と同じ。
  if (d.coach?.grade === c) return coachComment(d.coach);
  if (d.powerNumber?.grade === c) return powerNumberComment(d.powerNumber);
  if (d.strategy?.grade === c) {
    if (d.strategy.barrel) return barrelComment(d.strategy.barrel, context?.board);
    if (d.strategy.spot) return spotComment(d.strategy.spot, context?.board);
    const hit = matchKnowledge(d, STRATEGY_KNOWLEDGE, facts)[0];
    if (hit) return hit;
  }
  const article = articleRuleById(d.article?.id);
  if (article && article.grade === c) return articleNoteOf(article, vars);
  const preflop = preflopComment(d, vars);
  if (preflop) return preflop;
  return c === "artistic" ? rareFindNote(d) : undefined;
}

/** 判定の理由(`strategyTag` / `strategyReason`)を条件に持つ知識だけ。 */
const STRATEGY_KNOWLEDGE = REVIEW_KNOWLEDGE.filter((k) => k.when.strategyTag || k.when.strategyReason);

/** 一般論: 記事のルール → プリフロップの GTO → Notion の知識 → 局面の既定の解説(spots.md)。 */
function generalNote(
  d: ReviewedDecision,
  context: KnowledgeContext | undefined,
  facts: KnowledgeFacts,
  vars: TemplateVars
): Note | undefined {
  if (d.coach) return coachComment(d.coach);
  const article = articleRuleById(d.article?.id);
  const note = article ? articleNoteOf(article, vars) : undefined;
  if (note && !isFallbackRule(article)) return note;
  return preflopComment(d, vars) ?? (context ? matchKnowledge(d, REVIEW_KNOWLEDGE, facts)[0] : undefined) ?? note;
}

function articleNoteOf(a: NonNullable<ReturnType<typeof articleRuleById>>, vars: TemplateVars): Note {
  return {
    title: fillTemplate(a.title, vars),
    summary: fillTemplate(a.summary, vars),
    body: fillTemplate(a.body, vars),
    ...(a.sourceUrl ? { sourceUrl: a.sourceUrl } : {}),
  };
}

/** 一般論を「詳しく見る」に置く形にする。この手の評価の理由ではないことを先に断る。 */
function asReference(n: Note): Note {
  const head = "似た場面の一般的な考え方だよ(この手の評価の理由ではないよ)。";
  return {
    title: "この場面の考え方",
    summary: n.summary,
    body: [head, n.title ? `【${n.title}】` : "", n.summary, n.body ?? ""].filter(Boolean).join("\n\n"),
    ...(n.points ? { points: n.points } : {}),
    ...(n.sourceUrl ? { sourceUrl: n.sourceUrl } : {}),
  };
}

/** GTO の頻度で付いた絶妙手(GTO もあまり選ばないが、損の無い手)の理由。 */
function rareFindNote(d: ReviewedDecision): Note | undefined {
  const f = d.gtoActions?.find((a) => a.bucket === d.actionTaken.bucket)?.frequency ?? 0;
  if (f <= 0) return undefined;
  const p = Math.max(1, Math.round(f * 100));
  return {
    title: "見つけにくい正解",
    summary: `GTO でも ${p}% しか選ばない、見つけにくい正解だよ。絶妙手！`,
    body: `GTO はこの場面で、この手を ${p}% の頻度で選ぶ。頻度は低いけど、いちばん多い手と比べて損の無い選択なんだ。`,
  };
}

/** マルチウェイ(3人以上)のポストフロップは、ヘッズアップの解説に「1段階下がる」を添える(オーナー指示。判定は変えない)。 */
function withMultiway(d: ReviewedDecision, summary: string): string {
  if (d.street === "preflop" || d.analyzable || summary.includes("マルチウェイ")) return summary;
  return `ヘッズアップなら、${summary}ただしマルチウェイではベットサイズと頻度が1段階下がるよ！`;
}

const PN_SOURCE = "https://poker-nyuumon.com/power-number/";

/** 15bb 以下のオープンの判定(パワーナンバー)。格付けもこれで決まる。 */
function powerNumberComment(p: NonNullable<ReviewedDecision["powerNumber"]>): Note {
  const pnText = p.pn === "inf" ? "∞" : p.pn === "-" ? "–(空欄)" : String(p.pn);
  const effM = p.effectiveM.toFixed(1);
  const verdict = p.correct === "push" ? "オールイン" : "フォールド";
  const compare =
    p.pn === "inf"
      ? "∞ だから、どんな有効M でもオールイン"
      : p.pn === "-"
        ? `空欄のマスは有効M が 3 未満のときだけオールイン。有効M は ${effM} だから${verdict}`
        : `有効M ${effM} ${p.correct === "push" ? "<" : "≧"} ${pnText} だから${verdict}`;
  const summary = p.followed
    ? `${p.handClass} のパワーナンバーは ${pnText}。${compare}。表どおりの正解だよ!`
    : `${p.handClass} のパワーナンバーは ${pnText}。${compare}が正解だったよ。`;
  return {
    title: "パワーナンバーで判定(15bb 以下)",
    summary,
    points: [
      { label: "手札", text: `${p.handClass}(パワーナンバー ${pnText})` },
      { label: "M", text: `${p.m.toFixed(1)}(スタック ÷ ブラインドとアンティの合計)` },
      { label: "有効M", text: `${effM}(M × 後ろの ${p.playersBehind} 人)` },
      { label: "正解", text: verdict },
    ],
    body:
      "15bb 以下で、自分より前に誰も参加していない(全員フォールドで回ってきた)ときは、パワーナンバーでオールインかフォールドかを決める。\n" +
      "M = 持ちスタック ÷(SB + BB + アンティ)、有効M = M × 後ろに控えている人数。有効M が表の数字より小さければオールイン、そうでなければフォールド。\n" +
      "表の右上はスーテッド、対角はペア、左下はオフスート。∞ はいつでもオールイン、空欄は有効M が 3 未満のときだけオールイン。後ろの人数が少ないほど(BTN・SB ほど)広くオールインできるよ。",
    sourceUrl: PN_SOURCE,
    powerNumberHand: p.handClass,
  };
}

/** 解説の置き換え語(`{hand}` など)の、この決定での値。 */
function templateVarsOf(d: ReviewedDecision, context: KnowledgeContext | undefined, notation: string): TemplateVars {
  const v: TemplateVars = {};
  const hole = context?.heroHoleCards ?? [];
  const hand = handLabel(hole);
  const cat = handCategory(hole);
  if (hand) v.hand = hand;
  if (cat) v.handCategory = cat;
  const pos = notation.split(" ")[0];
  if (pos) v.pos = pos;
  v.effBb = d.effStackBb.toFixed(0);
  const facing = d.callOnly?.callBb ?? d.facingSizeBb ?? 0;
  if (facing > 0) {
    v.facingBb = facing.toFixed(1);
    // potBb は相手のベット込みのポット。コール後のポット = potBb + コール額。
    v.potOdds = String(Math.round((facing / ((d.callOnly?.potBb ?? d.potBb) + facing)) * 100));
  }
  if (d.potBb > 0) v.spr = (d.effStackBb / d.potBb).toFixed(1);
  return v;
}
