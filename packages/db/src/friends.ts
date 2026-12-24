import { prisma } from "./client.js";
import { normalizeReferralCode } from "./referral.js";

/**
 * フレンド(お互いに承認した2人)と、フレンド同士の DM(オーナー確定 2026-12-23)。
 *  - 相手のフレンドコード(= User.referralCode)か QR で申請し、相手が承認したらフレンドになる。
 *    お互いに申請し合ったときは、その場でフレンドになる。
 *  - DM はフレンド同士だけ。文字だけ。90日で消える。
 *  - ブロックすると、どちら向きのブロックでもフレンドではなくなり、申請もできない。
 */

export const DM_KEEP_DAYS = 90;
export const DM_MAX_LENGTH = 300;
/** フレンドと申請の合計の上限(一覧を軽く保つため)。 */
export const FRIEND_LIMIT = 200;

export function friendPairKey(a: string, b: string): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

export type FriendRequestResult =
  | { ok: true; status: "requested" | "accepted"; friend: { userId: string; displayName: string } }
  /** invalid=そのコードの人はいない / self=自分 / already=もうフレンドか申請済み / limit=人数の上限 */
  | { ok: false; reason: "invalid" | "self" | "already" | "limit" };

/** フレンドコードで申請する。 */
export async function requestFriendByCode(userId: string, rawCode: string): Promise<FriendRequestResult> {
  const code = normalizeReferralCode(rawCode);
  if (!code) return { ok: false, reason: "invalid" };
  const target = await prisma.user.findUnique({
    where: { referralCode: code },
    select: { id: true, displayName: true, isBot: true, deletedAt: true, bannedAt: true },
  });
  if (!target || target.isBot || target.deletedAt || target.bannedAt) return { ok: false, reason: "invalid" };
  if (target.id === userId) return { ok: false, reason: "self" };
  const blocked = await prisma.playerBlock.count({
    where: {
      OR: [
        { blockerUserId: userId, blockedUserId: target.id },
        { blockerUserId: target.id, blockedUserId: userId },
      ],
    },
  });
  // ブロックされていることは伝えない(コードが無いときと同じ返事にする)。
  if (blocked > 0) return { ok: false, reason: "invalid" };

  const friend = { userId: target.id, displayName: target.displayName };
  const pairKey = friendPairKey(userId, target.id);
  const existing = await prisma.friendship.findUnique({ where: { pairKey } });
  if (existing) {
    if (existing.status === "accepted" || existing.requesterId === userId) return { ok: false, reason: "already" };
    await prisma.friendship.update({ where: { pairKey }, data: { status: "accepted", acceptedAt: new Date() } });
    return { ok: true, status: "accepted", friend };
  }
  const counts = await Promise.all([userId, target.id].map((id) => prisma.friendship.count({ where: { OR: [{ requesterId: id }, { addresseeId: id }] } })));
  if (counts.some((n) => n >= FRIEND_LIMIT)) return { ok: false, reason: "limit" };
  const { count } = await prisma.friendship.createMany({
    data: [{ pairKey, requesterId: userId, addresseeId: target.id }],
    skipDuplicates: true,
  });
  return count === 0 ? { ok: false, reason: "already" } : { ok: true, status: "requested", friend };
}

/** 届いた申請に答える。断ると行ごと消える(相手には知らせない)。 */
export async function respondFriendRequest(userId: string, requesterId: string, accept: boolean): Promise<boolean> {
  const where = { pairKey: friendPairKey(userId, requesterId), addresseeId: userId, status: "pending" };
  const { count } = accept
    ? await prisma.friendship.updateMany({ where, data: { status: "accepted", acceptedAt: new Date() } })
    : await prisma.friendship.deleteMany({ where });
  return count > 0;
}

/** フレンドをやめる・自分の申請を取り消す。 */
export async function removeFriend(userId: string, otherId: string): Promise<boolean> {
  const { count } = await prisma.friendship.deleteMany({ where: { pairKey: friendPairKey(userId, otherId) } });
  return count > 0;
}

export async function areFriends(a: string, b: string): Promise<boolean> {
  const row = await prisma.friendship.findUnique({ where: { pairKey: friendPairKey(a, b) }, select: { status: true } });
  return row?.status === "accepted";
}

/** 「プレイを始めました」を知らせる相手(フレンド全員)と、出す名前・アイコン。見せない設定の人なら null。 */
export async function getPlayAudience(userId: string): Promise<{ displayName: string; avatarKey: string | null; friendIds: string[] } | null> {
  const me = await prisma.user.findUnique({ where: { id: userId }, select: { displayName: true, avatarKey: true, allowWatch: true } });
  if (!me?.allowWatch) return null;
  const rows = await prisma.friendship.findMany({
    where: { status: "accepted", OR: [{ requesterId: userId }, { addresseeId: userId }] },
    select: { requesterId: true, addresseeId: true },
    take: FRIEND_LIMIT,
  });
  return { displayName: me.displayName, avatarKey: me.avatarKey, friendIds: rows.map((r) => (r.requesterId === userId ? r.addresseeId : r.requesterId)) };
}

