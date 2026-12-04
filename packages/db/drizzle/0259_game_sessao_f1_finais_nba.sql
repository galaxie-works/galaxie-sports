-- #1679 e #1680 (épico #1273): o motor separa a sessão da F1 (`where.session`, lido de
-- core.sport_event_detail.summary.type) e as Finais da NBA passaram a ser `final` (jogo de pós-temporada entre as
-- conferências; a final da NBA Cup virou `cup_final`). Liga as quatro Conquistas que a 0210 deixou inativas por isso.
-- Só dados. Filtra pelo motivo exato da 0210 e por curated_at nulo, para não religar o que a curadoria desligou.
UPDATE "game"."catalog_achievement"
   SET "rule" = '{"input":"participation","action":"watched","where":{"sport":["formula-1"],"session":["race"]}}'::jsonb,
       "requires_data" = ARRAY['fan.participation', 'fan.presence', 'event.sport', 'race.summary.type']::text[],
       "active" = true, "inactive_reason" = NULL, "inactive_source" = NULL
 WHERE "id" = 'formula_1.loyalty.races_watched' AND "active" = false AND "curated_at" IS NULL
   AND "inactive_reason" = 'Importada inativa: o where ainda não separa a corrida dos treinos e da classificação (#1679).';
--> statement-breakpoint
UPDATE "game"."catalog_achievement"
   SET "rule" = '{"input":"participation","action":"watched","where":{"sport":["formula-1"],"session":["race","sprint"],"local_hour":{"from":"06:00","to":"10:59"}}}'::jsonb,
       "requires_data" = ARRAY['fan.participation', 'fan.presence', 'event.sport', 'event.starts_at', 'program.time_zone', 'race.summary.type']::text[],
       "active" = true, "inactive_reason" = NULL, "inactive_source" = NULL
 WHERE "id" = 'formula_1.rhythm.early_bird' AND "active" = false AND "curated_at" IS NULL
   AND "inactive_reason" = 'Importada inativa: o where ainda não separa a corrida dos treinos e da classificação (#1679).';
--> statement-breakpoint
UPDATE "game"."catalog_achievement"
   SET "rule" = '{"input":"participation","action":"watched","where":{"sport":["formula-1"],"session":["race","sprint"],"local_hour":{"from":"22:00","to":"05:59"}}}'::jsonb,
       "requires_data" = ARRAY['fan.participation', 'fan.presence', 'event.sport', 'event.starts_at', 'program.time_zone', 'race.summary.type']::text[],
       "active" = true, "inactive_reason" = NULL, "inactive_source" = NULL
 WHERE "id" = 'formula_1.rhythm.night_owl' AND "active" = false AND "curated_at" IS NULL
   AND "inactive_reason" = 'Importada inativa: o where ainda não separa a corrida dos treinos e da classificação (#1679).';
--> statement-breakpoint
UPDATE "game"."catalog_achievement"
   SET "active" = true, "inactive_reason" = NULL, "inactive_source" = NULL
 WHERE "id" = 'nba.predictions.final_winner' AND "active" = false AND "curated_at" IS NULL
   AND "inactive_reason" = 'Importada inativa: a fase da NBA ainda não separa as Finais dos playoffs (#1680).';
