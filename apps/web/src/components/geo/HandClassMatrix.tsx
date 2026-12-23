"use client";

import { useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { SPRING_MOVE, SPRING_SNAPPY } from "@/lib/motion";
import { mergeOpenRaiseByBucket, OPEN_RAISE_BUCKET, type HandClassCell, type HandClassMatrixResult } from "@/lib/geoApi";
import { bucketColor, bucketOrderIndex } from "./colors";

/**
 * 表示用に加工したセル。mergeOpenRaiseが有効な場合、raise2-5/raise5+/allInの3バケットを
 * Open Raise 1つへ統合する(PositionPillBar/PositionActionRowと表示を揃えるため)。
 * openRaiseRepresentativeは、統合後の「openRaise」バケットの色を決めるための、
 * 統合前の実バケットのうち最多件数だったもの。
 */
interface DisplayCell extends HandClassCell {
  openRaiseRepresentative?: string;
}

function toDisplayCell(cell: HandClassCell, mergeOpenRaise: boolean): DisplayCell {
  if (!mergeOpenRaise) return cell;
  const merged = mergeOpenRaiseByBucket(cell.byBucket);
  if (!merged.openRaiseRepresentative) return cell;
  return { ...cell, byBucket: merged.byBucket, openRaiseRepresentative: merged.openRaiseRepresentative };
}

/** 統合後の「openRaise」バケットは単体では色を持たないため、統合前の代表バケットへ解決する。 */
function colorForBucket(cell: DisplayCell, bucket: string): string {
  return bucketColor(bucket === OPEN_RAISE_BUCKET ? (cell.openRaiseRepresentative ?? bucket) : bucket);
}

/** セル内のバケット構成を、頻度順ではなく固定のアグレッション順(強→弱)で左から右に並べる(濃い色=強いアクションが常に左)。 */
function orderedBucketEntries(cell: HandClassCell): [string, number][] {
  return Object.entries(cell.byBucket).sort((a, b) => bucketOrderIndex(b[0]) - bucketOrderIndex(a[0]));
}

function cellGradient(cell: DisplayCell): string {
  if (cell.count === 0) return "#17191A";
  const stops: string[] = [];
  let cursor = 0;
  for (const [bucket, count] of orderedBucketEntries(cell)) {
    const pct = (count / cell.count) * 100;
    if (pct <= 0) continue;
    stops.push(`${colorForBucket(cell, bucket)} ${cursor}% ${cursor + pct}%`);
    cursor += pct;
  }
  if (stops.length === 0) return "#17191A";
  return `linear-gradient(90deg, ${stops.join(", ")})`;
}

function topBucketFrequency(cell: HandClassCell): { bucket: string; pct: number } | null {
  if (cell.count === 0) return null;
  let top: [string, number] | null = null;
  for (const entry of Object.entries(cell.byBucket)) {
    if (!top || entry[1] > top[1]) top = entry;
  }
  if (!top) return null;
  return { bucket: top[0], pct: Math.round((top[1] / cell.count) * 100) };
}

interface HoverState {
  /** 表示用(Open Raise統合後)のセル。ツールチップの描画に使う。 */
  cell: DisplayCell;
  /** matrix.cells由来の元セル参照。toDisplayCellは毎レンダー新しいオブジェクトを作るため、
      「今どのセルがホバー中か」の同一性判定はこちらで行う。 */
  rawCell: HandClassCell;
  anchorX: number;
  anchorTop: number;
  anchorBottom: number;
}

/** ツールチップの幅(w-64=256px)と、画面端との余白。セルの真上/真下に中央を合わせたうえで、
 * 左右どちらの端からもこの余白ぶんは内側に収める(画面端のセルでも見切れないようにする)。 */
const TOOLTIP_WIDTH = 256;
const TOOLTIP_HALF_WIDTH = TOOLTIP_WIDTH / 2;
const TOOLTIP_EDGE_GUTTER = 12;

/**
 * GTO Wizard型の169ハンドクラス・マトリクス。各セルは実測アクション頻度の色分け帯(アグレッション順、
 * 左=強いアクション(濃い色)→右=弱いアクション(薄い色、Foldは常に右端))で塗り、
 * 最頻出アクションの頻度%だけを数字表示する
 * (EVはソルバー未実装のため表示しない)。カーソルを合わせる/タップすると、そのハンドの詳細が
 * ふわっと浮かび上がるツールチップで表示される。
 */
export function HandClassMatrix({
  matrix,
  bucketLabels,
  mergeOpenRaise = false,
  showCount = true,
  onHoverCell,
}: {
  matrix: HandClassMatrixResult;
  bucketLabels: Record<string, string>;
  /** プリフロップのみtrue: raise2-5/raise5+/allInを表示上「Open Raise」1つへ統合する。 */
  mergeOpenRaise?: boolean;
  /** 件数を出すか。GTO の解は頻度だけで件数が無いので false にする(実測の件数に見えてしまう)。 */
  showCount?: boolean;
  onHoverCell?: (cell: HandClassCell | null) => void;
}) {
  const [hover, setHover] = useState<HoverState | null>(null);
  // タップでは click の前後に擬似の mouseenter / mouseleave が来て、出した内訳を同じタップが消してしまう。
  // かざす操作は本物のマウスだけに効かせ、タップは「押す前に出ていたか」で開閉を決める。
  const openBeforePress = useRef(false);

  function showCell(cell: DisplayCell, rawCell: HandClassCell, target: HTMLElement) {
    const rect = target.getBoundingClientRect();
    setHover({ cell, rawCell, anchorX: rect.left + rect.width / 2, anchorTop: rect.top, anchorBottom: rect.bottom });
    onHoverCell?.(rawCell);
  }

  function hideCell() {
    setHover(null);
    onHoverCell?.(null);
  }

  const showAbove = hover ? hover.anchorTop > 180 : false;
  // ツールチップの「左端」を直接置く。以前は left にセルの中心を置いて
  // transform:translateX(-50%) で中央寄せしていたが、この要素は Framer Motion が
  // transform(scale/y)をアニメーションさせるため、styleに書いた translateX(-50%) は
  // Motion が書き込む transform に上書きされて消えていた。中央寄せが効いていない状態で
  // 「中央寄せ前提のはみ出し防止」を計算していたので、画面右寄りのセルでは
  // ツールチップが半幅ぶん右へずれて画面外へ見切れていた(実測で116pxはみ出し)。
  const viewportWidth = typeof window !== "undefined" ? window.innerWidth : 400;
  const tooltipLeft = hover
    ? Math.max(
        TOOLTIP_EDGE_GUTTER,
        Math.min(hover.anchorX - TOOLTIP_HALF_WIDTH, viewportWidth - TOOLTIP_WIDTH - TOOLTIP_EDGE_GUTTER),
      )
    : 0;

  return (
    <div className="relative">
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={SPRING_MOVE}
        className="grid gap-[2px] rounded-lg overflow-hidden bg-canvas-sunken p-[2px]"
        style={{ gridTemplateColumns: "repeat(13, minmax(0, 1fr))" }}
      >
        {matrix.cells.map((row, r) =>
          row.map((cell, c) => {
            const displayCell = toDisplayCell(cell, mergeOpenRaise);
            const top = topBucketFrequency(displayCell);
            const isHovered = hover?.rawCell === cell;
            return (
              <button
                key={`${r}-${c}`}
                style={{ background: cellGradient(displayCell) }}
                onPointerEnter={(e) => e.pointerType === "mouse" && showCell(displayCell, cell, e.currentTarget)}
                onFocus={(e) => showCell(displayCell, cell, e.currentTarget)}
                onPointerDown={() => (openBeforePress.current = isHovered)}
                onClick={(e) => (openBeforePress.current ? hideCell() : showCell(displayCell, cell, e.currentTarget))}
                onPointerLeave={(e) => e.pointerType === "mouse" && hideCell()}
                onBlur={hideCell}
                className={`pressable aspect-square flex flex-col items-center justify-center text-[8px] sm:text-[9px] lg:text-[11px] font-bold text-white transition-all duration-150 focus:outline-none hover:z-10 hover:scale-110 hover:ring-1 hover:ring-white lg:hover:scale-100 lg:hover:ring-2 ${
                  isHovered ? "z-10 scale-110 ring-1 ring-white" : ""
                }`}
                title={showCount ? `${cell.label}: ${cell.count} サンプル` : cell.label}
              >
                {/* セルは複数のアクション色が横に並ぶ帯なので、文字の下だけ色を選ぶことができない。
                    代わりに暗いハローを敷いて、どの帯の上でも白文字が読めるようにする。 */}
                <span style={{ textShadow: "0 1px 2px rgb(0 0 0 / 0.9), 0 0 3px rgb(0 0 0 / 0.7)" }}>{cell.label}</span>
                {top && <span className="text-[7px] font-semibold opacity-90 sm:text-[8px] lg:text-[10px]" style={{ textShadow: "0 1px 2px rgb(0 0 0 / 0.9)" }}>
                    {top.pct}%
                  </span>}
              </button>
            );
          }),
        )}
      </motion.div>

      <AnimatePresence>
        {hover && hover.cell.count > 0 && (
          <motion.div
            key={hover.cell.label}
            initial={{ opacity: 0, scale: 0.85, y: showAbove ? 8 : -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={SPRING_SNAPPY}
            style={{
              position: "fixed",
              // 押したマスの側から出てくるように、縮む・広がる中心をマスに向いた辺に置く。
              transformOrigin: showAbove ? "bottom center" : "top center",
              left: tooltipLeft,
              [showAbove ? "bottom" : "top"]: showAbove
                ? (typeof window !== "undefined" ? window.innerHeight : 800) - hover.anchorTop + 8
                : hover.anchorBottom + 8,
            }}
            // PC(lg以上)は右ペインの手札パネルに内訳を出すので、浮かぶツールチップは出さない。
            className="z-50 pointer-events-none w-64 rounded-2xl glass-panel shadow-e2 p-3.5 lg:hidden"
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-lg font-black text-fg">{hover.cell.label}</span>
              {showCount && <span className="text-[10px] text-fg-3 tabular-nums">{hover.cell.count}件</span>}
            </div>
            <div className="space-y-1.5">
              {orderedBucketEntries(hover.cell)
                .map(([bucket, count]) => {
                  const pct = Math.round((count / hover.cell.count) * 100);
                  return (
                    <div key={bucket} className="flex items-center gap-1.5">
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: colorForBucket(hover.cell, bucket) }} />
                      <span className="w-[74px] shrink-0 text-[10px] font-bold text-white truncate">
                        {bucketLabels[bucket] ?? bucket}
                      </span>
                      <div className="flex-1 h-2 rounded-full bg-surface overflow-hidden">
                        <motion.div
                          initial={{ width: 0 }}
                          animate={{ width: `${pct}%` }}
                          transition={SPRING_MOVE}
                          className="h-full rounded-full"
                          style={{ background: colorForBucket(hover.cell, bucket) }}
                        />
                      </div>
                      <span className="w-9 shrink-0 text-right text-[10px] font-bold text-n-10 tabular-nums">{pct}%</span>
                    </div>
                  );
                })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="h-9 mt-2 text-[11px] text-n-9 flex items-center font-mono lg:hidden">
        {!hover && <span className="text-fg-3">{"// "}セルにカーソルを合わせる(タップする)と頻度の内訳が表示されます</span>}
        {hover && hover.cell.count === 0 && <span className="text-fg-3">{"// "}{hover.cell.label} — サンプルなし</span>}
      </div>
    </div>
  );
}
