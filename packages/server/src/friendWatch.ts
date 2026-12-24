import type { Socket } from "socket.io";
import { activeGames } from "./activeGames.js";

/**
 * フレンドの「プレイを見る」(オーナー確定 2026-12-23)。動画ではなく、相手の卓に届いている情報をそのまま映す。
 *  - 見えるのは、そのフレンドの手札だけ。ほかの人の手札は見せない。
 *  - レートの付く通常の卓でも見られる(フレンド対戦の「観戦だけの人には手札を見せない」の唯一の例外)。
 *  - 自分も同じ大会に出ている間は見られない(相手の手札が分かってしまうため)。
 *  - 一度に見られるのは1人だけ(同じ卓の2人の手札を並べて見られないように)。
 *  - 見られている本人には、見ている人の名前を知らせる。
 *  - プレイを始めたら(最初のハンドが配られたら)、見られるフレンドの画面に知らせる(中身は friendsApi.ts)。
 * フレンドかどうか・本人が見せる設定かは、ここではなく呼び出し側(lobby.ts)が先に確かめる。
 */

/** 卓(SNG・フレンド対戦・MTT)の側に要るもの。 */
export interface WatchableSession {
  /** この人が座っている卓の部屋。まだ始まっていない・もう終わったなら null。 */
  watchRoom(targetId: string): string | null;
  /** いまの盤面と、この人の手札を送る。 */
  syncWatcher(socket: Socket, targetId: string): void;
  /** この人が同じ大会に出ている(または、まだ戻れる)ので、見せてはいけないか。 */
  blocksWatching(viewerId: string): boolean;
}

/** SAME_GAME=自分も同じ大会にいる / NOT_PLAYING=プレイしていない / OFF=見せない設定 / ENDED=終わった / REPLACED=ほかの人を見始めた */
export type WatchEndReason = "SAME_GAME" | "NOT_PLAYING" | "NOT_FRIENDS" | "OFF" | "ENDED" | "REPLACED";

interface Watch {
  viewerId: string;
  viewerName: string;
  targetId: string;
  socket: Socket;
  session: WatchableSession;
  room: string;
}

/** 終わったあと、最後のハンドの結果を見せておく時間。 */
const END_GRACE_MS = 4000;

export class FriendWatch {
  private readonly byViewer = new Map<string, Watch>();
  /** 見ている人が増えた・減ったときに呼ぶ(本人へ知らせるため)。 */
  onChange: (targetId: string, names: string[]) => void = () => {};
  /** この人が新しい大会で最初の手札を受け取ったとき、1回だけ呼ぶ(フレンドへ知らせるため)。 */
  onPlayStarted: (targetId: string) => void = () => {};
  /** 大会ごとの、もう知らせた人。大会が終わって消えれば一緒に消える。 */
  private readonly started = new WeakMap<WatchableSession, Set<string>>();
  /** この人がいま居る卓。lobby.ts が入れる。 */
  lookup: (userId: string) => WatchableSession | null = () => null;

  private of(targetId: string): Watch[] {
    return [...this.byViewer.values()].filter((w) => w.targetId === targetId);
  }

  watcherNames(targetId: string): string[] {
    return this.of(targetId).map((w) => w.viewerName);
  }

  isWatching(viewerId: string, targetId: string): boolean {
    return this.byViewer.get(viewerId)?.targetId === targetId;
  }

  /** 見られるか。見られないなら理由。 */
  check(viewerId: string, targetId: string): "SAME_GAME" | "NOT_PLAYING" | null {
    const session = this.lookup(targetId);
    if (!session?.watchRoom(targetId)) return "NOT_PLAYING";
    return session.blocksWatching(viewerId) ? "SAME_GAME" : null;
  }

  start(viewer: { userId: string; displayName: string }, targetId: string, socket: Socket): void {
    const refused = this.check(viewer.userId, targetId);
    if (refused) {
      socket.emit("watchEnded", { reason: refused });
      return;
    }
    const session = this.lookup(targetId)!;
    const room = session.watchRoom(targetId)!;
    const before = this.byViewer.get(viewer.userId);
    if (before) this.stop(before, before.socket === socket ? null : "REPLACED");
    this.byViewer.set(viewer.userId, { viewerId: viewer.userId, viewerName: viewer.displayName, targetId, socket, session, room });
    void socket.join(room);
    session.syncWatcher(socket, targetId);
    if (!before || before.targetId !== targetId || before.socket !== socket) {
      socket.on("disconnect", () => {
        const w = this.byViewer.get(viewer.userId);
        if (w?.socket === socket) this.stop(w, null);
      });
    }
    this.onChange(targetId, this.watcherNames(targetId));
  }

  private stop(w: Watch, reason: WatchEndReason | null): void {
    if (this.byViewer.get(w.viewerId) !== w) return;
    this.byViewer.delete(w.viewerId);
    void w.socket.leave(w.room);
    if (reason) w.socket.emit("watchEnded", { reason });
    this.onChange(w.targetId, this.watcherNames(w.targetId));
  }

  /** 本人に手札を配ったとき、見ている人にも同じものを送る。 */
  sendCards(targetId: string, payload: { seatIndex: number; cards: string[] }): void {
    for (const w of this.of(targetId)) w.socket.emit("yourCards", payload);
    this.markStarted(targetId);
  }

  private markStarted(targetId: string): void {
    const session = this.lookup(targetId);
    if (!session?.watchRoom(targetId)) return;
    const told = this.started.get(session) ?? new Set<string>();
    if (told.has(targetId)) return;
    this.started.set(session, told.add(targetId));
    this.onPlayStarted(targetId);
  }

  /** 本人が別の卓へ移った(MTT)。 */
  move(targetId: string, room: string): void {
    for (const w of this.of(targetId)) {
      if (w.room === room) continue;
      void w.socket.leave(w.room);
      w.room = room;
      void w.socket.join(room);
      w.session.syncWatcher(w.socket, targetId);
    }
  }

  /** この人を見ている人を全員止める(見せない設定にした)。 */
  endTarget(targetId: string, reason: WatchEndReason): void {
    for (const w of this.of(targetId)) this.stop(w, reason);
  }

  /** この2人の間の「見る」を止める(フレンドをやめた)。 */
  endPair(a: string, b: string): void {
    for (const [viewer, target] of [[a, b], [b, a]] as const) {
      const w = this.byViewer.get(viewer);
      if (w?.targetId === target) this.stop(w, "NOT_FRIENDS");
    }
  }

  /** この人が卓に着いた(着く予約をした)。同じ大会のフレンドを見ていたら、その場で止める。 */
  viewerSeated(viewerId: string): void {
    const w = this.byViewer.get(viewerId);
    if (w?.session.blocksWatching(viewerId)) this.stop(w, "SAME_GAME");
  }

  /** この人のプレイが終わった。最後の結果を少し見せてから止める(その間に卓へ戻ったら続ける)。 */
  targetFinished(targetId: string): void {
    const ended = this.of(targetId);
    if (ended.length === 0) return;
    setTimeout(() => {
      for (const w of ended) if (this.lookup(targetId) !== w.session || !w.session.watchRoom(targetId)) this.stop(w, "ENDED");
    }, END_GRACE_MS);
  }
}

export const friendWatch = new FriendWatch();
activeGames.onPlaying = (userId) => friendWatch.viewerSeated(userId);
activeGames.onFinished = (userId) => friendWatch.targetFinished(userId);
