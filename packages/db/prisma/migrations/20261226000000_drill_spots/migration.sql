-- 特訓の場面(お気に入り・ミス)。仕様は docs/drill-spec.md。
CREATE TABLE "DrillSpot" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "deal" TEXT NOT NULL,
    "favoriteAt" TIMESTAMP(3),
    "missedAt" TIMESTAMP(3),
    "streak" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "DrillSpot_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DrillSpot_userId_key_key" ON "DrillSpot"("userId", "key");
