"use client";

import { useEffect, useSyncExternalStore } from "react";
import { io, type Socket } from "socket.io-client";
import { normalizeReferralCode } from "./referral";

/** フレンドの一覧。画面のどこから使っても中身は1つ(ヘッダーのボタンの数字と、開いた中身がずれないように)。 */

const SERVER_URL = process.env["NEXT_PUBLIC_SERVER_URL"] ?? "http://localhost:4000";

export interface FriendPerson {
  userId: string;
  displayName: string;
  avatarKey: string | null;
  rating: number;
  online: boolean;
  lastLoginAt: string | null;
}
export interface Friend extends FriendPerson {
  playing: boolean;
  /** 特訓・解き直しの途中。 */
  training?: boolean;
  /** 「プレイを見る」を押せるなら "OK"。押せないときは理由。 */
  watch?: "OK" | "NOT_PLAYING" | "SAME_GAME" | "OFF";
  unread: number;
  lastMessage: { text: string; at: string; mine: boolean } | null;
}
export interface FriendsData {
  code: string;
  friends: Friend[];
  incoming: FriendPerson[];
  outgoing: FriendPerson[];
  /** フレンドに自分のプレイを見せるか。 */
  allowWatch?: boolean;
  /** いま自分のプレイを見ている人の名前。 */
  watchers?: string[];
}

let data: FriendsData | null = null;
let token: string | null = null;
let socket: Socket | null = null;
let users = 0;
const listeners = new Set<() => void>();

function set(next: FriendsData | null): void {
  data = next;
  for (const l of listeners) l();
}

async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${SERVER_URL}/api/friends${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(String(res.status));
  return (await res.json()) as T;
}

export async function reloadFriends(): Promise<void> {
  if (!token) return;
  const asked = token;
  const next = await api<FriendsData>("").catch(() => null);
  if (next && token === asked) set(next);
}

function connect(): void {
  // 相手の動き(申請・承認)をすぐ出すための細い線。対局の通信とは別。
  socket = io(SERVER_URL, { auth: (cb) => cb({ accessToken: token }), transports: ["websocket", "polling"], reconnectionDelayMax: 15_000 });
  socket.on("connect", () => {
    socket?.emit("friendsHello");
    if (drilling > 0) socket?.emit("drillStart");
    void reloadFriends();
  });
  socket.on("friendsChanged", () => void reloadFriends());
  socket.on("watchers", (e: { names: string[] }) => data && set({ ...data, watchers: e.names }));
  socket.on("friendPlaying", (e: PlayingFriend) => {
    void reloadFriends();
    if (watchOpener) for (const l of playingListeners) l(e);
  });
  socket.on("dm", (e: { userId: string; message: DmMessage }) => receiveDm(e.userId, e.message));
}

export interface DmMessage {
  id: string;
  mine: boolean;
  text: string;
  at: string;
}
const dmListeners = new Set<(userId: string, message: DmMessage) => void>();
/** いま開いている会話の相手。開いている間に届いたものは、読んだことにする。 */
let openThread: string | null = null;

function receiveDm(userId: string, message: DmMessage): void {
  for (const l of dmListeners) l(userId, message);
  const known = data?.friends.some((f) => f.userId === userId);
  if (!data || !known) return void reloadFriends();
  const seen = message.mine || openThread === userId;
  if (!message.mine && seen) void api("/read", { userId }).catch(() => undefined);
  set({
    ...data,
    friends: data.friends.map((f) =>
      f.userId === userId ? { ...f, unread: seen ? f.unread : f.unread + 1, lastMessage: { text: message.text, at: message.at, mine: message.mine } } : f,
    ),
  });
}

/** 会話を開いている間だけ呼んでおく。戻り値で閉じる。 */
export function openDm(userId: string, onMessage: (message: DmMessage) => void): () => void {
  openThread = userId;
  const listener = (from: string, message: DmMessage) => from === userId && onMessage(message);
  dmListeners.add(listener);
  return () => {
    dmListeners.delete(listener);
    if (openThread === userId) openThread = null;
  };
}

/** 新しい方から50件。before を渡すと、それより前の50件。 */
export async function fetchDms(userId: string, before?: string): Promise<DmMessage[]> {
  const q = new URLSearchParams({ userId, ...(before ? { before } : {}) });
  const { messages } = await api<{ messages: DmMessage[] }>(`/messages?${q.toString()}`);
  if (data) set({ ...data, friends: data.friends.map((f) => (f.userId === userId ? { ...f, unread: 0 } : f)) });
  return messages;
}

export async function sendDm(userId: string, text: string): Promise<DmMessage> {
  const { message } = await api<{ message: DmMessage }>("/messages", { userId, text });
  return message;
}

/** ログイン中の一覧。使っている画面がある間だけつなぐ。 */
export function useFriends(accessToken: string | null | undefined): FriendsData | null {
  useEffect(() => {
    if (!accessToken) return;
    if (token !== accessToken) {
      const first = token === null;
      token = accessToken;
      if (first) set(null);
    }
    users += 1;
    if (!socket) connect();
    return () => {
      users -= 1;
      // 画面を移るときは次の画面がすぐ使い始めるので、少し待ってから切る。
      window.setTimeout(() => {
        if (users > 0) return;
        socket?.disconnect();
        socket = null;
        token = null;
      }, 1000);
    };
  }, [accessToken]);
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => data,
    () => null,
  );
}

