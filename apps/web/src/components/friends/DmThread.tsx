"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { fetchDms, openDm, sendDm, type DmMessage } from "@/lib/friends";
import { Icon } from "../Icon";

const PAGE = 50;
const MAX = 300;

const pad = (n: number) => String(n).padStart(2, "0");
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
/** 今日なら時刻、それより前なら日付。 */
export function dmTime(iso: string): string {
  const d = new Date(iso);
  return sameDay(d, new Date()) ? `${d.getHours()}:${pad(d.getMinutes())}` : `${d.getMonth() + 1}/${d.getDate()}`;
}

/**
 * フレンド1人との会話。箱いっぱいに広がり、下に入力欄を置く。
 * ヘッダーの吹き出しと、対局中のチャットのシートの両方で使う。
 */
export function DmThread({ userId, className = "h-[440px]" }: { userId: string; className?: string }) {
  const { t } = useI18n();
  const [messages, setMessages] = useState<DmMessage[] | null>(null);
  const [more, setMore] = useState(false);
  const [text, setText] = useState("");
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  /** 前の会話を足したとき、読んでいた場所を動かさないための、足す前の高さ。 */
  const keep = useRef<number | null>(null);

  // 同じものが2度届いても(自分のほかの端末への通知など)1つにする。
  const add = (list: DmMessage[] | null, m: DmMessage) => (list?.some((x) => x.id === m.id) ? list : [...(list ?? []), m]);

  useEffect(() => {
    let alive = true;
    const close = openDm(userId, (m) => setMessages((list) => add(list, m)));
    fetchDms(userId)
      .then((list) => {
        if (!alive) return;
        setMessages(list);
        setMore(list.length === PAGE);
      })
      .catch(() => alive && setMessages((list) => list ?? []));
    return () => {
      alive = false;
      close();
    };
  }, [userId]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.scrollTop = keep.current === null ? el.scrollHeight : el.scrollHeight - keep.current;
    keep.current = null;
  }, [messages]);

  async function older() {
    const first = messages?.[0];
    if (!first) return;
    const list = await fetchDms(userId, first.at).catch(() => null);
    if (!list) return;
    keep.current = box.current?.scrollHeight ?? null;
    setMessages((now) => [...list, ...(now ?? [])]);
    setMore(list.length === PAGE);
  }

  async function send() {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const m = await sendDm(userId, body);
      setText("");
      setMessages((list) => add(list, m));
    } catch {
      setFailed(true);
    }
    setBusy(false);
  }

  return (
    <div className={`flex min-h-0 flex-col ${className}`}>
      <div ref={box} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-2">
        {more && (
          <button type="button" onClick={() => void older()} className="pressable mx-auto mb-2 block min-h-[36px] text-[12px] font-bold text-accent">
            {t("friends.dmOlder")}
          </button>
        )}
        {messages?.length === 0 && <p className="px-6 py-14 text-center text-[12.5px] leading-relaxed text-fg-3">{t("friends.dmFirst")}</p>}
        {messages?.map((m, i) => {
          const d = new Date(m.at);
          const prev = messages[i - 1];
          return (
            <div key={m.id}>
              {(!prev || !sameDay(new Date(prev.at), d)) && (
                <p className="py-2 text-center text-[10.5px] tabular-nums text-fg-3">
                  {d.getMonth() + 1}/{d.getDate()}
                </p>
              )}
              <div className={`mb-1.5 flex items-end gap-1.5 ${m.mine ? "flex-row-reverse" : ""}`}>
                <p
                  className={`max-w-[78%] whitespace-pre-wrap break-words rounded-[18px] px-3.5 py-2 text-[14px] leading-snug [overflow-wrap:anywhere] ${
                    m.mine ? "bg-fg text-ink" : "bg-white/[0.12] text-fg"
                  }`}
                >
                  {m.text}
                </p>
                <span className="shrink-0 text-[10px] tabular-nums text-fg-3">
                  {d.getHours()}:{pad(d.getMinutes())}
                </span>
              </div>
            </div>
          );
        })}
      </div>
      {failed && (
        <p role="status" className="shrink-0 px-4 pt-1 text-[12px] font-semibold leading-snug text-crimson-300">
          {t("friends.dmFailed")}
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
        className="flex shrink-0 items-center gap-2 px-3 pb-3 pt-2"
      >
        {/* 16px より小さいと、iPhone で入力のたびに画面が拡大される。 */}
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={MAX}
          aria-label={t("friends.dmPlaceholder")}
          placeholder={t("friends.dmPlaceholder")}
          autoComplete="off"
          enterKeyHint="send"
          className="input-inset h-11 min-w-0 flex-1 rounded-full px-4 text-[16px] text-fg placeholder:text-[14px] placeholder:text-fg-3 focus:outline-none"
        />
        <button
          type="submit"
          disabled={busy || !text.trim()}
          aria-label={t("friends.dmSend")}
          className="glass-btn pressable flex h-11 w-11 shrink-0 items-center justify-center bg-accent text-on-accent disabled:opacity-40"
        >
          <Icon name="send" className="h-5 w-5" />
        </button>
      </form>
    </div>
  );
}
