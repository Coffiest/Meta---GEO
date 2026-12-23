import { computePositionLabels } from "@meta-geo/engine";
import { Prisma } from "@prisma/client";
import { prisma } from "./client.js";
import { computeMttPrizeStructure, SNG_PAYOUTS } from "./bankroll.js";
import { computeRRRatings } from "./rrRating.js";

/** トナメ偏差値でGEO集計をフィルタする範囲。min〜maxのプレイヤーの意思決定だけを集計する。 */
export interface RatingRange {
  min: number;
  max: number;
}

/** 偏差値レンジのフィルタ関数を作る。範囲未指定なら常にtrue。参加0件のユーザーは偏差値50扱い。 */
async function buildRatingFilter(range?: RatingRange): Promise<(userId: string) => boolean> {
  if (!range) return () => true;
  const ratings = await computeRRRatings();
  const byUser = new Map(ratings.map((r) => [r.userId, r.rrRating]));
  return (userId: string) => {
    const rating = byUser.get(userId) ?? 50;
    return rating >= range.min && rating <= range.max;
  };
}

/**
 * GEO DATABASE(GTO Wizard型シーケンシャル・アクションツリー)の集計。
 * ソルバー理論値ではなく、実際にプレイされたハンドの実測データのみを対象にする。
 * プリフロップは各ポジションを順番に辿ってライン(アクション系列)を構築し、
 * ポストフロップは正確な板面(厳密一致)まで指定してその局面の実測頻度を返す。
 */

const RANK_ORDER = "AKQJT98765432";

/**
 * ハンド1件のポジション名(席番号→BTN/SB/BB/UTG...)。固定席オフセットではなく、記録された
 * 実際のブラインド席(isSmallBlind/isBigBlind)から blind基準で決める(卓表示と同一ロジック)。
 * これにより人数が減った卓のハンド(3人=BTN/SB/BB、ヘッズアップ=BTN(SB)/BB等)も正しく命名される。
 */
function positionLabelsForHand(hand: RawHand): Map<number, string> {
  const sbSeat = hand.seats.find((s) => s.isSmallBlind)?.seatIndex ?? null;
  const bbSeat = hand.seats.find((s) => s.isBigBlind)?.seatIndex;
  return computePositionLabels({
    seatIndexes: hand.seats.map((s) => s.seatIndex),
    buttonFixedPos: hand.buttonFixedPos,
    smallBlindSeat: sbSeat,
    // 記録不備でBBフラグが無い場合のみ、慣例位置(ボタンの2つ左)へフォールバック。
    bigBlindSeat: bbSeat ?? (hand.buttonFixedPos + 2) % 6,
    seatCount: 6,
  });
}

export type StackBucket = "0-5" | "5-10" | "10-15" | "15-20" | "20-30" | "30+";
export const STACK_BUCKETS: StackBucket[] = ["0-5", "5-10", "10-15", "15-20", "20-30", "30+"];
/** GEO の絞り込みに使うスタック帯。"all" はスタック帯で絞らない(画面の「全て」。既定)。 */
export type StackFilter = StackBucket | "all";
export const STACK_FILTERS: StackFilter[] = ["all", ...STACK_BUCKETS];

export type BubbleStage = "normal" | "30" | "20" | "10" | "5" | "4" | "3" | "2" | "1" | "finalTable";
export const BUBBLE_STAGES: BubbleStage[] = ["normal", "30", "20", "10", "5", "4", "3", "2", "1", "finalTable"];

// プリフロップのレイズはサイズ帯を細かく分けず、オープンレンジ(2〜5bb)を1つの "raise2-5" に
// まとめる。5bbを超える大きなレイズ(主に3bet/4bet)は "raise5+" として区別する。allInは別。
export type PreflopBucket = "fold" | "call" | "raise2-5" | "raise5+" | "allIn";
export const PREFLOP_BUCKETS: PreflopBucket[] = ["fold", "call", "raise2-5", "raise5+", "allIn"];

/**
 * ポストフロップは「ベットに直面していない(Check/Bet)」局面と「直面している(Fold/Call/Raise)」局面の
 * 両方があり、8色の検証済みパレット内に収めるためFold=青、Check/Call(どちらか一方しかノードに
 * 出現しない)=アクア、を共用スロットとして割り当てる。サイズ帯はプリフロップと違い100-150%と
 * オーバーベットを統合し bet100+ とする(色数を8色の検証結果内に収めるための調整。詳細はplan参照)。
 */
export type PostflopBucket = "fold" | "checkOrCall" | "bet20-40" | "bet40-60" | "bet60-80" | "bet80-100" | "bet100+" | "allIn";
export const POSTFLOP_BUCKETS: PostflopBucket[] = [
  "fold",
  "checkOrCall",
  "bet20-40",
  "bet40-60",
  "bet60-80",
  "bet80-100",
  "bet100+",
  "allIn",
];

export interface LineStep {
  position: string;
  bucket: string;
}

export function stackBucketOf(stackBb: number): StackBucket {
  if (stackBb <= 5) return "0-5";
  if (stackBb <= 10) return "5-10";
  if (stackBb <= 15) return "10-15";
  if (stackBb <= 20) return "15-20";
  if (stackBb <= 30) return "20-30";
  return "30+";
}

/** プリフロップのレイズ額(bb)をバケットへ丸める。fold/call/allInは呼び出し側で先に判定する。
 * オープンレイズ(概ね2〜5bb)は raise2-5 に統合。5bb以上(主に3bet/4bet)は raise5+。 */
export function bucketPreflopRaiseBb(raiseBb: number): PreflopBucket {
  if (raiseBb < 5) return "raise2-5";
  return "raise5+";
}

/** ポストフロップのベット/レイズ額(ポット比%)をバケットへ丸める。fold/checkOrCall/allInは呼び出し側で先に判定する。 */
export function bucketPostflopPct(pct: number): PostflopBucket {
  if (pct < 40) return "bet20-40";
  if (pct < 60) return "bet40-60";
  if (pct < 80) return "bet60-80";
  if (pct < 100) return "bet80-100";
  return "bet100+";
}

/**
 * ジオメトリックサイズ: 残りストリート全てで同じ比率のベットを続ければリバーでちょうど
 * オールインになるサイズ。apps/web/src/components/ActionBar.tsx の computeGeometricToAmount と
 * 同じ式(出典: GTO Wizard "Pot Geometry")。
 */
const STREETS_REMAINING: Record<string, number> = { flop: 3, turn: 2, river: 1 };
function computeGeometricToAmount(params: {
  street: string;
  potTotal: number;
  streetContribution: number;
  behindStack: number;
}): number | null {
  const { street, potTotal, streetContribution, behindStack } = params;
  const streetsRemaining = STREETS_REMAINING[street];
  if (!streetsRemaining || potTotal <= 0 || behindStack <= 0) return null;
  const growthFactor = (potTotal + 2 * behindStack) / potTotal;
  const fraction = 0.5 * (Math.pow(growthFactor, 1 / streetsRemaining) - 1);
  return Math.round(potTotal * fraction) + streetContribution;
}

// 注意: トーナメント情報(gameType/buyIn/entries)はここに含めない。
// 以前は各ハンドに `tournament.entries` をぶら下げて取得していたため、同一トーナメントの
// ハンド数だけ同じ entries 行が転送されていた(100ハンドのトナメなら100回重複)。
// 現在はトーナメント単位で1回だけ取得し(fetchTournamentInfos)、tournamentId でメモリjoinする。
const RAW_HAND_SELECT = {
  id: true,
  tournamentId: true,
  handNumber: true,
  buttonFixedPos: true,
  levelBigBlind: true,
  board: true,
  seats: {
    select: {
      id: true,
      seatIndex: true,
      userId: true,
      startingStack: true,
      holeCards: true,
      wasAway: true,
      excludedFromGeo: true,
      isSmallBlind: true,
      isBigBlind: true,
      user: { select: { isBot: true } },
    },
  },
  actions: {
    orderBy: { sequenceNumber: "asc" as const },
    select: { sequenceNumber: true, seatIndex: true, street: true, kind: true, toAmount: true, potBefore: true },
  },
};

/**
 * 集計テーブル(GeoDecision)経由で読むかどうか。
 *
 * バックフィルが済むまでは旧経路(全履歴リプレイ)のままにしておきたいので、環境変数で切り替える。
 * 有効化は GEO_USE_DECISION_TABLE=1。問題が出たら外すだけで即座に旧経路へ戻せる。
 */
function useDecisionTable(): boolean {
  return process.env["GEO_USE_DECISION_TABLE"] === "1";
}

/** GEO の対象にするハンド。自動の席の決定も含めて全員分を数える(オーナー指示 2026-10-23)。 */
const HUMAN_SEATED = {} as const;

/**
 * 明示的に古い順で固定する。expectedPosition(下記参照)は「最初に一致したハンド」の値を
 * 採用するため、この順序が未指定(DB内部の物理格納順まかせ)だと本番でVACUUM等により
 * 結果が不安定になりうる。createdAt が同値のハンド同士でも順序が決まるよう、
 * カーソルページング(下記 forEachRawHand)の要件も兼ねて id を第2キーに置く。
 */
const RAW_HAND_ORDER = [{ createdAt: "asc" as const }, { id: "asc" as const }];

