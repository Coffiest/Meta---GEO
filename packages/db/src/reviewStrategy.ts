import {
  judgeBarrelCheck,
  judgeBet,
  judgeSpotDecision,
  readBarrelCheckSpots,
  readBetRoles,
  readDecisionSpots,
  readPotShape,
  readArticleFacts,
  readBoardChange,
  matchArticleRule,
  judgePowerNumber,
  gradePowerNumber,
  judgeCoach,
  readCallFacts,
  oddsCallGrade,
  type CoachVerdict,
  PN_MAX_STACK_BB,
  ARTICLE_RULES,
  type ArticleRule,
  type BarrelVerdict,
  type SpotVerdict,
  type StrategyVerdict,
  type BetRole,
  type BoardChange,
  type NotionGrade,
  type StrategyReason,
  type StrategyTag,
} from "@meta-geo/engine";
import { SEAT_COUNT, strategyPositionsOf, type ExtractHand } from "./reviewExtract.js";
import { squeezeFacts, squeezeRange } from "./reviewGto.js";
import { handClassLabel } from "./preflopBaseline.js";
import type { ReviewedDecision } from "./review.js";

/**
 * ポストフロップの決定に、Notion に基づく評価(9段階)を載せてバッジにする層。
 *
 * オーナー確定: **ポストフロップは GTO のEV損ではなく Notion の内容で良手/悪手を決める。**
 * どのルールにも当たらない手は評価せず、GTO のバッジのまま残す。
 *
 * 評価の中身(役割の判定・ルール表)は `@meta-geo/engine` の純関数。ここは
 * 「決定に結び付ける」と「格付けを書き換える」だけ。
 *
 * 分類はこのファイルの外で何度も書き換わる(同期の分類 → 保存済みソルバー結果のマージ →
 * GEOエクスプロイトの「芸術的」)。そのため
 *  - `attachStrategies` は解析の最初に1回、手札とアクション履歴から**評価を決定に載せる**
 *  - `applyNotionGrades` は決定だけを見て格付けを置き換える(何度呼んでも同じ結果)
 * に分け、分類が確定する各経路の最後に後者を呼ぶ。手札を持たない経路(保存済み結果のマージ)
 * でも効く。
 *
 * **全席を同じ経路で扱う。** 席の持ち主が誰であっても、判定も返る形も同一。
 */

export interface DecisionStrategy {
  /** ベットの役割。チェックの評価(ダブル/トリプルバレルを打たなかった)では null。 */
  role: BetRole | null;
  tag: StrategyTag | null;
  reason: StrategyReason | null;
  /** Notion に基づく評価。null ならどのルールにも当たらず、GTO の格付けのまま。 */
  grade: NotionGrade | null;
  boardChange: BoardChange | null;
  /** ダブル/トリプルバレルの表で評価したときの場合分け(バリィの解説の材料)。それ以外は null。 */
  barrel: BarrelVerdict | null;
  /** プローブ・ドンク・チェックレイズの表で評価したときの場合分け(バリィの解説の材料)。それ以外は null。 */
  spot: SpotVerdict | null;
  /** ノートに良し悪しの記載が無く、解説だけを付ける評価。GTOの格付けがあればそちらを残す。 */
  keepGto: boolean;
}

/** 知識ベースのルールのうち、決定に当てはまった1件(文章は画面が id で引く)。 */
export interface DecisionArticle {
  id: string;
  /** バッジ。null なら解説だけ。 */
  grade: NotionGrade | null;
  /** true なら GTO の格付けがある決定ではバッジを置き換えない。 */
  keepGto: boolean;
}

/**
 * パワーナンバーの判定(15bb 以下・誰も参加していない局面のオープン)。画面は表と一緒に解説する。
 * `pn` は表の数字。∞ は "inf"、空欄(有効M が 3 未満のときだけオールイン)は "-"(JSON で Infinity を運べないため)。
 */
