import type { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { prisma } from "./client.js";
import { PRIVATE_GAME_TYPE } from "./rankedGame.js";
import { handClassLabel } from "./preflopBaseline.js";
import { isMistake } from "./reviewClassify.js";
import { analyzeExtractedHand, extractHandOf, REVIEW_HAND_SELECT, type ReviewedDecision } from "./review.js";
import type { ExtractHand } from "./reviewExtract.js";
import { isWrongToBet, LEAK_VERSION, type LeakCounts, type LeakKey } from "./leaks.js";

/** 均衡からのズレを数える側(`leaks.ts` の材料を作る)。 */

const MAX_EXAMPLES = 2;
const RAISES = new Set(["bet", "raise", "allIn"]);

/** コールかフォールドを間違えたか(レイズすべきだった、という間違いは含めない)。 */
const isWrongCall = (d: ReviewedDecision) =>
  isMistake(d.classification!) && ((d.coach?.id === "oddsCall" && !d.coach.raiseOption) || d.coach?.id === "riverCallNoBlock" || d.coach?.id === "riverMdf");

function preflopEvents(hand: ExtractHand, d: ReviewedDecision): [LeakKey, boolean, number][] {
  const before = hand.actions.filter((a) => a.street === "preflop" && a.sequenceNumber < d.sequenceNumber && !a.kind.startsWith("post"));
  if (before.some((a) => a.kind === "call")) return [];
  const raises = before.filter((a) => RAISES.has(a.kind));
  const raised = RAISES.has(d.actionTaken.kind);
  const pn = d.powerNumber;
  if (raises.length === 0 && pn) return [["open", raised, pn.correct === "push" ? 1 : 0]];
  const total = d.gtoActions?.reduce((s, a) => s + a.frequency, 0) ?? 0;
  if (!d.gtoActions || total <= 0) return [];
  const fold = (d.gtoActions.find((a) => a.bucket === "fold")?.frequency ?? 0) / total;
  const raise = d.gtoActions.filter((a) => a.bucket.startsWith("raise") || a.bucket === "allIn").reduce((s, a) => s + a.frequency, 0) / total;
  const folded = d.actionTaken.kind === "fold";
  if (raises.length === 0) return [["open", raised, raise]];
  if (raises.length === 1 && raises[0]!.kind !== "allIn" && raises[0]!.seatIndex !== d.seatIndex) {
    return [["vsOpen", !folded, 1 - fold], ["threeBet", raised, raise]];
  }
  if (raises.length === 2 && raises[0]!.seatIndex === d.seatIndex) return [["foldTo3bet", folded, fold]];
  return [];
}

/** 1つの決定が、どの場面の・したか・正しくはしたか(0〜1)。評価の付かない決定は数えない。 */
function eventsOf(hand: ExtractHand, d: ReviewedDecision): [LeakKey, boolean, number][] {
  if (d.street === "preflop") return preflopEvents(hand, d);
  if (!d.classification) return [];
  const street = d.street as "flop" | "turn" | "river";
  const wrong = isMistake(d.classification);
  const kind = d.actionTaken.kind;
  if ((d.facingSizeBb ?? 0) > 0) {
    const folded = kind === "fold";
    return [[`fold:${street}`, folded, folded ? (wrong ? 0 : 1) : isWrongCall(d) ? 1 : 0]];
  }
  const bet = RAISES.has(kind);
  return [[`bet:${street}`, bet, bet ? (isWrongToBet(d) ? 0 : 1) : wrong ? 1 : 0]];
}

/** 手札が全員に見えた席(`server/showdown.ts` の決まりのうち、確実に見えたと言えるものだけ)。 */
function shownSeats(hand: ExtractHand, deltas: ReadonlyMap<number, number>): Set<number> {
  const folded = new Set(hand.actions.filter((a) => a.kind === "fold").map((a) => a.seatIndex));
  const left = hand.seats.filter((s) => !folded.has(s.seatIndex)).map((s) => s.seatIndex);
  if (left.length < 2) return new Set();
  if (hand.actions.some((a) => a.kind === "allIn" && left.includes(a.seatIndex))) return new Set(left);
  return new Set(left.filter((s) => (deltas.get(s) ?? 0) > 0));
}

/** 1ハンドの全席を、棋譜解析と同じ判定に通して数える。 */
export function countHand(hand: ExtractHand, deltas: ReadonlyMap<number, number>, into: Map<string, { hands: number; counts: LeakCounts }>): void {
  const keyed: ExtractHand = { ...hand, seats: hand.seats.map((s) => ({ ...s, userId: `seat:${s.seatIndex}` })) };
  const shown = shownSeats(hand, deltas);
  for (const seat of hand.seats) {
    if (seat.holeCards.length < 2) continue;
    const row = into.get(seat.userId) ?? { hands: 0, counts: {} };
    into.set(seat.userId, row);
    row.hands++;
    for (const d of analyzeExtractedHand(keyed, `seat:${seat.seatIndex}`)?.decisions ?? []) {
      for (const [key, did, should] of eventsOf(hand, d)) {
        const c = (row.counts[key] ??= { n: 0, act: 0, exp: 0 });
        c.n++;
        c.act += did ? 1 : 0;
        c.exp += should;
        const label = handClassLabel(seat.holeCards);
        if (did && should < 0.05 && label) {
          const ex = { hand: label, pos: d.heroPos, shown: shown.has(seat.seatIndex) };
          const list = (c.ex ??= []);
          if (list.length < MAX_EXAMPLES) list.push(ex);
          else if (ex.shown && list.some((e) => !e.shown)) list[list.findIndex((e) => !e.shown)] = ex;
        }
      }
    }
  }
}

const LEAK_SELECT = {
  buttonFixedPos: true,
  levelBigBlind: true,
  board: true,
  playersRemaining: REVIEW_HAND_SELECT.playersRemaining,
  itmPlaces: REVIEW_HAND_SELECT.itmPlaces,
  tournament: REVIEW_HAND_SELECT.tournament,
  seats: { orderBy: { seatIndex: "asc" as const }, select: { seatIndex: true, userId: true, startingStack: true, holeCards: true, resultStackDelta: true } },
  actions: REVIEW_HAND_SELECT.actions,
} satisfies Prisma.HandSelect;

/** 1ハンド数えるたびに呼ぶ休み。`spentMs` は、いまのハンドにかかった時間。 */
type Pause = (spentMs: number) => Promise<unknown>;
/**
 * かかった時間の `times` 倍休む。本番のサーバーは共有の CPU で、使い続けると全体(対局・履歴)が遅くなるので、
 * 集計が使うのは数%までに抑える。
 */
const restFor = (times: number): Pause => (spentMs) => new Promise((r) => setTimeout(r, Math.max(20, spentMs * times)).unref());

/** 1つの大会の、全員分のズレを数えて残す。 */
export async function saveTournamentLeaks(tournamentId: string, pause: Pause = restFor(10)): Promise<void> {
  const tournament = await prisma.tournament.findUnique({ where: { id: tournamentId }, select: { gameType: true } });
  if (!tournament || tournament.gameType === PRIVATE_GAME_TYPE) return;
  const ids = await prisma.hand.findMany({ where: { tournamentId }, orderBy: { handNumber: "asc" }, select: { id: true, createdAt: true } });
  const totals = new Map<string, { hands: number; counts: LeakCounts }>();
  // 大きい大会でもメモリを使いすぎないよう、少しずつ読む。1ハンドごとに対局の処理へ順番を譲る。
  for (let i = 0; i < ids.length; i += 50) {
    const hands = await prisma.hand.findMany({
      where: { id: { in: ids.slice(i, i + 50).map((h) => h.id) } },
      select: LEAK_SELECT,
    });
    for (const h of hands) {
      const started = performance.now();
      countHand(extractHandOf(h), new Map(h.seats.map((s) => [s.seatIndex, s.resultStackDelta])), totals);
      await pause(performance.now() - started);
    }
  }
  const playedAt = ids.at(-1)?.createdAt ?? new Date();
  const round = (v: number) => Math.round(v * 100) / 100;
  for (const { counts } of totals.values()) for (const c of Object.values(counts)) c.exp = round(c.exp);
  // ハンドが無い大会も「数え終わった」印として1行残す(起動のたびに調べ直さない)。
  if (totals.size === 0) totals.set("", { hands: 0, counts: {} });
  await prisma.$transaction([
    prisma.leakStat.deleteMany({ where: { tournamentId } }),
    prisma.leakStat.createMany({
      data: [...totals].map(([userId, { hands, counts }]) => ({
        id: randomUUID(),
        tournamentId,
        userId,
        playedAt,
        hands,
        version: LEAK_VERSION,
        data: counts as unknown as Prisma.InputJsonValue,
      })),
    }),
  ]);
}

/**
 * まだ数えていない大会(終わったものと、1日以上たって中断したもの)を、新しい順に1つずつ数える。サーバーの起動後に裏で動かす。
 * 全部終わったら、数えた大会より後の、履歴のバッジの作り置きを古い扱いにする(次に見たときに裏で作り直す)。数えた大会の数を返す。
 */
export async function backfillLeaks(pause: Pause = restFor(30)): Promise<number> {
  const todo = await prisma.$queryRaw<{ id: string; createdAt: Date }[]>`
    SELECT t."id", t."createdAt" FROM "Tournament" t
    WHERE (t."status" = 'finished' OR t."createdAt" < now() - interval '1 day') AND t."gameType" <> ${PRIVATE_GAME_TYPE}
      AND NOT EXISTS (SELECT 1 FROM "LeakStat" l WHERE l."tournamentId" = t."id" AND l."version" = ${LEAK_VERSION})
    ORDER BY t."createdAt" DESC`;
  let made = 0;
  let oldest: Date | null = null;
  for (const { id, createdAt } of todo) {
    await saveTournamentLeaks(id, pause).then(
      () => {
        made++;
        oldest = createdAt;
      },
      (err) => console.error("[leaks] backfill failed:", err),
    );
  }
  if (oldest) {
    await prisma.$executeRaw`
      UPDATE "ReviewBadge" b SET "version" = 0 FROM "Tournament" t WHERE t."id" = b."tournamentId" AND t."createdAt" >= ${oldest}`;
  }
  return made;
}
