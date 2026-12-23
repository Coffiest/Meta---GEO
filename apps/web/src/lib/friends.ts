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
  unread: number;
  lastMessage: { text: string; at: string; mine: boolean } | null;
}
export interface FriendsData {
  code: string;
  friends: Friend[];
  incoming: FriendPerson[];
  outgoing: FriendPerson[];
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
    void reloadFriends();
  });
  socket.on("friendsChanged", () => void reloadFriends());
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
