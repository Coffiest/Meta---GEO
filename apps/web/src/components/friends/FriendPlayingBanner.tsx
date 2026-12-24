"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion, type PanInfo } from "framer-motion";
import { useI18n } from "@/lib/i18n";
import { onFriendPlaying, openWatch, type PlayingFriend } from "@/lib/friends";
import { DRAG_THRESHOLD, FADE, SPRING_MOVE, project } from "@/lib/motion";
import { Avatar } from "../Avatar";
import { PlayerName } from "../PlayerName";

/** 出しておく時間。iPhone の通知(バナー)と同じくらい。 */
const SHOW_MS = 5000;

/**
 * フレンドがプレイを始めたら上から出る知らせ(オーナー指示 2026-12-24)。見た目と動きは iPhone の通知に合わせる:
 * 左に相手のアイコン(右下に小さくアプリのアイコン)、名前、本文、右上に「今」。
 * 押すとプレイを見る。上へ払うと消える。触っている間は消えない。
 */
export function FriendPlayingBanner() {
  const [shown, setShown] = useState<{ friend: PlayingFriend; id: number } | null>(null);
  const nextId = useRef(0);
  useEffect(() => onFriendPlaying((friend) => setShown({ friend, id: ++nextId.current })), []);
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-[max(env(safe-area-inset-top),8px)] z-[80] grid grid-cols-[minmax(0,1fr)] justify-items-center px-2"
    >
      <AnimatePresence>
        {shown && <Banner key={shown.id} friend={shown.friend} onClose={() => setShown((s) => (s?.id === shown.id ? null : s))} />}
      </AnimatePresence>
    </div>
  );
}

function Banner({ friend, onClose }: { friend: PlayingFriend; onClose: () => void }) {
  const { t } = useI18n();
  const reduce = useReducedMotion();
  const [held, setHeld] = useState(false);
  const dragged = useRef(false);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (held) return;
    const timer = window.setTimeout(() => close.current(), SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [held]);
  // 画面の外で指を離しても、必ず「触っていない」に戻す。
  useEffect(() => {
    if (!held) return;
    const release = () => setHeld(false);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
    };
  }, [held]);

  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (info.velocity.y <= 0 && info.offset.y + project(info.velocity.y, 0.99) < -30) onClose();
  };
  const hidden = reduce ? { opacity: 0 } : { y: "-160%" };

  return (
    <motion.button
      type="button"
      initial={hidden}
      animate={reduce ? { opacity: 1 } : { y: 0 }}
      exit={hidden}
      transition={reduce ? FADE : SPRING_MOVE}
      drag="y"
      dragConstraints={{ top: 0, bottom: 0 }}
      dragElastic={{ top: 1, bottom: 0.15 }}
      onPointerDown={() => {
        dragged.current = false;
        setHeld(true);
      }}
      onDrag={(_, info) => {
        if (Math.abs(info.offset.y) > DRAG_THRESHOLD) dragged.current = true;
      }}
      onDragEnd={onDragEnd}
      onClick={() => {
        if (dragged.current) return;
        onClose();
        openWatch({ userId: friend.userId, displayName: friend.displayName });
      }}
      className="ios-banner pointer-events-auto col-start-1 row-start-1 flex w-full max-w-[400px] touch-none select-none items-center gap-2.5 rounded-[24px] px-3.5 py-3 text-left"
    >
      <span className="relative shrink-0">
        <Avatar avatarKey={friend.avatarKey} displayName={friend.displayName} userId={friend.userId} size={42} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logos/app_icon_v2_mark_256.png" alt="" draggable={false} className="absolute -bottom-0.5 -right-1 h-[18px] w-[18px] rounded-[4px]" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-[15px] font-semibold leading-5">
            <PlayerName userId={friend.userId} name={friend.displayName} />
          </span>
          <span className="ios-banner-time shrink-0 text-[13px] leading-5">{t("friends.now")}</span>
        </span>
        <span className="line-clamp-2 text-[15px] leading-5">{t("friends.startedPlaying")}</span>
      </span>
    </motion.button>
  );
}
