-- Conquistas religadas pelas 0246 e 0249 ficaram com inactive_source preenchido (#1840): a origem do desligamento só
-- vale para a inativa. Limpa a origem das ativas e dá origem às inativas que ficaram sem ela (o importador inseria
-- inativa sem origem), pelo mesmo critério da 0220. Só dados, só expande. Sem CHECK nova: as rotinas que religam
-- (curadoria, migrations do motor) já limpam a origem, e a tela de curadoria só mostra a origem da inativa.
UPDATE "game"."catalog_achievement"
   SET "inactive_source" = NULL, "updated_at" = now()
 WHERE "active" AND "inactive_source" IS NOT NULL;--> statement-breakpoint
UPDATE "game"."catalog_achievement"
   SET "inactive_source" = CASE WHEN "inactive_reason" LIKE '%o motor ainda não lê%' THEN 'engine' ELSE 'data' END,
       "updated_at" = now()
 WHERE NOT "active" AND "inactive_source" IS NULL;
