import type { Server, Socket } from "socket.io";
import { areFriends, getEliteStats, getOrCreateUserByAuthId, isUserBanned, prisma } from "@meta-geo/db";
import { qualifiesForTier, type SngTier } from "@meta-geo/engine";
import { authAvailable, verifyAccessToken } from "./auth.js";
import type { GameSession, HumanPlayer } from "./gameServer.js";
import { SngMatchmaker } from "./sngMatchmaker.js";
import { MttScheduler } from "./mttScheduler.js";
import { activeGames } from "./activeGames.js";
import { touchPresence } from "./presence.js";
import { isValidUnlockCode } from "./adminAuth.js";
import { friendWatch } from "./friendWatch.js";
import { drillSessionOf } from "./drillWatch.js";
import { handleFriendsConnection } from "./friendsApi.js";
import { PrivateRoomManager } from "./privateRoom.js";

/** "sng" は参加費1,000、"sng_hr" は High Roller、"sng_shr" は Super High Roller。 */
export type GameKey = "sng" | "sng_hr" | "sng_shr" | "mtt";

const SNG_TIER_BY_KEY: Record<Exclude<GameKey, "mtt">, SngTier> = {
  sng: "regular",
  sng_hr: "highRoller",
  sng_shr: "superHighRoller",
};

function isGameKey(key: unknown): key is GameKey {
  return key === "sng" || key === "sng_hr" || key === "sng_shr" || key === "mtt";
}

interface ResolvedUser {
  userId: string;
  displayName: string;
  avatarKey: string | null;
}

/**
 * ソケット接続を受け取り、認証・ユーザー解決を行った上でゲームセッションへ振り分けるロビー。
 * 「プレイヤーがテーブルを立てるのではなく、システムがゲームを用意し参加する」という
 * 仕組み上、SNGは階層ごとのマッチング待合室(参加費1,000は6人揃うか10秒で余り枠を補充、High Roller以上は6人揃ったら開始)、MTTは常時オープンな
 * 30分ローテーションのレジストレーション窓口(SngMatchmaker/MttScheduler)に委譲する。
 *
 * 重要: マッチング待合も進行中の卓(Socket.IOルーム)もインメモリで保持するため、サーバーは
 * 単一マシンで動かす必要がある(fly.toml で max_machines_running=1 / scale count 1)。複数マシンに
 * 分散すると、別マシンに接続したプレイヤー同士が同じ待合/卓へ入れず、人間同士がマッチングできない。
 */
export class Lobby {
  private readonly io: Server;
  // 再接続時に同じゲームへ戻せるよう、ユーザーIDごとに進行中のセッションを保持する
  private readonly activeSessions = new Map<string, GameSession>();
  /** 階層ごとのマッチング待合室。 */
  private readonly sngMatchmakers: Map<SngTier, SngMatchmaker>;
  private readonly mttScheduler: MttScheduler;
  /** フレンド対戦のルーム(6桁のコード)。 */
  private readonly privateRooms: PrivateRoomManager;

  constructor(io: Server) {
    this.io = io;
    const onSessionReady = (session: GameSession, humanUserIds: string[]) => {
      for (const userId of humanUserIds) {
        this.activeSessions.set(userId, session);
        activeGames.setActive(userId, "sng");
      }
    };
    this.sngMatchmakers = new Map(
      (["regular", "highRoller", "superHighRoller"] as const).map((tier) => [tier, new SngMatchmaker(io, onSessionReady, tier)]),
    );
    this.mttScheduler = new MttScheduler(io);
    this.privateRooms = new PrivateRoomManager(
      io,
      async (socket) => {
        const resolved = await this.resolveUser(socket);
        if (!resolved || (await isUserBanned(resolved.userId))) return null;
        touchPresence(resolved.userId, resolved.displayName);
        return resolved;
      },
      {
        onSessionStarted: (session, userIds) => {
          for (const userId of userIds) {
            this.activeSessions.set(userId, session);
            activeGames.setActive(userId, "private");
          }
        },
        isBusyElsewhere: (userId) => {
          const session = this.activeSessions.get(userId);
          return Boolean(session && !session.isFinished() && !session.isUserDone(userId));
        },
      },
    );
    friendWatch.lookup = (userId) => {
      const session = this.activeSessions.get(userId);
      return session && !session.isFinished() ? session : drillSessionOf(userId);
    };
    // 終了済みセッションを activeSessions から掃除する(H9: 放置するとセッション実体を永久保持し、
    // 512MB VMでメモリが枯渇する)。start()失敗で finished=true になった卓もここで除去される(H5)。
    const timer = setInterval(() => this.pruneFinishedSessions(), 60_000);
    if (typeof timer.unref === "function") timer.unref();
  }

