"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { TermPrompt } from "./Header";
import { RatingHistory } from "./RatingHistory";

export interface RRRatingData {
  rrRating: number;
  roi: number;
  tournamentsPlayed: number;
  nationalRank: number | null;
  totalRankedPlayers: number;
  /** レート(chess.com と同じ単位)。古いサーバーの応答には無い。 */
  rating?: number;
}

export interface TournamentHistoryPoint {
  tournamentId: string;
  gameType: string;
  finishedAt: string;
  buyIn: number;
  payout: number;
  /** 賞金 − バイイン */
  pnl: number;
  finishPosition: number | null;
  seatCount: number;
  rrRatingAfter: number;
  rrRatingDelta: number | null;
  /** このトナメを終えたときのレート(chess.com と同じ単位)。古いトナメは null。 */
  ratingAfter?: number | null;
}

export const GAME_TYPE_LABEL: Record<string, string> = { sng: "Sit & Go", mtt: "MTT" };

/** トナメ偏差値は帯に関わらず常に実数値を表示する(45以下も「< 45」で伏せない)。 */
export function displayRating(rr: number): string {
  return rr.toFixed(2);
}

function formatSigned(n: number): string {
  return `${n > 0 ? "+" : ""}${n.toLocaleString()}`;
}

/** 見出しの左右に細い罫線を添えるラベル(例: ── トナメ偏差値 ──)。kicker表現。 */
export function RuleLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="h-px flex-1 bg-n-5" />
      <span className="text-[11px] font-bold tracking-[0.06em] uppercase text-fg-2 shrink-0">{children}</span>
      <div className="h-px flex-1 bg-n-5" />
    </div>
  );
}

/**
 * 「トナメ偏差値」(RRRating)カード。RRPokerのホーム画面ヒーローカードと同じ構成
 * (アバター/名前の識別行→ヒーロー部の偏差値→参加数/コスト合計/リターン+インマネ率/ROIの
 * 統計グリッド→ランキングを見るボタン→レートの推移の折れ線グラフ)を、モノクロ+ゴールド
 * アクセント(ROIのみ)で表示する。
 * 計算ロジックはpackages/db/src/rrRating.tsでRRPokerの実装と全く同じ式を再現している。
 */
export function RRRatingCard({
  displayName,
  avatarKey,
  frame,
  data,
  itmRate,
  totalBuyIns,
  totalPayouts,
  history,
  onViewLeaderboard,
  onViewHistory,
}: {
  displayName: string;
  avatarKey: string | null;
  /** High Roller / Super High Roller の資格者のアイコン枠。 */
  frame?: "silver" | "gold" | null;
  data: RRRatingData | null;
  itmRate: number;
  totalBuyIns: number;
  totalPayouts: number;
  history: TournamentHistoryPoint[] | null;
  onViewLeaderboard: () => void;
  onViewHistory: () => void;
}) {
  const [infoOpen, setInfoOpen] = useState(false);

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-40px" }}
      transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
      className="rounded-[20px] glass-panel card-stone shadow-e1 overflow-hidden"
    >
      <div className="relative px-5 pt-4 pb-5">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <Avatar avatarKey={avatarKey} displayName={displayName} size={34} frame={frame ?? null} />
            <p className="text-sm font-bold text-fg truncate min-w-0">
              {displayName}
              {/* chess.com と同じく、名前の横にレート。 */}
              {data?.rating != null && <span className="ml-1.5 font-semibold tabular-nums text-fg-3">({data.rating})</span>}
            </p>
          </div>
          <motion.button
            whileTap={{ scale: 0.9 }}
            onClick={() => setInfoOpen((v) => !v)}
            aria-label="トナメ偏差値について"
            className="glass-btn relative h-[26px] w-[26px] shrink-0 rounded-full bg-white/[0.12] before:absolute before:-inset-2.5 before:content-[''] flex items-center justify-center text-n-10"
          >
            <Icon name="info" className="h-3 w-3" />
          </motion.button>
        </div>

        {/* コンソール演出(出典: uiverse.io by kamehame-ha / Jarol20cbのハッカー/コンソール
            演出をこのカードにも適用)。"$ cat rating.log"をタイプしてから偏差値を出す。 */}
        <div className="mb-3 space-y-2">
          <TermPrompt command="cat rating.log" className="justify-center" />
          <RuleLabel>トナメ偏差値</RuleLabel>
        </div>

        <div className="flex items-end gap-2.5 justify-center">
          {!data || data.tournamentsPlayed === 0 ? (
            <p className="text-4xl font-black text-fg-3 tracking-tight">集計中</p>
          ) : (
            <>
              <motion.p
                key={data.rrRating}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="text-5xl font-black text-fg tracking-tight tabular-nums"
              >
                {displayRating(data.rrRating)}
                <span className="term-cursor bg-fg-3" style={{ width: 10, height: 40 }} aria-hidden="true" />
              </motion.p>
              {data.nationalRank != null && (
                <div className="mb-1.5 rounded-full bg-n-4 px-2.5 py-1">
                  <p className="text-xs font-bold text-white">全国{data.nationalRank.toLocaleString()}位</p>
                </div>
              )}
            </>
          )}
        </div>

        <AnimatePresence>
          {infoOpen && (
            <motion.div
              initial={{ opacity: 0, y: -6, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.97 }}
              transition={{ duration: 0.2 }}
              className="mt-3 rounded-xl bg-surface-2 p-3 text-[11px] leading-relaxed text-n-9"
            >
              ROIをもとにトーナメントの実力を偏差値(平均50)で表したもの。参加数が少ないうちは変動しにくく、参加すればするほど実力に近い値になります。
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <div className="px-4 pb-4">
        <div className="grid grid-cols-3 divide-x divide-line border-y border-line py-3 mb-2">
          <StatCol label="参加数" value={(data?.tournamentsPlayed ?? 0).toLocaleString()} />
          <StatCol label="コスト合計" value={totalBuyIns.toLocaleString()} />
          <StatCol label="リターン" value={totalPayouts.toLocaleString()} />
        </div>
        <div className="grid grid-cols-3 divide-x divide-line pb-4">
          <StatCol label="インマネ率" value={`${(itmRate * 100).toFixed(0)}%`} />
          <StatCol label="ROI" value={`${((data?.roi ?? 0) * 100).toFixed(0)}%`} accent />
          <StatCol label="レート" value={data?.rating != null ? String(data.rating) : "--"} accent />
        </div>
        <motion.button
          whileTap={{ scale: 0.97 }}
          onClick={onViewLeaderboard}
          className="glass-btn w-full h-11 rounded-full bg-white/[0.12] text-fg text-[13px] font-bold flex items-center justify-center"
        >
          ランキングを見る
        </motion.button>
      </div>

      <div className="border-t border-line p-4">
        <TermPrompt command="tail -f rating.log" className="mb-3" />
        <RatingHistory history={history} onViewHistory={onViewHistory} />
      </div>
    </motion.div>
  );
}

function StatCol({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="text-center px-1">
      <div className="text-[10px] text-fg-2 mb-0.5">{label}</div>
      <div className={`text-sm font-bold tabular-nums ${accent ? "text-fg" : "text-fg-2"}`}>{value}</div>
    </div>
  );
}
