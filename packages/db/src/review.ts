import { applyExploits, hideUnshownExamples, type DecisionExploit } from "./exploit.js";
import { getLeaksBefore, type Leaks } from "./leaks.js";
import { evCostOf, roundBb } from "./evCost.js";
import { averageBadge, readTournamentBadges, saveTournamentBadges, worstBadge, type TournamentBadges } from "./reviewBadges.js";
import type { NashRange, SqueezeRange } from "./reviewGto.js";
import { GTOW_MIN_STACK_BB, gtowSceneOf, judgeGtow, type GtowJudgement } from "./gtowPreflop.js";
import { Prisma } from "@prisma/client";
import { prisma } from "./client.js";
import { icmStageOf, normalizeCallLikeAggression, type IcmStage } from "@meta-geo/engine";
import { SNG_PAYOUTS } from "./bankroll.js";
import { extractHeroDecisions, strategyPositionsOf, type ExtractHand, type HeroDecision } from "./reviewExtract.js";
import { handClassLabel } from "./preflopBaseline.js";
import { openGtoActions, defenseGtoActions, nashRange, vsJamGtoActions, withNashOpen } from "./reviewGto.js";
import {
  prepareGtoPostflopSpot,
  deserializeGtoPostflopSpot,
  gtoPostflopSpotKey,
  type GtoPostflopSpotHandle,
} from "./gtoPostflop.js";
import { readGtoPostflopSnapshot, writeGtoPostflopSnapshot } from "./gtoPostflopStore.js";
import { getVsOpenCallRange } from "./preflopVsOpenBaseline.js";
import { bandOfStack } from "./preflopEvModel.js";
import {
  classifyDecision,
  gtoAccuracyPct,
  isMistake,
  GEO_MIN_SAMPLES,
  type Classification,
  type GtoActionEV,
} from "./reviewClassify.js";
import { getGeoNodeForReviewSpot, getGeoOpponentForReviewSpot, type GeoReviewOpponent, type HandClassMatrixResult } from "./geoTree.js";
import {
  applyNotionGrades,
  attachStrategies,
  type DecisionArticle,
  type DecisionPowerNumber,
  type DecisionCoach,
  type DecisionStrategy,
} from "./reviewStrategy.js";

/**
 * 局後検討のオーケストレーション。1ハンド×1hero(自分)の意思決定を抽出→GTO基準で分類→永続化する。
 *
 * GTO基準(v2, reviewGto.ts):
 *  - プリフロップ オープン(RFI): 転記レンジ(バンド別)+EVモデル
 *  - プリフロップ vsジャム: 自社Nash+equity行列(厳密EV)
 *  - プリフロップ vsオープンレイズ: 計算済みディフェンス+EVモデル
 *  - HUポストフロップの対オールイン: computeAllInEquity(実ハンド同士の厳密equity)
 *  - HUポストフロップの通常ノード: 未対応(CFRソルバー非同期連携は後続) → gtoActions=null(解析待ち表示)
 *  - リンプポット/3betライン/スクイーズ: outOfScopeReason 付きで対象外
 */

const HAND_INCLUDE = {
  seats: { select: { seatIndex: true, userId: true, startingStack: true, holeCards: true } },
  actions: {
    orderBy: { sequenceNumber: "asc" as const },
    select: { sequenceNumber: true, seatIndex: true, street: true, kind: true, toAmount: true, potBefore: true },
  },
};

/** トーナメントの段階(解説ルールの icmStage)を出すのに要る列。 */
const HAND_STAGE_SELECT = {
  playersRemaining: true,
  itmPlaces: true,
  tournament: { select: { gameType: true } },
} as const;

/** ハンド時点のトーナメントの段階。古いハンド(研究用の列が無い)は null。SNG の入賞人数が無ければ賞金の数で補う。 */
function stageOfHand(h: {
  playersRemaining: number | null;
  itmPlaces: number | null;
  tournament: { gameType: string };
}): IcmStage | null {
  const itm = h.itmPlaces ?? (h.tournament.gameType === "sng" ? SNG_PAYOUTS.length : null);
  return icmStageOf({ playersRemaining: h.playersRemaining, itmPlaces: itm, gameType: h.tournament.gameType });
}

const SEAT_COUNT = 6;
/** GTO の表に使うポジション(実際のブラインドの席から数える。reviewExtract.ts の strategyPositionsOf)。 */
function positionOfSeat(hand: ExtractHand, seatIndex: number): string {
  return strategyPositionsOf(hand).get(seatIndex) ?? "";
}

/** heroのプリフロップ意思決定の直前文脈(スポット種別)。 */
type PreflopSpot =
  | { kind: "open" }
  | { kind: "vsJam"; jammerPos: string }
  | { kind: "vsOpen"; openerPos: string }
  | { kind: "unsupported"; reason: string };

/**
 * heroのプリフロップ決定の直前までのアクションから、スポット種別を判定する。
 *  - 先行アクションなし(全員フォールド) → open
 *  - 先行がちょうど1レイズでオールイン → vsJam / 非オールイン → vsOpen
 *  - リンプ/コールが入った・2レイズ以上・hero自身が既に行動済み → unsupported(理由付き)
 */
function detectPreflopSpot(hand: ExtractHand, heroSeat: number, decisionSeq: number): PreflopSpot {
  const raises: { seatIndex: number; kind: string }[] = [];
  let limpersOrCallers = 0;
  let heroActed = false;
  for (const a of hand.actions) {
    if (a.sequenceNumber >= decisionSeq) break;
    if (a.street !== "preflop") continue;
    if (a.kind === "postBlind" || a.kind === "postAnte") continue;
    if (a.seatIndex === heroSeat) {
      if (a.kind !== "fold") heroActed = true;
      continue;
    }
    if (a.kind === "bet" || a.kind === "raise" || a.kind === "allIn") raises.push({ seatIndex: a.seatIndex, kind: a.kind });
    else if (a.kind === "call") limpersOrCallers += 1;
  }
  if (heroActed) return { kind: "unsupported", reason: "reopened-line" }; // 自分のオープンに3bet等が返ってきた2巡目
  if (raises.length === 0) {
    if (limpersOrCallers > 0) return { kind: "unsupported", reason: "limped-pot" };
    return { kind: "open" };
  }
  if (raises.length === 1) {
    if (limpersOrCallers > 0) return { kind: "unsupported", reason: "squeeze" };
    const pos = positionOfSeat(hand, raises[0]!.seatIndex);
    return raises[0]!.kind === "allIn" ? { kind: "vsJam", jammerPos: pos } : { kind: "vsOpen", openerPos: pos };
  }
  return { kind: "unsupported", reason: "3bet-line" };
}

/**
 * ハンド全体のプリフロップが「SRP(1レイズ+1コール、他全員フォールド)」かどうかを判定し、
 * オープナー/コーラーのポジションを返す。HUポストフロップのソルバー解析可否の判定に使う。
 */
export function detectHandSrp(hand: ExtractHand): { openerPos: string; defenderPos: string } | null {
  let raiser: number | null = null;
  let raiserKind = "";
  let caller: number | null = null;
  let callsBeforeRaise = 0;
  for (const a of hand.actions) {
    if (a.street !== "preflop") continue;
    if (a.kind === "postBlind" || a.kind === "postAnte") continue;
    if (a.kind === "bet" || a.kind === "raise" || a.kind === "allIn") {
      if (raiser !== null) return null; // 3betライン
      raiser = a.seatIndex;
      raiserKind = a.kind;
    } else if (a.kind === "call") {
      if (raiser === null) {
        callsBeforeRaise += 1;
      } else {
        if (caller !== null) return null; // マルチウェイコール
        caller = a.seatIndex;
      }
    }
  }
  if (raiser === null || caller === null || callsBeforeRaise > 0 || raiserKind === "allIn") return null;
  return {
    openerPos: positionOfSeat(hand, raiser),
    defenderPos: positionOfSeat(hand, caller),
  };
}