/**
 * 1回のクエリで読むハンド件数。
 *
 * 以前は該当ハンドを一度に全件メモリへ載せていた。本番のVMは 512MB しかないため、
 * 履歴が1万件規模になった時点で読み込み中にOOMでプロセスごと落ち、Fly側は502を返していた。
 * サーバーが再起動すると進行中の卓(インメモリ)も道連れになるため、GEOを開くだけで
 * 対戦中のプレイヤーが飛ぶという最悪の壊れ方をしていた。
 * ページ単位で読んで捨てれば、履歴が何件になってもメモリ使用量は一定に保てる。
 */
const HAND_PAGE_SIZE = 300;

function fetchHandPage(where: Prisma.HandWhereInput, cursorId: string | null) {
  return prisma.hand.findMany({
    where,
    orderBy: RAW_HAND_ORDER,
    select: RAW_HAND_SELECT,
    take: HAND_PAGE_SIZE,
    ...(cursorId === null ? {} : { cursor: { id: cursorId }, skip: 1 }),
  });
}

type RawHand = Awaited<ReturnType<typeof fetchHandPage>>[number];

/**
 * 条件に合うハンドを古い順に1件ずつ渡す。ページを読み終えるたびに前のページは捨てる。
 *
 * ページ境界の await が自然にイベントループを解放するので、走査中も他のリクエスト
 * (ヘルスチェックや対戦卓のSocket.IO)がさばける。1ページ分のリプレイは同期処理だが、
 * HAND_PAGE_SIZE 件ぶんなので占有時間は数十ms程度に収まる。
 */
async function forEachRawHand(where: Prisma.HandWhereInput, onHand: (hand: RawHand) => void): Promise<void> {
  let cursorId: string | null = null;
  for (;;) {
    const page = await fetchHandPage(where, cursorId);
    if (page.length === 0) return;
    for (const hand of page) onHand(hand);
    if (page.length < HAND_PAGE_SIZE) return;
    cursorId = page[page.length - 1]!.id;
  }
}

/** バブル段階の判定に必要なトーナメント単位の情報(ハンドごとではなくトーナメントごとに1件)。 */
interface TournamentInfo {
  gameType: string;
  buyIn: number;
  entries: { bustedAtHandNumber: number | null }[];
}

const TOURNAMENT_SELECT = {
  id: true,
  gameType: true,
  buyIn: true,
  // userId は集計に使わない(生存者数と延べエントリー数だけを見る)ので取得しない。
  entries: { select: { bustedAtHandNumber: true }, orderBy: { seatIndex: "asc" as const } },
};

function toTournamentMap(rows: { id: string; gameType: string; buyIn: number; entries: { bustedAtHandNumber: number | null }[] }[]) {
  return new Map<string, TournamentInfo>(
    rows.map((t) => [t.id, { gameType: t.gameType, buyIn: t.buyIn, entries: t.entries }]),
  );
}

/**
 * 指定の板面を含むハンドだけを取得する(ポストフロップ用)。
 *
 * `hasEvery` は「その配列の全要素を含む」であって順序も位置も保証しないため、これは
 * 候補を絞る粗いフィルタとして使い、街ごとの厳密一致(board.slice(0,n)の完全一致)は
 * 呼び出し側で確認する。それでも、指定フロップに無関係なハンドの大半をDB側で落とせる。
 */
function boardWhere(board: string[]): Prisma.HandWhereInput {
  return { ...HUMAN_SEATED, board: { hasEvery: board } };
}

/** 指定IDのトーナメント情報だけを取得する(板面で絞り込んだ少数のハンド用)。 */
async function fetchTournamentInfos(ids: string[]): Promise<Map<string, TournamentInfo>> {
  if (ids.length === 0) return new Map();
  const rows = await prisma.tournament.findMany({ where: { id: { in: ids } }, select: TOURNAMENT_SELECT });
  return toTournamentMap(rows);
}

/**
 * トーナメント情報だけはメモ化する。
 *
 * ハンド本体と違い、トーナメントは「1トナメ1行 + 参加者の bustedAtHandNumber だけ」なので
 * 全件持っても数百KB規模に収まる。一方でバブル段階の判定に全ハンドで参照されるため、
 * ここをページごとに引き直すとDB往復が跳ねる。メモリが問題になるのはハンド側だけ。
 */
const TOURNAMENTS_TTL_MS = 60_000;
let tournamentsCache: { at: number; data: Map<string, TournamentInfo> } | null = null;
/** 再構築中のPromise。同時アクセスで多重に走るのを防ぐ(single-flight)。 */
let tournamentsInFlight: Promise<Map<string, TournamentInfo>> | null = null;
// テスト(vitest)は1プロセス内でDBを繰り返しseed→集計するため、キャッシュがstaleになり結果が壊れる。
// テスト時はキャッシュを無効化し、常に最新を取得する(本番はTTLで有効)。
const TOURNAMENTS_CACHE_ENABLED = !process.env["VITEST"];

async function loadAllTournaments(): Promise<Map<string, TournamentInfo>> {
  return toTournamentMap(await prisma.tournament.findMany({ select: TOURNAMENT_SELECT }));
}

/** バブル段階の判定に使うトーナメント情報を返す(TTL付きメモ化)。 */
async function fetchAllTournaments(): Promise<Map<string, TournamentInfo>> {
  if (!TOURNAMENTS_CACHE_ENABLED) return loadAllTournaments();

  const cached = tournamentsCache;
  if (cached && Date.now() - cached.at < TOURNAMENTS_TTL_MS) return cached.data;

  if (!tournamentsInFlight) {
    tournamentsInFlight = loadAllTournaments()
      .then((data) => {
        tournamentsCache = { at: Date.now(), data };
        return data;
      })
      .finally(() => {
        tournamentsInFlight = null;
      });
  }
  // 古い値があるなら待たずに返す(裏で更新中)。無ければ完成を待つ。
  return cached ? cached.data : tournamentsInFlight;
}

/** キャッシュを明示的に破棄する(直近のプレイ/管理者の除外操作を即時反映したい場合)。 */
export function clearRawHandsCache(): void {
  tournamentsCache = null;
}

/** そのハンド時点で生存していた参加者数(バスト済みでない人数)を数える。 */
function aliveCountAtHand(entries: { bustedAtHandNumber: number | null }[], handNumber: number): number {
  return entries.filter((e) => e.bustedAtHandNumber === null || e.bustedAtHandNumber >= handNumber).length;
}

/**
 * ハンド単位でバブル段階を判定する(SNG/MTTとも「インマネまでの残り人数」基準)。
 * トーナメント情報が引けないハンド(データ不整合)は "normal" 扱いにして集計から落とさない。
 */
function computeBubbleStage(hand: RawHand, tournaments: Map<string, TournamentInfo>): BubbleStage {
  const info = tournaments.get(hand.tournamentId);
  if (!info) return "normal";
  const { gameType, buyIn, entries } = info;
  // フレンド対戦には賞金が無いので、バブル(インマネまでの距離)の段階は無い。
  if (gameType === "private") return "normal";
  const alive = aliveCountAtHand(entries, hand.handNumber);
  const paidPlaces = gameType === "sng" ? SNG_PAYOUTS.length : computeMttPrizeStructure(entries.length, buyIn).places.length;
  const remainingUntilMoney = Math.max(0, alive - paidPlaces);

  if (gameType === "mtt" && alive <= 6) return "finalTable";
  if (remainingUntilMoney >= 25 && remainingUntilMoney <= 40) return "30";
  if (remainingUntilMoney >= 15 && remainingUntilMoney < 25) return "20";
  if (remainingUntilMoney >= 7 && remainingUntilMoney < 15) return "10";
  if (remainingUntilMoney === 5) return "5";
  if (remainingUntilMoney === 4) return "4";
  if (remainingUntilMoney === 3) return "3";
  if (remainingUntilMoney === 2) return "2";
  if (remainingUntilMoney === 1) return "1";
  return "normal";
}

function bubbleStageMatches(handStage: BubbleStage, requested: BubbleStage): boolean {
  return requested === "normal" || handStage === requested;
}

/** "10h" → "T" のようにランク1文字へ正規化する。 */
function rankChar(card: string): string {
  const rank = card.slice(0, -1);
  return rank === "10" ? "T" : rank;
}

function classify(cards: string[]): { row: number; col: number } | null {
  if (cards.length !== 2) return null;
  const r1 = RANK_ORDER.indexOf(rankChar(cards[0]!));
  const r2 = RANK_ORDER.indexOf(rankChar(cards[1]!));
  if (r1 === -1 || r2 === -1) return null;
  const suited = cards[0]!.slice(-1) === cards[1]!.slice(-1);
  const hi = Math.min(r1, r2);
  const lo = Math.max(r1, r2);
  if (hi === lo) return { row: hi, col: lo };
  return suited ? { row: hi, col: lo } : { row: lo, col: hi };
}

export function cellLabel(row: number, col: number): string {
  const a = RANK_ORDER[Math.min(row, col)]!;
  const b = RANK_ORDER[Math.max(row, col)]!;
  if (row === col) return `${a}${a}`;
  return row < col ? `${a}${b}s` : `${a}${b}o`;
}

interface ReplayedDecision {
  position: string;
  seatIndex: number;
  bucket: string;
  stackBb: number;
  isGeometric: boolean;
  holeCards: string[];
  /** そのアクションが集計対象か(離席中・偏差値レンジ外の席はfalse。ポジション順の整合性のため
   * シーケンス自体には含める。詳細はreplayPreflopDecisionsのコメント参照)。 */
  isCounted: boolean;
  /** 元アクションのsequenceNumber(棋譜解析からGEOノードを引く際、対象決定を特定するのに使う)。 */
  sequenceNumber: number;
}

