import { createHmac } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  completeOnboarding,
  getBankrollGraph,
  getLeaderboard,
  getLeaderboards,
  getOrCreateUserByAuthId,
  getPlayerStats,
  getProfileNumbers,
  getPlayerNote,
  getPlayerMarkings,
  getPlayerNotesForTargets,
  getReferralSummary,
  redeemReferralCode,
  settlePendingReferrals,
  REFERRAL_QUALIFY_TOURNAMENTS,
  getCouponWallet,
  redeemCouponCode,
  getHandProfitGraph,
  getRRRating,
  getRankedPlayerCount,
  getTournamentHistory,
  getUserHandHistory,
  prisma,
  setHandFavorite,
  upsertPlayerNote,
  type PlayerNoteColor,
  deleteAccount,
  getBlockedUserIds,
  setPlayerBlocked,
  reportPlayer,
  getEliteFrames,
  getEliteStats,
  randomAnimalKey,
  isUserBanned,
} from "@meta-geo/db";
import { eliteFrameOf, qualifiesForTier } from "@meta-geo/engine";
import { deleteAuthUser, verifyAccessToken, type VerifiedUser } from "./auth.js";
import { geoAccessForVerified } from "./geoAccess.js";
import { activeGames } from "./activeGames.js";
import { playerPresence, touchPresence } from "./presence.js";
import { liveStatus } from "./liveStatus.js";
import {
  deletePushSubscription,
  hasPushSubscription,
  pushAvailable,
  pushPublicKey,
  savePushSubscription,
  sendPushToUser,
  type PushSubscriptionInput,
} from "./push.js";
import { putTransfer, takeTransfer } from "./authTransfer.js";
import { announceUnfriend } from "./friendsApi.js";
import { syntheticPlayerProfile } from "./syntheticProfile.js";
import { clampLimit, readJsonBodyLimited } from "./httpBody.js";

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": process.env["WEB_ORIGIN"] ?? "*",
  });
  res.end(payload);
}

/** ランキングの応答に含まれる userId を全部拾う(形に依存せず、userId を持つ行を探す)。 */
function collectUserIds(node: unknown, out: Set<string>): void {
  if (Array.isArray(node)) {
    for (const item of node) collectUserIds(item, out);
  } else if (node && typeof node === "object") {
    const rec = node as Record<string, unknown>;
    if (typeof rec["userId"] === "string") out.add(rec["userId"]);
    for (const v of Object.values(rec)) if (v && typeof v === "object") collectUserIds(v, out);
  }
}

function extractBearerToken(req: IncomingMessage): string | undefined {
  const header = req.headers["authorization"];
  const value = Array.isArray(header) ? header[0] : header;
  if (!value?.startsWith("Bearer ")) return undefined;
  return value.slice("Bearer ".length);
}

// ボディ読み取りは共通ヘルパー(64KB上限つき)へ委譲する。無認証・無制限の巨大ボディで
// メモリを枯渇させられないようにするため。呼び出し側の使い勝手は従来どおり。
async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return readJsonBodyLimited(req);
}

const EMPTY_STATS = {
  tournamentsPlayed: 0,
  itmCount: 0,
  itmRate: 0,
  totalBuyIns: 0,
  totalPayouts: 0,
  profit: 0,
  roi: 0,
  nationalRank: null,
  totalRankedPlayers: 0,
  vpipCount: 0,
  vpipOpportunities: 0,
  vpipRate: 0,
  pfrCount: 0,
  pfrOpportunities: 0,
  pfrRate: 0,
  threeBetCount: 0,
  threeBetOpportunities: 0,
  threeBetRate: 0,
};

async function resolveDbUser(verified: VerifiedUser) {
  const fallbackName = verified.email?.split("@")[0] ?? "Player";
  const user = await getOrCreateUserByAuthId({ authId: verified.authId, email: verified.email, displayName: fallbackName });
  // 管理者画面の「いまアクティブなユーザー」のため、最後に見えた時刻を残す(メモリだけ)。
  touchPresence(user.id, user.displayName);
  return user;
}

/**
 * ロビー画面用のREST API。`/api/lobby/*` 配下のリクエストを処理する。
 * 該当するルートがなければ false を返す(呼び出し側で404にフォールバックする)。
 */

