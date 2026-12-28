import { normalizeCallLikeAggression } from "@meta-geo/engine/src/review/normalizeActions.js";
import { actionLabel, positionLabelsOf } from "@/lib/actionNotation";
import type { ReviewedDecision, TournamentReviewHand } from "@/lib/reviewApi";
import { factsForDecision, type KnowledgeContext } from "@/lib/reviewKnowledge";
import { selectReviewNote } from "@/lib/reviewNote";
import { toKansai } from "@/lib/kansai";

/**
 * 棋譜解析の「報告する」で送る中身(オーナー指示 2026-12-27)。
 * 指摘された手だけでなく、そのハンドのプリフロップから終わりまでの全部の手と、画面に出していた台詞・詳しい解説・
 * GTO の頻度をそのまま入れる。判定の元の値(raw)も付け、同じ判定を手元で作り直せるようにする。
 * 相手の名前と ID は入れない(席の名前で足りる)。
 */
export const REPORT_PARTS = [
  { key: "line", label: "セリフ" },
  { key: "badge", label: "バッジ" },
  { key: "detail", label: "詳しい解説" },
  { key: "range", label: "レンジ・数字" },
  { key: "other", label: "その他" },
] as const;
export type ReportPart = (typeof REPORT_PARTS)[number]["key"];

export interface ReportMove {
  seq: number;
  street: string;
  /** 例: `CO bet 33%` */
  notation: string;
  hero: boolean;
  speaker?: string;
  badge?: string | null;
  line?: string;
  detail?: { title?: string; points?: { label: string; text: string }[]; body?: string };
  gto?: { bucket: string; frequency: number; evBb: number }[] | null;
  /** 判定の元の値(レンジの表だけは大きいので外す)。 */
  raw?: unknown;
}

export interface ReviewReport {
  tournamentId: string;
  handId: string;
  handNumber: number;
  /** 指摘された手(ハンドの始まりの画面なら null)と、どこがおかしいか。 */
  target: { seq: number | null; parts: ReportPart[] };
  blinds: { sb: number; bb: number; ante: number };
  board: string[];
  seats: { pos: string; hero: boolean; stack: number; cards: string[] }[];
  moves: ReportMove[];
}

const FORCED = new Set(["postAnte", "postBlind"]);

export function buildReviewReport({
  tournamentId,
  hand,
  heroUserId,
  context,
  target,
}: {
  tournamentId: string;
  hand: TournamentReviewHand;
  heroUserId: string;
  /** 自分の手の解説に使っている文脈(画面と同じもの)。 */
  context: KnowledgeContext;
  target: ReviewReport["target"];
}): ReviewReport {
  const t = hand.timeline;
  const pos = positionLabelsOf(t.actions, t.buttonFixedPos);
  const heroSeat = t.seats.find((s) => s.userId === heroUserId)?.seatIndex ?? null;
  const own = new Map(hand.decisions.map((d) => [d.sequenceNumber, d]));
  const opp = new Map((hand.opponentDecisions ?? []).map((d) => [d.sequenceNumber, d]));
  const moves = normalizeCallLikeAggression(t.actions)
    .filter((a) => !FORCED.has(a.kind))
    .map((a): ReportMove => {
      const hero = a.seatIndex === heroSeat;
      const d = hero ? own.get(a.sequenceNumber) : opp.get(a.sequenceNumber);
      const notation = actionLabel(t.actions, a.sequenceNumber, { buttonFixedPos: t.buttonFixedPos, bigBlind: t.levelBigBlind });
      const base = { seq: a.sequenceNumber, street: a.street, notation, hero };
      if (!d) return base;
      const ctx = hero ? context : { ...context, heroHoleCards: t.seats.find((s) => s.seatIndex === a.seatIndex)?.holeCards ?? [] };
      return { ...base, ...commentOf(d, ctx, notation, hero) };
    });
  return {
    tournamentId,
    handId: hand.handId,
    handNumber: hand.handNumber,
    target,
    blinds: { sb: t.levelSmallBlind, bb: t.levelBigBlind, ante: t.levelAnte },
    board: t.board,
    seats: t.seats.map((s) => ({ pos: pos.get(s.seatIndex) ?? `席${s.seatIndex}`, hero: s.seatIndex === heroSeat, stack: s.startingStack, cards: s.holeCards })),
    moves,
  };
}

/** 画面の吹き出し・「詳しく見る」と同じ文章(相手の手は関西弁)。 */
function commentOf(d: ReviewedDecision, context: KnowledgeContext, notation: string, hero: boolean): Partial<ReportMove> {
  const { line, note } = selectReviewNote(d, { context, facts: factsForDecision(d.street, context), notation });
  const say = hero ? (s: string) => s : toKansai;
  const { geo, squeezeRange, nashRange, ...raw } = d;
  return {
    speaker: hero ? "バリィ" : "ラフくん",
    badge: d.classification,
    line: say(line),
    ...(note
      ? {
          detail: {
            ...(note.title ? { title: note.title } : {}),
            ...(note.points ? { points: note.points.map((p) => ({ label: p.label, text: say(p.text) })) } : {}),
            ...(note.body ? { body: say(note.body) } : {}),
          },
        }
      : {}),
    gto: d.gtoActions,
    raw: { ...raw, squeezeRange: squeezeRange ? true : undefined, nashRange: nashRange ? true : undefined, geo: geo ? { sampleSize: geo.sampleSize, options: geo.options } : undefined },
  };
}

/** 管理者画面の「全部コピー」。そのまま貼って直してもらえるように、判定の元の値まで1つの文章にする。 */
export function reviewReportText(r: ReviewReport, body: string): string {
  const parts = REPORT_PARTS.filter((p) => r.target.parts.includes(p.key)).map((p) => p.label);
  const bb = r.blinds.bb || 1;
  const out = [
    "【棋譜解析の報告】",
    body,
    `ハンドID: ${r.handId}`,
    `ブラインド: ${r.blinds.sb}/${r.blinds.bb}(アンティ ${r.blinds.ante})`,
    ...r.seats.map((s) => `${s.pos}${s.hero ? "(本人)" : ""}: ${(s.stack / bb).toFixed(1)}bb ${s.cards.join(" ") || "手札は不明"}`),
    `ボード: ${r.board.join(" ") || "なし"}`,
  ];
  let street = "";
  for (const m of r.moves) {
    if (m.street !== street) out.push("", `■ ${(street = m.street)}`);
    out.push(`${m.seq === r.target.seq ? `>>> 指摘された手(${parts.join("・") || "その他"}) ` : ""}${m.notation}${m.badge ? ` [${m.badge}]` : ""}`);
    if (m.line) out.push(`  ${m.speaker}「${m.line}」`);
    if (m.detail) {
      out.push(`  詳しい解説: ${m.detail.title ?? ""}`, ...(m.detail.points ?? []).map((p) => `    ${p.label}: ${p.text}`));
      if (m.detail.body) out.push(`    ${m.detail.body.replace(/\n+/g, " ")}`);
    }
    if (m.raw) out.push(`  判定の値: ${JSON.stringify(m.raw)}`);
  }
  return out.join("\n");
}
