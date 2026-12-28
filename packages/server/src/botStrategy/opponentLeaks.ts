import { getRecentLeaks, type Leaks } from "@meta-geo/db";

/**
 * 相手の癖(棋譜解析の「絶妙手」と同じ集計 `LeakStat`)。判断は同期で行うので「手元にあれば返す。古ければ裏で読む」だけ。
 * 相手が誰でも同じように読む(種別で分岐しない)。1人数行の集計済みの行だけを、同じ卓の人をまとめて読む(転送量を抑える)。
 */
const REFRESH_MS = 60 * 60_000;
const MAX_ENTRIES = 2_000;
const cache = new Map<string, { at: number; leaks: Leaks }>();

export function leaksOf(playerIds: readonly string[]): Map<string, Leaks> {
  const now = Date.now();
  const stale = playerIds.filter((id) => now - (cache.get(id)?.at ?? 0) > REFRESH_MS);
  if (stale.length > 0) {
    if (cache.size > MAX_ENTRIES) cache.clear();
    // 先に時刻を入れておき、読み終わるまで同じ人を何度も頼まない。
    for (const id of stale) cache.set(id, { at: now, leaks: cache.get(id)?.leaks ?? {} });
    getRecentLeaks(stale)
      .then((found) => found.forEach((leaks, id) => cache.set(id, { at: now, leaks })))
      .catch(() => {});
  }
  return new Map(playerIds.map((id) => [id, cache.get(id)?.leaks ?? {}]));
}
