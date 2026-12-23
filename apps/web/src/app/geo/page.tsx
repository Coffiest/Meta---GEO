"use client";

import { SegmentedTabs } from "@/components/ui/SegmentedTabs";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  geoTreeApi,
  GeoApiError,
  PREFLOP_BUCKET_LABELS,
  PREFLOP_DISPLAY_BUCKET_LABELS,
  POSTFLOP_BUCKET_LABELS,
  OPEN_RAISE_SOURCE_BUCKETS,
  STACK_BUCKET_LABELS,
  GTO_STACK_TO_BAND,
  GTO_STACK_TO_BUCKET,
  BUBBLE_STAGE_LABELS,
  type ActionOption,
  type BubbleStage,
  type GtoStack,
  type HandClassCell,
  type HandClassMatrixResult,
  type LineStep,
  type StackBucket,
  type TreeNode,
} from "@/lib/geoApi";
import { GeoSettingsModal, RATING_MIN, RATING_MAX } from "@/components/geo/GeoSettingsModal";
import { ReportErrorButton } from "@/components/ReportErrorButton";
import { PositionPillBar, type PillBarItem, type Street, type PostflopStreet } from "@/components/geo/PositionPillBar";
import { DesktopSpotBar, type DesktopSpotItemExtra } from "@/components/geo/DesktopSpotBar";
import { DesktopStudyPanel } from "@/components/geo/DesktopStudyPanel";
import { PositionActionRow } from "@/components/geo/PositionActionRow";
import { geoOpponentSpot, matrixRange, type RangeView } from "@/lib/rangeView";
import { BoardCardPicker } from "@/components/geo/BoardCardPicker";
import { Icon } from "@/components/Lobby";
import { HamburgerIcon, Header, HeaderIconButton, HeaderLogo, PremiumHeaderButton } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { SIDE_NAV_ITEMS, TopNav } from "@/components/SideNav";
import { GeoGuide, hasGeoGuideBeenSeen } from "@/components/geo/GeoGuide";
import { PasscodeModal } from "@/components/PasscodeModal";
import { useAuth } from "@/lib/useAuth";
import { checkAdminSession } from "@/lib/adminApi";
import { useGeoAccess, type GeoLockInfo } from "@/lib/useGeoAccess";
import { GeoLockCard, GeoLockScreen } from "@/components/geo/GeoLockScreen";
import { GtowExplorer } from "@/components/geo/GtowExplorer";
import { GeoSeatCards, GeoSolutionPanels } from "@/components/geo/GeoSolutionView";
import { APP_VERSION } from "@/lib/version";
import { Loader } from "@/components/ui/Loader";

/** localStorage キー: database タブ(/geo)を一度でも開いたか。ホームの「解放」トーストを止める信号。 */
const GEO_DB_OPENED_KEY = "pokerart.geoDbOpened.v1";

/**
 * /geo のゲート。GEO DATABASE はログイン済みで、インマネ10回でプリフロップ、20回でポストフロップ以降が使える(オーナー確定。
 * 有料プランでも同じ条件)。条件を満たしていなければ、ロック画面(あと何回か)を出す。サーバーでも確かめる。
 * - 初回アクセス時、または ?guide=1(メニューからの再表示)のときは使い方チュートリアル(GeoGuide)を表示し、
 *   「使ってみる」/スキップで本体(GeoDatabase)へ。以降は本体を直接開く。
 * - 未ログイン(Supabase有効時)はホーム(ログイン画面)へ誘導する。
 */
export default function GeoPage() {
  const { authAvailable, loading, session, accessToken } = useAuth();
  const geoAccess = useGeoAccess({ authAvailable, loading, accessToken });
  const router = useRouter();
  const [showGuide, setShowGuide] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // ?guide=1 は既読でも強制表示(ハンバーガーメニューの「使い方」から)。それ以外は初回のみ。
    const forced =
      typeof window !== "undefined" && new URLSearchParams(window.location.search).get("guide") === "1";
    setShowGuide(forced || !hasGeoGuideBeenSeen());
    setReady(true);
  }, []);

  // ログイン必須(Supabaseが有効な本番のみ)。ゲストモード(authAvailable=false)ではブロックしない。
  useEffect(() => {
    if (authAvailable && !loading && !session) router.replace("/");
  }, [authAvailable, loading, session, router]);

  if (authAvailable && !loading && !session) return null; // リダイレクト中は何も出さない
  if (loading || !ready || geoAccess.state.status === "loading") {
    // 認証確認 / 表示判定が終わるまでの軽量プレースホルダ(SSRとの表示ちらつきも防ぐ)。
    // アニメーションのみ(文字での「読み込み中」表記は出さない。ユーザー指示)。
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader size="lg" />
      </div>
    );
  }
  if (geoAccess.state.status === "locked") {
    const { itmCount, required, stage } = geoAccess.state;
    // 条件を満たしていない人にも、初回は GEO で何ができるかを見せる(遊ぶ動機づけ)。最後は「Playへ」。
    if (showGuide) return <GeoGuide locked={{ itmCount, required }} onDone={() => setShowGuide(false)} />;
    return <GeoLockScreen itmCount={itmCount} required={required} stage={stage} onShowGuide={() => setShowGuide(true)} />;
  }
  return (
    <GeoUnlocked
      showGuide={showGuide}
      onGuideDone={() => setShowGuide(false)}
      onLocked={geoAccess.lock}
      postflopLock={geoAccess.state.postflopLock}
    />
  );
}

/** 利用条件を満たした人の database タブ。開いた記録を残す(以降ホームの「解放」トーストを出さない)。 */
function GeoUnlocked({
  showGuide,
  onGuideDone,
  onLocked,
  postflopLock,
}: {
  showGuide: boolean;
  onGuideDone: () => void;
  onLocked: (info: GeoLockInfo) => void;
  /** プリフロップまでの人(インマネ10〜19回)。ポストフロップ以降を開こうとしたら錠を出す。 */
  postflopLock: { itmCount: number; required: number } | null;
}) {
  useEffect(() => {
    try {
      localStorage.setItem(GEO_DB_OPENED_KEY, "1");
    } catch {
      /* localStorage不可でも致命ではない */
    }
  }, []);
  if (showGuide) return <GeoGuide onDone={onGuideDone} />;
  return <GeoDatabase onLocked={onLocked} postflopLock={postflopLock} />;
}

/** 読み込み開始からの経過秒。これ以上かかっているときだけ「時間がかかっています」に切り替える。 */
const SLOW_HINT_AFTER_SEC = 3;