  /**
   * いま対局中(進行中の卓にいて、まだ終わっていない)の人数。
   *
   * 卓はこのサーバーのメモリにしか無く、サーバーを再起動すると全員の卓が消える
   * (画面には「進行中の卓が見つかりません」と出る)。デプロイの前に「今は再起動して良いか」を
   * 判断するために `/health` で返す。
   */
  playingCount(): number {
    let n = 0;
    for (const [userId, session] of this.activeSessions) {
      if (!session.isFinished() && !session.isUserDone(userId)) n += 1;
    }
    return n;
  }

  /** 終了済みセッションへの参照を activeSessions から取り除く。プロセス常駐のメモリ肥大を防ぐ。 */
  private pruneFinishedSessions(): void {
    for (const [userId, session] of this.activeSessions) {
      if (session.isFinished()) this.activeSessions.delete(userId);
    }
  }

  handleConnection(socket: Socket): void {
    this.privateRooms.handleConnection(socket);
    handleFriendsConnection(socket, (s) => this.resolveUser(s));
    socket.on("watchFriend", (payload: { userId?: unknown }) => {
      this.handleWatchFriend(socket, payload).catch((err) => {
        console.error("[lobby] watchFriend failed:", err);
        socket.emit("watchEnded", { reason: "NOT_PLAYING" });
      });
    });
    socket.on("joinGame", (payload: { gameKey?: string; unlockCode?: string }) => {
      this.handleJoinGame(socket, payload ?? {}).catch((err) => {
        console.error(`[lobby] joinGame failed for ${socket.id}:`, err);
        socket.emit("joinGameError", { message: "参加処理に失敗しました" });
      });
    });

    // 再接続(回線断・アプリ復帰・サーバー再起動)からの復帰。既存の進行中セッションへ戻すだけで、
    // 絶対に新しいゲームを作らない。これがないと、再接続時のjoinGameが新しいSNG卓を立ててしまい、
    // 「プレイ中に突然メンバーが変わる/スタックが100BBに戻る」という不具合になる。
    // noActiveGame には必ず理由コードを添える。クライアントは一時的な失敗(認証再検証・内部エラー)
    // では「卓が見つかりません」を出さず、確定的に卓が無いときだけ表示する。
    socket.on("resumeGame", () => {
      this.handleResumeGame(socket).catch((err) => {
        console.error(`[lobby] resumeGame failed for ${socket.id}:`, err);
        socket.emit("noActiveGame", { reason: "RESUME_ERROR" });
      });
    });

    socket.on("leaveGame", () => {
      const userId = socket.data["userId"] as string | undefined;
      if (!userId) return;
      for (const m of this.sngMatchmakers.values()) m.leaveQueue(userId);
      activeGames.clearActive(userId);
      const session = this.activeSessions.get(userId);
      if (session) {
        session.leave(userId);
        this.activeSessions.delete(userId);
      }
    });
  }

