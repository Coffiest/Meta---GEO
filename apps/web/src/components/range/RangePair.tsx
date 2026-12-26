"use client";

import { memo, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { SegmentedTabs } from "@/components/ui/SegmentedTabs";
import { HAND_NAMES, rangeShares, type RangeView } from "@/lib/rangeView";

/**
 * 自分のレンジと相手のレンジを、上下に並べて同時に見せる(オーナー指示 2026-12-23。レンジ表を出す所はすべてこれ)。
 * マスを押すと、両方の表の同じ手に枠が付き、それぞれの割合が見出しの下に出る。
 * マスの高さは、2つの表が1画面に収まるよう画面の高さから決める(`reserve` = 表以外が使う高さ)。
 */
export function RangePair({
  mine,
  opponents,
  hand,
  mineName = "あなた",
  reserve = 340,
  minCell = 15,
  fill = false,
  emptyText = "この場面の、相手のレンジはまだ無い。",
}: {
  mine: RangeView;
  /** 先頭が最初に見せる相手。2人以上なら切り替えられる。 */
  opponents: RangeView[];
  /** いまの手(0〜168)。最初から枠を付ける。 */
  hand?: number | undefined;
  mineName?: string;
  reserve?: number;
  minCell?: number;
  /** 親の箱の高さに、2つのレンジがちょうど収まるマスの高さにする(スクロールさせない画面で使う)。親は高さの決まった箱にする。 */
  fill?: boolean;
  emptyText?: string;
}) {
  const [picked, setPicked] = useState<number | null>(null);
  const sel = picked ?? hand ?? null;
  const box = useRef<HTMLDivElement>(null);
  const [cell, setCell] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    const parent = el?.parentElement;
    if (!fill || !el || !parent) return;
    const fit = () => {
      // マス以外(見出し・凡例・切り替え)の高さは変わらないので、余った分を行の数で割って足せばちょうど収まる。
      const grids = [...el.querySelectorAll<HTMLElement>("[data-range-grid]")];
      const rows = grids.length * 13;
      const now = grids[0]?.querySelector("button")?.getBoundingClientRect().height;
      if (!rows || !now) return;
      setCell(Math.max(9, Math.min(30, Math.floor((now + (parent.clientHeight - el.getBoundingClientRect().height) / rows) * 10) / 10)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(parent);
    ro.observe(el); // 相手を切り替えると凡例の行数が変わる
    return () => ro.disconnect();
  }, [fill, mine, opponents]);
  const style = { "--cell": cell !== null ? `${cell}px` : `clamp(${minCell}px, calc((100dvh - ${reserve}px) / 26 - 2px), 27px)`, "--gap": fill || minCell < 12 ? "1px" : "2px" } as CSSProperties;
  return (
    <div ref={box} style={style} className={minCell < 12 ? "space-y-1.5" : "space-y-2.5"}>
      <RangeBlock name={mineName} view={mine} sel={sel} onPick={setPicked} />
      <OpponentRange views={opponents} sel={sel} onPick={setPicked} emptyText={emptyText} />
    </div>
  );
}

/** 相手のレンジだけ。自分の表が別にある所(GEO データベース)でも、同じものをすぐ下に置く。 */
export function OpponentRange({
  views,
  sel,
  onPick,
  emptyText = "この場面の、相手のレンジはまだ無い。",
}: {
  /** undefined は読み込み中。 */
  views: RangeView[] | undefined;
  sel: number | null;
  onPick: (h: number) => void;
  emptyText?: string;
}) {
  const [who, setWho] = useState<string | null>(null);
  if (!views) return <div className="h-[260px] rounded-xl bg-white/[0.04]" />;
  const opp = views.find((o) => o.pos === who) ?? views[0];
  if (!opp) return <p className="rounded-xl bg-white/[0.05] px-3 py-4 text-center text-[12px] text-fg-2">{emptyText}</p>;
  return (
    <div className="space-y-2">
      {views.length > 1 && (
        <SegmentedTabs ariaLabel="見比べる相手" items={views.map((o) => ({ key: o.pos, label: o.pos }))} value={opp.pos} onChange={setWho} />
      )}
      <RangeBlock name="相手" view={opp} sel={sel} onPick={onPick} />
    </div>
  );
}

const pct = (x: number) => (x > 0 && x < 0.01 ? "1%未満" : `${Math.round(x * 100)}%`);

function RangeBlock({ name, view, sel, onPick }: { name: string; view: RangeView; sel: number | null; onPick: (h: number) => void }) {
  const segs = sel === null ? [] : (view.cells[sel] ?? []);
  return (
    <section aria-label={`${name}(${view.pos})のレンジ`}>
      <div className="mb-1 flex items-baseline gap-1.5 whitespace-nowrap leading-tight">
        <h3 className="shrink-0 text-[13px] font-black text-fg">
          {name} <span className="text-fg-2">{view.pos}</span>
        </h3>
        <span className="min-w-0 truncate text-[11px] font-semibold text-fg-2">{view.what}</span>
        {sel !== null && (
          <span className="ml-auto shrink-0 text-[11px] font-bold tabular-nums text-fg">
            {HAND_NAMES[sel]} {segs.length ? segs.map((s) => `${s.label} ${pct(s.w)}`).slice(0, 2).join(" / ") : "なし"}
          </span>
        )}
      </div>
      <RangeGrid view={view} sel={sel} onPick={onPick} />
      <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] font-semibold leading-tight tabular-nums text-fg-2">
        {rangeShares(view).map((s) => (
          <span key={s.label} className="flex items-center gap-1">
            <span aria-hidden className="h-2 w-3 rounded-[2px]" style={{ background: s.color }} />
            {s.label} {pct(s.share)}
          </span>
        ))}
      </div>
    </section>
  );
}

const RangeGrid = memo(function RangeGrid({ view, sel, onPick }: { view: RangeView; sel: number | null; onPick: (h: number) => void }) {
  return (
    <div data-range-grid className="grid gap-x-[2px] gap-y-[var(--gap,2px)]" style={{ gridTemplateColumns: "repeat(13, minmax(0, 1fr))" }}>
      {view.cells.map((segs, h) => (
        <button
          key={h}
          type="button"
          onClick={() => onPick(h)}
          aria-label={HAND_NAMES[h]}
          className={`relative h-[var(--cell,25px)] overflow-hidden rounded-[2px] bg-surface ${h === sel ? "z-10 ring-2 ring-fg" : ""}`}
          style={view.dim?.[h] ? { opacity: 0.25 } : undefined}
        >
          <span className="absolute inset-0 flex">
            {segs.map((s) => (
              <span key={s.label} className="shrink-0" style={{ width: `${s.w * 100}%`, background: s.color }} />
            ))}
          </span>
          <span
            className="absolute inset-0 flex items-center justify-center font-semibold leading-none text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.75)]"
            style={{ fontSize: "clamp(8px, calc(var(--cell, 25px) * 0.46), 11px)" }}
          >
            {HAND_NAMES[h]}
          </span>
        </button>
      ))}
    </div>
  );
});