/** ポストフロップHUで、相手が既にオールインしているか(=hero はコール/フォールドのみ)。 */
function facingAllInBefore(hand: ExtractHand, heroSeat: number, decisionSeq: number, street: string): number | null {
  let allInSeat: number | null = null;
  for (const a of hand.actions) {
    if (a.sequenceNumber >= decisionSeq) break;
    if (a.street !== street) continue;
    if (a.seatIndex === heroSeat) continue;
    if (a.kind === "allIn") allInSeat = a.seatIndex;
  }
  return allInSeat;
}

/** 呼称ラベル(チャットボット未実装時の「正解表示」用)。 */
function actionNameOf(decision: HeroDecision, spot: PreflopSpot | null): string {
  const k = decision.actionTaken.kind;
  if (decision.street === "preflop") {
    if (k === "fold") return "フォールド";
    if (spot?.kind === "open") return k === "allIn" ? "オープンジャム" : k === "call" ? "リンプ" : "オープンレイズ";
    if (spot?.kind === "vsJam") return k === "call" || k === "allIn" ? "オールインコール" : "コール";
    if (spot?.kind === "vsOpen") {
      if (k === "call") return "コール";
      if (k === "allIn") return "3ベットジャム";
      if (k === "raise") return "リレイズ(3ベット)";
    }
    if (k === "call") return "コール";
    if (k === "raise" || k === "allIn") return "リレイズ(3ベット)";
    return k;
  }
  if (k === "fold") return "フォールド";
  if (k === "check") return "チェック";
  if (k === "call") return "コール";
  if (k === "bet") return "ベット";
  if (k === "raise") return "レイズ";
  if (k === "allIn") return "オールイン";
  return k;
}

/** GEO母集団(n≥5000)の同一スポットのソリューション。棋譜解析で頻度チップ+169レンジ表を出す。 */
export interface GeoDecisionInfo {
  sampleSize: number;
  options: { bucket: string; frequency: number }[];
  matrix: HandClassMatrixResult;
  /** 見比べる相手の、直前の行動の場面の集計(誰も行動していなければ null)。 */
  opponent?: GeoReviewOpponent | null;
}

export interface ReviewedDecision {
  sequenceNumber: number;
  street: string;
  analyzable: boolean;
  outOfScopeReason: string | null;
  heroPos: string;
  /** この決定を行った席番号(全プレイヤー評価の紐付け・再生バッジ用)。 */
  seatIndex: number;
  effStackBb: number;
  potBb: number;
  facingSizeBb: number | null;
  actionTaken: { kind: string; bucket: string; toAmount: number | null };
  /** GTO Wizard の解で判定した場面(例 "vs3bet_BTN_vs_SB")。解説の 13×13 の表を出すのに使う。 */
  gtowScene?: string | null;
  /** gtowScene のデータのスタック(bb)。無ければ 70。 */
  gtowStack?: number | null;
  gtoActions: GtoActionEV[] | null;
  evLossBb: number | null;
  /** この手で失った額(悪いバッジの手だけ。`evCost.ts`)。大会の合計が、履歴の「EVロス」になる。 */
  evCostBb?: number;
  classification: Classification | null;
  actionName: string;
  /** GEO母集団解(n≥5000のときのみ非null)。頻度+169レンジ表。heroの決定にのみ付く。 */
  geo: GeoDecisionInfo | null;
  /**
   * ベットの役割(ドンク/CB/バレル等)と戦略判定。ベット/レイズ以外の決定は null。
   * 判定で上書きされた場合、`classification` にはもう反映済み(`evLossBb` はGTO由来のまま)。
   */
  strategy: DecisionStrategy | null;
  /**
   * 解説の知識ベース(GTO Wizard の記事など)から当てはまったルール。文章は画面が同じ生成物から id で引く。
   * `grade` は Notion の評価が無い決定にだけバッジとして効く(`applyNotionGrades`)。
   */
  article: DecisionArticle | null;
  /**
   * 15bb 以下で誰も参加していない局面のオープンの判定(パワーナンバー)。オーナー指示で、この局面は GTO の表ではなく
   * パワーナンバーで格付けする(`applyNotionGrades` が classification を置き換える)。それ以外の決定は null。
   * 古い保存結果には無いことがある(読む側は undefined も null と同じに扱う)。
   */
  powerNumber?: DecisionPowerNumber | null;
  /**
   * コーチのルール(ポットコミット・オッズ・BMCB・ポラライズ・ブロックベット・リバーの MDF/ブロッカー/ブラフレイズ)。
   * `grade` があれば、どの評価よりも優先して格付けを置き換える。文章は画面が id から組み立てる。
   */
  coach?: DecisionCoach | null;
  /** 規則上レイズできず、コールかフォールドしか選べない決定だけに付く(本当に払う額と、勝てるポット)。 */
  callOnly?: { callBb: number; potBb: number } | null;
  /** 相手の癖に合わせた手(絶妙手「!!」の理由。exploit.ts)。付いた決定だけ。 */
  exploit?: DecisionExploit;
  /** スクイーズできる場面の、自分・オープナー・コーラーのレンジ表。 */
  squeezeRange?: SqueezeRange | null;
  /** オールインに直面した場面と、10bb 未満のオープンのレンジ(評価と同じ Nash の解)。 */
  nashRange?: NashRange;
}

export interface ReviewResult {
  handId: string;
  heroUserId: string;
  gtoAccuracy: number | null;
  totalEvLossBb: number | null;
  mistakeCount: number;
  artisticCount: number;
  decisions: ReviewedDecision[];
}

/**
 * heroの実アクションを、GTO基準の選択肢バケットへスナップする。
 * レイズサイズの丸め差(例: 2.7bbオープン vs 基準2.1bb)で「ツリー外の手」と誤判定しないための対応。
 */
function snapChosenBucket(actionTaken: HeroDecision["actionTaken"], gtoActions: GtoActionEV[], spot: PreflopSpot | null): string {
  const k = actionTaken.kind;
  const buckets = gtoActions.map((a) => a.bucket);
  if (spot?.kind === "vsJam") {
    // ジャムに対する再オールインは実質コール。
    return k === "fold" ? "fold" : "call";
  }
  if (k === "fold") return "fold";
  if (buckets.includes(actionTaken.bucket)) return actionTaken.bucket;
  if (k === "allIn" && buckets.includes("allIn")) return "allIn";
  if ((k === "call" || k === "check") && buckets.includes("call")) return "call";
  if ((k === "call" || k === "check") && buckets.includes("checkOrCall")) return "checkOrCall";
  // レイズ系: 基準側のレイズバケットが1つだけなら、サイズ差を許容してそこへスナップ。
  if (k === "raise" || k === "bet") {
    const raiseBuckets = buckets.filter((b) => b.startsWith("raise") || b.startsWith("bet"));
    if (raiseBuckets.length === 1) return raiseBuckets[0]!;
  }
  return actionTaken.bucket;
}

