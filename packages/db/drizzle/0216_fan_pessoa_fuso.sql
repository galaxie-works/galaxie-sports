ALTER TABLE "fan"."profile" ADD COLUMN "favorite_person_id" uuid;--> statement-breakpoint
ALTER TABLE "fan"."profile" ADD COLUMN "favorite_person_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "fan"."profile" ADD COLUMN "time_zone" text;--> statement-breakpoint
ALTER TABLE "fan"."profile" ADD CONSTRAINT "profile_time_zone" CHECK ("fan"."profile"."time_zone" is null or ("fan"."profile"."time_zone" ~ '^[A-Za-z]+(/[A-Za-z0-9_+-]+){0,2}$' and length("fan"."profile"."time_zone") <= 64));--> statement-breakpoint
-- #1286: as duas Conquistas "do seu piloto" e "do seu lutador" ganham a regra de verdade (driver/fighter: favorite).
-- Continuam inativas com o motivo da importação das de momento: a 0233 (#1276) liga junto com as conferidas.
UPDATE "game"."catalog_achievement"
   SET "rule" = '{"input":"moment","fact":"race.result","params":{"driver":"favorite","position_max":3},"presence":"game"}'::jsonb,
       "requires_data" = ARRAY['race.detail.results.position', 'event.participants', 'event.status=finished', 'event.sport', 'fan.presence', 'fan.favorite_person_id']::text[],
       "inactive_reason" = 'Importada inativa: o motor ainda não lê entrada moment (#1277, #1278); falta conferir o fato contra jogos reais da base (#1276).'
 WHERE "id" = 'formula_1.moments.favorite_driver_podium' AND "active" = false
   AND "inactive_reason" LIKE 'não há piloto do coração no Perfil%';
--> statement-breakpoint
UPDATE "game"."catalog_achievement"
   SET "rule" = '{"input":"moment","fact":"fight.result","params":{"fighter":"favorite"},"presence":"game"}'::jsonb,
       "requires_data" = ARRAY['event.participants.result.winner', 'event.status=finished', 'fan.presence', 'fan.favorite_person_id']::text[],
       "inactive_reason" = 'Importada inativa: o motor ainda não lê entrada moment (#1277, #1278); falta conferir o fato contra jogos reais da base (#1276).'
 WHERE "id" = 'mma.moments.favorite_fighter_win' AND "active" = false
   AND "inactive_reason" LIKE 'não há lutador do coração no Perfil%';
