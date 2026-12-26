"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence } from "framer-motion";
import { GameChatSheet } from "@/components/GameChatSheet";
import { Icon } from "@/components/Icon";
import { useFriends } from "@/lib/friends";
import { CountBadge } from "./FriendsButton";

/**
 * 特訓・解き直しの間、いつでも押せる DM(オーナー指示 2026-12-26)。
 * 判定やレンジのシート(z-[85]・z-[90])より上の、画面の右上の決まった場所に置くので、何を開いていても押せる。
 * 出ている間は、シートの上端をこのボタンの下までに抑える(`--sheet-top`)ので、何とも重ならない。使う画面のヘッダーは右を 48px 空けておく。
 */
export function DrillDm({ accessToken, onOpenChange }: { accessToken: string; /** 開いている間、特訓を止める。 */ onOpenChange: (open: boolean) => void }) {
  const friends = useFriends(accessToken);
  const [open, setOpen] = useState(false);
  useEffect(() => onOpenChange(open), [open, onOpenChange]);
  useEffect(() => {
    const root = document.documentElement.style;
    root.setProperty("--sheet-top", "calc(env(safe-area-inset-top) + 48px)");
    return () => {
      root.removeProperty("--sheet-top");
    };
  }, []);
  const unread = friends?.friends.reduce((n, f) => n + f.unread, 0) ?? 0;
  return (
    <>
      {createPortal(
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={unread > 0 ? `DM(未読 ${unread})` : "DM"}
          className="glass-btn pressable fixed right-3 top-[calc(env(safe-area-inset-top)+8px)] z-[94] flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.12] text-fg before:absolute before:-inset-1.5 before:content-['']"
        >
          <Icon name="chat" className="h-4 w-4" />
          {unread > 0 && <CountBadge n={unread} className="pointer-events-none absolute -right-1.5 -top-1.5" />}
        </button>,
        document.body,
      )}
      <AnimatePresence>
        {open && <GameChatSheet key="dm" table={null} friends={friends} z="z-[95]" title="DM" onClose={() => setOpen(false)} />}
      </AnimatePresence>
    </>
  );
}