  /** フレンドの「プレイを見る」。決まりは friendWatch.ts の冒頭。 */
  private async handleWatchFriend(socket: Socket, payload: { userId?: unknown }): Promise<void> {
    const targetId = typeof payload?.userId === "string" ? payload.userId : "";
    const viewer = await this.resolveUser(socket);
    if (!viewer || (await isUserBanned(viewer.userId)) || !(await areFriends(viewer.userId, targetId))) {
      socket.emit("watchEnded", { reason: "NOT_FRIENDS" });
      return;
    }
    const target = await prisma.user.findUnique({ where: { id: targetId }, select: { allowWatch: true } });
    if (!target?.allowWatch) {
      socket.emit("watchEnded", { reason: "OFF" });
      return;
    }
    touchPresence(viewer.userId, viewer.displayName);
    friendWatch.start(viewer, targetId, socket);
  }

  private async resolveUser(socket: Socket): Promise<ResolvedUser | null> {
    const auth = socket.handshake.auth as { accessToken?: string; displayName?: string; avatarKey?: string };

    if (authAvailable()) {
      const verified = await verifyAccessToken(auth.accessToken);
      if (!verified) return null;
      const fallbackName = verified.email?.split("@")[0] ?? "Player";
      const user = await getOrCreateUserByAuthId({ authId: verified.authId, email: verified.email, displayName: fallbackName });
      // オンボーディング(名前+アイコン設定)未完了ならゲーム参加を拒否する
      if (!user.onboarded) return null;
      return { userId: user.id, displayName: user.displayName, avatarKey: user.avatarKey };
    }

    // Supabase未設定のローカル開発用フォールバック: ソケットごとの使い捨てゲストユーザーとして扱う
    const displayName = auth.displayName?.trim() || `Guest-${socket.id.slice(0, 4)}`;
    const avatarKey = typeof auth.avatarKey === "string" ? auth.avatarKey : null;
    const guestEmail = `guest-${socket.id}@guests.meta-geo.local`;
    const existing = await prisma.user.findUnique({ where: { email: guestEmail } });
    const user =
      existing ??
      (await prisma.user.create({ data: { email: guestEmail, displayName, isBot: false, avatarKey, onboarded: true } }));
    return { userId: user.id, displayName: user.displayName, avatarKey: user.avatarKey };
  }

  private async handleJoinGame(socket: Socket, payload: { gameKey?: string; unlockCode?: string }): Promise<void> {
    if (!isGameKey(payload.gameKey)) {
      socket.emit("joinGameError", { message: "不正なゲーム種別です" });
      return;
    }

    // MTTは一般公開を停止中(準備中)。クライアントのモーダルだけでは `joinGame {gameKey:"mtt"}` の
    // 直送で突破できてしまうため、サーバー側でも解錠コードを照合する。env MTT_OPEN=1 で全開放。
    if (payload.gameKey === "mtt") {
      const open = process.env["MTT_OPEN"] === "1";
      if (!open && !isValidUnlockCode(payload.unlockCode)) {
        socket.emit("joinGameError", { message: "このモードは現在準備中です" });
        return;
      }
    }

    const resolved = await this.resolveUser(socket);
    if (!resolved) {
      socket.emit("joinGameError", { message: "認証またはプロフィール設定が完了していません" });
      return;
    }
    // 管理者が利用停止(BAN)したアカウントは卓に参加できない(オーナー指示 2026-10-12)。
    if (await isUserBanned(resolved.userId)) {
      socket.emit("joinGameError", { message: "このアカウントは利用停止中です" });
      return;
    }
    socket.data["userId"] = resolved.userId;
    touchPresence(resolved.userId, resolved.displayName);

    const existing = this.activeSessions.get(resolved.userId);
    if (existing && !existing.isFinished() && !existing.isUserDone(resolved.userId)) {
      existing.attachHuman(socket, resolved.userId);
      return;
    }

    const player: HumanPlayer = { userId: resolved.userId, displayName: resolved.displayName, avatarKey: resolved.avatarKey };
    // フレンド対戦の待合にいたら抜けてから参加する(1人が同時に2つの場所に居ないように)。
    this.privateRooms.releaseFromLobby(resolved.userId);

    if (payload.gameKey !== "mtt") {
      const tier = SNG_TIER_BY_KEY[payload.gameKey];
      // 参加資格はサーバー側でも必ず確かめる(画面の錠だけでは joinGame の直送で突破できるため)。
      if (tier !== "regular" && !qualifiesForTier(tier, await getEliteStats(resolved.userId))) {
        socket.emit("joinGameError", { message: "参加条件を満たしていません", code: "TIER_LOCKED" });
        return;
      }
      // 別の階層の待合室に並んでいたら抜けてから並ぶ(二重に並ばない)。
      for (const [t, m] of this.sngMatchmakers) if (t !== tier) m.leaveQueue(resolved.userId);
      this.sngMatchmakers.get(tier)!.join(player, socket);
      return;
    }

    try {
      const session = await this.mttScheduler.register(player, socket);
      this.activeSessions.set(resolved.userId, session);
      activeGames.setActive(resolved.userId, "mtt");
    } catch (err) {
      socket.emit("joinGameError", { message: err instanceof Error ? err.message : "参加処理に失敗しました" });
    }
  }