/**
 * ハンド1件のプリフロップ意思決定を、座席→ポジション変換・スタック深度(bb)算出・
 * bb倍率バケット分類までまとめて時系列に並べる。ブラインド(postBlind/postAnte)は除外する。
 *
 * 集計対象外の席(離席中など)のアクションも(isCounted: falseとして)シーケンスに含める。
 * 対象席だけを間引くと、シーケンスのインデックスと実際のポジション順がズレてしまい、
 * 例えば「line=[]の次の意思決定」が本来UTGであるべきなのに、たまたま最初の対象席の
 * ポジション(例: BB)にすり替わってしまう。集計(サンプル数・options)はisCountedで絞る。
 */
function replayPreflopDecisions(hand: RawHand, countedSeats: Map<number, string[]>): ReplayedDecision[] {
  const positionLabels = positionLabelsForHand(hand);
  const bigBlind = hand.levelBigBlind;
  const startingStackBySeat = new Map(hand.seats.map((s) => [s.seatIndex, s.startingStack]));
  // アンティはストリート外拠出、ブラインドはストリート内拠出(後続アクションのtoAmount=ストリート
  // 累計に含まれる)。混ぜて1つのマップで持つと、アクションのtoAmountで上書きした時にアンティ分が
  // 消えたり、ブラインド分が二重計上されたりするため、分けて追跡する。
  const anteContribution = new Map<number, number>();
  const streetContribution = new Map<number, number>();

  const decisions: ReplayedDecision[] = [];

  for (const action of hand.actions) {
    if (action.street !== "preflop") break;
    if (action.kind === "postAnte") {
      anteContribution.set(action.seatIndex, (anteContribution.get(action.seatIndex) ?? 0) + (action.toAmount ?? 0));
      continue;
    }
    if (action.kind === "postBlind") {
      streetContribution.set(action.seatIndex, (streetContribution.get(action.seatIndex) ?? 0) + (action.toAmount ?? 0));
      continue;
    }

    const priorStreet = streetContribution.get(action.seatIndex) ?? 0;
    const priorTotal = priorStreet + (anteContribution.get(action.seatIndex) ?? 0);
    const startingStack = startingStackBySeat.get(action.seatIndex) ?? 0;
    const stackBeforeAction = startingStack - priorTotal;
    const stackBb = bigBlind > 0 ? stackBeforeAction / bigBlind : 0;

    const position = positionLabels.get(action.seatIndex) ?? "";
    const toAmount = action.toAmount ?? priorStreet;
    const maxPossible = priorStreet + stackBeforeAction;
    const isAllIn = action.kind === "allIn" || toAmount >= maxPossible;

    let bucket: PreflopBucket;
    if (action.kind === "fold") bucket = "fold";
    else if (isAllIn) bucket = "allIn";
    else if (action.kind === "call") bucket = "call";
    else bucket = bucketPreflopRaiseBb(toAmount / bigBlind);

    decisions.push({
      position,
      seatIndex: action.seatIndex,
      bucket,
      stackBb,
      isGeometric: false,
      holeCards: countedSeats.get(action.seatIndex) ?? [],
      isCounted: countedSeats.has(action.seatIndex),
      sequenceNumber: action.sequenceNumber,
    });

    // toAmountはそのストリート内の累計拠出額そのもの(handEngine.commit()と同じ意味論)。
    if (action.toAmount !== null) {
      streetContribution.set(action.seatIndex, action.toAmount);
    }
  }

  return decisions;
}

/**
 * ノードのポジション名を決める。
 *
 * 卓の人数で絞っていれば、そのノードの意思決定はすべて同じポジションになる。人数を絞らないと
 * 6人卓のHJ・5人卓のCO・4人卓のBTNが同じライン("UTG:fold")に合流するため、複数の名前が
 * 混ざる。どれを出すかは「最も件数の多いもの」で決め、同数なら名前順で固定する。
 * 件数を見ずに先頭を採ると、集計順やDBの実行計画が変わるだけで表示名が変わってしまう。
 */
function dominantPosition(counts: ReadonlyMap<string, number>): string | null {
  let best: string | null = null;
  let bestCount = -1;
  for (const [position, count] of [...counts].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (count > bestCount) {
      best = position;
      bestCount = count;
    }
  }
  return best;
}

/** 統合(全人数)のときの、統合後の席名の行動順。 */
const MERGED_ORDER: Record<string, string[]> = {
  preflop: ["UTG", "HJ", "CO", "BTN", "SB", "BB", "BTN(SB)"],
  postflop: ["SB", "BB", "UTG", "HJ", "CO", "BTN", "BTN(SB)"],
};

/**
 * ノードのポジション名を決める。人数を1つに絞っているときは多数決(dominantPosition)。
 * 全人数をまとめているときは、行動順で最も早い席にする。同じラインの次に動く人は、6人卓なら UTG、
 * 4人卓なら CO … と人数で違い、多数決では少人数の卓が多いだけでルートが CO や BTN になってしまう。
 * ラインに出ていない席のうち行動順で最も早い人が、本当に「次に動く人」。
 */
function choosePosition(counts: ReadonlyMap<string, number>, street: string, merged: boolean): string | null {
  if (merged) {
    const order = MERGED_ORDER[street === "preflop" ? "preflop" : "postflop"]!;
    for (const p of order) if ((counts.get(p) ?? 0) > 0) return p;
  }
  return dominantPosition(counts);
}

function linesMatch(actual: ReplayedDecision[], requested: LineStep[]): boolean {
  if (actual.length < requested.length) return false;
  for (let i = 0; i < requested.length; i++) {
    if (actual[i]!.position !== requested[i]!.position || actual[i]!.bucket !== requested[i]!.bucket) return false;
  }
  return true;
}

export interface ActionOption {
  bucket: string;
  count: number;
  frequency: number;
  geometricRatio: number;
}

export interface TreeNode {
  /** 次に手番が来るポジション。ラインがハンド終端(全員フォールド確定等)に達した場合はnull。 */
  position: string | null;
  sampleSize: number;
  options: ActionOption[];
}

export interface HandClassCell {
  label: string;
  count: number;
  byBucket: Record<string, number>;
}

export interface HandClassMatrixResult {
  cells: HandClassCell[][];
  totalSamples: number;
}

function emptyMatrix(): HandClassCell[][] {
  return Array.from({ length: 13 }, (_, row) =>
    Array.from({ length: 13 }, (_, col) => ({ label: cellLabel(row, col), count: 0, byBucket: {} })),
  );
}

/**
 * `expectedPosition` は、実際に一致したハンドの生シーケンス(bot含む)から得られる「本来この
 * インデックスに来るはずのポジション」。人間分の集計結果(filtered)が0件でも、正しいポジション名で
 * 「サンプルなし」を表示できるようにするための値(サンプルがあればfiltered[0]の値と一致するはず)。
 */
function buildNodeFromDecisions(
  nextDecisions: ReplayedDecision[],
  stackBucket: StackFilter,
  expectedPosition: string | null,
  pick: (counts: ReadonlyMap<string, number>) => string | null = dominantPosition,
): { node: TreeNode; matrix: HandClassMatrixResult } {
  const inBucket = stackBucket === "all" ? nextDecisions : nextDecisions.filter((d) => stackBucketOf(d.stackBb) === stackBucket);

  // ノードは1つのポジションだけを集計する。
  //
  // 人数を揃えてもアクション順が1通りとは限らない。デッドボタン方式では、着席が飛び飛びに
  // なるとSBやボタンの席が空き、残った人が1つ後ろの名前になる。例えば4人卓には
  // 「UTG→BTN→SB→BB」と「UTG→CO→BTN→BB」(SBデッド)の2通りがあり、"UTG:fold" という
  // 同じラインの次が、前者ではBTN・後者ではCOになる。これを1つのノードにまとめると、
  // 別々のスポットの頻度が混ざった数字になってしまう。多い方のポジションに揃える。
  const positionsInBucket = new Map<string, number>();
  for (const d of inBucket) positionsInBucket.set(d.position, (positionsInBucket.get(d.position) ?? 0) + 1);
  const nodePosition = pick(positionsInBucket) ?? expectedPosition ?? null;
  const filtered = nodePosition === null ? inBucket : inBucket.filter((d) => d.position === nodePosition);

  const tally = new Map<string, { count: number; geometricCount: number }>();
  const cells = emptyMatrix();
  let totalSamples = 0;

  for (const d of filtered) {
    const entry = tally.get(d.bucket) ?? { count: 0, geometricCount: 0 };
    entry.count++;
    if (d.isGeometric) entry.geometricCount++;
    tally.set(d.bucket, entry);
    totalSamples++;

    const coords = classify(d.holeCards);
    if (coords) {
      const cell = cells[coords.row]![coords.col]!;
      cell.count++;
      cell.byBucket[d.bucket] = (cell.byBucket[d.bucket] ?? 0) + 1;
    }
  }

  const options: ActionOption[] = [...tally.entries()].map(([bucket, { count, geometricCount }]) => ({
    bucket,
    count,
    frequency: totalSamples > 0 ? count / totalSamples : 0,
    geometricRatio: count > 0 ? geometricCount / count : 0,
  }));

  return { node: { position: nodePosition, sampleSize: totalSamples, options }, matrix: { cells, totalSamples } };
}

/**
 * プリフロップのツリーノードを取得する。`line` の通りに実際にプレイされたハンドを絞り込み、
 * 次のポジションの意思決定を、指定スタック帯のものだけ集計して返す。
 */
