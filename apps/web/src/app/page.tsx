"use client";

import { useKeptState } from "@/lib/keptState";
import { AlertDialog } from "@/components/ui/Modal";
import { BlindLevelBanner } from "@/components/BlindLevelBanner";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { BLIND_STRUCTURE } from "@meta-geo/engine/src/blindStructure.js";
import { NoticeSheet } from "@/components/NoticeSheet";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { FADE, SPRING_SNAPPY } from "@/lib/motion";
import { usePokerSocket, type GameKey, type LevelInfo, type TournamentInfo, type SeatPlayerInfo, type SocketDiag, type TournamentOverInfo } from "@/lib/socket";
import { FavoriteStar } from "@/components/FavoriteStar";
import type { FavoriteResult } from "@/lib/drills";
import { PokerTable } from "@/components/PokerTable";
import { ActionBar } from "@/components/ActionBar";
import { useAuth } from "@/lib/useAuth";
import { useProfile, saveProfile } from "@/lib/profile";
import { DrillWatchScreen } from "@/components/friends/DrillWatchScreen";
import { canAdvance } from "@/lib/drillView";
import { FriendWatchBar } from "@/components/friends/FriendWatchBar";
import { takePendingWatch, useFriends, useWatchOpener, type WatchTarget } from "@/lib/friends";
import { capturePendingReferralCode, redeemReferral, takePendingReferralCode } from "@/lib/referral";
import { LoginScreen } from "@/components/LoginScreen";
import { Onboarding } from "@/components/Onboarding";
import { Lobby } from "@/components/Lobby";
import { BlindStructureSheet } from "@/components/BlindStructureSheet";
import { TournamentResultScreen, fetchResultSnapshot, type ResultStatsSnapshot } from "@/components/TournamentResultScreen";
import { GameHandHistorySheet } from "@/components/GameHandHistorySheet";
import { GameChatSheet } from "@/components/GameChatSheet";
import { CountBadge } from "@/components/friends/FriendsButton";
import { PlayerDetailModal } from "@/components/PlayerDetailModal";
import { CoachTour, TOUR_DONE_EVENT, hasTourBeenSeen } from "@/components/CoachTour";
import { ReportErrorButton } from "@/components/ReportErrorButton";
import { loadMarkings } from "@/lib/markings";
import { fetchPlayerProfile } from "@/lib/playerNotes";
import type { SeatHud } from "@/components/Seat";
import { fetchBlockedUserIds } from "@/lib/playerModeration";
import type { AmountDisplayMode } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { tierLabel } from "@/lib/sngTiers";
import { Icon, type IconName } from "@/components/Icon";
import { Loader } from "@/components/ui/Loader";
import { TermPrompt } from "@/components/Header";
import { liveHands, useRunoutEquity } from "@/lib/runoutEquity";
import { cardToString } from "@meta-geo/engine/src/types/card.js";
import { AdsAllowedProvider } from "@/components/AdSlot";
import {
  PrivateClosedNotice,
  PrivateLobbyBar,
  PrivateMemberSheet,
  PrivateSettingsSheet,
  PrivateReentryPrompt,
  PrivateWatchBar,
  PrivateBustedSheet,
  PrivateStandingsSheet,
} from "@/components/friend/PrivateLobby";
import { BLIND_SPEEDS, rememberedRoomCode, type PrivateIntent } from "@/lib/privateRoom";

const SEAT_COUNT = 6;

/**
 * 進行停止(フリーズ)の原因分類コード→ユーザー向けのタイトル/説明。
 * コードは socket.ts の classifyStall が判定する。スクリーンショットから原因を特定できるよう、
 * オーバーレイにはこの文言と合わせてコードそのもの・通信診断の詳細も表示する。
 */
const STALL_INFO: Record<string, { title: string; body: string }> = {
  "F-OFFLINE": {
    title: "インターネット接続がオフラインです",
    body: "端末の通信環境(Wi-Fi/モバイル回線)をご確認ください。回線が戻り次第、自動で卓へ復帰します。",
  },
  "F-DISCONNECTED": {
    title: "サーバーとの接続が切れています",
    body: "自動で再接続しています…。長く続く場合は通信環境をご確認ください。",
  },
  "F-ZOMBIE": {
    title: "サーバーからの応答が途絶えています",
    body: "接続は維持されていますがデータが届いていません。接続を作り直して再同期しています…",
  },
  "F-NO-PROGRESS": {
    title: "サーバー側で卓の進行が止まっています",
    body: "通信は生きていますが、盤面の更新が届いていません。サーバーへ再同期を要求しています…",
  },
  "F-NEXT-HAND": {
    title: "次のハンドの開始が遅れています",
    body: "サーバーの応答待ちです。自動で再同期を試みています…(数秒お待ちください)",
  },
  "F-TURN-EXPIRED": {
    title: "手番の時間切れ処理が行われていません",
    body: "手番タイマーの期限を過ぎてもサーバーが進行を処理していません。再同期しています…",
  },
};

/** 診断表示用: タイムスタンプを「N秒前」表記にする(未記録は「なし」)。 */
function diagAgo(ts: number | null, now: number): string {
  if (ts === null) return "なし";
  return `${Math.max(0, Math.round((now - ts) / 1000))}秒前`;
}

/**
 * noActiveGame(進行中の卓なし応答)の理由コード→ユーザー向け説明。
 * どの分岐で「卓なし」と判定されたかをスクリーンショットから特定できるようにする。
 */
const GAME_GONE_INFO: Record<string, string> = {
  NO_SESSION: "サーバーにあなたの進行中セッションの記録がありません。サーバーの再起動でセッションが失われたか、ゲームが既に片付けられています。",
  SESSION_FINISHED: "このゲームはサーバー上で終了済みです。結果はホームでご確認ください。",
  USER_DONE: "このゲームでのあなたの成績は既に確定しています(バストまたは離脱済み)。",
  AUTH_FAILED: "ログイン情報の再検証に失敗し続けています(トークン期限切れの可能性)。自動で更新を待っていますが、戻らない場合は一度ログインし直してください。",
  RESUME_ERROR: "復帰処理でサーバー内部エラーが発生しています。自動で再試行しています。",
  UNKNOWN: "このゲームはすでに終了しているか、サーバーの再起動でセッションが失われました。",
};

/**
 * 停止オーバーレイの通信診断詳細。原因コード・接続状態・各種イベントの最終受信時刻・
 * 直近アクションのACK状況を等幅で列挙し、スクリーンショット1枚で原因を切り分けられるようにする。
 */
function StallDiagDetails({ diag, connected }: { diag: SocketDiag; connected: boolean }) {
  const now = Date.now();
  const act = diag.lastAction;
  const actLine = act
    ? `${act.kind} ${diagAgo(act.sentAt, now)}送信 → ${
        act.status === "pending"
          ? "応答待ち"
          : act.status === "timeout"
            ? "応答なし(タイムアウト)"
            : act.status === "unsent"
              ? "未接続で送信不可"
              : `受領 ${act.ackCode ?? "OK"}(${act.ackElapsedMs ?? 0}ms)`
      }`
    : "なし";
  const lines: [string, string][] = [
    ["コード", diag.stallReason ?? "-"],
    [
      "接続",
      connected
        ? "接続中"
        : `切断(${diag.disconnectReason ?? "理由不明"}${diag.connectErrorMessage ? ` / ${diag.connectErrorMessage}` : ""})`,
    ],
    ["最終受信", `${diagAgo(diag.lastEventAt, now)}${diag.lastEventName ? `(${diag.lastEventName})` : ""}`],
    ["盤面更新", diagAgo(diag.lastStateAt, now)],
    ["手番通知", diagAgo(diag.lastTurnTimerAt, now)],
    ["ハンド終了", diagAgo(diag.lastHandEndedAt, now)],
    ["再同期", `${diag.resyncCount}回 / 再接続試行 ${diag.reconnectAttempts}回`],
    ["アクション", actLine],
  ];
  return (
    <div className="mt-2 rounded-lg bg-white/[0.05] px-2.5 py-2 font-mono text-[10px] leading-relaxed text-fg-2">
      {lines.map(([k, v]) => (
        <div key={k} className="flex gap-2">
          <span className="w-16 shrink-0 text-fg-3">{k}</span>
          <span className="min-w-0 break-all">{v}</span>
        </div>
      ))}
    </div>
  );
}

/** 残り時間をmm:ssに整形する(endsAtが無ければ "--:--")。 */
function formatCountdown(endsAt: number | null, now: number): string {
  if (!endsAt) return "--:--";
  const remaining = Math.max(0, endsAt - now);
  const m = Math.floor(remaining / 60000);
  const s = Math.floor((remaining % 60000) / 1000);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/**
 * 毎秒更新のカウントダウン表示。
 *
 * 重要: 毎秒のsetStateを親(GameScreen)に持たせると、テーブル・全席・framer-motionの
 * ツリー全体が1秒ごとに再描画され、スマートフォンが発熱する原因になる。
 * 秒針を持つのはこの葉コンポーネントだけに閉じ込め、再描画をテキスト1つに限定する。
 */
function CountdownText({ endsAt, className }: { endsAt: number | null; className?: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!endsAt) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [endsAt]);
  return <span className={className}>{formatCountdown(endsAt, now)}</span>;
}

function SettingsPopover({
  onShowStructure,
  onShowHistory,
  onShowChatLog,
  unread = 0,
  onClose,
}: {
  onShowStructure: () => void;
  onShowHistory: () => void;
  /** 卓のチャットとフレンドの DM。プレイを見ている間は渡さない。 */
  onShowChatLog?: () => void;
  /** まだ読んでいない DM の数。 */
  unread?: number;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const reduce = useReducedMotion();
  const rows: { icon: IconName; label: string; badge?: number; run: () => void }[] = [
    { icon: "history", label: t("settings.handHistory"), run: onShowHistory },
    { icon: "layers", label: t("settings.blindStructure"), run: onShowStructure },
    ...(onShowChatLog ? [{ icon: "chat" as const, label: t("seat.chat"), badge: unread, run: onShowChatLog }] : []),
  ];
  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      {/* 押したボタン(右上)から広がる iOS のメニュー。 */}
      <motion.div
        role="menu"
        initial={{ opacity: 0, scale: reduce ? 1 : 0.4 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: reduce ? 1 : 0.4 }}
        transition={reduce ? FADE : SPRING_SNAPPY}
        className="glass-sheet absolute right-3 top-[calc(env(safe-area-inset-top)+44px)] z-50 w-60 origin-top-right rounded-[26px] p-2"
      >
        {rows.map((r) => (
          <button
            key={r.label}
            type="button"
            role="menuitem"
            onClick={() => {
              onClose();
              r.run();
            }}
            className="flex h-12 w-full items-center gap-3 rounded-[18px] px-3 text-left text-[15px] font-semibold text-fg active:bg-white/[0.12]"
          >
            <Icon name={r.icon} className="h-5 w-5 shrink-0 text-fg-2" />
            {r.label}
            {Boolean(r.badge) && <CountBadge n={r.badge!} className="ml-auto" />}
          </button>
        ))}
      </motion.div>
    </>
  );
}

