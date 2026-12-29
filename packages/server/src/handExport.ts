import type { ServerResponse } from "node:http";
import { exportHandIds, loadExportHands, type ExportHand } from "@meta-geo/db";
import { HAND_TEXT_SEPARATOR, handToPokerStars } from "@meta-geo/engine";
import { revealedSeatsFromRecord } from "./showdown.js";

/** 1回に DB から読むハンドの数。本番のメモリは少ないので、読んだ分をすぐ送って捨てる。 */
const BATCH = 100;
/** 画面で選べるのは一覧に出ている分(最大1000件)。 */
export const MAX_SELECTED = 1000;

/** 1ハンドを、本人が卓で見えていた情報だけの文章にする。伏せたままの相手の手札は、文章を作る所へも渡さない。 */
export function exportHandText(hand: ExportHand, userId: string): string {
  const shownSeats = revealedSeatsFromRecord(hand);
  return handToPokerStars({
    handId: hand.id,
    tournamentId: hand.tournament.id,
    gameType: hand.tournament.gameType,
    buyIn: hand.tournament.buyIn,
    seatCount: hand.tournament.seatCount,
    smallBlind: hand.levelSmallBlind,
    bigBlind: hand.levelBigBlind,
    buttonSeat: hand.buttonFixedPos,
    board: hand.board,
    playedAt: hand.startedAt ?? hand.createdAt,
    heroSeat: hand.seats.find((s) => s.userId === userId)?.seatIndex ?? -1,
    shownSeats,
    seats: hand.seats.map((s) => ({
      seatIndex: s.seatIndex,
      name: s.user.displayName,
      startingStack: s.startingStack,
      holeCards: s.userId === userId || shownSeats.has(s.seatIndex) ? s.holeCards : [],
      isSmallBlind: s.isSmallBlind,
      isBigBlind: s.isBigBlind,
      resultStackDelta: s.resultStackDelta,
    })),
    actions: hand.actions,
  });
}

const running = new Set<string>();

/** 書き出しを少しずつ送る。同じ人は同時に1つだけ(重い読み取りを重ねない)。途中で失敗したら切って、欠けたファイルを成功に見せない。 */
export async function sendHandExport(res: ServerResponse, userId: string, only: readonly string[] | undefined, headers: Record<string, string>): Promise<void> {
  const fail = (status: number, error: string) => {
    res.writeHead(status, { ...headers, "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error }));
  };
  if (running.has(userId)) return fail(429, "EXPORT_RUNNING");
  running.add(userId);
  try {
    const ids = await exportHandIds(userId, only);
    if (ids.length === 0) return fail(404, "NO_HANDS");
    res.writeHead(200, { ...headers, "content-type": "text/plain; charset=utf-8", "x-hand-count": String(ids.length), "access-control-expose-headers": "x-hand-count" });
    for (let i = 0; i < ids.length && !res.destroyed; i += BATCH) {
      const hands = await loadExportHands(userId, ids.slice(i, i + BATCH));
      const text = hands.map((h) => exportHandText(h, userId) + HAND_TEXT_SEPARATOR).join("");
      if (!res.write(text)) await new Promise<void>((done) => {
        const finish = () => {
          res.off("drain", finish);
          res.off("close", finish);
          done();
        };
        res.once("drain", finish);
        res.once("close", finish);
      });
      // 対局の進行に手番を譲る。
      await new Promise((r) => setTimeout(r, 20));
    }
    res.end();
  } catch (err) {
    console.error("[handExport] failed:", err);
    if (res.headersSent) res.destroy();
    else fail(500, "EXPORT_FAILED");
  } finally {
    running.delete(userId);
  }
}