/** 抽出済みheroデシジョンをGTO基準で分類する(v2: open/vsJam/vsOpen/対オールイン)。 */
function analyzeDecisions(hand: ExtractHand, heroSeat: number, decisions: HeroDecision[]): ReviewedDecision[] {
  return decisions.map((d) => {
    let gtoActions: GtoActionEV[] | null = null;
    let classification: Classification | null = null;
    let evLossBb: number | null = null;
    let outOfScopeReason: string | null = d.outOfScopeReason ?? null;
    let spot: PreflopSpot | null = null;
    let gtowResult: GtowJudgement | null = null;
    let nash: NashRange | null = null;

    const handClass = handClassLabel(d.holeCards);

    if (d.analyzable && handClass) {
      if (d.street === "preflop") {
        spot = detectPreflopSpot(hand, heroSeat, d.sequenceNumber);
        // GTO Wizard の解(50bb 以上)があればそれで判定する(オーナー確定)。無い場面は従来のモデル。
        const scene = gtowSceneOf(hand, heroSeat, d.sequenceNumber, strategyPositionsOf(hand));
        const gtow = scene
          ? judgeGtow({
              scene,
              handClass,
              effStackBb: d.effStackBb,
              chosenKind: d.actionTaken.kind,
              chosenBucket: d.actionTaken.bucket,
            })
          : null;
        if (gtow) {
          gtowResult = gtow;
          gtoActions = gtow.gtoActions;
          outOfScopeReason = null;
        } else if (spot.kind === "open") {
          gtoActions = openGtoActions({ heroPos: d.heroPos, handClass, effStackBb: d.effStackBb });
          if (d.effStackBb < GTOW_MIN_STACK_BB) {
            nash = nashRange({ heroPos: d.heroPos, stackBb: d.effStackBb });
            if (gtoActions && nash) gtoActions = withNashOpen(gtoActions, { heroPos: d.heroPos, stackBb: d.effStackBb, handClass });
          }
        } else if (spot.kind === "vsJam") {
          const riskBb = Math.min(d.effStackBb, Math.max(1, d.facingSizeBb));
          gtoActions = vsJamGtoActions({ jammerPos: spot.jammerPos, heroPos: d.heroPos, riskBb, handClass });
          nash = nashRange({ heroPos: d.heroPos, stackBb: riskBb, jammerPos: spot.jammerPos });
        } else if (spot.kind === "vsOpen") {
          gtoActions = defenseGtoActions({
            openerPos: spot.openerPos,
            heroPos: d.heroPos,
            handClass,
            effStackBb: d.effStackBb,
          });
        } else {
          outOfScopeReason = spot.reason;
        }
      } else if (d.liveCount === 2) {
        // HUポストフロップ: 相手が既にオールイン。以前は相手の実際の手札との厳密equityで
        // 格付けしていたが、棋譜解析では相手の手札は分からない前提(オーナー確定)なので、
        // 相手の手札を使う格付けはしない。相手の範囲を置く確かなモデルも無いため対象外にする。
        const allInSeat = facingAllInBefore(hand, heroSeat, d.sequenceNumber, d.street);
        if (allInSeat !== null && d.facingSizeBb > 0) {
          outOfScopeReason = "vs-allin";
        } else {
          // 通常のHUノード: プリフロップがSRP(1レイズ+1コール)でバンドデータがあれば
          // CFRソルバーの非同期解析対象("solving"マーカー → enrichAndSaveReview が埋める)。
          const srp = detectHandSrp(hand);
          const band = bandOfStack(d.effStackBb + d.potBb / 2);
          if (srp && getVsOpenCallRange(band, srp.openerPos, srp.defenderPos)) {
            outOfScopeReason = "solving";
          }
        }
      }
    }

    if (gtowResult) {
      // GTO Wizard のデータには EV が無いので、頻度で格付けする(EV 損は出さない)。
      classification = gtowResult.classification;
      evLossBb = null;
    } else if (gtoActions && gtoActions.length > 0) {
      const chosenBucket = snapChosenBucket(d.actionTaken, gtoActions, spot);
      const result = classifyDecision({
        gtoActions,
        chosenBucket,
        isPreflop: d.street === "preflop",
      });
      if (result) {
        classification = result.classification;
        evLossBb = result.evLossBb;
      }
    }

    return {
      sequenceNumber: d.sequenceNumber,
      street: d.street,
      analyzable: d.analyzable,
      outOfScopeReason,
      heroPos: d.heroPos,
      seatIndex: heroSeat,
      effStackBb: d.effStackBb,
      potBb: d.potBb,
      gtowScene: gtowResult?.scene ?? null,
      gtowStack: gtowResult?.stack ?? null,
      ...(nash ? { nashRange: nash } : {}),
      facingSizeBb: d.facingSizeBb,
      actionTaken: d.actionTaken,
      gtoActions,
      evLossBb,
      classification,
      actionName: actionNameOf(d, spot),
      geo: null,
      strategy: null,
      article: null,
      powerNumber: null,
      coach: null,
    };
  });
}

export function summarizeReviewedDecisions(decisions: ReviewedDecision[]): ReturnType<typeof summarize> {
  return summarize(decisions);
}

function summarize(decisions: ReviewedDecision[]): {
  gtoAccuracy: number | null;
  totalEvLossBb: number | null;
  mistakeCount: number;
  artisticCount: number;
} {
  // 件数(悪手・絶妙手)はバッジの付いた全決定で数える。ポストフロップは Notion の評価で、
  // GTOの基準が無い(EV損が null の)決定にもバッジが付くため。
  // GTO精度%は、EV損が分かる決定だけで平均する(数字の意味を変えない)。
  const graded = decisions.filter((d) => d.classification !== null);
  const withEv = graded.filter((d) => d.evLossBb !== null);
  const mistakeCount = graded.filter((d) => d.classification && isMistake(d.classification)).length;
  const artisticCount = graded.filter((d) => d.classification === "artistic").length;
  if (withEv.length === 0) return { gtoAccuracy: null, totalEvLossBb: null, mistakeCount, artisticCount };
  const totalEvLossBb = withEv.reduce((s, d) => s + (d.evLossBb ?? 0), 0);
  const avg = totalEvLossBb / withEv.length;
  return { gtoAccuracy: gtoAccuracyPct(avg), totalEvLossBb, mistakeCount, artisticCount };
}

/**
 * DB非依存の解析エントリ(ユニットテスト用にも公開)。
 * 生のハンドオブジェクトから抽出→分類→集計まで行う。
 */
export function analyzeExtractedHand(
  rawHand: ExtractHand,
  heroUserId: string,
  /** 席ごとの、相手の癖(`leaksOfSeats`)。渡さなければ「!!」は付かない。 */
  leaks?: ReadonlyMap<number, Leaks>,
): { decisions: ReviewedDecision[]; summary: ReturnType<typeof summarize> } | null {
  // オールインへのコールなど「中身はコール」の手をコールとして読む(ベット扱いでバレルと解説していた)。
  const hand: ExtractHand = { ...rawHand, actions: normalizeCallLikeAggression(rawHand.actions) };
  const heroSeatEntry = hand.seats.find((s) => s.userId === heroUserId);
  if (!heroSeatEntry) return null;
  const heroDecisions = extractHeroDecisions(hand, heroUserId);
  const decisions = analyzeDecisions(hand, heroSeatEntry.seatIndex, heroDecisions);
  // ポストフロップの Notion 評価を載せて、バッジを置き換える(当たらない手は GTO のまま)。
  // ソルバー結果のマージやGEOの上書きの後にも、同じ applyNotionGrades を呼び直す。
  attachStrategies(hand, decisions);
  applyNotionGrades(decisions);
  if (leaks) applyExploits(hand, decisions, leaks);
  return { decisions, summary: summarize(decisions) };
}

/**
 * その人の最後の決定だけを、棋譜解析と同じ規則で採点する(まだ終わっていないハンドでよい)。
 * 手順の最後に「これから打つ手」を足して渡すと、打つ前にその手のバッジが分かる。採点の規則を別に作らないための入口。
 */
export function gradeLastDecision(rawHand: ExtractHand, userId: string, leaks?: ReadonlyMap<number, Leaks>): ReviewedDecision | null {
  const hand: ExtractHand = { ...rawHand, actions: normalizeCallLikeAggression(rawHand.actions) };
  const seat = hand.seats.find((s) => s.userId === userId);
  const last = seat && extractHeroDecisions(hand, userId).at(-1);
  if (!seat || !last) return null;
  const decisions = analyzeDecisions(hand, seat.seatIndex, [last]);
  attachStrategies(hand, decisions);
  applyNotionGrades(decisions);
  if (leaks) applyExploits(hand, decisions, leaks);
  return decisions[0] ?? null;
}

/** プレイヤーごとの癖を、このハンドの席に割り当てる。 */
export const leaksOfSeats = (book: ReadonlyMap<string, Leaks>, hand: ExtractHand): Map<number, Leaks> =>
  new Map(hand.seats.flatMap((s) => (book.has(s.userId) ? [[s.seatIndex, book.get(s.userId)!] as const] : [])));