  /**
   * 再接続からの復帰。進行中の自分のセッションがあればそこへ戻すだけで、無ければ「進行中ゲーム無し」を
   * 返してロビーへ戻す。新しいゲームは絶対に作らない(joinGameとの決定的な違い)。
   *
   * 重要: このソケットで既にユーザー解決済み(socket.data.userIdあり)なら、トークンの再検証を
   * せずに即復帰させる。バックグラウンド復帰直後はアクセストークンが期限切れのことがあり、
   * 復帰のたびに再検証すると「卓は生きているのに認証失敗→卓なし誤表示」が毎回発生していた。
   * 接続確立時に一度認証したソケットを、進行中ゲームへ戻すのに再認証は不要。
   */
  private async handleResumeGame(socket: Socket): Promise<void> {
    const cachedUserId = socket.data["userId"] as string | undefined;
    if (cachedUserId) {
      const cachedSession = this.activeSessions.get(cachedUserId);
      if (cachedSession && !cachedSession.isFinished() && !cachedSession.isUserDone(cachedUserId)) {
        cachedSession.attachHuman(socket, cachedUserId);
        return;
      }
    }

    const resolved = await this.resolveUser(socket);
    if (!resolved) {
      // 認証の一時失敗(期限切れトークン等)。卓が無いとは限らないため、クライアントは
      // このコードでは「卓が見つかりません」を出さず、トークン更新後の自動再接続を待つ。
      socket.emit("noActiveGame", { reason: "AUTH_FAILED" });
      return;
    }
    socket.data["userId"] = resolved.userId;
    touchPresence(resolved.userId, resolved.displayName);

    const existing = this.activeSessions.get(resolved.userId);
    if (existing && !existing.isFinished() && !existing.isUserDone(resolved.userId)) {
      existing.attachHuman(socket, resolved.userId);
      return;
    }
    // 進行中の卓が無い(=サーバー再起動などでセッションが失われた/既に終了)。新規は作らずロビーへ。
    // 「卓が消えた」原因を後から追えるよう、セッションの有無/終了/本人完了の別を記録し、
    // クライアントにも理由コードとして返す(診断オーバーレイに表示される)。
    const reason = !existing ? "NO_SESSION" : existing.isFinished() ? "SESSION_FINISHED" : "USER_DONE";
    console.warn(
      `[lobby] noActiveGame for user=${resolved.userId} (${reason}):`,
      existing
        ? `session exists (finished=${existing.isFinished()}, userDone=${existing.isUserDone(resolved.userId)})`
        : "no session in memory (server restart or never joined)",
    );
    socket.emit("noActiveGame", { reason });
  }
}
