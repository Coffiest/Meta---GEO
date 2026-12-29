import type { BarrelVerdict } from "@meta-geo/engine/src/review/barrelPlan.js";
import type { SpotVerdict } from "@meta-geo/engine/src/review/strategyVerdict.js";
import type { BetRole } from "@meta-geo/engine/src/review/betRole.js";
import type {
  BoardChange,
  NotionGrade,
  StrategyReason,
  StrategyTag,
} from "@meta-geo/engine/src/review/strategyVerdict.js";
import type { Classification } from "./classification";
import type { HandClassMatrixResult } from "./geoApi";

const SERVER_URL = process.env["NEXT_PUBLIC_SERVER_URL"] ?? "http://localhost:4000";

export interface GtoActionEV {
  bucket: string;
  frequency: number;
  evBb: number;
}

/** GEO母集団(n≥5000)の同一スポットのソリューション(頻度チップ+169レンジ表)。 */
export interface GeoDecisionInfo {
  sampleSize: number;
  options: { bucket: string; frequency: number }[];
  matrix: HandClassMatrixResult;
  /** 見比べる相手の、直前の行動の場面の集計(まだ誰も行動していなければ無い。古い保存済みの解析にも無い)。 */
  opponent?: { position: string; street: string; bucket: string; matrix: HandClassMatrixResult } | null;
}

/**
 * ベットの役割(ドンク/CB/バレル等)と、Notion に基づく評価(サーバーのreviewStrategy.tsと同形)。
 * 評価がある場合、`classification` にはもう反映済み(ポストフロップはGTOではなくこちらで判定)。
 * 相手が誰でも同じ形で返る。
 */
export interface DecisionStrategy {
  /** ベットの役割。ダブル/トリプルバレルを打たなかったチェックの評価では null。 */
  role: BetRole | null;
  tag: StrategyTag | null;
  reason: StrategyReason | null;
  /** Notion に基づく評価。null ならどのルールにも当たらず、バッジはGTOのまま。 */
  grade: NotionGrade | null;
  boardChange: BoardChange | null;
  /** ダブル/トリプルバレルの表で評価したときの場合分け。バリィの台詞はこれから組み立てる。 */
  barrel?: BarrelVerdict | null;
  /** プローブ・ドンク・チェックレイズの表で評価したときの場合分け。バリィの台詞はこれから組み立てる。 */
  spot?: SpotVerdict | null;
  /** ノートに良し悪しの記載が無く、解説だけを付けた評価(GTOの格付けを残す)。 */
  keepGto?: boolean;
}

export interface DecisionExploit {
  play: "threeBet" | "open" | "continue" | "fold" | "bluff" | "thinValue" | "bluffCatch" | "laydown";
  seatIndex: number;
  /** 癖のある相手のポジション。 */
  pos: string;
  leak: {
    key: string;
    ratio: number;
    spots: number;
    actual: number;
    expected: number;
    hands: number;
    examples: { hand: string; pos: string; shown: boolean }[];
  };
  base: Classification;
  range?: { normal: number; adjusted: number };
  odds?: { kind: "equity" | "mdf"; required: number; normal: number; adjusted: number };
}

