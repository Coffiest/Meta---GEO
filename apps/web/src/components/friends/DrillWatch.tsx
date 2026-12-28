"use client";

import { Icon } from "@/components/Icon";

/** 特訓を見ているフレンドの名前(本人の画面)、または見ている相手の名前(見る側の画面)。卓の左上に小さく重ねる。 */
export function WatcherNote({ names, watching = false }: { names: string[]; watching?: boolean }) {
  if (names.length === 0) return null;
  const rest = names.length - 1;
  return (
    <p className="pointer-events-none absolute left-3 top-2 z-10 flex max-w-[45%] items-center gap-1.5 rounded-full bg-ink/80 px-2.5 py-1 text-[11px] font-bold text-fg">
      <Icon name="eye" className="h-3.5 w-3.5 shrink-0 text-fg-2" />
      <span className="truncate">
        {names[0]}
        {watching ? " の特訓" : " が見ている"}
      </span>
      {rest > 0 && <span className="shrink-0">ほか{rest}人</span>}
    </p>
  );
}

/** 見ている人の操作。next / latest は、進む先がまだ無いとき null。 */
export interface WatchPace {
  stop: () => void;
  next: (() => void) | null;
  latest: (() => void) | null;
}

/**
 * 判定のシートの一番下。本人は「もう一度・次へ」。見ている人は自分のペースで進む。
 * 見ている人のボタンは3つとも常に同じ場所に置く(本人が進んだ瞬間に並びが変わると、押し間違える)。
 */
export function JudgeButtons({ play, watch }: { play?: { next: () => void; retry: () => void }; watch?: WatchPace }) {
  if (watch) {
    return (
      <div className="flex shrink-0 gap-2 px-4 pb-[max(env(safe-area-inset-bottom),12px)] pt-2.5">
        <button type="button" onClick={watch.stop} aria-label="見るのをやめる" className="glass-btn pressable h-12 flex-1 bg-white/[0.12] text-[15px] font-bold text-fg">
          やめる
        </button>
        <button
          type="button"
          disabled={!watch.latest}
          onClick={watch.latest ?? undefined}
          className="glass-btn pressable h-12 flex-1 bg-white/[0.12] text-[15px] font-bold text-fg disabled:opacity-40"
        >
          最新へ
        </button>
        <button
          type="button"
          disabled={!watch.next}
          onClick={watch.next ?? undefined}
          className="glass-btn pressable h-12 flex-1 bg-accent text-[15px] font-bold text-on-accent disabled:opacity-40"
        >
          次へ
        </button>
      </div>
    );
  }
  return (
    <div className="flex shrink-0 gap-2 px-4 pb-[max(env(safe-area-inset-bottom),12px)] pt-2.5">
      <button type="button" onClick={play?.retry} className="glass-btn pressable h-12 flex-1 bg-white/[0.12] text-[15px] font-bold text-fg">
        もう一度
      </button>
      <button type="button" onClick={play?.next} className="glass-btn pressable h-12 flex-1 bg-accent text-[15px] font-bold text-on-accent">
        次へ
      </button>
    </div>
  );
}
