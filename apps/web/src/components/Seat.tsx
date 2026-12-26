"use client";

import { TurnPulse } from "@/components/effects/TurnPulse";
import { formatEquity } from "@/lib/runoutEquity";
import { ClassificationBadge } from "@/components/review/ClassificationBadge";
import { CLASSIFICATION_META, type Classification } from "@/lib/classification";

/** 解説中の席の枠の色。評価のバッジと同じ色にする(評価が無ければアクセント)。 */
function focusColor(classification: string | null): string {
  return (classification && CLASSIFICATION_META[classification as Classification]?.color) || "rgb(var(--accent))";
}
import { useEffect, useRef, useState, type ReactNode } from "react";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { SPRING_MOVE, SPRING_SNAPPY, SPRING_THROW } from "@/lib/motion";

/** オールインマーカーの画像。原画 public/table/allin_marker_source.png から scripts/table-markers.py で書き出した版。 */
const ALLIN_MARKER_SRC = "/table/allin_marker_v1.png";
import { runCardMotion, useTremble } from "@/lib/cardMotion";
import { PlayingCard } from "./PlayingCard";
import { Avatar } from "./Avatar";
import { formatAmount, formatBb, formatChips, type AmountDisplayMode } from "@/lib/format";

/**
 * 席ピル用のスタック表記。100bb以上は小数を落として桁を詰める。
 * 席ピルは席の幅(w-24)に収める必要があり、"148.8bb" の1桁が隣席との重なりを生むため。
 * 点数(chips)モードでは素の点数を表示する(100万点以上だけ "1.2M" に丸めて幅を守る)。
 */
function compactStack(stack: number, bigBlind: number, mode: AmountDisplayMode): string {
  // 点数表示は全部の桁を出す(オーナー指示)。名札が桁に合わせて広がるので、はみ出さない。
  if (mode === "chips") return formatChips(stack);
  if (!bigBlind) return "0bb";
  const bb = stack / bigBlind;
  // 10bb以上は小数を落とす。深いスタックで0.1bbの差を読む場面は無く、
  // 桁が1つ増えるだけで席ピルが隣席へはみ出す。10bb未満はプッシュ判断に効くので残す。
  if (bb >= 10) return `${Math.round(bb)}bb`;
  return formatBb(stack, bigBlind);
}
import { useI18n } from "@/lib/i18n";
import { useMarking } from "@/lib/markings";
import { ACTING_SCALE, SEAT_BOX } from "./table3d/geometry";
import { Icon } from "./Icon";

/** 席の下に出す参加率・レイズ率(0〜1)。 */
export interface SeatHud {
  vpip: number;
  pfr: number;
}

/** 卓上バッジの種別。敗北を宣言するトーンは持たない(負けはスタックが語る)。 */
export type SeatBadgeTone = "raise" | "call" | "fold" | "win";

export interface SeatBadge {
  text: string;
  tone: SeatBadgeTone;
  /** チップを出すアクション(ベット/レイズ/コール/オールイン)か。出すときはチップのアイコンを添える。 */
  chips?: boolean;
}

/** チップを出すアイコン。原画 public/table/chip_bet_source.png から scripts/table-markers.py で書き出した版。 */
const CHIP_BET_ICON_SRC = "/table/chip_bet_v1.png";

/**
 * 金額の左に添えるチップのアイコン(装飾。読み上げは金額の文字で足りる)。
 * アイコンはティール1色なので、緑(コール)や赤(レイズ)のバッジの上でも沈まないよう、暗い円盤に載せる。
 */
