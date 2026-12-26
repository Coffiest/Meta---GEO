"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { SPRING_SNAPPY } from "@/lib/motion";
import type { FavoriteResult } from "@/lib/drills";
import { Icon } from "./Icon";

/** 吹き出しは横の狭い所に出すので、2行に分ける。 */
const TEXT: Record<FavoriteResult, string> = {
  saved: "お気に入りに\n保存しました！",
  removed: "お気に入りを\n解除しました",
  full: "お気に入りは\n100件までです",
  login: "ログインすると\n保存できます",
  error: "保存できません\nでした",
};

/** お気に入りの星。押すと入る・もう一度で外れる。結果は横の吹き出しで知らせる(手札・名札・レンジに重ねない。オーナー指示 2026-12-26)。 */
export function FavoriteStar({
  on,
  onToggle,
  side = "right",
  size = 40,
}: {
  on: boolean;
  onToggle: () => Promise<FavoriteResult>;
  /** 吹き出しを出す側。卓の名札の横は right、シートの右上は left。 */
  side?: "left" | "right";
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
      <span role="status" className={`pointer-events-none absolute z-50 flex w-max top-1/2 -translate-y-1/2 ${side === "left" ? "right-full mr-2" : "left-full ml-2"}`}>
        <AnimatePresence>
          {note && (
            <motion.span
              initial={{ opacity: 0, x: side === "left" ? 6 : -6, scale: 0.9 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.94, transition: { duration: 0.12 } }}
              transition={SPRING_SNAPPY}
              className="relative whitespace-pre rounded-[12px] bg-fg px-2.5 py-1.5 text-center text-[11px] font-bold leading-[1.35] text-ink shadow-e3"
            >
              {note.text}
              <span
                aria-hidden
                className={`absolute top-1/2 -mt-[5px] h-2.5 w-2.5 rotate-45 rounded-[2px] bg-fg ${side === "left" ? "-right-1" : "-left-1"}`}
              />
            </motion.span>
          )}
        </AnimatePresence>
      </span>
    </span>
  );
}
