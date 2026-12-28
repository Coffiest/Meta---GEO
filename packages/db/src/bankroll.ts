import { type Card, computeAllInEquity, parseCard, sngPayouts } from "@meta-geo/engine";
import { prisma } from "./client.js";
import { RR_RATING_SHRINKAGE_K, computeRRRatingPopulationStats, ratingFromAdjustedRoi } from "./rrRating.js";
import { PRIVATE_GAME_TYPE, RANKED_TOURNAMENT } from "./rankedGame.js";
import { getRankedEntries } from "./rankedEntries.js";

/**
 * 収支(バンクロール)はTenFourPokerと同様の「±方式」: 残高という疑似通貨を貯める仕組みではなく、
 * バイイン(-)と賞金(+)の累計をプラスマイナスの収支として表示する。台帳(BankrollTransaction)は
 * その導出元として引き続き1本で管理する(残高キャッシュは持たない)。
 */

/**
 * Supabase AuthのauthIdに対応するUserを取得し、無ければ作成する(初回ログイン時)。
 * 新規ユーザーは未オンボーディング状態(onboarded=false)で作られ、名前+アバターを
 * 設定するまでロビーには入れない。
 */
/** lastLoginAt を書き込む間隔(毎リクエストでの書き込みを避ける。管理者画面の表示用なのでこの粒度で十分)。 */
const LAST_LOGIN_TOUCH_THROTTLE_MS = 10 * 60 * 1000;

export async function getOrCreateUserByAuthId(params: {
  authId: string;
  email: string | null;
  displayName: string;
}): Promise<{ id: string; displayName: string; avatarKey: string | null; onboarded: boolean; isNew: boolean }> {
  const existing = await prisma.user.findUnique({ where: { authId: params.authId } });
  if (existing) {
    const now = new Date();
    if (!existing.lastLoginAt || now.getTime() - existing.lastLoginAt.getTime() > LAST_LOGIN_TOUCH_THROTTLE_MS) {
      await prisma.user.update({ where: { id: existing.id }, data: { lastLoginAt: now } });
    }
    return {
      id: existing.id,
      displayName: existing.displayName,
      avatarKey: existing.avatarKey,
      onboarded: existing.onboarded,
      isNew: false,
    };
  }

  const user = await prisma.user.create({
    data: { authId: params.authId, email: params.email, displayName: params.displayName, isBot: false, lastLoginAt: new Date() },
  });
  return { id: user.id, displayName: user.displayName, avatarKey: user.avatarKey, onboarded: user.onboarded, isNew: true };
}

/** オンボーディング(名前+アイコン)を保存し、完了フラグを立てる。アイコンは任意(未設定はnull)。 */
export async function completeOnboarding(params: {
  userId: string;
  displayName: string;
  avatarKey: string | null;
}): Promise<void> {
  await prisma.user.update({
    where: { id: params.userId },
    data: { displayName: params.displayName, avatarKey: params.avatarKey, onboarded: true },
  });
}

/** 管理者画面用: 24時間以内にトーナメント/SNGに参加(バイイン)した人の一覧(新しい順)。 */
export async function listRecentlyPlayedUsers(hours = 24): Promise<{ userId: string; displayName: string; email: string | null; playedAt: Date }[]> {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000);
  const rows = await prisma.bankrollTransaction.findMany({
    where: { kind: "buyIn", createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
    distinct: ["userId"],
    select: { userId: true, createdAt: true, user: { select: { displayName: true, email: true } } },
  });
  return rows.map((r) => ({ userId: r.userId, displayName: r.user.displayName, email: r.user.email, playedAt: r.createdAt }));
}

/** 累計収支(賞金合計 - バイイン合計)。±で表示するための値。 */
export async function getNetProfit(userId: string): Promise<number> {
  const result = await prisma.bankrollTransaction.aggregate({
    where: { userId },
    _sum: { amount: true },
  });
  return result._sum.amount ?? 0;
}

/**
 * バイイン(参加費)を台帳に記帳する。±方式のため「残高不足で参加できない」状態は存在せず、
 * 収支がマイナスに沈むだけ(TenFourPokerと同じく参加自体は常に可能)。
 */