function ChipIcon({ size }: { size: number }) {
  return (
    <span
      aria-hidden
      className="flex shrink-0 items-center justify-center rounded-full bg-n-0/80"
      style={{ width: size, height: size }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={CHIP_BET_ICON_SRC}
        alt=""
        draggable={false}
        className="select-none"
        style={{ width: Math.round(size * 0.74), height: Math.round(size * 0.74) }}
      />
    </span>
  );
}

/**
 * ハンドショウ/ショウダウンで公開されるカードの「ペラッ」めくり演出。横幅を閉じて、表に替えて、開く。
 * 3D の回転で裏と表を重ねる作り(backface-visibility)は、iPhone で面ごと消えることがあるので使わない(lib/cardMotion.ts)。
 */
function FlipRevealCard({ card, size, delay, highlight = false }: { card?: string; size: "sm" | "xl"; delay: number; highlight?: boolean }) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const face = Boolean(card) && (open || Boolean(reduced));
  useEffect(() => {
    if (!card || reduced || !ref.current) return;
    const stop = runCardMotion(ref.current, {
      delay,
      duration: FLIP_SECONDS,
      frame: (p) => `scaleX(${Math.max(0.04, Math.abs(Math.cos(Math.PI * p))).toFixed(3)})`,
    });
    // 表への差し替えは描き直しと切り離す(動きが止まっても、必ず表になる)。
    const timer = setTimeout(() => setOpen(true), (delay + FLIP_SECONDS / 2) * 1000);
    return () => {
      stop();
      clearTimeout(timer);
    };
    // めくるのは1回だけ。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card, reduced]);
  return (
    <div ref={ref}>
      <PlayingCard card={face ? card : undefined} faceDown={!face} size={size} highlight={highlight} />
    </div>
  );
}
const FLIP_SECONDS = 0.4;

/**
 * 卓上バッジの配色。プレイヤーが行ったアクションは色で意味を分ける(オーナー指示により、
 * 一度無彩色へ統一したものを元の配色へ戻した)。輪郭(ring-line-strong)は全バッジ共通で、
 * アプリの面構えを保ったまま塗りだけを色分けする。ActionBar のボタン配色と同じ言語:
 *  - コール/チェックはミント(応答)
 *  - ベット/レイズ/オールインはクリムゾン(強い意思表示)
 *  - ポット獲得はアクセント(卓上で唯一の"結果"の色。アクションではないので据え置き)
 *  - フォールドは輪郭も文字も落として静かに引く
 */
const BADGE_TONE_CLASS: Record<SeatBadgeTone, string> = {
  win: "bg-accent text-on-accent ring-accent/30 shadow-turn",
  // 塗りの濃さは「暗地でバッジ自体が3:1以上」かつ「その上の白文字が4.5:1以上」を
  // 同時に満たす段を選んである(明るくすると文字が、暗くするとバッジが読めなくなる)。
  raise: "bg-crimson-600 text-white ring-line-strong",
  call: "bg-mint-700 text-white ring-line-strong",
  fold: "table-glass text-fg-2 ring-transparent",
};

/** 札の文字の大きさ。長い額(点数表示の 1,234,567 など)ほど小さくして、札の幅の上限に必ず収める。 */
function fitText(text: string): string {
  const n = text.length;
  return n <= 12 ? "text-[12px]" : n <= 14 ? "text-[10.5px]" : n <= 17 ? "text-[9px]" : "text-[7.5px]";
}

export interface SeatViewProps {
  name: string;
  avatarKey: string | null;
  /** High Roller / Super High Roller の資格者のアイコン枠。 */
  frame?: "silver" | "gold" | null;
  /** レート(chess.com と同じ単位)。名前の横に「(1215)」の形で出す。 */
  rating?: number | null;
  position: string;
  stack: number;
  streetContribution: number;
  bigBlind: number;
  status: "active" | "folded" | "allIn" | "empty";
  isActingSeat: boolean;
  isHero: boolean;
  holeCards: (string | null)[];
  revealCards: boolean;
  badge?: SeatBadge | null;
  /** 手番の残り時間(アバター周囲のリングで表示)。この席がアクティブなときだけ渡す。 */
  timer?: { endsAt: number; durationMs: number; timeBank?: boolean } | null;
  size?: "sm" | "lg";
  /** 離席中(自分・他プレイヤー双方に表示)。 */
  away?: boolean;
  /** この席の人の id。自分が付けた印(マーキング)の色を、アイコンの輪と名札に出すために使う。 */
  userId?: string | null;
  /** 同卓チャットの直近吹き出し(数秒表示)。 */
  chatBubble?: string | null;
  /** 自分の席のとき、カード右側にチャット入力ボタンを出すためのハンドラ。 */
  onChatClick?: () => void;
  /** 自分の席のとき、現在成立している役(例: 「ツーペア」)を手札の直下に表示する。 */
  handRankLabel?: string | null;
  /** いまの役を作っているカード(オレンジ枠を付ける)。 */
  highlightCards?: ReadonlySet<string> | null;
  /** ショーダウンでこの席の手をめくり始めるまでの秒数(TDA の順番。0.6 秒ずつ)。 */
  revealDelay?: number;
  /** 勝ちの「Win !」を出すまでの秒数(全員がめくり終わってから)。 */
  winDelay?: number;
  /** ハンドショウで公開された席。フォールド済みでも手札を表示し、相手席なら裏返る演出を再生する。 */
  shown?: boolean;
  /** 自席のハンドショウ意思。カードごとに独立してON/OFFできる(index 0/1に対応)。 */
  heroShowArmed?: [boolean, boolean];
  /** 自席のカードをタップしたとき(タップしたカードのindexを渡す。ハンドショウのトグル)。 */
  onCardTap?: (cardIndex: number) => void;
  /** 卓上の金額表示モード(bb換算/点数)。 */
  displayMode?: AmountDisplayMode;
  /** 自席のスタック表示をタップしたとき(bb/点数の切り替え)。自席にだけ渡す。 */
  onStackTap?: () => void;
  /** 席ピルの左外に積む補助操作(タイムバンク・離席)。自席にだけ渡す。 */
  aside?: ReactNode;
  /** 名札のすぐ右に、名札と同じ高さで置く操作(お気に入りの星)。自席にだけ渡す。 */
  star?: ReactNode;
  /** 棋譜解析では、評価の太い枠と勝率を避けて、星をその外側に置く(手を送っても動かないよう、いつも同じ所)。 */
  starOutside?: boolean;
  /** ショーダウンで手を見せずに捨てた(マックした)。手札の上に「Muck」を出す。 */
  mucked?: boolean;
  /** トーナメントから飛んだ(スタックが0になった)。席ピルの上に「PLAYER OUT」を貼る。誰の席でも同じ条件・同じ見た目。 */
  out?: boolean;
  /** オールインのランアウト中の勝率(0〜1)。ピルの右横に出す。誰の席でも同じ条件・同じ見た目。 */
  equity?: number | null;
  /** 卓の右側の席は、勝率を名前の左横に出す(右横だと画面の外へはみ出す)。 */
  equityOnLeft?: boolean;
  /** 棋譜解析で、いま解説している決定の席。太い光る枠で囲み、枠の右上に評価のバッジを出す。 */
  focus?: { classification: string | null } | null;
  /** 名札の下段に出す参加率・レイズ率。誰の席でも同じ見た目。 */
  hud?: SeatHud | null;
}

export function Seat({
  name,
  avatarKey,
  frame,
  rating,
  position,
  stack,
  streetContribution,
  bigBlind,
  status,
  isActingSeat,
  isHero,
  holeCards,
  revealCards,
  badge,
  timer,
  size = "sm",
  away = false,
  userId = null,
  chatBubble = null,
  onChatClick,
  handRankLabel = null,
  highlightCards = null,
  revealDelay = 0,
  winDelay = 0,
  shown = false,
  heroShowArmed,
  onCardTap,
  displayMode = "bb",
  onStackTap,
  aside = null,
  star = null,
  starOutside = false,
  mucked = false,
  out = false,
  equity = null,
  equityOnLeft = false,
  hud = null,
  focus = null,
}: SeatViewProps) {
  const { t } = useI18n();
  const reducedMotion = useReducedMotion();
  const marking = useMarking(userId);
  const isEmpty = status === "empty";
  const folded = status === "folded";
  // フォールドした席は通常伏せカードごと表示しないが、ハンドショウで公開された席は表示する。
  const showCards = !isEmpty && (!folded || shown);
  const trembleRef = useTremble(status === "allIn" && showCards);

  return (
    <div
      /* フォールドした席を薄くするのは「誰がこのハンドから降りたか」を一目で伝えるため。
         ただし自席だけは薄くしない ―― 自席の左外にはタイムバンク/チェック・フォールドの
         予約トグル(aside)が乗っており、これは「次の手番」に効かせる操作なので、降りている間こそ
         触りたい。CSSのopacityは子孫側で打ち消せないため、ここで薄くすると必ずトグルまで
         道連れになり、手番以外は常に暗くて押せなさそうに見えていた(ユーザー報告)。
         自分が降りたことは手札が伏せられることとアクションバーの表示で既に分かるので、
         自席を薄くする必要はない。 */
      className={`relative flex flex-col items-center gap-1 transition-opacity duration-300 ${size === "lg" ? "w-32" : "w-24"} ${
        folded && !isHero ? "opacity-55" : "opacity-100"
      }`}
    >
      {/* 棋譜解析: いま解説している席を太い枠で囲む。枠の色は評価の色(評価が無ければアクセント)。 */}
      {focus && (
        <motion.div
          aria-hidden
          initial={{ opacity: 0, scale: 1.12 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={SPRING_SNAPPY}
          className="pointer-events-none absolute -inset-y-1 z-[35] rounded-2xl border-4"
          style={{
            // 幅は席の表示の上限+2px。これより広げるとディーラーボタンに届く(`SEAT_BOX.reviewFrame`)。
            left: `calc(50% - ${SEAT_BOX.maxWidth / 2 + 2}px)`,
            right: `calc(50% - ${SEAT_BOX.maxWidth / 2 + 2}px)`,
            borderColor: focusColor(focus.classification),
            boxShadow: `inset 0 0 0 1.5px rgb(var(--n-11) / 0.85), 0 0 0 1.5px rgb(var(--n-11) / 0.85), 0 0 18px 4px ${focusColor(focus.classification)}, 0 0 44px 10px ${focusColor(focus.classification)}`,
          }}
        >
          {focus.classification && (
            <span className="absolute -right-2 -top-4 rounded-full shadow-e3 ring-2 ring-n-11">
              <ClassificationBadge classification={focus.classification as Classification} size={32} />
            </span>
          )}
        </motion.div>
      )}

      {/* 同卓チャットの吹き出し。自分の手札の真上にふわっと浮かせ、尻尾(菱形)を下=手札方向へ。
          黒縁ではなくヘアライン+柔らかいドロップシャドウでApple的な浮遊感を出す。数秒表示。 */}
      <AnimatePresence>
        {chatBubble && !isEmpty && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.9, x: "-50%" }}
            animate={{ opacity: 1, y: 0, scale: 1, x: "-50%" }}
            exit={{ opacity: 0, scale: 0.9, x: "-50%" }}
            transition={SPRING_SNAPPY}
            className="pointer-events-none absolute bottom-full left-1/2 z-40 mb-2 w-max max-w-[170px] break-words rounded-[14px] border border-line-strong/[0.06] bg-surface/95 px-3 py-1.5 text-center text-[12px] font-semibold leading-[1.35] text-fg shadow-e3"
          >
            {chatBubble}
            {/* 尻尾: 本体と同じ白の菱形を回転して縁取り2辺+影で自然に接続する */}
            <span
              aria-hidden
              className="absolute left-1/2 top-full -mt-1.5 h-3 w-3 -translate-x-1/2 rotate-45 rounded-br-[3px] border-b border-r border-line-strong/[0.06] bg-surface/80"
              style={{ boxShadow: "4px 4px 8px -4px rgba(0,0,0,0.24)" }}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {(() => {
        const cardSize = size === "lg" ? "xl" : "sm";
        const anyArmed = Boolean(heroShowArmed?.[0] || heroShowArmed?.[1]);
        return (
          // オールインしている間は、手札が鼓動で震えるように小刻みに揺れる(オーナー指示。
          // 出典: uiverse.io by xbeat_5120 の glitch。動かすのは lib/cardMotion.ts の useTremble)。
          // 相手の席は、手札が無くても同じ高さを空けておく(降りた瞬間に席ごと動くのを防ぐ)。
          <div
            ref={trembleRef}
            className="relative z-30 flex gap-1"
            style={isHero ? undefined : { height: SEAT_BOX.cards }}
          >
            {showCards &&
              holeCards.map((c, i) => {
                if (shown && !isHero) {
                  // 相手席のハンドショウ/ショウダウン公開: 裏面→表面の「ペラッ」フリップ。
                  return <FlipRevealCard key={i} card={c ?? undefined} size={cardSize} delay={revealDelay + i * 0.05} highlight={!!c && !!highlightCards?.has(c)} />;
                }
                if (isHero && onCardTap) {
                  // 自席はカード1枚ずつ個別にタップしてハンドショウをトグルできる(2枚同時ではなく、
                  // タップした方だけを終了時に公開する)。armed中はカードの縁が光る
                  // (出典: uiverse.io by ElSombrero2。原案は:hoverで光るが、この光りは
                  // 「ONの間ずっと効いている予約」を表すものなので、押した瞬間だけの
                  // フィードバックではなくdata-on属性で駆動する)。
                  const armed = heroShowArmed?.[i] ?? false;
                  return (
                    <button
                      key={i}
                      type="button"
                      onClick={() => onCardTap(i)}
                      aria-label={armed ? "このカードのショウを取り消す" : "このカードをショウする"}
                      aria-pressed={armed}
                      data-on={armed}
                      className="hero-card-slot appearance-none bg-transparent p-0 pressable"
                    >
                      <PlayingCard
                        card={revealCards ? c ?? undefined : undefined}
                        faceDown={!revealCards}
                        size={cardSize}
                        dealDelay={i * 0.05}
                        highlight={!!c && !!highlightCards?.has(c)}
                      />
                    </button>
                  );
                }
                return (
                  <PlayingCard
                    key={i}
                    card={revealCards ? c ?? undefined : undefined}
                    faceDown={!revealCards}
                    size={cardSize}
                    dealDelay={i * 0.05}
                    highlight={!!c && !!highlightCards?.has(c)}
                  />
                );
              })}
            {/* ショーダウンでマックした手: 手札の上に「Muck」。手を見せなかったことを卓の全員に示す。 */}
            {mucked && showCards && (
              <motion.span
                initial={{ opacity: 0, y: 4, x: "-50%" }}
                animate={{ opacity: 1, y: 0, x: "-50%" }}
                transition={SPRING_SNAPPY}
                className="pointer-events-none absolute -top-2.5 left-1/2 z-40 rounded-full bg-n-4 px-2 py-0.5 text-[10px] font-black uppercase tracking-[0.14em] text-white shadow-e1 ring-1 ring-canvas"
              >
                {t("seat.muck")}
              </motion.span>
            )}
            {/* ハンドショウ意思ON(どちらか1枚でも): 押した本人にだけ分かる目のアイコンをカード束の
                右上に重ねる(相手には何も伝わらない ― 意思は終了時にまとめて公開される)。 */}
            {anyArmed && showCards && (
              <motion.span
                aria-hidden
                initial={{ opacity: 0, scale: 0.6 }}
                animate={{ opacity: 1, scale: 1 }}
                className="pointer-events-none absolute -top-1.5 -right-1.5 z-40 flex h-5 w-5 items-center justify-center rounded-full bg-n-4 text-white ring-2 ring-canvas"
              >
                <Icon name="eye" className="h-3 w-3" />
              </motion.span>
            )}
          </div>
        );
      })()}

      {/* 自分の現在の役(手札の直下)。ボードが進むたびに更新される。 */}
      {/* 相手の席では手札の下の端に重ねて、席の高さを変えない(以前は席ごと上へ伸びて、奥の席の手札が画面の上に切れた)。 */}
      {handRankLabel && showCards && (
        <motion.div
          key={handRankLabel}
          style={isHero ? undefined : { position: "absolute", top: SEAT_BOX.cards - 11, x: "-50%", left: "50%" }}
          initial={{ opacity: 0, y: -3, scale: 0.92 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ ...SPRING_SNAPPY, delay: isHero ? 0 : revealDelay + 0.5 }}
          className="z-30 -mt-0.5 whitespace-nowrap rounded-full bg-n-4 px-2.5 py-0.5 text-[10px] font-black tracking-wide text-white shadow-e1"
        >
          {handRankLabel}
        </motion.div>
      )}

      {/* 名前+スタックの識別ピル。中身の自然幅に任せると、表示名やスタック桁数によっては
          席の枠(w-24/w-32)を左右にはみ出し、テーブルが小さい端末で隣席のピルと重なって
          読めなくなる。max-w-full で必ず席の幅に収め、あふれる分は表示名を削る。 */}
      {/* 手番の席は少し大きく。ばね(SPRING_SNAPPY)で動かすので、手番がすぐ移っても途中から戻る。 */}
      <motion.div
        animate={{ scale: isActingSeat && !reducedMotion ? ACTING_SCALE : 1 }}
        transition={SPRING_SNAPPY}
        className={`relative flex flex-col items-center ${starOutside && star ? "z-40" : isActingSeat ? "z-10" : ""}`}
      >
        {/* 手番の席の拡散リング。手番中ずっと回り続けるアニメーションなので、JS(framer-motion)ではなく
            CSSキーフレームで動かす(コンポジタで完結し、端末の発熱を抑える)。 */}

        {/* タイムバンク使用の告知。誰の席でも同じ条件・同じ見た目で出す
            (出方に差があると、それ自体が相手の種別を推測する手掛かりになってしまう)。
            アイコンは使わず、金色のピルに文字だけを載せる。 */}
        {isActingSeat && timer?.timeBank && (
          // 中央寄せ(-translate-x-1/2)とアニメーションを同じ要素に置くと、キーフレームの
          // transform が中央寄せを打ち消してしまう。外側で位置決め、内側でアニメーションする。
          <span className="pointer-events-none absolute -top-3 left-1/2 z-40 -translate-x-1/2">
            <span
              role="status"
              className="block animate-time-bank-badge whitespace-nowrap rounded-full bg-accent px-2 py-[2px] text-[9px] font-black uppercase tracking-[0.1em] text-on-accent shadow-e1"
            >
              {t("seat.timeBankUsed")}
            </span>
          </span>
        )}

        {/* オールインのランアウト中の勝率。ボードが開くたびに書き換わる。 */}
        {equity != null && !isHero && (
          <motion.span
            key={formatEquity(equity)}
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={SPRING_SNAPPY}
            data-table-obstacle
            className={`pointer-events-none absolute z-40 top-1/2 -translate-y-1/2 ${equityOnLeft ? "right-full mr-1" : "left-full ml-1"} rounded-full bg-canvas/90 px-1.5 py-0.5 text-[12px] font-black tabular-nums text-fg shadow-e1 ring-1 ring-accent/60`}
          >
            {formatEquity(equity)}
          </motion.span>
        )}

        {/* 飛んだ席に貼る「PLAYER OUT」のスタンプ(オーナー指示。ピルの上から斜めに押す)。 */}
        <AnimatePresence>
          {out && (
            <motion.span
              aria-label="PLAYER OUT"
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 1.8, rotate: -14 }}
              animate={{ opacity: 1, scale: 1, rotate: -8 }}
              exit={{ opacity: 0 }}
              transition={{ type: "spring", bounce: 0.35, duration: 0.35 }}
              className="pointer-events-none absolute inset-x-[-6px] top-1/2 z-50 -mt-[11px] flex h-[22px] items-center justify-center whitespace-nowrap rounded-md border-2 border-crimson-300 bg-canvas/90 text-[11px] font-black uppercase tracking-[0.12em] text-crimson-300 shadow-e2"
            >
              Player Out
            </motion.span>
          )}
        </AnimatePresence>

        {/* オールインマーカー(オーナー支給の画像)。オールインした席のピルの左上に置き、ハンドが終わるまで残す。
            誰の席でも同じ条件・同じ見た目。画像は scripts/table-markers.py で台紙を透過・縮小した版。 */}
        <AnimatePresence>
          {status === "allIn" && (
            <motion.img
              key="allin-marker"
              src={ALLIN_MARKER_SRC}
              alt="All in"
              draggable={false}
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.4, y: -8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.6 }}
              transition={SPRING_THROW}
              className="pointer-events-none absolute z-30 select-none drop-shadow-[0_1px_2px_rgb(0_0_0/0.6)]"
              // 顔の左(ポジションの札の外側)。席の幅の中に収めて、隣の席の勝率や画面の端にかからないようにする。
              style={size === "lg" ? { width: 38, right: "calc(50% + 31px)", top: 2 } : { width: 32, right: "calc(50% + 27px)", top: -2 }}
            />
          )}
        </AnimatePresence>

        {/* 自分の席: 席ピルの左外に、タイムバンクと離席のトグルを縦に積む。
            以前はアクションバーに専用の行を持っていたが、その1行(36px)がそのまま卓の
            大きさを削っていた。自分だけに関わる補助操作なので、自分の席の横が本来の居場所。
            右外のチャットボタンと対称の位置になる。 */}
        {aside && (
          <div data-table-obstacle className="absolute right-full top-1/2 z-40 mr-1.5 flex -translate-y-1/2 flex-col items-end gap-1">
            {aside}
          </div>
        )}

        {/* 自分の席: 顔の右に、チャットのボタンと勝率を並べる(その下の名札の横は星)。 */}
        {(onChatClick || (isHero && equity != null)) && (
          <div
            data-table-obstacle
            className="absolute top-2 z-40 flex h-7 items-center gap-1"
            style={{ left: `calc(50% + ${starOutside ? SEAT_BOX.maxWidth / 2 + 6 : 31}px)` }}
          >
            {onChatClick && (
              <button
                type="button"
                onClick={onChatClick}
                aria-label={t("seat.chat")}
                className="glass-btn flex h-7 w-7 items-center justify-center rounded-full glass-panel text-n-10 transition-transform pressable"
              >
                <Icon name="chat" className="h-3.5 w-3.5" />
              </button>
            )}
            {isHero && equity != null && (
              <motion.span
                key={formatEquity(equity)}
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={SPRING_SNAPPY}
                className="pointer-events-none rounded-full bg-canvas/90 px-1.5 py-0.5 text-[12px] font-black tabular-nums text-fg shadow-e1 ring-1 ring-accent/60"
              >
                {formatEquity(equity)}
              </motion.span>
            )}
          </div>
        )}
        {!isEmpty && (
          <>
            {/* アップルデザインの試作に合わせた形(オーナー指示 v1.23.0): 丸い顔の下に、すりガラスの名札を少し重ねる。
                手番の席は、顔の残り時間の輪に加えて、ティールの光をにじませる。 */}
            <div className={`relative z-20 rounded-full ${isActingSeat ? "shadow-turn" : "shadow-e3"}`}>
              <div className="relative z-10">
                <Avatar
                  avatarKey={avatarKey}
                  displayName={name}
                  size={size === "lg" ? 46 : 36}
                  timer={isActingSeat ? timer : null}
                  frame={frame ?? null}
                  userId={userId}
                />
              </div>
              {/* ポジションは顔の左上に重ねる白いピル(下は名札と重なるため)。 */}
              {position && (
                <span className="absolute -left-2 top-0 z-20 whitespace-nowrap rounded-full bg-fg px-[5px] text-[9px] font-black leading-[13px] text-ink ring-[1.5px] ring-canvas">
                  {position}
                </span>
              )}
            </div>
            {/* 名札。幅は席の幅を下限に、中身(点数表示の桁)に合わせて広がる。点数表示に切り替えても数字が枠からはみ出さない(オーナー指示)。 */}
            <div className="relative -mt-2 min-w-full" style={{ maxWidth: SEAT_BOX.maxWidth }}>
            <div
              className="table-glass relative flex min-w-full flex-col items-center overflow-hidden whitespace-nowrap rounded-[14px] px-2 pb-1.5 pt-2.5 text-center"
              style={{
                maxWidth: SEAT_BOX.maxWidth,
                // 印を付けた相手は、名札の面と縁をその色にする。
                ...(marking
                  ? { background: `color-mix(in srgb, ${marking} 34%, rgb(var(--n-0) / 0.78))`, boxShadow: `inset 0 0 0 1.5px ${marking}` }
                  : {}),
              }}
            >
              {isActingSeat && <TurnPulse />}
              {/* 名前は小さく控えめに、スタックはいちばん大きく太く(卓で最も読む数字)。 */}
              <div className={`${size === "lg" ? "text-[12px]" : "text-[10.5px]"} relative flex max-w-full items-baseline gap-1 font-semibold leading-tight text-fg`}>
                <span className={`${size === "lg" ? "max-w-[96px]" : "max-w-[72px]"} truncate`}>{name}</span>
                {/* chess.com と同じく、名前の横にレートを括弧で出す。 */}
                {rating != null && <span className="shrink-0 tabular-nums text-fg-2">({rating})</span>}
              </div>
              {(() => {
                const label = compactStack(stack, bigBlind, displayMode);
                // 点数表示で桁が多いときだけ一段小さくして、席の幅に収める。
                const cls = `${size === "lg" ? "text-[16px]" : "text-[14px]"} relative block font-black leading-none tracking-[-0.02em] text-fg tabular-nums`;
                return onStackTap ? (
                  // 自席のスタックはタップでbb表示⇄点数表示を切り替えられる(卓上の全金額に反映)。
                  <button
                    type="button"
                    onClick={onStackTap}
                    aria-label={displayMode === "chips" ? "bb表示に切り替える" : "点数表示に切り替える"}
                    className={`${cls} mt-[2px] appearance-none rounded bg-transparent p-0 underline decoration-fg-faint decoration-dotted underline-offset-2 pressable`}
                  >
                    {label}
                  </button>
                ) : (
                  <span className={`${cls} mt-[2px]`}>{label}</span>
                );
              })()}
              {hud && !(away && status !== "allIn") && (
                <div className="relative mt-1 flex gap-1.5 text-[9px] font-semibold leading-none tabular-nums text-fg-2">
                  <span>
                    VPIP <span className="text-fg">{Math.round(hud.vpip * 100)}</span>
                  </span>
                  <span>
                    PFR <span className="text-fg">{Math.round(hud.pfr * 100)}</span>
                  </span>
                </div>
              )}
              {away && status !== "allIn" && (
                <div className="relative mt-1 text-[9px] font-bold leading-none text-fg-2">
                  {t("seat.away")}
                </div>
              )}
            </div>
            {star && (
              <div
                data-table-obstacle
                className="absolute top-1/2 z-40 flex -translate-y-1/2"
                // 棋譜解析では、席を囲む評価の枠の外に置く。
                style={{ left: starOutside ? `calc(50% + ${SEAT_BOX.maxWidth / 2 + 6}px)` : "calc(100% + 6px)" }}
              >
                {star}
              </div>
            )}
            </div>
          </>
        )}
      </motion.div>

      {/* アクションの札・ベット額の行。何も出ていない間も同じ高さを空けておく(潰れると席ごと上下に動く)。
          横幅は SEAT_BOX.maxWidth まで。長い額は文字を小さくして収める(ディーラーボタンの置き場所がこの幅を前提にしている)。 */}
      <div className="flex items-start justify-center" style={{ height: SEAT_BOX.badge, width: SEAT_BOX.maxWidth }}>
        <AnimatePresence mode="popLayout">
          {badge && !isEmpty ? (
            <motion.div
              key={`badge-${badge.tone}-${badge.text}`}
              // ポット獲得は「結果」なので、アクションより一段大きく、下から浮き上がって収まる。
              initial={reducedMotion ? { opacity: 0 } : badge.tone === "win" ? { opacity: 0, scale: 0.4, y: 10 } : { opacity: 0, scale: 0.5, y: -4 }}
              animate={{ opacity: 1, scale: badge.tone === "win" ? 1.08 : 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.5 }}
              transition={badge.tone === "win" ? { ...SPRING_MOVE, delay: winDelay } : SPRING_SNAPPY}
              className={`inline-flex items-center gap-1 overflow-hidden whitespace-nowrap rounded-full py-1 ${fitText(badge.text)} font-bold tabular-nums ring-2 ${badge.chips ? "pl-1 pr-2.5" : "px-2.5"} ${BADGE_TONE_CLASS[badge.tone]}`}
            >
              {badge.chips && <ChipIcon size={18} />}
              {badge.text}
            </motion.div>
          ) : (
            streetContribution > 0 &&
            !isEmpty && (
              <motion.div
                key="contribution"
                initial={{ opacity: 0, scale: 0.6 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.6 }}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-full table-glass py-0.5 pl-0.5 pr-2.5 text-[12px] font-bold text-fg tabular-nums"
              >
                <ChipIcon size={17} />
                {formatAmount(streetContribution, bigBlind, displayMode)}
              </motion.div>
            )
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
