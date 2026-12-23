"use client";

import { useState } from "react";
import { AnimatePresence } from "framer-motion";
import { useI18n } from "@/lib/i18n";
import type { WatchTarget } from "@/lib/friends";
import { Icon } from "../Icon";
import { Sheet, SheetHeader } from "../ui/Modal";
import { DmThread } from "./DmThread";

/** フレンドのプレイを見ている間の下のバー。高さはアクションバーと同じ(卓の大きさを変えない)。見ながら DM を送れる。 */
export function FriendWatchBar({ target, onStop }: { target: WatchTarget; onStop: () => void }) {
  const { t } = useI18n();
  const [chatting, setChatting] = useState(false);
  return (
    <div className="safe-area-bottom px-3 pb-2 pt-1">
      <div className="mx-auto flex h-[132px] max-w-md flex-col justify-between gap-[5px] px-3 py-2">
        <div className="flex flex-1 flex-col items-center justify-center text-center">
          <span className="flex max-w-full items-center gap-1.5 text-[13px] font-bold text-fg">
            <Icon name="eye" className="h-4 w-4 shrink-0 text-fg-2" />
            <span className="truncate">{t("friends.watching", { name: target.displayName })}</span>
          </span>
          <span className="mt-1 text-[11px] font-semibold text-fg-3">{t("friends.watchNote")}</span>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={onStop} className="glass-btn pressable flex h-[50px] flex-1 items-center justify-center bg-white/[0.12] text-[13px] font-bold text-fg">
            {t("friends.watchStop")}
          </button>
          <button
            type="button"
            onClick={() => setChatting(true)}
            className="glass-btn pressable flex h-[50px] flex-1 items-center justify-center gap-1.5 bg-accent text-[13px] font-bold text-on-accent"
          >
            <Icon name="chat" className="h-[18px] w-[18px]" />
            {t("friends.dmStart")}
          </button>
        </div>
      </div>
      <AnimatePresence>
        {chatting && (
          <Sheet key="dm" label={target.displayName} onClose={() => setChatting(false)}>
            <SheetHeader title={target.displayName} />
            <DmThread userId={target.userId} />
          </Sheet>
        )}
      </AnimatePresence>
    </div>
  );
}