/**
 * チップを破棄してゲームから離脱するボタン。設定メニューの中の1項目だと破壊的操作が
 * 他の閲覧系メニューと同列になり誤タップしやすいため、設定ボタンの隣に独立した丸アイコン
 * ボタンとして切り出した(設定ボタンと同じ寸法・意匠)。タップで即、画面中央にスクリム付きの
 * 確認モーダルを表示する(このアプリの他の確認モーダル=PasscodeModalと同じ構成: 全画面スクリム
 * +中央カード)。
 *
 * 以前はホバーで横に伸びてラベルが現れる演出(出典: uiverse.io by AKAspidey01)だったが、
 * タッチ操作では機能しない ―― タップ後もフォーカスが残って伸びたまま固定され、ラベルの
 * 「チップを破棄して離脱」が幅いっぱいで見切れる不具合になっていた。ホバー前提の演出を
 * タッチ主体の画面へ持ち込んだのが原因のため、展開演出そのものをやめて常時アイコンのみ+
 * 通常の確認モーダルへ変更した。
 */
function LeaveTableButton({ onLeave }: { onLeave: () => void }) {
  const { t } = useI18n();
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setConfirming(true)}
        aria-label={t("settings.leave")}
        className="glass-btn pressable shrink-0 h-9 w-9 rounded-full glass-panel flex items-center justify-center text-crimson-300"
      >
        <Icon name="chevron-left" className="h-4 w-4" />
      </button>
      <AnimatePresence>
        {confirming && (
          <AlertDialog
            key="leave"
            onClose={() => setConfirming(false)}
            label={t("settings.leave")}
            message={t("settings.leaveConfirm")}
            actions={[
              { label: t("settings.leaveCancel"), onClick: () => setConfirming(false) },
              {
                label: t("settings.leaveDo"),
                tone: "danger",
                onClick: () => {
                  // 先に確認を閉じる。閉じずに離脱すると、確認が結果画面の前に残り続ける(オーナー指摘)。
                  setConfirming(false);
                  onLeave();
                },
              },
            ]}
          />
        )}
      </AnimatePresence>
    </>
  );
}

/**
 * 自席の席ピルの左外に積む、小さな補助トグル(タイムバンク・離席)。
 *
 * 卓の中に置くので、卓と一緒に縮む(`useFitScale` の zoom 箱の中にある)。
 * 常時アニメーションする卓画面なので、ONの表現は色だけにして影やぼかしは足さない。
 * チェックボックス(uiverse.io by PriyanshuGupta28)の押しやすさ改善に合わせ、
 * 高さ28px→36pxへ(タップしやすい最小サイズに寄せる)。
 * OFFの状態も常に読める明るさで塗る(以前は半透明のガラス+暗めの文字で、いつでも押せる
 * のに「押せなさそう」に見えるという指摘を受けた。卓外の背景がサーキット基板グリッドに
 * なってからは特にコントラストが沈んで見えていた)。
 */
function SeatAsideToggle({
  active,
  onClick,
  ariaLabel,
  children,
}: {
  active: boolean;
  onClick: () => void;
  ariaLabel: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      aria-pressed={active}
      className={`glass-btn pressable flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 transition-colors ${
        active ? "bg-fg text-ink" : "bg-surface-2 text-fg"
      }`}
    >
      {children}
    </button>
  );
}

/**
 * {@link SeatAsideToggle} の中身(タイムバンク予約・チェック/フォールド予約)。
 * 出典: uiverse.io by andrew-manzyk。枠(rect)の一部とチェックマーク(polyline)を、
 * ONになった瞬間にstroke-dasharrayで描き進める(globals.cssの.seat-check-mark)。
 * 何のボタンか一目で伝わるよう、必ず隣にテキストラベルを添えて使う
 * (以前はアイコンのみで用途が伝わりにくいと指摘を受けた)。
 */
function SeatCheckMark({ on, className = "h-5 w-5" }: { on: boolean; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-on={on}
      className={`seat-check-mark shrink-0 ${className}`}
    >
      <rect className="box" x="3" y="3" width="18" height="18" rx="6" strokeWidth={1.8} />
      <polyline className="tick" points="7.5 12.3 10.5 15.3 16.8 8.7" strokeWidth={2.2} />
    </svg>
  );
}