export interface ReviewedDecision {
  sequenceNumber: number;
  street: string;
  analyzable: boolean;
  outOfScopeReason: string | null;
  heroPos: string;
  /** この決定を行った席番号(全プレイヤー評価の再生バッジ紐付け用)。 */
  seatIndex: number;
  effStackBb: number;
  potBb: number;
  facingSizeBb: number | null;
  actionTaken: { kind: string; bucket: string; toAmount: number | null };
  gtoActions: GtoActionEV[] | null;
  /** GTO Wizard の解で判定した場面(例 "vs3bet_BTN_vs_SB")。解説に 13×13 のレンジ表を出す。 */
  gtowScene?: string | null;
  gtowStack?: number | null;
  /** スクイーズできる場面のレンジ表(169文字ずつ。サーバーの `squeezeRange`)。 */
  squeezeRange?: { openerPos: string; callerPos: string; heroPos: string; hero: string; opener: string; caller: string | null } | null;
  /** オールインに直面した場面と、10bb 未満のオープンのレンジ(頻度を 0〜9 の169文字で。サーバーの `nashRange`)。 */
  nashRange?: { kind: "jam" | "call"; heroPos: string; stackBb: number; hero: string; opponents: { pos: string; range: string }[] };
  evLossBb: number | null;
  /** この手で失った額(悪いバッジの手だけ。サーバーの `evCost.ts`)。 */
  evCostBb?: number;
  classification: Classification | null;
  actionName: string;
  /** GEO母集団解(n≥5000のときのみ非null)。heroの決定にのみ付く。 */
  geo: GeoDecisionInfo | null;
  /** ベットの役割と戦略判定。ベット/レイズと、ダブル/トリプルバレルを打てた場面のチェック以外は null。 */
  strategy: DecisionStrategy | null;
  /**
   * 解説の知識ベース(GTO Wizard の記事など)から当てはまったルール。文章は `lib/articleRules.ts` が id で引く。
   * 古い保存済みの解析には無い。
   */
  article?: { id: string; grade: Classification | null; keepGto: boolean } | null;
  /**
   * 15bb 以下・誰も参加していない局面のオープンの、パワーナンバーの判定(格付けはこれで決まっている)。
   * pn は表の数字。∞ は "inf"、空欄は "-"。古い保存済みの解析には無い。
   */
  powerNumber?: {
    handClass: string;
    pn: number | "inf" | "-";
    m: number;
    playersBehind: number;
    effectiveM: number;
    correct: "push" | "fold";
    followed: boolean;
    grade: Classification;
  } | null;
  /** 規則上レイズできず、コールかフォールドしか選べない決定だけに付く(本当に払う額と、勝てるポット)。 */
  callOnly?: { callBb: number; potBb: number } | null;
  /** 相手の癖に合わせた手(絶妙手「!!」の理由)。サーバーの `exploit.ts` と同じ形。 */
  exploit?: DecisionExploit;
  /**
   * コーチのルール(ポットコミット・オッズ・BMCB・ポラライズ・シンバリュー・ブロックベット・リバーの MDF/ブロッカー/ブラフレイズ)。
   * grade があれば格付けはこれで決まっている。文章は `lib/coachComment.ts` が id から組み立てる。古い解析には無い。
   */
  coach?: {
    id:
      | "commit"
      | "oddsCall"
      | "oddsFold"
      | "squeeze"
      | "bmcb"
      | "bmcbCheck"
      | "polarize"
      | "thinValue"
      | "blockBet"
      | "blockBetMissed"
      | "riverCatch"
      | "riverRaise"
      | "riverRaiseMissed"
      | "riverCallNoBlock"
      | "riverFoldBlocker"
      | "riverFoldOk"
      | "flopCb"
      | "oopFlopCheck"
      | "oopKingCb"
      | "raisedPot"
      | "riverMdf";
    grade: Classification | null;
    street: string;
    requiredEquity?: number;
    equity?: number;
    mdf?: number;
    sizePct?: number;
    callBb?: number;
    potBb?: number;
    remainingBb?: number;
    nutExamples?: { key: string; made: string; cards: string[]; ranks: number[] }[];
    blocked?: string[];
    handLabel?: string;
    checkRaiseOk?: boolean;
    raiseOption?: boolean;
    callOnly?: boolean;
    raisedPot?: {
      spot: "ip3bettor" | "oop3bettor" | "oop4betCaller" | "vsDonkJam";
      board: string;
      deep: boolean;
      correct: string;
      handRole: string;
    };
    squeeze?: { inTopHalf: boolean; inCallRange: boolean; correct: "squeeze" | "call" | "fold" };
    bmcb?: {
      board: "high" | "connect" | "monotone" | "paired" | "monotoneAK" | "pairedBroadway";
      hand: "value" | "bluff" | "other" | "twoOver" | "any";
      correct: "bigBet" | "smallBet" | "check";
    };
    flopCb?: {
      cls: 1 | 2 | 3 | 4 | 5 | 6 | 7;
      connected: boolean;
      hmTier?: "strong" | "mid" | "weak";
      freq: Partial<Record<"33" | "50" | "75" | "125", number>>;
      group: "high" | "mid" | "low" | "all" | "typeA" | "typeB" | "typeC" | "value" | "bluff" | "check";
      action: "check" | "33" | "50" | "75" | "125";
    };
  } | null;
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

/** 通し再生用の1ハンドのタイムライン(サーバーのReviewHandTimelineと同形)。 */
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
  actions: TimelineAction[];
}

export interface TournamentReviewHand extends ReviewResult {
  handNumber: number;
  /** 自分が星を付けたハンドか。 */
  isFavorite?: boolean;
  /** 通し再生用のタイムライン。本人以外の手札は空で届く(サーバーが伏せる)。 */
  timeline: ReviewHandTimeline;
  /** 相手の決定の解析(プラチナだけ届く)。ラフくんが関西弁で解説する。 */
  opponentDecisions?: ReviewedDecision[];
  /** プラチナ以外: 相手の解説がある手の位置だけ(中身は届かない)。ぼかしてプラチナへ誘導する。 */
  opponentLocked?: { sequenceNumber: number; seatIndex: number }[];
}

export interface TournamentReview {
  tournamentId: string;
  gtoAccuracy: number | null;
  totalDecisions: number;
  classifiedDecisions: number;
  mistakeCount: number;
  artisticCount: number;
  classificationCounts: Record<Classification, number>;
  hands: TournamentReviewHand[];
  /** HUポストフロップのソルバー解析が未完了(ポーリングで再取得)。 */
  solving: boolean;
}

