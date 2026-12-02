CREATE TABLE "fan"."guardian_consent" (
	"tenant_id" uuid NOT NULL,
	"id" uuid DEFAULT public.uuid_generate_v7() NOT NULL,
	"profile_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"country" text NOT NULL,
	"locale" text NOT NULL,
	"text_version" text NOT NULL,
	"features" text[] NOT NULL,
	"method" text NOT NULL,
	"method_provider" text,
	"contact_hash" text NOT NULL,
	"minor_voice" jsonb,
	"granted_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guardian_consent_pkey" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "guardian_consent_method" CHECK (method in ('self_declared', 'estimated')),
	CONSTRAINT "guardian_consent_country" CHECK ("fan"."guardian_consent"."country" ~ '^[A-Z]{2}$'),
	CONSTRAINT "guardian_consent_text_version" CHECK (length("fan"."guardian_consent"."text_version") between 1 and 64),
	CONSTRAINT "guardian_consent_contact_hash" CHECK ("fan"."guardian_consent"."contact_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "guardian_consent_features" CHECK ('read' = any(features) and features <@ array['read', 'predict', 'earnPoints', 'ranking']::text[]),
	CONSTRAINT "guardian_consent_provider" CHECK ((method = 'self_declared' and method_provider is null) or (method <> 'self_declared' and method_provider is not null and length(method_provider) between 1 and 64))
);
--> statement-breakpoint
CREATE TABLE "fan"."guardian_request" (
	"tenant_id" uuid NOT NULL,
	"id" uuid DEFAULT public.uuid_generate_v7() NOT NULL,
	"profile_id" uuid NOT NULL,
	"country" text NOT NULL,
	"locale" text NOT NULL,
	"token_hash" text NOT NULL,
	"contact_hash" text NOT NULL,
	"method" text NOT NULL,
	"minor_voice" jsonb,
	"status" text DEFAULT 'pending' NOT NULL,
	"consent_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guardian_request_pkey" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "guardian_request_status" CHECK (status in ('pending', 'granted', 'denied', 'expired')),
	CONSTRAINT "guardian_request_method" CHECK (method in ('self_declared', 'estimated')),
	CONSTRAINT "guardian_request_country" CHECK ("fan"."guardian_request"."country" ~ '^[A-Z]{2}$'),
	CONSTRAINT "guardian_request_locale" CHECK (length("fan"."guardian_request"."locale") between 2 and 16),
	CONSTRAINT "guardian_request_token_hash" CHECK ("fan"."guardian_request"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "guardian_request_contact_hash" CHECK ("fan"."guardian_request"."contact_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "guardian_request_decided" CHECK ((status = 'pending' and decided_at is null) or (status <> 'pending' and decided_at is not null)),
	CONSTRAINT "guardian_request_consent" CHECK ((status = 'granted' and consent_id is not null) or (status <> 'granted' and consent_id is null))
);
--> statement-breakpoint
ALTER TABLE "fan"."profile" ADD COLUMN "guardian_features" text[];--> statement-breakpoint
ALTER TABLE "fan"."guardian_consent" ADD CONSTRAINT "guardian_consent_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fan"."guardian_consent" ADD CONSTRAINT "guardian_consent_profile_fk" FOREIGN KEY ("tenant_id","profile_id") REFERENCES "fan"."profile"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fan"."guardian_consent" ADD CONSTRAINT "guardian_consent_request_fk" FOREIGN KEY ("tenant_id","request_id") REFERENCES "fan"."guardian_request"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fan"."guardian_request" ADD CONSTRAINT "guardian_request_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fan"."guardian_request" ADD CONSTRAINT "guardian_request_profile_fk" FOREIGN KEY ("tenant_id","profile_id") REFERENCES "fan"."profile"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "guardian_consent_request_uq" ON "fan"."guardian_consent" USING btree ("tenant_id","request_id");--> statement-breakpoint
CREATE INDEX "guardian_consent_profile_idx" ON "fan"."guardian_consent" USING btree ("tenant_id","profile_id","granted_at");--> statement-breakpoint
CREATE UNIQUE INDEX "guardian_request_token_uq" ON "fan"."guardian_request" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "guardian_request_profile_idx" ON "fan"."guardian_request" USING btree ("tenant_id","profile_id","created_at");--> statement-breakpoint
CREATE INDEX "guardian_request_contact_idx" ON "fan"."guardian_request" USING btree ("tenant_id","contact_hash","created_at");--> statement-breakpoint
CREATE INDEX "guardian_request_created_idx" ON "fan"."guardian_request" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "guardian_request_pending_idx" ON "fan"."guardian_request" USING btree ("expires_at") WHERE "fan"."guardian_request"."status" = 'pending';--> statement-breakpoint
ALTER TABLE "fan"."profile" ADD CONSTRAINT "profile_guardian_features" CHECK ("fan"."profile"."guardian_features" is null or (guardian_status = 'granted' and 'read' = any(guardian_features) and guardian_features <@ array['read', 'predict', 'earnPoints', 'ranking']::text[]));--> statement-breakpoint
-- A prova da autorização do responsável (#1108) é só inserção: revogação é um registro novo (#1112). DELETE só pela
-- cascata (Perfil ou cliente apagados); o expurgo pelo prazo de guarda da ficha entra no #1112. TRUNCATE nunca.
CREATE OR REPLACE FUNCTION "fan"."guardian_consent_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'fan.guardian_consent é só inserção: a revogação é um registro novo';
END $$;--> statement-breakpoint
CREATE TRIGGER "guardian_consent_no_update" BEFORE UPDATE ON "fan"."guardian_consent"
  FOR EACH ROW EXECUTE FUNCTION "fan"."guardian_consent_append_only"();--> statement-breakpoint
CREATE TRIGGER "guardian_consent_no_delete" BEFORE DELETE ON "fan"."guardian_consent"
  FOR EACH ROW EXECUTE FUNCTION "fan"."guardian_consent_append_only"();--> statement-breakpoint
CREATE TRIGGER "guardian_consent_no_truncate" BEFORE TRUNCATE ON "fan"."guardian_consent"
  FOR EACH STATEMENT EXECUTE FUNCTION "fan"."guardian_consent_append_only"();
