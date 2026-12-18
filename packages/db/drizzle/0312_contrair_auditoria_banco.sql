-- contrair (#2100, #2088, #2109): tira o que já foi substituído em produção e o código no ar não usa mais.
-- - moderation_list_locale (lista fixa de idiomas): substituído pelo moderation_list_locale_format da 0291/0293.
-- - event_incident_var_idx (0156): coberto pelo event_incident_var_detail_idx (event_id, detail), mesmo predicado.
-- - change_feed_created_idx: coberto pelo change_feed_dedupe_idx da 0290, que começa pelo created_at.
-- - moderation_report_case_idx (tenant_id, case_id): coberto pelo único moderation_report_once_uq
--   (tenant_id, case_id, reporter_profile_id).
-- O DROP INDEX comum pega ACCESS EXCLUSIVE só pelo instante de tirar o índice (não varre a tabela); o lock_timeout
-- faz o migrate falhar em vez de enfileirar a escrita atrás de uma transação longa.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "engage"."moderation_list" DROP CONSTRAINT IF EXISTS "moderation_list_locale";--> statement-breakpoint
DROP INDEX IF EXISTS "core"."event_incident_var_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "ops"."change_feed_created_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "engage"."moderation_report_case_idx";
