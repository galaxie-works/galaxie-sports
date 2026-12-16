-- galaxie:concurrently
-- Poda do change feed (#2036): a última linha de cada entidade fica, e o `exists` da retenção acha a linha mais
-- nova da mesma entidade direto por este índice (antes, `not in` com o max(id) agrupado da tabela inteira a cada lote).
CREATE INDEX IF NOT EXISTS "change_feed_entity_idx" ON "ops"."change_feed" USING btree ("entity_type","entity_id","id");