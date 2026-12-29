import { getEliteFrames } from "./eliteTier.js";
import { getPlayerStats } from "./bankroll.js";
import { getProfileNumbers } from "./playerProfileCache.js";
import { getRankedPlayerCount, getRRRating } from "./rrRating.js";

/**
 * プレイヤー詳細に出す数字。誰に対しても、実際に打ったハンドと大会の結果から同じ計算で作る
 * (以前は自動の席だけ名前から作った仮の数字を返していて、実際の打ち方と合っていなかった。オーナー指示 2026-12-28)。
 *
 * `ranked` が false の人は、収支・偏差値・全国順位の3つだけ値を出さない(null。画面は「--」)。応答の形は変えない。
 */
export async function getPublicProfile(userId: string, ranked: boolean) {
  const numbers = getProfileNumbers(userId);
  const [stats, rr, frames, { tendencies }, rankedPlayers] = await Promise.all([
    numbers.then((n) => getPlayerStats(userId, n.preflop)),
    getRRRating(userId),
    getEliteFrames([userId]),
    numbers,
    getRankedPlayerCount(),
  ]);
  // 自動の席の相手読みだけに使う項目は応答に出さない。
  const { vpipRate: _v, foldToBetRate: _f, ...shown } = tendencies;
  const all = { ...stats, ...shown };
  return {
    frame: ranked ? (frames.get(userId) ?? null) : null,
    stats: ranked ? all : { ...all, profit: null, nationalRank: null, totalRankedPlayers: rankedPlayers },
    rrRating: ranked
      ? rr
      : { rrRating: null, roi: stats.roi, tournamentsPlayed: stats.tournamentsPlayed, nationalRank: null, totalRankedPlayers: rankedPlayers },
  };
}