export async function getPreflopNode(params: {
  stackBucket: StackFilter;
  bubbleStage: BubbleStage;
  line: LineStep[];
  ratingRange?: RatingRange | undefined;
  /** 卓の参加人数(2〜6)で絞り込む。未指定なら全人数のハンドを対象にする。 */
  playerCount?: number | undefined;
}): Promise<{ node: TreeNode; matrix: HandClassMatrixResult }> {
  params = { ...params, line: normalizeLine(params.line, "preflop", params.playerCount) };
  if (useDecisionTable()) {
    return nodeFromDecisionTable({
      street: "preflop",
      lineKey: lineKeyOf(params.line),
      boardKey: "",
      preflopKey: null,
      stackBucket: params.stackBucket,
      bubbleStage: params.bubbleStage,
      playerCount: params.playerCount,
      ratingRange: params.ratingRange,
    });
  }

  const [tournaments, ratingOk] = await Promise.all([fetchAllTournaments(), buildRatingFilter(params.ratingRange)]);
  const nextDecisions: ReplayedDecision[] = [];
  const positionCounts = new Map<string, number>();

  await forEachRawHand(HUMAN_SEATED, (hand) => {
    if (params.playerCount !== undefined && hand.seats.length !== params.playerCount) return;
    if (!bubbleStageMatches(computeBubbleStage(hand, tournaments), params.bubbleStage)) return;
    // 自動の席も含めて集計する。離席中(wasAway)・管理者が除外(論理削除)した席・
    // 偏差値レンジ外のプレイヤーはGEO集計から除外する(BOT席はライン順の整合のためシーケンスには残す)。
    const countedSeats = new Map(
      hand.seats
        .filter((s) => !s.wasAway && !s.excludedFromGeo && ratingOk(s.userId))
        .map((s) => [s.seatIndex, s.holeCards]),
    );
    if (countedSeats.size === 0) return;

    const decisions = normalizeReplayed(replayPreflopDecisions(hand, countedSeats), hand.seats.length, () => "preflop");
    const line = params.playerCount === undefined ? lineForCount(params.line, hand.seats.length, "preflop") : params.line;
    if (!line || !linesMatch(decisions, line)) return;
    const next = decisions[line.length];
    if (!next) return;
    // ポジション名は多数決で決める(dominantPosition)。1件目を採ると、データに異常のある
    // ハンドが先頭に1件混ざっただけで正しい大多数の結果が塗り替えられてしまう。
    // 集計テーブル経路も同じ規則にしてあり、両経路の表示名が一致する。
    positionCounts.set(next.position, (positionCounts.get(next.position) ?? 0) + 1);
    if (next.isCounted) nextDecisions.push(next);
  });

  const pick = (c: ReadonlyMap<string, number>) => choosePosition(c, "preflop", params.playerCount === undefined);
  return buildNodeFromDecisions(nextDecisions, params.stackBucket, pick(positionCounts), pick);
}

interface ReplayedPostflopDecision extends ReplayedDecision {
  street: string;
}

/**
 * ハンド1件のポストフロップ意思決定(フォールドせず残った座席のみ、ポジション順)を、
 * 街ごとにベットサイズ(ポット%)バケット分類まで含めて時系列に並べる。
 */
function replayPostflopDecisions(
  hand: RawHand,
  countedSeats: Map<number, string[]>,
  foldedSeats: Set<number>,
): ReplayedPostflopDecision[] {
  const positionLabels = positionLabelsForHand(hand);
  const bigBlind = hand.levelBigBlind;
  const startingStackBySeat = new Map(hand.seats.map((s) => [s.seatIndex, s.startingStack]));
  const handContribution = new Map<number, number>();
  const streetContribution = new Map<number, number>();
  let currentStreet = "preflop";

  const decisions: ReplayedPostflopDecision[] = [];

  for (const action of hand.actions) {
    if (action.street !== currentStreet) {
      // ストリート切り替え: streetContributionをhandContributionへ繰り込みリセット
      for (const [seatIndex, amt] of streetContribution) {
        handContribution.set(seatIndex, (handContribution.get(seatIndex) ?? 0) + amt);
      }
      streetContribution.clear();
      currentStreet = action.street;
    }

    if (action.kind === "postAnte") {
      // アンティはストリート外拠出なのでhandContributionへ直接足す。
      handContribution.set(action.seatIndex, (handContribution.get(action.seatIndex) ?? 0) + (action.toAmount ?? 0));
      continue;
    }
    if (action.kind === "postBlind") {
      // ブラインドはプリフロップのストリート内拠出。後続アクションのtoAmount(ストリート累計)に
      // 含まれるため、handContributionへ直接足すとストリート切替時の繰り込みと二重計上になる。
      streetContribution.set(action.seatIndex, (streetContribution.get(action.seatIndex) ?? 0) + (action.toAmount ?? 0));
      continue;
    }

    // このアクション自体がfoldかどうかで「まだ生きていたか」の判定が変わるため、
    // foldedSeatsへの追加は判定・記録の後に行う(そうしないとfold自体が記録されなくなる)。
    const wasAlreadyFolded = foldedSeats.has(action.seatIndex);

    // 集計対象外の席も(isCounted: falseとして)シーケンスに含める。理由はreplayPreflopDecisionsのコメント参照
    // (人間だけを間引くとポジション順とシーケンスのインデックスがズレるため)。
    if (currentStreet !== "preflop" && !wasAlreadyFolded) {
      const priorStreetContribution = streetContribution.get(action.seatIndex) ?? 0;
      const priorHandContribution = handContribution.get(action.seatIndex) ?? 0;
      const startingStack = startingStackBySeat.get(action.seatIndex) ?? 0;
      const behindStack = startingStack - priorHandContribution - priorStreetContribution;

      const position = positionLabels.get(action.seatIndex) ?? "";
      const potBefore = action.potBefore;
      const toAmount = action.toAmount ?? priorStreetContribution;
      const maxPossible = priorStreetContribution + behindStack;
      const isAllIn = action.kind === "allIn" || (behindStack > 0 && toAmount >= maxPossible);
      const betAmount = toAmount - priorStreetContribution;

      let bucket: PostflopBucket;
      if (action.kind === "fold") bucket = "fold";
      else if (isAllIn) bucket = "allIn";
      else if (action.kind === "check" || action.kind === "call") bucket = "checkOrCall";
      else {
        const pct = potBefore > 0 ? (betAmount / potBefore) * 100 : 0;
        bucket = bucketPostflopPct(pct);
      }

      const geoTarget = computeGeometricToAmount({
        street: currentStreet,
        potTotal: potBefore,
        streetContribution: priorStreetContribution,
        behindStack,
      });
      const isGeometric =
        bucket !== "checkOrCall" &&
        bucket !== "fold" &&
        geoTarget !== null &&
        Math.abs(toAmount - geoTarget) <= Math.max(1, geoTarget * 0.15);

      decisions.push({
        position,
        seatIndex: action.seatIndex,
        bucket,
        stackBb: bigBlind > 0 ? behindStack / bigBlind : 0,
        isGeometric,
        holeCards: countedSeats.get(action.seatIndex) ?? [],
        isCounted: countedSeats.has(action.seatIndex),
        sequenceNumber: action.sequenceNumber,
        street: currentStreet,
      });
    }

    if (action.kind === "fold") {
      foldedSeats.add(action.seatIndex);
    }

    // toAmountはそのストリート内の累計拠出額そのもの(handEngine.commit()と同じ意味論)。
    if (action.toAmount !== null) {
      streetContribution.set(action.seatIndex, action.toAmount);
    }
  }

  return decisions;
}

/**
 * ポストフロップのツリーノードを取得する。プリフロップのライン+正確なボード(厳密一致)+
 * そのストリート内のライン、まで絞り込んだ上で次の意思決定を集計する。
 */
