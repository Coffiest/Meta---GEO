import type { IncomingMessage, ServerResponse } from "node:http";
import type { Server, Socket } from "socket.io";
import {
  DM_MAX_LENGTH,
  getDirectMessages,
  getFriendsOverview,
  getOrCreateReferralCode,
  getPlayAudience,
  isUserBanned,
  markDirectMessagesRead,
  prisma,
  redeemReferralCode,
  removeFriend,
  requestFriendByCode,
  respondFriendRequest,
  sendDirectMessage,
  type FriendPerson,
} from "@meta-geo/db";
import { authAvailable, verifyAccessToken } from "./auth.js";
import { activeGames } from "./activeGames.js";
import { drillSessionOf, handleDrillConnection } from "./drillWatch.js";
import { friendWatch } from "./friendWatch.js";
import { RateLimiter } from "./rateLimiter.js";
import { readJsonBodyLimited } from "./httpBody.js";
import { networkHash } from "./lobbyApi.js";
import { playerPresence } from "./presence.js";
import { sendPushToUser } from "./push.js";

/**
 * フレンドと DM の受け口(ログイン必須)。中身の決まりは packages/db/src/friends.ts。
 *  GET  /api/friends                     → 自分のコード・フレンド・届いた申請・送った申請
 *  POST /api/friends/request   { code }
 *  POST /api/friends/respond   { userId, accept }
 *  POST /api/friends/remove    { userId }
 *  GET  /api/friends/messages?userId=&before=   → DM(開いたら読んだことにする)
 *  POST /api/friends/messages  { userId, text }
 *  POST /api/friends/read      { userId }
 *  POST /api/friends/settings  { allowWatch }   → フレンドに自分のプレイを見せるか
 * 変化はソケットで相手の画面へすぐ届ける(`friendsChanged` / `dm` / `friendPlaying`)。アプリを開いていなければプッシュ通知。
 */

let io: Server | null = null;

const userRoom = (userId: string) => `user:${userId}`;

export function initFriends(server: Server): void {
  io = server;
  friendWatch.onChange = (targetId, names) => notify(targetId, "watchers", { names });
  friendWatch.onPlayStarted = (userId) => {
    announcePlay(userId).catch((err) => console.error("[friends] announcePlay failed:", err));
  };
}

/** 同じ人の「プレイを始めました」は10分に1回まで(すぐ飛んで入り直すたびに出さない)。 */
const playLimit = new RateLimiter(1, 10 * 60_000);

/**
 * フレンドがプレイを始めたことを、いま見られるフレンドの画面の上に出す(オーナー指示 2026-12-24)。
 * 出さない相手: アプリを開いていない人 / 自分も対局中の人 / もうその人を見ている人。
 * プッシュ通知は送らない(通知の許可をもらう画面で、プライムタイムと招待以外は送らないと約束しているため)。
 */
async function announcePlay(userId: string): Promise<void> {
  if (!playLimit.allow(userId)) return;
  const who = await getPlayAudience(userId);
  if (!who) return;
  const { displayName, avatarKey } = who;
  for (const id of who.friendIds) {
    if (!isOpen(id) || activeGames.getActive(id) !== null || friendWatch.isWatching(id, userId)) continue;
    if (friendWatch.check(id, userId) === null) notify(id, "friendPlaying", { userId, displayName, avatarKey });
  }
}

/** アプリを開いている間だけつなぐソケット。本人を確かめて、その人宛ての部屋に入れる。 */
export function handleFriendsConnection(socket: Socket, resolve: (s: Socket) => Promise<{ userId: string } | null>): void {
  let who: Promise<string | null> = Promise.resolve(null);
  socket.on("friendsHello", () => {
    who = resolve(socket)
      .then(async (user) => {
        if (!user) return null;
        await socket.join(userRoom(user.userId));
        return user.userId;
      })
      .catch((err) => {
        console.error("[friends] hello failed:", err);
        return null;
      });
  });
  handleDrillConnection(socket, () => who);
}

function notify(userId: string, event: string, payload: unknown): void {
  io?.to(userRoom(userId)).emit(event, payload);
}
function isOpen(userId: string): boolean {
  return (io?.sockets.adapter.rooms.get(userRoom(userId))?.size ?? 0) > 0;
}

/** フレンドでなくなったことを両方の画面へ伝える(ブロックの API からも呼ぶ)。 */
export function announceUnfriend(a: string, b: string): void {
  notify(a, "friendsChanged", {});
  notify(b, "friendsChanged", {});
  friendWatch.endPair(a, b);
}

/** DM の本文を整える(改行は残し、続く空白と空行は詰める)。空なら null。 */
export function sanitizeDmText(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, DM_MAX_LENGTH);
  return text.length > 0 ? text : null;
}

const codeLimit = new RateLimiter(10, 60_000);
const dmLimit = new RateLimiter(20, 30_000);

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": process.env["WEB_ORIGIN"] ?? "*",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(body));
}

function bearer(req: IncomingMessage): string | undefined {
  const value = [req.headers["authorization"]].flat()[0];
  return value?.startsWith("Bearer ") ? value.slice("Bearer ".length) : undefined;
}

function personPayload(p: FriendPerson) {
  const { online, lastLoginAt } = playerPresence(p.userId, [p.lastLoginAt]);
  return { userId: p.userId, displayName: p.displayName, avatarKey: p.avatarKey, rating: p.rating, online, lastLoginAt };
}