export interface FriendPerson {
  userId: string;
  displayName: string;
  avatarKey: string | null;
  rating: number;
  lastLoginAt: Date | null;
}
export interface FriendRow extends FriendPerson {
  /** フレンドに自分のプレイを見せる設定か。 */
  allowWatch: boolean;
  /** 自分宛ての、まだ読んでいない DM の数。 */
  unread: number;
  /** 最後の DM(どちらが送ったものでも)。 */
  lastMessage: { text: string; at: Date; mine: boolean } | null;
}
export interface FriendsOverview {
  friends: FriendRow[];
  /** 届いた申請(承認待ち)。 */
  incoming: FriendPerson[];
  /** 自分が送った申請。 */
  outgoing: FriendPerson[];
}

export async function getFriendsOverview(userId: string): Promise<FriendsOverview> {
  const rows = await prisma.friendship.findMany({
    where: { OR: [{ requesterId: userId }, { addresseeId: userId }] },
    orderBy: { createdAt: "desc" },
    take: FRIEND_LIMIT,
  });
  if (rows.length === 0) return { friends: [], incoming: [], outgoing: [] };
  const otherOf = (r: (typeof rows)[number]) => (r.requesterId === userId ? r.addresseeId : r.requesterId);
  const accepted = rows.filter((r) => r.status === "accepted");
  const [users, unread, last] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: rows.map(otherOf) } },
      select: { id: true, displayName: true, avatarKey: true, rating: true, lastLoginAt: true, allowWatch: true },
    }),
    prisma.directMessage.groupBy({ by: ["senderId"], where: { receiverId: userId, readAt: null }, _count: { _all: true } }),
    accepted.length === 0
      ? []
      : prisma.directMessage.findMany({
          where: { pairKey: { in: accepted.map((r) => r.pairKey) } },
          orderBy: [{ pairKey: "asc" }, { createdAt: "desc" }],
          distinct: ["pairKey"],
          select: { pairKey: true, text: true, createdAt: true, senderId: true },
        }),
  ]);
  const byId = new Map(users.map((u) => [u.id, u]));
  const unreadBy = new Map(unread.map((u) => [u.senderId, u._count._all]));
  const lastBy = new Map(last.map((m) => [m.pairKey, m]));
  const person = (r: (typeof rows)[number]): FriendPerson | null => {
    const u = byId.get(otherOf(r));
    return u ? { userId: u.id, displayName: u.displayName, avatarKey: u.avatarKey, rating: Math.round(u.rating), lastLoginAt: u.lastLoginAt } : null;
  };
  const out: FriendsOverview = { friends: [], incoming: [], outgoing: [] };
  for (const r of rows) {
    const p = person(r);
    if (!p) continue;
    if (r.status === "accepted") {
      const m = lastBy.get(r.pairKey);
      out.friends.push({
        ...p,
        allowWatch: byId.get(p.userId)!.allowWatch,
        unread: unreadBy.get(p.userId) ?? 0,
        lastMessage: m ? { text: m.text, at: m.createdAt, mine: m.senderId === userId } : null,
      });
    } else if (r.addresseeId === userId) out.incoming.push(p);
    else out.outgoing.push(p);
  }
  return out;
}

export interface DmView {
  id: string;
  mine: boolean;
  text: string;
  at: string;
}

/** 2人の DM(新しい方から limit 件を、古い順に並べて返す)。before より前のものを続けて読める。 */
export async function getDirectMessages(userId: string, otherId: string, before?: Date | null, limit = 50): Promise<DmView[]> {
  const rows = await prisma.directMessage.findMany({
    where: { pairKey: friendPairKey(userId, otherId), ...(before ? { createdAt: { lt: before } } : {}) },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: { id: true, senderId: true, text: true, createdAt: true },
  });
  return rows.reverse().map((m) => ({ id: m.id, mine: m.senderId === userId, text: m.text, at: m.createdAt.toISOString() }));
}

/** DM を送る。フレンドでなければ null。text は整形済みのもの。 */
export async function sendDirectMessage(senderId: string, receiverId: string, text: string): Promise<{ id: string; text: string; at: string } | null> {
  if (!(await areFriends(senderId, receiverId))) return null;
  const m = await prisma.directMessage.create({
    data: { pairKey: friendPairKey(senderId, receiverId), senderId, receiverId, text },
    select: { id: true, text: true, createdAt: true },
  });
  return { id: m.id, text: m.text, at: m.createdAt.toISOString() };
}

/** 相手から届いた DM を読んだことにする。 */
export async function markDirectMessagesRead(userId: string, otherId: string): Promise<void> {
  await prisma.directMessage.updateMany({ where: { receiverId: userId, senderId: otherId, readAt: null }, data: { readAt: new Date() } });
}

/** 古い DM を消す(1日1回)。 */
export async function pruneDirectMessages(now = new Date()): Promise<number> {
  const { count } = await prisma.directMessage.deleteMany({
    where: { createdAt: { lt: new Date(now.getTime() - DM_KEEP_DAYS * 86_400_000) } },
  });
  return count;
}
