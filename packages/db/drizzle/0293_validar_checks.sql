-- Valida os CHECKs da 0291 nas linhas que já existem (#2099: VALIDATE pega só SHARE UPDATE EXCLUSIVE, sem parar a
-- escrita). Uma linha antiga fora da regra não derruba o deploy: o CHECK fica NOT VALID (a linha nova segue conferida).
-- O RAISE WARNING não aparece no log do migrate (o cliente descarta notices), então a conferência pós-deploy é
-- `select conrelid::regclass, conname from pg_constraint where not convalidated and contype = 'c'`; o que sair ali
-- tem o dado corrigido numa migration própria e o VALIDATE repetido.
DO $$
BEGIN
  ALTER TABLE "ops"."job_request" VALIDATE CONSTRAINT "job_request_status";
EXCEPTION WHEN check_violation THEN
  RAISE WARNING 'CHECK job_request_status ficou NOT VALID: há linha antiga fora da regra';
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "ops"."job_run" VALIDATE CONSTRAINT "job_run_status";
EXCEPTION WHEN check_violation THEN
  RAISE WARNING 'CHECK job_run_status ficou NOT VALID: há linha antiga fora da regra';
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "api"."tenant" VALIDATE CONSTRAINT "tenant_privacy_url";
EXCEPTION WHEN check_violation THEN
  RAISE WARNING 'CHECK tenant_privacy_url ficou NOT VALID: há linha antiga fora da regra';
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "api"."tenant" VALIDATE CONSTRAINT "tenant_default_locale";
EXCEPTION WHEN check_violation THEN
  RAISE WARNING 'CHECK tenant_default_locale ficou NOT VALID: há linha antiga fora da regra';
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "api"."webhook_delivery" VALIDATE CONSTRAINT "webhook_delivery_status";
EXCEPTION WHEN check_violation THEN
  RAISE WARNING 'CHECK webhook_delivery_status ficou NOT VALID: há linha antiga fora da regra';
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "ops"."publishable_key" VALIDATE CONSTRAINT "publishable_key_default_locale";
EXCEPTION WHEN check_violation THEN
  RAISE WARNING 'CHECK publishable_key_default_locale ficou NOT VALID: há linha antiga fora da regra';
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "engage"."moderation_list" VALIDATE CONSTRAINT "moderation_list_locale_format";
EXCEPTION WHEN check_violation THEN
  RAISE WARNING 'CHECK moderation_list_locale_format ficou NOT VALID: há linha antiga fora da regra';
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "engage"."moderation_appeal" VALIDATE CONSTRAINT "moderation_appeal_decision_note";
EXCEPTION WHEN check_violation THEN
  RAISE WARNING 'CHECK moderation_appeal_decision_note ficou NOT VALID: há linha antiga fora da regra';
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "engage"."moderation_report" VALIDATE CONSTRAINT "moderation_report_target";
EXCEPTION WHEN check_violation THEN
  RAISE WARNING 'CHECK moderation_report_target ficou NOT VALID: há linha antiga fora da regra';
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "game"."catalog_achievement" VALIDATE CONSTRAINT "catalog_achievement_active_source";
EXCEPTION WHEN check_violation THEN
  RAISE WARNING 'CHECK catalog_achievement_active_source ficou NOT VALID: há linha antiga fora da regra';
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "game"."fraud_signal" VALIDATE CONSTRAINT "fraud_signal_kind";
EXCEPTION WHEN check_violation THEN
  RAISE WARNING 'CHECK fraud_signal_kind ficou NOT VALID: há linha antiga fora da regra';
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "community"."app_site" VALIDATE CONSTRAINT "app_site_brand_name";
EXCEPTION WHEN check_violation THEN
  RAISE WARNING 'CHECK app_site_brand_name ficou NOT VALID: há linha antiga fora da regra';
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "community"."app_site" VALIDATE CONSTRAINT "app_site_logo_url";
EXCEPTION WHEN check_violation THEN
  RAISE WARNING 'CHECK app_site_logo_url ficou NOT VALID: há linha antiga fora da regra';
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "community"."poll" VALIDATE CONSTRAINT "poll_auto_kind";
EXCEPTION WHEN check_violation THEN
  RAISE WARNING 'CHECK poll_auto_kind ficou NOT VALID: há linha antiga fora da regra';
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "community"."post" VALIDATE CONSTRAINT "post_auto_kind";
EXCEPTION WHEN check_violation THEN
  RAISE WARNING 'CHECK post_auto_kind ficou NOT VALID: há linha antiga fora da regra';
END $$;
