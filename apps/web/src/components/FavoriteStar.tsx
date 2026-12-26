"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { SPRING_SNAPPY } from "@/lib/motion";
import type { FavoriteResult } from "@/lib/drills";
import { Icon } from "./Icon";

const TEXT: Record<FavoriteResult, string> = {
  saved: "お気に入りに保存しました！",
  removed: "お気に入りを解除しました",
  full: "お気に入りがいっぱいです(100件まで)",
  login: "ログインすると保存できます",
  error: "保存できませんでした。もう一度押してください",
};

/** お気に入りの星。押すと入る・もう一度で外れる。結果はすぐ上の吹き出しで知らせる(オーナー指示 2026-12-26)。 */
export function FavoriteStar({
  on,
  onToggle,
  align = "center",
  size = 28,
}: {
  on: boolean;
  onToggle: () => Promise<FavoriteResult>;
  /** 画面の右上に置くときは end(吹き出しを下に、右端をそろえて出す)。 */
  align?: "center" | "end";
  size?: number;
}) {
  const [note, setNote] = useState<{ text: string; id: number } | null>(null);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 1800);
    return () => clearTimeout(t);
  }, [note]);
  return (
    <span className="relative inline-flex">
      <button
        type="button"
        aria-label="お気に入り"
        aria-pressed={on}
        onClick={() => void onToggle().then((r) => setNote({ text: TEXT[r], id: Date.now() }))}
        style={{ width: size, height: size }}
        className={`glass-btn pressable flex items-center justify-center rounded-full before:absolute before:-inset-2 before:content-[''] ${
          on ? "bg-fg text-ink" : "bg-white/[0.12] text-fg"
        }`}
      >
        <Icon name="star" filled={on} className="h-[56%] w-[56%]" />
      </button>
      <span role="status" className={`pointer-events-none absolute z-50 flex w-max ${align === "end" ? "right-0 top-full mt-2.5" : "bottom-full left-1/2 mb-2.5 -translate-x-1/2"}`}>
        <AnimatePresence>
          {note && (
            <motion.span
              initial={{ opacity: 0, y: align === "end" ? -6 : 6, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.94, transition: { duration: 0.12 } }}
              transition={SPRING_SNAPPY}
              className="relative whitespace-nowrap rounded-[14px] bg-fg px-3 py-2 text-[12px] font-bold leading-none text-ink shadow-e3"
            >
              {note.text}
              <span
                aria-hidden
                className={`absolute h-3 w-3 rotate-45 rounded-[2px] bg-fg ${align === "end" ? "-top-1" : "-bottom-1"}`}
                style={align === "end" ? { right: size / 2 - 6 } : { left: "calc(50% - 6px)" }}
              />
            </motion.span>
          )}
        </AnimatePresence>
      </span>
    </span>
  );
}
