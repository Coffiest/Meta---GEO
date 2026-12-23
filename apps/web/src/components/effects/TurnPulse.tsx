"use client";

import { useEffect, useRef } from "react";
import { onTick } from "@/lib/ticker";

const CYCLE_MS = 1500;

/** 手番の席の名札の明滅。無限アニメーションにせず、共通の時計で不透明度だけを変える(発熱対策)。 */
export function TurnPulse() {
  const ref = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    return onTick((now) => {
      const wave = 0.5 - 0.5 * Math.cos((2 * Math.PI * (now % CYCLE_MS)) / CYCLE_MS);
      if (ref.current) ref.current.style.opacity = (0.12 + 0.88 * wave).toFixed(2);
    });
  }, []);
  return <span ref={ref} aria-hidden className="turn-pulse" />;
}