/**
 * 読み込み開始からの経過秒表示。毎秒のsetStateをこの葉コンポーネントに閉じ込め、
 * 親(GeoDatabase)のツリー全体が毎秒再描画されないようにする(発熱・カクつき対策)。
 */
function ElapsedText({ startedAt }: { startedAt: number }) {
  const [sec, setSec] = useState(() => Math.floor((Date.now() - startedAt) / 1000));
  useEffect(() => {
    setSec(Math.floor((Date.now() - startedAt) / 1000));
    const timer = setInterval(() => setSec(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [startedAt]);
  // 通常の待ち時間はLoader(アニメーション)だけで示す。文字での「読み込み中」表記は
  // アニメーションと重複するため出さない(ユーザー指示)。長引いた場合だけ理由を文章で出す。
  if (sec < SLOW_HINT_AFTER_SEC) return null;
  return <span>時間がかかっています…({sec}秒経過)</span>;
}

const FULL_PREFLOP_ORDER = ["UTG", "HJ", "CO", "BTN", "SB", "BB"];
const FULL_POSTFLOP_ORDER = ["SB", "BB", "UTG", "HJ", "CO", "BTN"];

/** GEOタブ: 人数ごとのブラインド基準ポジション並び(プリフロップのアクション順)。
 * サーバー(geoTree)のブラインド基準ラベルと同じ命名。ヘッズアップはボタンがSBを兼ねるため BTN(SB)。
 *
 * 3人卓にも UTG を入れてある。デッドボタン方式では、バスト直後などで着席が飛び飛びになると
 * 「ブラインドでもボタンでもない席」が生まれ、その席は UTG と命名される(engine の
 * computePositionLabels)。3人卓を BTN/SB/BB だけにしていた頃は、実際に記録されている
 * 3人卓 UTG の意思決定へ画面から到達できなかった。存在しない人数では単に空で出るだけなので
 * 入れておいて害はない。 */
const GEO_PREFLOP_ORDER: Record<number, string[]> = {
  2: ["BTN(SB)", "BB"],
  3: ["UTG", "BTN", "SB", "BB"],
  4: ["UTG", "BTN", "SB", "BB"],
  5: ["UTG", "CO", "BTN", "SB", "BB"],
  6: FULL_PREFLOP_ORDER,
};
const GEO_POSTFLOP_ORDER: Record<number, string[]> = {
  2: ["BB", "BTN(SB)"],
  3: ["SB", "BB", "UTG", "BTN"],
  4: ["SB", "BB", "UTG", "BTN"],
  5: ["SB", "BB", "UTG", "CO", "BTN"],
  6: FULL_POSTFLOP_ORDER,
};

/** ラインの1手。PC版のナビゲーション帯で「その時に選べた他のアクション」も出すため、選択肢を一緒に持つ。 */
type LineStepWithMeta = LineStep & { geometricRatio?: number; options?: ActionOption[] };

function nextStreetOf(street: Street): PostflopStreet | null {
  if (street === "preflop") return "flop";
  if (street === "flop") return "turn";
  if (street === "turn") return "river";
  return null;
}

function bucketLabelFor(street: Street, bucket: string): string {
  const table: Record<string, string> = street === "preflop" ? PREFLOP_BUCKET_LABELS : POSTFLOP_BUCKET_LABELS;
  return table[bucket] ?? bucket;
}

function GeoDatabase({
  onLocked,
  postflopLock: initialPostflopLock,
}: {
  onLocked: (info: GeoLockInfo) => void;
  postflopLock: { itmCount: number; required: number } | null;
}) {
  // ポストフロップ以降の錠(インマネ20回未満)。サーバーが 403 GEO_POSTFLOP_LOCKED を返したときにも立てる。
  const [postflopLock, setPostflopLock] = useState(initialPostflopLock);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** 最下部バージョン表記タップ→パスコード→管理者画面(GEOデータ削除等)への隠し導線。照合はサーバーだけで行う。 */
  const [adminGateOpen, setAdminGateOpen] = useState(false);
  const [adminNotice, setAdminNotice] = useState<string | null>(null);
  const router = useRouter();
  const { accessToken: adminToken } = useAuth();
  // データ源。GTOモードへの入口は廃止し、実測プレイヤーDB(GEO)専用にした(オーナー指示)。
  // 内部の分岐(GEO/GTOで別エンドポイントを叩く等)はそのまま残してあるが、常に"geo"側だけを通る。
  const [mode] = useState<"geo" | "gto">("geo");
  /** 画面の切り替え: GEO(集計)/ GTO(GTO Wizard の解をそのまま見る `GtowExplorer`)。 */
  const [view, setView] = useState<"geo" | "gto">("geo");
  // ウィジェット・ショートカットから場面を指定して開く: /geo?tab=gto&stack=20&pa=F-F-F-F-F
  // (pa は手番までのアクション。オープンなら前の席の人数ぶんの F)。
  const [gtoLink, setGtoLink] = useState<{ stack?: number; pa?: string; mode?: "mtt" | "cash" } | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("tab") !== "gto") return;
    const stack = Number(q.get("stack"));
    const pa = q.get("pa") ?? "";
    const mode = q.get("mode");
    setGtoLink({
      ...(mode === "cash" || mode === "mtt" ? { mode } : {}),
      ...(Number.isFinite(stack) && stack > 0 ? { stack } : {}),
      ...(/^[A-Z0-9-]*$/.test(pa) ? { pa } : {}),
    });
    setView("gto");
  }, []);
  const [stackBucket, setStackBucket] = useState<StackBucket>("all");
  // GTOタブ専用のエフェクティブスタック(実スタック深度)。GEOタブの範囲バケットとは独立。
  const [gtoStackBb, setGtoStackBb] = useState<GtoStack>(100);
  const [bubbleStage, setBubbleStage] = useState<BubbleStage>("normal");
  /**
   * GEOタブ: 卓の参加人数。0 = 全人数をまとめる(既定)、2〜6 = その人数のハンドだけ。
   *
   * 席名は「後ろに残っている人数」で数える統合を済ませてある(オーナー承認 2026-10-10)。6人卓の
   * 「UTG・HJ がフォールドして CO」と4人卓の「最初の CO」は同じ局面なので、サーバーが人数ごとのラインへ
   * 展開して合算する。以前は既定が6人で固定され、2〜5人卓のハンド(トナメ後半の大半)が一切集計に
   * 入らず、データが極端に少なく見えていた。
   */
  const [playerCount, setPlayerCount] = useState<number>(0);
  /** GTOタブ: 人数(2〜6)。6未満はアーリーポジションの自動フォールド接頭辞で表現する。 */
  const [gtoPlayerCount, setGtoPlayerCount] = useState(6);
  // トナメ偏差値フィルタ範囲。全域(RATING_MIN〜RATING_MAX)のときはフィルタなし扱い。
  const [ratingRange, setRatingRange] = useState({ min: RATING_MIN, max: RATING_MAX });
  const ratingFilter =
    ratingRange.min > RATING_MIN || ratingRange.max < RATING_MAX ? ratingRange : undefined;
  const ratingActive = Boolean(ratingFilter);

  const [street, setStreet] = useState<Street>("preflop");
  const [preflopLine, setPreflopLine] = useState<LineStepWithMeta[]>([]);
  const [board, setBoard] = useState<string[]>([]);
  const [streetLines, setStreetLines] = useState<Record<Street, LineStepWithMeta[]>>({
    preflop: [],
    flop: [],
    turn: [],
    river: [],
  });
  const [pendingStreet, setPendingStreet] = useState<PostflopStreet | null>(null);
  const [dismissedStreet, setDismissedStreet] = useState<PostflopStreet | null>(null);

  const [node, setNode] = useState<TreeNode | null>(null);
  const [matrix, setMatrix] = useState<HandClassMatrixResult | null>(null);
  /** PC版: レンジ表でカーソルを合わせている手札(右ペインの手札パネルに内訳を出す)。 */
  const [hoveredCell, setHoveredCell] = useState<HandClassCell | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  /** ボード選択直後、その板面に一致する実測データが1件もないかどうか。真の間は次のストリートへ
   * 自動で進めず、「板面を選び直す」導線を出す(存在しない板面を選んだ場合の連鎖ポップアップ防止)。 */
  const [justPickedBoard, setJustPickedBoard] = useState(false);

  const bucketLabels: Record<string, string> =
    street === "preflop" ? PREFLOP_DISPLAY_BUCKET_LABELS : POSTFLOP_BUCKET_LABELS;

  /** GTOタブで人数<6のとき、不在のアーリーポジションを自動フォールド扱いにする接頭辞。
   * リクエスト時のみラインの先頭に付与し、画面のピルには表示しない。 */
  const gtoFoldPrefix: LineStep[] =
    mode === "gto" && gtoPlayerCount < 6
      ? FULL_PREFLOP_ORDER.slice(0, 6 - gtoPlayerCount).map((p) => ({ position: p, bucket: "fold" }))
      : [];

  /** 現在のモード/人数でのプリフロップのアクション順(表示対象ポジション)。 */
  function preflopOrder(): string[] {
    if (mode === "gto") return FULL_PREFLOP_ORDER.slice(6 - gtoPlayerCount);
    return GEO_PREFLOP_ORDER[playerCount] ?? FULL_PREFLOP_ORDER;
  }

  /** 現在のモード/人数でのポストフロップのアクション順。 */
  function postflopOrderAll(): string[] {
    if (mode === "gto") {
      const visible = new Set(preflopOrder());
      return FULL_POSTFLOP_ORDER.filter((p) => visible.has(p));
    }
    return GEO_POSTFLOP_ORDER[playerCount] ?? FULL_POSTFLOP_ORDER;
  }

  function foldedBeforeStreet(streetKey: Street): Set<string> {
    const folded = new Set<string>();
    preflopLine.forEach((s) => {
      if (s.bucket === "fold") folded.add(s.position);
    });
    if (streetKey === "turn" || streetKey === "river") {
      streetLines.flop.forEach((s) => {
        if (s.bucket === "fold") folded.add(s.position);
      });
    }
    if (streetKey === "river") {
      streetLines.turn.forEach((s) => {
        if (s.bucket === "fold") folded.add(s.position);
      });
    }
    return folded;
  }

  function activePositions(streetKey: Street): string[] {
    const before = foldedBeforeStreet(streetKey);
    const order = streetKey === "preflop" ? preflopOrder() : postflopOrderAll();
    return order.filter((p) => !before.has(p));
  }

  function remainingActiveCount(streetKey: Street): number {
    const activeAtStart = activePositions(streetKey);
    const currentStreetLine = streetKey === "preflop" ? preflopLine : streetLines[streetKey];
    const foldedThisStreet = new Set(currentStreetLine.filter((s) => s.bucket === "fold").map((s) => s.position));
    return activeAtStart.filter((p) => !foldedThisStreet.has(p)).length;
  }

  /** 見比べる相手のレンジ(オーナー指示 2026-12-23)。自分の表が出てから、相手が最後に行動した場面を引く。undefined は読み込み中。 */
  const [opponents, setOpponents] = useState<RangeView[] | undefined>(undefined);
  const nodePosition = node?.position ?? null;
  useEffect(() => {
    setOpponents(undefined);
    if (!node || !nodePosition || mode === "gto") return;
    const order: PostflopStreet[] = ["flop", "turn", "river"];
    const spot = geoOpponentSpot(
      nodePosition,
      [
        { street: "preflop" as const, line: preflopLine },
        ...(street === "preflop" ? [] : order.slice(0, order.indexOf(street) + 1).map((s) => ({ street: s, line: streetLines[s] }))),
      ],
      preflopOrder(),
      [...node.options].filter((o) => OPEN_RAISE_SOURCE_BUCKETS.includes(o.bucket)).sort((a, b) => b.count - a.count)[0]?.bucket ?? "raise2-5",
    );
    if (!spot) return setOpponents([]);
    let alive = true;
    const common = { stackBucket, bubbleStage, ratingRange: ratingFilter, playerCount: playerCount || undefined };
    const req =
      spot.street === "preflop"
        ? geoTreeApi.preflopNode({ ...common, line: spot.line })
        : geoTreeApi.postflopNode({
            ...common,
            preflopLine,
            board: board.slice(0, { flop: 3, turn: 4, river: 5 }[spot.street]),
            street: spot.street,
            postflopLine: spot.line,
          });
    const labels: Record<string, string> = spot.street === "preflop" ? PREFLOP_DISPLAY_BUCKET_LABELS : POSTFLOP_BUCKET_LABELS;
    req
      .then((res) => {
        if (!alive) return;
        if (res.node.sampleSize === 0) return setOpponents([]);
        setOpponents([
          matrixRange(res.matrix, labels, {
            pos: res.node.position ?? spot.pos,
            what: spot.take ? `${labels[spot.take] ?? spot.take} した手` : `${nodePosition} のオープンへの対応`,
            mergeOpenRaise: spot.street === "preflop" && !spot.take,
            take: spot.take,
          }),
        ]);
      })
      .catch(() => alive && setOpponents([]));
    return () => {
      alive = false;
    };
    // node は条件(requestKey)が変わるたびに入れ替わるので、それだけを見れば足りる。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [node]);

  // GTOポストフロップの「計算中」ポーリング。solving=true の応答が来たら数秒後に再取得する。
  const [solving, setSolving] = useState(false);
  const [pollTick, setPollTick] = useState(0);
  /** 一時的な取得失敗をリトライ中(スピナー文言を「再試行中」に切り替える用)。 */
  const [reconnecting, setReconnecting] = useState(false);
  /**
   * 直近の取得失敗の内訳。以前は catch でエラーを握り潰していたため、画面には
   * 「接続を再試行中…」しか出ず原因を切り分けられなかった。何が・どこで・どれだけ待って
   * 失敗したのかをそのまま保持し、待たせている間も画面に出す。
   */
  const [failure, setFailure] = useState<{ reason: string; detail: string; attempt: number } | null>(null);
  /** 現在のリクエストを開始した時刻(経過秒の表示用)。応答が遅いことを待っている間に伝える。 */
  const [requestStartedAt, setRequestStartedAt] = useState<number | null>(null);
  /** 同じ条件で連続して失敗した回数。条件が変わるか成功したらリセットする。 */
  const retryRoundRef = useRef(0);
  /** 直前のリクエスト条件。pollTickによる再試行と、条件変更による新規取得を区別するために持つ。 */
  const lastRequestKeyRef = useRef<string | null>(null);

  // 条件(モード/スタック/ライン/ボード等)を一意に表す文字列。pollTickは含めない —
  // これが変わったときだけ「新しい取得」とみなしてエラー表示をクリアする。
  const requestKey = JSON.stringify([
    mode,
    stackBucket,
    gtoStackBb,
    bubbleStage,
    street,
    preflopLine,
    board,
    streetLines[street],
    ratingFilter?.min,
    ratingFilter?.max,
    playerCount,
    gtoPlayerCount,
  ]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setRequestStartedAt(Date.now());
    // 条件が変わった=新しい取得なので、前の条件で出したエラーは消す。
    // 逆にpollTickによる再試行では消さない — 以前はここで無条件にクリアしていたため、
    // 出したエラーが5秒後の再試行で勝手に消えてスピナーへ戻り、原因が読めなかった。
    if (lastRequestKeyRef.current !== requestKey) {
      lastRequestKeyRef.current = requestKey;
      retryRoundRef.current = 0;
      setError(null);
      setFailure(null);
      setReconnecting(false);
    } else if (retryRoundRef.current > 0) {
      // 失敗後のバックグラウンド再試行。スピナーを「再試行中(N回目)」にして、
      // エラー表示と合わせて「今まさに復帰を試している」ことが分かるようにする。
      setReconnecting(true);
    }

    // GTOタブは実スタック選択(gtoStackBb)を band へ写像して送る。push/fold/Nashノード用に近い範囲バケットも併送。
    const gtoBand = GTO_STACK_TO_BAND[gtoStackBb];
    const gtoBucket = GTO_STACK_TO_BUCKET[gtoStackBb];
    const makeRequest = () =>
      mode === "gto"
        ? street === "preflop"
          ? geoTreeApi.gtoNode({ variant: "full", line: [...gtoFoldPrefix, ...preflopLine], stackBucket: gtoBucket, band: gtoBand, gtowStack: gtoStackBb })
          : geoTreeApi.gtoPostflopNode({
              stackBucket: gtoBucket,
              band: gtoBand,
              line: [...gtoFoldPrefix, ...preflopLine],
              board,
              postflopLine: streetLines[street],
            })
        : street === "preflop"
        ? geoTreeApi.preflopNode({
            stackBucket,
            bubbleStage,
            line: preflopLine,
            ratingRange: ratingFilter,
            playerCount: playerCount || undefined,
          })
        : geoTreeApi.postflopNode({
            stackBucket,
            bubbleStage,
            preflopLine,
            board,
            street,
            postflopLine: streetLines[street],
            ratingRange: ratingFilter,
            playerCount: playerCount || undefined,
          });

    // 失敗したら「1回目で」原因を画面に出す。ここでリトライを重ねてから表示すると、
    // 1回ぶんのタイムアウト(10秒)×回数ぶんだけ表示が遅れ、その間ユーザーには
    // 「再試行中…」しか見えない=事実上フリーズ、という元の不具合に逆戻りするため。
    // リトライは必ずバックグラウンドに回す:
    // - 失敗を確定表示 → node を破棄(直前ノードへのアクション重複追加ループを断つ)
    // - loading=false にして画面を凍結させない(ユーザーは操作・手動再試行ができる)
    // - 5秒後にeffectごと再実行し、復帰するまでエラーを出したまま裏で試し続ける
    async function run() {
      if (cancelled) return;
      try {
        const result = await makeRequest();
        if (cancelled) return;
        setReconnecting(false);
        setSolving(Boolean(result.solving));
        if (result.solving) {
          // サーバーがCFR計算中。3.5秒後に再取得(このeffectをpollTickで再発火)。
          setTimeout(() => {
            if (!cancelled) setPollTick((t) => t + 1);
          }, 3500);
          return;
        }
        setNode(result.node);
        setMatrix(result.matrix);
        if (result.node.sampleSize > 0) setJustPickedBoard(false);
        retryRoundRef.current = 0;
        setError(null);
        setFailure(null);
      } catch (err) {
        if (cancelled) return;
        // 何が起きたかを必ず残す。GeoApiError なら原因種別・HTTPステータス・所要時間まで分かる。
        const reason = err instanceof GeoApiError ? err.describe() : err instanceof Error ? err.message : String(err);
        const detail =
          err instanceof GeoApiError ? err.detailLine() : err instanceof Error ? `${err.name}: ${err.message}` : String(err);
        // 利用条件を満たしていない(サーバーが 403 GEO_LOCKED)。再試行せず、ロック画面にする。
        if (err instanceof GeoApiError && err.kind === "planRequired") {
          onLocked({ itmCount: 0, required: 10, stage: err.requiredPlan ?? "gold" });
          return;
        }
        if (err instanceof GeoApiError && err.kind === "locked") {
          onLocked({ itmCount: err.itmCount ?? 0, required: err.required ?? 10, stage: "preflop" });
          return;
        }
        // プリフロップまでの人がポストフロップ以降を開いた。プリフロップの最後に戻して錠を出す。
        if (err instanceof GeoApiError && err.kind === "postflopLocked") {
          setPostflopLock({ itmCount: err.itmCount ?? 0, required: err.required ?? 20 });
          setStreet("preflop");
          setBoard([]);
          setStreetLines((prev) => ({ ...prev, flop: [], turn: [], river: [] }));
          setPendingStreet("flop");
          return;
        }
        const round = retryRoundRef.current + 1;
        retryRoundRef.current = round;
        setNode(null);
        setReconnecting(false);
        setFailure({ reason, detail, attempt: round });
        setError(round === 1 ? reason : `${reason}(${round}回試行。自動で再試行を続けます)`);
        setTimeout(() => {
          if (!cancelled) setPollTick((t) => t + 1);
        }, 5000);
      }
    }

    void run().finally(() => {
      if (!cancelled) {
        setLoading(false);
        setRequestStartedAt(null);
      }
    });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey, pollTick]);

  // プリフロップ(あるいは各ストリート)のアクションが終わり、まだ2人以上残っていて
  // 次のストリートがあるなら、自動でボードカード選択ポップアップを開く。
  useEffect(() => {
    if (!node || node.position !== null || pendingStreet || justPickedBoard) return;
    const next = nextStreetOf(street);
    if (!next) return;
    if (remainingActiveCount(street) < 2) return;
    if (dismissedStreet === next) return;
    setPendingStreet(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [node, street, pendingStreet, dismissedStreet, justPickedBoard, preflopLine, streetLines, board]);

  /** ラインをリセットしてプリフロップ先頭へ戻す(モード/人数の切替時)。 */
  function resetLines() {
    setStreet("preflop");
    setPreflopLine([]);
    setBoard([]);
    setStreetLines({ preflop: [], flop: [], turn: [], river: [] });
    setPendingStreet(null);
    setDismissedStreet(null);
    setJustPickedBoard(false);
  }

  function changePlayerCount(next: number) {
    if (next === playerCount) return;
    setPlayerCount(next);
    resetLines();
  }

  function changeGtoPlayerCount(next: number) {
    if (next === gtoPlayerCount) return;
    setGtoPlayerCount(next);
    resetLines();
  }

  function selectBucket(bucket: string) {
    // 取得中/再試行中は選択を受け付けない。受け付けると、直前ノードが未確定のまま次の
    // アクションが積まれてラインが重複・破損する(致命バグの再発防止)。
    if (loading || !node?.position) return;
    const opt = node.options.find((o) => o.bucket === bucket);
    const step: LineStepWithMeta = {
      position: node.position,
      bucket,
      geometricRatio: opt?.geometricRatio ?? 0,
      options: node.options,
    };
    setDismissedStreet(null);
    setJustPickedBoard(false);
    if (street === "preflop") {
      setPreflopLine((prev) => [...prev, step]);
    } else {
      setStreetLines((prev) => ({ ...prev, [street]: [...prev[street], step] }));
    }
  }

  /**
   * プリフロップで、まだ手番の来ていない席を押したとき: 今の手番からその席の手前までを全員フォールドにして、
   * その席まで一気に進める(オーナー指示 2026-10-13)。例: UTG オープンの後に BTN を押すと、HJ・CO の
   * フォールドを入れなくても BTN のレンジ(コール・3bet など)が見られる。
   */
  function jumpTo(target: string) {
    if (loading || !node?.position || street !== "preflop") return;
    const order = preflopOrder();
    const decided = new Set(preflopLine.map((s) => s.position));
    // 2巡目(既に動いた人の番)からは飛ばさない。並び順が1周目の前提で作れないため。
    if (decided.has(node.position)) return;
    const from = order.indexOf(node.position);
    const to = order.indexOf(target);
    if (from === -1 || to === -1 || to <= from) return;
    const folds: LineStepWithMeta[] = order
      .slice(from, to)
      .filter((p) => !decided.has(p))
      .map((p, i) => ({
        position: p,
        bucket: "fold",
        geometricRatio: 0,
        // 今の手番の選択肢だけは手元にある(PC版で後から付け替えるのに使う)。
        ...(i === 0 ? { options: node.options } : {}),
      }));
    setDismissedStreet(null);
    setJustPickedBoard(false);
    setPreflopLine((prev) => [...prev, ...folds]);
  }

  /** プリフロップで、押して飛べる(まだ手番の来ていない・今の手番より後ろの)席か。 */
  function canJumpTo(position: string): boolean {
    if (street !== "preflop" || !node?.position || loading) return false;
    const order = preflopOrder();
    if (preflopLine.some((s) => s.position === node.position)) return false;
    return order.indexOf(position) > order.indexOf(node.position);
  }

  function handleTruncate(streetKey: Street, lineIndex: number) {
    setDismissedStreet(null);
    if (streetKey === "preflop") {
      setPreflopLine((prev) => prev.slice(0, lineIndex));
      setBoard([]);
      setStreetLines({ preflop: [], flop: [], turn: [], river: [] });
      setStreet("preflop");
      return;
    }
    setStreet(streetKey);
    if (streetKey === "flop") {
      setBoard((prev) => prev.slice(0, 3));
      setStreetLines((prev) => ({ ...prev, flop: prev.flop.slice(0, lineIndex), turn: [], river: [] }));
    } else if (streetKey === "turn") {
      setBoard((prev) => prev.slice(0, 4));
      setStreetLines((prev) => ({ ...prev, turn: prev.turn.slice(0, lineIndex), river: [] }));
    } else {
      setStreetLines((prev) => ({ ...prev, river: prev.river.slice(0, lineIndex) }));
    }
  }

  /**
   * 決めた手番を別のアクションに付け替える(PC版のナビゲーション帯で、過去のカードの別の行を押したとき)。
   * その手番より先は捨て、付け替えた手番の次から続ける。
   */
  function branchAt(streetKey: Street, lineIndex: number, bucket: string, options: ActionOption[]) {
    if (loading) return;
    const line = streetKey === "preflop" ? preflopLine : streetLines[streetKey];
    const prev = line[lineIndex];
    if (!prev) return;
    const opt = options.find((o) => o.bucket === bucket);
    const step: LineStepWithMeta = { position: prev.position, bucket, geometricRatio: opt?.geometricRatio ?? 0, options };
    handleTruncate(streetKey, lineIndex);
    setJustPickedBoard(false);
    if (streetKey === "preflop") setPreflopLine((p) => [...p.slice(0, lineIndex), step]);
    else setStreetLines((p) => ({ ...p, [streetKey]: [...p[streetKey].slice(0, lineIndex), step] }));
  }

  /** PC版: Backspace / ← で1手戻る(同じストリートに手が無ければ前のストリートの最後の手へ)。 */
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Backspace" && e.key !== "ArrowLeft") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (settingsOpen || pendingStreet || adminGateOpen || loading) return;
      const cur = street === "preflop" ? preflopLine : streetLines[street];
      if (cur.length > 0) {
        e.preventDefault();
        handleTruncate(street, cur.length - 1);
        return;
      }
      const prevStreet: Street | null = street === "river" ? "turn" : street === "turn" ? "flop" : street === "flop" ? "preflop" : null;
      if (!prevStreet) return;
      const prevLine = prevStreet === "preflop" ? preflopLine : streetLines[prevStreet];
      if (prevLine.length === 0) return;
      e.preventDefault();
      handleTruncate(prevStreet, prevLine.length - 1);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [street, preflopLine, streetLines, settingsOpen, pendingStreet, adminGateOpen, loading]);

  function confirmBoard(newCards: string[]) {
    setBoard((prev) => [...prev, ...newCards]);
    if (pendingStreet) setStreet(pendingStreet);
    setPendingStreet(null);
    setDismissedStreet(null);
    setJustPickedBoard(true);
  }

  const BOARD_LEN_BEFORE: Record<PostflopStreet, number> = { flop: 0, turn: 3, river: 4 };

  function retryBoard() {
    if (street === "preflop") return;
    const streetKey = street as PostflopStreet;
    setJustPickedBoard(false);
    setBoard((prev) => prev.slice(0, BOARD_LEN_BEFORE[streetKey]));
    setPendingStreet(streetKey);
  }

  function closeBoardPicker() {
    setDismissedStreet(pendingStreet);
    setPendingStreet(null);
  }

  function buildPositionPills(
    streetKey: Street,
    order: string[],
    line: LineStepWithMeta[],
    isCurrentStreet: boolean,
  ): (PillBarItem & DesktopSpotItemExtra)[] {
    return order.map((position) => {
      const idx = line.findIndex((s) => s.position === position);
      if (idx !== -1) {
        const step = line[idx]!;
        return {
          kind: "position",
          street: streetKey,
          position,
          state: "decided",
          actionLabel: bucketLabelFor(streetKey, step.bucket),
          bucket: step.bucket,
          geometricRatio: step.geometricRatio,
          lineIndex: idx,
          ...(step.options ? { options: step.options } : {}),
        };
      }
      if (isCurrentStreet && node?.position === position) {
        return { kind: "position", street: streetKey, position, state: "active" };
      }
      return {
        kind: "position",
        street: streetKey,
        position,
        state: "future",
        ...(streetKey === "preflop" && isCurrentStreet && canJumpTo(position) ? { jumpable: true } : {}),
      };
    });
  }

  const items: (PillBarItem & DesktopSpotItemExtra)[] = [...buildPositionPills("preflop", preflopOrder(), preflopLine, street === "preflop")];
  // 2巡目(オープナーがスクイーズ/3betに応答)対応。1周モデルの buildPositionPills は各ポジションを
  // 1回しか描かないため、2回目以降のアクション(オープナーのvs3bet応答=fold/call/4bet)を明示的に足す。
  // 標準ラインでは preflopLine に重複ポジションが無く、この追加は空になるので既存挙動は不変(GEO側も安全)。
  {
    const firstIdx = new Map<string, number>();
    preflopLine.forEach((s, i) => {
      if (!firstIdx.has(s.position)) firstIdx.set(s.position, i);
    });
    // 2巡目以降の「決定済み」ピル(例: オープナーの call-vs-3bet)。
    preflopLine.forEach((s, i) => {
      if (firstIdx.get(s.position) === i) return; // 1周目は標準ピルで描画済み
      items.push({
        kind: "position",
        street: "preflop",
        position: s.position,
        state: "decided",
        actionLabel: bucketLabelFor("preflop", s.bucket),
        bucket: s.bucket,
        geometricRatio: s.geometricRatio,
        lineIndex: i,
        ...(s.options ? { options: s.options } : {}),
      });
    });
    // アクティブな2巡目(オープナーが3betに応答する番)。node.position が既出=2巡目。
    if (street === "preflop" && node?.position && firstIdx.has(node.position)) {
      items.push({ kind: "position", street: "preflop", position: node.position, state: "active" });
    }
  }
  if (board.length >= 3) {
    items.push({ kind: "street", street: "flop", cards: board.slice(0, 3) });
    items.push(...buildPositionPills("flop", activePositions("flop"), streetLines.flop, street === "flop"));
  }
  if (board.length >= 4) {
    items.push({ kind: "street", street: "turn", cards: board.slice(3, 4) });
    items.push(...buildPositionPills("turn", activePositions("turn"), streetLines.turn, street === "turn"));
  }
  if (board.length >= 5) {
    items.push({ kind: "street", street: "river", cards: board.slice(4, 5) });
    items.push(...buildPositionPills("river", activePositions("river"), streetLines.river, street === "river"));
  }

  const noBoardData = !!node && node.position === null && justPickedBoard;

  const awaitingDismissedBoard =
    !!node &&
    node.position === null &&
    !pendingStreet &&
    !justPickedBoard &&
    dismissedStreet === nextStreetOf(street) &&
    nextStreetOf(street) !== null &&
    remainingActiveCount(street) >= 2;

  // 面を透かすには、透かした先に見えるものが要る。沈んだ色のベタ塗りの上ではガラスの
  // 透け感が全く読めないので、地に環境光のにじみを焼き込む(globals.cssの.geo-backdrop)。
  return (
    <div className="min-h-screen">
      <div className="max-w-3xl lg:max-w-none mx-auto">
        <Header
          widthClass="max-w-3xl lg:max-w-none"
          left={<HeaderLogo />}
          center={<TopNav items={SIDE_NAV_ITEMS} activeKey="database" />}
          right={
            <>
              <PremiumHeaderButton />
              <HeaderIconButton onClick={() => router.push("/")} ariaLabel="ホームへ戻る">
                <HamburgerIcon />
              </HeaderIconButton>
            </>
          }
        />
      </div>

      {/* PC(lg以上)は GTO Wizard の Study 画面と同じ構成: ヘッダー中央に横並びナビ、
          画面幅いっぱいのナビゲーション帯、その下に「左: レンジ表 / 右: アクションと手札の内訳」。
          モバイルは従来の1カラム + 下部フッターナビ。切り替えはCSSのブレークポイントだけで行う。 */}
      <div className="mx-auto flex w-full max-w-3xl lg:max-w-none lg:px-4">
        <main className="min-w-0 flex-1 px-4 pb-28 lg:px-0 lg:pb-12">
        {/* GEO(実際のプレイの集計)と GTO(GTO Wizard の解そのもの)の切り替え */}
        <SegmentedTabs
          className="mx-auto mb-1 mt-3 max-w-xs"
          ariaLabel="GEO・GTO"
          items={[
            { key: "geo", label: "GEO" },
            { key: "gto", label: "GTO" },
          ]}
          value={view}
          onChange={setView}
        />
        {view === "gto" ? (
          <div className="pt-3">
            <GtowExplorer key={gtoLink ? `${gtoLink.mode}|${gtoLink.stack}|${gtoLink.pa}` : "default"} initialMode={gtoLink?.mode} initialStack={gtoLink?.stack} initialPa={gtoLink?.pa} />
          </div>
        ) : (
        <>
        {/* GEO専用のツールバー(見出し+データ源トグル+設定+ポジションピル)。共通ヘッダーの
            `left`をこれが占有していたため他画面には必ずあるPoker ARTブランディングが
            欠けていたので、共通ヘッダーは他画面と同じ構成(ロゴ+ホームへ戻る)に戻し、
            この一式は他画面のTabHeaderと同じくスクロールする本文側へ移した。 */}
        <div className="hidden">
          <DesktopSpotBar
            items={items}
            settingsSummary={`${STACK_BUCKET_LABELS[stackBucket]} · ${BUBBLE_STAGE_LABELS[bubbleStage]} · ${playerCount ? `${playerCount}人` : "全人数"}${ratingActive ? ` · 偏差${ratingRange.min}-${ratingRange.max}` : ""}`}
            onOpenSettings={() => setSettingsOpen(true)}
            activeOptions={node?.position ? node.options : undefined}
            activeSampleSize={node?.position ? node.sampleSize : undefined}
            labelFor={(st, bucket) =>
              (st === "preflop" ? PREFLOP_DISPLAY_BUCKET_LABELS : (POSTFLOP_BUCKET_LABELS as Record<string, string>))[bucket] ?? bucket
            }
            onSelect={selectBucket}
            onTruncate={handleTruncate}
            onBranch={branchAt}
          />
        </div>

        <div className="pt-4">
          <div className="flex items-start gap-1">
            <GeoSeatCards
              lead={
                // GTO タブと同じ先頭の板。押すと詳細設定(スタック・段階・人数など)。上の設定の列は廃止(オーナー指示)。
                <button
                  type="button"
                  onClick={() => setSettingsOpen(true)}
                  aria-label="詳細設定を変更"
                  className="pressable flex shrink-0 flex-col justify-between rounded-lg bg-[#252528] px-2 py-1.5 text-left"
                >
                  <span className="flex items-center gap-1 text-[12px] font-bold text-[#cfcfcf]">
                    MTT {STACK_BUCKET_LABELS[stackBucket]}
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M6 9l6 6 6-6" />
                    </svg>
                  </span>
                  <span className="text-[11px] text-[#9a9a9a]">{BUBBLE_STAGE_LABELS[bubbleStage]}</span>
                  <span className="text-[11px] text-[#9a9a9a]">
                    {playerCount ? `${playerCount}人` : "全人数"}
                    {ratingActive ? `・偏差${ratingRange.min}-${ratingRange.max}` : ""}
                  </span>
                </button>
              }
              items={items}
              node={node}
              bucketLabels={bucketLabels}
              onSelect={selectBucket}
              onTruncate={handleTruncate}
              onJump={jumpTo}
            />
          </div>
        </div>

        {error && (
          <div className="rounded-2xl bg-crimson-500/10 ring-1 ring-crimson-500/30 px-4 py-3 mb-4 lg:mt-3">
            <p className="text-sm text-crimson-300">{error}</p>
            {/* 原因の技術詳細(種別・エンドポイント・HTTPステータス・所要ms)。そのまま共有できる。 */}
            {failure && <p className="mt-1 font-mono text-[10px] leading-snug text-crimson-300/70 break-all">{failure.detail}</p>}
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setPollTick((t) => t + 1)}
                className="glass-btn rounded-full bg-crimson-600 px-4 py-1.5 text-[12px] font-bold text-white pressable"
              >
                今すぐ再試行
              </button>
              <ReportErrorButton
                scope="geo"
                message={error}
                detail={failure?.detail ?? null}
                context={{ mode, street, stackBucket, bubbleStage, attempt: failure?.attempt ?? null }}
              />
            </div>
          </div>
        )}

        {/* サンプル数が少ない(n<5000)実測ノードの注意書き。レンジ表自体は表示するが、統計的に不十分な旨を明示する。 */}
        {node && !node.isGto && node.sampleSize > 0 && node.sampleSize < 5000 && (
          <div className="mt-1 flex items-start gap-2.5 rounded-2xl bg-surface shadow-e0 px-4 py-3">
            <Icon name="warning" className="mt-0.5 h-4 w-4 shrink-0 text-fg-2" />
            <p className="text-[12px] leading-snug text-fg-2">
              このノードはサンプル数が少なめです（n={node.sampleSize.toLocaleString()}）。レンジ表として不十分なため、参考程度にご覧ください。
            </p>
          </div>
        )}


        {/* GTO タブと同じ並び: 左に手の表、右に Overview / Actions / Hands など。読み込み中などは下の表示。 */}
        <div className="mt-3">
          {loading || solving ? (
            <div className="glass-panel rounded-2xl p-8 text-center text-sm text-fg-2">
              <div className="flex flex-col items-center justify-center gap-2">
                <Loader size="md" />
                <span className="font-mono">
                  {solving ? (
                    "GTOソルバーで計算中…(この局面の初回は数十秒かかります)"
                  ) : reconnecting ? (
                    `接続を再試行中…(${failure?.attempt ?? 1}回目)`
                  ) : requestStartedAt !== null ? (
                    // 長引いた場合だけ理由を伝える(通常はLoaderのアニメーションのみ)。
                    <ElapsedText startedAt={requestStartedAt} />
                  ) : null}
                  <span className="term-cursor ml-0.5 bg-fg-3" style={{ width: 4, height: 12, verticalAlign: "-2px" }} aria-hidden="true" />
                </span>
              </div>
              {/* 待たせている間も理由を隠さない。「ずっと再試行中」の原因がその場で読める。
                  上のエラーバナーに同じ内容が出ているときは重複させない。 */}
              {reconnecting && failure && !error && (
                <div className="mt-3 space-y-1 text-left">
                  <p className="text-[12px] leading-snug text-crimson-300">{failure.reason}</p>
                  <p className="font-mono text-[10px] leading-snug text-fg-3 break-all">{failure.detail}</p>
                </div>
              )}
            </div>
          ) : noBoardData ? (
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              className="glass-panel rounded-2xl p-6 text-center"
            >
              <p className="text-sm text-n-9 mb-3">この板面に一致する実測データがありません。別の板面をお試しください。</p>
              <motion.button
                whileTap={{ scale: 0.95 }}
                onClick={retryBoard}
                className="glass-btn pressable rounded-full bg-accent text-on-accent text-[12px] font-bold px-5 py-2.5"
              >
                板面を選び直す
              </motion.button>
            </motion.div>
          ) : awaitingDismissedBoard ? (
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              className="glass-panel rounded-2xl p-6 text-center"
            >
              <p className="text-sm text-n-9 mb-3">次のストリートに進むにはボードを選択してください。</p>
              <motion.button
                whileTap={{ scale: 0.95 }}
                onClick={() => {
                  setDismissedStreet(null);
                  setPendingStreet(nextStreetOf(street));
                }}
                className="glass-btn pressable rounded-full bg-accent text-on-accent text-[12px] font-bold px-5 py-2.5"
              >
                ボードを選択
              </motion.button>
            </motion.div>
          ) : node && matrix ? (
            <GeoSolutionPanels
              node={node}
              matrix={matrix}
              bucketLabels={bucketLabels}
              mergeOpenRaise={street === "preflop"}
              positions={preflopOrder()}
              opponents={opponents}
            />
          ) : null}
        </div>

        {/* その他: データベースの本体(レンジ)とは別の、プレイデータの研究への入口。 */}
        <section className="mt-10" aria-labelledby="geo-other-heading">
          <h2 id="geo-other-heading" className="mb-2 px-1 text-[12px] font-black tracking-[0.08em] text-fg-3">
            その他
          </h2>
          <Link
            href="/geo/research"
            className="glass-btn pressable flex items-center gap-3 rounded-2xl bg-surface px-4 py-3.5 shadow-e1"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.10] text-fg">
              <Icon name="graph-up" className="h-[18px] w-[18px]" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-black text-fg">データ研究</span>
              <span className="mt-0.5 block text-[11px] leading-snug text-fg-2">
                思考時間・優勝率・インマネ率・大きいポットの後など、プレイの傾向と相関を調べる
              </span>
            </span>
            <Icon name="chevron-right" className="h-4 w-4 shrink-0 text-fg-3" />
          </Link>
        </section>

        {/* バージョン表記(タップ→パスコード→管理者画面。GEOデータの閲覧/削除等)。
            ホーム画面フッターと同じターミナルプロンプト風の表記に揃えている。 */}
        <div className="mt-10 flex justify-center">
          <button
            onClick={() => setAdminGateOpen(true)}
            className="pressable cursor-pointer text-[11px] font-medium tracking-wide text-fg-3 transition-colors active:text-n-9"
          >
            <span className="text-fg-3">{"$ "}</span>
            poker-art --version {APP_VERSION} · © 2026 Poker ART{" "}
            <span className="whitespace-nowrap">· Powered by Runner Runner</span>
            <span className="term-cursor bg-fg-3" style={{ width: 4, height: 10, verticalAlign: "-1px" }} aria-hidden="true" />
          </button>
        </div>
        {adminNotice && <p className="mt-2 text-center text-[10px] text-fg-3">{adminNotice}</p>}
        </>
        )}
        </main>
      </div>

      <AnimatePresence>
        {adminGateOpen && (
          <PasscodeModal
            title="管理者パスコード"
            verify={async (code) => {
              const r = await checkAdminSession(code, adminToken);
              if (r.status === "notAdmin") {
                setAdminNotice(`このアカウントは管理者として登録されていません(ID: ${r.userId ?? "不明"})`);
                setAdminGateOpen(false);
                return false;
              }
              return r.status === "ok";
            }}
            onSuccess={(code) => {
              try {
                sessionStorage.setItem("adminPasscode", code);
              } catch {
                /* sessionStorage不可でも/admin側で再入力できる */
              }
              router.push("/admin");
            }}
            onClose={() => setAdminGateOpen(false)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {pendingStreet && postflopLock && (
          // ポストフロップ以降はインマネ20回で解放(オーナー確定)。ボードを選ぶ代わりに錠を出す。
          <motion.div
            key="postflop-lock"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[80] flex items-center justify-center overflow-y-auto bg-black/50 px-6 py-8"
            onClick={closeBoardPicker}
          >
            <div onClick={(e) => e.stopPropagation()} className="w-full max-w-[360px]">
              <GeoLockCard
                itmCount={postflopLock.itmCount}
                required={postflopLock.required}
                stage="postflop"
                onClose={closeBoardPicker}
              />
            </div>
          </motion.div>
        )}
        {pendingStreet && !postflopLock && (
          <BoardCardPicker
            cardsNeeded={pendingStreet === "flop" ? 3 : 1}
            usedCards={board}
            onClose={closeBoardPicker}
            onConfirm={confirmBoard}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {settingsOpen && (
          <GeoSettingsModal
            mode={mode}
            stackBucket={stackBucket}
            gtoStackBb={gtoStackBb}
            bubbleStage={bubbleStage}
            ratingRange={ratingRange}
            playerCount={playerCount}
            gtoPlayerCount={gtoPlayerCount}
            onChangeStackBucket={setStackBucket}
            onChangeGtoStackBb={setGtoStackBb}
            onChangeBubbleStage={setBubbleStage}
            onChangeRatingRange={setRatingRange}
            onChangePlayerCount={changePlayerCount}
            onChangeGtoPlayerCount={changeGtoPlayerCount}
            onClose={() => setSettingsOpen(false)}
          />
        )}
      </AnimatePresence>

      {/* 下部フッターナビはモバイル/タブレットのみ。lg以上はヘッダー中央の TopNav が担う。 */}
      <div className="lg:hidden">
        <Footer activeKey="database" items={SIDE_NAV_ITEMS} />
      </div>
    </div>
  );
}
