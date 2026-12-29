"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { AdSlot } from "@/components/AdSlot";
import { Icon } from "@/components/Icon";
import { PlayingCard } from "@/components/PlayingCard";
import { ClassificationBadge } from "@/components/review/ClassificationBadge";
import { HAIRLINE } from "@/components/review/ReviewReplayView";
import { Loader } from "@/components/ui/Loader";
import {
  CLASSIFICATION_META,
  DISPLAY_CLASSIFICATION_ORDER,
  displayCount,
  evLossColor,
  evLossText,
  type Classification,
} from "@/lib/classification";
import { SPRING_MOVE } from "@/lib/motion";
import type { ReviewPreview, TournamentReview } from "@/lib/reviewApi";
import { countGrades, stackLine, type StackPoint } from "@/lib/reviewSummary";
import { onTick } from "@/lib/ticker";
import { useCountUp } from "@/lib/useCountUp";

/**
 * 棋譜解析の「解析中 → まとめ → 開始」(オーナー指示 2026-12-29。chess.com の流れを Apple 風に)。
 *
 * 画面は切り替えず、1枚の画面がそのまま育つ:
 *  - 上のカード: 全ハンドの札が高速で流れる → GTOスコアに変わる
 *  - 真ん中: 流れに合わせてスタックの線が引かれる → 引き終わった線が残る
 *  - 下のボタン: 解析の進み具合がボタンの中を満たす → そのまま「棋譜解析を開始」になる
 *
 * 1周目(終わりのある動き)だけ速く流し、それより長く待つ間は共通の時計(毎秒8回)に落とす(発熱対策)。
 * 解析が先に終わったら残りを一気に流して、待たせない。
 */
const FAST_MS = 60;
/** 解析がすぐ終わっても、流れが見える最短の時間。 */
const MIN_MS = 1400;

/** ボタンの下(シートの下の余白)まで地の色で覆い、流れてきた一覧の端を見せない。 */
const EDGE = "env(safe-area-inset-bottom) + 20px";
const UNDER_BUTTON = { bottom: `calc(-1 * (${EDGE}))`, marginBottom: `calc(-1 * (${EDGE}))`, paddingBottom: `calc(${EDGE} + 12px)` };

const stagger = { hidden: {}, show: { transition: { staggerChildren: 0.06 } } };
const riseIn = { hidden: { opacity: 0, y: 24 }, show: { opacity: 1, y: 0, transition: SPRING_MOVE } };

/** 流している札の番号と、まとめを見せてよいか。 */
function useRun(total: number, ready: boolean): { at: number; done: boolean } {
  const reduced = useReducedMotion();
  // 再生から戻ってきたときなど、最初から結果があるなら流さない。
  const [done, setDone] = useState(ready);
  const [at, setAt] = useState(0);
  const pos = useRef(0);
  const started = useRef(0);
  const last = total - 1;
  const looping = !ready && at >= last;

  useEffect(() => {
    if (done) return;
    if (ready && (reduced || total === 0)) return setDone(true);
    if (total === 0) return;
    started.current ||= Date.now();
    const go = (n: number) => setAt((pos.current = n));
    if (reduced) {
      let n = 0;
      return onTick((_, tick) => void (tick > 0 && ++n % 8 === 0 && go(pos.current + 1)));
    }
    if (looping) return onTick((_, tick) => void (tick > 0 && go(pos.current + 1)));
    const timer = setInterval(() => {
      const rest = last - pos.current;
      if (rest > 0) go(pos.current + (ready ? Math.ceil(rest / 8) : 1));
      else if (Date.now() - started.current >= MIN_MS) setDone(true);
      else go(pos.current + 1);
    }, FAST_MS);
    return () => clearInterval(timer);
  }, [done, ready, reduced, total, last, looping]);

  return { at, done };
}

