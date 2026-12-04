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
ALTER TABLE "billing"."tenant_override" DROP CONSTRAINT "tenant_override_kind";--> statement-breakpoint
ALTER TABLE "api"."tenant" ADD COLUMN "coverage" text[];--> statement-breakpoint
ALTER TABLE "api"."tenant" ADD COLUMN "coverage_extra_countries" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "api"."tenant_coverage_country" ADD CONSTRAINT "tenant_coverage_country_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api"."tenant" ADD CONSTRAINT "tenant_coverage_extra_countries" CHECK ("api"."tenant"."coverage_extra_countries" >= 0);--> statement-breakpoint
ALTER TABLE "billing"."tenant_override" ADD CONSTRAINT "tenant_override_kind" CHECK ("billing"."tenant_override"."kind" in ('module_grant', 'module_revoke', 'tier', 'addon', 'feature_grant', 'competition_grant'));