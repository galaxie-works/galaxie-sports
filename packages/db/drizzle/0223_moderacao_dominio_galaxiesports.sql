-- Domínio liberado da moderação (#1482, decisão do Wagner em 03/12/2026): `galaxie.sports` não é nosso; quem o
-- registrasse passaria links pelo chat e pelas comunidades como se fossem da Galaxie. Troca por `galaxiesports.com`
-- (platform. e api.) só na lista base que ainda está como a 0093 gravou: se a tela da Galaxie já a alterou, fica como
-- está. Nova versão e linha no histórico, como uma edição pela tela.
WITH atualizada AS (
  UPDATE "engage"."moderation_list"
     SET "terms" = ARRAY['galaxiesports.com', 'galaxie.works']::text[],
         "version" = "version" + 1,
         "updated_by" = 'migration',
         "updated_at" = now()
   WHERE "tenant_id" IS NULL
     AND "list" = 'allowed_domains'
     AND "locale" = 'all'
     AND "updated_by" = 'migration'
     AND "terms" = ARRAY['galaxie.sports', 'galaxie.works']::text[]
  RETURNING "id", "list", "locale", "version", "terms"
)
INSERT INTO "engage"."moderation_list_log" ("list_id", "tenant_id", "list", "locale", "version", "terms", "changed_by", "reason")
  SELECT "id", NULL, "list", "locale", "version", "terms", 'migration', 'galaxie.sports não é nosso: troca por galaxiesports.com (#1482)'
    FROM atualizada;