export async function recordBuyIn(params: { userId: string; tournamentId: string; amount: number }): Promise<void> {
  if (params.amount <= 0) return;
  await prisma.bankrollTransaction.create({
    data: {
      userId: params.userId,
      tournamentId: params.tournamentId,
      amount: -params.amount,
      kind: "buyIn",
    },
  });
}

/** トーナメント成績に応じた賞金を台帳に記帳する(0なら記帳しない)。 */
export async function recordPayout(params: { userId: string; tournamentId: string; amount: number }): Promise<void> {
  if (params.amount <= 0) return;
  await prisma.bankrollTransaction.create({
    data: {
      userId: params.userId,
      tournamentId: params.tournamentId,
      amount: params.amount,
      kind: "payout",
    },
  });
}

/**
 * 参加費(バイイン)を返金する。サーバー側の異常(ショウダウンのクラッシュ・卓の異常終了など)で
 * トーナメントが正常に進行できなかった場合の「最低限の保証」として、参加費を台帳へ+側で戻す。
 * 同一トーナメント×ユーザーにつき1回だけ(冪等)。二重返金や正常終了時の誤返金を防ぐ。
 */
export async function refundBuyIn(params: { userId: string; tournamentId: string; amount: number }): Promise<void> {
  if (params.amount <= 0) return;
  const already = await prisma.bankrollTransaction.findFirst({
    where: { userId: params.userId, tournamentId: params.tournamentId, kind: "refund" },
    select: { id: true },
  });
  if (already) return;
  await prisma.bankrollTransaction.create({
    data: {
      userId: params.userId,
      tournamentId: params.tournamentId,
      amount: params.amount,
      kind: "refund",
    },
  });
}

export interface PlayerStats {
  tournamentsPlayed: number;
  itmCount: number;
  /** イン・ザ・マネー率(0-1) */
  itmRate: number;
  totalBuyIns: number;
  totalPayouts: number;
  /** 収支(総payout - 総buyin)。±方式のメイン指標。 */
  profit: number;
  /** ROI = 得た金額 / かけた金額 (buyinが0なら0)。TenFour方式で「1.5倍で返ってきたら150%」の還元率表記。 */
  roi: number;
  /** 全国ランク(収支順、1始まり)。対象トーナメントが無ければnull。 */
  nationalRank: number | null;
  /** ランキング対象の総プレイヤー数 */
  totalRankedPlayers: number;
  vpipCount: number;
  vpipOpportunities: number;
  /** VPIP(0-1) */
  vpipRate: number;
  pfrCount: number;
  pfrOpportunities: number;
  /** PFR(0-1) */
  pfrRate: number;
  threeBetCount: number;
  threeBetOpportunities: number;
  /** 3Bet(0-1) */
  threeBetRate: number;
}

export interface PreflopStats {
  vpipCount: number;
  vpipOpportunities: number;
  pfrCount: number;
  pfrOpportunities: number;
  threeBetCount: number;
  threeBetOpportunities: number;
}

/**
 * VPIP/PFR/3Betをプリフロップのアクションログから集計する。
 *  - VPIP: プリフロップで自発的にチップを投入した割合(コール or レイズ / 参加した全ハンド)
 *  - PFR:  プリフロップでレイズした割合(レイズ / 参加した全ハンド)
 *  - 3Bet: 最初のレイズに対してリレイズをした割合(リレイズ / 自分の前にレイズが1回だけあったハンド)
 * VPIP・PFRとも、BBがアンレイズドポットでチェックしたハンド(意思決定の余地が無い)は
 * 回数・機会のどちらにも含めない(実測のプレイスタイルとして意味を持たないため)。
 */
