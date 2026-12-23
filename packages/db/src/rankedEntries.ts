import { prisma } from "./client.js";
import { RANKED_TOURNAMENT } from "./rankedGame.js";

/**
 * 偏差値(RRRating)とリーダーボードが共通して必要とする「順位が確定した実プレイヤーのエントリー」を
 * 1回だけ取得し、ごく短時間だけ共有するキャッシュ。
 *
 * なぜ必要か:
 *  ホームを開くと 偏差値カード / リーダーボード が個別に全体集計を要求し、
 *  そのたびに TournamentEntry を全件フェッチしていた。プレイ数が増えるほど遅くなり続け、
 *  1コアのVMではその間イベントループも塞がる(= 体感の「重い・固まる」)。
 *  同じデータを何度も引かないだけで、ホーム表示のDB往復は3回以上→1回になる。
 *
 * 鮮度について:
 *  1分たったら裏で取り直し(待たせない)、トーナメント結果が確定した時点で明示的に破棄する
 *  (結果画面が偏差値の増減を出すため、古い値を返すと「増減0」に見えてしまう)。
 */

/** これより古ければ、いまある値を返しながら裏で取り直す(名前・アイコンの変更や退会を拾うため)。結果の確定は下の破棄で即反映。 */
const CACHE_TTL_MS = 60_000;

export interface RankedEntryRow {
  userId: string;
  displayName: string;
  avatarKey: string | null;
  buyIn: number;
  payout: number;
  /** 集計の時間軸(週次/直近N件)に使う確定時刻。finishedAtが無ければ作成時刻。 */
  finishedAtMs: number;
}

let cache: { at: number; rows: RankedEntryRow[] } | null = null;
/** 同時に走ったリクエストで同じフェッチを重複させないための共有Promise。 */
let inflight: Promise<RankedEntryRow[]> | null = null;

async function fetchRows(): Promise<RankedEntryRow[]> {
  const entries = await prisma.tournamentEntry.findMany({
    // 退会したユーザーはランキング・偏差値の母集団から外す(表に一切出さない。オーナー指示)。
    where: { finishPosition: { not: null }, user: { isBot: false, deletedAt: null }, tournament: RANKED_TOURNAMENT },
    select: {
      payout: true,
      tournament: { select: { buyIn: true, finishedAt: true, createdAt: true } },
      user: { select: { id: true, displayName: true, avatarKey: true } },
    },
  });
  return entries.map((e) => ({
    userId: e.user.id,
    displayName: e.user.displayName,
    avatarKey: e.user.avatarKey,
    buyIn: e.tournament.buyIn,
    payout: e.payout,
    finishedAtMs: (e.tournament.finishedAt ?? e.tournament.createdAt).getTime(),
  }));
}

/** 順位確定済みエントリー(実プレイヤーのみ)。短時間キャッシュ+同時リクエストの合流つき。 */
export async function getRankedEntries(): Promise<RankedEntryRow[]> {
  if (cache) {
    if (Date.now() - cache.at > CACHE_TTL_MS) load().catch((err) => console.error("[ranked] refresh failed:", err));
    return cache.rows;
  }
  return load();
}

function load(): Promise<RankedEntryRow[]> {
  if (inflight) return inflight;
  inflight = fetchRows()
    .then((rows) => {
      cache = { at: Date.now(), rows };
      return rows;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/**
 * キャッシュを破棄する。トーナメントの着順・払い出しが確定した直後に呼ぶこと
 * (結果画面が偏差値と全国順位の増減を表示するため、そこは必ず最新値で出す)。
 */
export function invalidateRankedEntries(): void {
  cache = null;
}
