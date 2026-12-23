CREATE TABLE "ReviewBadge" (
    "tournamentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "handCount" INTEGER NOT NULL,
    "version" INTEGER NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReviewBadge_pkey" PRIMARY KEY ("tournamentId", "userId")
);
