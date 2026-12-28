"use client";

import { useKeptState } from "@/lib/keptState";
import { Sheet, SheetBody } from "@/components/ui/Modal";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, PresenceContext, useIsPresent, useReducedMotion } from "framer-motion";
import { SPRING_MOVE, SPRING_SHEET } from "@/lib/motion";
import {
  fetchTournamentReview,
  type ReviewPreview,
  type ReviewQuotaInfo,
  type TournamentReview,
} from "@/lib/reviewApi";
import { useSubscriptionStatus } from "@/lib/subscription";
import { ReviewPaywall } from "@/components/review/ReviewPaywall";
import {
  CLASSIFICATION_META,
  CLASSIFICATION_ORDER,
  DISPLAY_CLASSIFICATION_ORDER,
  displayCount,
  type Classification,
} from "@/lib/classification";
import { ClassificationBadge } from "@/components/review/ClassificationBadge";
import { evLossColor, evLossText } from "@/lib/classification";
import { ReviewReplayView, HAIRLINE, SHEET_BG } from "@/components/review/ReviewReplayView";
import { HandsPreview } from "@/components/review/HandsPreview";
import { buildTournamentReplay } from "@/lib/replay";
import { useCountUp } from "@/lib/useCountUp";
import { AdSlot } from "@/components/AdSlot";

/**
 * トーナメント棋譜解析。Appleネイティブ(iOS HIG)風のデザイン言語で構成する:
 *  - 総括: グラバー付きのシート(systemGroupedBackground)+ラージタイトル+白のインセット
 *    グループカード。GTOスコアはリングゲージ+カウントアップで演出。
 *  - 再生: `ReviewReplayView`(chess.com と同じ配置: 評価カードが上、卓が中央、手の一覧が下)。
 * アニメーションはスプリング+スタッガー(ease-out系)で統一し、reduced-motion時は簡略化する。
 * 画面遷移ではなくモーダルで開く(確定仕様)。呼び出し側で AnimatePresence によりマウント制御。
 */

/** スタッガー入場(親)。 */
const stagger = { hidden: {}, show: { transition: { staggerChildren: 0.06, delayChildren: 0.1 } } };
/** 各セクションのライズイン。 */
const riseIn = {
  hidden: { opacity: 0, y: 32, scale: 0.96 },
  show: { opacity: 1, y: 0, scale: 1, transition: SPRING_MOVE },
};
/** 比率バーの伸び(行き過ぎない、Apple 標準の移動スプリング)。 */
const barSpring = (i: number) => ({ ...SPRING_MOVE, duration: 0.8, delay: 0.35 + i * 0.06 });

/** GTOスコアのリングゲージ(カウントアップ+ゴールドのアーク)。 */
function ScoreRing({ score }: { score: number | null }) {
  const reduced = useReducedMotion();
  const animated = useCountUp(0, score ?? 0, 1100, 250);
  const shown = score === null ? null : reduced ? score : Math.round(animated);
  const R = 54;
  const C = 2 * Math.PI * R;
  const frac = (score ?? 0) / 100;
  return (
    <div className="relative h-[156px] w-[156px] shrink-0">
      {/* リングの背後の発光(静止)。スコアが高いほど強く光る。 */}
      <div
        aria-hidden
        className="pointer-events-none absolute -inset-6 rounded-full"
        style={{ background: `radial-gradient(closest-side, rgb(var(--accent) / ${0.12 + frac * 0.3}), transparent 75%)` }}
      />
      <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
        <circle cx="60" cy="60" r={R} fill="none" stroke="rgb(var(--n-4))" strokeWidth="11" />
        {score !== null && (
          <motion.circle
            cx="60"
            cy="60"
            r={R}
            fill="none"
            stroke="url(#gto-ring-grad)"
            strokeWidth="11"
            strokeLinecap="round"
            strokeDasharray={C}
            initial={{ strokeDashoffset: C }}
            animate={{ strokeDashoffset: C * (1 - frac) }}
            transition={reduced ? { duration: 0 } : { ...SPRING_MOVE, duration: 1.3, delay: 0.3 }}
          />
        )}
        <defs>
          <linearGradient id="gto-ring-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#5FD3DC" />
            <stop offset="100%" stopColor="#00939E" />
          </linearGradient>
        </defs>
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[48px] font-black leading-none tracking-[-0.05em] text-fg tabular-nums">
          {shown === null ? "—" : shown}
        </span>
        <span className="mt-1.5 text-[10px] font-black uppercase tracking-[0.2em] text-fg-3">GTOスコア</span>
      </div>
    </div>
  );
}

