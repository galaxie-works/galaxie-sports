CREATE TABLE "community"."bracket_contest" (
	"tenant_id" uuid NOT NULL,
	"id" uuid DEFAULT public.uuid_generate_v7() NOT NULL,
	"competition_id" uuid NOT NULL,
	"season_id" uuid NOT NULL,
	"sport" text NOT NULL,
	"slots" jsonb NOT NULL,
	"rounds" smallint NOT NULL,
	"locks_at" timestamp with time zone NOT NULL,
	"scored_rounds" smallint DEFAULT 0 NOT NULL,
	"winners" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"finished_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bracket_contest_pkey" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "bracket_contest_rounds" CHECK ("community"."bracket_contest"."rounds" between 1 and 7),
	CONSTRAINT "bracket_contest_scored" CHECK ("community"."bracket_contest"."scored_rounds" between 0 and "community"."bracket_contest"."rounds"),
	CONSTRAINT "bracket_contest_slots" CHECK (jsonb_array_length("community"."bracket_contest"."slots") = (1 << ("community"."bracket_contest"."rounds" - 1)))
);
--> statement-breakpoint
CREATE TABLE "community"."bracket_entry" (
	"tenant_id" uuid NOT NULL,
	"contest_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"picks" jsonb NOT NULL,
	"points" integer DEFAULT 0 NOT NULL,
	"hits" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bracket_entry_pkey" PRIMARY KEY("tenant_id","contest_id","profile_id")
);
--> statement-breakpoint
ALTER TABLE "community"."bracket_contest" ADD CONSTRAINT "bracket_contest_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community"."bracket_entry" ADD CONSTRAINT "bracket_entry_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community"."bracket_entry" ADD CONSTRAINT "bracket_entry_contest_fk" FOREIGN KEY ("tenant_id","contest_id") REFERENCES "community"."bracket_contest"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community"."bracket_entry" ADD CONSTRAINT "bracket_entry_profile_fk" FOREIGN KEY ("tenant_id","profile_id") REFERENCES "fan"."profile"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bracket_contest_season_uq" ON "community"."bracket_contest" USING btree ("tenant_id","season_id");--> statement-breakpoint
CREATE INDEX "bracket_contest_open_idx" ON "community"."bracket_contest" USING btree ("locks_at") WHERE "community"."bracket_contest"."finished_at" is null;--> statement-breakpoint
CREATE INDEX "bracket_entry_points_idx" ON "community"."bracket_entry" USING btree ("tenant_id","contest_id","points");