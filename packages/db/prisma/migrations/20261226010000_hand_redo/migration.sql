-- 実戦の大悪手の解き直し(続けて正解した回数)。仕様は docs/drill-spec.md。
CREATE TABLE "HandRedo" (
    "userId" TEXT NOT NULL,
    "handId" TEXT NOT NULL,
    "sequenceNumber" INTEGER NOT NULL,
    "streak" INTEGER NOT NULL,
    CONSTRAINT "HandRedo_pkey" PRIMARY KEY ("userId", "handId", "sequenceNumber")
);
