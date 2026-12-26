"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { Icon } from "@/components/Icon";
import { Sheet, SheetBody } from "@/components/ui/Modal";
import { NOTICE_BUTTON, NOTICE_TITLE, noticeText, unseenNotices, type Notice } from "@/data/notices";
import { useI18n } from "@/lib/i18n";
import { markNoticeSeen, type Profile } from "@/lib/profile";

const SEEN_KEY = "noticeSeen";
function localSeen(userId: string): number {
  try {
    return Number(localStorage.getItem(`${SEEN_KEY}:${userId}`)) || 0;
  } catch {
    return 0;
  }
}

/**
 * 「できるようになったこと」のお知らせ。ホームに来たときに、1人1回だけ出す(中身は data/notices.ts)。
 * 見たかどうかはサーバーに残すので、別の端末でも2回目は出ない。通信が切れたときのために端末にも残す。
 */
export function NoticeSheet({ profile, accessToken }: { profile: Profile; accessToken: string }) {
  const { locale } = useI18n();
  const [queue, setQueue] = useState<Notice[]>([]);
  const current = queue[0];
  /** 出している途中でプロフィールを取り直しても、引っ込めない。 */
  const checked = useRef(false);

  useEffect(() => {
    // サーバーがまだ古い版の間は、見たことを残せないので出さない。
    if (checked.current || profile.noticeSeen === undefined || !profile.createdAt) return;
    checked.current = true;
    setQueue(unseenNotices(Math.max(profile.noticeSeen, localSeen(profile.id)), profile.createdAt, Date.now()));
  }, [profile]);

  useEffect(() => {
    if (!current) return;
    try {
      localStorage.setItem(`${SEEN_KEY}:${profile.id}`, String(current.id));
    } catch {
      /* 端末に残せなくても、サーバーには残る */
    }
    void markNoticeSeen(accessToken, current.id);
  }, [current, profile.id, accessToken]);

  const close = () => setQueue((q) => q.slice(1));
  return (
    <AnimatePresence mode="wait">
      {current && (
        <Sheet key={current.id} onClose={close} label={noticeText(NOTICE_TITLE, locale)} z="z-[75]">
          <SheetBody className="px-7 pt-5">
            <h2 className="whitespace-pre-line text-center text-[27px] font-black leading-[1.2] tracking-[-0.03em] text-fg">{noticeText(NOTICE_TITLE, locale)}</h2>
            <ul className="mt-8 space-y-6 pb-2">
              {current.items.map((item) => (
                <li key={item.icon} className="flex items-center gap-4">
                  <Icon name={item.icon} className="h-8 w-8 shrink-0 text-fg" />
                  <div className="min-w-0 flex-1">
                    <h3 className="text-[15px] font-black leading-snug text-fg">{noticeText(item.title, locale)}</h3>
                    <p className="mt-0.5 text-balance text-[13px] font-medium leading-[1.55] text-fg-2">{noticeText(item.body, locale)}</p>
                  </div>
                </li>
              ))}
            </ul>
          </SheetBody>
          <div className="shrink-0 px-6 pb-6 pt-5">
            <button type="button" onClick={close} className="glass-btn pressable-lg h-[52px] w-full bg-accent text-[16px] font-black text-on-accent shadow-glow">
              {noticeText(NOTICE_BUTTON, locale)}
            </button>
          </div>
        </Sheet>
      )}
    </AnimatePresence>
  );
}
