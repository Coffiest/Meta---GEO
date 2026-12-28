import { randomInt, randomUUID } from "node:crypto";
import type { Server, Socket } from "socket.io";
import {
  HandEngine,
  SNG_TIERS,
  Tournament,
  cardToString,
  sngPayouts,
  type BlindLevel,
  type Card,
  type EliteFrame,
  type PlayerAction,
  type PublicHandState,
  type SngTier,
  type SngTierConfig,
} from "@meta-geo/engine";
import { prisma, setLiveHandFavorite, recordHand, recordBuyIn, recordPayout, refundBuyIn, getEliteFrames, invalidateRankedEntries, refreshPlayerProfile, saveTournamentLeaks, getRatings, applyTournamentRating, animalKeyFromSeed } from "@meta-geo/db";
import { lastAggressorSeat } from "./bot.js";
import { decideStrongBotAction, randomPersona, thinkMs, type BotDecision, type BotPersona } from "./botStrategy/index.js";
import { computeRevealedSeats, SHOWDOWN_REVEAL_STEP_MS, showdownOrder } from "./showdown.js";
import { HandActionClock } from "./actionClock.js";
import { RateLimiter } from "./rateLimiter.js";
import { friendWatch, type WatchableSession } from "./friendWatch.js";
import { activeGames } from "./activeGames.js";
import { touchSeated } from "./presence.js";
import { forgetPhaseScope, recordPhase, type ProgressPhase } from "./diagnostics.js";

const NEXT_HAND_DELAY_MS = 3500;
/**
 * 全人間の結果確定後、進行中のハンドだけをBOT同士で手早く畳むときのディレイ。
 * ハンドをまたぐ「BOT卓の高速回転」は行わない(全人間が抜けた時点でセッションごと終了する)。
 */
const FAST_BOT_DELAY_MS = 25;
/** 1アクションの基本持ち時間(ショットクロック) */
export const ACTION_CLOCK_MS = 20_000;
/** タイムバンクカード1枚で追加される考慮時間 */
export const TIME_BANK_EXTENSION_MS = 30_000;
/** SNG/MTTのタイムバンクカード枚数 */
export const SNG_TIME_BANK_CARDS = 5;
export const MTT_TIME_BANK_CARDS = 10;
export const SNG_BUY_IN = 1000;
export const SNG_SEAT_COUNT = 6;
/** オールインランアウト: 手札をテーブルアップしてから最初のストリートが開くまでの待ち時間 */
export const SHOWDOWN_TABLE_PAUSE_MS = 1400;
/** オールインランアウト: ストリート1つ開くごとの待ち時間 */
export const RUNOUT_STREET_PAUSE_MS = 1100;

// 対戦相手として着席する自動プレイヤーの名前プール。人間と絶対に見分けがつかないよう、実在プレイヤーに
// ありがちな「系統」を4つに分け、同卓時にどの系統も均等に混じるようにする(選出は下記 pickBotProfiles で
// 系統ごとにシャッフル→ラウンドロビン)。avatarKey は名前から決まる動物の絵(人間と同じ10枚)。
const BOT_NAME_GROUPS: readonly (readonly string[])[] = [
  // A. ゆるいハンドル(食べ物・動物・かわいい造語)
  [
    "たこやき", "こんぶ", "あんこ", "きなこ", "おもち", "プリン", "メロンパン", "なっとう", "せんべい", "だんご",
    "ずんだ", "らむね", "はちみつ", "みるく", "でどだむ", "ぷにぷに", "もふもふ", "ぽんず", "ぺんぎん", "くらげ",
    "しろくま", "らっこ", "ぱんだ", "たぬき", "ふくろう", "きのこ",
  ],
  // B. テキトーに付けた風(雑・打ち間違い・未設定っぽさ)
  [
    "あああああ", "ああ", "あー", "てすと", "なまえ", "ゲスト", "ぬ", "ん", "ほげ", "ふが",
    "aaaa", "asdf", "qwerty", "wwww", "zzz", "・・・", "123", "てきとう", "あいうえお", "うぇ",
    "っっ", "ぽぽ", "なし", "aaの",
  ],
  // C. ネタ(ポーカー用語いじり・お笑い系)
  [
    "ホールデム侍", "全ツッパ", "降りない男", "とりまコール", "ぶっぱ太郎", "沼", "養分", "レイズしか勝たん",
    "課金は正義", "ノールック", "フロップの妖精", "おりたくない", "万年ドベ", "初手オールイン", "チップは飾り",
    "気合いでコール", "運だけ", "まくり最強", "リバー爆弾", "実質勝ち", "たぶん勝てる", "おっつけ番長",
    "ベット魔", "全部乗せ",
  ],
  // D. ローマ字ハンドル/名前
  [
    "Akira", "ChanYasu", "Kenji", "Hiro", "Yuto", "Sho", "Kaz", "Ryo", "Taku", "NaoK",
    "DaiG", "MasaP", "Shinji", "Tatsu", "koba", "yktk", "TKG", "aki_p", "Ken1", "Shun",
    "Ryu", "Mao", "GotoH", "nabe",
    "Yamato", "Sota", "Haruki", "Kaito", "Riku", "Yuma", "Naoto", "Kouta", "Tomoya", "Shoma",
  ],
  // E. 下の名前・あだ名(ひらがな・カタカナ)
  [
    "ゆうき", "けんた", "しょう", "たくや", "みさき", "あやか", "ゆい", "はるか", "りょうた", "だいき",
    "ケンジ", "ユウタ", "ショウタ", "マサキ", "カズ", "タケシ", "ナオ", "ヒロシ", "トモ", "サトシ",
    "まっちゃん", "よっしー", "たっくん", "ゆーと", "こーへい", "けいすけ",
  ],
  // F. 英数字のハンドル(ゲーム・SNS 風)
  [
    "poker_kid", "nuts4ever", "riverrat", "allin_jp", "bluffmaster", "k_suke07", "tsubasa99", "hrk_23",
    "ace_high", "lucky7", "fishy_jp", "yuuu_p", "mk2", "dont_fold", "tilt_mode", "gtoish",
    "c_bet", "ninja_88", "sushi_p", "momo_0w0", "x_tak_x", "hk1997", "ponpoko", "shark_jr",
  ],
];

export interface BotProfile {
  readonly name: string;
  readonly avatarKey: string | null;
}

/** 全系統をまとめた一覧(互換用)。 */
export const BOT_PROFILES: readonly BotProfile[] = BOT_NAME_GROUPS.flat().map((name) => ({ name, avatarKey: animalKeyFromSeed(name) }));

// 自動プレイヤーがたまに送る自然な短いチャット。人間は勝ったときなどに一言つぶやくが、bot が完全に
// 無言だと不自然なため、低頻度で文脈に合った短文を送る(過剰にならないよう頻度は抑える)。
const BOT_CHAT_LINES = {
  win: ["ナイスポット", "もらった", "よし", "ふぅ", "取れた〜", "ありがと", "らっき", "ここは取りたかった", "gg"],
  steal: ["ごめんね", "いただき", "降ろせた", "よしよし", "もらっとく"],
} as const;

export function pickBotChatLine(kind: keyof typeof BOT_CHAT_LINES): string {
  const pool = BOT_CHAT_LINES[kind];
  return pool[Math.floor(Math.random() * pool.length)]!;
}

/**
 * 暗号学的な乱数(0以上1未満)。フレンド対戦の席とボタンはこれで決める(友達同士で「仕組まれている」と
 * 疑われないよう、予測できない乱数にする)。
 */
export function cryptoRandom(): number {
  // randomInt の幅(max − min)は 2^48 未満でなければならない(2^48 ちょうどは例外になる)。
  return randomInt(0, 2 ** 47) / 2 ** 47;
}

/** 配列をコピーしてFisher-Yatesでシャッフルした新配列を返す。 */
function shuffled<T>(arr: readonly T[], random: () => number = Math.random): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/**
 * count人ぶんのBOTプロフィールを、名前の系統(ハンドル/テキトー/ネタ/ローマ字)がなるべく均等に
 * 混ざる順序で返す。各系統を個別にシャッフルし、ラウンドロビンで先頭から取り出すため、5人程度の
 * 卓でも必ず複数系統が混在し「全員同じ雰囲気=BOTっぽさ」が出ない。count が総数を超える場合は循環する。
 */
export function pickBotProfiles(count: number): BotProfile[] {
  const groups = BOT_NAME_GROUPS.map((g) => shuffled(g));
  const order: string[] = [];
  for (let i = 0; order.length < BOT_PROFILES.length; i++) {
    for (const g of groups) if (i < g.length) order.push(g[i]!);
  }
  return Array.from({ length: count }, (_, i) => ({ name: order[i % order.length]!, avatarKey: animalKeyFromSeed(order[i % order.length]!) }));
}

/** タイムバンクまで使って長考する確率(ターン/リバーのチェック以外のみ)。200回に1回ほどに留める(オーナー指示)。 */
const TIME_BANK_CHANCE = 0.005;

/**
 * 自動プレイヤーが実際にアクションするまでの時間(ms)。中身は `botStrategy/thinkTime.ts`(実際のプレイヤーの分布から引く)。
 * ここではタイムバンクまで使う長考だけを足す。タイムバンクのある卓のターン/リバーの、チェック以外の手だけで、ごく稀。
 * 返り値が20秒を超えると、呼び出し側(scheduleBotTurn)がタイムバンクを使って延長する。
 */
export function botDecisionMs(
  street: string,
  decision: BotDecision,
  pace: number,
  /** タイムバンクの無い卓では、人間と同じく持ち時間の中で必ず動く(延長の演出をしない)。 */
  timeBank = true,
  rand: () => number = Math.random,
): number {
  const lateStreet = street === "turn" || street === "river";
  if (timeBank && lateStreet && decision.action.kind !== "check" && rand() < TIME_BANK_CHANCE) {
    return ACTION_CLOCK_MS + 1500 + rand() * 8000; // 21.5〜約29.5秒(タイムバンク使用)
  }
  return thinkMs({ street, action: decision.action, doubt: decision.doubt, pace, rand });
}

/** クライアントの席バッジ表示用に、実行したアクションを表示種別+bb換算前の額に正規化する。 */
export interface SeatActionEvent {
  seatIndex: number;
  kind: "bet" | "raise" | "call" | "check" | "fold" | "allIn";
  toAmount: number;
}

/**
 * 適用したアクションを、アクション前の公開状態を使って表示用に組み立てる。
 * コール額は「マッチした額(アクション前のcurrentBetToMatch)」、オールインは「投入後の総拠出額」。
 * ポストフロップで最初のアグレッションだけを bet、それ以外(プリフロップ/ベットに直面時)は raise と表記する。
 */
export function buildSeatAction(seatIndex: number, action: PlayerAction, pre: PublicHandState): SeatActionEvent {
  const preSeat = pre.seats.find((s) => s.seatIndex === seatIndex);
  const contribBefore = preSeat?.streetContribution ?? 0;
  const wasFacingBet = pre.currentBetToMatch > contribBefore;
  const isPreflop = pre.street === "preflop";
  const amt = action.toAmount ?? 0;
  switch (action.kind) {
    case "fold":
      return { seatIndex, kind: "fold", toAmount: 0 };
    case "call":
      return { seatIndex, kind: "call", toAmount: pre.currentBetToMatch };
    case "bet":
      return { seatIndex, kind: isPreflop || wasFacingBet ? "raise" : "bet", toAmount: amt };
    case "raise":
      return { seatIndex, kind: "raise", toAmount: amt };
    case "allIn":
      return { seatIndex, kind: "allIn", toAmount: contribBefore + (preSeat?.stack ?? 0) };
    // check・postBlind・postAnte はいずれもバッジ上は「Check」相当(強制ポストはここに来ない)。
    default:
      return { seatIndex, kind: "check", toAmount: 0 };
  }
}