/** 無料の要約(広告つき画面用)。TournamentReviewから hands を除いたもの。課金ゲート無し。 */
export type TournamentReviewSummary = Omit<TournamentReview, "hands">;

/** 事前計算(トナメ終了時にソルバー解析をバックグラウンド起動)。fire-and-forgetで呼ぶ。 */
export async function prewarmTournamentReview(tournamentId: string, accessToken: string): Promise<void> {
  await fetch(`${SERVER_URL}/api/review/prewarm`, {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: JSON.stringify({ tournamentId }),
  }).catch(() => {});
}

export interface TimelineSeat {
  seatIndex: number;
  userId: string;
  startingStack: number;
  holeCards: string[];
  isSmallBlind: boolean;
  isBigBlind: boolean;
  user: { displayName: string };
}

export interface TimelineAction {
  sequenceNumber: number;
  seatIndex: number;
  street: string;
  kind: string;
  toAmount: number | null;
  potBefore: number;
}

export interface HandTimeline {
  id: string;
  handNumber: number;
  tournamentId: string;
  buttonFixedPos: number;
  levelSmallBlind: number;
  levelBigBlind: number;
  levelAnte: number;
  board: string[];
  potTotal: number;
  seats: TimelineSeat[];
  actions: TimelineAction[];
}

export interface HandReviewResponse {
  review: ReviewResult;
  timeline: HandTimeline;
  /** HUポストフロップのソルバー解析が進行中(ポーリングで再取得する)。 */
  solving?: boolean;
}

/** 1ハンドのレビュー(分類結果+再生用タイムライン)を取得。 */
export async function fetchHandReview(handId: string, accessToken: string): Promise<HandReviewResponse | null> {
  const res = await fetch(`${SERVER_URL}/api/review/hand/${encodeURIComponent(handId)}`, {
    headers: { authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  if (!res.ok) return null;
  return (await res.json()) as HandReviewResponse;
}

/**
 * プレイ中のハンド履歴詳細用: 1ハンドのタイムラインのみ(GTO解析なし)を取得。
 * サーバー側で解析・ソルバー・無料枠消費を一切行わない軽量エンドポイントなので、
 * 無料のままプレイ中に何度でも呼べる。
 */
export async function fetchHandTimeline(handId: string, accessToken: string): Promise<HandTimeline | null> {
  const res = await fetch(`${SERVER_URL}/api/review/hand/${encodeURIComponent(handId)}/timeline`, {
    headers: { authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { timeline?: HandTimeline };
  return data.timeline ?? null;
}

/** 進行中トーナメントのハンド履歴一覧の1行(/api/lobby/history?tournamentId= の応答)。 */
export interface LiveHandHistoryRow {
  handId: string;
  playedAt: string;
  position: string;
  holeCards: string[];
  board: string[];
  deltaChips: number;
  bigBlind: number;
  tournamentId: string;
  handNumber: number;
  isFavorite: boolean;
}

/** 進行中トーナメントの自分のハンド一覧を取得(プレイ中のハンド履歴詳細用)。 */
export async function fetchTournamentHandHistory(
  tournamentId: string,
  accessToken: string,
): Promise<LiveHandHistoryRow[] | null> {
  const res = await fetch(`${SERVER_URL}/api/lobby/history?tournamentId=${encodeURIComponent(tournamentId)}`, {
    headers: { authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  if (!res.ok) return null;
  return (await res.json()) as LiveHandHistoryRow[];
}

/** 無料枠超過(402)の情報。次に無料解析できる時刻(ISO)を含む。 */
export interface ReviewQuotaInfo {
  remaining: number;
  limit: number;
  nextFreeAt: string | null;
}

/**
 * 1トーナメントの一括解析取得の結果。
 * - ok: 解析データ
 * - quota: 無料枠超過(402) → ペイウォールを表示
 * - error: それ以外のエラー
 */
export type TournamentReviewResult =
  | { status: "ok"; data: TournamentReview }
  | { status: "quota"; info: ReviewQuotaInfo }
  | { status: "error" };

/** 無料の要約(広告つき画面用)取得結果。課金ゲートが無いため quota は発生しない。 */
export type TournamentReviewSummaryResult = { status: "ok"; data: TournamentReviewSummary } | { status: "error" };

/**
 * トーナメントの要約(分類件数・GTO精度のみ、ハンド詳細なし)を取得する。無料・ゲート無し。
 * 「棋譜解析」を押した直後の広告つき要約画面で使う。詳細(局後検討)は fetchTournamentReview を使う。
 */
export async function fetchTournamentReviewSummary(tournamentId: string, accessToken: string): Promise<TournamentReviewSummaryResult> {
  const res = await fetch(`${SERVER_URL}/api/review/tournament/summary`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ tournamentId }),
    cache: "no-store",
  });
  if (!res.ok) return { status: "error" };
  return { status: "ok", data: (await res.json()) as TournamentReviewSummary };
}

/** 1ハンドの、自分の決定ごとの GEO の集計(「レンジを見る」)。一括解析には載らないので、見ているハンドだけ取る。 */
export async function fetchReviewGeo(tournamentId: string, handId: string, accessToken: string): Promise<Record<number, GeoDecisionInfo> | null> {
  const res = await fetch(`${SERVER_URL}/api/review/geo`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ tournamentId, handId }),
  }).catch(() => null);
  return res?.ok ? ((await res.json()) as Record<number, GeoDecisionInfo>) : null;
}

/** 履歴の一覧に出すバッジ。サーバーの `TournamentBadges` と同じ形。 */
export interface TournamentBadges {
  badge: Classification | null;
  hands: Record<string, Classification>;
  /** ハンドの id → 失った額(bb)。損の無いハンドは入らない。作り直している間は無い。 */
  ev?: Record<string, number>;
}

export async function fetchReviewBadges(tournamentIds: string[], accessToken: string): Promise<Record<string, TournamentBadges> | null> {
  const res = await fetch(`${SERVER_URL}/api/review/badges`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ tournamentIds }),
  });
  return res.ok ? ((await res.json()) as Record<string, TournamentBadges>) : null;
}