/** DBから1ハンドを読み、heroの意思決定を解析して純粋な結果を返す(永続化はしない)。 */
export async function analyzeHand(handId: string, heroUserId: string): Promise<ReviewResult | null> {
  const hand = await prisma.hand.findUnique({
    where: { id: handId },
    select: { tournamentId: true, buttonFixedPos: true, levelBigBlind: true, board: true, ...HAND_STAGE_SELECT, ...HAND_INCLUDE },
  });
  if (!hand) return null;
  const heroSeatEntry = hand.seats.find((s) => s.userId === heroUserId);
  if (!heroSeatEntry) return null;

  const extractHand: ExtractHand = {
    buttonFixedPos: hand.buttonFixedPos,
    levelBigBlind: hand.levelBigBlind,
    board: hand.board,
    icmStage: stageOfHand(hand),
    seats: hand.seats.map((s) => ({
      seatIndex: s.seatIndex,
      userId: s.userId,
      startingStack: s.startingStack,
      holeCards: s.holeCards,
    })),
    actions: hand.actions.map((a) => ({
      sequenceNumber: a.sequenceNumber,
      seatIndex: a.seatIndex,
      street: a.street,
      kind: a.kind,
      toAmount: a.toAmount,
      potBefore: a.potBefore,
    })),
  };

  const book = await getLeaksBefore(hand.tournamentId, hand.seats.map((s) => s.userId));
  const analyzed = analyzeExtractedHand(extractHand, heroUserId, leaksOfSeats(book, extractHand));
  if (!analyzed) return null;
  hideUnshownExamples(analyzed.decisions);
  void heroSeatEntry;
  return { handId, heroUserId, decisions: analyzed.decisions, ...analyzed.summary };
}

/**
 * heroの各分類済み決定について、GEO母集団(n≥GEO_MIN_SAMPLES)の同一スポットの解を引いて decision.geo に
 * 格納する。**見せるだけで、バッジは変えない。** GEO の頻度はその席の全ハンドの合計で、GTO の頻度は自分の1ハンドの
 * もの。以前はこの2つを引き算して「母集団の偏りを突いた」と絶妙手に上書きしていたため、GTO が 100% 降りる手
 * (例: 20bb・UTG の T6s)でリンプしただけで「!!」が付き、解説の「降りよう」と食い違っていた。
 * GEO集計は全ハンド走査で高コストなため、heroのみ・解析対象(analyzable・分類済み)の決定に限定して呼ぶ。
 * fetchRawHandsの短TTLキャッシュにより、同一レビュー内の多数の決定はDB往復を共有する。
 */
async function enrichHeroDecisionsWithGeo(
  handId: string,
  playerCount: number,
  decisions: ReviewedDecision[],
): Promise<void> {
  for (const d of decisions) {
    if (!d.analyzable || d.classification === null || d.gtoActions === null) continue;
    let geoNode: Awaited<ReturnType<typeof getGeoNodeForReviewSpot>> = null;
    try {
      geoNode = await getGeoNodeForReviewSpot({
        handId,
        sequenceNumber: d.sequenceNumber,
        street: d.street,
        playerCount,
      });
    } catch (err) {
      console.error("[review] GEO node fetch failed:", err);
      geoNode = null;
    }
    if (!geoNode || geoNode.sampleSize < GEO_MIN_SAMPLES) continue;
    const options = geoNode.options.map((o) => ({ bucket: o.bucket, frequency: o.frequency }));
    const opponent = await getGeoOpponentForReviewSpot({ handId, sequenceNumber: d.sequenceNumber, playerCount }).catch((err) => {
      console.error("[review] GEO opponent fetch failed:", err);
      return null;
    });
    d.geo = { sampleSize: geoNode.sampleSize, options, matrix: geoNode.matrix, opponent };
  }
}

/** 解析結果を HandReview / ReviewDecision に永続化(upsert)する。 */
export async function saveReview(result: ReviewResult): Promise<string> {
  const review = await prisma.handReview.upsert({
    where: { handId_heroUserId: { handId: result.handId, heroUserId: result.heroUserId } },
    create: {
      handId: result.handId,
      heroUserId: result.heroUserId,
      status: "done",
      gtoAccuracy: result.gtoAccuracy,
      totalEvLossBb: result.totalEvLossBb,
      mistakeCount: result.mistakeCount,
      artisticCount: result.artisticCount,
    },
    update: {
      status: "done",
      error: null,
      gtoAccuracy: result.gtoAccuracy,
      totalEvLossBb: result.totalEvLossBb,
      mistakeCount: result.mistakeCount,
      artisticCount: result.artisticCount,
    },
  });

  await prisma.reviewDecision.deleteMany({ where: { reviewId: review.id } });
  await prisma.reviewDecision.createMany({
    data: result.decisions.map((d) => ({
      reviewId: review.id,
      sequenceNumber: d.sequenceNumber,
      street: d.street,
      analyzable: d.analyzable,
      outOfScopeReason: d.outOfScopeReason,
      heroPos: d.heroPos,
      effStackBb: d.effStackBb,
      potBb: d.potBb,
      facingSizeBb: d.facingSizeBb,
      actionTaken: d.actionTaken as unknown as Prisma.InputJsonValue,
      gtoActions: d.gtoActions === null ? Prisma.JsonNull : (d.gtoActions as unknown as Prisma.InputJsonValue),
      evLossBb: d.evLossBb,
      // 相手の癖による「!!」は対戦ごとに決まるので、保存するのは普段の判定。
      classification: d.exploit?.base ?? d.classification,
      actionName: d.actionName,
    })),
  });

  return review.id;
}

/** ハンドを解析して保存し、結果を返す(APIのメインエントリ)。 */
export async function createOrRefreshReview(handId: string, heroUserId: string): Promise<ReviewResult | null> {
  const result = await analyzeHand(handId, heroUserId);
  if (!result) return null;
  await saveReview(result);
  return result;
}

/** 再生用の1ハンドのタイムライン(トナメ通し再生でクライアントがスナップショットを再構築する)。 */
export interface ReviewHandTimeline {
  buttonFixedPos: number;
  levelSmallBlind: number;
  levelBigBlind: number;
  levelAnte: number;
  board: string[];
  potTotal: number;
  seats: {
    seatIndex: number;
    userId: string;
    startingStack: number;
    holeCards: string[];
    displayName: string;
    avatarKey: string | null;
  }[];
  actions: { sequenceNumber: number; seatIndex: number; street: string; kind: string; toAmount: number | null; potBefore: number }[];
}

export interface TournamentReviewHand extends ReviewResult {
  handNumber: number;
  /** 本人が星を付けたハンドか。 */
  isFavorite: boolean;
  /**
   * 相手(自分以外の全席)の決定の解析。プラチナ限定(オーナー確定)。誰の席でも同じ扱い(相手の種別で分けない)。
   * プラチナでなければ中身は返さず、`opponentLocked` に「解説がある手」の位置だけを返す(ぼかしの誘導用)。
   */
  opponentDecisions?: ReviewedDecision[];
  opponentLocked?: { sequenceNumber: number; seatIndex: number }[];
  /**
   * 通し再生用のタイムライン。**本人以外の手札は空**(棋譜解析で見られるのは自分の手札だけ。
   * ショウダウンで公開された手も含めて伏せる。オーナー確定)。
   */
  timeline: ReviewHandTimeline;
}

export interface TournamentReview {
  tournamentId: string;
  /** トナメ全体のGTO精度%(全ハンドの分類済み決定を平均)。 */
  gtoAccuracy: number | null;
  totalDecisions: number;
  classifiedDecisions: number;
  mistakeCount: number;
  artisticCount: number;
  /** 9段階分類ごとの件数(トナメ全体)。無料の要約画面(広告付き)で「最善が何個」等の表示に使う。 */
  classificationCounts: Record<Classification, number>;
  hands: TournamentReviewHand[];
  /** HUポストフロップのソルバー解析が未完了の決定が残っているか(クライアントはポーリング)。 */
  solving: boolean;
}