/** 札の束。いまのハンドの後ろに、通り過ぎた2ハンドの上端が見える。札は差し替えるだけで動かさない(`lib/cardMotion.ts`)。 */
function HandsRun({ preview, at }: { preview: ReviewPreview | null; at: number }) {
  const hands = preview?.hands ?? [];
  const index = hands.length > 0 ? at % hands.length : 0;
  const badge = preview?.badges[index];
  return (
    <div className="w-full" aria-hidden>
      <div className="flex h-7 items-center">
        <p className="text-[17px] font-bold tabular-nums tracking-[-0.02em] text-fg">{hands[index] ? `Hand #${hands[index].handNumber}` : "読み込み中"}</p>
        <span className="ml-auto">{badge && <ClassificationBadge classification={badge} size={26} />}</span>
      </div>
      <div className="relative mt-9">
        {[2, 1, 0].map((back) => {
          const hand = hands[index - back];
          if (back > 0 && !hand) return null;
          return (
            <div
              key={back}
              className={`grid origin-top grid-cols-[repeat(2,minmax(0,1fr))_6px_repeat(5,minmax(0,1fr))] gap-1.5 ${back > 0 ? "absolute inset-x-0 top-0" : "relative"}`}
              style={back > 0 ? { transform: `translateY(${back * -13}px) scale(${1 - back * 0.07})` } : undefined}
            >
              {[hand?.cards[0], hand?.cards[1], ...Array.from({ length: 5 }, (_, i) => hand?.board[i])].map((c, i) => (
                <div key={i} className={`relative aspect-[744/1039] ${i === 2 ? "col-start-4" : ""}`}>
                  {c ? <PlayingCard card={c} size="board" /> : back === 0 && <div className="h-full w-full rounded-md bg-n-4" />}
                  {/* 後ろの札は、札そのものを薄くせず、上から影を重ねて沈める。 */}
                  {c && back > 0 && <div className="absolute inset-0 rounded-md bg-ink" style={{ opacity: back * 0.32 }} />}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** スタックの推移。形は1回だけ描き、流れているあいだは左から見せる幅だけを変える。 */
const StackShape = memo(function StackShape({ line, area }: { line: string; area: string }) {
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full">
      <path d={area} fill="rgb(var(--accent) / 0.16)" />
      <path d={line} fill="none" stroke="rgb(var(--accent))" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
});

function StackGraph({ points, at, done }: { points: StackPoint[]; at: number; done: boolean }) {
  const g = useMemo(() => stackLine(points), [points]);
  const last = points.length - 1;
  const index = at % points.length;
  const shown = done || at >= last ? 100 : (at / last) * 100;
  const x = (i: number) => (i / last) * 100;
  return (
    <div className="mb-3 overflow-hidden rounded-[24px] glass-panel card-grid px-4 pb-4 pt-3.5 shadow-e1">
      <div className="flex items-baseline justify-between">
        <p className="text-[13px] font-semibold text-fg-2">スタック</p>
        <p className="text-[13px] font-bold tabular-nums text-fg">
          {done ? <span className="text-fg-2">最高 {g.max}BB</span> : `${points[index]!.stack}BB`}
        </p>
      </div>
      <div className="relative mt-5 h-[clamp(48px,8vh,76px)]" role="img" aria-label={`スタックの推移。最高${g.max}BB`}>
        <div className="absolute inset-0" style={{ clipPath: `inset(-4px ${100 - shown}% -4px 0)` }}>
          <StackShape line={g.line} area={g.area} />
        </div>
        {!done && <div className="absolute inset-y-0 w-px bg-fg/60" style={{ left: `${x(index)}%` }} />}
        {/* 流れを変えた手だけ、線の上に印を置く。 */}
        {points.map((p, i) =>
          (p.badge === "artistic" || p.badge === "blunder") && x(i) <= shown ? (
            <span key={i} className="absolute -translate-x-1/2 -translate-y-1/2" style={{ left: `${Math.min(98, Math.max(2, x(i)))}%`, top: `${g.y(p.stack)}%` }}>
              <ClassificationBadge classification={p.badge} size={16} />
            </span>
          ) : null,
        )}
      </div>
    </div>
  );
}

/** GTOスコアの輪(数え上げ)。 */
function ScoreRing({ score }: { score: number | null }) {
  const reduced = useReducedMotion();
  const animated = useCountUp(0, score ?? 0, 900, 0);
  const R = 54;
  const C = 2 * Math.PI * R;
  return (
    <div className="relative aspect-square w-[min(148px,37vw)] shrink-0">
      <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
        <circle cx="60" cy="60" r={R} fill="none" stroke="rgb(var(--n-4))" strokeWidth="10" />
        {score !== null && (
          <motion.circle
            cx="60"
            cy="60"
            r={R}
            fill="none"
            stroke="rgb(var(--accent))"
            strokeWidth="10"
            strokeLinecap="round"
            strokeDasharray={C}
            initial={{ strokeDashoffset: C }}
            animate={{ strokeDashoffset: C * (1 - score / 100) }}
            transition={reduced ? { duration: 0 } : { ...SPRING_MOVE, duration: 0.9 }}
          />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[46px] font-black leading-none tracking-[-0.05em] text-fg tabular-nums">
          {score === null ? "—" : reduced ? score : Math.round(animated)}
        </span>
        <span className="mt-1.5 text-[11px] font-semibold text-fg-2">GTOスコア</span>
      </div>
    </div>
  );
}

function Score({ data, counts }: { data: TournamentReview; counts: Record<Classification, number> }) {
  const [explain, setExplain] = useState(false);
  const loss = data.hands.reduce((s, h) => s + h.decisions.reduce((t, d) => t + (d.classification ? d.evCostBb ?? 0 : 0), 0), 0);
  const bad = counts.inaccuracy + counts.mistake + counts.blunder;
  const all = Object.values(counts).reduce((s, n) => s + n, 0);
  const row = "flex w-full items-baseline justify-between whitespace-nowrap py-2.5 text-[13px]";
  return (
    <motion.div className="w-full" initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} transition={SPRING_MOVE}>
      <div className="flex items-center gap-4">
        <ScoreRing score={data.gtoAccuracy} />
        <div className="min-w-0 flex-1 [&>*+*]:border-t-[0.5px] [&>*]:border-line">
          <button type="button" onClick={() => setExplain((v) => !v)} aria-expanded={explain} className={`pressable ${row}`}>
            <span className="font-medium text-fg-2 underline decoration-dotted underline-offset-4">正確度</span>
            <span className="text-[17px] font-bold tabular-nums text-fg">{all > 0 ? `${Math.round(((all - bad) / all) * 100)}%` : "—"}</span>
          </button>
          <div className={row}>
            <span className="font-medium text-fg-2">EVロス</span>
            <span className="font-bold tabular-nums" style={{ color: evLossColor(loss) }}>
              {evLossText(loss)}BB
            </span>
          </div>
          <div className={row}>
            <span className="font-medium text-fg-2">解析</span>
            <span className="font-bold tabular-nums text-fg">
              {data.classifiedDecisions}
              <span className="text-fg-3">/{data.totalDecisions}手</span>
            </span>
          </div>
        </div>
      </div>
      {explain && <p className="mt-3 text-[12px] leading-relaxed text-fg-2">正確度は、解析した手のうち、緩手・悪手・大悪手ではなかった手の割合。</p>}
      {data.solving && (
        <p className="mt-3 flex items-center gap-1.5 text-[12px] font-medium text-fg-2">
          <Loader size="sm" />
          ソルバー解析中… 結果は自動で反映されます
        </p>
      )}
    </motion.div>
  );
}

export function ReviewReport({
  preview,
  data,
  canStart,
  onStart,
}: {
  /** 待っている間に届く、全ハンドの札とバッジ。 */
  preview: ReviewPreview | null;
  /** 解析の結果。まだなら null。 */
  data: TournamentReview | null;
  canStart: boolean;
  onStart: () => void;
}) {
  const total = preview?.hands.length ?? 0;
  const { at, done: ran } = useRun(total, data !== null);
  const done = ran && data !== null;
  const counts = useMemo(
    () => countGrades(data && done ? data.hands.flatMap((h) => h.decisions.map((d) => d.classification)) : preview?.counts ?? {}),
    [data, done, preview],
  );
  const points = useMemo<StackPoint[]>(() => {
    if (preview && preview.hands.length > 0) {
      return preview.hands.every((h) => h.stack !== undefined) ? preview.hands.map((h, i) => ({ stack: h.stack!, badge: preview.badges[i] ?? null })) : [];
    }
    return [];
  }, [preview]);
  const finished = preview ? Object.keys(preview.badges).length : 0;
  const progress = total > 0 ? (data ? 1 : finished / total) : 0;
  const listed = DISPLAY_CLASSIFICATION_ORDER.map((c) => ({ c, n: displayCount(counts, c) }));
  const most = Math.max(1, ...listed.map((x) => x.n));

  return (
    // シートの見出しより下をちょうど埋め、解析中も終わったあとも、下のボタンを同じ場所に置く。
    <div className="flex min-h-[calc(100dvh-164px-env(safe-area-inset-bottom))] flex-col">
      <div className="mb-3 flex min-h-[180px] items-center overflow-hidden rounded-[28px] glass-panel card-stone px-5 py-4 shadow-e3">
        {done ? <Score data={data} counts={counts} /> : <HandsRun preview={preview} at={at} />}
      </div>

      {points.length > 1 && <StackGraph points={points} at={at} done={done} />}

      {!done ? (
        <div className="mb-3 grid grid-cols-4 gap-y-3 rounded-[24px] glass-panel px-4 py-3 shadow-e1" aria-hidden>
          {listed.map(({ c, n }) => (
            <span key={c} className="flex items-center justify-center gap-2">
              <ClassificationBadge classification={c} size={22} />
              <span className={`w-7 text-[15px] font-bold tabular-nums ${n > 0 ? "text-fg" : "text-fg-faint"}`}>{n}</span>
            </span>
          ))}
        </div>
      ) : (
        <motion.div variants={stagger} initial="hidden" animate="show">
          <motion.div variants={riseIn} className="mb-3 overflow-hidden rounded-[24px] glass-panel shadow-e1">
            {listed.some((x) => x.n > 0) ? (
              listed
                .filter((x) => x.n > 0)
                .map(({ c, n }, i) => (
                  <div key={c} className="flex items-center gap-3 px-4 py-3" style={i > 0 ? { borderTop: `0.5px solid ${HAIRLINE}` } : undefined}>
                    <ClassificationBadge classification={c} size={22} />
                    <span className="w-[74px] shrink-0 text-[13px] font-semibold" style={{ color: CLASSIFICATION_META[c].color }}>
                      {CLASSIFICATION_META[c].label}
                    </span>
                    <div className="h-[8px] flex-1 overflow-hidden rounded-full bg-white/[0.06]">
                      <motion.div
                        className="h-full rounded-full"
                        style={{ background: CLASSIFICATION_META[c].color, originX: 0 }}
                        initial={{ scaleX: 0 }}
                        animate={{ scaleX: n / most }}
                        transition={{ ...SPRING_MOVE, duration: 0.7, delay: 0.1 + i * 0.05 }}
                      />
                    </div>
                    <span className="w-7 shrink-0 text-right text-[15px] font-bold tabular-nums text-fg">{n}</span>
                  </div>
                ))
            ) : (
              <p className="px-4 py-5 text-center text-[13px] font-medium text-fg-3">解析対象のスポットがありませんでした。</p>
            )}
          </motion.div>
          {/* 広告枠。有料プラン加入者には出ない。 */}
          <motion.div variants={riseIn} className="mb-3">
            <AdSlot placement="reviewScore" />
          </motion.div>
        </motion.div>
      )}

      {/* 進み具合が満ちて、そのまま開始のボタンになる。スクロールせずに押せるよう下に固定する。 */}
      <div className="sticky z-10 -mx-4 mt-auto bg-gradient-to-t from-ink from-60% to-transparent px-4 pt-6" style={UNDER_BUTTON}>
        <button
          type="button"
          onClick={onStart}
          disabled={!done || !canStart}
          className={`glass-btn pressable-lg flex h-[52px] w-full items-center justify-center gap-2 overflow-hidden rounded-full text-[17px] font-semibold ${
            done ? "bg-accent text-on-accent shadow-glow disabled:opacity-40" : "bg-surface-3 text-fg"
          }`}
        >
          {done ? (
            <>
              <Icon name="play" className="h-4 w-4" />
              棋譜解析を開始
            </>
          ) : (
            <>
              <span
                aria-hidden
                className="absolute inset-0 origin-left bg-accent/35 transition-transform duration-300 ease-out"
                style={{ transform: `scaleX(${progress})` }}
              />
              <span className="relative tabular-nums" role="status">
                {total > 0 ? `解析中 ${data ? total : finished}/${total}` : "解析中"}
              </span>
            </>
          )}
        </button>
        {done && !canStart && <p className="py-5 text-center text-[13px] font-medium text-fg-3">再生できるハンドがありません。</p>}
      </div>
    </div>
  );
}
