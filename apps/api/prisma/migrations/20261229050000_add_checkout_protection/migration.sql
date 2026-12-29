-- Protecao do checkout: contagem de tentativas, bloqueio temporario, revisao manual
-- e origem da confirmacao do pagamento. So acrescenta: nenhuma linha existente muda.
-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "awaiting3ds" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "paidVia" TEXT,
ADD COLUMN     "reviewReasons" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "reviewStatus" TEXT,
ADD COLUMN     "reviewedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "checkout_attempts" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "method" TEXT NOT NULL,
    "outcome" TEXT NOT NULL DEFAULT 'iniciada',
    "emailHash" TEXT,
    "documentHash" TEXT,
    "ipHash" TEXT,

    CONSTRAINT "checkout_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checkout_locks" (
    "key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "checkout_locks_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "checkout_attempts_createdAt_idx" ON "checkout_attempts"("createdAt");

-- CreateIndex
CREATE INDEX "checkout_attempts_emailHash_createdAt_idx" ON "checkout_attempts"("emailHash", "createdAt");

-- CreateIndex
CREATE INDEX "checkout_attempts_documentHash_createdAt_idx" ON "checkout_attempts"("documentHash", "createdAt");

-- CreateIndex
CREATE INDEX "checkout_attempts_ipHash_createdAt_idx" ON "checkout_attempts"("ipHash", "createdAt");

-- CreateIndex
CREATE INDEX "checkout_locks_kind_expiresAt_idx" ON "checkout_locks"("kind", "expiresAt");