/**
 * 保存済み(ソルバー解析済み)のReviewDecisionを、フレッシュ解析の"solving"決定へマージする。
 * 戻り値は「まだ solving が残っているか」。
 */
export async function applySavedSolverResults(
  handId: string,
  heroUserId: string,
  decisions: ReviewedDecision[],
): Promise<boolean> {
  let solving = decisions.some((d) => d.outOfScopeReason === "solving");
  if (!solving) return false;
  const saved = await getSavedReviewDecisions(handId, heroUserId).catch(() => null);
  if (saved) {
    for (const d of decisions) {
      if (d.outOfScopeReason !== "solving") continue;
      const row = saved.get(d.sequenceNumber);
      if (row && (row.classification !== null || row.outOfScopeReason === "solver-failed" || row.outOfScopeReason === "out-of-range")) {
        d.gtoActions = row.gtoActions;
        d.classification = row.classification;
        d.evLossBb = row.evLossBb;
        d.outOfScopeReason = row.classification !== null ? null : row.outOfScopeReason;
      }
    }
    solving = decisions.some((d) => d.outOfScopeReason === "solving");
  }
  // マージした保存済みの分類は、その時点のもの。Notion の評価をかぶせ直す。
  applyNotionGrades(decisions);
  return solving;
}

/**
 * 1ハンドの、自分以外の全席の決定を解析する(自分の解析と同じ関数・同じ規則)。
 * 席ごとに一意の仮の ID を振ってから解析するので、同じユーザーが複数の席にいても取り違えない。
 * ソルバーは相手の決定には回さない(解析中のまま残ると画面が待ち続けるので、対象外の扱いにする)。
 */
function analyzeOpponents(hand: ExtractHand, heroUserId: string, leaks: ReadonlyMap<number, Leaks>): ReviewedDecision[] {
  const out: ReviewedDecision[] = [];
  const keyed = keyedBySeat(hand);
  for (const seat of hand.seats) {
    if (seat.userId === heroUserId) continue;
    if (seat.holeCards.length < 2) continue;
    const a = analyzeExtractedHand(keyed, `seat:${seat.seatIndex}`, leaks);
    if (!a) continue;
    for (const d of a.decisions) {
      if (d.outOfScopeReason === "solving") d.outOfScopeReason = "out-of-range";
      out.push(d);
    }
  }
  return out;
}

/** 席ごとに一意の仮の ID を振る(同じユーザーが複数の席にいても取り違えない)。 */
const keyedBySeat = (hand: ExtractHand): ExtractHand => ({ ...hand, seats: hand.seats.map((s) => ({ ...s, userId: `seat:${s.seatIndex}` })) });

/** プラチナでない人に返す、相手の解説がある手の位置(手番)だけ。中身は見せないので解析もしない。 */
function opponentPositions(hand: ExtractHand, heroUserId: string): { sequenceNumber: number; seatIndex: number }[] {
  const keyed: ExtractHand = { ...keyedBySeat(hand), actions: normalizeCallLikeAggression(hand.actions) };
  return hand.seats
    .filter((s) => s.userId !== heroUserId && s.holeCards.length >= 2)
    .flatMap((s) => extractHeroDecisions(keyed, `seat:${s.seatIndex}`).map((d) => ({ sequenceNumber: d.sequenceNumber, seatIndex: s.seatIndex })));
}

/** heroが着席していないハンド(敵vs敵)か。分類前の安価な除外に使う。 */
function heroNotSeated(seats: { userId: string }[], heroUserId: string): boolean {
  return !seats.some((s) => s.userId === heroUserId);
}

/**
 * 「振り返る価値が無いハンド」か(解析・再生・カウントの対象外にする)。
 * ・heroが何もしなかった(意思決定0件): BBまでフォールドで回ってきてBBがそのまま勝った(ウォーク)等。
 * ・heroの意思決定が「プリフロップのチェックだけ」(BBオプションをチェックしただけで何もしなかった)。
 * ・heroの意思決定が「プリフロップの正しいフォールドだけ」(定石手/対象外の定型フォールド)。
 * 一方、次は対象に含める(=falseを返す):
 * ・AAを降りた等、EVを損したフォールド(悪手/大悪手)。
 * ・オープン後に3betへフォールド等、意思決定が2件以上。
 * ・プリフロップで降りていない(コール後フロップフォールド等)や、自発的に参加したハンド。
 */
function isNonReviewableHand(decisions: ReviewedDecision[]): boolean {
  if (decisions.length === 0) return true; // 何もしなかった(BBウォーク等)。
  if (decisions.length !== 1) return false;
  const d = decisions[0]!;
  if (d.street !== "preflop") return false;
  // BBオプションをチェックしただけ(何もしなかった)。
  if (d.actionTaken.kind === "check") return true;
  // 正しい定型フォールドのみ除外(悪手/大悪手のフォールドは含める)。
  if (d.actionTaken.kind === "fold") return !(d.classification !== null && isMistake(d.classification));
  return false;
}

/** 解析と再生に要る列。 */
export const REVIEW_HAND_SELECT = {
  id: true,
  tournamentId: true,
  handNumber: true,
  buttonFixedPos: true,
  levelSmallBlind: true,
  levelBigBlind: true,
  levelAnte: true,
  board: true,
  potTotal: true,
  ...HAND_STAGE_SELECT,
  seats: {
    orderBy: { seatIndex: "asc" as const },
    select: {
      seatIndex: true,
      userId: true,
      startingStack: true,
      holeCards: true,
      isFavorite: true,
      user: { select: { displayName: true, avatarKey: true } },
    },
  },
  actions: HAND_INCLUDE.actions,
} satisfies Prisma.HandSelect;
type ReviewHandRow = Prisma.HandGetPayload<{ select: typeof REVIEW_HAND_SELECT }>;

export function extractHandOf(
  h: Pick<ReviewHandRow, "buttonFixedPos" | "levelBigBlind" | "board" | "playersRemaining" | "itmPlaces" | "tournament" | "actions"> & {
    seats: Pick<ReviewHandRow["seats"][number], "seatIndex" | "userId" | "startingStack" | "holeCards">[];
  },
): ExtractHand {
  return {
    buttonFixedPos: h.buttonFixedPos,
    levelBigBlind: h.levelBigBlind,
    board: h.board,
    icmStage: stageOfHand(h),
    seats: h.seats.map((s) => ({
      seatIndex: s.seatIndex,
      userId: s.userId,
      startingStack: s.startingStack,
      holeCards: s.holeCards,
    })),
    actions: h.actions,
  };
}

export function timelineOf(h: ReviewHandRow, heroUserId: string): ReviewHandTimeline {
  return {
    buttonFixedPos: h.buttonFixedPos,
    levelSmallBlind: h.levelSmallBlind,
    levelBigBlind: h.levelBigBlind,
    levelAnte: h.levelAnte,
    board: h.board,
    potTotal: h.potTotal,
    seats: h.seats.map((s) => ({
      seatIndex: s.seatIndex,
      userId: s.userId,
      startingStack: s.startingStack,
      // 本人以外の手札は返さない(ショウダウンで公開された手も含む)。
      holeCards: s.userId === heroUserId ? s.holeCards : [],
      displayName: s.user.displayName,
      avatarKey: s.user.avatarKey,
    })),
    actions: h.actions,
  };
}

/** 解析を待っている間に見せる1ハンド。自分の手札とボードだけ(相手の手札は載せない)。 */
export interface ReviewPreviewHand {
  handNumber: number;
  cards: string[];
  board: string[];
  /** ハンドを始めたときの自分のスタック(BB)。スタックの推移のグラフに使う。 */
  stack: number;
}

