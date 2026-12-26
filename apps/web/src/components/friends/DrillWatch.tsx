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

/** 判定のシートの一番下。本人は「もう一度・次へ」、見ている人は「見るのをやめる」。 */
export function JudgeButtons({ play, onStop }: { play?: { next: () => void; retry: () => void }; onStop?: () => void }) {
  return (
    <div className="flex shrink-0 gap-2 px-4 pb-[max(env(safe-area-inset-bottom),12px)] pt-2.5">
      <button type="button" onClick={play?.retry ?? onStop} className="glass-btn pressable h-12 flex-1 bg-white/[0.12] text-[15px] font-bold text-fg">
        {play ? "もう一度" : "見るのをやめる"}
      </button>
      {play && (
        <button type="button" onClick={play.next} className="glass-btn pressable h-12 flex-1 bg-accent text-[15px] font-bold text-on-accent">
          次へ
        </button>
      )}
    </div>
  );
}
