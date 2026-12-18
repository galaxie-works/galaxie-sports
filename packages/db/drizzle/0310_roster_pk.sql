-- #2104, passo 3 de 3: a PK usa o índice único da 0309 (criado sem travar a escrita). O USING INDEX não reconstrói o
-- índice; o NOT NULL implícito confere a coluna numa leitura rápida da tabela.
ALTER TABLE "core"."roster" ADD CONSTRAINT "roster_pkey" PRIMARY KEY USING INDEX "roster_pkey";