export async function getPostflopNode(params: {
  stackBucket: StackFilter;
  bubbleStage: BubbleStage;
  preflopLine: LineStep[];
  board: string[];
  street: "flop" | "turn" | "river";
  postflopLine: LineStep[];
  ratingRange?: RatingRange | undefined;
  /** 卓の参加人数(2〜6)で絞り込む。未指定なら全人数のハンドを対象にする。 */
  playerCount?: number | undefined;
}): Promise<{ node: TreeNode; matrix: HandClassMatrixResult }> {
  const boardLenForStreet: Record<string, number> = { flop: 3, turn: 4, river: 5 };
  const requiredBoardLen = boardLenForStreet[params.street]!;
  if (params.board.length !== requiredBoardLen) {
    throw new Error(`board must have exactly ${requiredBoardLen} cards for street ${params.street}`);
  }
  params = {
    ...params,
    preflopLine: normalizeLine(params.preflopLine, "preflop", params.playerCount),
    postflopLine: normalizeLine(params.postflopLine, params.street, params.playerCount),
  };

  if (useDecisionTable()) {
    return nodeFromDecisionTable({
      street: params.street,
      lineKey: lineKeyOf(params.postflopLine),
      boardKey: params.board.join(","),
      preflopKey: lineKeyOf(params.preflopLine),
      stackBucket: params.stackBucket,
      bubbleStage: params.bubbleStage,
      playerCount: params.playerCount,
      ratingRange: params.ratingRange,
    });
  }

  // 板面の絞り込みはDB側で行う。指定フロップに一致するハンドは全履歴のごく一部(多くはゼロ件)
  // なのに、以前は全ハンドを読み出してからJSで捨てていた。ここが効くとポストフロップは
  // 履歴の総量にほとんど依存しなくなる。
  const [tournaments, ratingOk] = await Promise.all([fetchAllTournaments(), buildRatingFilter(params.ratingRange)]);
  const nextDecisions: ReplayedPostflopDecision[] = [];
  const positionCounts = new Map<string, number>();

  await forEachRawHand(boardWhere(params.board), (hand) => {
    if (params.playerCount !== undefined && hand.seats.length !== params.playerCount) return;
    if (!bubbleStageMatches(computeBubbleStage(hand, tournaments), params.bubbleStage)) return;
    if (hand.board.length < requiredBoardLen) return;
    // hasEvery は順序を保証しないため、街ごとの厳密一致はここで確認する。
    if (hand.board.slice(0, requiredBoardLen).join(",") !== params.board.join(",")) return;

    // 自動の席も含めて集計する。離席中(wasAway)・管理者が除外(論理削除)した席・
    // 偏差値レンジ外のプレイヤーはGEO集計から除外する(BOT席はライン順の整合のためシーケンスには残す)。
    const countedSeats = new Map(
      hand.seats
        .filter((s) => !s.wasAway && !s.excludedFromGeo && ratingOk(s.userId))
        .map((s) => [s.seatIndex, s.holeCards]),
    );
    if (countedSeats.size === 0) return;

    const n = hand.seats.length;
    const preflopDecisions = normalizeReplayed(replayPreflopDecisions(hand, countedSeats), n, () => "preflop");
    const preflopLine = params.playerCount === undefined ? lineForCount(params.preflopLine, n, "preflop") : params.preflopLine;
    if (!preflopLine || !linesMatch(preflopDecisions, preflopLine)) return;

    // フォールド済み座席は「実際のハンドで起きた全プリフロップフォールド」を対象にする
    // (要求ラインの範囲内だけではない。ライン一致判定と実際のゲーム進行は別物)。
    const foldedSeats = new Set(preflopDecisions.filter((d) => d.bucket === "fold").map((d) => d.seatIndex));
    const allPostflop = normalizeReplayed(replayPostflopDecisions(hand, countedSeats, foldedSeats), n, (d) => d.street);
    const streetDecisions = allPostflop.filter((d) => d.street === params.street);
    if (!linesMatch(streetDecisions, params.postflopLine)) return;

    const next = streetDecisions[params.postflopLine.length];
    if (!next) return;
    // getPreflopNodeと同じく多数決で決める。
    positionCounts.set(next.position, (positionCounts.get(next.position) ?? 0) + 1);
    if (next.isCounted) nextDecisions.push(next);
  });

  const pick = (c: ReadonlyMap<string, number>) => choosePosition(c, params.street, params.playerCount === undefined);
  return buildNodeFromDecisions(nextDecisions, params.stackBucket, pick(positionCounts), pick);
}

// ============================================================================
// 棋譜解析(局後検討)からGEO母集団ノードを引く
// ============================================================================

/** 棋譜解析の1決定に対応するGEO母集団ノード(母集団のアクション頻度+169レンジ表)。 */
export interface GeoReviewNode {
  position: string | null;
  sampleSize: number;
  options: ActionOption[];
  matrix: HandClassMatrixResult;
}

/**
 * 棋譜解析の1つの意思決定(handId + そのアクションのsequenceNumber + street)に対応する、
 * GEO母集団の同一スポットのノードを返す。
 *
 * ライン復元は「対象ハンド自身を geoTree と同じ関数(replay*Decisions + positionLabelsForHand)で
 * リプレイし、対象決定の直前までを line として切り出す」ことで行う。これにより、集計側
 * (getPreflopNode/getPostflopNode)の母集団ハンドと同一のブラインド基準ポジション命名・
 * バケット分類が保証され、ライン一致がぶれない。
 *
 * ICM段階は "normal"(=全段階を集計)で引き、人数は対象ハンドと同数に絞る(スポットの
 * ストラテジー的同一性を保つ)。母集団に対象ハンド自身が1件含まれるが、数千規模の集計では無視できる。
 */
export async function getGeoNodeForReviewSpot(params: {
  handId: string;
  sequenceNumber: number;
  street: string;
  /** 集計する卓の人数。未指定なら対象ハンドの席数に一致させる。 */
  playerCount?: number;
}): Promise<GeoReviewNode | null> {
  const hand = await prisma.hand.findUnique({ where: { id: params.handId }, select: RAW_HAND_SELECT });
  if (!hand) return null;

  // holeCardsはライン一致に不要。全席を counted に入れて、全アクションの position/bucket 系列を得る。
  const allSeats = new Map(hand.seats.map((s) => [s.seatIndex, s.holeCards]));
  const preflop = replayPreflopDecisions(hand, allSeats);
  const playerCount = params.playerCount ?? hand.seats.length;

  if (params.street === "preflop") {
    const idx = preflop.findIndex((d) => d.sequenceNumber === params.sequenceNumber);
    if (idx < 0) return null;
    const target = preflop[idx]!;
    const line: LineStep[] = preflop.slice(0, idx).map((d) => ({ position: d.position, bucket: d.bucket }));
    const { node, matrix } = await getPreflopNode({
      stackBucket: stackBucketOf(target.stackBb),
      bubbleStage: "normal",
      line,
      playerCount,
    });
    return { position: node.position, sampleSize: node.sampleSize, options: node.options, matrix };
  }

  const boardLenForStreet: Record<string, number> = { flop: 3, turn: 4, river: 5 };
  const requiredLen = boardLenForStreet[params.street];
  if (!requiredLen || hand.board.length < requiredLen) return null;

  const preflopLine: LineStep[] = preflop.map((d) => ({ position: d.position, bucket: d.bucket }));
  const foldedSeats = new Set(preflop.filter((d) => d.bucket === "fold").map((d) => d.seatIndex));
  const postflop = replayPostflopDecisions(hand, allSeats, foldedSeats);
  const streetDecisions = postflop.filter((d) => d.street === params.street);
  const idx = streetDecisions.findIndex((d) => d.sequenceNumber === params.sequenceNumber);
  if (idx < 0) return null;
  const target = streetDecisions[idx]!;
  const postflopLine: LineStep[] = streetDecisions.slice(0, idx).map((d) => ({ position: d.position, bucket: d.bucket }));

  const { node, matrix } = await getPostflopNode({
    stackBucket: stackBucketOf(target.stackBb),
    bubbleStage: "normal",
    preflopLine,
    board: hand.board.slice(0, requiredLen),
    street: params.street as "flop" | "turn" | "river",
    postflopLine,
    playerCount,
  });
  return { position: node.position, sampleSize: node.sampleSize, options: node.options, matrix };
}

/** 棋譜解析の、見比べる相手の直前の行動。 */
export interface GeoReviewOpponent {
  position: string;
  street: string;
  bucket: string;
  matrix: HandClassMatrixResult;
}

/**
 * 対象の決定と見比べる相手を1人選ぶ(純関数)。まだ降りていない相手のうち、今の街で最後にベット・レイズした人 →
 * 今の街で最後に行動した人 → 前の街、の順。まだ誰も行動していなければ null。
 */
export function pickReviewOpponent<T extends { sequenceNumber: number; seatIndex: number; street: string; bucket: string }>(
  decisions: readonly T[],
  targetSequence: number,
): T | null {
  const target = decisions.find((d) => d.sequenceNumber === targetSequence);
  if (!target) return null;
  const before = decisions.filter((d) => d.sequenceNumber < targetSequence);
  const folded = new Set(before.filter((d) => d.bucket === "fold").map((d) => d.seatIndex));
  const live = before.filter((d) => d.seatIndex !== target.seatIndex && !folded.has(d.seatIndex));
  const streets = ["preflop", "flop", "turn", "river"];
  for (const street of streets.slice(0, streets.indexOf(target.street) + 1).reverse()) {
    const here = live.filter((d) => d.street === street);
    const hit = here.filter((d) => d.bucket !== "call" && d.bucket !== "checkOrCall").pop() ?? here.pop();
    if (hit) return hit;
  }
  return null;
}

/** 対象の決定と見比べる相手の、直前の行動の場面の集計。相手がまだ行動していない・集計が無いときは null。 */
export async function getGeoOpponentForReviewSpot(params: {
  handId: string;
  sequenceNumber: number;
  playerCount?: number;
}): Promise<GeoReviewOpponent | null> {
  const hand = await prisma.hand.findUnique({ where: { id: params.handId }, select: RAW_HAND_SELECT });
  if (!hand) return null;
  const allSeats = new Map(hand.seats.map((s) => [s.seatIndex, s.holeCards]));
  const preflop = replayPreflopDecisions(hand, allSeats);
  const foldedSeats = new Set(preflop.filter((d) => d.bucket === "fold").map((d) => d.seatIndex));
  const decisions = [...preflop.map((d) => ({ ...d, street: "preflop" })), ...replayPostflopDecisions(hand, allSeats, foldedSeats)];
  const hit = pickReviewOpponent(decisions, params.sequenceNumber);
  if (!hit) return null;
  const node = await getGeoNodeForReviewSpot({ ...params, sequenceNumber: hit.sequenceNumber, street: hit.street });
  if (!node || node.sampleSize === 0) return null;
  return { position: node.position ?? hit.position, street: hit.street, bucket: hit.bucket, matrix: node.matrix };
}

