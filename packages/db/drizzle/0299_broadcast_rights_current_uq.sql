-- galaxie:concurrently
-- Uma versão vigente dos direitos por competição, temporada e país (#2040, parte 2). A produção não tinha duplicadas
-- (339 linhas vigentes, conferido pelo coordenador em 16/12), então o índice entra direto.
CREATE UNIQUE INDEX IF NOT EXISTS "broadcast_rights_current_uq" ON "enrich"."broadcast_rights" USING btree ("competition_slug","season","country_code") WHERE "enrich"."broadcast_rights"."superseded_by" is null;
