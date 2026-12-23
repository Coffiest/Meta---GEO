"use client";

import { useEffect, useRef } from "react";
import { ClassificationBadge } from "@/components/review/ClassificationBadge";
import { CLASSIFICATION_META } from "@/lib/classification";
import { useReviewBadge, wantReviewBadges } from "@/lib/reviewBadges";
import { Icon } from "./Icon";

/**
 * 履歴の行の右端に置く、棋譜解析を開くボタン(オーナー指示 2026-12-23)。
 * ハンドはいちばん悪いバッジ、トーナメントは平均のバッジ。どちらも「!!」が1つでもあれば「!!」。
 * バッジの付いた手が無い行と、届くまでの間は、同じ大きさの無地の丸にする。
 */
export function ReviewBadgeButton({
  tournamentId,
  handId,
  accessToken,
  onClick,
  label,
}: {
  tournamentId: string;
  handId?: string;
  accessToken: string | undefined;
  onClick: () => void;
  label: string;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const badge = useReviewBadge(tournamentId, handId);

  // 画面に入った行の分だけ取りに行く。
  useEffect(() => {
    const el = ref.current;
    if (!el || !accessToken) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        wantReviewBadges(tournamentId, accessToken);
      },
      { rootMargin: "300px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [tournamentId, accessToken]);

  return (
    <button
      ref={ref}
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      aria-label={badge ? `${CLASSIFICATION_META[badge].label}。${label}` : label}
      className="pressable grid h-11 w-11 shrink-0 place-items-center"
    >
      {badge ? (
        <ClassificationBadge classification={badge} size={36} />
      ) : (
        <span className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.1] text-fg-2">
          {badge === null && <Icon name="play" className="h-4 w-4" />}
        </span>
      )}
    </button>
  );
}
