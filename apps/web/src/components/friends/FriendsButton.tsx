"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence } from "framer-motion";
import { useI18n } from "@/lib/i18n";
import {
  codeFromQr,
  readQrFromFile,
  reloadFriends,
  removeFriend,
  requestFriend,
  respondFriend,
  setAllowWatch,
  useFriends,
  watchFromHome,
  type Friend,
  type FriendPerson,
  type FriendsData,
  type WatchTarget,
} from "@/lib/friends";
import { buildInviteUrl, takePendingFriendCode } from "@/lib/referral";
import { Avatar } from "../Avatar";
import { TOUR_DONE_EVENT, hasTourBeenSeen } from "../CoachTour";
import { HeaderIconButton } from "../Header";
import { Icon, type IconName } from "../Icon";
import { PlayerDetailModal } from "../PlayerDetailModal";
import { PlayerName } from "../PlayerName";
import { Switch } from "../ui/Switch";
import { AlertDialog, Popover } from "../ui/Modal";
import { SegmentedTabs } from "../ui/SegmentedTabs";
import { DmThread, dmTime } from "./DmThread";
import { QrCode, QrScanner, qrImage } from "./QrCode";

/**
 * ヘッダーのフレンドのボタン。押すと吹き出しが開き、フレンドの一覧と追加ができる(オーナー指示 2026-12-23)。
 * 数字は、まだ答えていない申請と、まだ読んでいない DM の数。
 */
export function FriendsButton({ accessToken, onWatch = watchFromHome }: { accessToken: string; onWatch?: (target: WatchTarget) => void }) {
  const { t } = useI18n();
  const data = useFriends(accessToken);
  const anchor = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const waiting = (data?.incoming.length ?? 0) + (data?.friends.reduce((n, f) => n + f.unread, 0) ?? 0);

  // 友だちのリンク(QR を含む)から来た人には、コードを入れた状態で追加の画面を出す。申請は本人が押して送る。
  // 初めての人には、使い方の案内が終わってから出す。
  useEffect(() => {
    const check = () => {
      const code = hasTourBeenSeen() ? takePendingFriendCode() : null;
      if (!code) return;
      setInviteCode(code);
      setOpen(true);
    };
    check();
    window.addEventListener(TOUR_DONE_EVENT, check);
    return () => window.removeEventListener(TOUR_DONE_EVENT, check);
  }, []);

  return (
    <>
      <span ref={anchor} className="relative inline-flex">
        <HeaderIconButton
          onClick={() => {
            setOpen(true);
            void reloadFriends();
          }}
          ariaLabel={waiting > 0 ? `${t("friends.open")} (${waiting})` : t("friends.open")}
        >
          <Icon name="group" className="h-[21px] w-[21px] text-fg" />
        </HeaderIconButton>
        {waiting > 0 && <CountBadge n={waiting} className="pointer-events-none absolute -right-1 -top-1" />}
      </span>
      <AnimatePresence>
        {open && (
          <Popover
            key="friends"
            anchor={anchor}
            label={t("friends.title")}
            onClose={() => {
              setOpen(false);
              setInviteCode(null);
            }}
          >
            <FriendsPanel data={data} accessToken={accessToken} inviteCode={inviteCode} onWatch={onWatch} />
          </Popover>
        )}
      </AnimatePresence>
    </>
  );
}

export function CountBadge({ n, className = "" }: { n: number; className?: string }) {
  return (
    <span className={`flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-fg px-1 text-[11px] font-bold tabular-nums leading-none text-ink ${className}`}>
      {n > 99 ? "99+" : n}
    </span>
  );
}

