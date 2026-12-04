CREATE TABLE "api"."tenant_coverage_country" (
	"tenant_id" uuid NOT NULL,
	"sport" text DEFAULT 'football' NOT NULL,
	"country_code" text NOT NULL,
	"chosen_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_coverage_country_tenant_id_sport_country_code_pk" PRIMARY KEY("tenant_id","sport","country_code"),
	CONSTRAINT "tenant_coverage_country_code" CHECK ("api"."tenant_coverage_country"."country_code" ~ '^[A-Z]{2}(-[A-Z]{3})?$')
);
--> statement-breakpoint
CREATE TABLE "billing"."tenant_competition_grant" (
	"id" uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"sport" text NOT NULL,
	"competition_slug" text NOT NULL,
	"reason" text NOT NULL,
	"granted_by" text NOT NULL,
	"valid_until" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_competition_grant_reason" CHECK (length(trim("billing"."tenant_competition_grant"."reason")) > 0),
	CONSTRAINT "tenant_competition_grant_revoked" CHECK (("billing"."tenant_competition_grant"."revoked_at" is null) = ("billing"."tenant_competition_grant"."revoked_by" is null))
);
--> statement-breakpoint
ALTER TABLE "api"."tenant" ADD COLUMN "coverage" text[];--> statement-breakpoint
ALTER TABLE "api"."tenant" ADD COLUMN "coverage_extra_countries" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "api"."tenant_coverage_country" ADD CONSTRAINT "tenant_coverage_country_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing"."tenant_competition_grant" ADD CONSTRAINT "tenant_competition_grant_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tenant_competition_grant_tenant_idx" ON "billing"."tenant_competition_grant" USING btree ("tenant_id","valid_until");--> statement-breakpoint
ALTER TABLE "api"."tenant" ADD CONSTRAINT "tenant_coverage_extra_countries" CHECK ("api"."tenant"."coverage_extra_countries" >= 0);