export type DecisionCoach = CoachVerdict;

export interface DecisionPowerNumber {
  handClass: string;
  pn: number | "inf" | "-";
  m: number;
  playersBehind: number;
  effectiveM: number;
  correct: "push" | "fold";
  followed: boolean;
  grade: NotionGrade;
}

const VOLUNTARY = new Set(["fold", "check", "call", "bet", "raise", "allIn"]);

/**
 * 15bb 以下で、自分の前に誰も参加していない(全員フォールド)プリフロップの決定に、パワーナンバーの判定を載せる。
 * 有効M = (開始時のスタック ÷ その時点のポット[SB+BB+アンティ]) × 後ろに控えている人数。
 * 席の持ち主によって分岐しない。
 */
export function attachPowerNumbers(hand: ExtractHand, decisions: ReviewedDecision[]): void {
  const bb = hand.levelBigBlind;
  const dealt = hand.seats.filter((s) => s.holeCards.length === 2);
  for (const d of decisions) {
    d.powerNumber = null;
    if (d.street !== "preflop" || bb <= 0) continue;
    const seat = hand.seats.find((s) => s.seatIndex === d.seatIndex);
    if (!seat) continue;
    const stackBb = seat.startingStack / bb;
    if (stackBb > PN_MAX_STACK_BB) continue;
    const before = hand.actions.filter(
      (a) => a.street === "preflop" && a.sequenceNumber < d.sequenceNumber && VOLUNTARY.has(a.kind),
    );
    // 誰かが参加済み(リンプ・レイズ)、または自分が2回目の決定なら対象外。
    if (before.some((a) => a.kind !== "fold" || a.seatIndex === d.seatIndex)) continue;
    const foldedBefore = new Set(before.map((a) => a.seatIndex)).size;
    const playersBehind = dealt.length - 1 - foldedBefore;
    const handClass = handClassLabel(seat.holeCards);
    if (!handClass || playersBehind < 1) continue;
    const v = judgePowerNumber({ handClass, stackBb, potBb: d.potBb, playersBehind, action: d.actionTaken.bucket });
    if (!v) continue;
    d.powerNumber = {
      handClass,
      pn: v.pn === null ? "-" : v.pn === Infinity ? "inf" : v.pn,
      m: v.m,
      playersBehind,
      effectiveM: v.effectiveM,
      correct: v.correct,
      followed: v.followed,
      grade: gradePowerNumber(v, d.actionTaken.bucket),
    };
  }
}

/**
 * 各決定に、知識ベース(`packages/engine/knowledge/*.md`)から当てはまるルールを1つ載せる。
 * 役割(ドンク/CB 等)とボードの変化は、先に `attachStrategies` が載せたものを使う。
 */
export function attachArticles(hand: ExtractHand, decisions: ReviewedDecision[], rules: readonly ArticleRule[] = ARTICLE_RULES): void {
  const input = {
    buttonFixedPos: hand.buttonFixedPos,
    seatCount: SEAT_COUNT,
    board: hand.board,
    seats: hand.seats,
    actions: hand.actions,
    icmStage: hand.icmStage ?? null,
  };
  for (const d of decisions) {
    const street = d.street;
    const boardChange =
      d.strategy?.boardChange ?? (street === "turn" || street === "river" ? readBoardChange(street, hand.board) : null);
    const facts = readArticleFacts(input, {
      sequenceNumber: d.sequenceNumber,
      street,
      seatIndex: d.seatIndex,
      heroPos: d.heroPos,
      effStackBb: d.effStackBb,
      potBb: d.potBb,
      facingSizeBb: d.facingSizeBb,
      callOnly: d.callOnly != null,
      bucket: d.actionTaken.bucket,
      role: d.strategy?.role ?? null,
      boardChange,
    });
    const rule = matchArticleRule(rules, facts);
    d.article = rule ? { id: rule.id, grade: rule.grade, keepGto: rule.keepGto } : null;
  }
}

