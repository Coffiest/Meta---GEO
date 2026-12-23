"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { FADE, SPRING_MOVE } from "@/lib/motion";
import { useI18n } from "@/lib/i18n";
import { LoaderBlock } from "./ui/Loader";
import { GAME_TYPE_LABEL, type TournamentHistoryPoint } from "./RRRatingCard";

const H = 148;
const PAD_TOP = 14;
const PAD_BOTTOM = 24;
const PAD_LEFT = 6;
/** 右端の目盛りの数字(4桁)の幅。 */
const AXIS_W = 40;
/** これより点が多いと、点どうしがくっついて線が見えないので、最新の点だけを出す。 */
const MAX_DOTS = 24;

interface Point {
  value: number;
  diff: number | null;
  source: TournamentHistoryPoint;
}

/** 目盛りを2〜4本に収める、きりのよい間隔(10 / 20 / 25 / 50 / 100…)。 */
function tickStep(span: number): number {
  for (const step of [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000]) if (span / step <= 3) return step;
  return 2000;
}

/**
 * レートの推移(chess.com と同じ単位)。Apple の「株価」と同じ作り:
 * いまの値を大きく出し、下に折れ線。指でなぞると、上の数字がそのトーナメントのときの値に変わる。
 * レートを入れる前のトーナメント(ratingAfter が無い)は飛ばす。
 */