// ---------------------------------------------------------------------------
// GeoDecision(集計テーブル)の行生成
//
// GEOのノードを開くたびに全履歴をリプレイするのをやめ、ハンド記録時に「1意思決定 = 1行」へ
// 展開しておく。ここで作る行の意味論は、既存のリプレイ経路(getPreflopNode/getPostflopNode)と
// 完全に一致していなければならない。両者の一致は packages/db/test/geoDecision.test.ts で検証する。
// ---------------------------------------------------------------------------

/** 街ごとに、板面として意味を持つカード枚数。 */
const BOARD_LEN_FOR_STREET: Record<string, number> = { flop: 3, turn: 4, river: 5 };

/** ライン系列を1本のキー文字列にする。要求ラインと突き合わせるための正規形。 */
export function lineKeyOf(line: { position: string; bucket: string }[]): string {
  return line.map((s) => `${s.position}:${s.bucket}`).join("|");
}

/** GeoDecision に書き込む1行(idはDB側で採番するため持たない)。 */
export interface GeoDecisionRow {
  handId: string;
  handSeatId: string;
  userId: string;
  street: string;
  lineKey: string;
  boardKey: string;
  preflopKey: string;
  position: string;
  bucket: string;
  stackBucket: string;
  bubbleStage: string;
  playerCount: number;
  isGeometric: boolean;
  handClassRow: number | null;
  handClassCol: number | null;
  sequenceNumber: number;
}

/**
 * ハンド1件を GeoDecision の行へ展開する。
 *
 * 行を書くのは「実プレイヤーの意思決定」だけ(自動プレイヤー・離席中の席は書かない)。これらは
 * ハンド確定時に決まる不変の事実なので焼き込んで問題ない。一方 excludedFromGeo は管理者が後から
 * 切り替えられるため焼き込まず、読み出し時に HandSeat をJOINして除外する。
 *
 * ライン系列(lineKey)は、集計対象外の席の行動も含めた**全シーケンス**から作る。対象席だけを
 * 間引くとポジション順がずれるため(replayPreflopDecisions のコメント参照)。
 */
export function buildGeoDecisionRows(hand: RawHand, tournaments: Map<string, TournamentInfo>): GeoDecisionRow[] {
  const seatById = new Map(hand.seats.map((s) => [s.seatIndex, s]));
  // ライン再生には全席を渡す(ホールカードも全席ぶん引けるようにする)。
  const allSeats = new Map(hand.seats.map((s) => [s.seatIndex, s.holeCards]));
  const bubbleStage = computeBubbleStage(hand, tournaments);
  const playerCount = hand.seats.length;
  const rows: GeoDecisionRow[] = [];

  /** その席の意思決定を行として書き出す対象か(離席中は書かない。自動の席も書く)。 */
  const writable = (seatIndex: number): boolean => {
    const seat = seatById.get(seatIndex);
    return Boolean(seat && !seat.wasAway);
  };

  const push = (
    d: ReplayedDecision,
    street: string,
    lineKey: string,
    boardKey: string,
    preflopKey: string,
  ): void => {
    const seat = seatById.get(d.seatIndex);
    if (!seat) return;
    const coords = classify(d.holeCards);
    rows.push({
      handId: hand.id,
      handSeatId: seat.id,
      userId: seat.userId,
      street,
      lineKey,
      boardKey,
      preflopKey,
      position: d.position,
      bucket: d.bucket,
      stackBucket: stackBucketOf(d.stackBb),
      bubbleStage,
      playerCount,
      isGeometric: d.isGeometric,
      handClassRow: coords?.row ?? null,
      handClassCol: coords?.col ?? null,
      sequenceNumber: d.sequenceNumber,
    });
  };

  const preflop = replayPreflopDecisions(hand, allSeats);
  preflop.forEach((d, i) => {
    if (!writable(d.seatIndex)) return;
    push(d, "preflop", lineKeyOf(preflop.slice(0, i)), "", "");
  });

  // ポストフロップ。プリフロップ全系列を preflopKey として持たせ、要求プリフロップラインの
  // 前方一致判定を読み出し側で行えるようにする。
  const preflopKey = lineKeyOf(preflop);
  const foldedSeats = new Set(preflop.filter((d) => d.bucket === "fold").map((d) => d.seatIndex));
  const postflop = replayPostflopDecisions(hand, allSeats, foldedSeats);

  for (const street of ["flop", "turn", "river"]) {
    const requiredLen = BOARD_LEN_FOR_STREET[street]!;
    if (hand.board.length < requiredLen) continue;
    const boardKey = hand.board.slice(0, requiredLen).join(",");
    const streetDecisions = postflop.filter((d) => d.street === street);
    streetDecisions.forEach((d, i) => {
      if (!writable(d.seatIndex)) return;
      push(d, street, lineKeyOf(streetDecisions.slice(0, i)), boardKey, preflopKey);
    });
  }

  return rows;
}

/** 指定ハンドのGeoDecisionを作り直す(冪等)。ハンド記録直後とバックフィルの両方から使う。 */
export async function rebuildGeoDecisionsForHand(handId: string): Promise<number> {
  const hand = await prisma.hand.findUnique({ where: { id: handId }, select: RAW_HAND_SELECT });
  if (!hand) return 0;
  const tournaments = await fetchTournamentInfos([hand.tournamentId]);
  const rows = buildGeoDecisionRows(hand, tournaments);
  await prisma.$transaction([
    prisma.geoDecision.deleteMany({ where: { handId } }),
    ...(rows.length > 0 ? [prisma.geoDecision.createMany({ data: rows })] : []),
  ]);
  return rows.length;
}

// ---------------------------------------------------------------------------
// GeoDecision(集計テーブル)からの読み出し
//
// 全履歴のリプレイではなく、インデックス1本 + GROUP BY で答える。返す値の意味は
// buildNodeFromDecisions と完全に一致させる(options / matrix / position)。
// ---------------------------------------------------------------------------

/** 集計クエリの共通WHERE。ratingUserIds は null なら偏差値フィルタ無し。 */
function decisionWhere(params: {
  street: string;
  lineKey: string;
  boardKey: string;
  preflopKey: string | null;
  bubbleStage: BubbleStage;
  playerCount: number | undefined;
  ratingUserIds: string[] | null;
  stackBucket: StackBucket | null;
}): Prisma.Sql {
  const parts: Prisma.Sql[] = [
    Prisma.sql`d."street" = ${params.street}`,
    Prisma.sql`d."boardKey" = ${params.boardKey}`,
    // 管理者がGEOから除外した席は集計しない(後から切り替わるためJOINで見る)。
    Prisma.sql`s."excludedFromGeo" = false`,
  ];
  // 人数ごとに、統合後のライン(とプリフロップライン)を生の席名・アクションへ展開して照合する(A・B)。
  const counts = params.playerCount !== undefined ? [params.playerCount] : [2, 3, 4, 5, 6];
  const perCount: Prisma.Sql[] = [];
  for (const n of counts) {
    const lines = expandLineKey(params.lineKey, n, params.street);
    if (lines.length === 0) continue;
    const conds: Prisma.Sql[] = [Prisma.sql`d."playerCount" = ${n}`, Prisma.sql`d."lineKey" = ANY(${lines}::text[])`];
    // プリフロップラインは前方一致(linesMatch は「要求が実際の先頭に一致」で判定するため)。
    if (params.preflopKey !== null && params.preflopKey !== "") {
      const pre = expandLineKey(params.preflopKey, n, "preflop");
      if (pre.length === 0) continue;
      // 読み飛ばしで空になった(=その人数ではプリフロップの指定が無いのと同じ)ときは絞らない。
      if (pre.includes("")) {
        perCount.push(Prisma.sql`(${Prisma.join(conds, " AND ")})`);
        continue;
      }
      conds.push(
        Prisma.sql`(d."preflopKey" = ANY(${pre}::text[]) OR ${Prisma.join(
          pre.map((k) => Prisma.sql`d."preflopKey" LIKE ${k + "|%"}`),
          " OR "
        )})`
      );
    }
    perCount.push(Prisma.sql`(${Prisma.join(conds, " AND ")})`);
  }
  parts.push(perCount.length > 0 ? Prisma.sql`(${Prisma.join(perCount, " OR ")})` : Prisma.sql`FALSE`);
  if (params.stackBucket !== null) parts.push(Prisma.sql`d."stackBucket" = ${params.stackBucket}`);
  // 要求が "normal" のときは全バブル段階が対象(bubbleStageMatches と同じ意味)。
  if (params.bubbleStage !== "normal") parts.push(Prisma.sql`d."bubbleStage" = ${params.bubbleStage}`);
  if (params.ratingUserIds !== null) parts.push(Prisma.sql`d."userId" = ANY(${params.ratingUserIds}::text[])`);
  return Prisma.join(parts, " AND ");
}

/** 偏差値レンジに入るユーザーIDの一覧。範囲未指定なら null(フィルタ無し)。 */
async function ratingUserIdsFor(range?: RatingRange): Promise<string[] | null> {
  if (!range) return null;
  const ratings = await computeRRRatings();
  return ratings.filter((r) => r.rrRating >= range.min && r.rrRating <= range.max).map((r) => r.userId);
}

interface DecisionGroupRow {
  bucket: string;
  position: string;
  playerCount: number;
  handClassRow: number | null;
  handClassCol: number | null;
  isGeometric: boolean;
  n: number;
}

