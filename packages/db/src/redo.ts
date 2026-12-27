import { prisma } from "./client.js";
import { classifyDecision, isMistake } from "./reviewClassify.js";
import {
  applySavedSolverResults,
  analyzeExtractedHand,
  extractHandOf,
  getSavedReviewDecisions,
  getTournamentBadges,
  leaksOfSeats,
  REVIEW_HAND_SELECT,
  timelineOf,
  type ReviewedDecision,
  type TournamentReviewHand,
} from "./review.js";
import { hideUnshownExamples } from "./exploit.js";
import { getLeaksBefore, type Leaks } from "./leaks.js";
import type { ExtractHand } from "./reviewExtract.js";
import { applyNotionGrades } from "./reviewStrategy.js";
import { getSubscriptionStatusForUser } from "./subscriptions.js";

/**
 * 実戦の解き直し(オーナー確定 2026-12-26。仕様は docs/drill-spec.md)。
 *  - blunder: 直近100ハンドのうち、大悪手の付いた判断だけ。続けて2回正解した判断は外す。
 *  - favorite: 星を付けたハンドの、評価の付く判断を全部。
 * 答えは、実際の行動をその答えに置き換えて、棋譜解析とまったく同じ判定に通す(別の採点を作らない)。
 */
export type RedoMode = "blunder" | "favorite";
export const REDO_RECENT_HANDS = 100;
const REDO_FAVORITES_MAX = 1000;
const CLEAR_STREAK = 2;

/** 解き直せるトーナメント。null = 全部(加入中)。無料の人は、棋譜解析を開いたトーナメントだけ。 */
async function openTournaments(userId: string): Promise<Set<string> | null> {
  if ((await getSubscriptionStatusForUser(userId)).active) return null;
  const used = await prisma.reviewUsage.findMany({ where: { userId }, select: { tournamentId: true } });
  return new Set(used.map((u) => u.tournamentId));
}

type HandRow = Awaited<ReturnType<typeof loadHands>>[number];
const loadHands = (ids: string[]) => prisma.hand.findMany({ where: { id: { in: ids } }, select: REVIEW_HAND_SELECT });

/** 相手の癖(棋譜解析と同じもの)。同じ大会のハンドを続けて見るので、呼び出しの間だけ覚えておく。 */
function leakReader() {
  const books = new Map<string, ReturnType<typeof getLeaksBefore>>();
  return async (hand: HandRow) => {
    const extract = extractHandOf(hand);
    const users = hand.seats.map((s) => s.userId);
    const key = `${hand.tournamentId}|${users.join(",")}`;
    if (!books.has(key)) books.set(key, getLeaksBefore(hand.tournamentId, users));
    return leaksOfSeats(await books.get(key)!, extract);
  };
}

async function decisionsOf(hand: HandRow, userId: string, leaks: Map<number, Leaks>): Promise<ReviewedDecision[]> {
  const analyzed = analyzeExtractedHand(extractHandOf(hand), userId, leaks);
  if (!analyzed) return [];
  hideUnshownExamples(analyzed.decisions);
  await applySavedSolverResults(hand.id, userId, analyzed.decisions);
  return analyzed.decisions;
}

async function clearedOf(userId: string, handIds: string[]): Promise<Set<string>> {
  const rows = await prisma.handRedo.findMany({
    where: { userId, handId: { in: handIds }, streak: { gte: CLEAR_STREAK } },
    select: { handId: true, sequenceNumber: true },
  });
  return new Set(rows.map((r) => `${r.handId}:${r.sequenceNumber}`));
}

const targetsOf = (mode: RedoMode, handId: string, decisions: ReviewedDecision[], cleared: Set<string>) =>
  decisions
    .filter((d) => (mode === "blunder" ? d.classification === "blunder" && !cleared.has(`${handId}:${d.sequenceNumber}`) : d.classification !== null))
    .map((d) => d.sequenceNumber);

