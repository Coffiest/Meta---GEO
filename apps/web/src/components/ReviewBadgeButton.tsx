"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { ClassificationBadge } from "@/components/review/ClassificationBadge";
import { CLASSIFICATION_META } from "@/lib/classification";
import { useReviewBadge, wantReviewBadges } from "@/lib/reviewBadges";
import { useI18n } from "@/lib/i18n";
import { Icon } from "./Icon";

/**
 * 履歴の行の右端の「タップで復習」(ハンド・トーナメント・特訓で共通。オーナー指示 2026-12-27)。
 * バッジだけでは押せると分からないので、必ず下に文字を付ける。2行に折って、7枚の札が並ぶ行でも幅を広げない。
 */
export function TapToReview({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return (
    <span className="flex w-12 shrink-0 flex-col items-center gap-1">
      <span className="grid h-9 w-9 place-items-center">{children}</span>
      <span aria-hidden className="whitespace-pre text-center text-[11px] font-bold leading-[1.2] tracking-[-0.03em] text-accent">
        {t("lobby.tapToReview")}
      </span>
    </span>
  );
}

/** バッジの代わりの、無地の丸。 */
export function ReviewDot({ play }: { play: boolean }) {
  return (
    <span className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.1] text-fg-2">
      {play && <Icon name="play" className="h-4 w-4" />}
    </span>
  );
}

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
      className="pressable -my-1 shrink-0 py-1"
    >
      <TapToReview>{badge ? <ClassificationBadge classification={badge} size={36} /> : <ReviewDot play={badge === null} />}</TapToReview>
    </button>
  );
}