export async function handleFriendsApiRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname !== "/api/friends" && !url.pathname.startsWith("/api/friends/")) return false;
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-origin": process.env["WEB_ORIGIN"] ?? "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "content-type, authorization",
    });
    res.end();
    return true;
  }
  if (!authAvailable()) return send(res, 503, { error: "auth unavailable" }), true;
  const verified = await verifyAccessToken(bearer(req));
  const me = verified
    ? await prisma.user.findUnique({ where: { authId: verified.authId }, select: { id: true, displayName: true, allowWatch: true } })
    : null;
  if (!me) return send(res, 401, { error: "unauthorized" }), true;
  if (await isUserBanned(me.id)) return send(res, 403, { error: "banned" }), true;

  const path = url.pathname.slice("/api/friends".length);

  if (path === "" && req.method === "GET") {
    const [code, o] = await Promise.all([getOrCreateReferralCode(me.id), getFriendsOverview(me.id)]);
    send(res, 200, {
      code,
      allowWatch: me.allowWatch,
      watchers: friendWatch.watcherNames(me.id),
      friends: o.friends.map((f) => ({
        ...personPayload(f),
        playing: activeGames.getActive(f.userId) !== null,
        training: f.allowWatch && drillSessionOf(f.userId) !== null,
        // 「プレイを見る」を押せるか。押せないなら理由。
        watch: f.allowWatch ? friendWatch.check(me.id, f.userId) ?? "OK" : "OFF",
        unread: f.unread,
        lastMessage: f.lastMessage ? { text: f.lastMessage.text, at: f.lastMessage.at.toISOString(), mine: f.lastMessage.mine } : null,
      })),
      incoming: o.incoming.map(personPayload),
      outgoing: o.outgoing.map(personPayload),
    });
    return true;
  }

  if (path === "/messages" && req.method === "GET") {
    const other = url.searchParams.get("userId") ?? "";
    const before = new Date(url.searchParams.get("before") ?? "");
    const messages = await getDirectMessages(me.id, other, Number.isNaN(before.getTime()) ? null : before);
    await markDirectMessagesRead(me.id, other);
    send(res, 200, { messages });
    return true;
  }

  if (req.method !== "POST") return send(res, 404, { error: "not found" }), true;
  const body = await readJsonBodyLimited(req, 8192);
  const other = typeof body["userId"] === "string" ? body["userId"] : "";

  if (path === "/request") {
    if (!codeLimit.allow(me.id)) return send(res, 200, { ok: false, reason: "busy" }), true;
    const result = await requestFriendByCode(me.id, typeof body["code"] === "string" ? body["code"] : "");
    if (result.ok) {
      // フレンドコードは招待コードを兼ねる。始めたばかりの人が使ったときだけ、招待としても数える。
      await redeemReferralCode(me.id, String(body["code"]), { ipHash: networkHash(req) }).catch(() => null);
      const to = result.friend.userId;
      notify(to, "friendsChanged", {});
      if (!isOpen(to)) {
        void sendPushToUser(to, {
          title: result.status === "accepted" ? "フレンドになりました" : "フレンド申請が届きました",
          body: `${me.displayName} さん`,
          path: "/",
          tag: "friend",
        }).catch(() => undefined);
      }
    }
    send(res, 200, result);
    return true;
  }
  if (path === "/respond") {
    const accept = body["accept"] === true;
    const ok = await respondFriendRequest(me.id, other, accept);
    if (ok && accept) {
      notify(other, "friendsChanged", {});
      if (!isOpen(other)) {
        void sendPushToUser(other, { title: "フレンドになりました", body: `${me.displayName} さん`, path: "/", tag: "friend" }).catch(() => undefined);
      }
    }
    send(res, 200, { ok });
    return true;
  }
  if (path === "/remove") {
    const ok = await removeFriend(me.id, other);
    if (ok) announceUnfriend(me.id, other);
    send(res, 200, { ok });
    return true;
  }
  if (path === "/settings") {
    const allowWatch = body["allowWatch"] === true;
    await prisma.user.update({ where: { id: me.id }, data: { allowWatch }, select: { id: true } });
    if (!allowWatch) friendWatch.endTarget(me.id, "OFF");
    send(res, 200, { ok: true });
    return true;
  }
  if (path === "/read") {
    await markDirectMessagesRead(me.id, other);
    send(res, 200, { ok: true });
    return true;
  }
  if (path === "/messages") {
    const text = sanitizeDmText(body["text"]);
    if (!text) return send(res, 400, { error: "empty" }), true;
    if (!dmLimit.allow(me.id)) return send(res, 429, { error: "too many messages" }), true;
    const message = await sendDirectMessage(me.id, other, text);
    if (!message) return send(res, 403, { error: "NOT_FRIENDS" }), true;
    notify(other, "dm", { userId: me.id, displayName: me.displayName, message: { ...message, mine: false } });
    // 自分のほかの端末にも出す。
    notify(me.id, "dm", { userId: other, displayName: null, message: { ...message, mine: true } });
    if (!isOpen(other)) {
      void sendPushToUser(other, { title: me.displayName, body: text.slice(0, 80), path: "/", tag: `dm-${me.id}` }).catch(() => undefined);
    }
    send(res, 200, { message: { ...message, mine: true } });
    return true;
  }
  send(res, 404, { error: "not found" });
  return true;
}
