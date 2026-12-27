"use client";

import { hasKept, useKeptState } from "@/lib/keptState";
import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Modal";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import type { GameKey } from "@/lib/socket";
import type { WatchTarget } from "@/lib/friends";
import { SPRING_MOVE, SPRING_SHEET } from "@/lib/motion";
import { APP_VERSION } from "@/lib/version";
import { useI18n } from "@/lib/i18n";
import { Avatar } from "./Avatar";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { setSfxEnabled, sfxEnabled, playSfx } from "@/lib/sfx";
import { AdminVersionFooter } from "./AdminVersionFooter";
import { HamburgerIcon, Header, HeaderIconButton, HeaderLogo, PremiumHeaderButton, TermPrompt, termTypeMs } from "./Header";
import { Footer } from "./Footer";
import { TopNav, type SideNavItem } from "./SideNav";
import { LessonTab } from "./lesson/LessonTab";
import { ReviewBadgeButton } from "./ReviewBadgeButton";
import { refreshReviewBadges } from "@/lib/reviewBadges";
import { SwipeFavoriteRow } from "./SwipeFavoriteRow";
import { Icon } from "./Icon";
import { PlayingCard } from "./PlayingCard";
import { PasscodeModal } from "./PasscodeModal";
import { onHandFavorite, saveHandFavorite } from "@/lib/handFavorites";
import { RedoButton } from "./review/RedoButton";
import { DrillFavorites } from "./lesson/DrillFavorites";
import { loadTrainerSession } from "./lesson/trainerSession";
import { GAME_TYPE_LABEL, RRRatingCard, RuleLabel, displayRating, type RRRatingData, type TournamentHistoryPoint } from "./RRRatingCard";
import { AppShareCard } from "./AppShareCard";
import { FeedbackCard } from "./FeedbackCard";
import { InviteCouponCard } from "./InviteCouponCard";
import { PlayerName } from "./PlayerName";
import { PlayerDetailModal } from "./PlayerDetailModal";
import { PushOptInCard } from "./PushOptInCard";
import { FriendsButton } from "./friends/FriendsButton";
import { FriendMatchButton } from "./friend/FriendMatch";
import { HomeTrainerButton } from "./lesson/HomeTrainerButton";
import type { PrivateIntent } from "@/lib/privateRoom";
import { fetchGeoAccess } from "@/lib/geoApi";
import { InstallAppCard } from "./InstallAppCard";
import { PassEndingCard } from "./PassEndingCard";
import { SubscriptionCancelRow } from "./SubscriptionCancelRow";
import { ChartSkeleton, ListSkeleton } from "./Skeleton";
import { SegmentedTabs } from "./ui/SegmentedTabs";
import { EmptyState } from "./EmptyState";
import { TournamentReviewModal } from "./review/TournamentReviewModal";
import { useCountUp } from "@/lib/useCountUp";
import { AdSlot } from "@/components/AdSlot";

interface PlayerStats {
  tournamentsPlayed: number;
  itmCount: number;
  itmRate: number;
  totalBuyIns: number;
  totalPayouts: number;
  profit: number;
  /** 得た金額÷かけた金額(150%なら1.5倍で返ってきたという意味) */
  roi: number;
  nationalRank: number | null;
  totalRankedPlayers: number;
  vpipCount: number;
  vpipOpportunities: number;
  vpipRate: number;
  pfrCount: number;
  pfrOpportunities: number;
  pfrRate: number;
  threeBetCount: number;
  threeBetOpportunities: number;
  threeBetRate: number;
}

interface BankrollGraphPoint {
  tournamentIndex: number;
  cumulativeProfit: number;
  cumulativePayout: number;
  /** 累計ROI(1.5なら150%) */
  roi: number;
}

interface LeaderboardUser {
  /** レート(chess.com と同じ単位)。 */
  rating?: number;
  userId: string;
  displayName: string;
  avatarKey: string | null;
  profit: number;
  roi: number;
  itmRate: number;
  rrRating: number;
  tournamentsPlayed: number;
}

interface Leaderboards {
  weekly: LeaderboardUser[];
  allTime: LeaderboardUser[];
  last10: LeaderboardUser[];
  minTournaments: number;
  /** 載っている人のうち、High Roller / Super High Roller の資格者のアイコン枠(userId → 枠)。 */
  frames?: Record<string, "silver" | "gold">;
}

type LbPeriod = "weekly" | "allTime" | "last10";
type LbMetric = "profit" | "roi" | "rrRating" | "itmRate";

const LB_PERIODS: { key: LbPeriod; labelKey: string }[] = [
  { key: "weekly", labelKey: "lobby.lb.weekly" },
  { key: "allTime", labelKey: "lobby.lb.allTime" },
  { key: "last10", labelKey: "lobby.lb.last10" },
];

const LB_METRICS: { key: LbMetric; labelKey: string }[] = [
  { key: "profit", labelKey: "lobby.metric.profit" },
  { key: "roi", labelKey: "lobby.metric.roi" },
  { key: "rrRating", labelKey: "lobby.metric.rrRating" },
  { key: "itmRate", labelKey: "lobby.metric.itmRate" },
];

/** 指標に応じた表示値の整形。 */
function formatLbMetric(u: LeaderboardUser, metric: LbMetric): string {
  switch (metric) {
    case "profit":
      return formatSigned(u.profit);
    case "roi":
      return `${(u.roi * 100).toFixed(0)}%`;
    case "rrRating":
      return u.rrRating.toFixed(1);
    case "itmRate":
      return `${(u.itmRate * 100).toFixed(1)}%`;
  }
}

interface HistoryRow {
  handId: string;
  playedAt: string;
  position: string;
  holeCards: string[];
  board: string[];
  deltaChips: number;
  bigBlind: number;
  tournamentId: string;
  tournamentLabel: string;
  isFavorite: boolean;
}

const SERVER_URL = process.env["NEXT_PUBLIC_SERVER_URL"] ?? "http://localhost:4000";

/** 対局スタートカードのCTA矢印(右向き)。絵文字禁止のためSVGストロークで実装。 */
function EnterArrow({ className }: { className?: string }) {
  return (
    <Icon name="arrow-right" className={className} />
  );
}

/**
 * ホーム上部の対局スタートカード。Sit&Go / MTT を最初から横並びで見せ、ワンタップで卓へ入る。
 * 意匠はダークテーマ:カード面+ヘアライン+角丸を土台に、
 *  - 上辺のアクセント帯(SnG=アクセント / MTT=クリムゾン)+その下の発光で一瞬で識別、
 *  - 左肩の連番(01/02)+種別ラベルで版面のリズムを作り、
 *  - 特大タイトル+一言説明、
 *  - 下辺に区切り線を挟んで「バイイン」と「入室 →」のCTA行、
 * で構成する。装飾は上辺バーと矢印のみに限定(絵文字不使用)。
 */
/**
 * ホームの主行動。
 *
 * 種別を選ばせる2枚のカードをやめ、「対局を始める」という1つの動作だけを置く。
 * 選択肢が1つしかないところに選択のUIを出すのは、簡潔さではなく手数を増やしているだけ。
 *
 * MTTは一般公開前。ボタンは出さず、`?mtt=dev` で開発者向けのパスコード導線だけ開く。
 */
function GameStartButton({
  onJoin,
  devMtt = false,
}: {
  onJoin: (key: GameKey, unlockCode?: string) => void;
  /** `?mtt=dev` が付いていたか。クエリの読み取りは呼び出し側(Lobby)に一本化してある。 */
  devMtt?: boolean;
}) {
  const { t } = useI18n();
  const [devMttOpen, setDevMttOpen] = useState(devMtt);

  // ホームの主役。ティールの塗りはこの1つだけ(globals.css の .hero-btn)。
  return (
    <>
      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={SPRING_MOVE}
        className="pressable-lg w-full"
        data-tour="play"
      >
        <button
          type="button"
          onClick={() => onJoin("sng")}
          aria-label={t("play.enter")}
          className="hero-btn flex w-full items-center gap-4 px-7 py-6 text-left"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-[26px] font-black leading-none tracking-[-0.03em]">Play</span>
            <span className="mt-1.5 block text-[12px] font-bold uppercase tracking-[0.04em] opacity-80">
              Sit &amp; Go (6-Max) · {t("play.buyIn")} 1,000
            </span>
          </span>
          <EnterArrow className="h-5 w-5 shrink-0" />
        </button>
      </motion.div>

      <AnimatePresence>
        {devMttOpen && (
          <PasscodeModal
            title={t("lobby.comingSoon.devTitle")}
            // 答えは画面に持たない。入力したコードをそのまま送り、サーバーが照合する(違えば参加できない旨が出る)。
            onSuccess={(code) => {
              setDevMttOpen(false);
              onJoin("mtt", code);
            }}
            onClose={() => setDevMttOpen(false)}
          />
        )}
      </AnimatePresence>
    </>
  );
}

export type Tab = "home" | "stats" | "leaderboard" | "history" | "tournaments" | "lesson";

/** 下のナビの並び(左から)。タブを切り替えるとき、右のタブへ移るなら右から入り左へ抜ける(apple-design: 空間の一貫性)。 */
const TAB_ORDER: Record<Tab, number> = { home: 0, stats: 1, history: 2, tournaments: 2, leaderboard: 3, lesson: 4 };
const TAB_VARIANTS = {
  enter: (dir: number) => ({ opacity: 0, x: 16 * dir }),
  center: { opacity: 1, x: 0 },
  exit: (dir: number) => ({ opacity: 0, x: -16 * dir }),
};

