-- #2758: nomes de esporte em `es` no glossário neutro da interface (decisão de 16/12/2026, #2207): Baloncesto e
-- Voleibol, como já era Balonmano. O core.sport é regravado pelo catálogo do ingestor a partir de
-- config/geo/confederations.yaml, e o multisport pelo bootstrap:sports; os dois estão parados, então o banco
-- já existente é corrigido aqui. Só troca o `es`: os outros idiomas ficam como estão.
UPDATE "core"."sport"
   SET "name" = jsonb_set("name", '{es}', to_jsonb(CASE "slug" WHEN 'basketball' THEN 'Baloncesto' ELSE 'Voleibol' END))
 WHERE "slug" IN ('basketball', 'volleyball') AND "name" ->> 'es' IN ('Básquetbol', 'Vóleibol');--> statement-breakpoint
UPDATE "multisport"."sport"
   SET "name" = jsonb_set("name", '{es}', to_jsonb(replace(replace("name" ->> 'es', 'Básquetbol', 'Baloncesto'), 'Vóleibol', 'Voleibol')))
 WHERE "name" ->> 'es' ~ 'Básquetbol|Vóleibol';--> statement-breakpoint
UPDATE "multisport"."discipline"
   SET "name" = jsonb_set("name", '{es}', to_jsonb(replace(replace("name" ->> 'es', 'Básquetbol', 'Baloncesto'), 'Vóleibol', 'Voleibol')))
 WHERE "name" ->> 'es' ~ 'Básquetbol|Vóleibol';