/** ストリートを締めたアクション(チェックバック・コールなど)を見せてから、次のカード・ショーダウンへ進むまでの間。 */
export const STREET_CLOSE_PAUSE_MS = 900;

/**
 * ストリートを締めたアクションの直後に見せる盤面。締めた人のチップは前に出し、ボードと手番はまだ進めない。
 * 続きがあるときだけ返す(ストリートが続いている・全員降りた・オールインでボードを配り切る場合は null)。
 * 締めのアクションと次のカードを同時に配ると、画面では「Check」「Call」が一度も見えずに消えていた。
 */
export function streetCloseState(pre: PublicHandState, hand: HandEngine, seatIndex: number): PublicHandState | null {
  const post = hand.getPublicState();
  if (post.isComplete ? post.board.length > pre.board.length || hand.getResult().wonByFold : post.street === pre.street) return null;
  const after = post.seats.find((s) => s.seatIndex === seatIndex);
  return {
    ...pre,
    actingSeatIndex: null,
    potTotal: post.potTotal,
    seats: pre.seats.map((s) => {
      if (s.seatIndex !== seatIndex || !after) return s;
      const paid = Math.max(0, after.handContribution - s.handContribution);
      return {
        ...s,
        status: after.status,
        stack: s.stack - paid,
        streetContribution: s.streetContribution + paid,
        handContribution: after.handContribution,
        hasActedThisStreet: true,
      };
    }),
  };
}

/**
 * "action" イベントのACKでクライアントへ返す処理結果コード。
 * 「タップしたのに何も起きない」フリーズの原因を、どの分岐で無視/失敗したかまで
 * クライアント側の診断UIで特定できるようにするためのもの。
 */
export type ActionResultCode =
  | "OK"
  | "NOT_IN_TOURNAMENT"
  | "NO_TABLE"
  | "NO_SEAT"
  | "NO_HAND"
  | "HAND_COMPLETE"
  | "NOT_YOUR_TURN"
  | "REJECTED"
  | "HANDLER_ERROR";

export interface StagedRunoutParams {
  hand: HandEngine;
  /** オールインコールが成立した時点(=残りボード展開前)のボード枚数 */
  boardLenBefore: number;
  emitState: (state: PublicHandState) => void;
  emitShowdown: (holeCards: Record<number, string[]>) => void;
  /** ディレイ後もまだこのハンド/セッションが生きているか(次のハンドに進んでいたら中断) */
  isStillCurrent: () => boolean;
  onDone: () => void;
}

/**
 * オールインでベッティングが閉じてハンドが完了した場合の公開順の演出。TDAルール16
 * 「プレイヤーがオールインで他全員のベッティングアクションが完了したら、残りのボードが
 * 配られる前に全ハンドを直ちにテーブルアップする」に従い、
 *  1) ボードは増やさずに、公開義務のある全員の手札を先にテーブルアップ(showdownReveal)
 *  2) フロップ/ターン/リバーを1ストリートずつ間を置いて公開
 *  3) 最後に結果処理(handEnded)へ進む
 * の順でクライアントへ配信する。エンジン自体は既に完了済みなので、途中経過のstateは
 * 最終stateのボードを切り詰めたスナップショットとして合成する。
 */
export function scheduleStagedRunout(params: StagedRunoutParams): void {
  const finalState = params.hand.getPublicState();
  const stateAt = (boardLen: number): PublicHandState => ({
    ...finalState,
    board: finalState.board.slice(0, boardLen),
    isComplete: false,
  });

  // 1) まずショウダウン: ボードはオールイン成立時点のまま、手札だけを公開する
  params.emitState(stateAt(params.boardLenBefore));
  const revealedSeats = computeRevealedSeats(params.hand);
  const holeCards = Object.fromEntries(
    [...params.hand.getAllHoleCards()]
      .filter(([seat]) => revealedSeats.has(seat))
      .map(([seat, cards]) => [seat, cards.map(cardToString)]),
  );
  params.emitShowdown(holeCards);

  // 2) 残りのストリートを1つずつ公開し、3) 最後に結果処理へ進む
  let delay = SHOWDOWN_TABLE_PAUSE_MS;
  for (const boardLen of [3, 4, 5]) {
    if (boardLen <= params.boardLenBefore || boardLen > finalState.board.length) continue;
    const at = delay;
    setTimeout(() => {
      if (params.isStillCurrent()) params.emitState(stateAt(boardLen));
    }, at);
    delay += RUNOUT_STREET_PAUSE_MS;
  }
  setTimeout(() => {
    if (params.isStillCurrent()) params.onDone();
  }, delay);
}

/** 自動プレイヤー用のUserレコードを確保して返す(名前をキーにupsert)。
 * プールからランダムに重複なく選ぶため、同じ卓に「見覚えのある名前」ばかり並ばない。
 * countがプール数を超える場合のみ循環して補う。 */
export async function ensureBotUsers(
  count: number,
  offset = 0,
): Promise<{ id: string; displayName: string; avatarKey: string | null }[]> {
  void offset; // 互換のため引数は残すが、選出は系統均等のラウンドロビン化した
  const profiles = pickBotProfiles(count);
  return Promise.all(
    profiles.map(async (p) => {
      const u = await prisma.user.upsert({
        where: { email: `${p.name}@bots.meta-geo.local` },
        update: { avatarKey: p.avatarKey },
        create: { email: `${p.name}@bots.meta-geo.local`, displayName: p.name, isBot: true, avatarKey: p.avatarKey },
      });
      return { id: u.id, displayName: u.displayName, avatarKey: p.avatarKey };
    }),
  );
}

/**
 * フレンド対戦の空席を埋める自動の席(オーナー指示 2026-11-05)。名前は「ボット1」〜で、通常の対戦の名前とは
 * 絶対に重ならない(通常の名前の一覧に「ボット」で始まる名前は無い。メールも別の名前空間)。
 * フレンド対戦だけは自動の席だと分かる名前にする、というオーナーの指示による例外。
 */
export const FRIEND_BOT_NAME_PREFIX = "ボット";
export async function ensureFriendBotUsers(count: number): Promise<{ id: string; displayName: string; avatarKey: string | null }[]> {
  return Promise.all(
    Array.from({ length: count }, async (_, i) => {
      const name = `${FRIEND_BOT_NAME_PREFIX}${i + 1}`;
      const email = `friend-bot-${i + 1}@bots.meta-geo.local`;
      const avatarKey = animalKeyFromSeed(email);
      const u = await prisma.user.upsert({
        where: { email },
        update: { displayName: name, avatarKey },
        create: { email, displayName: name, isBot: true, avatarKey },
        select: { id: true, displayName: true },
      });
      return { id: u.id, displayName: u.displayName, avatarKey };
    }),
  );
}

export interface HumanPlayer {
  readonly userId: string;
  readonly displayName: string;
  readonly avatarKey: string | null;
}

/** 同卓チャットの1メッセージ。プレイヤーカードの吹き出し表示・チャットログ表示に使う。 */
export interface ChatMessage {
  seatIndex: number;
  userId: string;
  displayName: string;
  text: string;
  ts: number;
}

/** チャット本文の正規化(前後空白除去・改行を空白化・最大120文字)。空なら null。 */
/** 卓のチャットの連投を止める(1人あたり10秒に5回まで)。DM は friendsApi.ts。 */
export const chatLimit = new RateLimiter(5, 10_000);

export function sanitizeChatText(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.replace(/\s+/g, " ").trim().slice(0, 120);
  return text.length > 0 ? text : null;
}