import { ReportErrorButton } from "../ReportErrorButton";
import { Icon } from "../Icon";
import { Loader } from "../ui/Loader";

export function TournamentReviewModal({
  tournamentId,
  accessToken,
  onClose,
  initialHandId,
}: {
  tournamentId: string;
  accessToken: string | undefined;
  onClose: () => void;
  /** ヒストリーのハンド行から開いたとき、そのハンドの頭から再生を始める。 */
  initialHandId?: string | null;
}) {
  // 閉じ始めたら(退場アニメーション中)、全画面の膜にタップを通す。退場が何かの理由で終わらなくても、
  // 透明な膜が下の画面の操作を塞がないようにする。
  const present = useIsPresent();
  const backdropStyle = present ? undefined : { pointerEvents: "none" as const };

  const [data, setData] = useState<TournamentReview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // 無料枠超過(402)時のペイウォール情報。
  /** まだ1ハンド分しか届いていない(残りのハンドを取っている途中)。 */
  const [partial, setPartial] = useState(false);
  /** 解析を待っている間に見せる、全ハンドの札とバッジ。 */
  const [preview, setPreview] = useState<ReviewPreview | null>(null);
  const [quota, setQuota] = useState<ReviewQuotaInfo | null>(null);
  const [view, setView] = useState<"detail" | "replay">("detail");
  // いま見ている手。裏に回している間にページが捨てられても、同じ手から続ける。
  const [keptAt, setKeptAt] = useKeptState<{ handId: string; offset: number } | null>(`review.at:${tournamentId}`, null);
  const [resumeAt] = useState(keptAt);
  const openHandId = resumeAt?.handId ?? initialHandId;
  // ログイン情報は約1時間ごとに新しくなる。そのたびに解析を取り直して、見ている画面を消さない。
  const token = useRef(accessToken);
  token.current = accessToken;
  const signedIn = Boolean(accessToken);
  const [stepIndex, setStepIndex] = useState(0);
  const pollTries = useRef(0);

  // サブスク状態(残り無料枠・加入バッジ表示用)。
  const { status: subStatus, reload: reloadSubStatus } = useSubscriptionStatus(accessToken);
  // クーポン適用などで解析が開放されたときに、詳細解析の取得をやり直すためのトリガー。
  const [retryToken, setRetryToken] = useState(0);
  // App Store配布のiOSアプリ内かどうか。サーバー側(reviewApi.ts)もUser-Agentから同じ判定を
  // 行い、iOSアプリではサブスク加入者でも無料枠バイパスを適用しない(Apple審査ガイドライン
  // 3.1.1対応)。表示側もこれに合わせて「使い放題」バッジを出さないようにする(実際は
  // 使い放題ではないのに出すと矛盾するため)。

  // 解析の取得。履歴のハンドから開いたら、まずそのハンドだけを解析してすぐ見せ、残りは見ている間に取る。
  useEffect(() => {
    if (!tournamentId) return;
    const accessToken = token.current;
    if (!signedIn || !accessToken) {
      setLoading(false);
      setError("ログインが必要です。");
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setQuota(null);
    setPartial(false);
    setPreview(null);
    void (async () => {
      let shown = false;
      for (const only of openHandId ? [true, false] : [false]) {
        const res = await fetchTournamentReview(
          tournamentId,
          accessToken,
          openHandId,
          only,
          only ? undefined : (p) => !cancelled && setPreview(p),
        ).catch(() => ({ status: "error" as const }));
        if (cancelled) return;
        if (res.status === "ok" && !(only && res.data.hands.length === 0)) {
          // 新しいサーバーが出る前は、1ハンドだけの依頼にも全ハンドが返る。そのときは2回目を頼まない。
          const whole = !only || res.data.hands.length > 1;
          setPartial(!whole);
          setData(res.data);
          shown = true;
          setLoading(false);
          if (whole) return;
        } else if (res.status === "quota") {
          setQuota(res.info);
          setLoading(false);
          return;
        } else if (!only) {
          // 1ハンドはもう見えているなら、そのまま見せておく。
          if (!shown) setError("このトーナメントの解析を取得できませんでした。");
          setPartial(false);
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tournamentId, signedIn, retryToken, openHandId]);

  // ソルバー解析が未完了の間は約5秒間隔でポーリングし、「解析中…」をあとから埋める(最大5分)。
  useEffect(() => {
    if (!data?.solving || partial || !accessToken) return;
    const timer = setInterval(() => {
      pollTries.current += 1;
      if (pollTries.current > 60) {
        clearInterval(timer);
        return;
      }
      fetchTournamentReview(tournamentId, accessToken, openHandId)
        .then((res) => {
          if (res.status === "ok") setData(res.data);
        })
        .catch(() => undefined); // 一時的な失敗は、次の回で取り直す。
    }, 5000);
    return () => clearInterval(timer);
  }, [data?.solving, partial, accessToken, tournamentId, openHandId]);

  const heroUserId = data?.hands[0]?.heroUserId ?? "";
  const replay = useMemo(
    () => (data && heroUserId ? buildTournamentReplay(data.hands, heroUserId) : null),
    [data, heroUserId]
  );

  // ヒストリーのハンドから開いたら、総括を挟まず、そのハンドの解析をすぐ見せる(オーナー指示 2026-12-23)。開いたときの1回だけ。
  const jumped = useRef(false);
  useEffect(() => {
    const start = openHandId ? replay?.handStartIndices[openHandId] : undefined;
    if (jumped.current || start === undefined) return;
    jumped.current = true;
    if (resumeAt) {
      setStepIndex(start + resumeAt.offset);
      setView("replay");
      return;
    }
    // 一覧に出ていたバッジ(「!!」があればそれ、無ければいちばん悪いもの)が付いた場面を開く。
    const graded = (data?.hands.find((h) => h.handId === initialHandId)?.decisions ?? []).filter((d) => d.classification !== null);
    const rank = (d: (typeof graded)[number]) => (d.classification === "artistic" ? 99 : CLASSIFICATION_ORDER.indexOf(d.classification!));
    const shown = graded.length > 0 ? graded.reduce((x, y) => (rank(y) > rank(x) ? y : x)) : null;
    setStepIndex((shown && replay?.stepIndexByDecision[`${initialHandId}:${shown.sequenceNumber}`]) ?? start);
    setView("replay");
  }, [replay, initialHandId, openHandId, resumeAt, data]);

  // 総括: 分類カウント / 総ロスEV。
  const summary = useMemo(() => {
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
    let totalEvLoss = 0;
    for (const h of data?.hands ?? []) {
      for (const d of h.decisions) {
        if (!d.classification) continue;
        counts[d.classification] += 1;
        totalEvLoss += d.evCostBb ?? 0;
      }
    }
    return { counts, totalEvLoss };
  }, [data]);

  const steps = replay?.steps ?? [];

  // 残りのハンドが届いて一覧が長くなっても、見ている手はそのまま。描く前に、同じ手の新しい番号へ直す。
  const [placedIn, setPlacedIn] = useState(replay);
  if (replay !== placedIn) {
    const at = placedIn?.steps[stepIndex];
    const start = at && placedIn ? placedIn.handStartIndices[at.handId] : undefined;
    const next = at ? replay?.handStartIndices[at.handId] : undefined;
    setPlacedIn(replay);
    if (start !== undefined && next !== undefined) setStepIndex(next + stepIndex - start);
  }

  useEffect(() => {
    if (!data || !replay) return;
    const at = view === "replay" ? replay.steps[stepIndex] : undefined;
    if (at) setKeptAt({ handId: at.handId, offset: stepIndex - (replay.handStartIndices[at.handId] ?? stepIndex) });
    else if (jumped.current || !resumeAt) setKeptAt(null);
  }, [data, replay, view, stepIndex, resumeAt, setKeptAt]);

  const goTo = useCallback(
    (idx: number) => setStepIndex(Math.max(0, Math.min(steps.length - 1, idx))),
    [steps.length]
  );

  // 再生中はキーボードの←→でも操作できる。
  useEffect(() => {
    if (view !== "replay") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") goTo(stepIndex - 1);
      if (e.key === "ArrowRight") goTo(stepIndex + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view, stepIndex, goTo]);

  // ================= 再生ビュー(全画面。chess.com と同じ配置: 解説が上・手の一覧が下) =================
  if (view === "replay" && data && replay && steps[stepIndex]) {
    // 再生画面は、モーダルの AnimatePresence の退場待ちから切り離す。卓(PokerTable)のディーラーボタンの
    // layout アニメーションなどが退場待ちに登録されたまま残り、総括へ戻ってモーダルを閉じても退場が終わらず、
    // 透明な全画面の膜が残ってヒストリー画面をフリーズさせていた。この画面はモーダルの中で総括と
    // 入れ替わるだけで、モーダルと一緒に退場アニメーションする必要は無い。
    return (
      <PresenceContext.Provider value={null}>
        <ReviewReplayView
          tournamentId={tournamentId}
          hands={data.hands}
          replay={replay}
          heroUserId={heroUserId}
          stepIndex={stepIndex}
          goTo={goTo}
          onBack={() => setView("detail")}
          accessToken={accessToken}
        />
      </PresenceContext.Provider>
    );
  }

  // ================= 局後検討: 総括ビュー(iOSシート) =================
  const shownClasses = DISPLAY_CLASSIFICATION_ORDER.map((c) => ({ c, n: displayCount(summary.counts, c) })).filter(
    (x) => x.n > 0
  );
  const maxClassCount = Math.max(1, ...shownClasses.map((x) => x.n));

  return (
    <Sheet size="large" onClose={onClose} label="棋譜解析" z="z-[70]">
      <SheetBody className="px-4 pb-[calc(env(safe-area-inset-bottom)+20px)]">

        {/* ラージタイトル行 */}
        <div className="mt-2 mb-4 flex items-start gap-2">
          <motion.button
            whileTap={{ scale: 0.9 }}
            onClick={onClose}
            className="glass-btn mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.05] text-n-9"
            aria-label="結果画面へ戻る"
          >
            <Icon name="chevron-left" className="h-4 w-4" />
          </motion.button>
          <div className="min-w-0">
            <h2 className="text-[34px] font-black leading-[1.05] tracking-[-0.04em] text-fg">局後検討</h2>
            <div className="mt-1 flex items-center gap-1.5">
              <p className="text-[13px] font-medium text-fg-2">総括レポート</p>
              {subStatus?.active ? (
                <span className="rounded-full bg-fg px-2 py-[2px] text-[10px] font-bold text-ink">
                  {subStatus.status === "referral" ? "招待特典で使い放題" : "使い放題"}
                </span>
              ) : subStatus && !quota ? (
                <span className="rounded-full bg-white/[0.05] px-2 py-[2px] text-[10px] font-semibold text-fg-2 tabular-nums">
                  残り無料 {subStatus.reviewsRemaining}回
                </span>
              ) : null}
            </div>
          </div>
          <motion.button
            whileTap={{ scale: 0.9 }}
            onClick={onClose}
            className="glass-btn ml-auto mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.05] text-n-9"
            aria-label="閉じる"
          >
            <Icon name="close" className="h-3.5 w-3.5" />
          </motion.button>
        </div>

        {(loading || partial) && preview && preview.hands.length > 0 ? (
          <HandsPreview preview={preview} />
        ) : loading || partial ? (
          <div className="flex items-center justify-center gap-2.5 rounded-[20px] bg-surface p-10 text-[14px] font-medium text-fg-2 shadow-e1">
            <Loader size="sm" />
            全ハンドを解析中…
          </div>
        ) : error ? (
          <div className="rounded-[20px] bg-crimson-500/10 px-4 py-3.5">
            <p className="text-[14px] font-medium text-crimson-300">{error}</p>
            <ReportErrorButton scope="review:tournament" message={error} className="mt-2" />
          </div>
        ) : quota ? (
          <ReviewPaywall
            tournamentId={tournamentId}
            accessToken={accessToken}
            nextFreeAt={quota.nextFreeAt}
            onClose={onClose}
            onUnlocked={() => {
              setQuota(null);
              setRetryToken((n) => n + 1);
              void reloadSubStatus();
            }}
          />
        ) : data ? (
          <motion.div variants={stagger} initial="hidden" animate="show">
            {/* ヒーローカード: リングゲージ + メトリクス */}
            <motion.div
              variants={riseIn}
              className="mb-3 glass-panel card-stone relative overflow-hidden rounded-[28px] p-5 shadow-e3"
            >
              <div className="flex items-center gap-5">
                <ScoreRing score={data.gtoAccuracy} />
                <div className="min-w-0 flex-1">
                  <div className="pb-3" style={{ borderBottom: `0.5px solid ${HAIRLINE}` }}>
                    <p className="text-[11px] font-semibold text-fg-2">EVロス</p>
                    <p className="text-[30px] font-black leading-tight tracking-[-0.04em] tabular-nums" style={{ color: evLossColor(summary.totalEvLoss) }}>
                      {evLossText(summary.totalEvLoss)}
                      <span className="ml-0.5 text-[13px] font-semibold">BB</span>
                    </p>
                  </div>
                  <div className="pt-3">
                    <p className="text-[11px] font-semibold text-fg-2">解析済み</p>
                    <p className="text-[17px] font-bold leading-tight text-fg tabular-nums">
                      {data.classifiedDecisions}
                      <span className="text-fg-3">/{data.totalDecisions}</span>
                      <span className="ml-1.5 text-[12px] font-semibold text-fg-3">全{data.hands.length}ハンド</span>
                    </p>
                  </div>
                </div>
              </div>
              {data.solving && (
                <p className="mt-3 flex items-center gap-1.5 text-[12px] font-medium text-fg-2">
                  <Loader size="sm" />
                  ソルバー解析中… 結果は自動で反映されます
                </p>
              )}
            </motion.div>

            {/* 広告枠。GTOスコアを見終えて下の内訳へ進む境目に置く(スコアの数字と内訳の間に挟んで
                読み筋を断ち切らない位置)。広告ユニット未作成・有料プラン加入者には出ない。 */}
            <motion.div variants={riseIn} className="mb-3">
              <AdSlot placement="reviewScore" />
            </motion.div>

            {/* 分類リスト(iOSインセットグループ+比率バー)。発生した評価のみ表示。 */}
            <motion.div variants={riseIn} className="mb-3 overflow-hidden rounded-[24px] glass-panel shadow-e1">
              {shownClasses.length > 0 ? (
                shownClasses.map(({ c, n }, i) => (
                  <div
                    key={c}
                    className="flex items-center gap-3 px-4 py-3"
                    style={i > 0 ? { borderTop: `0.5px solid ${HAIRLINE}` } : undefined}
                  >
                    <ClassificationBadge classification={c} size={22} />
                    <span className="w-[74px] shrink-0 text-[13px] font-semibold" style={{ color: CLASSIFICATION_META[c].color }}>
                      {CLASSIFICATION_META[c].label}
                    </span>
                    <div className="h-[8px] flex-1 overflow-hidden rounded-full bg-white/[0.06]">
                      <motion.div
                        className="h-full rounded-full"
                        style={{ background: CLASSIFICATION_META[c].color, originX: 0 }}
                        initial={{ scaleX: 0 }}
                        animate={{ scaleX: n / maxClassCount }}
                        transition={barSpring(i)}
                      />
                    </div>
                    <span className="w-7 shrink-0 text-right text-[15px] font-bold text-fg tabular-nums">{n}</span>
                  </div>
                ))
              ) : (
                <p className="px-4 py-5 text-center text-[13px] font-medium text-fg-3">解析対象のスポットがありませんでした。</p>
              )}
            </motion.div>

            {/* 棋譜解析を開始(iOS Filled Button)。スクロールせずに押せるよう画面下に固定。 */}
            <motion.div
              variants={riseIn}
              className="sticky bottom-0 z-10 -mx-1 px-1 pt-3"
              style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}
            >
              <motion.button
                whileTap={{ scale: 0.97 }}
                onClick={() => {
                  // ヒストリーのハンド行から開いたなら、そのハンドの頭から(解析対象外で無ければ)。
                  const start = initialHandId ? replay?.handStartIndices[initialHandId] : undefined;
                  setStepIndex(start ?? 0);
                  setView("replay");
                }}
                disabled={steps.length === 0}
                className="glass-btn flex h-[52px] w-full items-center justify-center gap-2 rounded-[16px] bg-accent text-[17px] font-semibold text-on-accent shadow-glow disabled:opacity-40"
              >
                <Icon name="play" className="h-4 w-4" />
                棋譜解析を開始
              </motion.button>
              {steps.length === 0 && (
                <p className="py-5 text-center text-[13px] font-medium text-fg-3">再生できるハンドがありません。</p>
              )}
            </motion.div>
          </motion.div>
        ) : null}
      </SheetBody>
    </Sheet>
  );
}