export async function getPreflopStats(userId: string): Promise<PreflopStats> {
  // DB の中で数えて1行だけ受け取る。以前は全ハンドをアプリへ読み出していて、遊んだ数に比例して遅くなり、転送量も食っていた。
  const [row] = await prisma.$queryRaw<PreflopStats[]>`
    WITH acts AS (
      SELECT a."handId", a."sequenceNumber" AS seq, a."kind", a."seatIndex" = s."seatIndex" AS mine, s."isBigBlind" AS bb,
        count(*) FILTER (WHERE a."kind" IN ('bet', 'raise', 'allIn'))
          OVER (PARTITION BY a."handId" ORDER BY a."sequenceNumber" ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS raises
      FROM "HandSeat" s
      JOIN "Hand" h ON h."id" = s."handId"
      JOIN "Tournament" t ON t."id" = h."tournamentId" AND t."gameType" <> ${PRIVATE_GAME_TYPE}
      JOIN "HandAction" a ON a."handId" = s."handId" AND a."street" = 'preflop' AND a."kind" NOT IN ('postBlind', 'postAnte')
      WHERE s."userId" = ${userId}
    ), first_own AS (
      SELECT DISTINCT ON ("handId") "kind", raises, NOT (bb AND raises = 0 AND "kind" = 'check') AS counted
      FROM acts WHERE mine ORDER BY "handId", seq
    )
    SELECT
      (count(*) FILTER (WHERE counted AND "kind" IN ('call', 'bet', 'raise', 'allIn')))::int AS "vpipCount",
      (count(*) FILTER (WHERE counted))::int AS "vpipOpportunities",
      (count(*) FILTER (WHERE counted AND "kind" IN ('bet', 'raise', 'allIn')))::int AS "pfrCount",
      (count(*) FILTER (WHERE counted))::int AS "pfrOpportunities",
      (count(*) FILTER (WHERE raises = 1 AND "kind" IN ('raise', 'allIn')))::int AS "threeBetCount",
      (count(*) FILTER (WHERE raises = 1))::int AS "threeBetOpportunities"
    FROM first_own`;
  return row!;
}

/** 収支順の順位(1始まり)。全員の結果は、偏差値・ランキングと同じ共有キャッシュから受け取る。 */
async function getProfitRank(userId: string): Promise<{ rank: number | null; total: number }> {
  const profit = new Map<string, number>();
  for (const e of await getRankedEntries()) profit.set(e.userId, (profit.get(e.userId) ?? 0) + e.payout - e.buyIn);
  const mine = profit.get(userId);
  if (mine === undefined) return { rank: null, total: profit.size };
  let above = 0;
  for (const v of profit.values()) if (v > mine) above += 1;
  return { rank: above + 1, total: profit.size };
}

/** ROI・収支・イン・ザ・マネー率・VPIP/PFR/3Bet・全国ランクなどのロビー用サマリースタッツ。 */
export async function getPlayerStats(userId: string, preflopReady?: PreflopStats): Promise<PlayerStats> {
  const [entries, ranking, preflop] = await Promise.all([
    prisma.tournamentEntry.findMany({
      where: { userId, finishPosition: { not: null }, tournament: RANKED_TOURNAMENT },
      select: { payout: true, tournament: { select: { buyIn: true } } },
    }),
    getProfitRank(userId),
    preflopReady ?? getPreflopStats(userId),
  ]);

  const tournamentsPlayed = entries.length;
  const itmCount = entries.filter((e) => e.payout > 0).length;
  const totalBuyIns = entries.reduce((sum, e) => sum + e.tournament.buyIn, 0);
  const totalPayouts = entries.reduce((sum, e) => sum + e.payout, 0);
  const profit = totalPayouts - totalBuyIns;

  return {
    tournamentsPlayed,
    itmCount,
    itmRate: tournamentsPlayed > 0 ? itmCount / tournamentsPlayed : 0,
    totalBuyIns,
    totalPayouts,
    profit,
    roi: totalBuyIns > 0 ? totalPayouts / totalBuyIns : 0,
    nationalRank: ranking.rank,
    totalRankedPlayers: ranking.total,
    vpipCount: preflop.vpipCount,
    vpipOpportunities: preflop.vpipOpportunities,
    vpipRate: preflop.vpipOpportunities > 0 ? preflop.vpipCount / preflop.vpipOpportunities : 0,
    pfrCount: preflop.pfrCount,
    pfrOpportunities: preflop.pfrOpportunities,
    pfrRate: preflop.pfrOpportunities > 0 ? preflop.pfrCount / preflop.pfrOpportunities : 0,
    threeBetCount: preflop.threeBetCount,
    threeBetOpportunities: preflop.threeBetOpportunities,
    threeBetRate: preflop.threeBetOpportunities > 0 ? preflop.threeBetCount / preflop.threeBetOpportunities : 0,
  };
}

export interface BankrollGraphPoint {
  /** 何トーナメント目か(1始まり、表示範囲内での連番) */
  tournamentIndex: number;
  /** 累計収支(賞金累計 − バイイン累計) */
  cumulativeProfit: number;
  /** 累計の得た金額(賞金) */
  cumulativePayout: number;
  /** その時点までの累計ROI = 累計賞金 ÷ 累計バイイン(1.5なら150%) */
  roi: number;
}

