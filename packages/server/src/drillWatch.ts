import type { Socket } from "socket.io";
import { friendWatch, type WatchableSession } from "./friendWatch.js";

/**
 * フレンドの「特訓を見る」(オーナー確定 2026-12-26)。特訓は本人の端末だけで動いているので、本人の画面の状態を
 * そのまま見ている人へ中継する。サーバーには残さない。見られるか・誰が見ているかの決まりは friendWatch.ts と同じ。
 */
const MAX_VIEW_BYTES = 48_000;
/** 本人の電波が切れても、この間に戻れば続ける。 */
const RECONNECT_MS = 8000;
/** 見ている人へ送る間隔の下限。続けて届いたら、最後の1つだけ送る。 */
const MIN_GAP_MS = 100;

class DrillSession implements WatchableSession {
  private view: unknown = null;
  private timer: NodeJS.Timeout | null = null;
  constructor(
    readonly userId: string,
    /** 本人の端末。電波が切れてつなぎ直すと入れ替わる。 */
    public socket: Socket,
  ) {}
  watchRoom(targetId: string): string | null {
    return targetId === this.userId ? `drill:${this.userId}` : null;
  }
  syncWatcher(socket: Socket): void {
    // 見る人が来ると本人の端末に伝わり、そこで最新の状態が届く。それまでの間は、手元にある最後の状態を見せる。
    if (this.view) socket.emit("drillView", this.view);
  }
  blocksWatching(): boolean {
    return false;
  }
  push(view: unknown): void {
    this.view = view;
    this.timer ??= setTimeout(() => {
      this.timer = null;
      this.socket.to(`drill:${this.userId}`).emit("drillView", this.view);
    }, MIN_GAP_MS);
  }
  close(): void {
    if (this.timer) clearTimeout(this.timer);
  }
}

const sessions = new Map<string, DrillSession>();

export const drillSessionOf = (userId: string): WatchableSession | null => sessions.get(userId) ?? null;

export function handleDrillConnection(socket: Socket, userIdOf: () => Promise<string | null>): void {
  const end = (userId: string) => {
    const s = sessions.get(userId);
    if (s?.socket !== socket) return;
    s.close();
    sessions.delete(userId);
    friendWatch.targetFinished(userId);
  };
  let current: string | null = null;
  let wanted = false;
  socket.on("drillStart", () => {
    wanted = true;
    userIdOf()
      .then((userId) => {
        if (!userId || !wanted || !socket.connected || sessions.get(userId)?.socket === socket) return;
        current = userId;
        const running = sessions.get(userId);
        if (running) running.socket = socket;
        else sessions.set(userId, new DrillSession(userId, socket));
      })
      .catch((err) => console.error("[drill] start failed:", err));
  });
  socket.on("drillView", (view: unknown) => {
    const s = current ? sessions.get(current) : undefined;
    if (s?.socket !== socket || typeof view !== "object" || view === null) return;
    if (friendWatch.watcherNames(s.userId).length === 0 || JSON.stringify(view).length > MAX_VIEW_BYTES) return;
    s.push(view);
  });
  const stop = (afterMs: number) => {
    wanted = false;
    const userId = current;
    current = null;
    if (!userId) return;
    if (afterMs === 0) end(userId);
    else setTimeout(() => end(userId), afterMs);
  };
  socket.on("drillEnd", () => stop(0));
  socket.on("disconnect", () => stop(RECONNECT_MS));
}
