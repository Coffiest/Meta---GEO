"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Sheet, SheetHeader } from "@/components/ui/Modal";
import { SegmentedTabs } from "@/components/ui/SegmentedTabs";
import { Switch } from "@/components/ui/Switch";
import { sortChats, type FriendsData } from "@/lib/friends";
import { useI18n } from "@/lib/i18n";
import type { ChatMessage, SeatPlayerInfo } from "@/lib/socket";
import { Avatar } from "./Avatar";
import { DmThread } from "./friends/DmThread";
import { ChatRow } from "./friends/FriendsButton";
import { Icon } from "./Icon";
import { PlayerName } from "./PlayerName";

/**
 * 対局中のチャット。「この卓」(同卓の全員)と「フレンド」(DM)をタブで切り替える(オーナー指示 2026-12-23)。
 * 卓のチャットは、右上のスイッチで自分の画面だけ消せる(吹き出しも出なくなる)。
 */
export function GameChatSheet({
  table,
  friends,
  onClose,
  z = "z-50",
  title,
}: {
  /** チャットの無い卓(フレンド対戦で切っているとき)は null。フレンドとの DM だけになる。 */
  table: {
    messages: ChatMessage[];
    players: Record<number, SeatPlayerInfo>;
    myUserId: string | null;
    shown: boolean;
    /** 続けて送りすぎて、いまの1つが届かなかった。 */
    limited: boolean;
    onShownChange: (shown: boolean) => void;
    onSend: (text: string) => void;
    onPlayerTap: (player: SeatPlayerInfo) => void;
  } | null;
  friends: FriendsData | null;
  onClose: () => void;
  z?: string;
  title?: string;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<"table" | "friends">(table ? "table" : "friends");
  const [threadId, setThreadId] = useState<string | null>(null);
  const thread = friends?.friends.find((f) => f.userId === threadId) ?? null;
  const unread = friends?.friends.reduce((n, f) => n + f.unread, 0) ?? 0;
  const chats = sortChats(friends);

  return (
    <Sheet onClose={onClose} z={z} label={title ?? t("seat.chat")} className="h-[72dvh]">
      <SheetHeader title={title ?? t("seat.chat")} />
      {table && (
        <SegmentedTabs
          className="mx-4 mb-2 shrink-0"
          ariaLabel={t("seat.chat")}
          items={[
            { key: "table", label: t("chat.table") },
            { key: "friends", label: unread > 0 ? `${t("friends.tab.friends")} (${unread > 99 ? "99+" : unread})` : t("friends.tab.friends") },
          ]}
          value={tab}
          onChange={setTab}
        />
      )}
      {tab === "table" && table ? (
        <TableChat {...table} />
      ) : thread ? (
        <>
          <button
            type="button"
            onClick={() => setThreadId(null)}
            aria-label={t("friends.back")}
            className="pressable flex min-h-[44px] shrink-0 items-center gap-2 px-4 text-left text-[14px] font-bold text-fg"
          >
            <Icon name="chevron-left" className="h-[18px] w-[18px]" />
            <PlayerName userId={thread.userId} name={thread.displayName} />
          </button>
          <DmThread key={thread.userId} userId={thread.userId} className="flex-1" />
        </>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
          {chats.length === 0 ? (
            <p className="px-4 py-12 text-center text-[13px] leading-relaxed text-fg-2">{t("friends.dmEmpty")}</p>
          ) : (
            chats.map((f) => <ChatRow key={f.userId} friend={f} onOpen={() => setThreadId(f.userId)} />)
          )}
        </div>
      )}
    </Sheet>
  );
}

function TableChat({
  messages,
  players,
  myUserId,
  shown,
  limited,
  onShownChange,
  onSend,
  onPlayerTap,
}: NonNullable<Parameters<typeof GameChatSheet>[0]["table"]>) {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState("");
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [messages.length, shown]);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!draft.trim()) return;
    onSend(draft);
    setDraft("");
  }

  return (
    <>
      <div className="flex min-h-[44px] shrink-0 items-center gap-3 px-4">
        <span className="min-w-0 flex-1 text-[12.5px] font-semibold text-fg-2">{t("chat.show")}</span>
        <Switch on={shown} onToggle={onShownChange} label={t("chat.show")} />
      </div>
      <div ref={box} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-3">
        {!shown || messages.length === 0 ? (
          <p className="py-12 text-center text-[13px] leading-relaxed text-fg-3">{t(shown ? "chat.empty" : "chat.hidden")}</p>
        ) : (
          messages.map((m, i) => {
            const mine = m.userId === myUserId;
            // 席が変わっても本人の絵になるように、席ではなく人で引く。
            const player = Object.values(players).find((p) => p.userId === m.userId);
            return (
              <div key={i} className={`flex items-end gap-2 ${mine ? "flex-row-reverse" : "flex-row"}`}>
                <button
                  type="button"
                  disabled={mine || !player}
                  onClick={() => player && onPlayerTap(player)}
                  aria-label={m.displayName}
                  className="pressable relative shrink-0 before:absolute before:-inset-2 before:content-['']"
                >
                  <Avatar userId={m.userId} avatarKey={player?.avatarKey ?? null} displayName={m.displayName} size={30} frame={player?.frame ?? null} />
                </button>
                <div className={`flex min-w-0 max-w-[78%] flex-col ${mine ? "items-end" : "items-start"}`}>
                  {!mine && messages[i - 1]?.userId !== m.userId && (
                    <span className="mb-0.5 max-w-full truncate px-1 text-[11px] font-bold text-fg-3">
                      <PlayerName userId={m.userId} name={m.displayName} />
                    </span>
                  )}
                  <p
                    className={`max-w-full break-words rounded-[18px] px-3.5 py-2 text-[14px] leading-snug [overflow-wrap:anywhere] ${
                      mine ? "bg-fg text-ink" : "bg-white/[0.12] text-fg"
                    }`}
                  >
                    {m.text}
                  </p>
                </div>
              </div>
            );
          })
        )}
      </div>
      {limited && (
        <p role="status" className="shrink-0 px-4 pt-1 text-[12px] font-semibold leading-snug text-crimson-300">
          {t("chat.limit")}
        </p>
      )}
      {shown && (
        <form onSubmit={submit} className="flex shrink-0 items-center gap-2 px-3 pb-3 pt-2">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={120}
            aria-label={t("friends.dmPlaceholder")}
            placeholder={t("chat.placeholder")}
            autoComplete="off"
            enterKeyHint="send"
            className="input-inset h-11 min-w-0 flex-1 rounded-full px-4 text-[16px] text-fg placeholder:text-[14px] placeholder:text-fg-3 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!draft.trim()}
            aria-label={t("friends.dmSend")}
            className="glass-btn pressable flex h-11 w-11 shrink-0 items-center justify-center bg-accent text-on-accent disabled:opacity-40"
          >
            <Icon name="send" className="h-5 w-5" />
          </button>
        </form>
      )}
    </>
  );
}