/**
 * Statsタブの「ROI / 収支 / 得た金額」3本の折れ線グラフ用に、終了済みトーナメントごとの
 * 累計推移を古い順に返す。集計の定義はgetPlayerStatsのROI/収支/得た金額と同一。
 */
export async function getBankrollGraph(userId: string, limit = 1000): Promise<BankrollGraphPoint[]> {
  // 「直近limitトーナメント」を対象にするため、新しい順に取得してから古い順へ並べ替える
  const entriesDesc = await prisma.tournamentEntry.findMany({
    where: { userId, finishPosition: { not: null }, tournament: RANKED_TOURNAMENT },
    orderBy: { tournament: { createdAt: "desc" } },
    take: limit,
    select: { payout: true, tournament: { select: { buyIn: true } } },
  });
  const entries = entriesDesc.reverse();

  let cumBuyIn = 0;
  let cumPayout = 0;
  return entries.map((e, i) => {
    cumBuyIn += e.tournament.buyIn;
    cumPayout += e.payout;
    return {
      tournamentIndex: i + 1,
      cumulativeProfit: cumPayout - cumBuyIn,
      cumulativePayout: cumPayout,
      roi: cumBuyIn > 0 ? cumPayout / cumBuyIn : 0,
    };
  });
}

export interface TournamentHistoryPoint {
  tournamentId: string;
  gameType: string;
  finishedAt: Date;
  buyIn: number;
  payout: number;
  /** 賞金 − バイイン */
  pnl: number;
  finishPosition: number | null;
  seatCount: number;
  /**
   * このトナメを終えた時点でのトナメ偏差値(近似値)。母集団のmu/sigmaは現在値を使い、
   * 本人の累計ROIだけをそのトナメまでのプレフィックスに絞って再計算する。RRPokerのように
   * 完了時点のmu/sigmaをスナップショット保存してはいないため、厳密な過去再現ではなく
   * 「その時点までの自分の成績で見た偏差値」の近似トレンドである点に留意。
   */
  rrRatingAfter: number;
  /** 直前のトナメからのrrRatingAfterの変動(先頭の1件はnull)。 */
  rrRatingDelta: number | null;
  /** このトナメを終えたときのレート(chess.com と同じ単位)。レートを入れる前のトナメは null。 */
  ratingAfter: number | null;
}

/**
 * ホーム画面「トナメ偏差値」カード下のTournament History折れ線グラフ用に、終了済み
 * トーナメントごとの個別損益(累計ではない)と、そのトナメ終了時点の偏差値推移を古い順に返す。
 */
export async function getTournamentHistory(userId: string, limit = 20): Promise<TournamentHistoryPoint[]> {
  const [entriesDesc, populationStats] = await Promise.all([
    prisma.tournamentEntry.findMany({
      where: { userId, finishPosition: { not: null }, tournament: RANKED_TOURNAMENT },
      orderBy: { tournament: { createdAt: "desc" } },
      take: limit,
      select: {
        payout: true,
        finishPosition: true,
        ratingAfter: true,
        tournament: { select: { id: true, gameType: true, buyIn: true, seatCount: true, finishedAt: true, createdAt: true } },
      },
    }),
    computeRRRatingPopulationStats(),
  ]);

  const entriesAsc = entriesDesc.reverse();
  let cumBuyIns = 0;
  let cumPayouts = 0;
  let prevRating: number | null = null;

  return entriesAsc.map((e, i) => {
    cumBuyIns += e.tournament.buyIn;
    cumPayouts += e.payout;
    const roi = cumBuyIns > 0 ? cumPayouts / cumBuyIns : 0;
    const n = i + 1;
    const adjustedRoi = (n / (n + RR_RATING_SHRINKAGE_K)) * roi + (RR_RATING_SHRINKAGE_K / (n + RR_RATING_SHRINKAGE_K)) * populationStats.mu;
    const rrRatingAfter = ratingFromAdjustedRoi(adjustedRoi, populationStats);
    const rrRatingDelta = prevRating === null ? null : Number((rrRatingAfter - prevRating).toFixed(2));
    prevRating = rrRatingAfter;
    return {
      tournamentId: e.tournament.id,
      gameType: e.tournament.gameType,
      finishedAt: e.tournament.finishedAt ?? e.tournament.createdAt,
      buyIn: e.tournament.buyIn,
      payout: e.payout,
      pnl: e.payout - e.tournament.buyIn,
      finishPosition: e.finishPosition,
      seatCount: e.tournament.seatCount,
      rrRatingAfter,
      rrRatingDelta,
      ratingAfter: e.ratingAfter,
    };
  });
}