/** GeoDecision を集計してノード(options + 13x13マトリクス)を組み立てる。 */
async function nodeFromDecisionTable(params: {
  street: string;
  lineKey: string;
  boardKey: string;
  preflopKey: string | null;
  stackBucket: StackFilter;
  bubbleStage: BubbleStage;
  playerCount?: number | undefined;
  ratingRange?: RatingRange | undefined;
}): Promise<{ node: TreeNode; matrix: HandClassMatrixResult }> {
  const ratingUserIds = await ratingUserIdsFor(params.ratingRange);
  const base = { ...params, ratingUserIds, playerCount: params.playerCount };

  const groups = await prisma.$queryRaw<DecisionGroupRow[]>(Prisma.sql`
    SELECT d."bucket", d."position", d."playerCount", d."handClassRow", d."handClassCol", d."isGeometric", COUNT(*)::int AS n
    FROM "GeoDecision" d
    JOIN "HandSeat" s ON s."id" = d."handSeatId"
    WHERE ${decisionWhere({ ...base, stackBucket: params.stackBucket === "all" ? null : params.stackBucket })}
    GROUP BY 1, 2, 3, 4, 5, 6
  `);
  // 統合(A・B): 席名を6人卓の名前に、プリフロップのレイズを1つに読み替える。
  for (const g of groups) {
    g.position = normalizePosition(g.position, g.playerCount);
    g.bucket = normalizeBucket(g.bucket, params.street);
  }

  // ポジション名は「最も多く出たもの」を採り、そのポジションの行だけを集計する
  // (旧経路の buildNodeFromDecisions と同じ規則)。
  //
  // 先頭行をそのまま使うと、GROUP BY の行順はDBの実行計画次第なので同じ問い合わせでも
  // 呼ぶたびに名前が変わりうる(実際、旧経路がUTGを返すノードで集計テーブル経路が
  // BTN(SB)を返していた)。また、人数を揃えてもデッドボタン方式で複数のアクション順が
  // 同居するため(4人卓の UTG→BTN と UTG→CO)、混ぜたままだと別スポットの頻度が
  // 合算された数字になってしまう。
  const positionCounts = new Map<string, number>();
  for (const g of groups) positionCounts.set(g.position, (positionCounts.get(g.position) ?? 0) + g.n);
  const merged = params.playerCount === undefined;
  let position = choosePosition(positionCounts, params.street, merged);

  const tally = new Map<string, { count: number; geometricCount: number }>();
  const cells = emptyMatrix();
  let totalSamples = 0;

  for (const g of groups) {
    if (g.position !== position) continue;
    const entry = tally.get(g.bucket) ?? { count: 0, geometricCount: 0 };
    entry.count += g.n;
    if (g.isGeometric) entry.geometricCount += g.n;
    tally.set(g.bucket, entry);
    totalSamples += g.n;
    if (g.handClassRow !== null && g.handClassCol !== null) {
      const cell = cells[g.handClassRow]![g.handClassCol]!;
      cell.count += g.n;
      cell.byBucket[g.bucket] = (cell.byBucket[g.bucket] ?? 0) + g.n;
    }
  }

  const options: ActionOption[] = [...tally.entries()].map(([bucket, { count, geometricCount }]) => ({
    bucket,
    count,
    frequency: totalSamples > 0 ? count / totalSamples : 0,
    geometricRatio: count > 0 ? geometricCount / count : 0,
  }));

  // 該当スタック帯にサンプルが1件も無い場合でも、そのノードのポジション名は出す
  // (旧経路の expectedPosition と同じ。スタック帯を外して数える)。
  if (position === null) {
    const fallback = await prisma.$queryRaw<{ position: string; playerCount: number; n: number }[]>(Prisma.sql`
      SELECT d."position", d."playerCount", COUNT(*)::int AS n
      FROM "GeoDecision" d
      JOIN "HandSeat" s ON s."id" = d."handSeatId"
      WHERE ${decisionWhere({ ...base, stackBucket: null })}
      GROUP BY 1, 2
    `);
    const fc = new Map<string, number>();
    for (const r of fallback) {
      const p = normalizePosition(r.position, r.playerCount);
      fc.set(p, (fc.get(p) ?? 0) + r.n);
    }
    position = choosePosition(fc, params.street, merged);
  }

  return { node: { position, sampleSize: totalSamples, options }, matrix: { cells, totalSamples } };
}


// ─────────────── 本質的に同じスポットの統合(オーナー承認 2026-10-10) ───────────────
//  A. ポジションは「後ろに残っている人数」で数える。6人卓の CO と 4人卓の UTG は、どちらも後ろが BTN・SB・BB の
//     3人なので同じ「CO」。卓の人数ごとの席名(positionLabels の MIDDLE_NAMES)を、6人卓の名前に読み替える。
//  B. プリフロップの、オールインでないレイズは全て1つのアクション(raise2-5)にまとめる。
//  集計テーブル(GeoDecision)は作り直さない(全ハンドの読み直しで Supabase の転送量を使うため)。
//  読み出すときに、要求のラインを各人数の生のラインへ展開し、結果の席名・アクションを読み替える。

const SIX_MAX_MIDDLES = ["UTG", "HJ", "CO"];
/** n人卓の生の中間ポジション名 → 6人卓の名前。 */
function middleMap(n: number): Map<string, string> {
  const m = Math.max(0, Math.min(3, n - 3));
  const raw = m === 1 ? ["UTG"] : m === 2 ? ["UTG", "CO"] : m === 3 ? ["UTG", "HJ", "CO"] : [];
  const norm = SIX_MAX_MIDDLES.slice(3 - m);
  return new Map(raw.map((r, i) => [r, norm[i]!]));
}

/** 生の席名(n人卓)→ 統合後の席名。 */
export function normalizePosition(position: string, n: number): string {
  return middleMap(n).get(position) ?? position;
}

/** 統合後の席名 → n人卓の生の席名(その人数に存在しなければ null)。 */
function rawPosition(position: string, n: number): string | null {
  if (["BTN", "SB", "BB", "BTN(SB)"].includes(position)) {
    if (n === 2) return position === "BB" || position === "BTN(SB)" ? position : null;
    return position === "BTN(SB)" ? null : position;
  }
  for (const [raw, norm] of middleMap(n)) if (norm === position) return raw;
  return null;
}

/** プリフロップのアクションの統合(オールインでないレイズは1つ)。 */
export function normalizeBucket(bucket: string, street: string): string {
  return street === "preflop" && bucket === "raise5+" ? "raise2-5" : bucket;
}

/** 統合後のライン(lineKey)を、n人卓の生のラインの候補へ展開する。存在しないラインなら空。 */
function expandLineKey(key: string, n: number, street: string): string[] {
  if (key === "") return [""];
  let out: string[] = [""];
  for (const step of key.split("|")) {
    const [pos, bucket] = step.split(":") as [string, string];
    const raw = rawPosition(pos, n);
    if (!raw) {
      // その人数の卓に居ない中間ポジション(4人卓の UTG・HJ など)のフォールドは、「最初から居ない」のと同じ。
      // 読み飛ばすと、6人卓の「UTG・HJ・CO がフォールドして BTN」と 3〜4人卓の「最初に BTN」が1つのノードに合流する
      // (後ろの人数で数える統合。オーナー承認 2026-10-10)。以前はここで空を返していたため、人数をまとめても
      // 少人数の卓のハンドがほとんど拾われていなかった。
      if (street === "preflop" && bucket === "fold" && SIX_MAX_MIDDLES.includes(pos)) continue;
      return [];
    }
    const buckets = street === "preflop" && (bucket === "raise2-5" || bucket === "raise5+") ? ["raise2-5", "raise5+"] : [bucket];
    const next: string[] = [];
    for (const prefix of out) for (const b of buckets) next.push(prefix === "" ? `${raw}:${b}` : `${prefix}|${raw}:${b}`);
    out = next;
    if (out.length > 64) return out.slice(0, 64);
  }
  return out;
}


/**
 * 統合後のライン(6人卓の名前)を、n人卓のハンドと照合できる形にする(旧経路用。expandLineKey と同じ規則)。
 * その人数の卓に居ない中間ポジションのフォールドは読み飛ばし、居ない席がフォールド以外をしていれば null(一致しない)。
 */
function lineForCount(line: LineStep[], n: number, street: string): LineStep[] | null {
  const present = new Set(middleMap(n).values());
  const out: LineStep[] = [];
  for (const s of line) {
    if (SIX_MAX_MIDDLES.includes(s.position) && !present.has(s.position)) {
      if (street === "preflop" && s.bucket === "fold") continue;
      return null;
    }
    out.push(s);
  }
  return out;
}

/** 再生した決定の席名・プリフロップのアクションを統合後の名前に読み替える(集計テーブル経路と同じ規則)。 */
function normalizeReplayed<T extends ReplayedDecision>(ds: T[], n: number, street: (d: T) => string): T[] {
  return ds.map((d) => ({ ...d, position: normalizePosition(d.position, n), bucket: normalizeBucket(d.bucket, street(d)) }));
}

/** 要求されたラインを統合後の名前に揃える。人数が分かっていれば生の席名でも受け付ける。 */
function normalizeLine(line: LineStep[], street: string, n: number | undefined): LineStep[] {
  return line.map((s) => ({
    position: n !== undefined ? normalizePosition(s.position, n) : s.position,
    bucket: normalizeBucket(s.bucket, street),
  }));
}
/** バックフィルの進捗。管理画面から状況を見られるようにするため、呼び出し側へ逐次通知する。 */
export interface GeoBackfillProgress {
  /** 対象ハンド総数。 */
  total: number;
  /** ここまでに処理したハンド数。 */
  processed: number;
  /** ここまでに書き込んだ意思決定の行数。 */
  rows: number;
}

