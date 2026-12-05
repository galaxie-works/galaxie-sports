-- Conquistas religadas pelas 0246 e 0249 ficaram com inactive_source preenchido (#1840): a origem do desligamento só
-- vale para a inativa. Limpa a origem das ativas e recalcula a das inativas que não vieram da curadoria pelo critério da
-- 0220: as sem origem (o importador inseria inativa sem ela) e as que a 0246 deixou como engine com motivo de dado.
-- Só dados, só expande. Sem CHECK nova: as rotinas que religam
-- (curadoria, migrations do motor) já limpam a origem, e a tela de curadoria só mostra a origem da inativa.
UPDATE "game"."catalog_achievement"
   SET "inactive_source" = NULL, "updated_at" = now()
 WHERE "active" AND "inactive_source" IS NOT NULL;--> statement-breakpoint
UPDATE "game"."catalog_achievement"
   SET "inactive_source" = CASE WHEN "inactive_reason" LIKE '%o motor ainda não lê%' THEN 'engine' ELSE 'data' END,
       "updated_at" = now()
 WHERE NOT "active"
   AND "inactive_source" IS DISTINCT FROM 'curation'
   AND "inactive_source" IS DISTINCT FROM
       CASE WHEN "inactive_reason" LIKE '%o motor ainda não lê%' THEN 'engine' ELSE 'data' END;