/** URLの?tabクエリから有効なタブ名だけを取り出す(それ以外はnull)。/geo等の他画面からの遷移用。 */
export function tabFromQuery(value: string | null): Tab | null {
  return value === "home" || value === "stats" || value === "leaderboard" || value === "history" || value === "tournaments" || value === "lesson"
    ? value
    : null;
}

function formatSigned(n: number): string {
  return `${n > 0 ? "+" : ""}${n.toLocaleString()}`;
}

function signedClass(n: number): string {
  return n > 0 ? "text-mint-400" : n < 0 ? "text-crimson-300" : "text-fg";
}

function SectionCard({ children }: { children: React.ReactNode }) {
  return <div className="rounded-[20px] glass-panel shadow-e1 p-4">{children}</div>;
}

/** 棋譜解析(レビュー)導線を示すSVGグリフ。虫眼鏡+チャート。絵文字は使わずSVGで統一。 */
function ReviewGlyph({ className }: { className?: string }) {
  return (
    <Icon name="search" className={className} />
  );
}

/**
 * 各タブ共通の大胆なヘッダー。アクセントのアイブロウ(マイクロラベル)+特大のタイトル+
 * アクセントのピリオドで、Stats/History/Leaderboard を統一した見出しにする。
 * ホーム画面と同じタイポ言語(特大・字間タイト)。 */
function TabHeader({ eyebrow, title, command }: { eyebrow: string; title: string; command: string }) {
  const outputDelay = termTypeMs(command) / 1000 + 0.15;
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
      className="mb-5 mt-1"
    >
      {/* "$ コマンド"をタイプし終えると、見出し本体がコンソール出力のようにフェードインする
          (出典: uiverse.io by Jarol20cb / kamehame-haのハッカー/コンソール演出をこのアプリの
          全タブ見出しへさりげなく適用)。eyebrowの"//" はコードコメント風の飾り、見出し末尾は
          句点の代わりに点滅する端末カーソル。 */}
      <TermPrompt command={command} />
      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, delay: outputDelay, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="mt-2 flex items-center gap-2">
          <span className="text-[10px] font-black uppercase tracking-[0.28em] text-fg-3">{`// ${eyebrow}`}</span>
        </div>
        <h1 className="mt-1.5 text-[34px] font-black leading-none tracking-tight text-fg">
          {title}
          <span className="term-cursor bg-fg-3" aria-hidden="true" />
        </h1>
      </motion.div>
    </motion.div>
  );
}

/** ホーム画面のRRRatingCardと同じカード意匠。フェードアップで順にstagger表示する。 */
function AnimatedCard({ children, delay = 0 }: { children: React.ReactNode; delay?: number }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay, ease: [0.22, 1, 0.36, 1] }}
      className="rounded-[20px] glass-panel shadow-e1 p-4"
    >
      {children}
    </motion.div>
  );
}

/**
 * RRPokerの/home/tournaments一覧カードと同じ構成(名前・日付→着順バッジ→バイイン/獲得/収支)。
 * タップするとトナメ偏差値の推移(その回の変動)まで含めた詳細シートが開く。
 */
/** トーナメント成績セクション(集計タイル+履歴カード一覧)。tournamentsタブとHistoryタブの切替の両方で使う。 */
function TournamentResultsSection({
  accessToken,
  tournamentHistory,
}: {
  accessToken?: string | undefined;
  tournamentHistory: TournamentHistoryPoint[] | null;
}) {
  const { t } = useI18n();
  const [reviewTournamentId, setReviewTournamentId] = useState<string | null>(null);
  if (!accessToken) {
    return (
      <SectionCard>
        <div className="py-10 text-center text-n-9 text-sm">{t("lobby.needLoginTourneys")}</div>
      </SectionCard>
    );
  }
  if (tournamentHistory === null) {
    return (
      <SectionCard>
        <ListSkeleton />
      </SectionCard>
    );
  }
  if (tournamentHistory.length === 0) {
    return (
      <SectionCard>
        <EmptyState icon="chart" title={t("lobby.tourneys.emptyTitle")} subtitle={t("lobby.tourneys.emptySub")} />
      </SectionCard>
    );
  }
  // 一覧の上の集計(エントリー数/インマネ回数/インマネ率)はここでは不要なため表示しない。
  return (
    <>
      <SectionCard>
        <div className="-mx-4 -my-2">
          {[...tournamentHistory].reverse().map((p) => (
            <TournamentHistoryRow key={p.tournamentId} point={p} accessToken={accessToken} onOpenReview={setReviewTournamentId} />
          ))}
        </div>
      </SectionCard>

      <AnimatePresence>
        {reviewTournamentId && (
          <TournamentReviewModal
            tournamentId={reviewTournamentId}
            accessToken={accessToken}
            onClose={() => {
              if (accessToken) refreshReviewBadges(reviewTournamentId, accessToken);
              setReviewTournamentId(null);
            }}
          />
        )}
      </AnimatePresence>
    </>
  );
}

/** トーナメントの1行(Apple Music と同じ細い線の区切り。棋譜解析は右端のバッジから。オーナー指示)。 */
function TournamentHistoryRow({
  point,
  accessToken,
  onOpenReview,
}: {
  point: TournamentHistoryPoint;
  accessToken: string | undefined;
  onOpenReview: (tournamentId: string) => void;
}) {
  const { t } = useI18n();
  const date = new Date(point.finishedAt);
  const pnlClass = point.pnl > 0 ? "text-mint-400" : point.pnl < 0 ? "text-crimson-300" : "text-n-9";
  return (
    <div className="list-row flex items-center gap-3 px-4 py-3" style={{ ["--row-inset" as string]: "16px" }}>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-bold text-fg">
          {GAME_TYPE_LABEL[point.gameType] ?? point.gameType}
          {point.finishPosition != null && (
            <span className="ml-2 text-[13px] font-black text-fg-2">{t("result.place", { n: point.finishPosition })}</span>
          )}
        </p>
        <p className="mt-0.5 truncate text-[12px] text-fg-2 tabular-nums">
          {date.toLocaleDateString("ja-JP", { year: "numeric", month: "2-digit", day: "2-digit" })} ・ {t("lobby.seats", { n: point.seatCount })} ・ {t("play.buyIn")} {point.buyIn.toLocaleString()}
        </p>
      </div>
      <div className={`shrink-0 text-[14px] font-bold tabular-nums ${pnlClass}`}>{formatSigned(point.pnl)}</div>
      {point.tournamentId && (
        <ReviewBadgeButton tournamentId={point.tournamentId} accessToken={accessToken} label={t("result.reviewCta")} onClick={() => onOpenReview(point.tournamentId)} />
      )}
    </div>
  );
}

function InfoIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <Icon name="info" className={className} />
  );
}

/** ラベルの右に(i)ボタンが付いたスタッツタイル。押すと該当スタッツの説明モーダルが開く。 */
function StatTile({
  label,
  value,
  valueClass,
  onInfo,
  countTo,
  format,
  valueSize = "base",
  captionLabel,
  captionValue,
  captionClass,
  onCaptionInfo,
}: {
  label: string;
  value: string;
  valueClass?: string;
  onInfo?: () => void;
  /** 指定すると 0→countTo をカウントアップ表示する(表示は format で整形)。 */
  countTo?: number;
  format?: (n: number) => string;
  /** 大きめの数字で強調したいとき用("base"は従来どおりの大きさ)。 */
  valueSize?: "base" | "lg";
  /** 値の下に添える小さな差分表記(出典: uiverse.io by Gidarxの「金額+増減率」表記を、
   *  このアプリの各スタッツに合わせて置き換えたもの)。captionValueだけだと
   *  「収支」「ROI」のどちらの数字か分からず紛らわしいため、captionLabelで明示する。 */
  captionLabel?: string;
  captionValue?: string;
  captionClass?: string;
  onCaptionInfo?: () => void;
}) {
  const { t } = useI18n();
  const animated = useCountUp(0, countTo ?? 0, 1100, 200);
  const display = countTo !== undefined && format ? format(animated) : value;
  return (
    <div>
      <div className="flex items-center gap-1 text-[11px] text-n-9">
        <span>{label}</span>
        {onInfo && (
          <button onClick={onInfo} className="pressable text-n-9 active:text-n-10" aria-label={t("stat.infoAria", { label })}>
            <InfoIcon />
          </button>
        )}
      </div>
      <div
        className={`${valueSize === "lg" ? "text-xl font-black" : "text-lg font-bold"} tabular-nums ${valueClass ?? "text-fg"}`}
      >
        {display}
      </div>
      {captionValue &&
        (onCaptionInfo ? (
          <button
            onClick={onCaptionInfo}
            className={`pressable mt-1 flex items-baseline gap-1 text-[11px] font-bold tabular-nums ${captionClass ?? "text-fg-3"}`}
            aria-label={t("stat.infoAria", { label: captionLabel ?? label })}
          >
            {captionLabel && <span className="font-normal text-fg-3">{captionLabel}</span>}
            <span>{captionValue}</span>
          </button>
        ) : (
          <div className={`mt-1 flex items-baseline gap-1 text-[11px] font-bold tabular-nums ${captionClass ?? "text-fg-3"}`}>
            {captionLabel && <span className="font-normal text-fg-3">{captionLabel}</span>}
            <span>{captionValue}</span>
          </div>
        ))}
    </div>
  );
}