function FriendsPanel({
  data,
  accessToken,
  inviteCode,
  onWatch,
}: {
  data: FriendsData | null;
  accessToken: string;
  inviteCode: string | null;
  onWatch: (target: WatchTarget) => void;
}) {
  const { t } = useI18n();
  const [adding, setAdding] = useState(inviteCode !== null);
  const [tab, setTab] = useState<"friends" | "dm">("friends");
  const [thread, setThread] = useState<Friend | null>(null);
  const [detail, setDetail] = useState<FriendPerson | null>(null);
  const [removing, setRemoving] = useState<Friend | null>(null);
  /** 「プレイを見る」を押したが見られなかった人(理由を行の下に出す)。 */
  const [refused, setRefused] = useState<string | null>(null);

  if (thread) {
    return (
      <>
        <PanelHeader
          title={<PlayerName userId={thread.userId} name={thread.displayName} />}
          onBack={() => setThread(null)}
          trailing={<RoundButton icon="user" label={t("friends.profile")} onClick={() => setDetail(thread)} />}
        />
        <DmThread key={thread.userId} userId={thread.userId} />
        <AnimatePresence>
          {detail && <PlayerDetailModal key="detail" target={detail} accessToken={accessToken} onClose={() => setDetail(null)} />}
        </AnimatePresence>
      </>
    );
  }

  const unread = data?.friends.reduce((n, f) => n + f.unread, 0) ?? 0;
  const withCount = (label: string, n: number) => (n > 0 ? `${label} (${n > 99 ? "99+" : n})` : label);
  // 新しい会話を上に。まだ話していないフレンドも、下に並べて選べるようにする。
  const chats = [...(data?.friends ?? [])].sort((a, b) => (b.lastMessage?.at ?? "").localeCompare(a.lastMessage?.at ?? ""));

  return (
    <>
      <PanelHeader
        title={adding ? t("friends.add") : t("friends.title")}
        {...(adding ? { onBack: () => setAdding(false) } : {})}
        trailing={!adding && <RoundButton icon="user-plus" label={t("friends.add")} onClick={() => setAdding(true)} />}
      />
      {!adding && (
        <SegmentedTabs
          className="mx-4 mb-2 shrink-0"
          ariaLabel={t("friends.title")}
          items={[
            { key: "friends", label: withCount(t("friends.tab.friends"), data?.incoming.length ?? 0) },
            { key: "dm", label: withCount(t("friends.tab.dm"), unread) },
          ]}
          value={tab}
          onChange={setTab}
        />
      )}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
        {adding ? (
          <AddFriend code={data?.code ?? null} initial={inviteCode ?? ""} />
        ) : tab === "dm" ? (
          data &&
          (chats.length === 0 ? (
            <p className="px-4 py-12 text-center text-[13px] leading-relaxed text-fg-2">{t("friends.dmEmpty")}</p>
          ) : (
            chats.map((f) => <ChatRow key={f.userId} friend={f} onOpen={() => setThread(f)} />)
          ))
        ) : (
          data && (
            <>
              {data.incoming.length > 0 && (
                <Section title={t("friends.incoming")}>
                  {data.incoming.map((p) => (
                    <PersonRow key={p.userId} person={p} onAvatar={() => setDetail(p)}>
                      <SmallButton onClick={() => void respondFriend(p.userId, false)}>{t("friends.decline")}</SmallButton>
                      <SmallButton strong onClick={() => void respondFriend(p.userId, true)}>
                        {t("friends.accept")}
                      </SmallButton>
                    </PersonRow>
                  ))}
                  <p className="mt-1 text-[11px] leading-relaxed text-fg-3">{t("friends.notice")}</p>
                </Section>
              )}
              {data.friends.length === 0 && data.incoming.length === 0 && (
                <div className="flex flex-col items-center gap-4 px-4 py-12 text-center">
                  <Icon name="group" className="h-9 w-9 text-fg-3" />
                  <p className="text-[13px] leading-relaxed text-fg-2">{t("friends.empty")}</p>
                  <button
                    type="button"
                    onClick={() => setAdding(true)}
                    className="glass-btn pressable h-11 bg-accent px-6 text-[14px] font-bold text-on-accent"
                  >
                    {t("friends.add")}
                  </button>
                </div>
              )}
              {data.friends.map((f) => (
                <div key={f.userId} className="border-b border-line py-2.5 last:border-b-0">
                  <PersonRow person={f} bare onAvatar={() => setDetail(f)}>
                    <RoundButton icon="chat" label={t("friends.dmStart")} onClick={() => setThread(f)} />
                    <RoundButton icon="more" label={t("friends.remove")} onClick={() => setRemoving(f)} />
                  </PersonRow>
                  {/* 見られないときも場所は残し、押すと理由を出す。 */}
                  <button
                    type="button"
                    onClick={() => (f.watch === "OK" ? onWatch({ userId: f.userId, displayName: f.displayName }) : setRefused(f.userId))}
                    className={`glass-btn pressable mt-2 flex h-10 w-full items-center justify-center gap-2 text-[13px] font-bold ${
                      f.watch === "OK" ? "bg-fg text-ink" : "bg-white/[0.06] text-fg-3"
                    }`}
                  >
                    <Icon name="eye" className="h-[18px] w-[18px]" />
                    {t("friends.watch")}
                  </button>
                  {refused === f.userId && f.watch !== "OK" && (
                    <p role="status" className="mt-1.5 text-[11.5px] leading-relaxed text-fg-2">
                      {t(`friends.watch.${f.watch ?? "NOT_PLAYING"}`)}
                    </p>
                  )}
                </div>
              ))}
              {data.friends.length > 0 && (
                <div className="flex items-center gap-3 border-t border-line py-3">
                  <span className="min-w-0 flex-1 text-[13px] font-semibold leading-snug text-fg">{t("friends.allowWatch")}</span>
                  <Switch on={data.allowWatch ?? true} onToggle={(on) => void setAllowWatch(on)} label={t("friends.allowWatch")} />
                </div>
              )}
              {data.outgoing.length > 0 && (
                <Section title={t("friends.outgoing")}>
                  {data.outgoing.map((p) => (
                    <PersonRow key={p.userId} person={p} quiet>
                      <SmallButton onClick={() => void removeFriend(p.userId)}>{t("friends.cancel")}</SmallButton>
                    </PersonRow>
                  ))}
                </Section>
              )}
            </>
          )
        )}
      </div>
      <AnimatePresence>
        {removing && (
          <AlertDialog
            key="remove"
            label={t("friends.remove")}
            message={t("friends.removeConfirm", { name: removing.displayName })}
            onClose={() => setRemoving(null)}
            actions={[
              { label: t("friends.keep"), onClick: () => setRemoving(null) },
              {
                label: t("friends.remove"),
                tone: "danger",
                onClick: () => {
                  void removeFriend(removing.userId);
                  setRemoving(null);
                },
              },
            ]}
          />
        )}
        {detail && <PlayerDetailModal key="detail" target={detail} accessToken={accessToken} onClose={() => setDetail(null)} />}
      </AnimatePresence>
    </>
  );
}