/** 解き直すハンドの一覧(新しい順)。limited = 無料なので、解析を開いたトーナメントの分だけ。 */
export async function getRedoList(userId: string, mode: RedoMode): Promise<{ handIds: string[]; limited: boolean }> {
  const open = await openTournaments(userId);
  const seats = await prisma.handSeat.findMany({
    where: { userId, ...(mode === "favorite" ? { isFavorite: true } : {}) },
    orderBy: { hand: { createdAt: "desc" } },
    take: mode === "favorite" ? REDO_FAVORITES_MAX : REDO_RECENT_HANDS,
    select: { handId: true, hand: { select: { tournamentId: true } } },
  });
  const usable = seats.filter((s) => !open || open.has(s.hand.tournamentId));
  const limited = open !== null;
  if (mode === "favorite") return { handIds: usable.map((s) => s.handId), limited };

  // 作り置きのバッジで候補を絞ってから解析する(「!!」があるハンドは、大悪手が隠れていることがある)。
  const badges = await getTournamentBadges(userId, [...new Set(usable.map((s) => s.hand.tournamentId))]);
  const candidates = usable
    .filter((s) => ["blunder", "artistic"].includes(badges[s.hand.tournamentId]?.hands[s.handId] ?? ""))
    .map((s) => s.handId);
  const byId = new Map((await loadHands(candidates)).map((h) => [h.id, h]));
  const cleared = await clearedOf(userId, candidates);
  const leaksOf = leakReader();
  const handIds: string[] = [];
  for (const id of candidates) {
    await new Promise((r) => setImmediate(r)); // 同じサーバーで動いている卓に順番を譲る
    const hand = byId.get(id);
    if (hand && targetsOf(mode, id, await decisionsOf(hand, userId, await leaksOf(hand)), cleared).length > 0) handIds.push(id);
  }
  return { handIds, limited };
}

async function openHand(userId: string, handId: string): Promise<HandRow | null> {
  const hand = (await loadHands([handId]))[0];
  if (!hand || !hand.seats.some((s) => s.userId === userId)) return null;
  const open = await openTournaments(userId);
  return open && !open.has(hand.tournamentId) ? null : hand;
}

/** 1ハンドの中身と、止まって出題する判断。 */
export async function getRedoHand(userId: string, handId: string, mode: RedoMode): Promise<{ hand: TournamentReviewHand; targets: number[] } | null> {
  const row = await openHand(userId, handId);
  if (!row) return null;
  const decisions = await decisionsOf(row, userId, await leakReader()(row));
  return {
    hand: {
      handId,
      heroUserId: userId,
      handNumber: row.handNumber,
      isFavorite: row.seats.some((s) => s.userId === userId && s.isFavorite),
      gtoAccuracy: null,
      totalEvLossBb: null,
      mistakeCount: 0,
      artisticCount: 0,
      decisions,
      timeline: timelineOf(row, userId),
    },
    targets: targetsOf(mode, handId, decisions, await clearedOf(userId, [handId])),
  };
}

export interface RedoAnswer {
  kind: "fold" | "check" | "call" | "bet" | "raise";
  toAmount?: number | undefined;
}

const STREET_CARDS: Record<string, number> = { preflop: 0, flop: 3, turn: 4, river: 5 };

/** 実際の行動を答えに置き換えたハンド。その先の行動とボードは捨てる(答えの良し悪しに、後の出来事を混ぜない)。 */
export function handWithAnswer(hand: ExtractHand, sequenceNumber: number, answer: RedoAnswer): ExtractHand | null {
  const at = hand.actions.findIndex((a) => a.sequenceNumber === sequenceNumber);
  const actual = hand.actions[at];
  if (!actual || actual.kind === "postBlind" || actual.kind === "postAnte") return null;

  // 席ごとの、このストリートに出した額と、それより前に出した額。
  const street = new Map<number, number>();
  const before = new Map<number, number>();
  let current = "preflop";
  const add = (m: Map<number, number>, seat: number, v: number) => m.set(seat, (m.get(seat) ?? 0) + v);
  for (const a of [...hand.actions.slice(0, at), actual]) {
    if (a.street !== current) {
      for (const [seat, v] of street) add(before, seat, v);
      street.clear();
      current = a.street;
    }
    if (a === actual) break;
    if (a.kind === "postAnte") add(before, a.seatIndex, a.toAmount ?? 0);
    else if (a.kind === "postBlind") add(street, a.seatIndex, a.toAmount ?? 0);
    else if (a.toAmount !== null) street.set(a.seatIndex, a.toAmount);
  }
  const seat = hand.seats.find((s) => s.seatIndex === actual.seatIndex)!;
  const mine = street.get(seat.seatIndex) ?? 0;
  const max = seat.startingStack - (before.get(seat.seatIndex) ?? 0);
  const toMatch = Math.max(0, ...street.values());

  let kind: string = answer.kind;
  let toAmount: number | null = null;
  if (kind === "check" || kind === "call") {
    kind = toMatch > mine ? "call" : "check";
    if (kind === "call") toAmount = Math.min(max, toMatch);
  } else if (kind !== "fold") {
    if (!Number.isFinite(answer.toAmount) || max <= toMatch) return null;
    toAmount = Math.min(max, Math.round(answer.toAmount!));
    if (toAmount <= toMatch) return null;
    kind = toAmount >= max ? "allIn" : toMatch > 0 ? "raise" : "bet";
  }
  return {
    ...hand,
    board: hand.board.slice(0, STREET_CARDS[actual.street] ?? 0),
    actions: [...hand.actions.slice(0, at), { ...actual, kind, toAmount }],
  };
}

