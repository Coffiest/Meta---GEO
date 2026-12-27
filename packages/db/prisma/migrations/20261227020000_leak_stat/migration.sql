-- プレイヤーごと・大会ごとの、均衡からのズレの集計(絶妙手「!!」の材料)。
CREATE TABLE "LeakStat" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "playedAt" TIMESTAMP(3) NOT NULL,
    "hands" INTEGER NOT NULL,
    "version" INTEGER NOT NULL,
    "data" JSONB NOT NULL,

    CONSTRAINT "LeakStat_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "LeakStat_userId_playedAt_idx" ON "LeakStat"("userId", "playedAt");
CREATE INDEX "LeakStat_tournamentId_idx" ON "LeakStat"("tournamentId");
ALTER TABLE "LeakStat" ENABLE ROW LEVEL SECURITY;