export interface HandProfitPoint {
  /** 通算ハンド番号(1始まり) */
  handIndex: number;
  /** 実収支の累計(実額) */
  cumulativeActual: number;
  /** オールインEV調整後の収支累計(実額)。ショーダウン以外・リバーまでアクションがあったハンドは実収支と一致する。 */
  cumulativeEv: number;
  /** ショーダウンに到達したハンドのみの収支累計(実額) */
  cumulativeSd: number;
  /** ショーダウンに至らなかった(フォールドで決着した)ハンドのみの収支累計(実額) */
  cumulativeNsd: number;
}

const STREET_KNOWN_BOARD_COUNT: Readonly<Record<string, number>> = { preflop: 0, flop: 3, turn: 4, river: 5 };

/**
 * 収支推移の折れ線グラフ用データ(実収支/オールインEV調整後収支/SD/NSDの4系列、実額ベース)。
 * オールインEVは、実際にリバーまでアクションが無かった(=途中でオールインが決着し残りのボードが
 * 自動で開かれた)ハンドについてのみ、その時点で既知だったボードを固定し残りカードの決着パターンを
 * 全列挙(未知2枚まで)またはモンテカルロ近似(未知3枚以上、プリフロップオールイン等)して
 * エクイティを算出し、実際の勝敗ではなくエクイティ按分での収支に置き換えて計算する。
 */
export async function getHandProfitGraph(userId: string, limit = 1000): Promise<HandProfitPoint[]> {
  // 直近limit件を対象にするため、いったん新しい順に取得してから古い順に並べ替える
  // (「直近1000ハンド」というボタンの意味を満たすため。全件分の累計を保持するわけではない)。
  const seatsDesc = await prisma.handSeat.findMany({
    where: { userId, hand: { tournament: RANKED_TOURNAMENT } },
    orderBy: { hand: { createdAt: "desc" } },
    take: limit,
    select: {
      seatIndex: true,
      resultStackDelta: true,
      hand: {
        select: {
          board: true,
          wonByFold: true,
          actions: {
            where: { kind: { notIn: ["postBlind", "postAnte"] } },
            orderBy: { sequenceNumber: "asc" },
            select: { seatIndex: true, kind: true, street: true },
          },
          pots: { select: { amount: true, eligibleUserIds: true, winnerUserIds: true } },
          seats: { select: { userId: true, holeCards: true } },
        },
      },
    },
  });
  const seats = seatsDesc.reverse();

  let cumActual = 0;
  let cumEv = 0;
  let cumSd = 0;
  let cumNsd = 0;
  const points: HandProfitPoint[] = [];

  for (const seat of seats) {
    const actual = seat.resultStackDelta;
    cumActual += actual;

    // このシートが自分でフォールドしていれば(全員フォールド決着のハンド含め)、
    // ショーダウンには到達していない = NSD。エクイティ調整も対象外(実収支=EV)。
    const heroFolded = seat.hand.actions.some((a) => a.seatIndex === seat.seatIndex && a.kind === "fold");
    const reachedShowdown = !seat.hand.wonByFold && !heroFolded;

    if (reachedShowdown) {
      cumSd += actual;
    } else {
      cumNsd += actual;
    }

    if (!reachedShowdown) {
      cumEv += actual;
    } else {
      const lastStreet = seat.hand.actions.at(-1)?.street ?? "preflop";
      const knownCount = STREET_KNOWN_BOARD_COUNT[lastStreet] ?? 5;

      if (knownCount >= 5) {
        cumEv += actual;
      } else {
        const knownBoard = seat.hand.board
          .slice(0, knownCount)
          .map((s) => parseCard(s))
          .filter((c): c is Card => c !== null);
        const holeByUser = new Map(seat.hand.seats.map((s) => [s.userId, s.holeCards]));

        let evDeltaFromActual = 0;
        for (const pot of seat.hand.pots) {
          const contenders = pot.eligibleUserIds
            .map((uid) => {
              const parsed = (holeByUser.get(uid) ?? [])
                .map((s) => parseCard(s))
                .filter((c): c is Card => c !== null);
              return parsed.length === 2 ? { id: uid, holeCards: [parsed[0]!, parsed[1]!] as [Card, Card] } : null;
            })
            .filter((c): c is { id: string; holeCards: [Card, Card] } => c !== null);
          // 誰かのホールカードが復元できない、または自分がこのポットの対象外なら調整をスキップする。
          if (contenders.length !== pot.eligibleUserIds.length || contenders.length === 0) continue;
          if (!pot.eligibleUserIds.includes(userId)) continue;

          const equity = computeAllInEquity({ contenders, knownBoard });
          const actualShare = pot.winnerUserIds.includes(userId) ? pot.amount / pot.winnerUserIds.length : 0;
          const evShare = (equity.get(userId) ?? 0) * pot.amount;
          evDeltaFromActual += evShare - actualShare;
        }
        cumEv += actual + evDeltaFromActual;
      }
    }

    points.push({
      handIndex: points.length + 1,
      cumulativeActual: Math.round(cumActual),
      cumulativeEv: Math.round(cumEv),
      cumulativeSd: Math.round(cumSd),
      cumulativeNsd: Math.round(cumNsd),
    });
  }

  return points;
}