interface StatInfoDef {
  title: string;
  subtitle?: string;
  value: string;
  description: string;
  breakdown?: { execLabel: string; execDesc: string; oppLabel: string; oppDesc: string };
  notes?: string[];
}

type StatInfoKey =
  | "buyIns"
  | "payouts"
  | "profit"
  | "roi"
  | "tournamentsPlayed"
  | "itmCount"
  | "itmRate"
  | "vpip"
  | "pfr"
  | "threeBet"
  | "graphRoi"
  | "graphProfit";

type TFn = (key: string, vars?: Record<string, string | number>) => string;

function buildStatInfo(key: StatInfoKey, s: PlayerStats, t: TFn): StatInfoDef {
  switch (key) {
    case "buyIns":
      return {
        title: t("stat.buyIns"),
        value: s.totalBuyIns.toLocaleString(),
        description: t("statinfo.buyIns.desc"),
      };
    case "payouts":
      return {
        title: t("stat.payouts"),
        value: s.totalPayouts.toLocaleString(),
        description: t("statinfo.payouts.desc"),
      };
    case "profit":
      return {
        title: t("stat.profit"),
        value: formatSigned(s.profit),
        description: t("statinfo.profit.desc"),
      };
    case "roi":
      return {
        title: t("stat.roi"),
        subtitle: t("statinfo.roi.sub"),
        value: `${(s.roi * 100).toFixed(1)}%`,
        description: t("statinfo.roi.desc"),
      };
    case "tournamentsPlayed":
      return {
        title: t("stat.tournamentsPlayed"),
        value: s.tournamentsPlayed.toLocaleString(),
        description: t("statinfo.tournamentsPlayed.desc"),
      };
    case "itmCount":
      return {
        title: t("stat.itmCount"),
        subtitle: t("statinfo.itmCount.sub"),
        value: s.itmCount.toLocaleString(),
        description: t("statinfo.itmCount.desc"),
      };
    case "itmRate":
      return {
        title: t("stat.itmRate"),
        value: `${(s.itmRate * 100).toFixed(1)}%`,
        description: t("statinfo.itmRate.desc"),
      };
    case "vpip":
      return {
        title: t("stat.vpip"),
        subtitle: t("statinfo.vpip.sub"),
        value: `${(s.vpipRate * 100).toFixed(0)} (${s.vpipCount.toLocaleString()}/${s.vpipOpportunities.toLocaleString()})`,
        description: t("statinfo.vpip.desc"),
        breakdown: {
          execLabel: t("statinfo.execLabel"),
          execDesc: t("statinfo.vpip.execDesc"),
          oppLabel: t("statinfo.oppLabel"),
          oppDesc: t("statinfo.vpip.oppDesc"),
        },
        notes: [t("statinfo.vpip.note1"), t("statinfo.vpip.note2")],
      };
    case "pfr":
      return {
        title: t("stat.pfr"),
        subtitle: t("statinfo.pfr.sub"),
        value: `${(s.pfrRate * 100).toFixed(0)} (${s.pfrCount.toLocaleString()}/${s.pfrOpportunities.toLocaleString()})`,
        description: t("statinfo.pfr.desc"),
        breakdown: {
          execLabel: t("statinfo.execLabel"),
          execDesc: t("statinfo.pfr.execDesc"),
          oppLabel: t("statinfo.oppLabel"),
          oppDesc: t("statinfo.pfr.oppDesc"),
        },
        notes: [t("statinfo.pfr.note1")],
      };
    case "threeBet":
      return {
        title: t("stat.threeBet"),
        subtitle: t("statinfo.threeBet.sub"),
        value: `${(s.threeBetRate * 100).toFixed(0)} (${s.threeBetCount.toLocaleString()}/${s.threeBetOpportunities.toLocaleString()})`,
        description: t("statinfo.threeBet.desc"),
        breakdown: {
          execLabel: t("statinfo.execLabel"),
          execDesc: t("statinfo.threeBet.execDesc"),
          oppLabel: t("statinfo.oppLabel"),
          oppDesc: t("statinfo.threeBet.oppDesc"),
        },
        notes: [t("statinfo.threeBet.note1"), t("statinfo.threeBet.note2")],
      };
    case "graphRoi":
      return {
        title: t("statinfo.graphRoi.title"),
        subtitle: t("statinfo.roi.sub"),
        value: "",
        description: t("statinfo.graphRoi.desc"),
      };
    case "graphProfit":
      return {
        title: t("statinfo.graphProfit.title"),
        value: "",
        description: t("statinfo.graphProfit.desc"),
      };
  }
}

function StatInfoModal({ info, onClose }: { info: StatInfoDef; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Sheet onClose={onClose} label={info.title}>
      <SheetHeader title={info.title} subtitle={info.subtitle} />
      <SheetBody>

        {info.value && <div className="text-2xl font-bold tabular-nums text-fg mb-3">{info.value}</div>}
        <p className="text-sm text-n-10 mb-4">{info.description}</p>

        {info.breakdown && (
          <div className="rounded-[22px] bg-white/[0.06] list-rows mb-3">
            <div className="px-4 py-3">
              <div className="text-[11px] text-fg font-semibold">{info.breakdown.execLabel}</div>
              <div className="text-xs text-n-10 mt-0.5">{info.breakdown.execDesc}</div>
            </div>
            <div className="px-4 py-3">
              <div className="text-[11px] text-fg font-semibold">{info.breakdown.oppLabel}</div>
              <div className="text-xs text-n-10 mt-0.5">{info.breakdown.oppDesc}</div>
            </div>
          </div>
        )}

        {info.notes && info.notes.length > 0 && (
          <div className="rounded-[22px] bg-white/[0.06] px-4 py-3 space-y-1">
            {info.notes.map((n, i) => (
              <p key={i} className="text-[11px] text-n-9">
                ※ {n}
              </p>
            ))}
          </div>
        )}
      </SheetBody>
    </Sheet>
  );
}

const TOURNEY_GRAPH_RANGES: { key: string; label: string; limit: number }[] = [
  { key: "10", label: "10", limit: 10 },
  { key: "50", label: "50", limit: 50 },
  { key: "100", label: "100", limit: 100 },
  { key: "500", label: "500", limit: 500 },
  { key: "all", label: "All", limit: 1_000_000 },
];

/** 値域spanを4分割前後になるキリの良い目盛り間隔にする(1/2/5×10^n)。 */
function niceTickStep(span: number): number {
  if (span <= 0) return 1;
  const rough = span / 4;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rough)));
  const normalized = rough / magnitude;
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return step * magnitude;
}

function pickTickIndices(count: number, maxTicks: number): number[] {
  if (count <= maxTicks) return Array.from({ length: count }, (_, i) => i);
  const ticks: number[] = [];
  for (let i = 0; i < maxTicks; i++) {
    ticks.push(Math.round((i * (count - 1)) / (maxTicks - 1)));
  }
  return [...new Set(ticks)];
}

function formatAxisValue(v: number): string {
  return v >= 1000 || v <= -1000 ? `${(v / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })}k` : v.toLocaleString();
}

/**
 * 1系列だけの折れ線グラフ(ROI・収支・得た金額でそれぞれ1つずつ使う)。
 * x軸は「何トーナメント目か」、baselineは損益分岐の破線(収支なら0、ROIなら100%)。
 */