function GameScreen({
  displayName,
  avatarKey,
  gameKey,
  accessToken,
  unlockCode,
  privateIntent,
  watchTarget,
  onExit,
  onPlayAgain,
}: {
  displayName: string;
  avatarKey: string | null;
  gameKey: GameKey;
  accessToken?: string;
  unlockCode?: string;
  /** フレンド対戦の入り方(作る / コードで入る / 入っているルームへ戻る)。 */
  privateIntent?: PrivateIntent;
  /** フレンドの「プレイを見る」。この人の席から見た卓を出す(操作はできない)。 */
  watchTarget?: WatchTarget;
  onExit: () => void;
  /** 同じ種類のトーナメントにもう一度参加する(結果のポップアップの「もう一度プレイ」)。 */
  onPlayAgain?: () => void;
}) {
  const {
    connected,
    spectating,
    state,
    yourSeatIndex,
    yourCards,
    lastHandEnded,
    level,
    levelEndsAt,
    tournamentInfo,
    tournamentOver,
    actionError,
    players,
    lastActionBySeat,
    lastHandDeltaBySeat,
    turnTimer,
    timeBank,
    matching,
    waiting,
    joinError,
    runoutHoleCards,
    tableNotice,
    stalled,
    diag,
    gameGone,
    sendAction,
    resync,
    leaveGame,
    armTimeBank,
    setAway,
    sendChat,
    showCards,
    favoriteHand,
    reEntry,
    chatLog,
    seatBubbles,
    gameHandHistory,
    privateRoom,
    privateClosed,
    privateActions,
    spectatorCanSeeCards,
    spectatorCards,
    reentryWaitEndsAt,
    declineReEntry,
    watchEnded,
    drillPace,
    advanceDrill,
  } = usePokerSocket({ displayName, avatarKey, gameKey, accessToken, unlockCode, privateIntent, watchUserId: watchTarget?.userId });
  // 本人が特訓を終えても、見ている途中の判定は閉じない(見せるのをやめたときなどは、すぐ閉じる)。
  const drillHeld = !!drillPace.held && (!watchEnded || watchEnded === "ENDED" || watchEnded === "NOT_PLAYING");
  const drillView = drillHeld ? drillPace.held : watchEnded ? null : drillPace.live;
  const friends = useFriends(accessToken);
  const watchers = watchTarget ? [] : friends?.watchers ?? [];
  const [watchersOpen, setWatchersOpen] = useState(false);
  const { t } = useI18n();
  /** 卓のチャットが使えるか(フレンド対戦で切っているときだけ使えない)。 */
  const chatAvailable = tournamentInfo?.chat === true && !watchTarget;
  const [chatShown, setChatShown] = useState(() => typeof window === "undefined" || window.localStorage.getItem("tableChatHidden") !== "1");
  const chatEnabled = chatAvailable && chatShown;
  const unreadDm = watchTarget ? 0 : friends?.friends.reduce((n, f) => n + f.unread, 0) ?? 0;
  /** 自動で卓を埋めない卓(6人そろったら開始)。 */
  const isEliteGame = gameKey === "sng_hr" || gameKey === "sng_shr";
  // フレンド対戦の待合(スタート前)。盤面がまだ無い間は、参加者を入った順に卓へ座らせて見せる。
  const isPrivate = gameKey === "private";
  const privateLobby = isPrivate && privateRoom !== null && privateRoom.phase === "lobby";
  const [privateSettingsOpen, setPrivateSettingsOpen] = useState(false);
  const [kickTarget, setKickTarget] = useState<SeatPlayerInfo | null>(null);
  // フレンド対戦で飛んだあと、結果を閉じて卓を見ている(観戦)。新しい結果が来たら開き直す。
  const [resultDismissed, setResultDismissed] = useState(false);
  useEffect(() => setResultDismissed(false), [tournamentOver]);
  const watching = isPrivate && !privateLobby && (spectating || (Boolean(tournamentOver) && resultDismissed));
  const lobbySeating = useMemo(() => {
    if (!privateLobby || !privateRoom) return null;
    const players: Record<number, SeatPlayerInfo> = {};
    // 観戦だけの人は席に座らせない。
    const seated = privateRoom.members.filter((m) => !m.spectator);
    seated.forEach((m, i) => {
      players[i] = { userId: m.userId, displayName: m.displayName, avatarKey: m.avatarKey, away: false, frame: null, ...(m.rating != null ? { rating: m.rating } : {}) };
    });
    const mine = seated.findIndex((m) => m.userId === privateRoom.youUserId);
    const speed = BLIND_SPEEDS.find((b) => b.key === privateRoom.settings.blind)!;
    return { players, yourSeatIndex: mine >= 0 ? mine : null, startingStack: speed.bb * 200 };
  }, [privateLobby, privateRoom]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [structureOpen, setStructureOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [chatLogOpen, setChatLogOpen] = useState(false);
  const [chatInputOpen, setChatInputOpen] = useState(false);
  const [chatDraft, setChatDraft] = useState("");
  const [tappedPlayer, setTappedPlayer] = useState<SeatPlayerInfo | null>(null);
  // ゲーム開始時点のスタッツ(結果画面でbefore→afterの増減を表示するため)。一度だけ取得。
  const [statsBefore, setStatsBefore] = useState<ResultStatsSnapshot | null>(null);
  // 「チップを破棄して離脱」した場合、その場で敗退とみなして表示するトーナメント結果。
  // 通常のtournamentOverと同じ結果画面を、着順=離脱時点の残り人数・賞金0で表示する。
  const [leftResult, setLeftResult] = useState<TournamentOverInfo | null>(null);
  // 各相手のマーキング色(HEX)。userId→HEX。テーブルの席ドット表示用。
  // ハンドショウ: 自分の手札をハンド終了時に公開する意思。2枚それぞれ独立にON/OFFできる
  // (index 0/1が対応するカードをタップでトグル。片方だけ・両方どちらも可)。
  const [heroShowIntent, setHeroShowIntent] = useState<[boolean, boolean]>([false, false]);
  // 「離席」と「チェック/フォールド予約」。自席の横のトグルとアクションバーの隅のトグルの
  // 両方から触るので、状態はここで持って両方へ配る(以前は ActionBar のローカル state で、
  // 同じ離席トグルが場所ごとに別実装になっていた)。
  const [away, setAwayLocal] = useState(false);
  const [checkFoldArmed, setCheckFoldArmed] = useState(false);
  const toggleAway = useCallback(
    (next: boolean) => {
      setAwayLocal(next);
      setAway(next);
    },
    [setAway]
  );
  // 卓上の金額表示モード(bb換算/点数)。自席スタックのタップで切り替え、選択は端末に保存する。
  const [amountDisplayMode, setAmountDisplayMode] = useState<AmountDisplayMode>(() => {
    if (typeof window === "undefined") return "bb";
    try {
      return window.localStorage.getItem("tableAmountDisplayMode") === "chips" ? "chips" : "bb";
    } catch {
      return "bb";
    }
  });
  const toggleAmountDisplayMode = useCallback(() => {
    setAmountDisplayMode((cur) => {
      const next = cur === "bb" ? "chips" : "bb";
      try {
        window.localStorage.setItem("tableAmountDisplayMode", next);
      } catch {
        /* プライベートブラウズ等で保存できなくても切り替え自体は行う */
      }
      return next;
    });
  }, []);
  // レジストレーションクローズの締切時刻(MTT・RC前のみ)。表示はCountdownTextに任せる。
  const regClosesAt =
    gameKey === "mtt" && !tournamentInfo?.registrationClosed ? tournamentInfo?.registrationClosesAt ?? null : null;
  // 注意: 再接続で進行中の卓が見つからなくても、絶対にホームへ強制退出させない(プレイ中に突然
  // ロビーへ戻される致命バグの再発防止)。再接続時は resumeGame で自動的に卓へ復帰する。
  // そのうえで、卓が本当に消えている(サーバー再起動やセッション終了)場合に画面が固まったまま
  // 何も操作できなくなるのを防ぐため、案内と「ホームへ戻る」導線だけを出す(強制退出はしない)。
  // 盤面(state)が届けば socket 側で自動的に解除されるため、一時的な再接続では出ない。
  const showGameGone = gameGone && !watchTarget && !tournamentOver && !leftResult && !matching && !waiting;

  const yourSeat = useMemo(
    () => (yourSeatIndex !== null ? state?.seats.find((s) => s.seatIndex === yourSeatIndex) : undefined),
    [state, yourSeatIndex],
  );

  // 席の下に出す参加率・レイズ率(オーナー指示 v1.24.0)。相手が誰でも同じ窓口から同じ形で取る
  // (自動の席はサーバーが擬似スタッツを返す)。一度取った人は取り直さない。
  const [hudByUser, setHudByUser] = useState<Record<string, SeatHud>>({});
  const hudFetched = useRef(new Set<string>());
  useEffect(() => {
    if (!accessToken) return;
    for (const p of Object.values(players)) {
      if (!p.userId || hudFetched.current.has(p.userId)) continue;
      hudFetched.current.add(p.userId);
      const uid = p.userId;
      void fetchPlayerProfile(accessToken, uid).then((prof) => {
        if (!prof) return;
        setHudByUser((prev) => ({ ...prev, [uid]: { vpip: prof.stats.vpipRate, pfr: prof.stats.pfrRate } }));
      });
    }
  }, [accessToken, players]);

  // 自分がブロックしている相手のUser.id一覧(チャットの吹き出し/ログを自分の画面だけで隠すため)。
  const [blockedUserIds, setBlockedUserIds] = useState<string[]>([]);
  useEffect(() => {
    if (!accessToken) return;
    let alive = true;
    void fetchBlockedUserIds(accessToken).then((ids) => {
      if (alive) setBlockedUserIds(ids);
    });
    return () => {
      alive = false;
    };
  }, [accessToken]);

  const handleBlockChanged = (userId: string, blocked: boolean) => {
    setBlockedUserIds((prev) => (blocked ? [...new Set([...prev, userId])] : prev.filter((id) => id !== userId)));
  };

  // ブロック中の相手の発言は、自分の画面だけで吹き出し/ログから取り除く(サーバー側の
  // 配信自体は変えない。ブロックは一方向・自分だけの表示フィルタのため)。
  const filteredSeatBubbles = useMemo(() => {
    if (blockedUserIds.length === 0) return seatBubbles;
    const out: Record<number, { text: string; ts: number }> = {};
    for (const [seatIndexStr, bubble] of Object.entries(seatBubbles)) {
      const seatIndex = Number(seatIndexStr);
      const uid = players[seatIndex]?.userId;
      if (uid && blockedUserIds.includes(uid)) continue;
      out[seatIndex] = bubble;
    }
    return out;
  }, [seatBubbles, players, blockedUserIds]);

  const filteredChatLog = useMemo(() => {
    if (blockedUserIds.length === 0) return chatLog;
    return chatLog.filter((m) => !blockedUserIds.includes(m.userId));
  }, [chatLog, blockedUserIds]);

  // ゲーム開始時点のスタッツを一度だけ取得(結果画面の増減表示のbaseline)。
  useEffect(() => {
    if (!accessToken || statsBefore) return;
    void fetchResultSnapshot(accessToken).then((snap) => {
      if (snap) setStatsBefore(snap);
    });
  }, [accessToken, statsBefore]);

  const isYourTurn = yourSeatIndex !== null && state?.actingSeatIndex === yourSeatIndex && !state.isComplete;
  // コールに要る額。自分のスタックより大きくはならない(相手の 5000 のオールインに 3000 しか無ければ、出せるのは 3000)。
  const toCall = state && yourSeat ? Math.min(yourSeat.stack, Math.max(0, state.currentBetToMatch - yourSeat.streetContribution)) : 0;
  // 自分以外に、まだチップを賭けられる人(降りておらず、オールインでもない人)がいるか。
  // いなければレイズは意味が無い(相手のオールインにはコールかフォールドしかない)ので、レイズのボタンを出さない。
  const othersCanStillBet = (state?.seats ?? []).some(
    (s) => s.seatIndex !== yourSeatIndex && s.status === "active" && s.stack > 0,
  );
  const maxRaiseToAmount = yourSeat ? yourSeat.streetContribution + yourSeat.stack : 0;
  const minRaiseToAmount = state ? Math.min(maxRaiseToAmount, state.currentBetToMatch + state.lastFullRaiseSize) : 0;
  // トーナメントのレベルはハンドの途中で上がることがあるが、進行中のハンドのミニマムベット/
  // bb換算は常にそのハンド開始時点のビッグブラインド(state.bigBlind)を基準にする。
  // 「現在表示中のレベル」のbbで再計算すると、レベルがハンドの途中で上がった瞬間に
  // 最小ベットが1bb未満に見えてしまう(TDAルール: ブラインド変更は次のハンドから適用)。
  const bigBlind = state?.bigBlind ?? level?.bigBlind ?? 0;

  // エフェクティブスタック(まだ賭けられる有効スタック)= ハンドに残っている全アクティブ
  // プレイヤーのうち最小の残りスタック。ジオメトリックサイズはこの値を基準に計算する。
  const activeStacksBehind = (state?.seats ?? []).filter((s) => s.status === "active").map((s) => s.stack);
  const effectiveStackBehind = activeStacksBehind.length ? Math.min(...activeStacksBehind) : yourSeat?.stack ?? 0;

  // 公開する手札: ハンド終了後はhandEndedのもの、オールインランアウト中(handEndedより前)は
  // showdownRevealで先にテーブルアップされたものを表示する。
  const shownHoleCards = lastHandEnded?.holeCards ?? runoutHoleCards;
  const revealedHoleCards = shownHoleCards
    ? Object.fromEntries(Object.entries(shownHoleCards).map(([seat, cards]) => [Number(seat), cards]))
    : null;

  // オールインで誰もアクションできなくなり、手札が先に開いたランアウトの間だけ勝率を出す。
  // 観戦で全員の手札が見えているときは、オールインでなくても常に出す。
  const runoutHands = useMemo(() => {
    if (lastHandEnded) return null;
    if (watching && spectatorCards && !runoutHoleCards) return liveHands(state?.seats, spectatorCards);
    if (!runoutHoleCards) return null;
    const hands: Record<number, (string | null)[]> = { ...runoutHoleCards };
    if (yourSeatIndex !== null && yourCards.length === 2) hands[yourSeatIndex] = yourCards;
    return hands;
  }, [lastHandEnded, runoutHoleCards, yourSeatIndex, yourCards, watching, spectatorCards, state?.seats]);
  const equityBySeat = useRunoutEquity(runoutHands, (state?.board ?? []).map(cardToString));

  const gameLabel =
    gameKey === "private"
      ? t("friend.title")
      : gameKey === "mtt"
      ? "MTT トーナメント"
      : tierLabel(tournamentInfo?.tier ?? (gameKey === "sng_shr" ? "superHighRoller" : gameKey === "sng_hr" ? "highRoller" : "regular"));

  // ショーダウンで手を見せずに捨てた(マックした)席。フォールドで決着していないハンドの終わりに、
  // 降りずに残っていたのに手札が1枚も公開されなかった席。
  const muckedSeats = useMemo(() => {
    if (!lastHandEnded || lastHandEnded.result.wonByFold || !state) return null;
    const out = new Set<number>();
    for (const s of state.seats) {
      if (s.status === "folded") continue;
      const cards = lastHandEnded.holeCards[s.seatIndex];
      if (!cards || cards.every((c) => c == null)) out.add(s.seatIndex);
    }
    return out.size > 0 ? out : null;
  }, [lastHandEnded, state]);

  // 飛んだ席(ハンドが終わってスタックが0)。席に「PLAYER OUT」を貼る。自分が飛んだときは自分の席にも必ず貼る。
  const outSeats = useMemo(() => {
    if (!state) return null;
    const out = new Set<number>();
    if (lastHandEnded) {
      for (const s of state.seats) {
        // ハンド終了時点の state のスタックは配当前なので、配当を足して0なら飛んだ。
        if (s.playerId && s.stack + (lastHandEnded.result.payouts[s.playerId] ?? 0) === 0) out.add(s.seatIndex);
      }
    }
    if (tournamentOver && yourSeatIndex != null) out.add(yourSeatIndex);
    return out.size > 0 ? out : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastHandEnded, state, tournamentOver, yourSeatIndex]);

  // 敗退したら、席に「PLAYER OUT」を約1秒見せてから結果のポップアップを出す(オーナー指示)。
  const SHOWDOWN_GRACE_MS = 1200;
  const BUST_GRACE_MS = 1200;
  const [resultReady, setResultReady] = useState(false);
  useEffect(() => {
    if (!tournamentOver) {
      setResultReady(false);
      return;
    }
    // 公開された手札があるハンドで飛んだときだけ長めに見せる(フォールド決着なら見るものが無い)。
    const hadShowdown = Boolean(shownHoleCards && Object.keys(shownHoleCards).length > 0);
    const timer = setTimeout(() => setResultReady(true), hadShowdown ? SHOWDOWN_GRACE_MS : BUST_GRACE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tournamentOver]);

  /** 敗退したが、まだショーダウンを見せている最中か。 */
  const resultPending = Boolean(tournamentOver) && !resultReady;

  // 卓で結果画面を出した時点で、その結果を「表示済み」として記録する。
  // サーバーは tournamentOver をソケットへ送ると同時に、離席/切断中に終わった場合へ備えて
  // 同じ結果を activeGames にも保存する。そのためロビーへ戻った直後の
  // /api/lobby/active-game チェックがその結果を拾い、ホームやヒストリーの上に
  // 同じ結果画面がもう一度出てしまっていた(ユーザー報告の不具合)。
  // ここで印を付けておけば、離席中に終わった場合の「復帰時に1回だけ出す」動作は保ったまま、
  // 自分で最後まで見届けた結果の二度出しだけを止められる。
  const seenResult = (tournamentOver && resultReady ? tournamentOver : null) ?? leftResult;
  useEffect(() => {
    if (!seenResult) return;
    markResumeResultSeen(resumeResultSignature(seenResult));
  }, [seenResult]);

  // ハンドが終わったら次のハンドのためにショウ意思をリセットする(サーバー側も毎ハンド初期化)。
  useEffect(() => {
    if (lastHandEnded) setHeroShowIntent([false, false]);
  }, [lastHandEnded]);

  // いまのハンドの星。手札が配り直されたら(次のハンド)外れた状態に戻る。
  const [starredHand, setStarredHand] = useState<string | null>(null);
  const handKey = yourCards.join("");
  const toggleStar = async (): Promise<FavoriteResult> => {
    const on = starredHand !== handKey;
    setStarredHand(on ? handKey : null);
    if (await favoriteHand(on)) return on ? "saved" : "removed";
    setStarredHand(on ? null : handKey);
    return "error";
  };

  // 自席のカード(タップしたindexだけ)のショウ意思をトグルし、サーバーへ通知する。
  const toggleHeroShow = useCallback(
    (cardIndex: number) => {
      setHeroShowIntent((prev) => {
        const next: [boolean, boolean] = [...prev];
        next[cardIndex] = !next[cardIndex];
        showCards(cardIndex, next[cardIndex]);
        return next;
      });
    },
    [showCards],
  );

  return (
    <div className="table-bg relative isolate flex h-[100dvh] flex-col overflow-hidden">
      {/* 卓の画面の背景(等高線。globals.css の .table-bg)。 */}
      {/* トーナメントクロック。以前は縦4段(Lv / 26pxのカウントダウン / 残り人数 / BLIND・ANTE・AVE)で
          122px を占めていた。実機の実測ではヘッダーとアクションバーだけで画面の63%を使っており、
          そのぶん卓が小さく描かれていた。同じ情報量を1行に畳んで 46px に収める。
          カウントダウンは引き続きこの行で一番大きく、色もアクセントのままなので、
          「次のレベルまで」が主役であることは変わらない。 */}
      <header className="relative flex items-center justify-between gap-2 px-3 pt-[calc(env(safe-area-inset-top)+4px)] pb-1.5 shrink-0">
        <button
          onClick={() => setStructureOpen(true)}
          className="table-glass pressable flex h-9 min-w-0 flex-1 items-center gap-2 overflow-hidden rounded-full px-2.5 text-left text-fg"
        >
          <span className="shrink-0 text-[8px] font-black uppercase tracking-[0.18em] text-n-9 tabular-nums">
            LV{level?.level ?? "-"}
          </span>
          <CountdownText
            endsAt={levelEndsAt}
            className="shrink-0 text-[15px] font-black tabular-nums leading-none tracking-[-0.01em] text-fg"
          />
          {tournamentInfo && tournamentInfo.total > 0 && (
            <span className="flex shrink-0 items-center gap-0.5 border-l border-line pl-2 leading-none">
              <Icon name="user" className="h-3 w-3 text-n-9" />
              <span className="text-[11px] font-black tabular-nums text-fg">
                {tournamentInfo.remaining}
                <span className="text-fg-2">/</span>
                {tournamentInfo.total}
              </span>
            </span>
          )}
          <span className="shrink-0 border-l border-line pl-2 text-[10px] font-black tabular-nums leading-none text-fg">
            {level ? `${level.smallBlind.toLocaleString()}/${level.bigBlind.toLocaleString()}` : "—"}
            {level && level.bbAnte > 0 && <span className="text-n-9">{` A${level.bbAnte.toLocaleString()}`}</span>}
          </span>
          {tournamentInfo && bigBlind > 0 && tournamentInfo.averageStack > 0 && (
            <span className="shrink-0 border-l border-line pl-2 text-[10px] font-black tabular-nums leading-none text-fg">
              {Math.round(tournamentInfo.averageStack / bigBlind).toLocaleString()}
              <span className="text-[8px] text-n-9">BB</span>
            </span>
          )}
          {regClosesAt && (
            <span className="flex shrink-0 items-center gap-1 border-l border-line pl-2 leading-none">
              <span className="text-[8px] font-black uppercase tracking-[0.14em] text-n-9">Reg</span>
              <CountdownText endsAt={regClosesAt} className="text-[10px] font-black tabular-nums text-crimson-300" />
            </span>
          )}
          {gameKey === "mtt" && (
            <span className="shrink-0 rounded bg-n-4 px-1 py-[1px] text-[7px] font-black tracking-widest text-white">MTT</span>
          )}
          {tournamentInfo?.isFinalTable && (
            <span className="shrink-0 rounded bg-fg px-1 py-[1px] text-[7px] font-black tracking-widest text-ink">
              FINAL
            </span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          {/* 自分のプレイを見ているフレンドがいる間だけ出す。押すと名前が分かる。 */}
          {watchers.length > 0 && (
            <button
              type="button"
              onClick={() => setWatchersOpen(true)}
              aria-label={`${t("friends.watchers")} (${watchers.length})`}
              className="table-glass pressable flex h-9 shrink-0 items-center gap-1 rounded-full px-2.5 text-[12px] font-bold tabular-nums text-fg"
            >
              <Icon name="eye" className="h-4 w-4" />
              {watchers.length}
            </button>
          )}
          {!watchTarget && <LeaveTableButton
            onLeave={() => {
              // フレンド対戦の待合では、チップを放棄するのではなくルームから出るだけ。
              // フレンド対戦はルームから出る(対局中ならチップを放棄して抜けるのと同じ。サーバーが処理する)。
              if (isPrivate) {
                void privateActions.leave().then(onExit);
                return;
              }
              // その場で敗退とみなす: 着順=現在の残り人数(自分を含む)、賞金なし。
              setLeftResult({
                winnerPlayerId: null,
                yourFinishPosition: tournamentInfo?.remaining ?? null,
                yourPayout: 0,
              });
              leaveGame();
            }}
          />}
          <button
            onClick={() => setSettingsOpen((v) => !v)}
            className="glass-btn relative shrink-0 h-9 w-9 rounded-full glass-panel flex items-center justify-center text-n-10 pressable transition-transform"
            aria-label={t("settings.title")}
          >
            <Icon name="settings" className="h-4 w-4" />
            {unreadDm > 0 && <CountBadge n={unreadDm} className="pointer-events-none absolute -right-1 -top-1" />}
          </button>
        </div>
        <AnimatePresence>
        {settingsOpen && (
          <SettingsPopover
            onShowStructure={() => setStructureOpen(true)}
            onShowHistory={() => setHistoryOpen(true)}
            onShowChatLog={watchTarget ? undefined : () => setChatLogOpen(true)}
            unread={unreadDm}
            onClose={() => setSettingsOpen(false)}
          />
        )}
        </AnimatePresence>
      </header>
      {/* ブラインドが上がったら、新しい額の最初のハンドでヘッダーの下にカプセルを出す(オーナー指示)。 */}
      <BlindLevelBanner handBigBlind={state?.bigBlind} level={level} top="calc(env(safe-area-inset-top) + 46px)" />

      <main className="flex-1 min-h-0 overflow-hidden px-2">
        {spectating && !isPrivate ? (
          <div className="text-center text-fg-2 text-sm py-20">
            現在このテーブルは満席です。観戦モードで状況を確認できます。
          </div>
        ) : (
          <PokerTable
            state={state}
            yourSeatIndex={lobbySeating ? lobbySeating.yourSeatIndex : yourSeatIndex}
            yourCards={yourCards}
            seatCount={SEAT_COUNT}
            revealedHoleCards={revealedHoleCards ?? (watching && spectatorCards ? spectatorCards : null)}
            muckedSeats={muckedSeats}
            outSeats={outSeats}
            players={lobbySeating ? lobbySeating.players : players}
            waitingRoom={lobbySeating ? { startingStack: lobbySeating.startingStack, bigBlind: 200 } : null}
            bigBlind={bigBlind}
            lastActionBySeat={lastActionBySeat}
            lastHandDeltaBySeat={lastHandDeltaBySeat}
            showOrder={lastHandEnded?.showOrder ?? null}
            equityBySeat={equityBySeat}
            turnTimer={turnTimer}
            onPlayerTap={(info) => (privateLobby ? privateRoom?.isHost && setKickTarget(info) : setTappedPlayer(info))}
            hudByUser={hudByUser}
            centerInfo={
              <TableCenterInfo
                level={level}
                tournamentInfo={tournamentInfo}
                bigBlind={bigBlind}
                heroUserId={yourSeatIndex != null ? players[yourSeatIndex]?.userId ?? null : null}
              />
            }
            seatBubbles={chatEnabled ? filteredSeatBubbles : undefined}
            onHeroChatClick={chatEnabled ? () => setChatInputOpen(true) : undefined}
            heroStar={!watchTarget && yourSeatIndex != null && handKey ? <FavoriteStar on={starredHand === handKey} onToggle={toggleStar} /> : undefined}
            heroShowIntent={heroShowIntent}
            onToggleHeroShow={watchTarget ? undefined : toggleHeroShow}
            displayMode={amountDisplayMode}
            onToggleDisplayMode={toggleAmountDisplayMode}
            heroAside={privateLobby ? undefined : (
              <>
                {timeBank && (
                  <SeatAsideToggle
                    active={timeBank.armed}
                    onClick={() => armTimeBank(!timeBank.armed)}
                    ariaLabel={t("action.timeBank")}
                  >
                    <SeatCheckMark on={timeBank.armed} />
                    {/* 何のボタンか一目で分かるよう、常に文言で示す(以前はアイコン+残り枚数の
                        ピップのみで用途が伝わりにくいという指摘を受けた)。 */}
                    <span className="text-[10px] font-bold">{t("action.timeBankRemaining", { count: timeBank.cards })}</span>
                  </SeatAsideToggle>
                )}
              </>
            )}
          />
        )}
      </main>

      {/* チャット入力バー(自分のカードの吹き出しボタンから開く)。エンター送信で自席から吹き出し表示。 */}
      <AnimatePresence>
        {chatInputOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-end bg-black/50"
            onClick={() => setChatInputOpen(false)}
          >
            <motion.form
              initial={{ y: 40 }}
              animate={{ y: 0 }}
              exit={{ y: 40 }}
              onClick={(e) => e.stopPropagation()}
              onSubmit={(e) => {
                e.preventDefault();
                const t = chatDraft.trim();
                if (t) sendChat(t);
                setChatDraft("");
                setChatInputOpen(false);
              }}
              className="glass-footer safe-area-bottom flex w-full items-center gap-2 px-4 pb-6 pt-3"
            >
              <input
                autoFocus
                value={chatDraft}
                onChange={(e) => setChatDraft(e.target.value)}
                maxLength={120}
                placeholder={t("chat.placeholder")}
                className="input-inset flex-1 rounded-full px-4 py-2.5 text-sm text-fg outline-none placeholder:text-fg-faint"
              />
              <button
                type="submit"
                aria-label={t("friends.dmSend")}
                className="glass-btn flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-n-4 text-white transition-transform pressable"
              >
                <Icon name="arrow-right" className="h-[18px] w-[18px]" />
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* SNGマッチング待合室 / MTT開始待ち(4人揃うまで)。画面中央に表示する
          (以前は右下のトースト風だったが、自席横のトグルと重なって位置が分かりにくい
          という指摘を受け、中央固定へ変更した)。 */}
      <AnimatePresence>
        {(matching || waiting) && !state && (
          <div className="pointer-events-none fixed inset-0 z-30 flex items-center justify-center px-6">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={SPRING_SNAPPY}
              className="glass-sheet pointer-events-auto w-full max-w-[300px] rounded-[34px] p-3.5 text-center"
            >
              <div className="px-2.5 pt-4">
              <Loader size="md" label="読み込み中" />
              <div className="mt-3 text-[17px] font-bold tracking-[-0.01em] text-fg">
                {matching ? "マッチング中…" : "トーナメント開始準備中…"}
              </div>
              {/* SNG(matching)のみ集合状況を表示。MTT(waiting)は人数やボット補充を一切匂わせない中立表示にする。
                  途中で行の増減が起きて2段階に見えないよう、matching/waitingの間は常に同じ2行構成で固定する。 */}
              {matching ? (
                <>
                  <div className="mt-1 text-[13px] tabular-nums text-fg-2">{`${matching.registered} / ${matching.needed} 人集まりました`}</div>
                  <div aria-hidden className="mx-auto mt-3 flex max-w-[180px] gap-1.5">
                    {Array.from({ length: matching.needed }, (_, i) => (
                      <span
                        key={i}
                        className={`h-1.5 flex-1 rounded-full transition-colors duration-300 ${i < matching.registered ? "bg-accent" : "bg-white/[0.14]"}`}
                      />
                    ))}
                  </div>
                  <div className="mt-3 text-[12px] leading-snug text-fg-2">
                    {isEliteGame ? t("tier.waitingFull") : "プレイヤーが集まり次第スタートします"}
                  </div>
                  {/* 集まるのを待っている間は、いつでも取り消してロビーへ戻れる(参加費はまだ払っていない)。 */}
                  <button
                    type="button"
                    onClick={() => {
                      leaveGame();
                      onExit();
                    }}
                    className="glass-btn mt-5 flex h-12 w-full items-center justify-center bg-white/[0.12] text-[15px] font-bold text-fg"
                  >
                    {t("tier.cancelWaiting")}
                  </button>
                </>
              ) : (
                <div className="mt-1 pb-4 text-[13px] text-fg-2">まもなく着席します…</div>
              )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {(actionError || joinError) && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="mx-auto mb-2 max-w-md rounded-2xl bg-crimson-500/10 ring-1 ring-crimson-500/40 px-4 py-2 text-center"
          >
            <p className="text-xs text-crimson-300">
              {(actionError === "CHAT_LIMIT" ? t("chat.limit") : actionError) ?? (joinError === "TIER_LOCKED" ? t("tier.lockedError") : joinError)}
            </p>
            <ReportErrorButton
              scope={actionError ? "table:action" : "table:join"}
              message={actionError ?? joinError ?? ""}
              accessToken={accessToken}
              className="mt-1.5 justify-center"
              context={{ gameKey, yourSeatIndex, connected, stallReason: diag?.stallReason ?? null }}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* 進行停止の診断オーバーレイ: ハンド終了後に一定時間進行が止まった場合、原因の説明と
          自動再同期の実行中であることを表示する(サーバー通知tableNoticeがあればその文言を優先)。 */}
      <AnimatePresence>
        {/* 結果画面(通常終了=tournamentOver / 自主離脱=leftResult)が出ている間は絶対に出さない。
            このバナーはz-40で結果画面(z-30)より前面にあるため、残すと「閉じる/シェア」ボタンを
            覆ってタップを奪ってしまう(ホームへ戻れなくなる)。 */}
        {(stalled || tableNotice) && !tournamentOver && !leftResult && !showGameGone && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+96px)] z-40 mx-auto w-[92%] max-w-md rounded-[28px] glass-sheet p-4"
          >
            <div className="flex items-start gap-3">
              <Loader size="sm" label="再同期中" className="mt-0.5 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-black text-fg">
                  {tableNotice
                    ? "サーバーからのお知らせ"
                    : STALL_INFO[diag?.stallReason ?? ""]?.title ?? "卓の進行が止まっています"}
                </p>
                <p className="mt-0.5 text-[12px] leading-relaxed text-n-9">
                  {tableNotice
                    ? tableNotice.message
                    : STALL_INFO[diag?.stallReason ?? ""]?.body ??
                      "原因を調査中です。自動で再同期を試みています…"}
                </p>
                {/* 原因特定用の通信診断。tableNotice(サーバー起因の告知)のみの場合は出さない。 */}
                {stalled && diag && <StallDiagDetails diag={diag} connected={connected} />}
                {stalled && (
                  <button
                    type="button"
                    onClick={resync}
                    className="glass-btn pressable mt-2.5 w-full rounded-xl bg-white/[0.12] px-4 py-2 text-[12px] font-black text-fg"
                  >
                    今すぐ再同期する
                  </button>
                )}
                <ReportErrorButton
                  scope={tableNotice ? "table:notice" : "table:stalled"}
                  message={
                    tableNotice
                      ? tableNotice.message
                      : STALL_INFO[diag?.stallReason ?? ""]?.title ?? "卓の進行が止まっています"
                  }
                  detail={diag?.stallReason ?? null}
                  accessToken={accessToken}
                  className="mt-2"
                  context={{ gameKey, connected, tableNotice, diag }}
                />
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>


      {/* 卓が本当に消えている場合の案内。強制退出はせず、本人の操作でホームへ戻れるようにする。 */}
      <AnimatePresence>
        {showGameGone && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+96px)] z-40 mx-auto w-[92%] max-w-md rounded-[28px] glass-sheet p-4"
          >
            <div className="flex items-start gap-3">
              <Icon name="info" className="mt-0.5 h-4 w-4 shrink-0 text-fg" />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-black text-fg">進行中の卓が見つかりません</p>
                <p className="mt-0.5 text-[12px] leading-relaxed text-n-9">
                  {GAME_GONE_INFO[diag?.lastNoActiveGame?.reason ?? "UNKNOWN"] ?? GAME_GONE_INFO["UNKNOWN"]}{" "}
                  自動での復帰は続けていますが、戻らない場合はホームから新しいゲームに参加してください。
                </p>
                {/* 原因特定用の診断行: 理由コード・連続回数・最終盤面受信からの経過。 */}
                {diag && (
                  <div className="mt-2 rounded-lg bg-white/[0.05] px-2.5 py-2 font-mono text-[10px] leading-relaxed text-fg-2">
                    <div>
                      コード {diag.lastNoActiveGame?.reason ?? "-"}
                      {diag.lastNoActiveGame ? `(${diag.lastNoActiveGame.count}回)` : ""} / 接続{" "}
                      {connected ? "中" : `断(${diag.disconnectReason ?? "?"})`}
                    </div>
                    <div>
                      盤面 {diagAgo(diag.lastStateAt, Date.now())} / 受信 {diagAgo(diag.lastEventAt, Date.now())} / 再同期{" "}
                      {diag.resyncCount}回
                    </div>
                  </div>
                )}
                <button
                  type="button"
                  onClick={onExit}
                  className="glass-btn pressable mt-3 w-full rounded-xl bg-accent px-4 py-2 text-[13px] font-black text-on-accent shadow-glow"
                >
                  ホームへ戻る
                </button>
                {/* 再発時に原因を切り分けられるよう、通信診断(切断理由・再接続回数・最終受信からの経過等)を
                    表示する。スクリーンショット1枚で「サーバー再起動」か「通信断」か等が分かる。 */}
                {diag && <StallDiagDetails diag={diag} connected={connected} />}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {/* フレンド対戦は偏差値・収支が動かないので、この結果画面は使わない(下の専用のシートを出す)。 */}
        {!isPrivate && ((tournamentOver && resultReady) || leftResult) && (
          <TournamentResultScreen
            info={(tournamentOver ?? leftResult)!}
            accessToken={accessToken}
            statsBefore={statsBefore}
            tournamentId={tournamentInfo?.tournamentId ?? null}
            gameKey={gameKey === "mtt" ? "mtt" : "sng"}
            totalEntrants={tournamentInfo?.total ?? null}
            displayName={displayName}
            eventName={gameLabel}
            // フレンド対戦は、結果を閉じても卓に残って観戦する(ルームから出るのは観戦のバーから)。
            onExit={isPrivate && tournamentOver && !leftResult ? () => setResultDismissed(true) : onExit}
            onPlayAgain={gameKey === "mtt" || isPrivate || leftResult ? undefined : onPlayAgain}
            canReEntry={(gameKey === "mtt" || isPrivate) && !leftResult && Boolean(tournamentOver?.canReEntry)}
            reEntryCost={tournamentOver?.reEntryCost ?? 2000}
            onReEntry={reEntry}
          />
        )}
      </AnimatePresence>

      {structureOpen && (
        <BlindStructureSheet
          currentLevel={level?.level}
          level={level}
          levelEndsAt={levelEndsAt}
          tournamentInfo={tournamentInfo}
          gameLabel={gameLabel}
          onClose={() => setStructureOpen(false)}
        />
      )}

      <AnimatePresence>
        {historyOpen && (
          <GameHandHistorySheet
            records={gameHandHistory}
            bigBlind={bigBlind}
            displayName={watchTarget?.displayName ?? displayName}
            onClose={() => setHistoryOpen(false)}
            tournamentId={tournamentInfo?.tournamentId ?? null}
            accessToken={accessToken}
            displayMode={amountDisplayMode}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {chatLogOpen && (
          <GameChatSheet
            table={
              chatAvailable
                ? {
                    messages: filteredChatLog,
                    players,
                    myUserId: yourSeatIndex !== null ? players[yourSeatIndex]?.userId ?? null : null,
                    shown: chatShown,
                    limited: actionError === "CHAT_LIMIT",
                    onShownChange: (shown) => {
                      setChatShown(shown);
                      window.localStorage.setItem("tableChatHidden", shown ? "0" : "1");
                    },
                    onSend: sendChat,
                    onPlayerTap: setTappedPlayer,
                  }
                : null
            }
            friends={friends}
            onClose={() => setChatLogOpen(false)}
          />
        )}
      </AnimatePresence>

      {/* フレンド対戦: ホストの設定・参加者を外す・ルームから外れたときの案内。 */}
      <AnimatePresence>
        {privateSettingsOpen && privateRoom && (
          <PrivateSettingsSheet
            settings={privateRoom.settings}
            onSave={privateActions.updateSettings}
            onDisband={privateActions.disband}
            onClose={() => setPrivateSettingsOpen(false)}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {kickTarget && privateLobby && (
          <PrivateMemberSheet member={kickTarget} onKick={() => privateActions.kick(kickTarget.userId)} onClose={() => setKickTarget(null)} />
        )}
      </AnimatePresence>
      {isPrivate && privateClosed && privateClosed !== "LEFT" && <PrivateClosedNotice reason={privateClosed} onHome={onExit} />}
      {/* フレンド対戦: 飛んだら順位と「観戦する / リエントリー」、優勝が決まったら全員に順位表。 */}
      <AnimatePresence>
        {isPrivate && tournamentOver && resultReady && !resultDismissed && privateRoom?.phase === "playing" && (
          <PrivateBustedSheet
            place={tournamentOver.yourFinishPosition}
            canReEntry={Boolean(tournamentOver.canReEntry)}
            onWatch={() => setResultDismissed(true)}
            onReEntry={reEntry}
          />
        )}
      </AnimatePresence>
      {isPrivate && privateRoom?.phase === "finished" && (
        <PrivateStandingsSheet
          room={privateRoom}
          onRematch={privateActions.rematch}
          onDisband={async () => {
            const res = await privateActions.disband();
            if (res.ok) onExit();
            return res;
          }}
          onLeave={() => void privateActions.leave().then(onExit)}
        />
      )}
      {/* 最後の1人が残り、まだリエントリーできる人へ: 15秒以内に選ぶ。 */}
      {isPrivate && reentryWaitEndsAt && tournamentOver?.canReEntry && reentryWaitEndsAt > Date.now() && (
        <PrivateReentryPrompt endsAt={reentryWaitEndsAt} onYes={reEntry} onNo={declineReEntry} />
      )}
      {isPrivate && !privateRoom && !privateClosed && joinError && (
        <PrivateClosedNotice reason="DISBANDED" message={joinError} onHome={onExit} />
      )}

      {watchTarget && drillView && (
        <DrillWatchScreen
          view={drillView}
          name={watchTarget.displayName}
          accessToken={accessToken}
          pace={{
            stop: onExit,
            next: watchEnded || canAdvance(drillPace) ? () => advanceDrill("next") : null,
            latest: drillPace.queue.length > 0 ? () => advanceDrill("latest") : null,
          }}
        />
      )}

      <AnimatePresence>
        {watchTarget && watchEnded && !drillHeld && (
          <AlertDialog
            key="watchEnded"
            label={t("friends.watch")}
            message={t(`friends.watch.${watchEnded}`, { name: watchTarget.displayName })}
            actions={[{ label: t("friends.toHome"), onClick: onExit }]}
          />
        )}
        {watchersOpen && (
          <AlertDialog
            key="watchers"
            label={t("friends.watchers")}
            title={t("friends.watchers")}
            message={watchers.join("、") || "--"}
            onClose={() => setWatchersOpen(false)}
            actions={[{ label: t("friends.ok"), onClick: () => setWatchersOpen(false) }]}
          />
        )}
      </AnimatePresence>

      {/* 相手タップで開くプレイヤー詳細モーダル(スタッツ+偏差値+5色マーキング+メモ)。 */}
      <AnimatePresence>
        {tappedPlayer && (
          <PlayerDetailModal
            target={{ userId: tappedPlayer.userId, displayName: tappedPlayer.displayName, avatarKey: tappedPlayer.avatarKey }}
            accessToken={accessToken}
            onClose={() => setTappedPlayer(null)}
            onBlockChanged={handleBlockChanged}
          />
        )}
      </AnimatePresence>

      {/* 終了後もアクションバーの場所は残す(見えなくして触れなくする)。消すと空いた高さのぶん
          3Dの卓が縦に伸びて、飛んだ直後に卓が急に縦長になっていた。 */}
      {privateLobby && privateRoom ? (
        <div className="shrink-0">
          <PrivateLobbyBar
            room={privateRoom}
            onStart={privateActions.start}
            onOpenSettings={() => setPrivateSettingsOpen(true)}
            onLeave={() => void privateActions.leave().then(onExit)}
          />
        </div>
      ) : watching ? (
        <div className="shrink-0">
          <PrivateWatchBar
            canSeeCards={spectatorCanSeeCards}
            watchOnly={Boolean(privateRoom?.members.find((m) => m.userId === privateRoom.youUserId)?.spectator)}
            canReEntry={Boolean(tournamentOver?.canReEntry)}
            onReEntry={reEntry}
            onLeave={() => void privateActions.leave().then(onExit)}
          />
        </div>
      ) : watchTarget ? (
        <div className="shrink-0">
          <FriendWatchBar target={watchTarget} onStop={onExit} />
        </div>
      ) : !spectating && (
        <div
          className={`shrink-0 ${tournamentOver ? "invisible pointer-events-none" : ""}`}
          aria-hidden={tournamentOver ? true : undefined}
        >
          <ActionBar
            isYourTurn={Boolean(isYourTurn)}
            street={state?.street ?? "preflop"}
            canCheck={toCall <= 0}
            toCall={toCall}
            minRaiseToAmount={minRaiseToAmount}
            maxRaiseToAmount={maxRaiseToAmount}
            potTotal={state?.potTotal ?? 0}
            streetContribution={yourSeat?.streetContribution ?? 0}
            canRaise={
              !(yourSeat?.hasActedThisStreet ?? false) &&
              othersCanStillBet &&
              maxRaiseToAmount > (state?.currentBetToMatch ?? 0)
            }
            bigBlind={bigBlind}
            effectiveStackBehind={effectiveStackBehind}
            onAction={sendAction}
            away={away}
            onToggleAway={toggleAway}
            checkFoldArmed={checkFoldArmed}
            onToggleCheckFold={setCheckFoldArmed}
            displayMode={amountDisplayMode}
          />
        </div>
      )}
    </div>
  );
}

/** ハートの鼓動トレース(マッチング/開始待ちローディング)のパス。100×100基準。 */
/**
 * 読み込み中の表示。何秒待っているのかを必ず出す —— 「読み込み中…」だけでは
 * 進んでいるのか固まっているのかが利用者にもこちらにも分からず、原因調査ができない。
 * 長引いたときは診断ページへの導線も出す。
 */
function LoadingScreen({ what = "読み込み中" }: { what?: string }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  const slow = seconds >= 5;
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-3 px-6 text-center">
      <TermPrompt command="poker-art --connect" />
      {/* アニメーション(跳ねる玉)だけで「読み込み中」を示す。文字での「読み込み中」表記は
          アニメーションと重複するため出さない(ユーザー指示)。labelはaria-labelとしてのみ使われ、
          視覚的には出ない。長引いた場合(slow)だけ、原因調査に必要な情報を別途文章で出す。 */}
      <Loader size="md" label={what} />
      {slow && (
        <>
          <p className="max-w-xs text-[12px] leading-relaxed text-fg-2">
            通常より時間がかかっています。サーバーが混み合っているか、応答が遅れています。
          </p>
          <Link
            href="/diagnostics"
            className="glass-btn pressable rounded-xl bg-white/[0.12] px-4 py-2 text-[12px] font-black text-fg"
          >
            原因を診断する
          </Link>
        </>
      )}
    </div>
  );
}

/**
 * 進行中ゲームの復帰チェックが繰り返し失敗したときの脱出画面。「読み込み中…」で永久に固まらないよう、
 * 手動の再試行とホームへの脱出を必ず提供する(再試行はバックグラウンドでも継続している)。
 */
function ResumeErrorScreen({ onRetry, onHome }: { onRetry: () => void; onHome: () => void }) {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-5 px-6 text-center">
      <div className="flex items-center gap-2 text-n-9">
        <Loader size="sm" label="接続を再試行しています" />
        <p className="text-sm font-medium">接続を再試行しています…</p>
      </div>
      <p className="max-w-xs text-[13px] leading-relaxed text-fg-2">
        サーバーに接続できません。進行中のゲームがある場合は、接続が回復すると自動的に復帰します。
      </p>
      <div className="flex items-center gap-2.5">
        <button
          onClick={onRetry}
          className="glass-btn rounded-xl bg-n-4 px-6 py-2.5 text-sm font-semibold text-white pressable"
        >
          今すぐ再試行
        </button>
        <button
          onClick={onHome}
          className="glass-btn pressable rounded-xl bg-white/[0.12] px-6 py-2.5 text-sm font-semibold text-fg-2"
        >
          ホーム画面へ
        </button>
      </div>
    </div>
  );
}

/**
 * 離席/切断中に終了したゲームの「結果サジェスト」の重複表示を防ぐ(端末単位・localStorage永続)。
 *
 * サーバー側(activeGames.takeResult)は取り出したら消す=1回きりの設計だが、`/`と`/geo`は
 * 別ルートで、行き来するたびにホーム画面のコンポーネントが丸ごと再マウントされる
 * (resumeChecked等のローカル状態がリセットされる)。加えて「結果をシェア」のnavigator.share()は
 * OSの共有シートが開閉するたびにvisibilitychangeを発火させ、そのたびに再チェックが走る。
 * この2つが重なると、同じ結果が復帰チェックのたびに何度も出てしまう(実際に報告されたバグ)。
 * 内容が前回表示したものと一致する場合は再表示しない、という形で確実に防ぐ。
 */
const RESUME_RESULT_SEEN_KEY = "pokerart.resumeResult.lastSeen.v1";

function resumeResultSignature(r: { winnerPlayerId: string | null; yourFinishPosition: number | null; yourPayout: number }): string {
  return `${r.winnerPlayerId ?? ""}|${r.yourFinishPosition ?? ""}|${r.yourPayout}`;
}

function hasSeenResumeResult(sig: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(RESUME_RESULT_SEEN_KEY) === sig;
  } catch {
    return false; // localStorage不可の環境では毎回出す側に倒す(見せ損なうより安全)
  }
}

function markResumeResultSeen(sig: string): void {
  try {
    window.localStorage.setItem(RESUME_RESULT_SEEN_KEY, sig);
  } catch {
    /* no-op */
  }
}

export default function Page() {
  const { t } = useI18n();
  const auth = useAuth();
  const accessToken = auth.accessToken ?? undefined;
  // 相手に付けた印(マーキング)の色を、全画面で使えるよう最初に読んでおく。
  const signedInId = auth.session?.user.id;
  useEffect(() => {
    if (accessToken && signedInId) void loadMarkings(accessToken, signedInId);
  }, [accessToken, signedInId]);
  const { profile, loading: profileLoading, error: profileError, reload } = useProfile(accessToken);
  const [editingProfile, setEditingProfile] = useState(false);
  const [gameKey, setGameKey] = useState<GameKey | null>(null);
  const [watchTarget, setWatchTarget] = useKeptState<WatchTarget | null>("watch", null);
  const startWatching = useCallback((target: WatchTarget) => {
    setWatchTarget(target);
    setGameRound((n) => n + 1);
    setGameKey("watch");
  }, [setWatchTarget]);
  // 自分の対局・待合の間は、フレンドの「プレイを始めました」の通知を出さない(押すと抜けてしまうため)。
  useWatchOpener(gameKey && gameKey !== "watch" ? null : startWatching);
  // 「もう一度プレイ」で卓を作り直すための番号(GameScreen の key。変えると接続ごと新しく入り直す)。
  const [gameRound, setGameRound] = useState(0);
  // MTTは通常「準備中」でサーバー側もゲートしている。解錠パスコードを入れて入室した場合のみ、
  // その値をソケットのjoinGameに載せてサーバーのゲートを通す(SNGでは undefined)。
  const [unlockCode, setUnlockCode] = useState<string | undefined>(undefined);
  // フレンド対戦の入り方(ルームを作る / コードで入る / 入っているルームへ戻る)。
  const [privateIntent, setPrivateIntent] = useState<PrivateIntent | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // 直近の復帰チェック確定時刻(visibilitychangeでの再チェックを間引くため)。
  const lastResumeCheckAtRef = useRef(0);
  // アプリ復帰/ログイン時に、進行中ゲームがあれば強制復帰、終了済みなら結果サジェストを表示する。
  const [resultSuggestion, setResultSuggestion] = useState<TournamentOverInfo | null>(null);
  const [resumeChecked, setResumeChecked] = useState(false);
  // 一度でも確定したか。裏から戻ったときの再チェックの間は、いまの画面を出したままにする(捨てると、開いていた画面が全部閉じる)。
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    if (resumeChecked) setEntered(true);
  }, [resumeChecked]);
  // 復帰チェックが数回失敗したら「読み込み中…」で固まらないよう脱出UI(再試行/ホームへ)を出す。
  const [resumeFailed, setResumeFailed] = useState(false);
  // 「再試行」で復帰チェックのeffectを即座に再起動するためのnonce。
  const [resumeNonce, setResumeNonce] = useState(0);
  // 招待リンク(/?ref=CODE)で来訪したときは、まずコードを退避してURLから消す(ログイン前でも実行する)。
  useEffect(() => {
    capturePendingReferralCode();
  }, []);

  // ログイン+オンボーディングが済んだ時点で、退避しておいた招待コードを一度だけ適用する。
  // 失敗(無効/自分のコード/適用済み)しても何も表示しない — ホームの招待カードから手入力で再挑戦できる。
  useEffect(() => {
    if (!accessToken || !profile?.onboarded) return;
    const pending = takePendingReferralCode();
    if (!pending) return;
    void redeemReferral(accessToken, pending).catch(() => {
      /* 通信断。招待は成立しないが、ホームの招待カードから手入力で適用できる。 */
    });
  }, [accessToken, profile?.onboarded]);

  // ほかの画面で「プレイを見る」を押して来たとき。自分の対局が残っていなければ開く。
  useEffect(() => {
    if (!resumeChecked || gameKey) return;
    // 見ている途中でページが読み込み直されたときも、続きから見る。
    const target = takePendingWatch() ?? watchTarget;
    if (target) startWatching(target);
  }, [resumeChecked, gameKey, startWatching, watchTarget]);

  // 初回ログイン時のみ一度だけ表示するチュートリアル。オンボーディング(名前+アバター設定)完了後、
  // 未読(localStorage未記録)なら出す。判定はマウント後(クライアントのみ)に行い、SSRとの不一致を避ける。
  const [tourChecked, setTourChecked] = useState(false);
  const [showTour, setShowTour] = useState(false);
  useEffect(() => {
    if (!profile?.onboarded || tourChecked) return;
    setShowTour(!hasTourBeenSeen());
    setTourChecked(true);
  }, [profile?.onboarded, tourChecked]);

  useEffect(() => {
    if (!accessToken || !profile?.onboarded || gameKey || resumeChecked) return;
    const serverUrl = process.env["NEXT_PUBLIC_SERVER_URL"] ?? "http://localhost:4000";
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    // 進行中ゲームの有無を「確定」するまで諦めない。ネットワーク断/サーバー起動待ち等で失敗した
    // 場合でも resumeChecked を立てず、指数バックオフで再試行し続ける。これにより、リフレッシュや
    // 一時的な回線断で進行中ゲームを取りこぼしてホームに取り残されることを厳密に防ぐ。
    const check = async (attempt: number): Promise<void> => {
      try {
        // 応答が返らず固まる(サーバーのコールドスタート/ハング)場合に備えて10秒でタイムアウトさせ、
        // catch経由でリトライ→脱出UIへ繋げる(タイムアウトが無いと永久に「読み込み中…」で固まる)。
        const ctrl = new AbortController();
        const to = setTimeout(() => ctrl.abort(), 10_000);
        const r = await fetch(`${serverUrl}/api/lobby/active-game`, {
          headers: { authorization: `Bearer ${accessToken}` },
          signal: ctrl.signal,
        }).finally(() => clearTimeout(to));
        if (!r.ok) throw new Error(`status ${r.status}`);
        const data = (await r.json()) as {
          gameKey?: string;
          result?: { winnerPlayerId: string | null; yourFinishPosition: number | null; yourPayout: number };
        };
        if (cancelled) return;
        if (data.gameKey === "sng" || data.gameKey === "mtt") {
          // 進行中ゲームがある → 強制的にそのゲーム画面へ戻す。
          setGameKey(data.gameKey);
        } else if (data.gameKey === "private") {
          // フレンド対戦の卓が進行中 → そのルームへ戻す。
          setPrivateIntent({ mode: "resume" });
          setGameKey("private");
        } else if (rememberedRoomCode()) {
          // フレンド対戦の待合(スタート前)にいたまま再読み込みした → 同じコードで入り直す
          // (ルームが閉じていれば、その旨を出してホームへ戻す)。
          setPrivateIntent({ mode: "join", code: rememberedRoomCode()! });
          setGameKey("private");
        } else if (data.result) {
          // 同じ内容を前回すでに見せていれば出さない(再マウント+visibilitychangeの
          // 再チェックが重なって同じ結果が繰り返し出てしまう不具合の再発防止)。
          const sig = resumeResultSignature(data.result);
          if (!hasSeenResumeResult(sig)) {
            setResultSuggestion({
              winnerPlayerId: data.result.winnerPlayerId,
              yourFinishPosition: data.result.yourFinishPosition,
              yourPayout: data.result.yourPayout,
            });
            markResumeResultSeen(sig);
          }
        }
        setResumeFailed(false);
        setResumeChecked(true); // 確定応答を得たときだけ確定にする。
        lastResumeCheckAtRef.current = Date.now();
      } catch {
        if (cancelled) return;
        // 数回失敗したら「読み込み中…」で固まらないよう脱出UIを出す(再試行はバックグラウンドで継続)。
        if (attempt >= 2) setResumeFailed(true);
        retryTimer = setTimeout(() => void check(attempt + 1), Math.min(8000, 1000 * 2 ** attempt));
      }
    };
    void check(0);
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [accessToken, profile?.onboarded, gameKey, resumeChecked, resumeNonce]);

  // アプリがフォアグラウンドに戻ったら再チェックする。
  // 「結果をシェア」のnavigator.share()のようにOSの共有シートが開閉するだけでも
  // visibilitychangeは発火するため、直近30秒以内に確認済みなら再チェックを間引く
  // (でないと、共有シートを閉じるたびに再チェックが走ってしまう)。
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastResumeCheckAtRef.current < 30_000) return;
      setResumeChecked(false);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  // ゲストプレイは廃止。ログインなしでは常にログイン画面より先に進めない。
  if (!auth.authAvailable) {
    return (
      <div className="min-h-screen flex items-center justify-center text-n-9 text-sm px-6 text-center">
        {t("app.authUnavailable")}
      </div>
    );
  }

  // 認証の判定中はログイン画面を出す。
  //
  // サーバー上では認証状態が必ず「判定中」になるので、**ここが返すものがサーバーのHTMLになる**。
  // 以前は読み込み中の画面を返しており、トップページのHTMLは本文241文字しか無かった
  // (AdSenseの審査が「有用性の低いコンテンツ」で落ちた一因)。ログイン画面には、サービスの説明と
  // 遊び方・戦略・用語集への内部リンクが入っているのに、そこへ到達する前にここで止まっていた。
  //
  // クローラー向けに別の文章を足すのではなく、**ログアウトした訪問者が実際に見る画面そのもの**を
  // サーバーにも描かせる。人とクローラーに同じものを見せることになるので、隠し表示にはならない。
  // ログイン済みの利用者にはログイン画面が一瞬見えることになるが、`/` は起動スプラッシュが
  // 最初の描画を覆うため実際には見えない。
  // ただし埋め込み(RRPokerの中)では自前のログイン画面を出さない。親アプリが既にログイン済みで、
  // トークンは親から渡ってくるため、ここでログイン画面を出すと利用者を混乱させるだけになる。
  if (auth.loading) return auth.embedded ? <LoadingScreen /> : <LoginScreen auth={auth} />;
  // 埋め込みモード(RRPokerの中)では自前のログイン画面を出さない。親アプリが既にログイン済みで、
  // トークンは親から受け取る。まだ届いていない間は読み込み中として待つ。
  if (auth.embedded) {
    if (!accessToken) return <LoadingScreen />;
  } else if (!auth.session) {
    return <LoginScreen auth={auth} />;
  }
  if (profileLoading) return <LoadingScreen />;
  if (!profile) {
    // 失敗理由ごとに具体的な説明を出し、原因が分かるようにする。末尾に開発者向けの技術詳細
    // (reason/HTTPステータス/サーバー本文の先頭)も小さく表示する。
    const reason = profileError?.reason;
    // 埋め込みで開いているときは、認証が通らない理由が「期限切れ」ではない。トークンは
    // 親アプリから渡されるので、この画面にログインし直す手段は無く、「ログインし直す」は
    // 押しても何も起きない案内になってしまう。埋め込み時だけ文言と導線を差し替える。
    const embeddedAuthProblem = auth.embedded && (reason === "unauthorized" || reason === "no-token");
    const reasonMsg = embeddedAuthProblem
      ? t("app.profileErr.embedUnauthorized")
      : reason === "timeout"
        ? t("app.profileErr.timeout")
        : reason === "network"
          ? t("app.profileErr.network")
          : reason === "unauthorized"
            ? t("app.profileErr.unauthorized")
            : reason === "notfound"
              ? t("app.profileErr.notfound")
              : reason === "server"
                ? t("app.profileErr.server")
                : reason === "parse"
                  ? t("app.profileErr.parse")
                  : reason === "no-token"
                    ? t("app.profileErr.noToken")
                    : reason === "http"
                      ? t("app.profileErr.http")
                      : t("app.profileFetchFailed");
    // 技術詳細(原因特定用): 例) "timeout" / "server (503)" / "http (429): Too Many..."
    const techParts: string[] = [];
    if (reason) techParts.push(reason);
    if (profileError?.status) techParts.push(`HTTP ${profileError.status}`);
    if (profileError?.detail) techParts.push(profileError.detail.slice(0, 120));
    const techDetail = techParts.join(" · ");
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="text-base font-bold text-fg">{t("app.profileFetchFailed")}</p>
        <p className="max-w-xs text-sm text-n-9">{reasonMsg}</p>
        <div className="flex flex-col items-center gap-2.5">
          <button onClick={() => void reload()} className="glass-btn rounded-xl bg-mint-700 text-white text-sm font-semibold px-6 py-2.5 pressable">
            {t("app.retry")}
          </button>
          {reason === "unauthorized" && !embeddedAuthProblem && (
            <button
              onClick={() => void auth.signOut()}
              className="pressable text-[13px] font-semibold text-n-9 underline underline-offset-2"
            >
              {t("app.profileErr.relogin")}
            </button>
          )}
        </div>
        {techDetail && (
          <p className="mt-2 max-w-xs break-words font-mono text-[10px] leading-relaxed text-fg-3">{techDetail}</p>
        )}
        {/* サーバー側の詰まり(CPU飽和・DB遅延)まで踏み込んで原因を見るための導線。 */}
        <Link href="/diagnostics" className="text-[12px] font-bold text-fg-2 underline underline-offset-2">
          サーバーの状態を診断する
        </Link>
      </div>
    );
  }

  // 管理者が利用停止(BAN)したアカウントは、ここで止める(卓への参加はサーバーでも拒否している)。
  if (profile.banned) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 px-6 text-center">
        <Icon name="lock" className="h-8 w-8 text-fg-3" />
        <p className="text-base font-bold text-fg">このアカウントは利用停止中です</p>
        <p className="max-w-xs text-sm leading-relaxed text-n-9">
          管理者によりご利用を停止しています。お心当たりがない場合は、お問い合わせください。
        </p>
        <button
          onClick={() => void auth.signOut()}
          className="pressable mt-2 text-[13px] font-semibold text-n-9 underline underline-offset-2"
        >
          ログアウト
        </button>
      </div>
    );
  }

  // 名前とアバターを決めるまでは、ホームには一切進めない(この分岐が常に先に評価される)。
  if (!profile.onboarded || editingProfile) {
    return (
      <Onboarding
        title={profile.onboarded ? t("onb.editTitle") : t("onb.setupTitle")}
        initialName={profile.onboarded ? profile.displayName : ""}
        initialAvatarKey={profile.avatarKey}
        submitLabel={profile.onboarded ? t("onb.save") : t("onb.start")}
        saving={saving}
        error={saveError}
        onSubmit={(params) => {
          setSaving(true);
          setSaveError(null);
          void saveProfile(accessToken!, params)
            .then(async (saved) => {
              if (!saved) setSaveError(t("onb.saveFailed"));
              else await reload();
              setSaving(false);
              setEditingProfile(false);
            })
            .catch(() => {
              // 通信失敗でも保存ボタンが「保存中…」のまま固まらないようにする(操作不能を防ぐ)。
              setSaveError(t("onb.saveFailed"));
              setSaving(false);
            });
        }}
        onCancel={profile.onboarded ? () => setEditingProfile(false) : undefined}
      />
    );
  }

  if (gameKey) {
    return (
      <AdsAllowedProvider accessToken={accessToken}>
        <GameScreen
          key={gameRound}
          displayName={profile.displayName}
          avatarKey={profile.avatarKey}
          gameKey={gameKey}
          accessToken={accessToken}
          unlockCode={unlockCode}
          privateIntent={gameKey === "private" ? privateIntent : undefined}
          watchTarget={gameKey === "watch" ? watchTarget ?? undefined : undefined}
          onExit={() => {
            setGameKey(null);
            setWatchTarget(null);
          }}
          onPlayAgain={() => setGameRound((n) => n + 1)}
        />
      </AdsAllowedProvider>
    );
  }

  // 進行中ゲームの有無が確定するまではホームを出さない。リフレッシュ直後にホームが一瞬見えたり、
  // 進行中ゲームがあるのに新規ゲームを開始できてしまうことを防ぐ(確定するまで check() が再試行し続ける)。
  // ただし数回失敗して確定できないときは「読み込み中…」で永久に固まらないよう、脱出UI(再試行/ホームへ)を出す。
  if (!resumeChecked && !entered) {
    if (resumeFailed) {
      return (
        <ResumeErrorScreen
          onRetry={() => {
            setResumeFailed(false);
            setResumeNonce((n) => n + 1);
          }}
          onHome={() => {
            setResumeFailed(false);
            setResumeChecked(true);
          }}
        />
      );
    }
    return <LoadingScreen />;
  }


  // ログイン中アカウントに紐付いているプロバイダ一覧(例: ["google"], ["apple", "google"])。
  // 同一メールのApple/GoogleはSupabaseが同一アカウントに統合するため、複数表示されることがある。
  // 埋め込みモードでは親アプリのアカウントで入っているため、Supabaseのプロバイダ情報は無い。
  const appMetadata = auth.session?.user.app_metadata;
  const providers =
    (appMetadata?.["providers"] as string[] | undefined) ??
    (appMetadata?.provider ? [appMetadata.provider] : []);

  return (
    // 広告は有料プラン加入者には出さない。判定はここで一度だけ行い、配下の AdSlot が参照する。
    <AdsAllowedProvider accessToken={accessToken}>
      <Lobby
        displayName={profile.displayName}
        avatarKey={profile.avatarKey}
        email={profile.email}
        providers={providers}
        userId={profile.id}
        accessToken={accessToken}
        onJoin={(key, code) => {
          setUnlockCode(code);
          if (key === "private") setPrivateIntent({ mode: "resume" });
          setGameKey(key);
        }}
        onWatch={startWatching}
        onFriend={(intent) => {
          setPrivateIntent(intent);
          setGameRound((n) => n + 1);
          setGameKey("private");
        }}
        onEditProfile={() => setEditingProfile(true)}
        onSignOut={() => {
          setGameKey(null);
          void auth.signOut();
        }}
        onAccountDeleted={() => {
          // 退会後はもうログインできないので、卓から抜けてサインアウトしログイン画面へ戻す。
          setGameKey(null);
          void auth.signOut();
        }}
      />
      {/* 初回ログイン時のみ一度だけ: ホームの実際のボタンにスポットライトを当てて案内する(コーチマーク)。 */}
      {showTour && <CoachTour
          onDone={() => {
            setShowTour(false);
            window.dispatchEvent(new Event(TOUR_DONE_EVENT));
          }}
        />}
      {/* できるようになったことのお知らせ(1人1回だけ)。ほかの案内が出ている間は待つ。 */}
      {accessToken && entered && tourChecked && !showTour && !resultSuggestion && <NoticeSheet profile={profile} accessToken={accessToken} />}
      {/* 離席中に終わったゲームの結果サジェスト(復帰時に1回だけ表示)。 */}
      <AnimatePresence>
        {resultSuggestion && (
          <TournamentResultScreen
            info={resultSuggestion}
            accessToken={accessToken}
            statsBefore={null}
            displayName={profile.displayName}
            onExit={() => setResultSuggestion(null)}
          />
        )}
      </AnimatePresence>
    </AdsAllowedProvider>
  );
}

/**
 * 卓の真ん中(ポットの上)に出す大会の情報(オーナー指示 v1.25.0。アップルデザインの試作に合わせる)。
 * 次のレベル / 平均スタック / 入賞の人数 / 自分の順位。今のブラインドと残り時間は右上のタイマーにあるので重ねない。
 */
function TableCenterInfo({
  level,
  tournamentInfo,
  bigBlind,
  heroUserId,
}: {
  level: LevelInfo | null;
  tournamentInfo: TournamentInfo | null;
  bigBlind: number;
  heroUserId: string | null;
}) {
  const next = level ? BLIND_STRUCTURE[level.level] ?? null : null;
  const avg = tournamentInfo && bigBlind > 0 && tournamentInfo.averageStack > 0 ? tournamentInfo.averageStack / bigBlind : null;
  const itm = tournamentInfo?.prizePool?.length ?? 0;
  const rank = heroUserId ? tournamentInfo?.standings?.find((r) => r.userId === heroUserId)?.rank ?? null : null;
  if (!next && avg == null && !itm && rank == null) return null;
  const item = (label: string, value: string) => (
    <span className="whitespace-nowrap">
      {label} <b className="font-semibold text-fg/90">{value}</b>
    </span>
  );
  return (
    <div className="flex flex-col items-center gap-0.5 text-center text-[10.5px] leading-snug text-fg/60 tabular-nums">
      {next && item("次", `${next.smallBlind.toLocaleString()}/${next.bigBlind.toLocaleString()} (${next.bbAnte.toLocaleString()})`)}
      <div className="flex gap-2">
        {avg != null && item("平均", `${avg.toFixed(1)}BB`)}
        {itm > 0 && item("入賞", `${itm}位まで`)}
        {rank != null && tournamentInfo && item("順位", `${rank}/${tournamentInfo.remaining}`)}
      </div>
    </div>
  );
}
