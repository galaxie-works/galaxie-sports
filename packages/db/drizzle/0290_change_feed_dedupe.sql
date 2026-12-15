-- galaxie:concurrently
-- Dedupe do publish_change (#2088): a busca da linha do mesmo instante filtra created_at = now(), topic, entity_type e
-- entity_id, mas o único índice era só em created_at. Na transação o now() é fixo, e cada gatilho de um lote relia todas
-- as linhas que o lote já tinha gravado. O change_feed_created_idx fica redundante; o DROP vai num PR `contrair`.
CREATE INDEX IF NOT EXISTS "change_feed_dedupe_idx" ON "ops"."change_feed" USING btree ("created_at","topic","entity_type","entity_id");