function SingleLineChart({
  title,
  color,
  points,
  baseline,
  formatValue,
  deltaFormat,
  onInfo,
}: {
  title: string;
  color: string;
  points: { x: number; y: number }[];
  baseline: number;
  formatValue: (v: number) => string;
  /** タイトル横に出す期間内差分の整形(出典: uiverse.io by Gidarxの「金額+増減率」表記。
   *  未指定時は formatValue をそのまま使う)。 */
  deltaFormat?: (v: number) => string;
  onInfo?: () => void;
}) {
  const { t } = useI18n();
  const delta = points.length >= 2 ? points[points.length - 1]!.y - points[0]!.y : 0;
  const deltaClass = delta > 0 ? "text-mint-400" : delta < 0 ? "text-crimson-300" : "text-fg-3";
  const header = (
    <div className="flex items-center gap-1.5 mb-1">
      <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
      <span className="text-xs font-semibold text-n-10">{title}</span>
      {points.length >= 2 && (
        <span className="ml-auto flex items-baseline gap-1.5">
          <span className="text-base font-black tabular-nums text-fg">{formatValue(points[points.length - 1]!.y)}</span>
          <span className={`text-[10px] font-bold tabular-nums ${deltaClass}`}>{(deltaFormat ?? formatValue)(delta)}</span>
        </span>
      )}
      {onInfo && (
        <button onClick={onInfo} className={`pressable text-n-9 active:text-n-10 ${points.length >= 2 ? "" : "ml-auto"}`} aria-label={t("stat.infoAria", { label: title })}>
          <InfoIcon />
        </button>
      )}
    </div>
  );

  if (points.length < 2) {
    return (
      <div>
        {header}
        <div className="py-6 text-center text-n-9 text-xs">{t("lobby.chartNeedMore")}</div>
      </div>
    );
  }

  const width = 320;
  const height = 140;
  const padLeft = 46;
  const padBottom = 16;
  // 右端に余白を取る。無いと最新値の発光ドット(半径7)と最後の目盛りの数字("30" → "3")が右端で切れていた。
  const padRight = 12;
  const plotWidth = width - padLeft - padRight;
  const plotHeight = height - padBottom;

  const values = [...points.map((p) => p.y), baseline];
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (max === min) {
    max += 1;
    min -= 1;
  }
  const margin = (max - min) * 0.08;
  min -= margin;
  max += margin;

  const toY = (v: number) => plotHeight - ((v - min) / (max - min)) * plotHeight;
  const xStep = plotWidth / (points.length - 1);
  const toX = (i: number) => padLeft + i * xStep;

  const tickStep = niceTickStep(max - min);
  const yTicks: number[] = [];
  for (let v = Math.ceil(min / tickStep) * tickStep; v <= max; v += tickStep) yTicks.push(Math.round(v * 100) / 100);
  const xTickIdx = pickTickIndices(points.length, 6);

  // 点と点を斜めの直線で繋ぐ滑らかな折れ線ではなく、値が変わった瞬間だけ垂直に跳ねる
  // 「階段状」のステップ線にする(出典参考: 株価/ログのような生データ感のある見た目)。
  // 各点で「前の値のまま横に伸びる→次の値へ垂直に跳ぶ」を繰り返す(step-after)。
  const linePath = points
    .map((p, i) => {
      if (i === 0) return `M${toX(i).toFixed(1)},${toY(p.y).toFixed(1)}`;
      const prevY = toY(points[i - 1]!.y);
      const x = toX(i);
      return `L${x.toFixed(1)},${prevY.toFixed(1)} L${x.toFixed(1)},${toY(p.y).toFixed(1)}`;
    })
    .join(" ");
  // 面塗り: 折れ線の下をプロット下端まで塗り、色→透明のグラデーションで陰影を付ける。
  const areaPath = `${linePath} L${toX(points.length - 1).toFixed(1)},${plotHeight} L${toX(0).toFixed(1)},${plotHeight} Z`;
  const gradId = `area-grad-${color.replace("#", "")}`;

  return (
    <div>
      {header}
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full" style={{ height: 130 }} preserveAspectRatio="none">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.22} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        {yTicks.map((tick) => (
          <g key={tick}>
            <line x1={padLeft} y1={toY(tick)} x2={width - padRight} y2={toY(tick)} stroke="currentColor" strokeWidth={0.5} className="text-fg-3" />
            <text x={padLeft - 6} y={toY(tick) + 3} textAnchor="end" className="fill-n-9" style={{ fontSize: 8 }}>
              {formatAxisValue(tick)}
            </text>
          </g>
        ))}

        {/* 損益分岐ライン(収支=0 / ROI=100%) */}
        <line
          x1={padLeft}
          y1={toY(baseline)}
          x2={width - padRight}
          y2={toY(baseline)}
          stroke="currentColor"
          strokeWidth={1}
          strokeDasharray="3 3"
          className="text-n-9"
        />

        <path d={areaPath} fill={`url(#${gradId})`} stroke="none" />
        <path d={linePath} fill="none" stroke={color} strokeWidth={1.75} strokeLinejoin="miter" strokeLinecap="square" />

        {xTickIdx.map((i) => (
          <text key={i} x={toX(i)} y={height - 2} textAnchor="middle" className="fill-n-9" style={{ fontSize: 8 }}>
            {points[i]!.x}
          </text>
        ))}

        {/* 最新値の発光ドット(出典: uiverse.io by Gidarx)。常時ゆっくり脈打つ輪+芯の点。 */}
        <circle cx={toX(points.length - 1)} cy={toY(points[points.length - 1]!.y)} r={5} fill={color} opacity={0.32} />
        <circle
          cx={toX(points.length - 1)}
          cy={toY(points[points.length - 1]!.y)}
          r={7}
          fill={color}
          opacity={0.25}
          className="chart-pulse-ring"
        />
        <circle cx={toX(points.length - 1)} cy={toY(points[points.length - 1]!.y)} r={2.5} fill={color} />
      </svg>
    </div>
  );
}

export { Icon };

/** ヘッダー右上のハンバーガーメニューから開くボトムシート。旧Mypageタブの機能をここに集約する。 */
/** "google" → "Google" のようにプロバイダ名を表示用ラベルに変換する。 */
function providerLabel(provider: string, t: TFn): string {
  if (provider === "google") return "Google";
  if (provider === "apple") return "Apple";
  if (provider === "email") return t("lobby.provider.email");
  return provider;
}

