CREATE TABLE "game"."campaign" (
	"tenant_id" uuid NOT NULL,
	"id" uuid DEFAULT public.uuid_generate_v7() NOT NULL,
	"program_country" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"basis" text NOT NULL,
	"period" text,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"title" jsonb NOT NULL,
	"description" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sponsor_id" uuid,
	"currency" text NOT NULL,
	"legal_classification" text,
	"legal_classified_by" text,
	"legal_classified_at" timestamp with time zone,
	"organizer_accepted" boolean DEFAULT false NOT NULL,
	"rule_version" integer,
	"created_by" text NOT NULL,
	"published_at" timestamp with time zone,
	"published_by" text,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaign_pkey" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "campaign_status" CHECK (status in ('draft', 'published', 'closed', 'cancelled')),
	CONSTRAINT "campaign_basis" CHECK (basis in ('ranking_month', 'ranking_year', 'achievements')),
	CONSTRAINT "campaign_period_shape" CHECK (("game"."campaign"."basis" = 'ranking_month' and "game"."campaign"."period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
        or ("game"."campaign"."basis" = 'ranking_year' and "game"."campaign"."period" ~ '^[0-9]{4}$')
        or ("game"."campaign"."basis" = 'achievements' and "game"."campaign"."period" is null and "game"."campaign"."starts_at" is not null and "game"."campaign"."ends_at" > "game"."campaign"."starts_at")),
	CONSTRAINT "campaign_currency" CHECK ("game"."campaign"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "campaign_legal_len" CHECK ("game"."campaign"."legal_classification" is null or length("game"."campaign"."legal_classification") between 1 and 200),
	CONSTRAINT "campaign_published_shape" CHECK ("game"."campaign"."status" in ('draft', 'cancelled') or ("game"."campaign"."published_at" is not null and "game"."campaign"."published_by" is not null))
);
--> statement-breakpoint
CREATE TABLE "game"."prize" (
	"tenant_id" uuid NOT NULL,
	"id" uuid DEFAULT public.uuid_generate_v7() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" jsonb NOT NULL,
	"description" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"unit_value" numeric(12, 2),
	"trigger" text NOT NULL,
	"rank_from" integer,
	"rank_to" integer,
	"level" smallint,
	"achievement_id" text,
	"step" smallint,
	"quantity" integer,
	"display_seq" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prize_pkey" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "prize_kind" CHECK (kind in ('physical', 'coupon', 'ticket', 'experience', 'badge')),
	CONSTRAINT "prize_trigger" CHECK (trigger in ('rank', 'level', 'achievement_step')),
	CONSTRAINT "prize_trigger_shape" CHECK (("game"."prize"."trigger" = 'rank' and "game"."prize"."rank_from" >= 1 and "game"."prize"."rank_to" >= "game"."prize"."rank_from" and "game"."prize"."rank_to" <= 1000
           and "game"."prize"."level" is null and "game"."prize"."achievement_id" is null and "game"."prize"."step" is null and "game"."prize"."quantity" is null)
        or ("game"."prize"."trigger" = 'level' and "game"."prize"."level" >= 1 and "game"."prize"."rank_from" is null and "game"."prize"."rank_to" is null
           and "game"."prize"."achievement_id" is null and "game"."prize"."step" is null)
        or ("game"."prize"."trigger" = 'achievement_step' and "game"."prize"."achievement_id" is not null and "game"."prize"."step" between 1 and 5
           and "game"."prize"."rank_from" is null and "game"."prize"."rank_to" is null and "game"."prize"."level" is null)),
	CONSTRAINT "prize_unit_value" CHECK ("game"."prize"."unit_value" is null or "game"."prize"."unit_value" >= 0),
	CONSTRAINT "prize_quantity" CHECK ("game"."prize"."quantity" is null or "game"."prize"."quantity" >= 1)
);
--> statement-breakpoint
CREATE TABLE "game"."prize_award" (
	"tenant_id" uuid NOT NULL,
	"id" uuid DEFAULT public.uuid_generate_v7() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"prize_id" uuid NOT NULL,
	"program_country" text NOT NULL,
	"account_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"position" integer,
	"status" text NOT NULL,
	"unique_scope" uuid NOT NULL,
	"delivered_at" timestamp with time zone,
	"delivered_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prize_award_pkey" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "prize_award_status" CHECK (status in ('awarded', 'pending_client', 'delivered', 'skipped_minor_holder')),
	CONSTRAINT "prize_award_delivered_shape" CHECK (("game"."prize_award"."status" = 'delivered') = ("game"."prize_award"."delivered_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "game"."prize_code" (
	"tenant_id" uuid NOT NULL,
	"id" uuid DEFAULT public.uuid_generate_v7() NOT NULL,
	"prize_id" uuid NOT NULL,
	"code_cipher" text NOT NULL,
	"award_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prize_code_pkey" PRIMARY KEY("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "game"."ranking_snapshot" (
	"tenant_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"profile_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"points" bigint NOT NULL,
	"full_hits" integer NOT NULL,
	"reached_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ranking_snapshot_pkey" PRIMARY KEY("tenant_id","campaign_id","position"),
	CONSTRAINT "ranking_snapshot_position" CHECK ("game"."ranking_snapshot"."position" >= 1)
);
--> statement-breakpoint
CREATE TABLE "game"."regulation_version" (
	"tenant_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"locale" text NOT NULL,
	"body" text NOT NULL,
	"source" text DEFAULT 'template' NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "regulation_version_pkey" PRIMARY KEY("tenant_id","campaign_id","version","locale"),
	CONSTRAINT "regulation_version_locale" CHECK ("game"."regulation_version"."locale" in ('pt', 'es', 'en')),
	CONSTRAINT "regulation_version_source" CHECK ("game"."regulation_version"."source" in ('template', 'cosmos')),
	CONSTRAINT "regulation_version_positive" CHECK ("game"."regulation_version"."version" >= 1),
	CONSTRAINT "regulation_version_body_len" CHECK (length("game"."regulation_version"."body") between 1 and 60000)
);
--> statement-breakpoint
ALTER TABLE "game"."campaign" ADD CONSTRAINT "campaign_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game"."campaign" ADD CONSTRAINT "campaign_program_fk" FOREIGN KEY ("tenant_id","program_country") REFERENCES "game"."program"("tenant_id","program_country") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game"."campaign" ADD CONSTRAINT "campaign_sponsor_fk" FOREIGN KEY ("tenant_id","sponsor_id") REFERENCES "engage"."sponsor"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game"."prize" ADD CONSTRAINT "prize_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game"."prize" ADD CONSTRAINT "prize_campaign_fk" FOREIGN KEY ("tenant_id","campaign_id") REFERENCES "game"."campaign"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game"."prize_award" ADD CONSTRAINT "prize_award_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game"."prize_award" ADD CONSTRAINT "prize_award_prize_fk" FOREIGN KEY ("tenant_id","prize_id") REFERENCES "game"."prize"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game"."prize_award" ADD CONSTRAINT "prize_award_campaign_fk" FOREIGN KEY ("tenant_id","campaign_id") REFERENCES "game"."campaign"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game"."prize_award" ADD CONSTRAINT "prize_award_account_fk" FOREIGN KEY ("tenant_id","account_id") REFERENCES "fan"."account"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game"."prize_code" ADD CONSTRAINT "prize_code_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game"."prize_code" ADD CONSTRAINT "prize_code_prize_fk" FOREIGN KEY ("tenant_id","prize_id") REFERENCES "game"."prize"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game"."ranking_snapshot" ADD CONSTRAINT "ranking_snapshot_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game"."ranking_snapshot" ADD CONSTRAINT "ranking_snapshot_campaign_fk" FOREIGN KEY ("tenant_id","campaign_id") REFERENCES "game"."campaign"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game"."regulation_version" ADD CONSTRAINT "regulation_version_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game"."regulation_version" ADD CONSTRAINT "regulation_version_campaign_fk" FOREIGN KEY ("tenant_id","campaign_id") REFERENCES "game"."campaign"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "campaign_program_idx" ON "game"."campaign" USING btree ("tenant_id","program_country","status");--> statement-breakpoint
CREATE INDEX "prize_campaign_idx" ON "game"."prize" USING btree ("tenant_id","campaign_id","display_seq");--> statement-breakpoint
CREATE UNIQUE INDEX "prize_award_scope_account_uq" ON "game"."prize_award" USING btree ("tenant_id","unique_scope","account_id");--> statement-breakpoint
CREATE INDEX "prize_award_campaign_idx" ON "game"."prize_award" USING btree ("tenant_id","campaign_id","position");--> statement-breakpoint
CREATE INDEX "prize_award_account_idx" ON "game"."prize_award" USING btree ("tenant_id","account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "prize_code_award_uq" ON "game"."prize_code" USING btree ("tenant_id","award_id");--> statement-breakpoint
CREATE INDEX "prize_code_free_idx" ON "game"."prize_code" USING btree ("tenant_id","prize_id") WHERE "game"."prize_code"."award_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "ranking_snapshot_profile_uq" ON "game"."ranking_snapshot" USING btree ("tenant_id","campaign_id","profile_id");