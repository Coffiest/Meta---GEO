"use client";

import { motion } from "framer-motion";
import { SPRING_SNAPPY } from "@/lib/motion";

/** iOS と同じ形のスイッチ。オンはアクセント色、つまみはばねで動く。 */
export function Switch({ on, onToggle, label }: { on: boolean; onToggle: (on: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onToggle(!on)}
      className={`pressable relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors duration-200 ${on ? "bg-fg" : "bg-white/[0.16]"}`}
    >
      <motion.span
        className={`absolute top-[2px] left-[2px] h-[27px] w-[27px] rounded-full shadow-e1 ${on ? "bg-canvas" : "bg-white"}`}
        animate={{ x: on ? 20 : 0 }}
        transition={SPRING_SNAPPY}
      />
    </button>
  );
}
