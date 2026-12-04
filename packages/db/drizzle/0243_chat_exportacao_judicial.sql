CREATE TABLE "chat"."legal_export" (
	"tenant_id" uuid NOT NULL,
	"id" uuid DEFAULT public.uuid_generate_v7() NOT NULL,
	"profile_id" uuid NOT NULL,
	"case_ref" text NOT NULL,
	"authority" text NOT NULL,
	"period_from" timestamp with time zone NOT NULL,
	"period_to" timestamp with time zone NOT NULL,
	"note" text,
	"requested_by" text NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"hold_until" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"exported_rows" integer,
	"generated_by" text,
	"generated_at" timestamp with time zone,
	"purge_at" timestamp with time zone NOT NULL,
	CONSTRAINT "legal_export_pkey" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "legal_export_status" CHECK (status in ('pending', 'delivered', 'rejected')),
	CONSTRAINT "legal_export_case_ref" CHECK (length("chat"."legal_export"."case_ref") between 1 and 120),
	CONSTRAINT "legal_export_authority" CHECK (length("chat"."legal_export"."authority") between 1 and 200),
	CONSTRAINT "legal_export_note" CHECK ("chat"."legal_export"."note" is null or length("chat"."legal_export"."note") <= 1000),
	CONSTRAINT "legal_export_decision_note" CHECK ("chat"."legal_export"."decision_note" is null or length("chat"."legal_export"."decision_note") <= 1000),
	CONSTRAINT "legal_export_period" CHECK ("chat"."legal_export"."period_from" < "chat"."legal_export"."period_to")
);
--> statement-breakpoint
ALTER TABLE "chat"."legal_export" ADD CONSTRAINT "legal_export_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "legal_export_status_idx" ON "chat"."legal_export" USING btree ("status","requested_at");--> statement-breakpoint
CREATE INDEX "legal_export_profile_idx" ON "chat"."legal_export" USING btree ("tenant_id","profile_id","requested_at");--> statement-breakpoint
CREATE INDEX "legal_export_purge_idx" ON "chat"."legal_export" USING btree ("purge_at");