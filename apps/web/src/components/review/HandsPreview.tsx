"use client";

import { useEffect, useState } from "react";
import { useReducedMotion } from "framer-motion";
import { PlayingCard } from "@/components/PlayingCard";
import { ClassificationBadge } from "@/components/review/ClassificationBadge";
import { onTick } from "@/lib/ticker";
import type { ReviewPreview } from "@/lib/reviewApi";

/**
 * 解析を待っている間、打った全ハンドを早送りで見せる(オーナー指示 2026-12-27)。
 * 共通の時計で毎秒8ハンド進め、最後まで行ったら頭に戻る。解析が終わったハンドにはバッジが付く。
 * 札は `PlayingCard` を差し替えるだけで動かさない(札を透明にしない決まり。`lib/cardMotion.ts`)。
 */
export function HandsPreview({ preview }: { preview: ReviewPreview }) {
  const reduced = useReducedMotion();
  const [at, setAt] = useState(0);
  // 「動きを減らす」の端末では、1秒に1ハンド。
  const every = reduced ? 8 : 1;
  useEffect(() => {
    let n = 0;
    return onTick((_, tick) => {
      if (tick > 0 && ++n % every === 0) setAt((i) => i + 1);
    });
  }, [every]);

  const total = preview.hands.length;
  const index = at % total;
  const hand = preview.hands[index]!;
  const badge = preview.badges[index];
  const done = Object.keys(preview.badges).length;
  return (
    <div className="rounded-[20px] glass-panel p-5 shadow-e1" role="status" aria-label="全ハンドを解析中">
      <div className="flex h-7 items-center gap-2" aria-hidden>
        <p className="text-[15px] font-bold tabular-nums text-fg">Hand #{hand.handNumber}</p>
        <span className="ml-auto">{badge && <ClassificationBadge classification={badge} size={24} />}</span>
      </div>
      <div className="mt-3 grid grid-cols-[repeat(2,minmax(0,1fr))_4px_repeat(5,minmax(0,1fr))] gap-1.5" aria-hidden>
        {[hand.cards[0], hand.cards[1], ...Array.from({ length: 5 }, (_, i) => hand.board[i])].map((c, i) => (
          // 自分の2枚とボードの間は、4px の列を1つ空ける。
          <div key={i} className={`aspect-[744/1039] ${i === 2 ? "col-start-4" : ""}`}>
            {c ? <PlayingCard card={c} size="board" /> : <div className="h-full w-full rounded-md bg-white/[0.05]" />}
          </div>
        ))}
      </div>
      <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-white/[0.08]">
        <div className="h-full origin-left bg-accent" style={{ transform: `scaleX(${total > 0 ? done / total : 0})` }} />
      </div>
      <p className="mt-2 text-center text-[12px] font-medium tabular-nums text-fg-2">
        解析中 {done}/{total}
      </p>
    </div>
  );
}