export function RatingHistory({ history, onViewHistory }: { history: TournamentHistoryPoint[] | null; onViewHistory: () => void }) {
  const { t } = useI18n();
  const reduce = useReducedMotion();
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);

  const points = useMemo<Point[]>(() => {
    const rated = (history ?? []).filter((h) => typeof h.ratingAfter === "number");
    return rated.map((h, i) => ({
      value: h.ratingAfter!,
      diff: i === 0 ? null : h.ratingAfter! - rated[i - 1]!.ratingAfter!,
      source: h,
    }));
  }, [history]);

  // 実寸で描く(引き伸ばすと点が楕円になり、線の太さも縦横で変わる)。
  const ready = points.length > 0;
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ready]);

  if (history === null) return <LoaderBlock size="md" label="レートを読み込み中" style={{ height: H + 64 }} className="" />;

  const last = points.length - 1;
  const shown = picked == null ? last : Math.min(picked, last);
  const cur = points[shown];
  const total = ready ? points[last]!.value - points[0]!.value : 0;
  const diff = picked == null ? total : (cur?.diff ?? 0);

  const values = points.map((p) => p.value);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const step = tickStep(Math.max(hi - lo, 20));
  const min = Math.floor((lo - step * 0.2) / step) * step;
  const max = Math.ceil((hi + step * 0.2) / step) * step;
  const plotR = Math.max(width - AXIS_W, 1);
  const plotB = H - PAD_BOTTOM;
  const x = (i: number) => (last === 0 ? (PAD_LEFT + plotR) / 2 : PAD_LEFT + (i / last) * (plotR - PAD_LEFT - 8));
  const y = (v: number) => plotB - ((v - min) / (max - min || 1)) * (plotB - PAD_TOP);
  const ticks: number[] = [];
  for (let v = min; v <= max; v += step) ticks.push(v);
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  const area = ready ? `${line} L${x(last).toFixed(1)},${plotB} L${x(0).toFixed(1)},${plotB} Z` : "";

  const pick = (clientX: number) => {
    const el = boxRef.current;
    if (!el || last <= 0) return;
    const px = clientX - el.getBoundingClientRect().left;
    setPicked(Math.max(0, Math.min(last, Math.round(((px - PAD_LEFT) / (plotR - PAD_LEFT - 8)) * last))));
  };

  const day = (iso: string) => {
    const d = new Date(iso);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  };
  const caption =
    picked != null && cur
      ? [
          day(cur.source.finishedAt),
          GAME_TYPE_LABEL[cur.source.gameType] ?? cur.source.gameType,
          cur.source.finishPosition != null ? `${cur.source.finishPosition}位` : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : `直近${points.length}トーナメント`;

  return (
    <section aria-label="レートの推移">
      <div className="flex items-center justify-between">
        <h3 className="text-[15px] font-bold tracking-[-0.01em] text-fg">
          {t("result.rating")}
          <span className="term-cursor ml-0.5 bg-fg-3" style={{ width: 4, height: 14, verticalAlign: "-2px" }} aria-hidden="true" />
        </h3>
        <button type="button" onClick={onViewHistory} className="pressable -my-2 py-2 pl-3 text-[13px] font-bold text-accent">
          もっと見る
        </button>
      </div>

      {!ready ? (
        <p className="py-10 text-center text-[13px] text-fg-2">トーナメントに参加すると、ここにレートの推移が出ます。</p>
      ) : (
        <>
          <div className="mt-1 flex items-baseline gap-2" aria-live="off">
            <span className="text-[34px] font-black leading-none tracking-[-0.03em] tabular-nums text-fg">{cur!.value}</span>
            {points.length > 1 && (
              <span
                className={`text-[15px] font-bold tabular-nums ${diff > 0 ? "text-mint-400" : diff < 0 ? "text-crimson-300" : "text-fg-2"}`}
              >
                {diff > 0 ? `+${diff}` : diff < 0 ? diff : "±0"}
              </span>
            )}
          </div>
          <p className="mt-1.5 text-[12px] tabular-nums text-fg-2">{caption}</p>

          <div
            ref={boxRef}
            className="relative mt-2 cursor-crosshair select-none [touch-action:pan-y]"
            style={{ height: H }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              pick(e.clientX);
            }}
            onPointerMove={(e) => {
              if (e.pointerType === "mouse" || e.currentTarget.hasPointerCapture(e.pointerId)) pick(e.clientX);
            }}
            onPointerUp={() => setPicked(null)}
            onPointerCancel={() => setPicked(null)}
            onPointerLeave={() => setPicked(null)}
          >
            {width > 0 && (
              <svg
                width={width}
                height={H}
                className="block"
                role="img"
                aria-label={`レートの推移。${points[0]!.value} から ${points[last]!.value}`}
              >
                <defs>
                  <linearGradient id="rating-area" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="rgb(var(--accent))" stopOpacity={0.32} />
                    <stop offset="1" stopColor="rgb(var(--accent))" stopOpacity={0} />
                  </linearGradient>
                </defs>
                {ticks.map((v) => (
                  <g key={v}>
                    <line x1={0} x2={plotR} y1={y(v)} y2={y(v)} stroke="rgb(var(--n-11) / 0.09)" strokeWidth={1} />
                    <text x={width} y={y(v) + 4} textAnchor="end" fontSize={11} fill="rgb(var(--n-7))" className="tabular-nums">
                      {v}
                    </text>
                  </g>
                ))}
                <motion.path
                  d={area}
                  fill="url(#rating-area)"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ ...FADE, delay: reduce ? 0 : 0.35 }}
                />
                <motion.path
                  d={line}
                  fill="none"
                  stroke="rgb(var(--accent))"
                  strokeWidth={2.5}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  initial={{ pathLength: reduce ? 1 : 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ ...SPRING_MOVE, duration: 0.9 }}
                />
                {points.length <= MAX_DOTS &&
                  points.map((p, i) =>
                    i === last ? null : (
                      <circle
                        key={p.source.tournamentId}
                        cx={x(i)}
                        cy={y(p.value)}
                        r={3}
                        fill="rgb(var(--n-3))"
                        stroke="rgb(var(--accent))"
                        strokeWidth={2}
                      />
                    ),
                  )}
                {picked != null && (
                  <line x1={x(shown)} x2={x(shown)} y1={PAD_TOP - 6} y2={plotB} stroke="rgb(var(--n-11) / 0.5)" strokeWidth={1} />
                )}
                <circle
                  cx={x(shown)}
                  cy={y(cur!.value)}
                  r={picked == null ? 5 : 6.5}
                  fill={picked == null ? "rgb(var(--accent))" : "rgb(var(--n-11))"}
                  stroke="rgb(var(--n-3))"
                  strokeWidth={2}
                />
                <text x={PAD_LEFT} y={H - 4} fontSize={11} fill="rgb(var(--n-7))">
                  {day(points[0]!.source.finishedAt)}
                </text>
                {last > 0 && (
                  <text x={plotR - 4} y={H - 4} textAnchor="end" fontSize={11} fill="rgb(var(--n-7))">
                    {day(points[last]!.source.finishedAt)}
                  </text>
                )}
              </svg>
            )}
          </div>
        </>
      )}
    </section>
  );
}