export interface LeaderboardRow {
  userId: string;
  displayName: string;
  avatarKey: string | null;
  profit: number;
  roi: number;
  tournamentsPlayed: number;
}

/**
 * 全プレイヤー(実ユーザーのみ、BOT除外)の収支ランキング。
 * 終了済みトーナメントのバイイン/賞金から集計する。
 */
export async function getLeaderboard(limit = 50): Promise<LeaderboardRow[]> {
  const entries = await prisma.tournamentEntry.findMany({
    // 退会したユーザーはランキング・偏差値の母集団から外す(表に一切出さない。オーナー指示)。
    where: { finishPosition: { not: null }, user: { isBot: false, deletedAt: null }, tournament: RANKED_TOURNAMENT },
    select: {
      payout: true,
      tournament: { select: { buyIn: true } },
      user: { select: { id: true, displayName: true, avatarKey: true } },
    },
  });

  const byUser = new Map<string, LeaderboardRow & { totalBuyIns: number }>();
  for (const e of entries) {
    let row = byUser.get(e.user.id);
    if (!row) {
      row = {
        userId: e.user.id,
        displayName: e.user.displayName,
        avatarKey: e.user.avatarKey,
        profit: 0,
        roi: 0,
        tournamentsPlayed: 0,
        totalBuyIns: 0,
      };
      byUser.set(e.user.id, row);
    }
    row.tournamentsPlayed += 1;
    row.totalBuyIns += e.tournament.buyIn;
    row.profit += e.payout - e.tournament.buyIn;
  }

  return [...byUser.values()]
    .map((r) => ({ ...r, roi: r.totalBuyIns > 0 ? r.profit / r.totalBuyIns : 0 }))
    .sort((a, b) => b.profit - a.profit)
    .slice(0, limit)
    .map(({ totalBuyIns: _totalBuyIns, ...row }) => row);
}

export interface HandHistoryRow {
  handId: string;
  playedAt: Date;
  position: string;
  holeCards: string[];
  board: string[];
  /** ヒーローの収支(チップ) */
  deltaChips: number;
  bigBlind: number;
  tournamentId: string;
  /** トーナメント内のハンド番号(#n)。プレイ中のハンド履歴との突き合わせ用。 */
  handNumber: number;
  /** トナメごとのグルーピング用の見出し(ゲーム種別+開始日時)。 */
  tournamentLabel: string;
  isFavorite: boolean;
  /** プリフロップで自分からチップを入れたか(ブラインドだけ・BB のチェックは含めない)。履歴の絞り込みに使う。 */
  joined: boolean;
}

const POSITION_TABLE_6MAX = ["BTN", "SB", "BB", "UTG", "HJ", "CO"];

/**
 * 指定ユーザーのハンド履歴(TenFourのHand History画面相当)。新しい順。
 * `favoritesOnly` を渡すと、お気に入り登録済みのハンドだけに絞り込む。
 * `tournamentId` を渡すと、そのトーナメントのハンドだけに絞り込む(プレイ中のハンド履歴詳細用)。
 */
