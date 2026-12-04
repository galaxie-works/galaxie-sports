-- galaxie:concurrently
-- Métrica galaxie_var_unknown_details (coletor var_details, #1250): o mesmo recorte do 0156 (lances de VAR) com o
-- `detail` junto, para a consulta da semana sair só do índice (index-only scan) em vez de buscar cada lance no heap
-- frio do core.event_incident (~10 mi de linhas), que estourava o statement_timeout. O migrate cria o índice com
-- CREATE INDEX CONCURRENTLY, fora de transação, antes de aplicar este arquivo (packages/db/src/concurrent-indexes.ts).
CREATE INDEX IF NOT EXISTS "event_incident_var_detail_idx" ON "core"."event_incident" USING btree ("event_id","detail") WHERE "core"."event_incident"."type" = 'var';
