import { activeGames, type ActiveGameKey } from "./activeGames.js";

/**
 * 管理者画面の「いまアクティブなユーザー」。サーバーのメモリにだけ持つ(再起動で消えてよい情報)。
 *
 * - ログイン中の API 呼び出し(ロビー)と、卓への参加・復帰のたびに「最後に見えた時刻」を更新する。
 * - アクティブ = 最後に見えてから ACTIVE_WINDOW_MS 以内か、いま卓で遊んでいる人。
 *   卓で遊んでいる間は API をほとんど呼ばないので、activeGames(進行中のゲーム)も合わせて見る。
 * - 24時間より古い記録は捨てる。
 */
export const ACTIVE_WINDOW_MS = 5 * 60 * 1000;
const KEEP_MS = 24 * 60 * 60 * 1000;

interface Seen {
  displayName: string;
  lastSeenAt: number;
}

const seen = new Map<string, Seen>();

export function touchPresence(userId: string, displayName: string): void {
  seen.set(userId, { displayName, lastSeenAt: Date.now() });
}

export interface PresenceRow {
  userId: string;
  displayName: string;
  /** 最後に見えた時刻(ISO)。卓で遊んでいるだけで一度も見えていなければ null。 */
  lastSeenAt: string | null;
  /** いま遊んでいるゲーム(無ければ null)。 */
  playing: ActiveGameKey | null;
}

export interface PresenceSnapshot {
  /** いまアクティブな人数。 */
  activeCount: number;
  /** うち卓で遊んでいる人数。 */
  playingCount: number;
  /** 直近24時間(サーバーの起動以降)に見えた人数。 */
  last24hCount: number;
  users: PresenceRow[];
}

/** names: 卓で遊んでいるが一度も見えていない人の表示名を引くための関数(DB)。 */
export async function presenceSnapshot(
  namesOf: (userIds: string[]) => Promise<Map<string, string>>
): Promise<PresenceSnapshot> {
  const now = Date.now();
  for (const [id, s] of seen) if (now - s.lastSeenAt > KEEP_MS) seen.delete(id);

  const rows = new Map<string, PresenceRow>();
  for (const [userId, s] of seen) {
    if (now - s.lastSeenAt > ACTIVE_WINDOW_MS) continue;
    rows.set(userId, {
      userId,
      displayName: s.displayName,
      lastSeenAt: new Date(s.lastSeenAt).toISOString(),
      playing: activeGames.getActive(userId),
    });
  }
  const unseenPlayers = activeGames.activeUserIds().filter((id) => !rows.has(id));
  const names = unseenPlayers.length > 0 ? await namesOf(unseenPlayers) : new Map<string, string>();
  for (const userId of unseenPlayers) {
    const s = seen.get(userId);
    rows.set(userId, {
      userId,
      displayName: s?.displayName ?? names.get(userId) ?? userId.slice(0, 8),
      lastSeenAt: s ? new Date(s.lastSeenAt).toISOString() : null,
      playing: activeGames.getActive(userId),
    });
  }

  const users = [...rows.values()].sort((a, b) => {
    if (Boolean(a.playing) !== Boolean(b.playing)) return a.playing ? -1 : 1;
    return (b.lastSeenAt ?? "").localeCompare(a.lastSeenAt ?? "");
  });
  return {
    activeCount: users.length,
    playingCount: users.filter((u) => u.playing).length,
    last24hCount: seen.size,
    users,
  };
}

/**
 * プレイヤー詳細に出す「オンライン / オフライン」と「最終ログイン」(オーナー指示 2026-12-23)。
 *
 * 誰に対しても同じ規則で決める(相手の種別で分岐しない):
 *  - オンライン = 直近5分にアプリを開いていたか、卓に着いてハンドが配られた人。
 *  - 最終ログイン = 見えた時刻・配られた時刻・保存済みの最終ログイン・最後に出たトーナメントのうち、いちばん新しいもの。
 * 管理者画面の人数や /health の playing には影響しない(配られた記録は別に持つ)。
 */
const dealtAt = new Map<string, number>();

/** ハンドが始まるたびに、配られた席の全員ぶん呼ぶ。 */
export function touchSeated(userIds: Iterable<string>): void {
  const now = Date.now();
  for (const id of userIds) dealtAt.set(id, now);
  if (dealtAt.size > 5000) for (const [id, at] of dealtAt) if (now - at > KEEP_MS) dealtAt.delete(id);
}

export interface PlayerPresence {
  online: boolean;
  /** ISO。記録が1つも無ければ null(画面は「--」)。 */
  lastLoginAt: string | null;
}

export function playerPresence(userId: string, stored: (Date | null | undefined)[]): PlayerPresence {
  const live = Math.max(seen.get(userId)?.lastSeenAt ?? 0, dealtAt.get(userId) ?? 0);
  const last = Math.max(live, ...stored.map((d) => d?.getTime() ?? 0));
  return {
    online: live > 0 && Date.now() - live <= ACTIVE_WINDOW_MS,
    lastLoginAt: last > 0 ? new Date(last).toISOString() : null,
  };
}
