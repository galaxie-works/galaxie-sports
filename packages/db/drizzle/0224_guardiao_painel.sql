CREATE TABLE "fan"."guardian_setting" (
	"tenant_id" uuid NOT NULL,
	"id" uuid DEFAULT public.uuid_generate_v7() NOT NULL,
	"profile_id" uuid NOT NULL,
	"consent_id" uuid NOT NULL,
	"features" text[] NOT NULL,
	"daily_minutes" smallint,
	"changed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guardian_setting_pkey" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "guardian_setting_features" CHECK ('read' = any(features) and features <@ array['read', 'predict', 'earnPoints', 'ranking']::text[]),
	CONSTRAINT "guardian_setting_daily_minutes" CHECK ("fan"."guardian_setting"."daily_minutes" is null or "fan"."guardian_setting"."daily_minutes" between 15 and 1440)
);
--> statement-breakpoint
ALTER TABLE "fan"."profile" ADD COLUMN "guardian_daily_minutes" smallint;--> statement-breakpoint
ALTER TABLE "fan"."guardian_setting" ADD CONSTRAINT "guardian_setting_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fan"."guardian_setting" ADD CONSTRAINT "guardian_setting_profile_fk" FOREIGN KEY ("tenant_id","profile_id") REFERENCES "fan"."profile"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fan"."guardian_setting" ADD CONSTRAINT "guardian_setting_consent_fk" FOREIGN KEY ("tenant_id","consent_id") REFERENCES "fan"."guardian_consent"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "guardian_setting_consent_idx" ON "fan"."guardian_setting" USING btree ("tenant_id","consent_id","changed_at");--> statement-breakpoint
ALTER TABLE "fan"."profile" ADD CONSTRAINT "profile_guardian_daily_minutes" CHECK ("fan"."profile"."guardian_daily_minutes" is null or "fan"."profile"."guardian_daily_minutes" between 15 and 1440);--> statement-breakpoint
-- Os ajustes do responsável (#1111) são só inserção, como a prova: a mesma função da 0203.
CREATE TRIGGER "guardian_setting_no_update" BEFORE UPDATE ON "fan"."guardian_setting"
  FOR EACH ROW EXECUTE FUNCTION "fan"."guardian_consent_append_only"();--> statement-breakpoint
CREATE TRIGGER "guardian_setting_no_delete" BEFORE DELETE ON "fan"."guardian_setting"
  FOR EACH ROW EXECUTE FUNCTION "fan"."guardian_consent_append_only"();--> statement-breakpoint
CREATE TRIGGER "guardian_setting_no_truncate" BEFORE TRUNCATE ON "fan"."guardian_setting"
  FOR EACH STATEMENT EXECUTE FUNCTION "fan"."guardian_consent_append_only"();