/**
 * 各決定に、ベットの役割と戦略判定を載せる。
 *
 * ベット/レイズに加えて、Notion に記載のある場面では**ベット以外の決定**も表で評価する
 * (「打たなかった」「コールした」も選択なので、打つべき手なら咎め、正しければ褒める):
 *  - ダブル/トリプルバレルを打てた場面のチェック
 *  - プローブ・ドンクを打てた場面のチェック
 *  - チェックしてベットに直面した場面(チェックレイズ)のコール/フォールド
 *  - チェックレイズしてコールされたあとのターンのチェック
 * それ以外の決定は null。
 */
export function attachStrategies(hand: ExtractHand, decisions: ReviewedDecision[]): void {
  const roles = readBetRoles(hand.actions, { buttonFixedPos: hand.buttonFixedPos, seatCount: SEAT_COUNT });
  const bySeq = new Map(roles.map((r) => [r.sequenceNumber, r]));
  const holeBySeat = new Map(hand.seats.map((s) => [s.seatIndex, s.holeCards]));
  const potType = readPotShape(hand.actions, { buttonFixedPos: hand.buttonFixedPos, seatCount: SEAT_COUNT }).type;

  const barrelChecks = new Map(readBarrelCheckSpots(hand.actions).map((s) => [s.sequenceNumber, s]));
  const spots = new Map(
    readDecisionSpots(hand.actions, { buttonFixedPos: hand.buttonFixedPos, seatCount: SEAT_COUNT }).map((s) => [
      s.sequenceNumber,
      s,
    ])
  );
  const toStrategy = (role: BetRole | null, v: StrategyVerdict): DecisionStrategy => ({
    role,
    tag: v.tag,
    reason: v.reason,
    grade: v.grade,
    boardChange: v.boardChange,
    barrel: v.barrel,
    spot: v.spot,
    keepGto: v.keepGto,
  });

  for (const d of decisions) {
    const facts = readCallFacts({ bigBlind: hand.levelBigBlind, seats: hand.seats, actions: hand.actions }, d.sequenceNumber);
    d.callOnly = facts && !facts.canRaise ? { callBb: facts.call / hand.levelBigBlind, potBb: facts.pot / hand.levelBigBlind } : null;
    const hole = holeBySeat.get(d.seatIndex) ?? [];
    const spr = d.potBb > 0 ? d.effStackBb / d.potBb : null;
    const spot = spots.get(d.sequenceNumber);
    const info = bySeq.get(d.sequenceNumber);
    if (info) {
      const v = judgeBet(info, hole, hand.board, {
        potType,
        spr,
        isAllIn: d.actionTaken.bucket === "allIn",
        afterCheckRaise: spot?.kind === "afterCheckRaise",
      });
      d.strategy = toStrategy(info.role, v);
      continue;
    }
    const kind = d.actionTaken.kind;
    const action = kind === "check" ? "check" : kind === "call" ? "call" : kind === "fold" ? "fold" : null;
    let v: StrategyVerdict | null = null;
    if (action) {
      // チェックレイズ後のターンは、ダブルバレルより先に見る(ノートに専用の戦略がある)。
      if (spot?.kind === "afterCheckRaise") v = judgeSpotDecision(spot, action, hole, hand.board, { potType, spr });
      const barrel = action === "check" ? barrelChecks.get(d.sequenceNumber) : undefined;
      if (!v && barrel) v = judgeBarrelCheck(barrel, hole, hand.board, spr);
      // チェックレイズの表は「レイズすべき手をコールした」を咎めるので、レイズできない場面では見ない。
      if (!v && spot && !(spot.kind === "checkRaise" && d.callOnly)) v = judgeSpotDecision(spot, action, hole, hand.board, { potType, spr });
    }
    d.strategy = v ? toStrategy(null, v) : null;
  }
  attachArticles(hand, decisions);
  attachPowerNumbers(hand, decisions);
  attachCoach(hand, decisions);
}