/**
 * IP をネットワーク単位にそろえる。IPv6 は同じ家の端末でも末尾が違うので先頭 64bit(/64)だけ使う。
 * IPv4(と IPv4 を埋め込んだ ::ffff:a.b.c.d)はそのまま。
 */
export function networkPrefix(ip: string): string {
  if (!ip.includes(":") || ip.includes(".")) return ip.replace(/^::ffff:/i, "");
  const [head = "", tail = ""] = ip.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...h, ...new Array<string>(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t] : h;
  return groups
    .slice(0, 4)
    .map((g) => (g || "0").toLowerCase().replace(/^0+(?=.)/, ""))
    .join(":");
}

/**
 * 接続元のネットワークの鍵付きハッシュ(招待の自作自演の判定用)。生の IP は保存しない。
 * Fly.io の前段が付ける Fly-Client-IP を優先し、無ければ X-Forwarded-For の先頭。
 */
export function networkHash(req: IncomingMessage): string | null {
  const fly = req.headers["fly-client-ip"];
  const forwarded = req.headers["x-forwarded-for"];
  const raw =
    (Array.isArray(fly) ? fly[0] : fly) ??
    (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(",")[0] ??
    req.socket.remoteAddress ??
    "";
  const ip = networkPrefix(raw.trim());
  if (!ip) return null;
  const secret = process.env["IP_HASH_SECRET"] ?? process.env["SUPABASE_JWT_SECRET"] ?? "poker-art-referral";
  return createHmac("sha256", secret).update(ip).digest("hex").slice(0, 32);
}
export async function handleLobbyApiRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (!url.pathname.startsWith("/api/lobby/")) return false;

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-origin": process.env["WEB_ORIGIN"] ?? "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "content-type, authorization",
    });
    res.end();
    return true;
  }

  try {
    // OAuthシート→PWA本体へのセッション受け渡し(iOSのストレージパーティション分離対策)。
    // POST: シート側が認証済みトークンをワンタイムコード付きで預ける(トークン検証済みのみ受理)。
    // GET : 本体側がコードで受け取る(一回限り・短TTL。コード自体が128bitの秘密)。
    if (url.pathname === "/api/lobby/session-transfer") {
      if (req.method === "POST") {
        const body = await readJsonBody(req);
        const code = body["code"];
        const accessToken = typeof body["access_token"] === "string" ? body["access_token"] : "";
        const refreshToken = typeof body["refresh_token"] === "string" ? body["refresh_token"] : "";
        // 本物のセッションだけ預かる(ゴミ・偽トークンの持ち込みを遮断)。
        const verified = accessToken ? await verifyAccessToken(accessToken) : null;
        if (!verified) {
          sendJson(res, 401, { error: "unauthorized" });
          return true;
        }
        const ok = putTransfer(code as string, { accessToken, refreshToken });
        sendJson(res, ok ? 200 : 400, ok ? { ok: true } : { error: "invalid code" });
        return true;
      }
      const code = url.searchParams.get("code") ?? "";
      const tokens = takeTransfer(code);
      if (!tokens) {
        sendJson(res, 404, { error: "not found" });
        return true;
      }
      sendJson(res, 200, { access_token: tokens.accessToken, refresh_token: tokens.refreshToken });
      return true;
    }

    // ログイン中ユーザーのプロフィール取得/オンボーディング保存
    if (url.pathname === "/api/lobby/profile") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      const user = await resolveDbUser(verified);

      if (req.method === "POST") {
        const body = await readJsonBody(req);
        const displayName = typeof body["displayName"] === "string" ? body["displayName"].trim().slice(0, 16) : "";
        // アイコンは写真(data URI)か動物の絵(animal:<id>)。画面で必ず選ばせるが、無ければ絵をランダムに付ける。
        const avatarKey =
          typeof body["avatarKey"] === "string" && body["avatarKey"].length > 0 ? body["avatarKey"] : randomAnimalKey();
        if (!displayName) {
          sendJson(res, 400, { error: "表示名は必須です" });
          return true;
        }
        await completeOnboarding({ userId: user.id, displayName, avatarKey });
        sendJson(res, 200, { id: user.id, displayName, avatarKey, onboarded: true, email: verified.email });
        return true;
      }

      const notice = await prisma.user.findUnique({ where: { id: user.id }, select: { noticeSeen: true, createdAt: true } });
      sendJson(res, 200, {
        id: user.id,
        displayName: user.displayName,
        avatarKey: user.avatarKey,
        onboarded: user.onboarded,
        email: verified.email,
        // 利用停止(BAN)中なら、アプリは利用停止の画面だけを出す(理由は本人には返さない)。
        banned: await isUserBanned(user.id),
        noticeSeen: notice?.noticeSeen ?? 0,
        createdAt: notice?.createdAt.toISOString(),
      });
      return true;
    }

    // 「できるようになったこと」のお知らせを見た(1人1回だけ出すため。番号は戻さない)。
    if (url.pathname === "/api/lobby/notice-seen" && req.method === "POST") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      const id = (await readJsonBody(req))["id"];
      if (typeof id !== "number" || !Number.isInteger(id) || id < 1 || id > 100_000) {
        sendJson(res, 400, { error: "invalid id" });
        return true;
      }
      const user = await resolveDbUser(verified);
      await prisma.user.updateMany({ where: { id: user.id, noticeSeen: { lt: id } }, data: { noticeSeen: id } });
      sendJson(res, 200, { ok: true });
      return true;
    }

    // アプリ復帰/ログイン時の進行中ゲーム確認。進行中なら gameKey を返して強制復帰させ、
    // 離席中に終了していれば result(結果サジェスト)を1回だけ返す。
    // ?peek=1 のときは「参加中ゲームの有無」だけを非破壊で返す(ホームの復帰バナー用ポーリング。
    // result を消費しないので、あとで通常の active-game 取得時に結果サジェストが1回だけ出る動作を壊さない)。
    if (url.pathname === "/api/lobby/active-game") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      const user = await prisma.user.findUnique({ where: { authId: verified.authId } });
      if (!user) {
        sendJson(res, 200, { gameKey: null, result: null });
        return true;
      }
      const peek = url.searchParams.get("peek") === "1";
      sendJson(res, 200, {
        gameKey: activeGames.getActive(user.id),
        result: peek ? null : activeGames.takeResult(user.id),
      });
      return true;
    }

    if (url.pathname === "/api/lobby/stats") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      const user = await prisma.user.findUnique({ where: { authId: verified.authId } });
      sendJson(res, 200, user ? await getPlayerStats(user.id) : EMPTY_STATS);
      return true;
    }

    // ランキングは公開情報(BOTは含まれない)
    if (url.pathname === "/api/lobby/leaderboard") {
      sendJson(res, 200, await getLeaderboard(50));
      return true;
    }

    // リーダーボード: 収支/ROI/偏差値/インマネ率 × Weekly/All Time/直近10トナメ(最低10トナメ)。
    // 載っている人のアイコンの銀枠・金枠は frames(userId → 枠)でまとめて返す。
    if (url.pathname === "/api/lobby/leaderboards") {
      const boards = await getLeaderboards();
      const ids = new Set<string>();
      collectUserIds(boards, ids);
      const frames = await getEliteFrames([...ids]);
      sendJson(res, 200, { ...boards, frames: Object.fromEntries([...frames].filter(([, f]) => f !== null)) });
      return true;
    }

    // High Roller / Super High Roller の参加資格と、自分のアイコンの枠(ロビーの卓選びに使う)。
    if (url.pathname === "/api/lobby/elite") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      const user = await prisma.user.findUnique({ where: { authId: verified.authId }, select: { id: true } });
      const stats = user ? await getEliteStats(user.id) : { profit: 0, rating: null, roiPct: null };
      sendJson(res, 200, {
        stats,
        frame: eliteFrameOf(stats),
        eligible: {
          highRoller: qualifiesForTier("highRoller", stats),
          superHighRoller: qualifiesForTier("superHighRoller", stats),
        },
      });
      return true;
    }

    // GEO データベースの利用条件(インマネ回数)。画面の錠とロック画面の表示に使う。
    if (url.pathname === "/api/lobby/geo-access") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      sendJson(res, 200, await geoAccessForVerified(verified));
      return true;
    }

    // トナメ偏差値(RRRating)。RRPokerと同じロジック(平均50・標準偏差10のT-score)。
    if (url.pathname === "/api/lobby/rr-rating") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      const user = await prisma.user.findUnique({ where: { authId: verified.authId } });
      sendJson(
        res,
        200,
        user
          ? { ...(await getRRRating(user.id)), rating: Math.round(user.rating) }
          : { rrRating: 50, roi: 0, tournamentsPlayed: 0, nationalRank: null, totalRankedPlayers: 0, rating: 1200 },
      );
      return true;
    }

    // ホーム画面「トナメ偏差値」カード下のTournament History折れ線グラフ用(トーナメントごとの個別損益)
    if (url.pathname === "/api/lobby/tournament-history") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      const user = await prisma.user.findUnique({ where: { authId: verified.authId } });
      const limitParam = clampLimit(url.searchParams.get("limit"), 20, 1, 200);
      sendJson(res, 200, user ? await getTournamentHistory(user.id, limitParam) : []);
      return true;
    }

    if (url.pathname === "/api/lobby/history") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      const user = await prisma.user.findUnique({ where: { authId: verified.authId } });
      const favoritesOnly = url.searchParams.get("favorites") === "1";
      // tournamentId指定時はそのトーナメントのハンドだけを返す(プレイ中のハンド履歴詳細用)。
      const tournamentId = url.searchParams.get("tournamentId") ?? undefined;
      // 絞り込み・並べ替えをしているときだけ、新しい1000件から選ぶ。
      const limit = favoritesOnly || url.searchParams.get("all") === "1" ? 1000 : 100;
      sendJson(res, 200, user ? await getUserHandHistory(user.id, limit, favoritesOnly, tournamentId) : []);
      return true;
    }

    // ハンドのお気に入り登録/解除。 { handId, isFavorite } をJSON bodyで受け取る。
    if (url.pathname === "/api/lobby/history/favorite" && req.method === "POST") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      const user = await prisma.user.findUnique({ where: { authId: verified.authId } });
      if (!user) {
        sendJson(res, 404, { error: "user not found" });
        return true;
      }
      const body = await readJsonBody(req);
      const handId = typeof body["handId"] === "string" ? body["handId"] : null;
      const isFavorite = body["isFavorite"] === true;
      if (!handId) {
        sendJson(res, 400, { error: "handId is required" });
        return true;
      }
      await setHandFavorite(user.id, handId, isFavorite);
      sendJson(res, 200, { handId, isFavorite });
      return true;
    }

    // Statsタブの「ROI / 収支 / 得た金額」グラフ(トーナメントごと・累計推移)
    if (url.pathname === "/api/lobby/bankroll-graph") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      const user = await prisma.user.findUnique({ where: { authId: verified.authId } });
      const limitParam = clampLimit(url.searchParams.get("limit"), 1000, 1, 5000);
      sendJson(res, 200, user ? await getBankrollGraph(user.id, limitParam) : []);
      return true;
    }

    // 収支推移の折れ線グラフ(実収支/オールインEV/SD/NSD、ハンドごと・時系列)
    if (url.pathname === "/api/lobby/profit-graph") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      const user = await prisma.user.findUnique({ where: { authId: verified.authId } });
      const limitParam = clampLimit(url.searchParams.get("limit"), 1000, 1, 5000);
      sendJson(res, 200, user ? await getHandProfitGraph(user.id, limitParam) : []);
      return true;
    }

    // 対戦相手の公開プロフィール(収支/ROI/インマネ率/VPIP/PFR/3bet/偏差値/全国順位)。
    // 相手をタップしたときのプレイヤー詳細モーダル用。ログイン必須(?userId=対象User.id)。
    if (url.pathname === "/api/lobby/player") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      const targetUserId = url.searchParams.get("userId");
      if (!targetUserId) {
        sendJson(res, 400, { error: "userId is required" });
        return true;
      }
      const target = await prisma.user.findUnique({
        where: { id: targetUserId },
        select: {
          id: true,
          displayName: true,
          avatarKey: true,
          isBot: true,
          rating: true,
          lastLoginAt: true,
          tournamentEntries: {
            orderBy: { tournament: { createdAt: "desc" } },
            take: 1,
            select: { tournament: { select: { createdAt: true, finishedAt: true } } },
          },
        },
      });
      if (!target) {
        sendJson(res, 404, { error: "not found" });
        return true;
      }
      // オンライン/最終ログインは、誰に対しても同じ規則で決める。
      const lastPlayed = target.tournamentEntries[0]?.tournament;
      const presence = playerPresence(target.id, [target.lastLoginAt, lastPlayed?.finishedAt ?? lastPlayed?.createdAt]);
      // 自動プレイヤーは擬似スタッツで通常プレイヤーと同じ形で応答する。
      // ここで404を返すと、応答の違いそのものが「相手が自動プレイヤーである」ことの手掛かりになる。
      if (target.isBot) {
        // totalRankedPlayers は実プレイヤーが見るグローバル値と一致させる。
        // ここをID毎の値にすると、プロフィールを2人分見比べるだけで判別できてしまう。
        const rankedPlayers = await getRankedPlayerCount();
        const synthetic = syntheticPlayerProfile(target.id, target.displayName, target.avatarKey);
        synthetic.stats.totalRankedPlayers = rankedPlayers;
        synthetic.rrRating.totalRankedPlayers = rankedPlayers;
        // レートは自動の席も実際の値(同じ計算で動いている)。
        synthetic.rating = Math.round(target.rating);
        sendJson(res, 200, { ...synthetic, ...presence });
        return true;
      }
      const numbers = getProfileNumbers(target.id);
      const [stats, rr, frames, { tendencies }] = await Promise.all([
        numbers.then((n) => getPlayerStats(target.id, n.preflop)),
        getRRRating(target.id),
        getEliteFrames([target.id]),
        numbers,
      ]);
      sendJson(res, 200, {
        id: target.id,
        displayName: target.displayName,
        avatarKey: target.avatarKey,
        frame: frames.get(target.id) ?? null,
        // 相手読み用の項目(vpipRate / foldToBetRate)は応答に出さない(擬似スタッツと同じ形に保つ)。
        stats: { ...stats, ...omitModelOnly(tendencies) },
        rrRating: rr,
        rating: Math.round(target.rating),
        ...presence,
      });
      return true;
    }

    // プレイヤーメモ&マーキング(自分が相手につけたノート)。GET ?userId= で取得、POSTで保存。
    if (url.pathname === "/api/lobby/player-note") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      const author = await resolveDbUser(verified);

      if (req.method === "POST") {
        const body = await readJsonBody(req);
        const targetUserId = typeof body["targetUserId"] === "string" ? body["targetUserId"] : null;
        if (!targetUserId) {
          sendJson(res, 400, { error: "targetUserId is required" });
          return true;
        }
        const color = (typeof body["color"] === "string" ? body["color"] : null) as PlayerNoteColor | null;
        const note = typeof body["note"] === "string" ? body["note"] : "";
        const saved = await upsertPlayerNote(author.id, targetUserId, color, note);
        sendJson(res, 200, saved);
        return true;
      }

      const targetUserId = url.searchParams.get("userId");
      if (!targetUserId) {
        sendJson(res, 400, { error: "userId is required" });
        return true;
      }
      sendJson(res, 200, await getPlayerNote(author.id, targetUserId));
      return true;
    }

    // 自分が付けたマーキングの色をすべて取得(userId → 色)。
    if (url.pathname === "/api/lobby/player-markings") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      sendJson(res, 200, await getPlayerMarkings((await resolveDbUser(verified)).id));
      return true;
    }

    // 複数相手のマーキング&メモをまとめて取得(テーブル上の全席のマーキングドット描画用)。
    // GET ?userIds=id1,id2,... → { [userId]: { color, note } }
    if (url.pathname === "/api/lobby/player-notes") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      const author = await resolveDbUser(verified);
      const idsParam = url.searchParams.get("userIds") ?? "";
      const ids = idsParam.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 12);
      sendJson(res, 200, await getPlayerNotesForTargets(author.id, ids));
      return true;
    }

    // 自分がブロックしている相手のUser.id一覧(チャットの表示フィルタリング用)。
    if (url.pathname === "/api/lobby/player-blocks" && req.method === "GET") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      const user = await resolveDbUser(verified);
      sendJson(res, 200, { blockedUserIds: await getBlockedUserIds(user.id) });
      return true;
    }

    // 相手のブロック/ブロック解除(App Store審査ガイドライン1.2「ユーザー生成コンテンツ」対応)。
    // ブロックすると、以降その相手のチャット発言は自分の画面にだけ表示されなくなる。
    if (url.pathname === "/api/lobby/player-block" && req.method === "POST") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      const user = await resolveDbUser(verified);
      const body = await readJsonBody(req);
      const targetUserId = typeof body["targetUserId"] === "string" ? body["targetUserId"] : null;
      if (!targetUserId) {
        sendJson(res, 400, { error: "targetUserId is required" });
        return true;
      }
      const blocked = body["blocked"] !== false;
      await setPlayerBlocked(user.id, targetUserId, blocked);
      if (blocked) announceUnfriend(user.id, targetUserId);
      sendJson(res, 200, { blocked });
      return true;
    }

    // ユーザーからの通報(App Store審査ガイドライン1.2「ユーザー生成コンテンツ」対応)。
    // 自動処理は行わず、運営が後から確認するための記録のみを残す。
    if (url.pathname === "/api/lobby/player-report" && req.method === "POST") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      const user = await resolveDbUser(verified);
      const body = await readJsonBody(req);
      const targetUserId = typeof body["targetUserId"] === "string" ? body["targetUserId"] : null;
      if (!targetUserId) {
        sendJson(res, 400, { error: "targetUserId is required" });
        return true;
      }
      const reason = typeof body["reason"] === "string" ? body["reason"] : "other";
      const context = typeof body["context"] === "string" ? body["context"] : "";
      await reportPlayer(user.id, targetUserId, reason, context);
      sendJson(res, 200, { ok: true });
      return true;
    }

    // PWAプッシュ通知の設定情報。購読に必要なVAPID公開鍵と、この端末以外も含めた購読有無。
    // VAPID鍵が未設定の環境では available:false を返し、クライアントは通知UI自体を出さない。
    if (url.pathname === "/api/lobby/push/config") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      const user = await resolveDbUser(verified);
      sendJson(res, 200, {
        available: pushAvailable(),
        publicKey: pushPublicKey(),
        subscribed: pushAvailable() ? await hasPushSubscription(user.id) : false,
      });
      return true;
    }

    // プッシュ通知の購読登録。
    if (url.pathname === "/api/lobby/push/subscribe" && req.method === "POST") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      if (!pushAvailable()) {
        sendJson(res, 503, { error: "push not configured" });
        return true;
      }
      const user = await resolveDbUser(verified);
      const body = await readJsonBody(req);
      const sub = body["subscription"] as PushSubscriptionInput | undefined;
      if (!sub?.endpoint || !sub.keys?.p256dh || !sub.keys?.auth) {
        sendJson(res, 400, { error: "invalid subscription" });
        return true;
      }
      await savePushSubscription(user.id, sub);
      sendJson(res, 200, { ok: true });
      return true;
    }

    // プッシュ通知の購読解除(通知オフ)。
    if (url.pathname === "/api/lobby/push/unsubscribe" && req.method === "POST") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      const body = await readJsonBody(req);
      const endpoint = typeof body["endpoint"] === "string" ? body["endpoint"] : "";
      if (endpoint) await deletePushSubscription(endpoint);
      sendJson(res, 200, { ok: true });
      return true;
    }

    // 観戦(配信)用のライブ状況。進行中MTTの公開スナップショットだけを返す。
    // ログイン不要 — 配信の視聴者やまだ登録していない人がそのまま見られることが目的。
    // ホールカードや進行中のアクションは一切含めないため、覗き見による不正の余地は無い。
    if (url.pathname === "/api/lobby/live") {
      sendJson(res, 200, { live: liveStatus.get() });
      return true;
    }

    // 友達招待(リファラル)。自分の招待コード・招待成立数・称号を返す。
    // コードは未発行ならこの取得時に発行する。
    if (url.pathname === "/api/lobby/referral") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      const user = await resolveDbUser(verified);
      sendJson(res, 200, await getReferralSummary(user.id, { ipHash: networkHash(req) }));
      return true;
    }

    // 招待コードの適用。1ユーザーにつき生涯1回だけ(自分のコード・存在しないコードは弾く)。
    if (url.pathname === "/api/lobby/referral/redeem" && req.method === "POST") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      const user = await resolveDbUser(verified);
      const body = await readJsonBody(req);
      const code = typeof body["code"] === "string" ? body["code"] : "";
      const result = await redeemReferralCode(user.id, code, { ipHash: networkHash(req) });
      // 招待が成立したら、招待した人へプッシュで知らせる。特典はまだ出ない(友達が遊んだら発行)。
      // 対象外(同じネットワーク)のときは知らせない。通知の失敗で招待そのものを失敗させない。
      if (result.ok && result.status === "pending") {
        const inviter = await prisma.referral.findUnique({
          where: { inviteeUserId: user.id },
          select: { inviterUserId: true },
        });
        if (inviter) {
          void sendPushToUser(inviter.inviterUserId, {
            title: "招待が成立しました",
            body: `${user.displayName} さんがあなたの招待で参加しました。${REFERRAL_QUALIFY_TOURNAMENTS}回トーナメントを遊ぶと、棋譜解析1週間無料クーポンが届きます。`,
            path: "/",
            tag: "referral",
          }).catch(() => undefined);
        }
      }
      // 適用できなかった理由もクライアントで文言を出し分けるため200で返す(通信エラーと区別する)。
      sendJson(res, 200, result);
      return true;
    }

    // 獲得済みの「棋譜解析1ヶ月無料」クーポン一覧と、いま有効な無料期間。
    if (url.pathname === "/api/lobby/coupons") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      const user = await resolveDbUser(verified);
      // 待ちの招待の特典をここでも確かめる(クーポン一覧は棋譜解析の画面からも開くため)。
      await settlePendingReferrals(user.id).catch(() => undefined);
      sendJson(res, 200, await getCouponWallet(user.id));
      return true;
    }

    // クーポンコードの適用。1枚1回だけ使える(棋譜解析の無料期間が延びる)。
    if (url.pathname === "/api/lobby/coupons/redeem" && req.method === "POST") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      const user = await resolveDbUser(verified);
      const body = await readJsonBody(req);
      const code = typeof body["code"] === "string" ? body["code"] : "";
      // 使えなかった理由もクライアントで文言を出し分けるため200で返す(通信エラーと区別する)。
      sendJson(res, 200, await redeemCouponCode(user.id, code));
      return true;
    }

    /**
     * アカウントの完全削除(退会)。
     *
     * GEO DATABASE のデータは絶対に消さない。ハンド履歴(Hand/HandSeat)がGEOの実データで、
     * HandSeat.userId が User を参照しているため、User 行を消すと集計対象のハンドまで
     * 巻き添えになる。そこで deleteAccount は「個人データは物理削除、User 行は匿名化して残す」
     * 実装になっている。ここではそれを呼んだうえで、Supabase Auth 側のユーザーも消して
     * 二度とログインできない状態にする。
     */
    if (url.pathname === "/api/lobby/delete-account" && req.method === "POST") {
      const verified = await verifyAccessToken(extractBearerToken(req));
      if (!verified) {
        sendJson(res, 401, { error: "unauthorized" });
        return true;
      }
      const user = await resolveDbUser(verified);
      const result = await deleteAccount(user.id);
      // DB側の匿名化が済んでから Auth を消す(順序を逆にすると、Auth削除後にDB処理が失敗した場合
      // 「ログインできないのにデータだけ残る」宙ぶらりんの状態になる)。
      const authRemoved = result.authId ? await deleteAuthUser(result.authId) : false;
      sendJson(res, 200, {
        ok: true,
        authRemoved,
        // GEOデータが保持されていることを応答でも確認できるようにする。
        keptHandSeats: result.keptHandSeats,
      });
      return true;
    }

    sendJson(res, 404, { error: "not found" });
    return true;
  } catch (err) {
    console.error("[lobbyApi] request failed:", err);
    sendJson(res, 500, { error: "internal error" });
    return true;
  }
}

/** プロフィール応答に出さない、自動の席の相手読みだけに使う項目を落とす。 */
function omitModelOnly<T extends { vpipRate: number; foldToBetRate: number }>(t: T): Omit<T, "vpipRate" | "foldToBetRate"> {
  const { vpipRate: _v, foldToBetRate: _f, ...rest } = t;
  return rest;
}
