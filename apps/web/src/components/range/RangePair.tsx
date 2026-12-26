"use client";

import { memo, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { SegmentedTabs } from "@/components/ui/SegmentedTabs";
import { HAND_NAMES, type RangeView } from "@/lib/rangeView";

/**
 * 自分のレンジと相手のレンジを、上下に並べて同時に見せる(オーナー指示 2026-12-23。レンジ表を出す所はすべてこれ)。
 * 文字は席の名前とスタックだけ。色と幅で分かること(行動・割合・いまの手)は書かない(オーナー指示 2026-12-26)。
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
  const sel = hand ?? null;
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
      const now = grids[0]?.firstElementChild?.getBoundingClientRect().height;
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
      <RangeBlock name={mineName} view={mine} sel={sel} />
      <OpponentRange views={opponents} sel={sel} emptyText={emptyText} />
    </div>
  );
}

function OpponentRange({
  views,
  sel,
  emptyText,
}: {
  views: RangeView[];
  sel: number | null;
  emptyText: string;
}) {
  const [who, setWho] = useState<string | null>(null);
  const opp = views.find((o) => o.pos === who) ?? views[0];
  if (!opp) return <p className="rounded-xl bg-white/[0.05] px-3 py-4 text-center text-[12px] text-fg-2">{emptyText}</p>;
  return (
    <div className="space-y-2">
      {views.length > 1 && (
        <SegmentedTabs ariaLabel="見比べる相手" items={views.map((o) => ({ key: o.pos, label: o.pos }))} value={opp.pos} onChange={setWho} />
      )}
      <RangeBlock name="相手" view={opp} sel={sel} heading={views.length === 1} />
    </div>
  );
}

function RangeBlock({ name, view, sel, heading = true }: { name: string; view: RangeView; sel: number | null; /** 切り替えに席の名前が出ているときは省く。 */ heading?: boolean }) {
  return (
    <section aria-label={`${name}(${view.pos})のレンジ`}>
      {(heading || view.stack !== undefined) && (
        <h3 className="mb-1 flex items-baseline justify-between text-[13px] font-black leading-tight tabular-nums text-fg">
          <span>{heading && view.pos}</span>
          {view.stack !== undefined && <span className="text-fg-2">{view.stack}bb</span>}
        </h3>
      )}
      <RangeGrid view={view} sel={sel} />
      {view.legend && (
        <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] font-semibold leading-tight text-fg-2">
          {view.legend.map((s) => (
            <span key={s.label} className="flex items-center gap-1">
              <span aria-hidden className="h-2 w-3 rounded-[2px]" style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

const RangeGrid = memo(function RangeGrid({ view, sel }: { view: RangeView; sel: number | null }) {
  return (
    <div data-range-grid className="grid gap-x-[2px] gap-y-[var(--gap,2px)]" style={{ gridTemplateColumns: "repeat(13, minmax(0, 1fr))" }}>
      {view.cells.map((segs, h) => (
        <div
          key={h}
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
        </div>
      ))}
    </div>
  );
});
