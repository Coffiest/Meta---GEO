CREATE TABLE "Friendship" (
    "pairKey" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "addresseeId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acceptedAt" TIMESTAMP(3),

    CONSTRAINT "Friendship_pkey" PRIMARY KEY ("pairKey")
);
CREATE INDEX "Friendship_requesterId_idx" ON "Friendship"("requesterId");
CREATE INDEX "Friendship_addresseeId_idx" ON "Friendship"("addresseeId");

CREATE TABLE "DirectMessage" (
    "id" TEXT NOT NULL,
    "pairKey" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "receiverId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),

    CONSTRAINT "DirectMessage_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DirectMessage_pairKey_createdAt_idx" ON "DirectMessage"("pairKey", "createdAt");
CREATE INDEX "DirectMessage_receiverId_readAt_idx" ON "DirectMessage"("receiverId", "readAt");
CREATE INDEX "DirectMessage_createdAt_idx" ON "DirectMessage"("createdAt");

-- Supabase の公開キー(anon)から DM やフレンドの関係を直接読めないようにする。許可する規則を1つも作らない = 全部拒否。
-- サーバーは表の持ち主として接続するので影響を受けない。
ALTER TABLE "Friendship" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DirectMessage" ENABLE ROW LEVEL SECURITY;
