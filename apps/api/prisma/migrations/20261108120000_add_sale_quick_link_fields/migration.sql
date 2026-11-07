-- Venda rapida com nome livre e link de cartao do Asaas. Todas as colunas sao
-- nulas: migration puramente aditiva, sem preenchimento retroativo.
ALTER TABLE "sales" ADD COLUMN     "customerName" TEXT,
ADD COLUMN     "customerDocument" TEXT,
ADD COLUMN     "asaasCustomerId" TEXT,
ADD COLUMN     "asaasPaymentId" TEXT,
ADD COLUMN     "asaasInvoiceUrl" TEXT;

CREATE INDEX "sales_asaasPaymentId_idx" ON "sales"("asaasPaymentId");