/** 診断ログ用: 循環参照等で JSON.stringify が失敗しても落ちないよう安全化する。 */
export function safeStringify(v: unknown): string {
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

/**
 * ハンド完了処理が失敗したときの診断スナップショット(SNG/MTT共通)。盤面・各席の状態/拠出/
 * スタック・ポット内訳を getPublicState() から安全に取り出す(getResult()は副作用があるため呼ばない)。
 * 多者オールイン+サイドポットの清算不整合を、サーバーログ1枚で切り分けるために使う。
 */
export function snapshotHandForDiag(hand: HandEngine): Record<string, unknown> {
  try {
    const st = hand.getPublicState();
    return {
      street: st.street,
      board: st.board.map(cardToString),
      complete: st.isComplete,
      potTotal: st.potTotal,
      pots: st.pots.map((p) => ({ amount: p.amount, eligibleSeats: p.eligibleSeatIndexes })),
      seats: st.seats.map((s) => ({
        seat: s.seatIndex,
        id: s.playerId,
        status: s.status,
        stack: s.stack,
        handContribution: s.handContribution,
      })),
    };
  } catch (e) {
    return { snapshotError: e instanceof Error ? e.message : String(e) };
  }
}

interface HumanSeat {
  readonly userId: string;
  readonly displayName: string;
  readonly avatarKey: string | null;
  socket: Socket | null;
  timeBankCards: number;
  timeBankArmed: boolean;
  /** 離席中(自動チェック/フォールド)。他プレイヤーの画面にも「離席中」を表示するため
   * サーバーが状態を保持しplayersペイロードでブロードキャストする。 */
  away: boolean;
  left: boolean;
  done: boolean;
  /** 連続タイムアウト回数。2回連続でアクションが時間切れになると自動で離席状態にする。
   * 自分でアクションすると0にリセット。 */
  consecutiveTimeouts: number;
}

interface SeatPlayer {
  readonly seatIndex: number;
  readonly userId: string;
  readonly displayName: string;
  readonly avatarKey: string | null;
  readonly isBot: boolean;
}

/** フレンド対戦の最終順位の1行(1位から順)。 */
export interface PrivateStanding {
  readonly userId: string;
  readonly displayName: string;
  readonly avatarKey: string | null;
  readonly place: number;
}

/**
 * フレンド対戦(ルームのホストが決めた設定で遊ぶ卓)。参加費・賞金は無く、成績(収支・偏差値・
 * ランキング)には数えない。ハンドは GEO のデータベースのために記録する(`gameType: "private"`)。
 */
export interface PrivateGameOptions {
  readonly roomCode: string;
  readonly startingStack: number;
  readonly levelDurationMs: number;
  readonly chat: boolean;
  readonly timeBank: boolean;
  /** 空席を自動で埋める席の数(ホストが選ぶ)。 */
  readonly autoSeats: number;
  /** 最大人数(途中から座れるのはこの人数まで)。 */
  readonly maxPlayers: number;
  /** レイトイン(途中参加)。リエントリーもこの期間だけ。 */
  readonly lateEntry: boolean;
  /** レイトインはこのレベルの終わりまで。 */
  readonly lateEntryUntilLevel: number;
  readonly reentry: boolean;
  /** リエントリーの回数。null は無制限。 */
  readonly reentryLimit: number | null;
  /** 優勝が決まったとき(または全員が抜けて終わったとき)に、順位を添えて呼ぶ。 */
  readonly onFinished: (standings: PrivateStanding[]) => void;
  /** 途中から席に着いたとき(ロビーが再接続の戻り先として覚える)。 */
  readonly onSeated?: (userId: string) => void;
}

/** 最後の1人が残ったとき、まだリエントリーできる人を待つ時間(オーナー確定: 15秒)。 */
export const PRIVATE_REENTRY_WAIT_MS = 15_000;

export interface TableSessionConfig {
  readonly io: Server;
  readonly seatCount: number;
  readonly humans: HumanPlayer[];
  /** SNG の階層(参加費・初期スタック・レベル時間・チャット/タイムバンクの有無)。省略時は参加費1,000の卓。 */
  readonly tier?: SngTier;
  /** フレンド対戦の卓として動かす(階層の設定の代わりにホストの設定を使う)。 */
  readonly private?: PrivateGameOptions;
}

/** ロビーが扱うゲームセッションの共通インターフェース(SNG/MTT)。 */
export interface GameSession extends WatchableSession {
  isFinished(): boolean;
  /** 指定ユーザーの結果が確定済みか(バスト/離脱後)。trueなら新しいゲームに参加できる。 */
  isUserDone(userId: string): boolean;
  attachHuman(socket: Socket, userId: string): void;
  /** チップを破棄してゲームから離脱する(以降は自動フォールドで消化)。 */
  leave(userId: string): void;
}

/**
 * 1卓分(SNG)のゲーム進行を管理する。マッチングで集まった複数の人間プレイヤー+BOTで
 * 6人卓を構成する。プライズは固定(1位$4,000 / 2位$2,000)。
 */
export class TableSession implements GameSession {
  private tournament: Tournament | null = null;
  private hand: HandEngine | null = null;
  /** 直前のショーダウンで手をめくる演出の長さ(次のハンドをその分だけ遅らせる)。 */
  private showdownExtraMs = 0;
  /** 研究用: 今のハンドの各アクションの時刻(思考時間・時間切れ・タイムバンク)。 */
  private clock: HandActionClock | null = null;
  private dbTournamentId: string | null = null;
  private players = new Map<number, SeatPlayer>();
  private humansBySeat = new Map<number, HumanSeat>();
  // 自主的にハンドを公開(ショウ)する席・カード。プレイ中に本人が手札の1枚ずつを個別に
  // タップして意思表示し(片方だけ・両方どちらも可)、ハンド終了時に公開義務の有無に
  // かかわらずタップされたカードだけを公開する。ハンド開始ごとにリセットする。
  private readonly showRequests = new Map<number, Set<number>>();
  /** 同卓チャットのログ(直近50件)。再接続時にまとめて送る。 */
  private chatLog: ChatMessage[] = [];
  private finished = false;
  private turnTimer: ReturnType<typeof setTimeout> | null = null;
  /** ストリートを締めたアクションを見せている間(この間は操作を受け付けない)。 */
  private streetPause = false;
  /** 直近に配信した手番クロック。再接続(attachHuman)時に、まだ有効なら新ソケットへ再送して復帰後の時計を正しく動かす。 */
  private lastTurn: { seatIndex: number; endsAt: number; durationMs: number; timeBank: boolean } | null = null;
  private levelEndsAt = 0;
  /**
   * ハンド履歴のDB書き込みを卓の進行から切り離すための直列キュー。
   * 進行(finishHand)はこの完了を待たないが、キューで直列化することで
   * 1セッションあたりの同時接続数を1に抑え、プール枯渇を防ぐ。
   */
  private recordQueue: Promise<void> = Promise.resolve();

  readonly gameType: "sng" | "private";
  readonly tier: SngTier;
  private readonly privateOptions: PrivateGameOptions | null;
  /** 席とボタンを決める乱数。フレンド対戦は暗号学的な乱数を使う。 */
  private readonly random: () => number;
  /** フレンド対戦: 次のハンドの前に座らせる人(レイトイン・リエントリー)。 */
  private readonly pendingSeats: { player: HumanPlayer; socket: Socket | null }[] = [];
  /** フレンド対戦: 観戦している人(席の無い人)。userId → ソケット。 */
  private readonly spectators = new Map<string, Socket>();
  /** 観戦だけで入った人。座らないが、ほかの人に伝えられないよう手札は最後まで見せない。 */
  private readonly watchOnly = new Set<string>();
  /** フレンド対戦: リエントリーした回数。 */
  private readonly reentriesUsed = new Map<string, number>();
  /** フレンド対戦: 「リエントリーしない」を選んだ人。 */
  private readonly declinedReentry = new Set<string>();
  /** フレンド対戦: 最後の1人が残ったあと、リエントリーを待っている間のタイマー。 */
  private reentryWaitTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly tierConfig: SngTierConfig;
  readonly buyIn: number;
  /** 1位から順の賞金(参加費×4 / ×2)。 */
  private readonly payouts: { place: number; amount: number }[];
  /** アイコンの銀枠・金枠(資格者のみ)。卓の開始時に全員分を引いておき、全員同じ形で配る。 */
  private frames = new Map<string, EliteFrame | null>();
  /** 席に出すレート(chess.com と同じ単位)。全員ぶん(自動の席も同じ扱い)。 */
  private ratings = new Map<string, number>();
  private readonly seatCount: number;
  private readonly configHumans: HumanPlayer[];
  /** BOTを座らせる席番号(人間の席をシャッフルで決めた残り)。start()でBOTを埋める順に使う。 */
  private readonly botSeats: number[];
  private readonly io: Server;
  private readonly roomId = `table:${randomUUID()}`;
  /** 進行フェーズ記録上のこのセッションの識別子(/api/diagnostics で卓を追うためのキー)。 */
  private readonly diagScope = `sng:${this.roomId.slice(6, 14)}`;

  constructor(config: TableSessionConfig) {
    this.io = config.io;
    this.seatCount = config.seatCount;
    this.configHumans = config.humans;
    this.tier = config.tier ?? "regular";
    this.privateOptions = config.private ?? null;
    this.gameType = this.privateOptions ? "private" : "sng";
    this.random = this.privateOptions ? cryptoRandom : Math.random;
    this.tierConfig = this.privateOptions
      ? {
          ...SNG_TIERS.regular,
          buyIn: 0,
          startingStack: this.privateOptions.startingStack,
          levelDurationMs: this.privateOptions.levelDurationMs,
          autoFill: false,
          chat: this.privateOptions.chat,
          timeBank: this.privateOptions.timeBank,
          requirement: null,
        }
      : SNG_TIERS[this.tier];
    this.buyIn = this.tierConfig.buyIn;
    this.payouts = this.privateOptions ? [] : sngPayouts(this.buyIn);

    // 席割当はシャッフルする。人間を常にseat 0から詰めると、数戦見ただけで「自分の後ろは全部
    // 自動プレイヤー」と分かってしまう。全席をランダムに並べ替え、先頭から人間、残りをBOT席とする。
    // フレンド対戦は自動で埋める席の数をホストが決めるので、残りの席は空けたままにする。
    const seatOrder = shuffled(Array.from({ length: this.seatCount }, (_, i) => i), this.random);
    const humanSeats = seatOrder.slice(0, this.configHumans.length);
    const autoSeats = this.privateOptions
      ? Math.max(0, Math.min(this.privateOptions.autoSeats, this.seatCount - this.configHumans.length))
      : this.seatCount - this.configHumans.length;
    this.botSeats = seatOrder.slice(this.configHumans.length, this.configHumans.length + autoSeats);

    // 人間の席とHumanSeatはコンストラクタで同期的に確保する(start()を待つとattachHumanが
    // start()より先に呼ばれた場合に無視されてしまうため)。BOT席とトーナメント作成は
    // start()側で非同期に行う。
    this.configHumans.forEach((h, i) => {
      const seatIndex = humanSeats[i]!;
      this.players.set(seatIndex, { seatIndex, userId: h.userId, displayName: h.displayName, avatarKey: h.avatarKey, isBot: false });
      this.humansBySeat.set(seatIndex, {
        userId: h.userId,
        displayName: h.displayName,
        avatarKey: h.avatarKey,
        socket: null,
        // タイムバンクは High Roller / Super High Roller の卓と、ホストがオンにしたフレンド対戦だけ。
        timeBankCards: this.tierConfig.timeBank ? SNG_TIME_BANK_CARDS : 0,
        timeBankArmed: false,
        away: false,
        left: false,
        done: false,
        consecutiveTimeouts: 0,
      });
    });
  }

  isFinished(): boolean {
    return this.finished;
  }

  isUserDone(userId: string): boolean {
    if (this.finished) return true;
    const h = [...this.humansBySeat.values()].find((x) => x.userId === userId);
    return h ? h.done || h.left : true;
  }

  /** 進行フェーズを1件記録する(停止時に「どの段で詰まったか」を特定するための実測値)。 */
  private phase(phase: ProgressPhase, detail?: Record<string, unknown>): void {
    recordPhase(this.diagScope, phase, detail);
  }

  private allHumansDone(): boolean {
    // フレンド対戦では、飛んだ人がまだリエントリーできる間は終わらせない(自動の席どうしで畳まない)。
    if (this.privateOptions && (this.reentryCandidates().length > 0 || this.pendingSeats.length > 0)) return false;
    return [...this.humansBySeat.values()].every((h) => h.done || h.left);
  }

  /** マッチング完了後に呼ばれる: 残りの席をBOTで埋めてトーナメントを即座に開始する。 */
  async start(): Promise<void> {
    try {
      await this.startInternal();
    } catch (err) {
      // 開始途中で失敗した卓は「死んだまま activeSessions に残り、そのユーザーが二度と新しい
      // ゲームに参加できない」状態を生む(H5)。finished を立てておけば、handleJoinGame が
      // 「既存セッションは終了済み」と判断して新規作成へ進み、定期掃除でも除去される。
      this.finished = true;
      throw err;
    }
  }

  private async startInternal(): Promise<void> {
    const botCount = this.botSeats.length;
    const botUsers = botCount > 0 ? await (this.privateOptions ? ensureFriendBotUsers(botCount) : ensureBotUsers(botCount)) : [];
    botUsers.forEach((u, i) => {
      // 人間の席をシャッフルで決めた残り(botSeats)へBOTを座らせる。人間が常にseat 0という
      // 固定パターンを作らないため。
      const seatIndex = this.botSeats[i]!;
      this.players.set(seatIndex, { seatIndex, userId: u.id, displayName: u.displayName, avatarKey: u.avatarKey, isBot: true });
    });

    this.tournament = new Tournament({
      seatCount: this.seatCount,
      players: [...this.players.values()].map((p) => ({ playerId: p.userId, displayName: p.displayName, seatIndex: p.seatIndex })),
      startingStack: this.tierConfig.startingStack,
      // フレンド対戦は1ハンド目のボタンも乱数で決める(公正さのため)。
      ...(this.privateOptions ? { random: this.random } : {}),
    });
    try {
      this.frames = await getEliteFrames([...this.players.values()].map((p) => p.userId));
    } catch (err) {
      console.error("[sng] failed to load avatar frames:", err);
    }
    try {
      this.ratings = await getRatings([...this.players.values()].map((p) => p.userId));
    } catch (err) {
      console.error("[sng] failed to load ratings:", err);
    }

    const dbTournament = await prisma.tournament.create({
      data: {
        seatCount: this.seatCount,
        startingStack: this.tournament.getSeats()[0]!.stack,
        status: "running",
        gameType: this.gameType,
        buyIn: this.buyIn,
        tier: this.privateOptions ? "private" : this.tier,
        payouts: this.payouts.map((p) => p.amount),
      },
    });
    this.dbTournamentId = dbTournament.id;
    await prisma.tournamentEntry.createMany({
      data: [...this.players.values()].map((p) => ({ tournamentId: dbTournament.id, userId: p.userId, seatIndex: p.seatIndex })),
    });

    // フレンド対戦は参加費を取らない(バンクロールは一切動かさない)。
    if (!this.privateOptions) {
      for (const h of this.configHumans) {
        await recordBuyIn({ userId: h.userId, tournamentId: dbTournament.id, amount: this.buyIn });
      }
    }

    this.io.to(this.roomId).emit("players", { players: this.playersPayload() });
    this.scheduleLevelAdvance();
    this.beginNextHand();
  }

  attachHuman(socket: Socket, userId: string): void {
    const entry = [...this.humansBySeat.entries()].find(([, h]) => h.userId === userId);
    if (!entry) return;
    const [seatIndex, human] = entry;
    human.socket = socket;
    // 再接続したら離席状態を解除し、連続タイムアウトもリセット(戻ってきたので通常プレイに復帰)。
    human.consecutiveTimeouts = 0;
    if (human.away) {
      human.away = false;
      this.io.to(this.roomId).emit("players", { players: this.playersPayload() });
    }
    void socket.join(this.roomId);
    // 同じソケットで attachHuman が二度呼ばれても、アクション/チャットがN重処理されないよう、
    // 先に自分が張るゲームイベントを剥がしてから登録し直す。`disconnect` はここで消すと
    // index.ts の接続数カウンタまで剥がしてしまうため対象外にする(重複しても早期returnで無害)。
    socket.removeAllListeners("action");
    socket.removeAllListeners("timeBankArm");
    socket.removeAllListeners("sitOut");
    socket.removeAllListeners("chat");
    socket.removeAllListeners("showCards");
    socket.removeAllListeners("favoriteHand");
    socket.removeAllListeners("reEntry");
    socket.removeAllListeners("declineReEntry");
    if (this.privateOptions) {
      socket.on("reEntry", () => {
        this.requestSeat({ userId: human.userId, displayName: human.displayName, avatarKey: human.avatarKey }, socket);
      });
      socket.on("declineReEntry", () => this.declineReentry(human.userId));
    }
    socket.on("action", (action: PlayerAction, ack?: unknown) => {
      // 自分でアクションしたら連続タイムアウトをリセット。タイムアウトで離席状態になっていた
      // 場合は自動的に復帰させる(全員の画面の「離席中」も解除)。
      human.consecutiveTimeouts = 0;
      if (human.away) {
        human.away = false;
        this.io.to(this.roomId).emit("players", { players: this.playersPayload() });
      }
      // クライアントのフリーズ診断用ACK。どの分岐で処理が終わったかを必ず返す。
      const code = this.streetPause ? "NOT_YOUR_TURN" : this.handlePlayerAction(seatIndex, action);
      if (typeof ack === "function") {
        try {
          (ack as (res: { ok: boolean; code: ActionResultCode }) => void)({ ok: code === "OK", code });
        } catch {
          /* ACK送信失敗でゲーム進行を止めない */
        }
      }
    });
    socket.on("timeBankArm", (payload: { armed?: boolean }) => {
      if (!this.tierConfig.timeBank) return;
      human.timeBankArmed = Boolean(payload?.armed);
    });
    socket.on("sitOut", (payload: { away?: boolean }) => {
      human.away = Boolean(payload?.away);
      // 離席状態は全員の画面に反映する(座席に「離席中」を表示するため)。
      this.io.to(this.roomId).emit("players", { players: this.playersPayload() });
    });
    socket.on("chat", (payload: { text?: string }) => {
      if (!this.tierConfig.chat) return;
      const text = sanitizeChatText(payload?.text);
      if (!text) return;
      if (!chatLimit.allow(human.userId)) {
        socket.emit("chatRejected");
        return;
      }
      const msg: ChatMessage = { seatIndex, userId: human.userId, displayName: human.displayName, text, ts: Date.now() };
      this.chatLog.push(msg);
      if (this.chatLog.length > 50) this.chatLog.shift();
      this.io.to(this.roomId).emit("chat", msg);
    });
    // いま(または直前)のハンドを、履歴のお気に入りに入れる・外す。
    socket.on("favoriteHand", (payload: { on?: boolean }, ack?: unknown) => {
      const started = [...(this.tournament?.getEvents() ?? [])].reverse().find((e) => e.type === "handStarted") as { handNumber: number } | undefined;
      const id = this.dbTournamentId;
      const saved =
        id && started ? setLiveHandFavorite(human.userId, id, started.handNumber, payload?.on === true) : Promise.reject(new Error("no hand"));
      saved.then(
        () => typeof ack === "function" && ack({ ok: true }),
        () => typeof ack === "function" && ack({ ok: false }),
      );
    });
    // ハンドショウ: 本人がプレイ中に手札の1枚ずつをタップして自主公開の意思をトグルする。
    // 記録のみ行い(他者へは即時通知しない)、ハンド終了時にまとめて公開する。
    socket.on("showCards", (payload: { show?: boolean; cardIndex?: number }) => {
      if (!this.hand || this.hand.isHandComplete()) return;
      const cardIndex = payload?.cardIndex;
      if (cardIndex !== 0 && cardIndex !== 1) return;
      if (payload?.show === false) {
        const seatSet = this.showRequests.get(seatIndex);
        seatSet?.delete(cardIndex);
        if (seatSet && seatSet.size === 0) this.showRequests.delete(seatIndex);
      } else {
        let seatSet = this.showRequests.get(seatIndex);
        if (!seatSet) {
          seatSet = new Set<number>();
          this.showRequests.set(seatIndex, seatSet);
        }
        seatSet.add(cardIndex);
      }
    });
    socket.on("disconnect", () => {
      if (human.socket !== socket) return;
      human.socket = null;
      // タスクキル/アプリ終了/リフレッシュなどで切断された場合は自動で離席状態にする(全員の画面に
      // 「離席中」表示)。手番は時間切れで自動チェック/フォールドされるが、席そのものは保持し続ける。
      if (!human.away && !human.left) {
        human.away = true;
        this.io.to(this.roomId).emit("players", { players: this.playersPayload() });
      }
      // 重要: 切断だけでは絶対にトーナメントから離脱させない(オーナー指示)。ページのリフレッシュや
      // 一時的な回線断で持ちチップを失わないよう、離脱は「チップ破棄」ボタン(明示的なleaveGame)か
      // バスト時のみとする。切断中もバストするまで席は残り、再接続すればいつでも卓へ戻れる。
    });

    if (this.players.size > 0) socket.emit("players", { players: this.playersPayload() });
    if (this.tournament) socket.emit("levelUp", { level: this.currentLevel(), endsAt: this.levelEndsAt });
    this.broadcastTournamentInfo();
    if (this.tierConfig.chat && this.chatLog.length > 0) socket.emit("chatLog", { messages: this.chatLog });
    // タイムバンクの無い卓には送らない(届かなければクライアントはボタンを出さない)。
    if (this.tierConfig.timeBank) socket.emit("timeBank", { cards: human.timeBankCards, armed: human.timeBankArmed });
    if (this.hand) {
      socket.emit("state", this.hand.getPublicState());
      if (this.hand.getPublicState().seats.some((seat) => seat.seatIndex === seatIndex)) {
        socket.emit("yourCards", { seatIndex, cards: this.hand.getSeatHoleCards(seatIndex).map(cardToString) });
      }
      // 復帰後の手番クロックを正しく動かすため、まだ有効な手番タイマーを新ソケットへ再送する。
      if (this.lastTurn && this.lastTurn.endsAt > Date.now() && this.hand.getActingSeatIndex() === this.lastTurn.seatIndex) {
        socket.emit("turnTimer", this.lastTurn);
      }
    }
  }

  // ---- フレンドの「プレイを見る」(friendWatch.ts)------------------------------------------------

  watchRoom(targetId: string): string | null {
    const human = this.latestHumanOf(targetId);
    return this.tournament && !this.finished && human && !human.done && !human.left ? this.roomId : null;
  }

  blocksWatching(viewerId: string): boolean {
    if (this.finished) return false;
    if (this.pendingSeats.some((p) => p.player.userId === viewerId)) return true;
    const human = this.latestHumanOf(viewerId);
    return Boolean(human) && ((!human!.done && !human!.left) || this.canReenter(viewerId));
  }

  syncWatcher(socket: Socket, targetId: string): void {
    const seatIndex = [...this.humansBySeat.entries()].find(([, h]) => h.userId === targetId && !h.done)?.[0];
    socket.emit("players", { players: this.playersPayload() });
    if (this.tournament) socket.emit("levelUp", { level: this.currentLevel(), endsAt: this.levelEndsAt });
    this.broadcastTournamentInfo();
    if (!this.hand || seatIndex === undefined) return;
    const state = this.hand.getPublicState();
    socket.emit("state", state);
    if (state.seats.some((seat) => seat.seatIndex === seatIndex)) {
      socket.emit("yourCards", { seatIndex, cards: this.hand.getSeatHoleCards(seatIndex).map(cardToString) });
    }
    if (this.lastTurn && this.lastTurn.endsAt > Date.now() && this.hand.getActingSeatIndex() === this.lastTurn.seatIndex) {
      socket.emit("turnTimer", this.lastTurn);
    }
  }

  // ---- フレンド対戦: 途中参加(レイトイン)・リエントリー・観戦 ------------------------------------

  /** レイトイン(とリエントリー)の受付中か。レベル〇の終わりまで(オーナー確定)。 */
  private lateEntryOpen(): boolean {
    const o = this.privateOptions;
    if (!o || !o.lateEntry || this.finished) return false;
    const level = this.tournament?.getCurrentLevel().level ?? 1;
    return level <= o.lateEntryUntilLevel;
  }

  /** 生きて座っている人と、座るのを待っている人の数が最大人数に届いていないか。 */
  private hasFreeSeat(): boolean {
    const o = this.privateOptions;
    if (!o) return false;
    const alive = this.tournament ? this.tournament.getSeats().filter((s) => s.bustedAtHand === null).length : this.players.size;
    return alive + this.pendingSeats.length < o.maxPlayers;
  }

  /** この人の最新の参加(同じ人が席を移ることがあるので、後から入れた方が最新)。 */
  private latestHumanOf(userId: string): HumanSeat | null {
    let found: HumanSeat | null = null;
    for (const h of this.humansBySeat.values()) if (h.userId === userId) found = h;
    return found;
  }

  /** 飛んだこの人が、いまリエントリーできるか。 */
  canReenter(userId: string): boolean {
    const o = this.privateOptions;
    if (!o || !o.reentry || !this.lateEntryOpen() || this.declinedReentry.has(userId)) return false;
    const human = this.latestHumanOf(userId);
    if (!human || !human.done || human.left) return false;
    if (this.pendingSeats.some((p) => p.player.userId === userId)) return false;
    const used = this.reentriesUsed.get(userId) ?? 0;
    if (o.reentryLimit !== null && used >= o.reentryLimit) return false;
    return this.hasFreeSeat();
  }

  /** 飛んでいて、まだリエントリーできる人(断った人は除く)。 */
  private reentryCandidates(): string[] {
    const ids = new Set<string>();
    for (const h of this.humansBySeat.values()) if (h.done && !h.left) ids.add(h.userId);
    return [...ids].filter((id) => this.canReenter(id));
  }

  /** この人が、これから卓に座る見込みがまだあるか(あるうちは観戦で手札を見せない。オーナー確定)。 */
  private couldStillSit(userId: string): boolean {
    // 座る予約をした人(次のハンドから座る)は、もちろんまだ座る。
    if (this.pendingSeats.some((p) => p.player.userId === userId)) return true;
    if (this.latestHumanOf(userId)) return this.canReenter(userId);
    return this.lateEntryOpen() && this.hasFreeSeat();
  }

  /**
   * コードで入ってきた人・リエントリーする人を、次のハンドの前に座らせる予約をする。
   * 座れない(受付の終わり・満席)なら観戦にする。戻り値は「座る予約をした」か。
   */
  requestSeat(player: HumanPlayer, socket: Socket | null): boolean {
    if (!this.privateOptions || this.finished) return false;
    const existing = this.latestHumanOf(player.userId);
    if (existing && !existing.done && !existing.left) {
      if (socket) this.attachHuman(socket, player.userId);
      return true;
    }
    if (this.pendingSeats.some((p) => p.player.userId === player.userId)) return true;
    const ok = existing ? this.canReenter(player.userId) : this.lateEntryOpen() && this.hasFreeSeat();
    if (!ok) {
      if (socket) this.addSpectator(player.userId, socket);
      return false;
    }
    if (existing) {
      this.reentriesUsed.set(player.userId, (this.reentriesUsed.get(player.userId) ?? 0) + 1);
      // 結果画面を閉じて卓へ戻す(MTT のリエントリーと同じ合図)。座るのは次のハンドから。
      socket?.emit("reEntered");
    }
    this.pendingSeats.push({ player, socket });
    // 座る予約をしたら、この大会のフレンドのプレイは見られなくなる。
    friendWatch.viewerSeated(player.userId);
    // 座るまでの間も卓は見える(手札は見せない)。
    if (socket) this.addSpectator(player.userId, socket);
    // 最後の1人のところでリエントリーを待っていたなら、待たずに次のハンドへ。
    if (this.reentryWaitTimer) {
      this.clearReentryWait();
      this.beginNextHand();
    }
    return true;
  }

  /** 飛んだ人が「リエントリーしない」を選んだ。待っている人がいなくなれば、その場で優勝を決める。 */
  declineReentry(userId: string): void {
    if (!this.privateOptions) return;
    this.declinedReentry.add(userId);
    if (this.reentryWaitTimer && this.reentryCandidates().length === 0) {
      this.clearReentryWait();
      void this.finishTournament();
    }
  }

  /** 席の無い人として卓を見せる(観戦)。もう座る見込みの無い人には、全員の手札も見せる。 */
  addSpectator(userId: string, socket: Socket, watchOnly = false): void {
    if (!this.privateOptions) return;
    if (watchOnly) this.watchOnly.add(userId);
    this.spectators.set(userId, socket);
    void socket.join(this.roomId);
    socket.emit("spectating", { canSeeCards: !this.watchOnly.has(userId) && !this.couldStillSit(userId), watchOnly: this.watchOnly.has(userId) });
    if (this.players.size > 0) socket.emit("players", { players: this.playersPayload() });
    if (this.tournament) socket.emit("levelUp", { level: this.currentLevel(), endsAt: this.levelEndsAt });
    this.broadcastTournamentInfo();
    if (this.hand) {
      socket.emit("state", this.hand.getPublicState());
      this.sendSpectatorCards(userId, socket);
    }
    socket.removeAllListeners("reEntry");
    socket.removeAllListeners("declineReEntry");
    socket.on("disconnect", () => {
      if (this.spectators.get(userId) === socket) this.spectators.delete(userId);
    });
  }

  /** 卓につなぎ直す(ルームへの再接続)。席があれば卓へ、無ければ観戦へ。 */
  reattach(userId: string, socket: Socket): void {
    const human = this.latestHumanOf(userId);
    if (human) this.attachHuman(socket, userId);
    else if (this.pendingSeats.some((p) => p.player.userId === userId)) {
      const p = this.pendingSeats.find((x) => x.player.userId === userId)!;
      p.socket = socket;
      this.addSpectator(userId, socket);
    } else this.addSpectator(userId, socket);
  }

  /** 観戦している人(と、飛んだあと卓を見ている人)のうち、もう座る見込みの無い人へ全員の手札を送る。 */
  private sendSpectatorCards(userId: string, socket: Socket): void {
    if (!this.hand || this.watchOnly.has(userId) || this.couldStillSit(userId)) return;
    // getAllHoleCards はハンドが終わってからしか使えないので、配られている席を1つずつ引く。
    const holeCards: Record<number, string[]> = {};
    for (const seat of this.hand.getPublicState().seats) {
      holeCards[seat.seatIndex] = this.hand.getSeatHoleCards(seat.seatIndex).map(cardToString);
    }
    socket.emit("spectatorCards", { holeCards });
  }

  private broadcastSpectatorCards(): void {
    if (!this.privateOptions || !this.hand) return;
    const sent = new Set<string>();
    for (const [userId, socket] of this.spectators) {
      sent.add(userId);
      this.sendSpectatorCards(userId, socket);
    }
    for (const h of this.humansBySeat.values()) {
      if (!h.done || !h.socket || sent.has(h.userId)) continue;
      sent.add(h.userId);
      this.sendSpectatorCards(h.userId, h.socket);
    }
  }

  /** 予約された人を空いている席(ランダム)に座らせる。ハンドとハンドの間にだけ呼ぶ。 */
  private seatPendingPlayers(): void {
    const t = this.tournament;
    const o = this.privateOptions;
    if (!t || !o || this.pendingSeats.length === 0) return;
    const occupied = new Set(t.getSeats().filter((s) => s.bustedAtHand === null).map((s) => s.seatIndex));
    let changed = false;
    while (this.pendingSeats.length > 0) {
      const { player, socket } = this.pendingSeats.shift()!;
      const free = Array.from({ length: this.seatCount }, (_, i) => i).filter((i) => !occupied.has(i));
      if (occupied.size >= o.maxPlayers || free.length === 0) {
        if (socket) this.addSpectator(player.userId, socket);
        continue;
      }
      const seatIndex = free[Math.floor(this.random() * free.length)]!;
      // 同じ人の前の参加(飛んだ席)は、着順を記録済みなので外す(1人1席)。
      for (const [idx, h] of [...this.humansBySeat]) {
        if (h.userId !== player.userId) continue;
        this.humansBySeat.delete(idx);
        if (this.players.get(idx)?.userId === player.userId) this.players.delete(idx);
      }
      t.addPlayer({ playerId: player.userId, displayName: player.displayName, seatIndex });
      occupied.add(seatIndex);
      changed = true;
      this.players.set(seatIndex, { seatIndex, userId: player.userId, displayName: player.displayName, avatarKey: player.avatarKey, isBot: false });
      this.humansBySeat.set(seatIndex, {
        userId: player.userId,
        displayName: player.displayName,
        avatarKey: player.avatarKey,
        socket: null,
        timeBankCards: this.tierConfig.timeBank ? SNG_TIME_BANK_CARDS : 0,
        timeBankArmed: false,
        away: false,
        left: false,
        done: false,
        consecutiveTimeouts: 0,
      });
      this.spectators.delete(player.userId);
      if (this.dbTournamentId) {
        void prisma.tournamentEntry
          .create({ data: { tournamentId: this.dbTournamentId, userId: player.userId, seatIndex }, select: { id: true } })
          .catch((err) => console.error("[private] tournamentEntry create failed:", err));
      }
      o.onSeated?.(player.userId);
      activeGames.setActive(player.userId, "private");
      if (socket) this.attachHuman(socket, player.userId);
    }
    if (changed) {
      this.io.to(this.roomId).emit("players", { players: this.playersPayload() });
      this.broadcastTournamentInfo();
    }
  }

  /**
   * 最後の1人が残ったとき、まだリエントリーできる人がいれば15秒待つ(オーナー確定)。
   * 待つことにしたら true(呼び出し側は終わらせない)。
   */
  private waitForReentry(): boolean {
    if (!this.privateOptions || this.reentryWaitTimer) return Boolean(this.reentryWaitTimer);
    if (this.pendingSeats.length > 0) {
      setTimeout(() => this.beginNextHand(), NEXT_HAND_DELAY_MS);
      return true;
    }
    const candidates = this.reentryCandidates();
    if (candidates.length === 0) return false;
    const endsAt = Date.now() + PRIVATE_REENTRY_WAIT_MS;
    this.io.to(this.roomId).emit("privateReentryWait", { endsAt });
    this.reentryWaitTimer = setTimeout(() => {
      this.reentryWaitTimer = null;
      if (this.pendingSeats.length > 0) this.beginNextHand();
      else void this.finishTournament();
    }, PRIVATE_REENTRY_WAIT_MS);
    return true;
  }

  private clearReentryWait(): void {
    if (this.reentryWaitTimer) clearTimeout(this.reentryWaitTimer);
    this.reentryWaitTimer = null;
  }

  leave(userId: string): void {
    const entry = [...this.humansBySeat.entries()].find(([, h]) => h.userId === userId);
    if (!entry || this.finished) return;
    const [seatIndex, human] = entry;
    if (human.left) return;
    human.left = true;
    // チップを破棄しての離脱は即敗退扱いにする(自動フォールドで生き残らせない)。
    this.tournament?.forceEliminate(seatIndex);
    // 参加費(バイイン)を確実に成績へ反映するため、離脱時点で着順を確定・記録する
    // (トーナメント全体の終了を待たない=サーバー再起動でも取りこぼさない)。
    void this.recordHumanFinish(seatIndex, human);
    if (this.hand && !this.hand.isHandComplete() && this.hand.getActingSeatIndex() === seatIndex) {
      this.clock?.markAuto();
      this.handlePlayerAction(seatIndex, { kind: "fold" });
    }
  }

  /**
   * 席のプレイヤー情報。自動プレイヤーかどうかを示すフラグは **クライアントへ送らない**
   * (通信内容を見れば分かってしまうため)。相手の詳細はプロフィールAPIが誰に対しても
   * 同じ形で応答するので、クライアント側で種別を知る必要はない。
   */
  private playersPayload(): {
    seatIndex: number;
    userId: string;
    displayName: string;
    avatarKey: string | null;
    away: boolean;
    frame: EliteFrame | null;
    rating: number | null;
  }[] {
    return [...this.players.values()].map((p) => ({
      seatIndex: p.seatIndex,
      userId: p.userId,
      displayName: p.displayName,
      avatarKey: p.avatarKey,
      away: this.humansBySeat.get(p.seatIndex)?.away ?? false,
      frame: this.frames.get(p.userId) ?? null,
      rating: this.ratings.get(p.userId) ?? null,
    }));
  }

  /** いまのレベル。レベル時間は階層ごとに違うので、表示用の durationMinutes も合わせて返す。 */
  private currentLevel(): BlindLevel {
    const level = this.tournament!.getCurrentLevel();
    return { ...level, durationMinutes: this.tierConfig.levelDurationMs / 60_000 };
  }

  /** トーナメントクロック画面用の集計情報(残り人数/総数/アベレージスタック/プライズ)を配信する。 */
  private broadcastTournamentInfo(): void {
    if (!this.tournament) return;
    const seats = this.tournament.getSeats();
    const alive = seats.filter((s) => s.bustedAtHand === null);
    const remaining = alive.length;
    const totalChips = alive.reduce((sum, s) => sum + s.stack, 0);
    const averageStack = remaining > 0 ? Math.round(totalChips / remaining) : 0;
    this.io.to(this.roomId).emit("tournamentInfo", {
      remaining,
      total: seats.length,
      averageStack,
      prizePool: this.payouts,
      tournamentId: this.dbTournamentId ?? null,
      tier: this.tier,
      startingStack: this.tierConfig.startingStack,
      levelDurationMs: this.tierConfig.levelDurationMs,
      chat: this.tierConfig.chat,
    });
  }

  private isAccelerated(): boolean {
    return this.allHumansDone();
  }

  private scheduleLevelAdvance(): void {
    const tournament = this.tournament;
    if (!tournament) return;
    const level = this.currentLevel();
    const durationMs = this.tierConfig.levelDurationMs;
    this.levelEndsAt = Date.now() + durationMs;
    this.io.to(this.roomId).emit("levelUp", { level, endsAt: this.levelEndsAt });
    this.broadcastTournamentInfo();
    setTimeout(() => {
      if (!this.tournament || this.tournament.isTournamentOver() || this.finished) return;
      this.tournament.advanceToNextLevel();
      this.scheduleLevelAdvance();
    }, durationMs);
  }

  /**
   * 次のハンドを開始する。startNextHand が万一失敗しても卓が永久に止まらないよう、
   * 再試行(最大5回・2秒間隔)と、クライアントへの理由通知(tableNotice)を行う。
   * 初回失敗時は「直前ハンドの清算が未了のまま残っている」ケースに備えて清算を一度だけ再試行する。
   */
  private beginNextHand(attempt = 0): void {
    if (!this.tournament || this.finished) {
      this.phase("abortedEarlyReturn", {
        at: "beginNextHand",
        hasTournament: Boolean(this.tournament),
        finished: this.finished,
      });
      return;
    }
    this.phase("nextHandStarting", { attempt });
    // フレンド対戦: レイトイン・リエントリーで待っている人を、このハンドの前に座らせる(配るかどうかは
    // エンジンが TDA どおりに決める)。終わりの判定より先に座らせる(最後の1人のところへ戻ってくる人がいる)。
    this.clearReentryWait();
    this.seatPendingPlayers();
    if (this.tournament.isTournamentOver()) {
      this.phase("tournamentFinishing", { from: "beginNextHand" });
      void this.finishTournament();
      return;
    }
    try {
      this.hand = this.tournament.startNextHand();
      this.clock = new HandActionClock();
      // 接続が切れている人は「オンライン」に数えない。
      touchSeated(
        this.hand
          .getPublicState()
          .seats.filter((s) => !this.humansBySeat.has(s.seatIndex) || this.humansBySeat.get(s.seatIndex)?.socket)
          .map((s) => s.playerId),
      );
    } catch (err) {
      console.error(`[sng] beginNextHand failed (attempt ${attempt}):`, err);
      this.phase("nextHandFailed", {
        attempt,
        error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      });
      if (attempt === 0) {
        try {
          this.tournament.settleFinishedHand();
        } catch {
          /* 清算済み・清算対象なしなら無視 */
        }
      }
      if (attempt < 5) {
        this.io.to(this.roomId).emit("tableNotice", {
          kind: "retrying",
          message: "サーバー内部エラーのため、次のハンドの開始を再試行しています…",
        });
        setTimeout(() => this.beginNextHand(attempt + 1), 2000);
      } else {
        this.io.to(this.roomId).emit("tableNotice", {
          kind: "stalled",
          message: "サーバー内部エラーで次のハンドを開始できませんでした。アプリを再読み込みして卓へ復帰してください。",
        });
      }
      return;
    }
    this.phase("nextHandStarted", { attempt });
    this.showRequests.clear();
    this.broadcastState();
    this.broadcastTournamentInfo();
    // 開始と同時に完了したハンド(ブラインドで全員オールインの配剥け)。scheduleTurn は完了済み
    // ハンドを扱わないため、ここで精算まで進めないと卓が永久に固まる。
    if (this.hand?.isHandComplete()) {
      void this.finishHand();
      return;
    }
    this.scheduleTurn();
  }

  private currentButtonInfo(): { smallBlindSeat: number | null; bigBlindSeat: number } {
    const events = this.tournament!.getEvents();
    const started = [...events].reverse().find((e) => e.type === "handStarted") as
      | { smallBlindSeat: number | null; bigBlindSeat: number }
      | undefined;
    return started ?? { smallBlindSeat: null, bigBlindSeat: 0 };
  }

  private handlePlayerAction(seatIndex: number, action: PlayerAction): ActionResultCode {
    // タイマー/ソケット双方から呼ばれるため、例外を外へ漏らさない(漏れるとプロセス死=全ゲーム切断)。
    try {
      return this.handlePlayerActionInner(seatIndex, action);
    } catch (err) {
      console.error("[sng] handlePlayerAction failed:", err);
      // 例外でハンドが宙ぶらりんのまま卓が永久停止しないよう、必ず進行を再武装する(H7)。
      // 完了していれば精算、未完了なら手番タイマーを張り直し「時間切れ→自動処理」で先へ進める。
      try {
        if (this.hand?.isHandComplete()) void this.finishHand();
        else if (this.hand) this.scheduleTurn();
      } catch (err2) {
        console.error("[sng] recovery after handler failure also failed:", err2);
      }
      return "HANDLER_ERROR";
    }
  }

  private handlePlayerActionInner(seatIndex: number, action: PlayerAction): ActionResultCode {
    const hand = this.hand;
    if (!hand) return "NO_HAND";
    if (hand.isHandComplete()) return "HAND_COMPLETE";
    if (hand.getActingSeatIndex() !== seatIndex) return "NOT_YOUR_TURN";
    const human = this.humansBySeat.get(seatIndex);
    const preState = hand.getPublicState();
    const boardLenBefore = preState.board.length;
    let effectiveAction = action;
    try {
      hand.applyAction(seatIndex, action);
    } catch (err) {
      if (!human || human.left) {
        // 想定外の不正アクションでテーブルが止まらないよう、必ず合法なfoldにフォールバックする
        hand.applyAction(seatIndex, { kind: "fold" });
        effectiveAction = { kind: "fold" };
      } else {
        human.socket?.emit("actionError", { message: (err as Error).message });
        return "REJECTED";
      }
    }
    this.clock?.recorded(hand, seatIndex, Boolean(human));
    // ストリートを閉じるアクション(コール/チェック等)もアイコンに一瞬表示されるよう、状態更新とは
    // 別に seatAction イベントを発火する。状態のstreet変化でアクションが即消える問題を解消する。
    if (!this.isAccelerated()) {
      this.io.to(this.roomId).emit("seatAction", buildSeatAction(seatIndex, effectiveAction, preState));
    }
    const closed = this.isAccelerated() ? null : streetCloseState(preState, hand, seatIndex);
    if (hand.isHandComplete()) {
      const boardGrew = hand.getPublicState().board.length > boardLenBefore;
      // ボードが自動展開された=オールインでベッティングが閉じたケース。ルール上の順序どおり
      // 「先にショウダウン→ストリートごとにボード公開→結果処理」で配信する。
      // 全人間の結果確定後の高速消化中は演出を省いて即座に処理する。
      if (boardGrew && !this.isAccelerated()) {
        scheduleStagedRunout({
          hand,
          boardLenBefore,
          emitState: (state) => this.io.to(this.roomId).emit("state", state),
          emitShowdown: (holeCards) => this.io.to(this.roomId).emit("showdownReveal", { holeCards }),
          isStillCurrent: () => this.hand === hand && !this.finished,
          onDone: () => void this.finishHand(),
        });
      } else {
        this.afterStreetClose(closed, hand, () => {
          this.broadcastState();
          void this.finishHand();
        });
      }
    } else {
      this.afterStreetClose(closed, hand, () => {
        this.broadcastState();
        this.scheduleTurn();
      });
    }
    return "OK";
  }

  /** ストリートが締まったなら、締めたアクションを見せてから `next`。締まっていなければすぐ `next`。 */
  private afterStreetClose(closed: PublicHandState | null, hand: HandEngine, next: () => void): void {
    if (this.turnTimer) clearTimeout(this.turnTimer);
    this.turnTimer = null;
    this.streetPause = closed !== null;
    if (!closed) return next();
    this.io.to(this.roomId).emit("state", closed);
    this.turnTimer = setTimeout(() => {
      this.streetPause = false;
      if (this.hand === hand && !this.finished) next();
    }, STREET_CLOSE_PAUSE_MS);
  }

  /**
   * 手番の進行管理。BOTはディレイ後に自動アクション。人間はショットクロック(20秒)を起動し、
   * 時間切れ時にタイムバンクカードが有効(チェックON)なら1枚消費して30秒延長、
   * 使えなければ自動チェック(不可ならフォールド)。
   */
  private scheduleTurn(): void {
    this.streetPause = false;
    if (this.turnTimer) {
      clearTimeout(this.turnTimer);
      this.turnTimer = null;
    }
    const hand = this.hand;
    if (!hand || hand.isHandComplete()) return;
    const actingSeat = hand.getActingSeatIndex();
    if (actingSeat === null) return;
    this.clock?.turnStarted(actingSeat);
    const human = this.humansBySeat.get(actingSeat);

    if (!human) {
      // 実際に選ぶアクションを先に確定し、人間と同じ20秒のショットクロックの中で動かす。
      const playerId = hand.getPublicState().seats.find((s) => s.seatIndex === actingSeat)!.playerId;
      this.scheduleBotTurn(actingSeat, this.computeBotAction(actingSeat), this.botPersonaOf(playerId).pace);
      return;
    }

    if (human.left) {
      this.turnTimer = setTimeout(() => {
        if (!this.hand || this.hand.isHandComplete() || this.hand.getActingSeatIndex() !== actingSeat) return;
        this.clock?.markAuto();
        this.handlePlayerAction(actingSeat, { kind: "fold" });
      }, FAST_BOT_DELAY_MS);
      return;
    }

    this.armHumanClock(actingSeat, human, ACTION_CLOCK_MS);
  }

  /**
   * 自動プレイヤーの手番。人間と同じ20秒のショットクロックを表示し、その中の決めた時刻でアクション
   * する(早め〜ギリギリ)。20秒で決めきれない場合はタイムバンクで延長する(他プレイヤーの画面では
   * リングが延びて見える)。人間不在の卓は演出を省いて即消化する。
   */
  /** 手番クロックを卓へ配信しつつ、再接続時の再送用に最新値を保持する。 */
  /**
   * 手番クロックを卓へ配信する。`timeBank` は「この延長がタイムバンクによるもの」を表し、
   * クライアントはそれを見て演出を出す。
   *
   * 重要: このフラグは相手が誰であっても同じ条件で立てる(人間の消費でも自動プレイヤーの長考でも
   * 同じ)。ここに差を作ると、演出の出方そのものが相手の種別を推測する手掛かりになってしまう。
   */
  private emitTurnTimer(seatIndex: number, endsAt: number, durationMs: number, timeBank = false): void {
    this.lastTurn = { seatIndex, endsAt, durationMs, timeBank };
    this.io.to(this.roomId).emit("turnTimer", { seatIndex, endsAt, durationMs, timeBank });
  }

  private scheduleBotTurn(actingSeat: number, choice: BotDecision, pace: number): void {
    const act = () => {
      if (!this.hand || this.hand.isHandComplete() || this.hand.getActingSeatIndex() !== actingSeat) return;
      this.handlePlayerAction(actingSeat, choice.action);
    };
    if (this.isAccelerated()) {
      this.turnTimer = setTimeout(act, FAST_BOT_DELAY_MS);
      return;
    }
    const street = this.hand?.getPublicState().street ?? "preflop";
    const decision = botDecisionMs(street, choice, pace, this.tierConfig.timeBank);
    // 人間と全く同じ20秒のショットクロックを表示する。
    this.emitTurnTimer(actingSeat, Date.now() + ACTION_CLOCK_MS, ACTION_CLOCK_MS);
    if (decision <= ACTION_CLOCK_MS) {
      this.turnTimer = setTimeout(act, decision);
      return;
    }
    // 20秒で決めきれず、タイムバンクを使って延長する。
    this.turnTimer = setTimeout(() => {
      if (!this.hand || this.hand.isHandComplete() || this.hand.getActingSeatIndex() !== actingSeat) return;
      this.emitTurnTimer(actingSeat, Date.now() + TIME_BANK_EXTENSION_MS, TIME_BANK_EXTENSION_MS, true);
      this.turnTimer = setTimeout(act, Math.min(decision - ACTION_CLOCK_MS, TIME_BANK_EXTENSION_MS - 1000));
    }, ACTION_CLOCK_MS);
  }

  private armHumanClock(actingSeat: number, human: HumanSeat, durationMs: number, timeBank = false): void {
    const endsAt = Date.now() + durationMs;
    if (timeBank) this.clock?.timeBankUsed(actingSeat);
    this.emitTurnTimer(actingSeat, endsAt, durationMs, timeBank);
    this.turnTimer = setTimeout(() => {
      const current = this.hand;
      if (!current || current.isHandComplete() || current.getActingSeatIndex() !== actingSeat) return;

      // タイムバンクカード: チェックONかつ残枚数があれば1枚消費して延長
      if (human.timeBankArmed && human.timeBankCards > 0 && !human.left) {
        human.timeBankCards -= 1;
        human.socket?.emit("timeBank", { cards: human.timeBankCards, armed: human.timeBankArmed, consumed: true });
        this.armHumanClock(actingSeat, human, TIME_BANK_EXTENSION_MS, true);
        return;
      }

      // 連続タイムアウトを数え、2回連続で時間切れになったら自動で離席状態にする。
      human.consecutiveTimeouts += 1;
      if (human.consecutiveTimeouts >= 2 && !human.away) {
        human.away = true;
        this.io.to(this.roomId).emit("players", { players: this.playersPayload() });
      }

      const seat = current.getPublicState().seats.find((s) => s.seatIndex === actingSeat);
      const toCall = seat ? Math.max(0, current.getPublicState().currentBetToMatch - seat.streetContribution) : 0;
      this.clock?.markAuto();
      this.handlePlayerAction(actingSeat, toCall <= 0 ? { kind: "check" } : { kind: "fold" });
    }, durationMs);
  }

  /** 自動の席の個性(攻めやすさの乱数と、考える速さ)。この大会の中では変えない(大会ごとに引き直す)。 */
  private readonly botPersonas = new Map<string, BotPersona>();
  private botPersonaOf(playerId: string): BotPersona {
    let p = this.botPersonas.get(playerId);
    if (!p) {
      p = randomPersona();
      this.botPersonas.set(playerId, p);
    }
    return p;
  }

  private computeBotAction(seatIndex: number): BotDecision {
    const hand = this.hand!;
    const state = hand.getPublicState();
    const seat = state.seats.find((s) => s.seatIndex === seatIndex)!;
    const holeCards = hand.getSeatHoleCards(seatIndex);
    if (holeCards.length !== 2) return { action: { kind: "fold" }, doubt: 0 };
    const activeOpponentCount = state.seats.filter(
      (s) => s.seatIndex !== seatIndex && (s.status === "active" || s.status === "allIn"),
    ).length;
    // GTO の表(プリフロップ)と相手のレンジに対する勝率(ポストフロップ)で決める。表の無い局面は従来の判断。
    return decideStrongBotAction({
      persona: this.botPersonaOf(seat.playerId),
      quick: this.isAccelerated(),
      hand,
      seatIndex,
      seatCount: this.seatCount,
      canRaise: !seat.hasActedThisStreet,
      legacy: {
        street: state.street,
        holeCards: holeCards as unknown as readonly [Card, Card],
        board: state.board,
        currentBetToMatch: state.currentBetToMatch,
        streetContribution: seat.streetContribution,
        minRaiseToAmount: hand.getMinRaiseToAmount(),
        potBefore: state.potTotal,
        stack: seat.stack,
        canRaise: !seat.hasActedThisStreet,
        activeOpponentCount,
        bigBlind: this.tournament?.getCurrentLevel().bigBlind,
        isAggressor: lastAggressorSeat(hand.getEvents()) === seatIndex,
      },
    });
  }

  private async finishHand(): Promise<void> {
    const hand = this.hand;
    const tournament = this.tournament;
    // ここで黙って return すると次ハンドが永久に予約されず、卓がそのまま固まる。
    // とくに dbTournamentId が null(=start()中のDB書き込みが失敗)のケースは、
    // ハンドが終わるたびに必ずこの経路へ落ちるため「毎ハンド固まる」挙動になっていた。
    // 記録を残したうえで、DB記録だけ諦めて進行は続ける。
    if (!hand || !tournament || !this.dbTournamentId) {
      this.phase("abortedEarlyReturn", {
        at: "finishHand",
        hasHand: Boolean(hand),
        hasTournament: Boolean(tournament),
        hasDbTournamentId: Boolean(this.dbTournamentId),
      });
      if (hand && tournament && !this.dbTournamentId) {
        this.io.to(this.roomId).emit("tableNotice", {
          kind: "retrying",
          message: "対局記録の保存先が初期化できていないため、記録なしで進行します。",
        });
        try {
          tournament.settleFinishedHand();
        } catch {
          /* 清算済みなら無視 */
        }
        this.io.to(this.roomId).emit("handEnded", {
          result: this.serializeResult(hand),
          holeCards: {},
        });
        if (tournament.isTournamentOver()) {
          void this.finishTournament();
          return;
        }
        this.phase("nextHandScheduled", { delayMs: NEXT_HAND_DELAY_MS, withoutDb: true });
        setTimeout(() => this.beginNextHand(), NEXT_HAND_DELAY_MS);
      }
      return;
    }

    this.phase("finishHandEntered");

    // このメソッドの途中で何が失敗しても、末尾の「次のハンドをスケジュールする」処理には
    // 必ず到達させる(ここが飛ぶと、ショウダウン直後に卓が永久に固まる)。
    try {
      await this.finishHandInner(hand, tournament);
      this.phase("finishHandInnerDone");
    } catch (err) {
      this.phase("finishHandInnerDone", {
        failed: true,
        error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      });
      // 再発時に原因を追えるよう、失敗したハンドの盤面・各席の拠出/状態/スタック・ポット内訳を出力する。
      console.error(
        "[sng] finishHand failed (proceeding to next hand):",
        err,
        "\n[sng] hand diagnostics:",
        safeStringify(snapshotHandForDiag(hand)),
      );
      // 清算(settleFinishedHand)前に失敗した可能性に備えて一度だけ清算を試みる。
      try {
        tournament.settleFinishedHand();
      } catch {
        /* 清算済みなら無視 */
      }
      // 最低限の保証: ハンドを正常に完了できなかった=サーバー側の異常。この卓の人間へ参加費を返金する
      // (refundBuyInは同一トーナメント×ユーザーで1回だけの冪等処理。二重返金にはならない)。
      const tid = this.dbTournamentId;
      if (tid) {
        for (const human of this.humansBySeat.values()) {
          void refundBuyIn({ userId: human.userId, tournamentId: tid, amount: this.buyIn }).catch((e) =>
            console.error("[sng] refundBuyIn failed:", e),
          );
        }
      }
    }

    if (tournament.isTournamentOver() && this.waitForReentry()) return;
    if (tournament.isTournamentOver()) {
      this.phase("tournamentFinishing", { reason: "tournamentOver" });
      void this.finishTournament();
      return;
    }

    // 人間が誰も残っていない卓をBOTだけで回し続けない。以前はここから50ms間隔でハンドを
    // 延々と生成し続け、CPUとDB接続を空回りで食い潰していた(卓が増えるほど悪化する)。
    // 人間の着順は離脱・バスト時点で確定済みなので、残りはその場で着順を決めて即終了する。
    if (this.allHumansDone()) {
      this.phase("tournamentFinishing", { reason: "allHumansDone" });
      void this.finishTournament();
      return;
    }

    const nextDelay = NEXT_HAND_DELAY_MS + this.showdownExtraMs;
    this.showdownExtraMs = 0;
    this.phase("nextHandScheduled", { delayMs: nextDelay });
    setTimeout(() => this.beginNextHand(), nextDelay);
  }

  /** ハンド履歴の保存を直列キューへ積む(進行はこの完了を待たない)。 */
  private enqueueRecordHand(input: Parameters<typeof recordHand>[0]): void {
    this.recordQueue = this.recordQueue
      .then(() => recordHand(input))
      .then(() => undefined)
      .catch((err) => {
        console.error("[sng] recordHand failed:", err);
        // 進行は止めないが、プール枯渇(P2024)や接続不可(P1001)の決定的な証拠になるので残す。
        this.phase("recordHandSkipped", {
          reason: "saveFailed",
          error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
        });
      });
  }

  private async finishHandInner(hand: HandEngine, tournament: Tournament): Promise<void> {
    const dbTournamentId = this.dbTournamentId;
    if (!dbTournamentId) return;
    const { smallBlindSeat, bigBlindSeat } = this.currentButtonInfo();
    const events = tournament.getEvents();
    const started = [...events].reverse().find((e) => e.type === "handStarted") as
      | { handNumber: number; level: { smallBlind: number; bigBlind: number; bbAnte: number }; buttonFixedPos: number }
      | undefined;

    // BOTだけのハンドは誰も参照しない(ハンド履歴もレビューも人間の席が対象)。保存を丸ごと省いて
    // DB書き込みと接続プールの消費を止める。「このハンドに人間が着席していたか」で判定するため、
    // 直前のハンドでバストした人間の最終ハンドはきちんと保存される。
    const handHadHuman = hand.getPublicState().seats.some((s) => this.humansBySeat.has(s.seatIndex));

    if (started && handHadHuman) {
      const startingStacks = new Map<number, number>();
      for (const seat of tournament.getSeats()) startingStacks.set(seat.seatIndex, seat.stack);
      // 研究用: ハンド開始時点の生存者のスタック(精算前の値)と賞金構造。
      const aliveAtStart = tournament.getSeats().filter((s) => s.bustedAtHand === null);
      const clock = this.clock;

      this.enqueueRecordHand({
        tournamentId: dbTournamentId,
        handNumber: started.handNumber,
        buttonFixedPos: started.buttonFixedPos,
        levelSmallBlind: started.level.smallBlind,
        levelBigBlind: started.level.bigBlind,
        levelAnte: started.level.bbAnte,
        seats: [...this.players.values()]
          .filter((p) => tournament.getSeats().find((s) => s.seatIndex === p.seatIndex && s.bustedAtHand === null))
          .map((p) => ({
            seatIndex: p.seatIndex,
            userId: p.userId,
            startingStack: startingStacks.get(p.seatIndex) ?? 0,
            isSmallBlind: p.seatIndex === smallBlindSeat,
            isBigBlind: p.seatIndex === bigBlindSeat,
            wasAway: this.humansBySeat.get(p.seatIndex)?.away ?? false,
          })),
        hand,
        research: {
          startedAt: clock?.startedAt,
          endedAt: new Date(),
          playersRemaining: aliveAtStart.length,
          // 総エントリー数と賞金はトーナメント単位で1回だけ持つ(Tournament.seatCount / payouts)。ハンドごとに繰り返さない。
          fieldStacks: aliveAtStart.map((s) => s.stack),
          timings: clock?.timings,
        },
      });
      this.phase("recordHandQueued", { handNumber: started.handNumber });
    } else {
      this.phase("recordHandSkipped", { hasStartedEvent: Boolean(started), handHadHuman });
    }

    // 公開義務のある席(両カード)+ 自主公開(ショウ)を選んだ席・カードをクライアントへ公開する
    // (それ以外はマック)。ショウは片方のカードだけを選べるので、公開義務の無い席は
    // タップされたカードだけを文字列にし、もう片方はnull(伏せたまま)にする。
    const compulsorySeats = computeRevealedSeats(hand);
    const revealedHoleCards: Record<number, (string | null)[]> = {};
    for (const [seat, cards] of hand.getAllHoleCards()) {
      if (compulsorySeats.has(seat)) {
        revealedHoleCards[seat] = cards.map(cardToString);
      } else {
        const shownCardIndices = this.showRequests.get(seat);
        if (shownCardIndices && shownCardIndices.size > 0) {
          revealedHoleCards[seat] = cards.map((c, i) => (shownCardIndices.has(i) ? cardToString(c) : null));
        }
      }
    }
    this.showRequests.clear();

    tournament.settleFinishedHand();
    this.phase("settled");
    // 手を開く順番(画面はこの順に1人ずつめくる。オーナー指示)。演出の分だけ次のハンドを遅らせる。
    const showOrder = showdownOrder(hand);
    this.showdownExtraMs = showOrder.length * SHOWDOWN_REVEAL_STEP_MS;
    this.io.to(this.roomId).emit("handEnded", {
      result: this.serializeResult(hand),
      holeCards: revealedHoleCards,
      showOrder,
    });
    this.phase("handEndedEmitted");
    this.maybeBotHandEndChat(hand);

    // このハンドでバストした人間の着順・賞金を確定して個別に通知する。
    // DB障害等で失敗しても「次のハンドへ進む」流れを絶対に止めない(以前はここの例外で
    // beginNextHandのスケジュールに到達せず、ショウダウン直後に卓が固まる原因になっていた)。
    for (const [seatIndex, human] of this.humansBySeat) {
      const seat = tournament.getSeats().find((s) => s.seatIndex === seatIndex);
      if (!human.done && seat && seat.bustedAtHand !== null) {
        // ここは進行の中でDBの完了を待つ唯一の箇所。プールが枯渇していると pool_timeout まで
        // 待たされ、そのまま「次のハンドが来ない」として観測される。所要時間を必ず残す。
        const startedAt = Date.now();
        await this.recordHumanFinish(seatIndex, human).catch((err) =>
          console.error("[sng] recordHumanFinish failed:", err),
        );
        this.phase("humanFinishRecorded", { seatIndex, tookMs: Date.now() - startedAt });
      }
    }
  }

  /** 指定人間の着順確定(バスト時 or 優勝時)。SNG固定プライズを記帳し、本人へ通知する。 */
  private async recordHumanFinish(seatIndex: number, human: HumanSeat): Promise<void> {
    const tournament = this.tournament;
    if (!tournament || !this.dbTournamentId || human.done) return;
    human.done = true;

    const seat = tournament.getSeats().find((s) => s.seatIndex === seatIndex)!;
    const remaining = tournament.getSeats().filter((s) => s.bustedAtHand === null).length;
    const place = seat.bustedAtHand === null ? 1 : remaining + 1;
    const payout = this.payouts.find((p) => p.place === place)?.amount ?? 0;

    // DB書き込みが失敗しても、本人への結果通知とゲーム進行は止めない。
    try {
      // 同じ席に途中から別の人が座ることがある(フレンド対戦)ので、まだ着順の無い参加だけを更新する。
      await prisma.tournamentEntry.updateMany({
        where: { tournamentId: this.dbTournamentId, seatIndex, finishPosition: null },
        data: { finishPosition: place, payout, bustedAtHandNumber: seat.bustedAtHand },
      });
      if (payout > 0) {
        await recordPayout({ userId: human.userId, tournamentId: this.dbTournamentId, amount: payout });
      }
      // 着順が確定したので、偏差値/リーダーボードの共有キャッシュを破棄する。
      // 結果画面が偏差値と全国順位の増減を出すため、ここは必ず最新値にする必要がある。
      // (フレンド対戦は成績に数えないので捨てなくてよい)
      if (!this.privateOptions) {
        invalidateRankedEntries();
        refreshPlayerProfile(human.userId).catch((err) => console.error("[profile] refresh failed:", err));
      }
    } catch (err) {
      console.error("[sng] recordHumanFinish db write failed:", err);
    }
    // レート(入賞 = 勝ち)。フレンド対戦は数えない。
    const rating = this.privateOptions
      ? null
      : await applyTournamentRating(this.dbTournamentId, human.userId, payout > 0).catch((err) => {
          console.error("[sng] rating update failed:", err);
          return null;
        });
    if (rating) this.ratings.set(human.userId, rating.after);

    human.socket?.emit("tournamentOver", {
      winnerPlayerId: place === 1 ? human.userId : null,
      yourFinishPosition: place,
      yourPayout: payout,
      ...(rating ? { ratingBefore: rating.before, ratingAfter: rating.after } : {}),
      // フレンド対戦: まだリエントリーできるか(結果画面にボタンを出す)。
      ...(this.privateOptions ? { canReEntry: place !== 1 && this.canReenter(human.userId), reEntryCost: 0 } : {}),
    });
    // フレンド対戦の結果はルームの画面で出すので、復帰時の結果のサジェストには載せない。
    if (this.privateOptions) {
      activeGames.clearActive(human.userId);
      return;
    }
    // 離席/切断中に終了した場合に備えて結果を保存(復帰時に結果サジェスト表示)。
    activeGames.recordResult(human.userId, {
      winnerPlayerId: place === 1 ? human.userId : null,
      yourFinishPosition: place,
      yourPayout: payout,
      gameKey: "sng",
    });
  }

  private async finishTournament(): Promise<void> {
    const tournament = this.tournament;
    if (!tournament || !this.dbTournamentId || this.finished) return;
    this.finished = true;
    this.clearReentryWait();
    this.phase("sessionFinished");
    forgetPhaseScope(this.diagScope);
    if (this.turnTimer) clearTimeout(this.turnTimer);

    for (const [seatIndex, human] of this.humansBySeat) {
      if (!human.done) await this.recordHumanFinish(seatIndex, human);
    }

    // bustedAtHandが遅い(=nullなら優勝)ほど着順が良い、として並べる。
    // 人間が全員抜けて途中終了した場合は生存者が複数残るため、その中はスタックの多い順に並べる。
    const seats = [...tournament.getSeats()].sort((a, b) => {
      const aRank = a.bustedAtHand ?? Number.POSITIVE_INFINITY;
      const bRank = b.bustedAtHand ?? Number.POSITIVE_INFINITY;
      if (aRank !== bRank) return bRank - aRank;
      return b.stack - a.stack;
    });

    await Promise.all(
      seats.map(async (seat, index) => {
        if (this.humansBySeat.has(seat.seatIndex)) return; // 人間はrecordHumanFinishで確定済み
        const place = index + 1;
        const payout = this.payouts.find((p) => p.place === place)?.amount ?? 0;
        await prisma.tournamentEntry.updateMany({
          where: { tournamentId: this.dbTournamentId!, seatIndex: seat.seatIndex },
          data: {
            finishPosition: place,
            payout,
            bustedAtHandNumber: seat.bustedAtHand,
          },
        });
        // 人間と同じ計算でレートを動かす(種別で分岐しない)。
        if (!this.privateOptions) {
          await applyTournamentRating(this.dbTournamentId!, seat.playerId, payout > 0).catch((err) =>
            console.error("[sng] rating update failed:", err),
          );
        }
      }),
    );

    await prisma.tournament.update({
      where: { id: this.dbTournamentId },
      data: { status: "finished", finishedAt: new Date() },
    });
    // 棋譜解析の「!!」の材料(全員の癖)を、裏で数えておく。
    saveTournamentLeaks(this.dbTournamentId).catch((err) => console.error("[leaks] count failed:", err));

    if (this.privateOptions) {
      const standings: PrivateStanding[] = seats.map((seat, index) => {
        const p = this.players.get(seat.seatIndex);
        return {
          userId: seat.playerId,
          displayName: p?.displayName ?? seat.displayName,
          avatarKey: p?.avatarKey ?? null,
          place: index + 1,
        };
      });
      try {
        this.privateOptions.onFinished(standings);
      } catch (err) {
        console.error("[private] onFinished failed:", err);
      }
    }
  }

  /** ハンド終了時のBotの一言。オーナー指示によりBotのチャット発言は全面無効化(no-op)。 */
  private maybeBotHandEndChat(_hand: HandEngine): void {
    // Botはチャットを一切発言しない。
  }

  private serializeResult(hand: HandEngine) {
    const result = hand.getResult();
    return {
      board: result.board.map(cardToString),
      pots: result.pots.map((p) => ({ amount: p.amount, eligiblePlayerIds: p.eligiblePlayerIds })),
      payouts: Object.fromEntries(result.payouts),
      wonByFold: result.wonByFold,
    };
  }

  private broadcastState(): void {
    if (!this.hand) return;
    this.io.to(this.roomId).emit("state", this.hand.getPublicState());

    // このハンドで配られている席(飛んだ人・まだ配られていない人は含まない)。
    const dealt = new Set(this.hand.getPublicState().seats.map((seat) => seat.seatIndex));
    for (const [seatIndex, human] of this.humansBySeat) {
      // 飛んだあとも画面を開いたままの人(結果画面・観戦)には手札を送らない。送ろうとするとエンジンが
      // 「その席は無い」で例外を投げ、次のハンドの開始がそこで止まって卓ごと固まっていた。
      if (!human.socket || !dealt.has(seatIndex)) continue;
      // ショーダウン前でも自分自身のホールカードだけは常に見える
      human.socket.emit("yourCards", { seatIndex, cards: this.hand.getSeatHoleCards(seatIndex).map(cardToString) });
    }
    for (const seatIndex of dealt) {
      const human = this.humansBySeat.get(seatIndex);
      if (human) friendWatch.sendCards(human.userId, { seatIndex, cards: this.hand.getSeatHoleCards(seatIndex).map(cardToString) });
    }
    this.broadcastSpectatorCards();
  }
}
