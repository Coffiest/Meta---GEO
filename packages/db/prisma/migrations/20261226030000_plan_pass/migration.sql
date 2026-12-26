-- PayPay で買う、1か月分の買い切り(自動更新なし)。packages/db/src/planPass.ts
CREATE TABLE "PlanPass" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "plan" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "amountJpy" INTEGER NOT NULL,
    "stripeSessionId" TEXT NOT NULL,
    "stripePaymentIntentId" TEXT,
    "refundedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlanPass_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PlanPass_stripeSessionId_key" ON "PlanPass"("stripeSessionId");
CREATE UNIQUE INDEX "PlanPass_stripePaymentIntentId_key" ON "PlanPass"("stripePaymentIntentId");
CREATE INDEX "PlanPass_userId_expiresAt_idx" ON "PlanPass"("userId", "expiresAt");
ALTER TABLE "PlanPass" ADD CONSTRAINT "PlanPass_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