/**
 * コーチのルール(オーナー指示。ポットコミット・オッズ・BMCB・ポラライズ・シンバリュー・ブロックベット・
 * リバーの MDF / ブロッカー / ブラフレイズ)を載せる。判定は `@meta-geo/engine` の `judgeCoach`。
 * 使うのは手順・ボードと、その決定をした席の手札だけ(他の席の手札は見ない)。
 */
export function attachCoach(hand: ExtractHand, decisions: ReviewedDecision[]): void {
  const input = {
    buttonFixedPos: hand.buttonFixedPos,
    seatCount: SEAT_COUNT,
    bigBlind: hand.levelBigBlind,
    board: hand.board,
    seats: hand.seats.map((s) => ({ seatIndex: s.seatIndex, startingStack: s.startingStack, holeCards: s.holeCards })),
    actions: hand.actions,
  };
  for (const d of decisions) {
    try {
      const squeeze = squeezeSpotOf(hand, d);
      d.coach = judgeCoach(input, d.sequenceNumber) ?? judgeSqueeze(squeeze, d);
      if (squeeze) d.squeezeRange = squeezeRange({ ...squeeze, effStackBb: d.effStackBb });
      // 降りた判定(オッズ)は、チェックレイズの表で良し悪しが決まっている手(バリュー・ブラフ候補)には使わない。
      // 表が優先(オーナーの戦略)。表に無い手(foldNotListed)と、表の無い局面にだけ使う。
      const spot = d.strategy?.spot;
      if (d.coach?.id === "oddsFold" && spot && !(spot.kind === "checkRaise" && spot.situation === "foldNotListed")) {
        d.coach = null;
      }
      // コールの判定の「レイズする手だったか」は、チェックレイズの表があれば表で決める(オーナーの戦略)。
      if (d.coach?.id === "oddsCall" && spot?.kind === "checkRaise" && d.coach.requiredEquity != null && d.coach.equity != null) {
        const raiseOption = spot.hand === "value" || spot.hand === "bluff";
        const g0 = oddsCallGrade(d.coach.requiredEquity, d.coach.equity);
        d.coach = { ...d.coach, raiseOption, checkRaiseOk: raiseOption, grade: raiseOption && g0 === "best" ? "inaccuracy" : g0 };
      }
      // シンバリューの勝率判定は、Notion の表がそのベットを評価していればそちらを優先する(オーナーの戦略)。
      if (d.coach?.id === "thinValue" && d.strategy?.grade) d.coach = null;
    } catch (err) {
      console.error("[review] coach rule failed:", err);
      d.coach = null;
    }
  }
}

/**
 * Notion の評価で、格付けを置き換える。
 *
 * - **GTOの分類が無い決定(マルチウェイ等)にも付ける。** ポストフロップは Notion で判定する方針のため。
 *   このとき `evLossBb` は null のまま(GTO精度の平均には入らない。件数には入る)。
 * - `evLossBb` はそのまま残す。数字はGTO由来の事実で、バッジだけが Notion の評価になる。
 * - `keepGto` の評価(チェックレイズの表に無い手のコール/フォールドなど)は、GTOの格付けがあれば上書きしない。
 */
export function applyNotionGrades(decisions: ReviewedDecision[]): void {
  for (const d of decisions) {
    // コーチのルール(ポットコミットは無条件で大悪手 など)。どの評価よりも優先する(オーナー指示)。
    if (d.coach?.grade) {
      d.classification = d.coach.grade;
      continue;
    }
    // 15bb 以下のオープンは、パワーナンバーで格付けする(オーナー指示。GTO の表・記事より優先)。
    if (d.powerNumber) {
      d.classification = d.powerNumber.grade;
      continue;
    }
    const g = d.strategy?.grade;
    if (!g) {
      applyArticleGrade(d);
      continue;
    }
    // 解説だけの評価(ノートに良し悪しの記載が無い)は、GTOの格付けがあればそちらを残す。
    if (d.strategy?.keepGto && d.classification !== null && d.classification !== g) continue;
    d.classification = g;
  }
}

