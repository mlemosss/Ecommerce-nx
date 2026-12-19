-- Código da etiqueta, para a cliente achar a peça na página /mala. Aditiva e
-- nula: produto sem código continua funcionando.
ALTER TABLE "products" ADD COLUMN "code" TEXT;
CREATE UNIQUE INDEX "products_code_key" ON "products"("code");