function HamburgerMenu({
  rating,
  displayName,
  avatarKey,
  frame,
  email,
  providers,
  isGuest,
  accessToken,
  onClose,
  onEditProfile,
  onSignOut,
  onAccountDeleted,
}: {
  displayName: string;
  avatarKey: string | null;
  /** 自分のレート(chess.com と同じ単位)。 */
  rating?: number | null;
  frame?: "silver" | "gold" | null;
  email?: string | null;
  providers?: string[];
  isGuest: boolean;
  accessToken?: string;
  onClose: () => void;
  onEditProfile: () => void;
  onSignOut?: () => void;
  /** 退会が完了したときに呼ぶ(呼び出し側でサインアウトしてホームへ戻す)。 */
  onAccountDeleted?: () => void;
}) {
  const { t } = useI18n();
  // 退会は取り消せないため、必ず2段階(ボタン→確認パネル)にする。
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const runDelete = async () => {
    if (!accessToken || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await fetch(`${SERVER_URL}/api/lobby/delete-account`, {
        method: "POST",
        headers: { authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        let reason = `HTTP ${res.status}`;
        try {
          const parsed = JSON.parse(body) as { error?: unknown };
          if (typeof parsed.error === "string") reason = parsed.error;
        } catch {
          /* 本文が読めなければステータスだけ */
        }
        setDeleteError(reason);
        setDeleting(false);
        return;
      }
      onAccountDeleted?.();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : String(err));
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-stretch justify-end" onClick={onClose}>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="absolute inset-0 bg-black/50"
      />
      <motion.div
        initial={{ x: "100%" }}
        animate={{ x: 0 }}
        exit={{ x: "100%" }}
        transition={SPRING_SHEET}
        className="glass-sheet relative my-[max(env(safe-area-inset-top),8px)] mr-2 w-[82%] max-w-sm overflow-y-auto rounded-[36px] pb-6 pt-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 flex items-center gap-3 mb-2">
          <Avatar avatarKey={avatarKey} displayName={displayName} size={48} frame={frame ?? null} />
          <div className="min-w-0">
            <div className="text-base font-semibold text-fg truncate">
              {displayName}
              {rating != null && <span className="ml-1.5 text-[13px] font-semibold tabular-nums text-fg-3">({rating})</span>}
            </div>
            {email ? (
              <div className="text-xs text-n-9 truncate">{email}</div>
            ) : (
              isGuest && <div className="text-xs text-n-9">{t("lobby.guestPlaying")}</div>
            )}
            {/* どのアカウントでログイン中かを常に確認できるよう、連携済みプロバイダを明示する */}
            {providers && providers.length > 0 && (
              <div className="text-[10px] text-n-9 truncate">
                {t("lobby.loggedInWith", { p: providers.map((p) => providerLabel(p, t)).join(" / ") })}
              </div>
            )}
          </div>
        </div>
        <div className="list-rows px-2 mt-2">
          <button onClick={onEditProfile} className="pressable w-full flex items-center justify-between px-3 py-3.5 text-sm text-fg">
            {t("menu.editProfile")} <span className="text-n-9">›</span>
          </button>
          {/* GEO DATABASE の使い方(スワイプ式チュートリアル)を再表示する導線。?guide=1 で既読でも強制表示。 */}
          <Link
            href="/geo?guide=1"
            onClick={onClose}
            className="w-full flex items-center justify-between px-3 py-3.5 text-sm text-fg"
          >
            {t("menu.geoGuide")} <span className="text-n-9">›</span>
          </Link>
          {/* 効果音のオン/オフ(端末ごと)。 */}
          <SfxToggleRow />
          {/* 言語切替。ログイン後もいつでも変更できるようメニューに常設する。 */}
          <div className="flex items-center justify-between px-3 py-3.5 text-sm text-fg">
            <span>{t("common.language")}</span>
            <LanguageSwitcher />
          </div>
          {!isGuest && accessToken && <SubscriptionCancelRow accessToken={accessToken} />}
          {onSignOut && (
            <button onClick={onSignOut} className="pressable w-full flex items-center justify-between px-3 py-3.5 text-sm text-crimson-300">
              {t("menu.logout")} <span className="text-n-9">›</span>
            </button>
          )}
          {/* アカウントの完全削除。取り消せない操作なので、必ず確認パネルを挟む。 */}
          {!isGuest && accessToken && (
            <div className="py-1">
              {!confirmingDelete ? (
                <button
                  onClick={() => setConfirmingDelete(true)}
                  className="pressable w-full flex items-center justify-between px-3 py-3.5 text-sm text-crimson-300"
                >
                  {t("menu.deleteAccount")} <span className="text-n-9">›</span>
                </button>
              ) : (
                <div className="rounded-xl bg-crimson-500/[0.06] px-3 py-3">
                  <p className="text-[13px] font-black text-crimson-300">{t("menu.deleteAccount.confirmTitle")}</p>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-n-9">{t("menu.deleteAccount.confirmBody")}</p>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-n-9">{t("menu.deleteAccount.geoNotice")}</p>
                  {deleteError && (
                    <p className="mt-2 text-[11px] font-semibold text-crimson-300">
                      {t("menu.deleteAccount.failed")}: {deleteError}
                    </p>
                  )}
                  <div className="mt-2.5 flex gap-2">
                    <button
                      onClick={() => void runDelete()}
                      disabled={deleting}
                      className="glass-btn pressable flex-1 rounded-lg bg-crimson-600 py-2 text-[12px] font-bold text-white disabled:opacity-60"
                    >
                      {deleting ? t("menu.deleteAccount.deleting") : t("menu.deleteAccount.confirm")}
                    </button>
                    <button
                      onClick={() => {
                        setConfirmingDelete(false);
                        setDeleteError(null);
                      }}
                      disabled={deleting}
                      className="glass-btn pressable flex-1 rounded-lg bg-n-4 py-2 text-[12px] font-bold text-n-10"
                    >
                      {t("common.cancel")}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 友達招待とクーポンをひとつのセクションに集約(旧ホームから移設)。 */}
        {accessToken && (
          <div className="mt-5 px-4 space-y-3">
            <p className="px-1 text-[11px] font-black uppercase tracking-[0.04em] text-fg-2">{t("menu.inviteCoupon")}</p>
            <InviteCouponCard accessToken={accessToken} />
          </div>
        )}
      </motion.div>
    </div>
  );
}

export function Lobby({
  displayName,
  avatarKey,
  email,
  providers,
  userId,
  accessToken,
  onJoin,
  onWatch,
  onFriend,
  onEditProfile,
  onSignOut,
  onAccountDeleted,
}: {
  displayName: string;
  avatarKey: string | null;
  email?: string | null;
  providers?: string[];
  userId?: string | null;
  accessToken?: string;
  onJoin: (gameKey: GameKey, unlockCode?: string) => void;
  /** フレンド対戦のルームを作る / コードで入る。 */
  /** フレンドの「プレイを見る」。 */
  onWatch?: (target: WatchTarget) => void;
  onFriend?: (intent: PrivateIntent) => void;
  onEditProfile: () => void;
  onSignOut?: () => void;
  /** 退会完了時。呼び出し側でサインアウトしてログイン画面へ戻す。 */
  onAccountDeleted?: () => void;
}) {
  const { t } = useI18n();
  const searchParams = useSearchParams();
  const [keptTab] = useState(() => hasKept("lobby.tab"));
  const [tab, setTab] = useKeptState<Tab>("lobby.tab", () => tabFromQuery(searchParams.get("tab")) ?? "home");
  // 途中の特訓が残っていれば Lesson を開いて続きから(iOS で裏に回して戻ると画面が作り直されることがある)。
  useEffect(() => {
    if (!keptTab && !searchParams.get("tab") && loadTrainerSession()) setTab("lesson");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 直前のタブとの並びの差で、切り替えの向きを決める(右へ移る = 1 / 左へ移る = -1)。
  // 向きはタブが変わったときだけ決め直す(抜けていく途中の再描画で向きが反転しないように)。
  const prevTabRef = useRef<Tab>(tab);
  const tabDirRef = useRef(1);
  if (prevTabRef.current !== tab) {
    tabDirRef.current = TAB_ORDER[tab] >= TAB_ORDER[prevTabRef.current] ? 1 : -1;
    prevTabRef.current = tab;
  }
  const tabDir = tabDirRef.current;
  // リーダーボードでタップされたプレイヤー(スタッツ詳細モーダルを開く対象)。
  const [lbTapped, setLbTapped] = useState<{ userId: string; displayName: string; avatarKey: string | null } | null>(null);
  const [stats, setStats] = useState<PlayerStats | null>(null);
  const [elite, setElite] = useState<{ frame: "silver" | "gold" | null } | null>(null);
  const [rrRating, setRRRating] = useState<RRRatingData | null>(null);
  const [tournamentHistory, setTournamentHistory] = useState<TournamentHistoryPoint[] | null>(null);
  const [reviewTournamentId, setReviewTournamentId] = useKeptState<string | null>("lobby.review", null);
  const [reviewHandId, setReviewHandId] = useKeptState<string | null>("lobby.reviewHand", null);
  // Historyタブの表示種別: ハンド履歴 / トーナメント履歴(過去トナメの棋譜解析への導線)。
  const [historyView, setHistoryView] = useKeptState<"hands" | "tournaments" | "drills">("lobby.historyView", "hands");
  const [bankrollGraph, setBankrollGraph] = useState<BankrollGraphPoint[] | null>(null);
  const [graphRangeKey, setGraphRangeKey] = useKeptState<string>("lobby.graphRangeKey", "all");
  const [infoKey, setInfoKey] = useState<StatInfoKey | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [leaderboards, setLeaderboards] = useState<Leaderboards | null>(null);
  const [lbPeriod, setLbPeriod] = useKeptState<LbPeriod>("lobby.lbPeriod", "allTime");
  const [lbMetric, setLbMetric] = useKeptState<LbMetric>("lobby.lbMetric", "profit");
  const [history, setHistory] = useState<HistoryRow[] | null>(null);
  /** お気に入りのハンド。「すべて」は新しい100件だけなので、古い分も出すために別に取る(オーナー指示)。 */
  const [favoriteHands, setFavoriteHands] = useState<HistoryRow[] | null>(null);
  const [historySubTab, setHistorySubTab] = useKeptState<"all" | "favorites">("lobby.historySubTab", "all");
  // ホーム最上段の「復帰」バナー用: いま参加中のゲーム種別(サーバーが常時記録)。非破壊peekでポーリング。
  const [activeGameKey, setActiveGameKey] = useState<GameKey | null>(null);
  // GEO DATABASE 解放のお知らせトースト。ログイン済み & まだ database タブを開いていないときだけ出す。
  const [showGeoToast, setShowGeoToast] = useState(false);

  // GEO DATABASE 解放のトースト表示判定。SSR不整合を避けるためマウント後にlocalStorageを見る。
  // 「database タブを一度開いたら(=/geo を訪れて geoDbOpened が立ったら)」以降は出さない。
  useEffect(() => {
    if (!accessToken) return; // ログイン済みユーザーのみ
    let opened = false;
    try {
      opened = localStorage.getItem("pokerart.geoDbOpened.v1") === "1";
    } catch {
      opened = true; // localStorage不可の環境では出さない側に倒す
    }
    if (opened) return;
    // 利用条件(インマネ20回)を満たした人にだけ出す(満たしていない人に「解放」と言わない)。
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void fetchGeoAccess(accessToken).then((r) => {
      if (cancelled || !r?.unlocked) return;
      setShowGeoToast(true);
      // トーストらしく数秒で自動的に引っ込める(次回ホーム表示時に database 未訪問ならまた出る)。
      timer = setTimeout(() => setShowGeoToast(false), 6000);
    });
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [accessToken]);

  // 参加中ゲームを常時確認: マウント時 + 復帰(focus/visibilitychange)時 + 30秒間隔。
  // peek=1 は結果サジェストを消費しないので、復帰後に結果が1回だけ出る通常動作を壊さない。
  useEffect(() => {
    if (!accessToken) {
      setActiveGameKey(null);
      return;
    }
    let cancelled = false;
    const poll = () => {
      fetch(`${SERVER_URL}/api/lobby/active-game?peek=1`, { headers: { authorization: `Bearer ${accessToken}` } })
        .then((res) => (res.ok ? (res.json() as Promise<{ gameKey: GameKey | null }>) : null))
        .then((json) => {
          if (!cancelled) setActiveGameKey(json?.gameKey ?? null);
        })
        .catch(() => {});
    };
    poll();
    const interval = setInterval(poll, 30_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") poll();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", poll);
    return () => {
      cancelled = true;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", poll);
    };
  }, [accessToken]);

  // 星が変わったら(履歴・棋譜解析のどこで押しても)、「すべて」の印を変え、「お気に入り」は次に見るときに取り直す。
  const favoritesShown = tab === "history" && historyView === "hands" && historySubTab === "favorites";
  useEffect(
    () =>
      onHandFavorite((handId, isFavorite) => {
        const mark = (rows: HistoryRow[] | null) => rows && rows.map((h) => (h.handId === handId ? { ...h, isFavorite } : h));
        setHistory(mark);
        setFavoriteHands((rows) => (rows?.some((h) => h.handId === handId) ? mark(rows) : null));
      }),
    [],
  );

  useEffect(() => {
    if (!accessToken) return;
    fetch(`${SERVER_URL}/api/lobby/stats`, { headers: { authorization: `Bearer ${accessToken}` } })
      .then((res) => (res.ok ? (res.json() as Promise<PlayerStats>) : null))
      .then((json) => json && setStats(json))
      .catch(() => {});
  }, [accessToken]);

  // 自分のアイコンの枠(資格者の銀・金)。卓のボタンはホームから外した(オーナー指示 2026-12-23)。
  useEffect(() => {
    if (!accessToken) return;
    fetch(`${SERVER_URL}/api/lobby/elite`, { headers: { authorization: `Bearer ${accessToken}` } })
      .then((res) => (res.ok ? (res.json() as Promise<{ frame: "silver" | "gold" | null }>) : null))
      .then((json) => json && setElite(json))
      .catch(() => {});
  }, [accessToken]);

  useEffect(() => {
    if (!accessToken) return;
    fetch(`${SERVER_URL}/api/lobby/rr-rating`, { headers: { authorization: `Bearer ${accessToken}` } })
      .then((res) => (res.ok ? (res.json() as Promise<RRRatingData>) : null))
      .then((json) => json && setRRRating(json))
      .catch(() => {});
  }, [accessToken]);

  useEffect(() => {
    if (!accessToken) return;
    fetch(`${SERVER_URL}/api/lobby/tournament-history?limit=200`, { headers: { authorization: `Bearer ${accessToken}` } })
      .then((res) => (res.ok ? (res.json() as Promise<TournamentHistoryPoint[]>) : null))
      .then((json) => json && setTournamentHistory(json))
      .catch(() => {});
  }, [accessToken]);

  useEffect(() => {
    if (!accessToken || tab !== "stats") return;
    const limit = TOURNEY_GRAPH_RANGES.find((r) => r.key === graphRangeKey)?.limit ?? 1_000_000;
    setBankrollGraph(null);
    fetch(`${SERVER_URL}/api/lobby/bankroll-graph?limit=${limit}`, { headers: { authorization: `Bearer ${accessToken}` } })
      .then((res) => (res.ok ? (res.json() as Promise<BankrollGraphPoint[]>) : null))
      .then((json) => json && setBankrollGraph(json))
      .catch(() => {});
  }, [accessToken, tab, graphRangeKey]);

  useEffect(() => {
    if (tab !== "leaderboard" || leaderboards) return;
    fetch(`${SERVER_URL}/api/lobby/leaderboards`)
      .then((res) => (res.ok ? (res.json() as Promise<Leaderboards>) : null))
      .then((json) => json && setLeaderboards(json))
      .catch(() => {});
  }, [tab, leaderboards]);

  useEffect(() => {
    if (tab !== "history" || history || !accessToken) return;
    fetch(`${SERVER_URL}/api/lobby/history`, { headers: { authorization: `Bearer ${accessToken}` } })
      .then((res) => (res.ok ? (res.json() as Promise<HistoryRow[]>) : null))
      .then((json) => json && setHistory(json))
      .catch(() => {});
  }, [tab, history, accessToken]);

  useEffect(() => {
    if (!favoritesShown || favoriteHands || !accessToken) return;
    fetch(`${SERVER_URL}/api/lobby/history?favorites=1`, { headers: { authorization: `Bearer ${accessToken}` } })
      .then((res) => (res.ok ? (res.json() as Promise<HistoryRow[]>) : null))
      .then((json) => json && setFavoriteHands(json))
      .catch(() => {});
  }, [favoritesShown, favoriteHands, accessToken]);

  const navItems: SideNavItem[] = [
    { key: "home", label: "Home", icon: "home", onClick: () => setTab("home") },
    { key: "stats", label: "Stats", icon: "stats", onClick: () => setTab("stats") },
    { key: "history", label: "History", icon: "history", onClick: () => setTab("history") },
    { key: "database", label: "Database", icon: "db", href: "/geo" },
    { key: "lesson", label: "Lesson", icon: "lesson", onClick: () => setTab("lesson") },
    { key: "leaderboard", label: "Leaderboard", icon: "trophy", onClick: () => setTab("leaderboard") },
  ];

  return (
    <div className="min-h-screen flex flex-col">
      <Header
        left={<HeaderLogo />}
        widthClass="max-w-3xl lg:max-w-none"
        center={<TopNav activeKey={tab === "tournaments" ? "history" : tab} items={navItems} />}
        right={
          <>
          {accessToken && <FriendsButton accessToken={accessToken} onWatch={onWatch} />}
          <PremiumHeaderButton />
          <span data-tour="menu" className="inline-flex rounded-full">
          <HeaderIconButton onClick={() => setMenuOpen(true)} ariaLabel={t("lobby.menuOpen")}>
            <HamburgerIcon open={menuOpen} />
          </HeaderIconButton>
          </span>
          </>
        }
      />

      {/* PC(lg以上)はヘッダー中央の横並びナビ(GTO Wizard と同じ位置)で移動し、本文は広めの1カラム。
          モバイルは従来の1カラム+下部ナビ。切り替えはCSSのブレークポイントだけで行う。 */}
      <div className="mx-auto flex w-full max-w-4xl min-h-0 flex-1 flex-col lg:max-w-5xl lg:px-6">

        <main className="min-h-0 min-w-0 flex-1 w-full overflow-y-auto px-4 pt-4 pb-28 space-y-5 lg:pb-10">
        {/* 参加中ゲームがあれば、どのタブでも最上段に常設して「必ず戻れる」導線にする。 */}
        {activeGameKey && (
          <button
            type="button"
            onClick={() => onJoin(activeGameKey)}
            aria-label={`${t("lobby.resume.title")} ${t("lobby.resume.cta")}`}
            className="group flex w-full items-center gap-3 rounded-2xl bg-n-4 px-4 py-3 text-left text-white shadow-e2 pressable"
          >
            <span className="relative grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/[0.10]">
              <Icon name="play" className="h-4 w-4 text-fg-2" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className="text-[13px] font-bold">{t("lobby.resume.title")}</span>
                <span className="rounded-full bg-surface/80 px-2 py-[1px] text-[10px] font-bold tracking-wide text-fg-2">
                  {t("lobby.resume.away")}
                </span>
              </span>
              <span className="mt-0.5 block truncate text-[11px] text-fg-2">
                {activeGameKey === "mtt" ? t("lobby.resume.mtt") : activeGameKey === "private" ? t("friend.title") : t("lobby.resume.sng")} ・{" "}
                {t("lobby.resume.desc")}
              </span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent px-3.5 py-2 text-[12px] font-bold text-on-accent">
              {t("lobby.resume.cta")}
              <Icon name="arrow-right" className="h-3.5 w-3.5 transition-transform group-active:translate-x-0.5" />
            </span>
          </button>
        )}
        <AnimatePresence mode="wait" custom={tabDir}>
        {tab === "home" && (
          <motion.div
            key="home"
            custom={tabDir}
            variants={TAB_VARIANTS}
            initial="enter"
            animate="center"
            exit="exit"
            transition={SPRING_MOVE}
            className="space-y-5"
          >
            <TabHeader command="./poker-art --boot" eyebrow="System online" title="Home" />

            <GameStartButton onJoin={onJoin} devMtt={searchParams.get("mtt") === "dev"} />
            {/* フレンド対戦(6桁のコードで友達と遊ぶ卓)。主役は Play なので、こちらは無彩色の面にする(オーナー指示)。 */}
            {onFriend && <FriendMatchButton onEnter={onFriend} />}
            <HomeTrainerButton accessToken={accessToken} />

            <PassEndingCard accessToken={accessToken} />

            {/* ブラウザのタブで開いている間だけ出る「ホーム画面に追加」の案内
                (追加しない限りアドレスバーは消せず、iOSではタブとアプリでログイン状態も別になる)。 */}
            <InstallAppCard />

            <PushOptInCard accessToken={accessToken} />

            <div data-tour="rating">
            <RRRatingCard
              displayName={displayName}
              avatarKey={avatarKey}
              frame={elite?.frame ?? null}
              data={rrRating}
              itmRate={stats?.itmRate ?? 0}
              totalBuyIns={stats?.totalBuyIns ?? 0}
              totalPayouts={stats?.totalPayouts ?? 0}
              history={tournamentHistory}
              onViewLeaderboard={() => setTab("leaderboard")}
              onViewHistory={() => setTab("tournaments")}
            />
            </div>

            {accessToken && <FeedbackCard accessToken={accessToken} />}

            <AppShareCard />

            <div className="pt-1">
              <p className="mt-1.5 text-center text-[10px] tabular-nums text-fg-3">
                <span className="text-fg-3">{"$ "}</span>
                poker-art --version {APP_VERSION} · Coffiest · © 2026 Poker ART{" "}
                <span className="whitespace-nowrap">· Powered by Runner Runner</span>
                <span className="term-cursor bg-fg-3" style={{ width: 5, height: 10, verticalAlign: "-1px" }} aria-hidden="true" />
              </p>
            </div>
          </motion.div>
        )}

        {tab === "stats" && (
          <motion.div
            key="stats"
            custom={tabDir}
            variants={TAB_VARIANTS}
            initial="enter"
            animate="center"
            exit="exit"
            transition={SPRING_MOVE}
            className="space-y-3"
          >
            <TabHeader command="cat stats.log" eyebrow="Your numbers" title="Stats" />

            {accessToken ? (
              stats ? (
                <>
                  {/* 収支サマリー(出典: uiverse.io by Gidarxの「アイコン付き見出し+仕切り線で
                      2分割された金額表記」)。左が収支・右が ROI(オーナー指定)。得た金額・かけた金額は
                      各列の下の小さい補足に回し、タップで従来どおり説明モーダルを開ける。 */}
                  <AnimatedCard delay={0.06}>
                    <div className="flex items-center gap-3 border-b border-line pb-4">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/[0.10]">
                        <Icon name="coins" className="h-5 w-5 text-fg-2" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-[13px] font-bold text-fg">{t("lobby.sec.profit")}</p>
                        <p className="text-[10px] text-fg-3">
                          {t("stat.tournamentsPlayed")} {stats.tournamentsPlayed.toLocaleString()}
                        </p>
                      </div>
                    </div>
                    <div className="flex divide-x divide-line pt-4">
                      <div className="flex-1 pr-4">
                        <StatTile
                          label={t("stat.profit")}
                          value={formatSigned(stats.profit)}
                          valueClass={signedClass(stats.profit)}
                          countTo={stats.profit}
                          format={(n) => formatSigned(Math.round(n))}
                          valueSize="lg"
                          onInfo={() => setInfoKey("profit")}
                          captionLabel={t("stat.payouts")}
                          captionValue={stats.totalPayouts.toLocaleString()}
                          captionClass="text-fg-2"
                          onCaptionInfo={() => setInfoKey("payouts")}
                        />
                      </div>
                      <div className="flex-1 pl-4">
                        <StatTile
                          label={t("stat.roi")}
                          value={`${stats.roi * 100 - 100 >= 0 ? "+" : ""}${(stats.roi * 100 - 100).toFixed(1)}%`}
                          valueClass={signedClass(stats.roi * 100 - 100)}
                          countTo={stats.roi * 100 - 100}
                          format={(n) => `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`}
                          valueSize="lg"
                          onInfo={() => setInfoKey("roi")}
                          captionLabel={t("stat.buyIns")}
                          captionValue={stats.totalBuyIns.toLocaleString()}
                          captionClass="text-fg-2"
                          onCaptionInfo={() => setInfoKey("buyIns")}
                        />
                      </div>
                    </div>
                  </AnimatedCard>

                  <AnimatedCard delay={0.1}>
                    <div className="mb-3"><RuleLabel>{t("lobby.sec.tourneyResults")}</RuleLabel></div>
                    <div className="grid grid-cols-3 gap-x-2 gap-y-4">
                      <StatTile
                        label={t("stat.tournamentsPlayed")}
                        value={stats.tournamentsPlayed.toLocaleString()}
                        countTo={stats.tournamentsPlayed}
                        format={(n) => Math.round(n).toLocaleString()}
                        onInfo={() => setInfoKey("tournamentsPlayed")}
                      />
                      <StatTile
                        label={t("stat.itmCount")}
                        value={stats.itmCount.toLocaleString()}
                        countTo={stats.itmCount}
                        format={(n) => Math.round(n).toLocaleString()}
                        onInfo={() => setInfoKey("itmCount")}
                      />
                      <StatTile
                        label={t("stat.itmRate")}
                        value={`${(stats.itmRate * 100).toFixed(1)}%`}
                        countTo={stats.itmRate * 100}
                        format={(n) => `${n.toFixed(1)}%`}
                        onInfo={() => setInfoKey("itmRate")}
                      />
                    </div>
                  </AnimatedCard>

                  {/* 収支推移グラフ(出典: uiverse.io by Gidarxの「アイコン付き見出し+背景オーラ+
                      発光ドットの折れ線」を、既存のROI/収支2チャートへ適用。ホバー限定だった
                      オーラは常時ごく薄く出す(タッチ端末にhoverは無いため)。 */}
                  <AnimatedCard delay={0.18}>
                    <div className="relative -m-4 overflow-hidden rounded-[20px] p-4">

                      <div className="relative flex items-center gap-3 border-b border-line pb-4">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/[0.10]">
                          <Icon name="graph-up" className="h-5 w-5 text-fg-2" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-[13px] font-bold text-fg">{t("lobby.sec.trend")}</p>
                          <p className="text-[10px] text-fg-3">
                            {t("lobby.recentTourneys")} · {TOURNEY_GRAPH_RANGES.find((r) => r.key === graphRangeKey)?.label}
                          </p>
                        </div>
                      </div>

                      <div className="relative pt-4">
                        {bankrollGraph === null ? (
                          <div className="space-y-6">
                            <ChartSkeleton />
                            <ChartSkeleton />
                          </div>
                        ) : (
                          <div className="space-y-6">
                            <SingleLineChart
                              title={t("stat.roi")}
                              color="#00AEBB" /* テーマのアクセント。1画面に1つだけ置く「主役」の色 */
                              points={bankrollGraph.map((p) => ({ x: p.tournamentIndex, y: Math.round(p.roi * 1000) / 10 }))}
                              baseline={100}
                              formatValue={(v) => `${v.toFixed(1)}%`}
                              deltaFormat={(v) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}pt`}
                              onInfo={() => setInfoKey("graphRoi")}
                            />
                            <SingleLineChart
                              title={t("stat.profit")}
                              color="#E8E4D3"
                              points={bankrollGraph.map((p) => ({ x: p.tournamentIndex, y: p.cumulativeProfit }))}
                              baseline={0}
                              formatValue={(v) => formatSigned(v)}
                              onInfo={() => setInfoKey("graphProfit")}
                            />
                          </div>
                        )}

                        <div className="mt-4 flex justify-center">
                          <SegmentedTabs
                            ariaLabel={t("lobby.recentTourneys")}
                            items={TOURNEY_GRAPH_RANGES.map((r) => ({ key: r.key, label: r.label }))}
                            value={graphRangeKey}
                            onChange={setGraphRangeKey}
                          />
                        </div>
                      </div>
                    </div>
                  </AnimatedCard>
                </>
              ) : (
                <ListSkeleton />
              )
            ) : (
              <div className="py-10 text-center text-n-9 text-sm">{t("lobby.needLoginStats")}</div>
            )}
          </motion.div>
        )}

        {tab === "leaderboard" && (
          <motion.div
            key="leaderboard"
            custom={tabDir}
            variants={TAB_VARIANTS}
            initial="enter"
            animate="center"
            exit="exit"
            transition={SPRING_MOVE}
          >
            <TabHeader command="curl leaderboard --top" eyebrow="Ranking" title="Leaderboard" />

            {/* 期間タブ(Weekly / All Time / 直近10)。 */}
            <SegmentedTabs
              className="mb-3"
              ariaLabel="集計期間"
              items={LB_PERIODS.map((p) => ({ key: p.key, label: t(p.labelKey) }))}
              value={lbPeriod}
              onChange={setLbPeriod}
            />

            {/* 指標セレクタ(収支 / ROI / 偏差値 / インマネ率)。 */}
            <SegmentedTabs
              className="mb-4"
              ariaLabel="ランキング指標"
              items={LB_METRICS.map((m) => ({ key: m.key, label: t(m.labelKey) }))}
              value={lbMetric}
              onChange={setLbMetric}
            />

            <SectionCard>
              {(() => {
                if (leaderboards === null) {
                  return <ListSkeleton />;
                }
                const rows = [...leaderboards[lbPeriod]].sort((a, b) => {
                  const av = a[lbMetric];
                  const bv = b[lbMetric];
                  return bv - av;
                });
                if (rows.length === 0) {
                  return (
                    <EmptyState
                      icon="trophy"
                      title={t("lobby.lb.emptyTitle")}
                      subtitle={t("lobby.lb.emptySub")}
                    />
                  );
                }
                return (
                  <div className="-mx-1">
                    {rows.map((row, i) => {
                      const isYou = userId != null && row.userId === userId;
                      const primary = formatLbMetric(row, lbMetric);
                      const primaryClass =
                        lbMetric === "profit" ? signedClass(row.profit) : "text-fg";
                      return (
                        <motion.button
                          key={row.userId}
                          type="button"
                          onClick={() =>
                            setLbTapped({ userId: row.userId, displayName: row.displayName, avatarKey: row.avatarKey })
                          }
                          initial={{ opacity: 0, y: 10 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.3, delay: Math.min(i * 0.03, 0.45) }}
                          style={{ ["--row-inset" as string]: "78px" }}
                          className={`list-row flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left ${
                            isYou ? "bg-white/[0.08]" : ""
                          }`}
                        >
                          <div className="w-6 text-center text-sm font-bold tabular-nums text-n-10">{i + 1}</div>
                          <Avatar userId={row.userId} avatarKey={row.avatarKey} size={30} frame={leaderboards.frames?.[row.userId] ?? null} />
                          <div className="flex-1 min-w-0">
                            <div className="text-sm text-fg truncate">
                              <PlayerName userId={row.userId} name={row.displayName} />
                              {row.rating != null && <span className="ml-1 text-[11px] tabular-nums text-fg-3">({row.rating})</span>}
                              {isYou && <span className="text-fg-3 text-[10px] ml-1">{t("lobby.you")}</span>}
                            </div>
                            <div className="text-[10px] text-n-9 tabular-nums">{t("lobby.nTournaments", { n: row.tournamentsPlayed })}</div>
                          </div>
                          <div className="text-right">
                            <div className={`text-sm font-bold tabular-nums ${primaryClass}`}>{primary}</div>
                            <div className="text-[10px] text-n-9 tabular-nums">
                              {lbMetric !== "profit" && `${t("result.m.profit")} ${formatSigned(row.profit)}`}
                              {lbMetric === "profit" && `ROI ${(row.roi * 100).toFixed(0)}%`}
                            </div>
                          </div>
                        </motion.button>
                      );
                    })}
                  </div>
                );
              })()}
            </SectionCard>
            {/* バージョン表記 → パスコード → 管理者画面(オーナー指示)。下のタブバーに隠れないよう余白を取る。 */}
            <div className="pb-24">
              <AdminVersionFooter />
            </div>
          </motion.div>
        )}

        {tab === "history" && (
          <motion.div
            key="history"
            custom={tabDir}
            variants={TAB_VARIANTS}
            initial="enter"
            animate="center"
            exit="exit"
            transition={SPRING_MOVE}
          >
            <TabHeader command="tail -f hands.log" eyebrow="Every hand" title="Hand History" />
            {/* ハンド履歴 / トーナメント履歴の切替。過去トナメは各カードから棋譜解析へ飛べる。 */}
            <SegmentedTabs
              className="mb-3"
              ariaLabel="履歴の種類"
              items={[
                { key: "hands", label: t("lobby.historyView.hands") },
                { key: "tournaments", label: t("lobby.historyView.tourneys") },
                { key: "drills", label: t("lobby.historyView.drills") },
              ]}
              value={historyView}
              onChange={setHistoryView}
            />
            {historyView === "drills" ? (
              <DrillFavorites accessToken={accessToken} />
            ) : historyView === "tournaments" ? (
              <TournamentResultsSection accessToken={accessToken} tournamentHistory={tournamentHistory} />
            ) : (
            <SectionCard>
              {!accessToken ? (
                <div className="py-10 text-center text-n-9 text-sm">{t("lobby.needLoginHistory")}</div>
              ) : history === null ? (
                <ListSkeleton />
              ) : (
                <>
                  <SegmentedTabs
                    className="mb-3"
                    ariaLabel="履歴の絞り込み"
                    items={[
                      { key: "all", label: t("lobby.all") },
                      { key: "favorites", label: t("lobby.favorites") },
                    ]}
                    value={historySubTab}
                    onChange={setHistorySubTab}
                  />
                  <RedoButton
                    key={historySubTab}
                    mode={historySubTab === "favorites" ? "favorite" : "blunder"}
                    accessToken={accessToken}
                    version={historySubTab === "favorites" ? (favoriteHands ?? []).filter((h) => h.isFavorite).length : 0}
                  />

                  {(() => {
                    // 取れるまでは、手元にある新しい100件のうちのお気に入りを出しておく。
                    const rows = historySubTab === "favorites" ? (favoriteHands ?? history).filter((h) => h.isFavorite) : history;
                    if (rows.length === 0) {
                      return historySubTab === "favorites" ? (
                        <EmptyState
                          icon="star"
                          title={t("lobby.hist.favEmptyTitle")}
                          subtitle={t("lobby.hist.favEmptySub")}
                        />
                      ) : (
                        <EmptyState
                          icon="cards"
                          title={t("lobby.hist.emptyTitle")}
                          subtitle={t("lobby.hist.emptySub")}
                        />
                      );
                    }
                    // トナメごとには区切らない。1手=1行、全行を細い線で区切る(Apple Music と同じ。オーナー指示)。
                    return (
                      <div className="-mx-4">
                        {rows.map((h) => {
                          const deltaBb = h.bigBlind > 0 ? h.deltaChips / h.bigBlind : 0;
                          const rounded = Math.round(deltaBb * 10) / 10;
                          const label = rounded === 0 ? "±0bb" : `${rounded > 0 ? "+" : ""}${rounded}bb`;
                          return (
                            <SwipeFavoriteRow
                              key={h.handId}
                              favorite={h.isFavorite}
                              onToggle={() => void saveHandFavorite(accessToken, h.handId, !h.isFavorite)}
                              label={h.isFavorite ? t("lobby.unfavorite") : t("lobby.favorite")}
                              style={{ ["--row-inset" as string]: "16px" }}
                            >
                              <div className="flex items-center gap-3 px-4 py-3">
                                <div className="min-w-0 flex-1">
                                  <div className="mb-1.5 flex items-center gap-2 text-[11px] text-n-9">
                                    <span className="tabular-nums">
                                      {new Date(h.playedAt).toLocaleString("ja-JP", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}
                                    </span>
                                    <span className="rounded bg-white/[0.08] px-1.5 py-[1px] text-[11px] font-semibold text-fg">{h.position}</span>
                                    {h.isFavorite && <Icon name="star" filled className="h-3 w-3 text-fg-2" />}
                                    {/* 収支はカードと同じ段に置くと、7枚並んだとき狭い端末で重なる。日時の段の右端に置く。 */}
                                    <span className={`ml-auto shrink-0 text-[13px] font-bold tabular-nums ${signedClass(h.deltaChips)}`}>{label}</span>
                                  </div>
                                  <div className="flex items-center gap-1">
                                    {h.holeCards.map((c, i) => (
                                      <PlayingCard key={i} card={c} size="sm" dealDelay={0} />
                                    ))}
                                    <span className="w-1.5" />
                                    {h.board.map((c, i) => (
                                      <PlayingCard key={`b-${i}`} card={c} size="sm" dealDelay={0} />
                                    ))}
                                  </div>
                                </div>
                                <ReviewBadgeButton
                                  tournamentId={h.tournamentId}
                                  handId={h.handId}
                                  accessToken={accessToken}
                                  label={t("lobby.reviewRowHint")}
                                  onClick={() => {
                                    setReviewHandId(h.handId);
                                    setReviewTournamentId(h.tournamentId);
                                  }}
                                />
                              </div>
                            </SwipeFavoriteRow>
                          );
                        })}
                      </div>
                    );
                  })()}
                </>
              )}
            </SectionCard>
            )}
          </motion.div>
        )}

        {tab === "lesson" && (
          <motion.div
            key="lesson"
            initial={{ opacity: 0, x: -12 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 12 }}
            transition={SPRING_MOVE}
            className="pb-24"
          >
            <TabHeader command="./lesson --with bally" eyebrow="Learn with Bally" title="Lesson" />
            <LessonTab accessToken={accessToken} />
          </motion.div>
        )}

        {tab === "tournaments" && (
          <motion.div
            key="tournaments"
            custom={tabDir}
            variants={TAB_VARIANTS}
            initial="enter"
            animate="center"
            exit="exit"
            transition={SPRING_MOVE}
          >
            <TabHeader command="ls tournaments/" eyebrow="Results" title="Tournaments" />
            <TournamentResultsSection accessToken={accessToken} tournamentHistory={tournamentHistory} />
          </motion.div>
        )}
        </AnimatePresence>

        {/* 広告枠。どのタブでも本文の一番下、フッターナビの手前に置く。スクロールし切った
            ところなので導線を遮らない。広告ユニット未作成・有料プラン加入者には出ない。 */}
        <div className="mt-6">
          <AdSlot placement="lobby" />
        </div>

        </main>
      </div>

      {/* 下部フッターナビはモバイル/タブレットのみ。lg以上はヘッダー中央の TopNav が担う。 */}
      <div className="lg:hidden">
        <Footer activeKey={tab} items={navItems} />
      </div>

      <AnimatePresence>
        {stats && infoKey && <StatInfoModal key="stat-info" info={buildStatInfo(infoKey, stats, t)} onClose={() => setInfoKey(null)} />}
      </AnimatePresence>
      <AnimatePresence>
        {menuOpen && (
          <HamburgerMenu
            displayName={displayName}
            avatarKey={avatarKey}
            frame={elite?.frame ?? null}
            rating={rrRating?.rating ?? null}
            email={email}
            providers={providers}
            isGuest={!accessToken}
            accessToken={accessToken}
            onClose={() => setMenuOpen(false)}
            onEditProfile={() => {
              setMenuOpen(false);
              onEditProfile();
            }}
            onSignOut={
              onSignOut
                ? () => {
                    setMenuOpen(false);
                    onSignOut();
                  }
                : undefined
            }
            onAccountDeleted={() => {
              setMenuOpen(false);
              onAccountDeleted?.();
            }}
          />
        )}
      </AnimatePresence>

      {/* リーダーボードのプレイヤーをタップ→そのプレイヤーのスタッツ詳細(卓上と同じモーダル)。 */}
      <AnimatePresence>
        {lbTapped && (
          <PlayerDetailModal
            target={lbTapped}
            accessToken={accessToken}
            onClose={() => setLbTapped(null)}
          />
        )}
      </AnimatePresence>

      {/* Historyタブから開く棋譜解析モーダル(総括→再生)。 */}
      <AnimatePresence>
        {reviewTournamentId && (
          <TournamentReviewModal
            tournamentId={reviewTournamentId}
            accessToken={accessToken}
            initialHandId={reviewHandId}
            onClose={() => {
              if (accessToken) refreshReviewBadges(reviewTournamentId, accessToken);
              setReviewTournamentId(null);
              setReviewHandId(null);
            }}
          />
        )}
      </AnimatePresence>

      {/* GEO DATABASE 解放のお知らせ(小さめトースト)。タップで database タブ(/geo)へ。 */}
      <AnimatePresence>
        {showGeoToast && (
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+84px)] z-40 flex justify-center px-4 lg:bottom-6"
          >
            <Link
              href="/geo"
              onClick={() => setShowGeoToast(false)}
              className="glass-sheet flex max-w-[360px] items-center gap-3 rounded-[26px] px-4 py-3 text-left"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/[0.10] text-fg">
                {/* データベースアイコン(絵文字禁止のためSVG) */}
                <Icon name="db" className="h-4 w-4" />
              </span>
              <span className="min-w-0">
                <span className="block text-[12.5px] font-black leading-tight text-white">GEO DATABASE が解放されました</span>
                <span className="mt-0.5 block text-[11px] leading-snug text-white/70">database タブから使ってみましょう →</span>
              </span>
            </Link>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** メニューの「効果音」のオン/オフ。 */
function SfxToggleRow() {
  const { t } = useI18n();
  const [on, setOn] = useState(true);
  useEffect(() => setOn(sfxEnabled()), []);
  return (
    <button
      type="button"
      onClick={() => {
        const next = !on;
        setSfxEnabled(next);
        setOn(next);
        if (next) playSfx("chip");
      }}
      className="pressable w-full flex items-center justify-between px-3 py-3.5 text-sm text-fg"
      aria-pressed={on}
    >
      <span>{t("menu.sfx")}</span>
      <span className={`rounded-full px-2.5 py-0.5 text-[12px] font-black ${on ? "bg-fg text-ink" : "bg-white/[0.08] text-fg-3"}`}>
        {on ? t("menu.sfxOn") : t("menu.sfxOff")}
      </span>
    </button>
  );
}
