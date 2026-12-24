import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../src/client.js";
import {
  areFriends,
  getDirectMessages,
  getFriendsOverview,
  markDirectMessagesRead,
  pruneDirectMessages,
  removeFriend,
  requestFriendByCode,
  respondFriendRequest,
  sendDirectMessage,
} from "../src/friends.js";
import { setPlayerBlocked } from "../src/playerModeration.js";
import { getOrCreateReferralCode } from "../src/referral.js";

/** フレンド(申請 → 承認)と DM。実 DB が必要。 */
const ids: string[] = [];
const code: string[] = [];
beforeAll(async () => {
  for (let i = 0; i < 3; i++) {
    const u = await prisma.user.create({ data: { displayName: `Fr${i}-${Date.now()}` } });
    ids.push(u.id);
    code.push(await getOrCreateReferralCode(u.id));
  }
});
afterAll(async () => {
  await prisma.directMessage.deleteMany({ where: { senderId: { in: ids } } });
  await prisma.friendship.deleteMany({ where: { requesterId: { in: ids } } });
  await prisma.playerBlock.deleteMany({ where: { blockerUserId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
});

describe("friends", () => {
  it("承認するまではフレンドではなく、DM も送れない", async () => {
    const [a, b] = ids as [string, string];
    expect(await requestFriendByCode(a, code[0]!)).toEqual({ ok: false, reason: "self" });
    expect(await requestFriendByCode(a, "ZZZZZZZZ")).toEqual({ ok: false, reason: "invalid" });
    expect(await requestFriendByCode(a, code[1]!.toLowerCase())).toMatchObject({ ok: true, status: "requested" });
    expect(await requestFriendByCode(a, code[1]!)).toEqual({ ok: false, reason: "already" });
    expect(await areFriends(a, b)).toBe(false);
    expect(await sendDirectMessage(a, b, "x")).toBeNull();
    // 申請した本人が、自分で承認することはできない。
    expect(await respondFriendRequest(a, b, true)).toBe(false);
    expect((await getFriendsOverview(b)).incoming.map((p) => p.userId)).toEqual([a]);
    expect((await getFriendsOverview(a)).outgoing.map((p) => p.userId)).toEqual([b]);
    expect(await respondFriendRequest(b, a, true)).toBe(true);
    expect(await areFriends(b, a)).toBe(true);
  });

  it("お互いに申請したら、その場でフレンドになる", async () => {
    const [a, , c] = ids as [string, string, string];
    await requestFriendByCode(a, code[2]!);
    expect(await requestFriendByCode(c, code[0]!)).toMatchObject({ ok: true, status: "accepted" });
  });

  // 送った時刻は1ミリ秒刻み。同じミリ秒に2通入ると並びが決まらないので、間を空けて送る。
  const gap = () => new Promise((r) => setTimeout(r, 5));
  it("DM: 未読の数・最後の1通・並び・既読・90日で消える", async () => {
    const [a, b] = ids as [string, string];
    await sendDirectMessage(a, b, "1");
    await gap();
    await sendDirectMessage(b, a, "2");
    await gap();
    await sendDirectMessage(b, a, "3");
    const row = (await getFriendsOverview(a)).friends.find((f) => f.userId === b)!;
    expect([row.unread, row.lastMessage?.text, row.lastMessage?.mine]).toEqual([2, "3", false]);
    expect((await getDirectMessages(a, b)).map((m) => [m.text, m.mine])).toEqual([["1", true], ["2", false], ["3", false]]);
    await markDirectMessagesRead(a, b);
    expect((await getFriendsOverview(a)).friends.find((f) => f.userId === b)!.unread).toBe(0);
    await prisma.directMessage.updateMany({ where: { senderId: a, receiverId: b }, data: { createdAt: new Date(Date.now() - 91 * 86_400_000) } });
    await pruneDirectMessages();
    expect((await getDirectMessages(a, b)).map((m) => m.text)).toEqual(["2", "3"]);
  });

  it("ブロックするとフレンドでなくなり、どちらからも申請できない(理由は伝えない)", async () => {
    const [a, b, c] = ids as [string, string, string];
    await setPlayerBlocked(b, a, true);
    expect(await areFriends(a, b)).toBe(false);
    expect(await requestFriendByCode(a, code[1]!)).toEqual({ ok: false, reason: "invalid" });
    expect(await requestFriendByCode(b, code[0]!)).toEqual({ ok: false, reason: "invalid" });
    expect(await removeFriend(c, a)).toBe(true);
    expect(await areFriends(a, c)).toBe(false);
  });
});