/**
 * 1トーナメントの、heroが着席した全ハンドをまとめて解析する(チェスドットコム風の一括解析)。
 * 各ハンドに再生用タイムラインを含み、保存済みソルバー結果をマージして返す。
 * 敵vs敵のハンドと「正しい定型フォールドだけ」のハンドは対象外。ただし降りて損したフォールドは含める。
 */
export async function analyzeTournamentForHero(
  tournamentId: string,
  heroUserId: string,
  opts: {
    /** 相手の決定。"full" は解析する(プラチナだけ)、"locked" は位置だけ。無ければ付けない。 */
    opponents?: "full" | "locked";
    /** このハンドだけを解析する(履歴のハンドから開いたとき、全ハンドを待たせない)。バッジの作り置きには触らない。 */
    onlyHandId?: string | undefined;
    /** GEO の集計(「レンジを見る」)を引かない。あとから `getReviewGeo` で1ハンドずつ取る。 */
    skipGeo?: boolean;
    /** 解析を始める前に、全ハンドの札を渡す(待っている間に見せる)。 */
    onHands?: (hands: ReviewPreviewHand[]) => void;
    /** 1ハンドの解析が終わるたびに、上の一覧での番号・そのハンドのバッジ・総括に数える手のバッジを渡す。 */
    onHandDone?: (index: number, badge: Classification | null, grades: Classification[]) => void;
    /** 「振り返る価値が無いハンド」でも必ず含めるハンド(履歴でそのハンドを押したとき)。 */
    includeHandId?: string | undefined;
    /** バッジだけが要るとき。GEO の集計を引かない(バッジには影響しない)。 */
    badgesOnly?: boolean;
  } = {},
): Promise<TournamentReview> {
  const hands = await prisma.hand.findMany({
    where: { tournamentId, seats: { some: { userId: heroUserId } }, ...(opts.onlyHandId ? { id: opts.onlyHandId } : {}) },
    orderBy: { handNumber: "asc" },
    select: REVIEW_HAND_SELECT,
  });

  opts.onHands?.(
    hands.map((h) => {
      const hero = h.seats.find((s) => s.userId === heroUserId);
      return { handNumber: h.handNumber, cards: hero?.holeCards ?? [], board: h.board, stack: roundBb((hero?.startingStack ?? 0) / h.levelBigBlind) };
    }),
  );

  const book = await getLeaksBefore(tournamentId, hands.flatMap((h) => h.seats.map((s) => s.userId)));
  const reviewed: TournamentReviewHand[] = [];
  let anySolving = false;
  const handBadges: TournamentBadges["hands"] = {};
  const averaged: (Classification | null)[] = [];
  const handEv: Record<string, number> = {};
  for (const [index, h] of hands.entries()) {
    // 解析は重いので、1ハンドごとに対局の処理へ順番を譲る(同じサーバーで卓が動いている)。
    await new Promise((r) => setImmediate(r));
    // 敵vs敵(hero不参加)は分類前に安価に除外。
    if (heroNotSeated(h.seats, heroUserId)) continue;
    const extractHand = extractHandOf(h);
    const leaks = leaksOfSeats(book, extractHand);
    const analyzed = analyzeExtractedHand(extractHand, heroUserId, leaks);
    if (!analyzed) continue;
    // 分類後に「振り返る価値が無いハンド」(何もしなかった/BBウォーク/BBチェックのみ/正しい定型フォールド)を除外。
    const skip = isNonReviewableHand(analyzed.decisions);
    const stillSolving = skip ? false : await applySavedSolverResults(h.id, heroUserId, analyzed.decisions);
    const grades = analyzed.decisions.map((d) => d.classification);
    const badge = worstBadge(grades);
    if (badge) handBadges[h.id] = badge;
    const cards = handClassLabel(h.seats.find((s) => s.userId === heroUserId)?.holeCards ?? []);
    for (const d of analyzed.decisions) {
      const cost = evCostOf(d, cards);
      if (cost > 0) {
        d.evCostBb = cost;
        handEv[h.id] = roundBb((handEv[h.id] ?? 0) + cost);
      }
    }
    if (!skip) averaged.push(...grades);
    const omitted = skip && h.id !== opts.includeHandId && h.id !== opts.onlyHandId;
    opts.onHandDone?.(index, badge, omitted ? [] : grades.filter((g) => g !== null));
    if (opts.badgesOnly || omitted) continue;
    anySolving = anySolving || stillSolving;
    // GEO母集団解(n≥5000)を引いて decision.geo に格納する(heroのみ。バッジは変えない)。
    if (!opts.skipGeo) await enrichHeroDecisionsWithGeo(h.id, extractHand.seats.length, analyzed.decisions);
    const summary = summarize(analyzed.decisions);
    if (opts.opponents !== "full") hideUnshownExamples(analyzed.decisions);
    reviewed.push({
      handId: h.id,
      heroUserId,
      decisions: analyzed.decisions,
      ...(opts.opponents === "full" ? { opponentDecisions: analyzeOpponents(extractHand, heroUserId, leaks) } : {}),
      ...(opts.opponents === "locked" ? { opponentLocked: opponentPositions(extractHand, heroUserId) } : {}),
      ...summary,
      handNumber: h.handNumber,
      isFavorite: h.seats.some((s) => s.userId === heroUserId && s.isFavorite),
      timeline: timelineOf(h, heroUserId),
    });
  }

  // 1ハンドだけの解析で作り置き(トーナメント全体の平均)を上書きしない。
  if (!opts.onlyHandId) {
    await saveTournamentBadges(tournamentId, heroUserId, hands.length, { badge: averageBadge(averaged), hands: handBadges, ev: handEv }).catch((err) =>
      console.error("[review] badge save failed:", err),
    );
  }

  // 件数はバッジの付いた全決定、GTO精度はEV損が分かる決定だけ(summarize と同じ考え方)。
  const allClassified = reviewed.flatMap((h) => h.decisions).filter((d) => d.classification !== null);
  const withEv = allClassified.filter((d) => d.evLossBb !== null);
  const totalDecisions = reviewed.reduce((s, h) => s + h.decisions.length, 0);
  const avg = withEv.length > 0 ? withEv.reduce((s, d) => s + (d.evLossBb ?? 0), 0) / withEv.length : null;

  return {
    tournamentId,
    gtoAccuracy: avg === null ? null : gtoAccuracyPct(avg),
    totalDecisions,
    classifiedDecisions: allClassified.length,
    mistakeCount: reviewed.reduce((s, h) => s + h.mistakeCount, 0),
    artisticCount: reviewed.reduce((s, h) => s + h.artisticCount, 0),
    classificationCounts: tallyClassifications(allClassified),
    hands: reviewed,
    solving: anySolving,
  };
}

/** 1ハンドの、自分の決定ごとの GEO の集計(キーは sequenceNumber)。最初の表示を待たせないよう、解析とは別に取る。 */
export async function getReviewGeo(tournamentId: string, handId: string, heroUserId: string): Promise<Record<number, NonNullable<ReviewedDecision["geo"]>>> {
  const review = await analyzeTournamentForHero(tournamentId, heroUserId, { onlyHandId: handId });
  return Object.fromEntries((review.hands[0]?.decisions ?? []).flatMap((d) => (d.geo ? [[d.sequenceNumber, d.geo]] : [])));
}

/** バッジを作る順番待ち。1つずつ解析する。作り置きの無いもの(urgent)を先に、古い規則のものは後でゆっくり作り直す。 */
const badgeJobs = new Map<string, { urgent: boolean; run: () => Promise<unknown>; done: Promise<void>; finish: () => void }>();
let badgeWorking = false;

function makeBadges(tournamentId: string, userId: string, urgent: boolean): Promise<void> {
  const key = `${tournamentId}:${userId}`;
  const waiting = badgeJobs.get(key);
  if (waiting) {
    waiting.urgent ||= urgent;
    return waiting.done;
  }
  let finish = () => {};
  const done = new Promise<void>((r) => (finish = r));
  badgeJobs.set(key, { urgent, run: () => analyzeTournamentForHero(tournamentId, userId, { badgesOnly: true }), done, finish });
  void workBadges();
  return done;
}