export async function getUserHandHistory(
  userId: string,
  limit = 100,
  favoritesOnly = false,
  tournamentId?: string,
): Promise<HandHistoryRow[]> {
  const seats = await prisma.handSeat.findMany({
    where: {
      userId,
      ...(favoritesOnly ? { isFavorite: true } : {}),
      ...(tournamentId ? { hand: { is: { tournamentId } } } : {}),
    },
    orderBy: { hand: { createdAt: "desc" } },
    take: limit,
    select: {
      seatIndex: true,
      holeCards: true,
      resultStackDelta: true,
      isFavorite: true,
      hand: {
        select: {
          id: true,
          createdAt: true,
          board: true,
          buttonFixedPos: true,
          levelBigBlind: true,
          tournamentId: true,
          handNumber: true,
          tournament: { select: { seatCount: true, gameType: true, createdAt: true } },
        },
      },
    },
  });

  // 全員の行動を運ばず、自分が参加したハンドの id だけを受け取る(転送量を増やさない)。
  const joined = new Set(
    seats.length === 0
      ? []
      : (
          await prisma.$queryRaw<{ handId: string }[]>`
            SELECT DISTINCT a."handId" FROM "HandAction" a
            JOIN "HandSeat" s ON s."handId" = a."handId" AND s."seatIndex" = a."seatIndex"
            WHERE a."handId" = ANY(${seats.map((s) => s.hand.id)}) AND s."userId" = ${userId}
              AND a."street" = 'preflop' AND a."kind" IN ('call', 'bet', 'raise', 'allIn')`
        ).map((r) => r.handId),
  );

  return seats.map((s) => {
    const seatCount = s.hand.tournament.seatCount;
    const offset = (((s.seatIndex - s.hand.buttonFixedPos) % seatCount) + seatCount) % seatCount;
    const tournamentStart = s.hand.tournament.createdAt;
    // フレンド対戦のハンドも履歴と棋譜解析には残し、それと分かる名前を付ける(オーナー確定)。
    const gameType = s.hand.tournament.gameType;
    const gameLabel = gameType === "mtt" ? "MTT" : gameType === "private" ? "Friend Match" : "Sit & Go";
    return {
      handId: s.hand.id,
      playedAt: s.hand.createdAt,
      position: POSITION_TABLE_6MAX[offset] ?? `+${offset}`,
      holeCards: s.holeCards,
      board: s.hand.board,
      deltaChips: s.resultStackDelta,
      bigBlind: s.hand.levelBigBlind,
      tournamentId: s.hand.tournamentId,
      handNumber: s.hand.handNumber,
      tournamentLabel: `${gameLabel} ・ ${tournamentStart.toLocaleDateString("ja-JP", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}`,
      isFavorite: s.isFavorite,
      joined: joined.has(s.hand.id),
    };
  });
}

/** ハンドのお気に入り登録状態をトグルする。指定ユーザーの座席行が存在しなければ何もしない。 */
export async function setHandFavorite(userId: string, handId: string, isFavorite: boolean): Promise<void> {
  await prisma.handSeat.updateMany({ where: { userId, handId }, data: { isFavorite } });
}

/**
 * 対局中のハンドの星。ハンドは終わるまで記録されないので、それまで預かっておき、記録した直後に付ける
 * (`recordHand` が `applyLiveHandFavorites` を呼ぶ)。もう記録されていれば、その場で付け外しする。
 */
const liveFavorites = new Map<string, Map<string, boolean>>();
const LIVE_FAVORITES_MAX = 500;

export async function setLiveHandFavorite(userId: string, tournamentId: string, handNumber: number, isFavorite: boolean): Promise<void> {
  // 先に預けてから探す。逆の順だと、探した直後に記録されたハンドに付け損ねる。
  const key = `${tournamentId}|${handNumber}`;
  const wants = liveFavorites.get(key) ?? new Map<string, boolean>();
  liveFavorites.set(key, wants.set(userId, isFavorite));
  // 記録されないハンド(中断など)の分がたまり続けないように、古いものから捨てる。
  if (liveFavorites.size > LIVE_FAVORITES_MAX) liveFavorites.delete(liveFavorites.keys().next().value!);
  await prisma.handSeat.updateMany({ where: { userId, hand: { is: { tournamentId, handNumber } } }, data: { isFavorite } });
}

