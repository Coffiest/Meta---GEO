"use client";

import { useEffect } from "react";

/**
 * 点滅カーソル(`.term-cursor`)の点滅。CSS の無限アニメーションだと、1秒に1回しか変わらないのに
 * 画面を描き続けるので、ここで約0.55秒ごとに html の印を付け外しするだけにする(発熱対策)。
 */
export function CursorBlink() {
  useEffect(() => {
    const cursors = document.getElementsByClassName("term-cursor");
    const id = setInterval(() => {
      if (!document.hidden && cursors.length > 0) document.documentElement.toggleAttribute("data-blink");
    }, 550);
    return () => clearInterval(id);
  }, []);
  return null;
}