async function workBadges(): Promise<void> {
  if (badgeWorking) return;
  badgeWorking = true;
  while (badgeJobs.size > 0) {
    const [key, job] = [...badgeJobs].find(([, j]) => j.urgent) ?? [...badgeJobs][0]!;
    const started = Date.now();
    await job.run().catch((err) => console.error("[review] badges failed:", err));
    badgeJobs.delete(key);
    job.finish();
    // 急がない作り直しは、かかった時間の5倍休む(同じサーバーで卓が動いている)。急ぐものが来たらすぐ始める。
    // 履歴の絞り込みでは何十大会もまとめて頼まれる。待ちが多いときは、急ぐものでも1つごとに同じ時間だけ休む。
    if (job.urgent && badgeJobs.size > 8) await new Promise((r) => setTimeout(r, Math.min(1000, Date.now() - started)).unref());
    const rest = job.urgent ? 0 : Math.min(10_000, (Date.now() - started) * 5);
    for (let t = 0; t < rest && ![...badgeJobs.values()].some((j) => j.urgent); t += 50) await new Promise((r) => setTimeout(r, 50).unref());
  }
  badgeWorking = false;
}

/**
 * 履歴に出すバッジ。作り置きがあれば、古い規則のものでもすぐ返し、裏で作り直す。
 * 無いものは解析して作る。`waitMs` を過ぎたら、できた分だけ返す(残りは裏で続けるので、もう一度頼めば届く)。
 */
export async function getTournamentBadges(userId: string, tournamentIds: readonly string[], waitMs = Infinity): Promise<Record<string, TournamentBadges>> {
  const got = await readTournamentBadges(userId, tournamentIds);
  const missing = tournamentIds.filter((id) => !got.has(id));
  if (missing.length > 0) {
    const all = Promise.all(missing.map((id) => makeBadges(id, userId, true)));
    await (waitMs === Infinity ? all : Promise.race([all, new Promise((r) => setTimeout(r, waitMs))]));
    for (const [id, b] of await readTournamentBadges(userId, missing)) got.set(id, b);
  }
  for (const [id, b] of got) if (b.stale) void makeBadges(id, userId, !b.ev); // EV ロスがまだ無いものは、画面が待っているので急ぐ
  return Object.fromEntries([...got].map(([id, { stale: _stale, ...b }]) => [id, b]));
}

/** 9段階分類ごとの件数を集計する(広告付き無料要約画面の「最善が何個」表示に使う)。 */
function tallyClassifications(decisions: { classification: Classification | null }[]): Record<Classification, number> {
  const counts: Record<Classification, number> = {
    artistic: 0,
    best: 0,
    great: 0,
    excellent: 0,
    good: 0,
    book: 0,
    inaccuracy: 0,
    mistake: 0,
    blunder: 0,
  };
  for (const d of decisions) {
    if (d.classification) counts[d.classification]++;
  }
  return counts;
}

/**
 * 事前計算: heroの全ハンドのソルバー解析を順に実行して保存する。
 * トナメ終了時(リザルト画面表示時)にバックグラウンドで呼ばれ、ユーザーが総括を開く頃には
 * 大半のHUポストフロップ決定が解析済みになっていることを狙う。
 */
export async function prewarmTournamentReview(tournamentId: string, heroUserId: string): Promise<void> {
  const hands = await prisma.hand.findMany({
    where: { tournamentId, seats: { some: { userId: heroUserId } } },
    orderBy: { handNumber: "asc" },
    select: {
      id: true,
      seats: { select: { seatIndex: true, userId: true } },
      actions: { select: { seatIndex: true, street: true, kind: true } },
    },
  });
  for (const h of hands) {
    // ソルバー(HUポストフロップ)が不要なハンドは事前計算をスキップ:
    // 敵vs敵、またはheroがプリフロップでフォールドした(=ポストフロップの意思決定が無い)ハンド。
    const heroSeatIdx = h.seats.find((s) => s.userId === heroUserId)?.seatIndex;
    if (heroSeatIdx === undefined) continue;
    if (h.actions.some((a) => a.seatIndex === heroSeatIdx && a.kind === "fold" && a.street === "preflop")) continue;
    try {
      // 保存済みでsolving行が無ければスキップ(冪等)。
      const saved = await getSavedReviewDecisions(h.id, heroUserId);
      if (saved && [...saved.values()].every((r) => r.outOfScopeReason !== "solving")) {
        // フレッシュ解析でsolvingが出るか軽く確認せず、保存済みがあれば十分とみなす。
        continue;
      }
      await enrichAndSaveReview(h.id, heroUserId);
    } catch (err) {
      console.error(`[review] prewarm failed for hand ${h.id}:`, err);
    }
  }
  // 解析がそろったので、履歴に出すバッジも作り直す。
  await analyzeTournamentForHero(tournamentId, heroUserId, { badgesOnly: true });
}

/** レビュー画面の再生用に、1ハンドの全アクションタイムライン+席+ボード+ブラインドを返す。 */
export async function getHandTimeline(handId: string) {
  const hand = await prisma.hand.findUnique({
    where: { id: handId },
    select: {
      id: true,
      handNumber: true,
      tournamentId: true,
      buttonFixedPos: true,
      levelSmallBlind: true,
      levelBigBlind: true,
      levelAnte: true,
      board: true,
      potTotal: true,
      seats: {
        orderBy: { seatIndex: "asc" as const },
        select: {
          seatIndex: true,
          userId: true,
          startingStack: true,
          holeCards: true,
          isSmallBlind: true,
          isBigBlind: true,
          // ショウダウンで公開された席を記録から判定するのに使う(ポット獲得者は公開して
          // 初めて獲得できる)。卓上でも各自の増減は見えているため、公開してよい情報。
          resultStackDelta: true,
          user: { select: { displayName: true, avatarKey: true } },
        },
      },
      actions: {
        orderBy: { sequenceNumber: "asc" as const },
        select: { sequenceNumber: true, seatIndex: true, street: true, kind: true, toAmount: true, potBefore: true },
      },
    },
  });
  return hand;
}

// ============================================================================
// HUポストフロップ(通常ノード)のCFRソルバー非同期解析
// ============================================================================

/** ソルバースポットのキャッシュ(band|opener|defender|board)。レビュー用。 */
const reviewSpotCache = new Map<string, Promise<GtoPostflopSpotHandle | null>>();
const REVIEW_SPOT_CACHE_MAX = 24;

/**
 * レビュー用ポストフロップスポットの解ハンドルを返す。
 * まず永続DB(GtoSolution)を read-through し、事前計算/過去に解いた結果があれば即座に返す(解き直さない)。
 * 未ヒットのときだけCFRで解き、解けたらDBへ書き戻して次回以降ヒットさせる(GTOタブと同じ方式)。
 * これにより「解析中…」が毎回オンデマンドで数十秒〜数分かかる問題を解消する。
 */
function reviewSpotHandle(band: string, opener: string, defender: string, board: string[]): Promise<GtoPostflopSpotHandle | null> {
  const key = `${band}|${opener}|${defender}|${board.join(",")}`;
  let p = reviewSpotCache.get(key);
  if (!p) {
    if (reviewSpotCache.size >= REVIEW_SPOT_CACHE_MAX) {
      const first = reviewSpotCache.keys().next().value;
      if (first !== undefined) reviewSpotCache.delete(first);
    }
    p = (async () => {
      // 1. 永続DBの事前計算/過去解を読む(read-through)。
      const spotKey = gtoPostflopSpotKey(band, opener, defender, board, "srp");
      const saved = await readGtoPostflopSnapshot(spotKey);
      if (saved) return deserializeGtoPostflopSpot(saved);
      // 2. 未ヒット: オンデマンドで解き、解けたらDBへ書き戻す(次回以降ヒット)。
      const handle = await prepareGtoPostflopSpot({ band, openerPos: opener, defenderPos: defender, board }).catch(() => null);
      if (handle?.snapshot) {
        const snap = handle.snapshot();
        void writeGtoPostflopSnapshot(band, opener, defender, board, snap, "srp");
      }
      return handle;
    })().catch(() => null);
    reviewSpotCache.set(key, p);
  }
  return p;
}

