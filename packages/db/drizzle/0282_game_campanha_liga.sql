-- Liga opcional da Campanha de Ranking (#1962): o Ranking dela conta só os Palpites dos jogos dessa liga no período.
-- Coluna nula, sem default: só expande (metadado, sem reescrever a tabela).
ALTER TABLE "game"."campaign" ADD COLUMN "competition_id" uuid;
