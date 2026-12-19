-- Lote de malas de provas: quantas saíram e o frete por mala. Tabela nova,
-- aditiva.
CREATE TABLE "mala_lotes" (
    "campanha" TEXT NOT NULL,
    "malas" INTEGER NOT NULL,
    "custoPorMala" DOUBLE PRECISION NOT NULL,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mala_lotes_pkey" PRIMARY KEY ("campanha")
);