/**
 * 知識ベースのルールのバッジ。Notion の評価が無い決定にだけ効く(Notion > 記事 > GTO)。
 * `keepGto` のルールは、GTO の格付けがあればそちらを残す。
 */
function applyArticleGrade(d: ReviewedDecision): void {
  const a = d.article;
  if (!a?.grade) return;
  if (a.keepGto && d.classification !== null) return;
  d.classification = a.grade;
}

interface SqueezeSpot {
  openerPos: string;
  callerPos: string;
  heroPos: string;
  handClass: string;
}

/** スクイーズできる場面(オープン1回 + コール1人以上のあとに自分の番。自分はまだ動いていない)か。 */
function squeezeSpotOf(hand: ExtractHand, d: ReviewedDecision): SqueezeSpot | null {
  // レイズできない場面(オープンが自分の残り以上)では、スクイーズという選択が無い。
  if (d.street !== "preflop" || d.callOnly) return null;
  let opener: number | null = null;
  let openerAllIn = false;
  let caller: number | null = null;
  for (const a of hand.actions) {
    if (a.sequenceNumber >= d.sequenceNumber) break;
    if (a.street !== "preflop" || a.kind === "postBlind" || a.kind === "postAnte") continue;
    if (a.seatIndex === d.seatIndex && a.kind !== "fold") return null;
    if (a.kind === "bet" || a.kind === "raise" || a.kind === "allIn") {
      if (opener !== null) return null;
      opener = a.seatIndex;
      openerAllIn = a.kind === "allIn";
    } else if (a.kind === "call" && opener !== null) caller ??= a.seatIndex;
  }
  if (opener === null || openerAllIn || caller === null) return null;
  const seat = hand.seats.find((s) => s.seatIndex === d.seatIndex);
  const handClass = seat ? handClassLabel(seat.holeCards) : null;
  const pos = strategyPositionsOf(hand);
  const openerPos = pos.get(opener);
  const callerPos = pos.get(caller);
  const heroPos = pos.get(d.seatIndex);
  return handClass && openerPos && callerPos && heroPos ? { openerPos, callerPos, heroPos, handClass } : null;
}

/**
 * スクイーズの場面(オープン1回 + コール1人以上のあとに自分の番。自分はまだ動いていない)の判定(オーナー指示)。
 * スクイーズはオープンレンジの上位半分くらいの強さが目安。上位半分ならスクイーズ、届かなくても GTO でコールの手ならコール、
 * どちらでもなければフォールド。
 */
function judgeSqueeze(spot: SqueezeSpot | null, d: ReviewedDecision): CoachVerdict | null {
  if (!spot) return null;
  const f = squeezeFacts({ openerPos: spot.openerPos, heroPos: spot.heroPos, handClass: spot.handClass, effStackBb: d.effStackBb });
  if (!f) return null;
  const kind = d.actionTaken.kind;
  const action = kind === "raise" || kind === "bet" || kind === "allIn" ? "squeeze" : kind === "call" ? "call" : kind === "fold" ? "fold" : null;
  if (!action) return null;
  // A5s・A4s は、A のブロッカーとして軽くスクイーズしてよい(レンジの画面の「b」と同じ)。
  const blocker = action === "squeeze" && (spot.handClass === "A5s" || spot.handClass === "A4s");
  const correct = f.inTopHalf || blocker ? "squeeze" : f.inCallRange ? "call" : "fold";
  const grade: NotionGrade =
    action === correct
      ? "best"
      : correct === "squeeze"
        ? action === "call"
          ? "inaccuracy"
          : "mistake"
        : correct === "call"
          ? "inaccuracy"
          : "mistake";
  return { id: "squeeze", grade, street: "preflop", squeeze: { ...f, correct } };
}