/** 解析を待っている間に見せるもの。badges は終わったハンドだけ(バッジの付かないハンドは null)。 */
export interface ReviewPreview {
  /** stack は、ハンドを始めたときの自分のスタック(BB)。 */
  hands: { handNumber: number; cards: string[]; board: string[]; stack?: number }[];
  badges: Record<number, Classification | null>;
  /** ここまでに解析が終わった手の、バッジごとの数。最後は総括の数と同じになる。 */
  counts: Partial<Record<Classification, number>>;
}

/** 1行に1つの JSON で届く応答を読む(札 → 終わったハンドのバッジ → 結果)。結果の行まで届かなければ null。 */
export async function readReviewStream(body: ReadableStream<Uint8Array>, onPreview: (p: ReviewPreview) => void): Promise<TournamentReview | null> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  let preview: ReviewPreview = { hands: [], badges: {}, counts: {} };
  let review: TournamentReview | null = null;
  for (;;) {
    const { done, value } = await reader.read();
    rest += done ? decoder.decode() : decoder.decode(value, { stream: true });
    // 改行を含まない塊は、つなげるだけにする(大きい結果の行を何度も切り直さない)。
    const lines = rest.includes("\n") ? rest.split("\n") : [rest];
    rest = lines.pop()!;
    for (const line of lines) {
      const m = JSON.parse(line) as { hands?: ReviewPreview["hands"]; done?: number; badge?: Classification | null; grades?: Classification[]; review?: TournamentReview };
      if (m.hands) preview = { hands: m.hands, badges: {}, counts: {} };
      else if (m.done !== undefined) {
        const counts = { ...preview.counts };
        for (const g of m.grades ?? []) counts[g] = (counts[g] ?? 0) + 1;
        preview = { hands: preview.hands, badges: { ...preview.badges, [m.done]: m.badge ?? null }, counts };
      }
      else if (m.review) review = m.review;
    }
    if (lines.length > 0 && !review) onPreview(preview);
    if (done) return review;
  }
}

/** 1トーナメントの一括解析(局後検討=詳細)を取得。402(無料枠超過)は quota として区別する。 */
export async function fetchTournamentReview(
  tournamentId: string,
  accessToken: string,
  handId?: string | null,
  /** handId のハンドだけを解析する(全ハンドを待たずにすぐ見せるとき)。 */
  only = false,
  /** 渡すと、待っている間に見せる札と、終わったハンドのバッジが届くたびに呼ぶ。 */
  onPreview?: (p: ReviewPreview) => void,
): Promise<TournamentReviewResult> {
  const res = await fetch(`${SERVER_URL}/api/review/tournament`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ tournamentId, light: true, stream: !!onPreview, ...(handId ? { handId, only } : {}) }),
    cache: "no-store",
  });
  if (res.status === 402) {
    const info = (await res.json().catch(() => ({}))) as Partial<ReviewQuotaInfo>;
    return {
      status: "quota",
      info: { remaining: info.remaining ?? 0, limit: info.limit ?? 1, nextFreeAt: info.nextFreeAt ?? null },
    };
  }
  if (!res.ok) return { status: "error" };
  if (onPreview && res.body && res.headers.get("content-type")?.includes("ndjson")) {
    const data = await readReviewStream(res.body, onPreview);
    return data ? { status: "ok", data } : { status: "error" };
  }
  return { status: "ok", data: (await res.json()) as TournamentReview };
}
