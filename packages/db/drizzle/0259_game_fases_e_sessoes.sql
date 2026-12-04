-- #1679, #1680 e #1681 (épico #1273): o motor separa a sessão da F1 (`where.session`, lido de
-- core.sport_event_detail.summary.type) e as Finais da NBA passaram a ser `final` (jogo de pós-temporada entre as
-- conferências; a final da NBA Cup virou `cup_final`), e os torneios de seleções do handebol passam a ser `tournament`.
-- Liga as cinco Conquistas que a 0210 deixou inativas por isso.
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
--> statement-breakpoint
-- #1681: os torneios de seleções do handebol (national_teams no config/competitions/handball.yaml) passam a ser
-- `tournament`; o catálogo do ingestor mantém assim nas próximas rodadas. Liga a Conquista que lê esse tipo.
UPDATE "core"."competition"
   SET "type" = 'tournament'
 WHERE "sport" = 'handball' AND "type" = 'cup'
   AND "slug" IN (
  'olympics-handball', 'olympics-handball-women',
  'world-championship-handball', 'world-championship-handball-women',
  'pan-american-games-handball', 'pan-american-games-handball-women',
  'south-central-american-championship-handball', 'south-central-american-championship-handball-women',
  'ehf-euro', 'ehf-euro-women',
  'pan-american-championship-handball', 'pan-american-championship-handball-women'
);
--> statement-breakpoint
UPDATE "game"."catalog_achievement"
   SET "active" = true, "inactive_reason" = NULL, "inactive_source" = NULL
 WHERE "id" = 'handball.loyalty.tournament_games' AND "active" = false AND "curated_at" IS NULL
   AND "inactive_reason" = 'Importada inativa: nenhuma competição é gravada com o tipo tournament (#1681).';
--> statement-breakpoint
-- #1703: as três que esperavam dado novo ganham a regra de verdade (where.format; finish, last_round e
-- scheduled_rounds no fight.result) e seguem inativas até a conferência contra jogos reais (#1276).
UPDATE "game"."catalog_achievement"
   SET "rule" = '{"input":"participation","action":"watched","where":{"sport":["rugby"],"format":["sevens"]}}'::jsonb,
       "requires_data" = ARRAY['fan.participation', 'fan.presence', 'event.sport', 'event.competition.name']::text[],
       "inactive_reason" = 'Importada inativa: where.format (sevens pelo nome da competição) ainda não foi conferido contra jogos reais da base (#1703, #1276).'
 WHERE "id" = 'rugby.loyalty.sevens_weekend' AND "active" = false AND "curated_at" IS NULL
   AND "inactive_reason" LIKE 'nada no contrato diz que um jogo é de sevens%';
--> statement-breakpoint
UPDATE "game"."catalog_achievement"
   SET "rule" = '{"input":"moment","fact":"fight.result","params":{"finish":true,"last_round":true},"presence":"game"}'::jsonb,
       "requires_data" = ARRAY['fight.detail.result.won_type', 'fight.detail.result.round', 'fight.summary.is_main', 'fight.summary.fighters', 'fight.summary.category', 'event.stage.name', 'event.status=finished', 'fan.presence']::text[],
       "inactive_reason" = 'Importada inativa: os rounds programados (luta principal ou de cinturão = 5) ainda não foram conferidos contra lutas reais da base (#1703, #1276).'
 WHERE "id" = 'mma.moments.final_round_finish' AND "active" = false AND "curated_at" IS NULL
   AND "inactive_reason" LIKE 'a linguagem só tem round_max no fato fight.result%';
--> statement-breakpoint
UPDATE "game"."catalog_achievement"
   SET "rule" = '{"input":"moment","fact":"fight.result","params":{"finish":true,"scheduled_rounds":5,"round_min":5},"presence":"game"}'::jsonb,
       "requires_data" = ARRAY['fight.detail.result.won_type', 'fight.detail.result.round', 'fight.summary.is_main', 'fight.summary.fighters', 'fight.summary.category', 'event.stage.name', 'event.status=finished', 'fan.presence']::text[],
       "inactive_reason" = 'Importada inativa: os rounds programados (luta principal ou de cinturão = 5) ainda não foram conferidos contra lutas reais da base (#1703, #1276).'
 WHERE "id" = 'mma.moments.fifth_round_finish' AND "active" = false AND "curated_at" IS NULL
   AND "inactive_reason" LIKE 'precisa de round_min 5%';