/** 会話の一覧の1行。最後の1通と時刻、読んでいない数。 */
function ChatRow({ friend, onOpen }: { friend: Friend; onOpen: () => void }) {
  const { t } = useI18n();
  const last = friend.lastMessage;
  return (
    <button type="button" onClick={onOpen} className="pressable-lg flex w-full items-center gap-3 border-b border-line py-2.5 text-left last:border-b-0">
      <Avatar avatarKey={friend.avatarKey} displayName={friend.displayName} size={42} userId={friend.userId} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-bold text-fg">
          <PlayerName userId={friend.userId} name={friend.displayName} />
        </span>
        <span className={`block truncate text-[12px] ${friend.unread > 0 ? "font-bold text-fg" : "text-fg-3"}`}>{last ? last.text : t("friends.dmStart")}</span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        {last && <span className="text-[10.5px] tabular-nums text-fg-3">{dmTime(last.at)}</span>}
        {friend.unread > 0 && <CountBadge n={friend.unread} />}
      </span>
    </button>
  );
}

function PanelHeader({ title, onBack, trailing }: { title: ReactNode; onBack?: () => void; trailing?: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="flex min-h-[60px] shrink-0 items-center gap-3 px-4 py-2">
      {onBack && <RoundButton icon="chevron-left" label={t("friends.back")} onClick={onBack} />}
      <h2 className="min-w-0 flex-1 truncate text-[18px] font-bold tracking-[-0.02em] text-fg">{title}</h2>
      {trailing}
    </div>
  );
}

function RoundButton({ icon, label, onClick }: { icon: IconName; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="glass-btn pressable flex h-9 w-9 shrink-0 items-center justify-center bg-white/[0.12] text-fg before:absolute before:-inset-1 before:content-['']"
    >
      <Icon name={icon} className="h-[18px] w-[18px]" />
    </button>
  );
}

function SmallButton({ onClick, strong = false, children }: { onClick: () => void; strong?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`glass-btn pressable h-9 shrink-0 whitespace-nowrap px-3.5 text-[12.5px] font-bold ${strong ? "bg-fg text-ink" : "bg-white/[0.12] text-fg"}`}
    >
      {children}
    </button>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-3 mt-1">
      <h3 className="mb-1 text-[12px] font-bold text-fg-2">{title}</h3>
      {children}
    </section>
  );
}

function PersonRow({
  person,
  quiet = false,
  bare = false,
  onAvatar,
  children,
}: {
  person: FriendPerson & { playing?: boolean };
  /** 状態を出さない(申請中の人)。 */
  quiet?: boolean;
  /** 区切り線と余白を外側に任せる。 */
  bare?: boolean;
  onAvatar?: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className={`flex items-center gap-3 ${bare ? "" : "border-b border-line py-2.5 last:border-b-0"}`}>
      <button type="button" onClick={onAvatar} disabled={!onAvatar} aria-label={person.displayName} className="shrink-0 rounded-full">
        <Avatar avatarKey={person.avatarKey} displayName={person.displayName} size={42} userId={person.userId} />
      </button>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] font-bold text-fg">
          <PlayerName userId={person.userId} name={person.displayName} />
        </p>
        {!quiet && (
          <p className="truncate text-[11.5px] text-fg-3">
            <span className="tabular-nums">({person.rating})</span>{" "}
            <span className={person.playing || person.online ? "font-bold text-mint-400" : ""}>
              {t(person.playing ? "friends.playing" : person.online ? "friends.online" : "friends.offline")}
            </span>
          </p>
        )}
      </div>
      {children}
    </div>
  );
}

