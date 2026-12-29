import { prisma } from "./client.js";

/**
 * ハンド履歴の書き出し(PokerStars 形式)に使う記録を読む。文章にするのは `engine/handHistoryText.ts`。
 * 読むのは本人が座っていたハンドだけ。1回に読む数は呼ぶ側で区切る(全件を一度にメモリへ載せない)。
 */

/** 書き出すハンドの id。古い順。`only` を渡すと、その中の自分のハンドだけ。 */
export async function exportHandIds(userId: string, only?: readonly string[]): Promise<string[]> {
  const rows = await prisma.handSeat.findMany({
    where: { userId, ...(only ? { handId: { in: [...only] } } : {}) },
    orderBy: { hand: { createdAt: "asc" } },
    select: { handId: true },
  });
  return rows.map((r) => r.handId);
}

/** 渡した順のまま返す。本人が座っていないハンドは返さない。 */
export async function loadExportHands(userId: string, handIds: readonly string[]) {
  const rows = await prisma.hand.findMany({
    where: { id: { in: [...handIds] }, seats: { some: { userId } } },
    select: {
      id: true,
      levelSmallBlind: true,
      levelBigBlind: true,
      buttonFixedPos: true,
      board: true,
      createdAt: true,
      startedAt: true,
      tournament: { select: { id: true, gameType: true, buyIn: true, seatCount: true } },
      seats: {
        select: {
          userId: true,
          seatIndex: true,
          startingStack: true,
          holeCards: true,
          isSmallBlind: true,
          isBigBlind: true,
          resultStackDelta: true,
          user: { select: { displayName: true } },
        },
      },
      actions: { orderBy: { sequenceNumber: "asc" }, select: { seatIndex: true, street: true, kind: true, toAmount: true } },
    },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  return handIds.flatMap((id) => byId.get(id) ?? []);
}
export type ExportHand = Awaited<ReturnType<typeof loadExportHands>>[number];