/** 1回のDB往復で取り出すハンド数。 */
const GEO_BACKFILL_BATCH_SIZE = 200;

/** GEO集計の対象となるハンドの条件(GEO集計側と同じく「人間が最低1人着席」)。 */
function backfillWhere(onlyMissing: boolean) {
  return {
    ...HUMAN_SEATED,
    // まだ1行も無いハンドだけに絞ると、中断したバックフィルの再開が速い。
    ...(onlyMissing ? { decisions: { none: {} } } : {}),
  };
}

/** バックフィルの対象ハンド数と、既に展開済みのハンド数を返す(進捗表示用)。 */
export async function getGeoBackfillStatus(): Promise<{ totalHands: number; missingHands: number }> {
  const [totalHands, missingHands] = await Promise.all([
    prisma.hand.count({ where: backfillWhere(false) }),
    prisma.hand.count({ where: backfillWhere(true) }),
  ]);
  return { totalHands, missingHands };
}

/**
 * 既存ハンドを GeoDecision へ展開し直す。
 *
 * 冪等: ハンド単位で delete → insert するため、何度実行しても結果は同じ。途中で止まっても
 * もう一度流せば続きから埋まる。CLIスクリプトと管理APIの両方からこの関数を使う
 * (処理を二重に持たない)。
 */
export async function backfillGeoDecisions(options?: {
  onlyMissing?: boolean;
  onProgress?: (progress: GeoBackfillProgress) => void;
  /** 先頭(id 順)から飛ばすハンド数。時間切れで止まった全件の作り直しを続きから再開する。 */
  skip?: number;
  /** 同時に作り直すハンド数。1ハンドごとに DB と何度も往復するので、並べると速い。 */
  concurrency?: number;
}): Promise<GeoBackfillProgress> {
  const onlyMissing = options?.onlyMissing ?? false;
  const where = backfillWhere(onlyMissing);
  const total = await prisma.hand.count({ where });
  const concurrency = Math.max(1, options?.concurrency ?? 1);

  let processed = 0;
  let rows = 0;
  let cursor: string | undefined;

  const skip = Math.max(0, options?.skip ?? 0);
  if (skip > 0) {
    const last = await prisma.hand.findMany({ where, orderBy: { id: "asc" }, skip: skip - 1, take: 1, select: { id: true } });
    if (last.length === 0) return { total, processed: skip, rows };
    cursor = last[0]!.id;
    processed = skip;
  }

  for (;;) {
    const batch = await prisma.hand.findMany({
      where,
      orderBy: { id: "asc" },
      take: GEO_BACKFILL_BATCH_SIZE,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true },
    });
    if (batch.length === 0) break;

    for (let i = 0; i < batch.length; i += concurrency) {
      const counts = await Promise.all(batch.slice(i, i + concurrency).map((h) => rebuildGeoDecisionsForHand(h.id)));
      for (const c of counts) rows += c;
      processed += counts.length;
    }
    cursor = batch[batch.length - 1]!.id;
    options?.onProgress?.({ total, processed, rows });
  }

  return { total, processed, rows };
}

// ---------------------------------------------------------------------------
// ポジション別の偏りを測る診断
//
// 「GEOのプリフロップがUTGばかりで、BTN/SB/BBのデータが集まらない」という症状は、
// 原因が3つに分かれる。数字を見ずに直すと的を外すので、切り分けられる形で測る。
//
//  (a) 母集団の偏り   — 人間が座るポジションそのものが偏っている(席割当・ボタン回転の問題)
//  (b) 木構造による分散 — 母集団は均等でも、ラインを1段掘るごとにサンプルが枝分かれして減る。
//                        後ろのポジションほど深い階層にあるので「集まっていない」ように見える
//  (c) 卓人数による分断 — 6人卓のUTG/HJ/COと5人卓のUTG/COは別ラインになる。人数で絞らずに
//                        見ると、同じ「BTN」でも到達に必要なラインが人数ごとに違う
//
// (a)なら実装を直す。(b)(c)は仕様なので、見せ方(人数の明示・到達しやすいライン)で解く。
// ---------------------------------------------------------------------------

/** ポジション×卓人数ごとの、プリフロップ意思決定の集まり具合。 */
export interface GeoPositionStatRow {
  position: string;
  playerCount: number;
  /** GeoDecision の行数(1ハンドで同じ人が複数回行動すれば複数行)。 */
  decisions: number;
  /** そのポジションで人間が行動したハンド数(重複なし)。母集団の偏りはこちらで見る。 */
  hands: number;
}

/** 集計母数の内訳。ポジション偏りの原因が「そもそも集計対象外」かを切り分ける。 */
/** 統合後のポジション(後ろに残る人数で数える。GEO データベースが実際に使う単位)ごとの集まり具合。 */
export interface GeoMergedPositionRow {
  position: string;
  decisions: number;
  hands: number;
  /** どの人数の卓から集まったか(人数の多い順)。 */
  byPlayerCount: { playerCount: number; rawPosition: string; hands: number }[];
}

/** 統合後のポジションの並び(6人卓の名前 + ヘッズアップ)。 */
const MERGED_POSITION_ORDER = ["UTG", "HJ", "CO", "BTN", "SB", "BB", "BTN(SB)"];

/** 卓の人数×生のポジションの行を、統合後のポジションごとに足し合わせる(1つのハンドは1つの人数にしか無いので足してよい)。 */
export function mergePositionStats(rows: GeoPositionStatRow[]): GeoMergedPositionRow[] {
  const merged = new Map<string, GeoMergedPositionRow>();
  for (const r of rows) {
    const position = normalizePosition(r.position, r.playerCount);
    const m = merged.get(position) ?? { position, decisions: 0, hands: 0, byPlayerCount: [] };
    m.decisions += r.decisions;
    m.hands += r.hands;
    m.byPlayerCount.push({ playerCount: r.playerCount, rawPosition: r.position, hands: r.hands });
    merged.set(position, m);
  }
  const rank = (p: string) => {
    const i = MERGED_POSITION_ORDER.indexOf(p);
    return i < 0 ? MERGED_POSITION_ORDER.length : i;
  };
  return [...merged.values()]
    .map((m) => ({ ...m, byPlayerCount: m.byPlayerCount.sort((a, b) => b.playerCount - a.playerCount) }))
    .sort((a, b) => rank(a.position) - rank(b.position));
}

export interface GeoPositionStats {
  /** 統合後のポジションごとの合計(GEO データベースが実際に使う単位。オーナー指示 2026-10-12)。 */
  merged: GeoMergedPositionRow[];
  /** プリフロップのポジション×人数の内訳(hands の多い順)。 */
  preflop: GeoPositionStatRow[];
  /** ストリート別の行数(プリフロップ以外も含めた全体像)。 */
  byStreet: { street: string; rows: number }[];
  /** 席の内訳。人間席のうち、離席・管理者除外で集計から落ちた数。 */
  seats: { total: number; bot: number; human: number; humanAway: number; humanExcluded: number };
  /** GeoDecision が1行も無いハンド数。バックフィル漏れと「0行が正常」の区別に使う。 */
  handsWithoutDecisions: number;
  totalHands: number;
}

/**
 * ポジション別の集まり具合を返す。
 *
 * `hands`(重複なしのハンド数)が人数ごとにおおむね揃っていれば母集団は健全で、
 * 「UTGばかり」に見えるのは木構造(b)と人数分断(c)が理由だと判断できる。
 * 逆にここが偏っていれば、席割当かボタン回転の実装を疑う。
 */
export async function getGeoPositionStats(): Promise<GeoPositionStats> {
  const preflopRows = await prisma.$queryRaw<
    { position: string; playerCount: number; decisions: bigint; hands: bigint }[]
  >`
    SELECT d."position"                        AS "position",
           d."playerCount"                     AS "playerCount",
           COUNT(*)                            AS "decisions",
           COUNT(DISTINCT d."handId")          AS "hands"
      FROM "GeoDecision" d
      JOIN "HandSeat" s ON s."id" = d."handSeatId"
     WHERE d."street" = 'preflop'
       AND s."excludedFromGeo" = false
     GROUP BY 1, 2
     ORDER BY 4 DESC
  `;

  const streetRows = await prisma.$queryRaw<{ street: string; rows: bigint }[]>`
    SELECT d."street" AS "street", COUNT(*) AS "rows"
      FROM "GeoDecision" d
     GROUP BY 1
     ORDER BY 2 DESC
  `;

  const [total, bot, humanAway, humanExcluded, totalHands, handsWithDecisions] = await Promise.all([
    prisma.handSeat.count(),
    prisma.handSeat.count({ where: { user: { isBot: true } } }),
    prisma.handSeat.count({ where: { user: { isBot: false }, wasAway: true } }),
    prisma.handSeat.count({ where: { user: { isBot: false }, excludedFromGeo: true } }),
    prisma.hand.count({ where: HUMAN_SEATED }),
    prisma.hand.count({ where: { ...HUMAN_SEATED, decisions: { some: {} } } }),
  ]);

  const preflop = preflopRows.map((r) => ({
    position: r.position,
    playerCount: r.playerCount,
    decisions: Number(r.decisions),
    hands: Number(r.hands),
  }));
  return {
    merged: mergePositionStats(preflop),
    preflop,
    byStreet: streetRows.map((r) => ({ street: r.street, rows: Number(r.rows) })),
    seats: { total, bot, human: total - bot, humanAway, humanExcluded },
    handsWithoutDecisions: totalHands - handsWithDecisions,
    totalHands,
  };
}
