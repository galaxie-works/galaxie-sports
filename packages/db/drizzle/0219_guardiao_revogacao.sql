CREATE TABLE "fan"."guardian_revocation" (
	"tenant_id" uuid NOT NULL,
	"id" uuid DEFAULT public.uuid_generate_v7() NOT NULL,
	"profile_id" uuid NOT NULL,
	"consent_id" uuid NOT NULL,
	"revoked_by" text NOT NULL,
	"revoked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guardian_revocation_pkey" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "guardian_revocation_by" CHECK (revoked_by in ('guardian', 'client', 'fan'))
);
--> statement-breakpoint
ALTER TABLE "fan"."guardian_revocation" ADD CONSTRAINT "guardian_revocation_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fan"."guardian_revocation" ADD CONSTRAINT "guardian_revocation_profile_fk" FOREIGN KEY ("tenant_id","profile_id") REFERENCES "fan"."profile"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fan"."guardian_revocation" ADD CONSTRAINT "guardian_revocation_consent_fk" FOREIGN KEY ("tenant_id","consent_id") REFERENCES "fan"."guardian_consent"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "guardian_revocation_consent_uq" ON "fan"."guardian_revocation" USING btree ("tenant_id","consent_id");--> statement-breakpoint
CREATE INDEX "guardian_revocation_profile_idx" ON "fan"."guardian_revocation" USING btree ("tenant_id","profile_id","revoked_at");--> statement-breakpoint
-- A revogação (#1112) é só inserção, como a prova: a mesma função da 0203 barra UPDATE, DELETE direto e TRUNCATE.
CREATE TRIGGER "guardian_revocation_no_update" BEFORE UPDATE ON "fan"."guardian_revocation"
  FOR EACH ROW EXECUTE FUNCTION "fan"."guardian_consent_append_only"();--> statement-breakpoint
CREATE TRIGGER "guardian_revocation_no_delete" BEFORE DELETE ON "fan"."guardian_revocation"
  FOR EACH ROW EXECUTE FUNCTION "fan"."guardian_consent_append_only"();--> statement-breakpoint
CREATE TRIGGER "guardian_revocation_no_truncate" BEFORE TRUNCATE ON "fan"."guardian_revocation"
  FOR EACH STATEMENT EXECUTE FUNCTION "fan"."guardian_consent_append_only"();