/** 記録したばかりのハンドに、対局中に付けられた星を付ける。 */
export async function applyLiveHandFavorites(handId: string, tournamentId: string, handNumber: number): Promise<void> {
  const key = `${tournamentId}|${handNumber}`;
  const wants = liveFavorites.get(key);
  liveFavorites.delete(key);
  for (const [userId, on] of wants ?? []) if (on) await setHandFavorite(userId, handId, true);
}

export interface PayoutPlace {
  place: number;
  amount: number;
}

/**
 * SNG(参加費1,000)の固定プライズ: 常に上位2名インマネ、1位4,000 / 2位2,000
 * (6人 × 参加費1,000 = プール6,000、還元率100%)。High Roller / Super High Roller も同じ比率で、
 * 参加費に応じた額は engine の `sngPayouts(buyIn)` で求める。
 */
export const SNG_PAYOUTS: PayoutPlace[] = sngPayouts(1000);

export interface MttPrizeStructure {
  fieldSize: number;
  prizePool: number;
  places: PayoutPlace[];
}

/**
 * WSOPメインイベント準拠のMTTプライズ構造。
 *  - 還元率90%(オーナー指定。プール = バイイン総額 × 0.9)
 *  - 入賞はフィールドの上位15%(最低2名)
 *  - ミニマムキャッシュはバイインの約1.5倍(2025年ME: $10Kバイインで$15,000ミンキャッシュ)
 *  - 上位はべき乗則で減衰(大規模フィールドで1位がプールの11〜15%になるWSOPの実カーブに近似)
 *  - 2名入賞の小規模フィールドは65/35
 */
export function computeMttPrizeStructure(fieldSize: number, buyIn: number): MttPrizeStructure {
  const prizePool = Math.round((fieldSize * buyIn * 0.9) / 10) * 10;
  if (fieldSize <= 1 || prizePool <= 0) return { fieldSize, prizePool: 0, places: [] };

  const paidPlaces = Math.max(2, Math.round(fieldSize * 0.15));
  const minCash = Math.round((buyIn * 1.5) / 10) * 10;

  if (paidPlaces === 2) {
    const first = Math.round((prizePool * 0.65) / 10) * 10;
    return {
      fieldSize,
      prizePool,
      places: [
        { place: 1, amount: first },
        { place: 2, amount: prizePool - first },
      ],
    };
  }

  // べき乗則ウェイト(指数1.45)で配分し、ミニマムキャッシュ未満の着順を底上げして
  // 残りを上位に再配分する。
  const weights = Array.from({ length: paidPlaces }, (_, i) => Math.pow(i + 1, -1.45));
  let amounts: number[] = [];
  let floorTotal = 0;
  let flooredFrom = paidPlaces; // このインデックス以降はminCash固定
  for (let iter = 0; iter < paidPlaces; iter++) {
    const remainingPool = prizePool - floorTotal;
    const wSum = weights.slice(0, flooredFrom).reduce((a, b) => a + b, 0);
    amounts = weights.slice(0, flooredFrom).map((w) => Math.round(((remainingPool * w) / wSum) / 10) * 10);
    const firstBelow = amounts.findIndex((a) => a < minCash);
    if (firstBelow === -1) break;
    floorTotal = (paidPlaces - firstBelow) * minCash;
    flooredFrom = firstBelow;
  }
  const places: PayoutPlace[] = [];
  for (let i = 0; i < paidPlaces; i++) {
    places.push({ place: i + 1, amount: i < flooredFrom ? amounts[i]! : minCash });
  }
  // 丸め誤差は1位に吸収させ、合計をプールと厳密に一致させる
  const distributed = places.reduce((sum, p) => sum + p.amount, 0);
  places[0]!.amount += prizePool - distributed;

  return { fieldSize, prizePool, places };
}

/** 後方互換: SNG用途で使われていた旧APIをSNG固定プライズへ委譲する。 */
export function computePayoutStructure(fieldSize: number, buyIn: number): PayoutPlace[] {
  if (fieldSize <= 1) return [];
  if (fieldSize <= 6 && buyIn <= 1000) return SNG_PAYOUTS.slice(0, Math.min(2, fieldSize));
  return computeMttPrizeStructure(fieldSize, buyIn).places;
}