/** 保存済みのソルバーの解(実際の行動を採点したもの)で、別の答えを採点する。 */
function gradeBySolver(d: ReviewedDecision, gtoActions: NonNullable<ReviewedDecision["gtoActions"]>): void {
  let bucket = d.actionTaken.bucket;
  if (bucket.startsWith("bet") && !gtoActions.some((a) => a.bucket === bucket && a.frequency > 0)) {
    const bets = gtoActions.filter((a) => a.bucket.startsWith("bet") && a.frequency > 0);
    if (bets.length === 1) bucket = bets[0]!.bucket;
  }
  const result = classifyDecision({ gtoActions, chosenBucket: bucket, isPreflop: false });
  if (!result) return;
  d.gtoActions = gtoActions;
  d.classification = result.classification;
  d.evLossBb = result.evLossBb;
  d.outOfScopeReason = null;
}

export interface RedoResult {
  decision: ReviewedDecision;
  /** 正解か。null = 評価の付かない答え。大悪手だった所で評価の付かない別の手を選んだら、避けられたので正解にする。 */
  correct: boolean | null;
  /** 続けて2回正解したので、「大悪手のみを解き直す」から外れた。 */
  cleared: boolean;
}

/** 答えを採点して記録する。count=false(「もう一度」での即正解)の正解は数えない。 */
export async function answerRedo(userId: string, handId: string, sequenceNumber: number, answer: RedoAnswer, count: boolean): Promise<RedoResult | null> {
  const row = await openHand(userId, handId);
  if (!row) return null;
  const leaks = await leakReader()(row);
  const original = (await decisionsOf(row, userId, leaks)).find((d) => d.sequenceNumber === sequenceNumber);
  const altered = original && handWithAnswer(extractHandOf(row), sequenceNumber, answer);
  const decision = altered && analyzeExtractedHand(altered, userId, leaks)?.decisions.find((d) => d.sequenceNumber === sequenceNumber);
  if (!original || !decision) return null;
  hideUnshownExamples([decision]);
  if (decision.outOfScopeReason === "solving") {
    const saved = (await getSavedReviewDecisions(handId, userId))?.get(sequenceNumber)?.gtoActions;
    decision.outOfScopeReason = "out-of-range"; // 解が無ければ待たせない(「解析中」のまま残さない)
    if (saved?.length) {
      gradeBySolver(decision, saved);
      applyNotionGrades([decision]);
    }
  }
  const wasMistake = original.classification !== null && isMistake(original.classification);
  const correct = decision.classification ? !isMistake(decision.classification) : wasMistake ? true : null;

  const key = { userId, handId, sequenceNumber };
  let cleared = false;
  if (correct === false) await prisma.handRedo.deleteMany({ where: key });
  else if (correct && count && original.classification === "blunder") {
    const now = await prisma.handRedo.upsert({
      where: { userId_handId_sequenceNumber: key },
      create: { ...key, streak: 1 },
      update: { streak: { increment: 1 } },
      select: { streak: true },
    });
    cleared = now.streak === CLEAR_STREAK;
  }
  return { decision, correct, cleared };
}