export type FriendRequestResult =
  | { ok: true; status: "requested" | "accepted"; friend: { userId: string; displayName: string } }
  | { ok: false; reason: "invalid" | "self" | "already" | "limit" | "busy" | "failed" };

export async function requestFriend(code: string, accessToken?: string): Promise<FriendRequestResult> {
  token ??= accessToken ?? null;
  const result = await api<FriendRequestResult>("/request", { code: normalizeReferralCode(code) }).catch(
    () => ({ ok: false, reason: "failed" }) as const,
  );
  if (result.ok) void reloadFriends();
  return result;
}

export async function respondFriend(userId: string, accept: boolean): Promise<void> {
  await api("/respond", { userId, accept }).catch(() => undefined);
  await reloadFriends();
}

export async function removeFriend(userId: string): Promise<void> {
  await api("/remove", { userId }).catch(() => undefined);
  await reloadFriends();
}

export async function setAllowWatch(allowWatch: boolean): Promise<void> {
  if (data) set({ ...data, allowWatch });
  await api("/settings", { allowWatch }).catch(() => undefined);
  await reloadFriends();
}

/** 特訓の画面が開いている数。つなぎ直したときに、特訓中だと伝え直す。 */
let drilling = 0;
/**
 * 特訓・解き直しの画面を、見ているフレンドへ映す(オーナー確定 2026-12-26)。
 * だれも見ていない間は何も送らない。view は参照が変わったときだけ送るので、呼ぶ側で useMemo する。
 */
export function useDrillBroadcast(accessToken: string | undefined, view: unknown): string[] {
  const watchers = useFriends(accessToken)?.watchers ?? NOBODY;
  useEffect(() => {
    if (!accessToken) return;
    drilling += 1;
    socket?.emit("drillStart");
    return () => {
      drilling -= 1;
      if (drilling === 0) socket?.emit("drillEnd");
    };
  }, [accessToken]);
  // 見る人が増えたときも(watchers が変わるので)送り直す。
  useEffect(() => {
    if (watchers.length > 0 && view) socket?.emit("drillView", view);
  }, [watchers, view]);
  return watchers;
}
const NOBODY: string[] = [];

/** 新しい会話を上に。まだ話していないフレンドも、下に並べて選べるようにする。 */
export function sortChats(d: FriendsData | null): Friend[] {
  return [...(d?.friends ?? [])].sort((a, b) => (b.lastMessage?.at ?? "").localeCompare(a.lastMessage?.at ?? ""));
}

export interface WatchTarget {
  userId: string;
  displayName: string;
}
export interface PlayingFriend extends WatchTarget {
  avatarKey: string | null;
}
const playingListeners = new Set<(friend: PlayingFriend) => void>();
/** フレンドがプレイを始めたとき(FriendPlayingBanner が使う)。 */
export function onFriendPlaying(listener: (friend: PlayingFriend) => void): () => void {
  playingListeners.add(listener);
  return () => playingListeners.delete(listener);
}
/** 通知を押したときの「プレイを見る」の開き方。null の間(自分の対局・待合)は通知を出さない。 */
let watchOpener: ((target: WatchTarget) => void) | null = watchFromHome;
export function useWatchOpener(open: ((target: WatchTarget) => void) | null): void {
  useEffect(() => {
    watchOpener = open;
    return () => {
      watchOpener = watchFromHome;
    };
  }, [open]);
}
export function openWatch(target: WatchTarget): void {
  watchOpener?.(target);
}

const WATCH_KEY = "pendingWatch";
/** ホーム以外の画面から「プレイを見る」を押したとき。ホームへ移ってから開く。 */
export function watchFromHome(target: WatchTarget): void {
  window.sessionStorage.setItem(WATCH_KEY, JSON.stringify(target));
  window.location.assign("/");
}
export function takePendingWatch(): WatchTarget | null {
  const raw = window.sessionStorage.getItem(WATCH_KEY);
  window.sessionStorage.removeItem(WATCH_KEY);
  return raw ? (JSON.parse(raw) as WatchTarget) : null;
}

/** 読み取った文字からフレンドコードを取り出す(招待リンクか、コードそのもの)。 */
export function codeFromQr(text: string): string | null {
  const ref = /[?&]ref=([A-Za-z0-9]+)/.exec(text)?.[1];
  const raw = ref ?? (/^[A-Za-z0-9]{6,16}$/.test(text.trim()) ? text.trim() : null);
  return raw ? normalizeReferralCode(raw) : null;
}

/** 画像から QR コードを探す。読み取りの部品は使うときだけ読み込む。 */
export async function readQr(source: CanvasImageSource, width: number, height: number, maxSide = 1000): Promise<string | null> {
  if (!width || !height) return null;
  const { default: jsQR } = await import("jsqr");
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  // 透明な画像(書き出した QR など)でも読めるように、下を白で塗る。
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(source, 0, 0, w, h);
  return jsQR(ctx.getImageData(0, 0, w, h).data, w, h)?.data ?? null;
}

/** 写真(カメラロール)から QR コードを読む。小さく写っていることがあるので、細かさを変えて試す。 */
export async function readQrFromFile(file: File): Promise<string | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    for (const side of [800, 1600, 400]) {
      const text = await readQr(img, img.naturalWidth, img.naturalHeight, side);
      if (text) return text;
    }
    return null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
