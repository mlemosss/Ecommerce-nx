-- Custo da peca no dia da venda, para o CMV historico. Colunas nulas: aditiva,
-- sem preenchimento retroativo (item antigo continua usando o custo atual).
ALTER TABLE "order_items" ADD COLUMN "unitCost" DOUBLE PRECISION;
ALTER TABLE "sale_items" ADD COLUMN "unitCost" DOUBLE PRECISION;
