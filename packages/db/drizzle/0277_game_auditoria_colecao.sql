-- #1746: amplia o check de game.audit_log.kind com 'collection.completed'. Contrair só no nome: o check novo aceita
-- tudo o que o antigo aceitava. NOT VALID + VALIDATE para não segurar as escritas da auditoria durante a varredura.
ALTER TABLE "game"."audit_log" DROP CONSTRAINT "audit_log_kind";--> statement-breakpoint
ALTER TABLE "game"."audit_log" ADD CONSTRAINT "audit_log_kind" CHECK (kind in ('prediction.placed', 'prediction.scored', 'prediction.reverted', 'prediction.voided', 'participation.counted', 'achievement.step_reached', 'achievement.completed', 'card.granted', 'level.reached', 'program.rules_changed', 'program.achievement_changed', 'fraud.flagged', 'collection.completed')) NOT VALID;--> statement-breakpoint
ALTER TABLE "game"."audit_log" VALIDATE CONSTRAINT "audit_log_kind";--> statement-breakpoint
-- Auditoria das Coleções fechadas antes desta migration, a partir da própria linha de game.collection_completed.
INSERT INTO "game"."audit_log" ("tenant_id", "program_country", "profile_id", "kind", "subject", "source_event", "rule_version", "detail", "created_at")
SELECT c."tenant_id", c."program_country", c."profile_id", 'collection.completed', 'collection:' || c."collection_id",
       c."source_event", c."rule_version",
       jsonb_build_object(
         'collection_id', c."collection_id",
         'cards', (SELECT count(*)::int FROM "game"."catalog_collection_card" k WHERE k."collection_id" = c."collection_id"),
         'unlock', jsonb_build_object('kind', c."unlock_kind", 'id', c."unlock_id"),
         'backfill', true),
       c."completed_at"
  FROM "game"."collection_completed" c
 WHERE NOT EXISTS (
   SELECT 1 FROM "game"."audit_log" l
    WHERE l."tenant_id" = c."tenant_id" AND l."program_country" = c."program_country"
      AND l."profile_id" = c."profile_id" AND l."kind" = 'collection.completed'
      AND l."subject" = 'collection:' || c."collection_id");