function AddFriend({ code, initial }: { code: string | null; initial: string }) {
  const { t } = useI18n();
  const [input, setInput] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const file = useRef<HTMLInputElement>(null);

  async function send(raw: string) {
    if (busy || !raw.trim()) return;
    setBusy(true);
    setMessage(null);
    const r = await requestFriend(raw);
    setBusy(false);
    if (r.ok) setInput("");
    setMessage(r.ok ? { ok: true, text: t(`friends.${r.status}`, { name: r.friend.displayName }) } : { ok: false, text: t(`friends.error.${r.reason}`) });
  }

  async function shareQr() {
    const image = code ? await qrImage(buildInviteUrl(code)) : null;
    if (!image) return;
    if (navigator.canShare?.({ files: [image] })) {
      await navigator.share({ files: [image] }).catch(() => undefined);
      return;
    }
    const url = URL.createObjectURL(image);
    const a = document.createElement("a");
    a.href = url;
    a.download = image.name;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  if (scanning) {
    return (
      <QrScanner
        onCode={(c) => {
          setScanning(false);
          setInput(c);
          void send(c);
        }}
        onError={() => {
          setScanning(false);
          setMessage({ ok: false, text: t("friends.error.camera") });
        }}
      />
    );
  }

  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
        className="flex gap-2"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value.toUpperCase())}
          aria-label={t("friends.enterCode")}
          placeholder={t("friends.enterCode")}
          maxLength={16}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          className="input-inset h-11 min-w-0 flex-1 rounded-full px-4 font-mono text-[16px] tracking-[0.08em] text-fg placeholder:text-[13px] placeholder:tracking-normal placeholder:text-fg-3 focus:outline-none"
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          className="glass-btn pressable h-11 shrink-0 bg-accent px-5 text-[14px] font-bold text-on-accent disabled:opacity-40"
        >
          {t("friends.send")}
        </button>
      </form>
      {message && (
        <p role="status" className={`mt-2 text-[12.5px] font-semibold leading-relaxed ${message.ok ? "text-mint-400" : "text-crimson-300"}`}>
          {message.text}
        </p>
      )}
      <div className="mt-2.5 grid grid-cols-2 gap-2">
        {(
          [
            ["camera", "friends.scan", () => (setMessage(null), setScanning(true))],
            ["photo", "friends.photo", () => file.current?.click()],
          ] as const
        ).map(([icon, key, run]) => (
          <button
            key={key}
            type="button"
            onClick={run}
            className="glass-btn pressable flex h-11 items-center justify-center gap-1.5 bg-white/[0.12] px-2 text-[12px] font-bold text-fg"
          >
            <Icon name={icon} className="h-4 w-4 shrink-0" />
            <span className="truncate">{t(key)}</span>
          </button>
        ))}
      </div>
      <input
        ref={file}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const picked = e.target.files?.[0];
          e.target.value = "";
          if (!picked) return;
          setMessage(null);
          void readQrFromFile(picked).then((text) => {
            const c = text ? codeFromQr(text) : null;
            if (!c) return setMessage({ ok: false, text: t("friends.error.qr") });
            setInput(c);
            void send(c);
          });
        }}
      />

      {code && (
        <div className="mt-4 flex flex-col items-center border-t border-line pt-4">
          <p className="text-[12px] font-bold text-fg-2">{t("friends.myCode")}</p>
          <div className="mt-2.5 h-[172px] w-[172px]">
            <QrCode text={buildInviteUrl(code)} label={t("friends.myCode")} />
          </div>
          <p className="mt-2 font-mono text-[22px] font-bold tracking-[0.14em] text-fg">{code}</p>
          <div className="mt-2.5 flex gap-2">
            <SmallButton
              onClick={() =>
                void navigator.clipboard?.writeText(code).then(() => {
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1500);
                })
              }
            >
              {t(copied ? "friends.copied" : "friends.copy")}
            </SmallButton>
            <SmallButton onClick={() => void shareQr()}>{t("friends.saveQr")}</SmallButton>
          </div>
        </div>
      )}
      <p className="mt-4 text-[11px] leading-relaxed text-fg-3">{t("friends.notice")}</p>
    </>
  );
}