/**
 * ソルバーのクラス別頻度から擬似EVつきGtoActionEVを作る。
 * ソルバーは戦略(頻度)を返しEVは持たないため、頻度→EV損の写像で近似する:
 *   頻度 ≥ 5% → 損0(混合戦略の許容) / 0〜5% → 線形 / 0% → 上限損(ポット比例, 最大3bb)。
 * ※後続でソルバーから反実仮想EVを直接取り出す改善余地あり(コード内TODO)。
 */
function pseudoEvFromFreq(byBucket: Record<string, number>, chosenBucket: string, potBb: number): GtoActionEV[] {
  const cap = Math.min(3, 0.25 * potBb + 0.3);
  const buckets = new Set<string>([...Object.keys(byBucket), chosenBucket]);
  const lossOf = (f: number) => (f >= 0.05 ? 0 : ((0.05 - f) / 0.05) * cap);
  return [...buckets].map((b) => {
    const f = byBucket[b] ?? 0;
    return { bucket: b, frequency: f, evBb: -lossOf(f) };
  });
}

/** DBから ExtractHand を読み込む(analyzeHandと同じ形)。 */
async function loadExtractHand(handId: string): Promise<ExtractHand | null> {
  const hand = await prisma.hand.findUnique({
    where: { id: handId },
    select: { buttonFixedPos: true, levelBigBlind: true, board: true, ...HAND_STAGE_SELECT, ...HAND_INCLUDE },
  });
  if (!hand) return null;
  return {
    buttonFixedPos: hand.buttonFixedPos,
    levelBigBlind: hand.levelBigBlind,
    board: hand.board,
    icmStage: stageOfHand(hand),
    seats: hand.seats.map((s) => ({
      seatIndex: s.seatIndex,
      userId: s.userId,
      startingStack: s.startingStack,
      holeCards: s.holeCards,
    })),
    actions: normalizeCallLikeAggression(
      hand.actions.map((a) => ({
        sequenceNumber: a.sequenceNumber,
        seatIndex: a.seatIndex,
        street: a.street,
        kind: a.kind,
        toAmount: a.toAmount,
        potBefore: a.potBefore,
      })),
    ),
  };
}

/**
 * "solving"マーカーの付いたHUポストフロップ決定をCFRソルバーで解析し、レビューを保存して返す。
 * 数秒〜数十秒かかるため、APIはこれをバックグラウンドで起動し、クライアントはポーリングする。
 */
export async function enrichAndSaveReview(handId: string, heroUserId: string): Promise<ReviewResult | null> {
  const extractHand = await loadExtractHand(handId);
  if (!extractHand) return null;
  const analyzed = analyzeExtractedHand(extractHand, heroUserId);
  if (!analyzed) return null;

  const pending = analyzed.decisions.filter((d) => d.outOfScopeReason === "solving");
  if (pending.length > 0) {
    const srp = detectHandSrp(extractHand);
    const rawBySeq = new Map(extractHeroDecisions(extractHand, heroUserId).map((r) => [r.sequenceNumber, r]));
    for (const d of pending) {
      const raw = rawBySeq.get(d.sequenceNumber);
      const handClass = raw ? handClassLabel(raw.holeCards) : null;
      if (!srp || !raw || !handClass) {
        d.outOfScopeReason = "solver-failed";
        continue;
      }
      try {
        const band = bandOfStack(d.effStackBb + d.potBb / 2);
        const handle = await reviewSpotHandle(band, srp.openerPos, srp.defenderPos, raw.boardSoFar);
        const node = handle?.nodeFor(raw.streetLineBefore);
        if (!node || node.unsupported) {
          d.outOfScopeReason = "solver-failed";
          continue;
        }
        const cell = node.matrix.cells.flat().find((c) => c.label === handClass);
        if (!cell || cell.count === 0) {
          // heroの実ハンドがモデル上のレンジ外(プリフロップが非GTOライン)。
          d.outOfScopeReason = "out-of-range";
          continue;
        }
        // ベットサイズのバケット差はソルバー側の単一サイズへスナップ。
        let chosenBucket = d.actionTaken.bucket;
        if (!(chosenBucket in cell.byBucket) && chosenBucket.startsWith("bet")) {
          const betBuckets = Object.keys(cell.byBucket).filter((b) => b.startsWith("bet"));
          if (betBuckets.length === 1) chosenBucket = betBuckets[0]!;
        }
        const gtoActions = pseudoEvFromFreq(cell.byBucket, chosenBucket, d.potBb);
        const result = classifyDecision({
          gtoActions,
          chosenBucket,
          isPreflop: false,
        });
        if (result) {
          d.gtoActions = gtoActions;
          d.classification = result.classification;
          d.evLossBb = result.evLossBb;
          d.outOfScopeReason = null;
        } else {
          d.outOfScopeReason = "solver-failed";
        }
      } catch (err) {
        console.error("[review] solver enrichment failed:", err);
        d.outOfScopeReason = "solver-failed";
      }
    }
  }

  // ソルバーが埋めた分類にも Notion の評価を効かせてから集計・保存する。
  applyNotionGrades(analyzed.decisions);
  const summary = summarize(analyzed.decisions);
  const result: ReviewResult = { handId, heroUserId, decisions: analyzed.decisions, ...summary };
  await saveReview(result);
  return result;
}

/** 保存済みレビューの決定(seq→分類結果)を読み込む。無ければ null。 */
export async function getSavedReviewDecisions(
  handId: string,
  heroUserId: string,
): Promise<Map<number, { gtoActions: GtoActionEV[] | null; classification: Classification | null; evLossBb: number | null; outOfScopeReason: string | null }> | null> {
  const review = await prisma.handReview.findUnique({
    where: { handId_heroUserId: { handId, heroUserId } },
    include: { decisions: true },
  });
  if (!review) return null;
  const map = new Map<number, { gtoActions: GtoActionEV[] | null; classification: Classification | null; evLossBb: number | null; outOfScopeReason: string | null }>();
  for (const d of review.decisions) {
    map.set(d.sequenceNumber, {
      gtoActions: (d.gtoActions as unknown as GtoActionEV[] | null) ?? null,
      // 以前は「GTO の頻度が低い、損の無い手」にも「!!」を付けて保存していた。普段の判定(最善)に戻して読む。
      classification: d.classification === "artistic" ? "best" : ((d.classification as Classification | null) ?? null),
      evLossBb: d.evLossBb,
      outOfScopeReason: d.outOfScopeReason,
    });
  }
  return map;
}

/**
 * プラチナ限定: 棋譜解析で、相手がマックした(見せなかった)手札も見せる(オーナー確定)。
 * 通常の解析は本人以外の手札を返さないので、ここで全員分を埋める。誰の席でも同じ扱い(相手の種別で分けない)。
 */
export async function revealAllHoleCards(review: TournamentReview): Promise<TournamentReview> {
  const handIds = review.hands.map((h) => h.handId);
  if (handIds.length === 0) return review;
  const seats = await prisma.handSeat.findMany({
    where: { handId: { in: handIds } },
    select: { handId: true, seatIndex: true, holeCards: true },
  });
  const cardsOf = new Map(seats.map((s) => [`${s.handId}:${s.seatIndex}`, s.holeCards]));
  return {
    ...review,
    hands: review.hands.map((h) => ({
      ...h,
      timeline: {
        ...h.timeline,
        seats: h.timeline.seats.map((s) => ({
          ...s,
          holeCards: s.holeCards.length > 0 ? s.holeCards : (cardsOf.get(`${h.handId}:${s.seatIndex}`) ?? []),
        })),
      },
    })),
  };
}
