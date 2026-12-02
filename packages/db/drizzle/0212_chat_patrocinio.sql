CREATE TABLE "chat"."sponsorship" (
	"tenant_id" uuid NOT NULL,
	"id" uuid DEFAULT public.uuid_generate_v7() NOT NULL,
	"sponsor_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"event_id" uuid,
	"competition_id" uuid,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"pinned_text" text,
	"brand_color" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sponsorship_pkey" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "sponsorship_scope" CHECK (scope in ('tenant', 'competition', 'room')),
	CONSTRAINT "sponsorship_target" CHECK (("chat"."sponsorship"."scope" = 'room' and "chat"."sponsorship"."event_id" is not null and "chat"."sponsorship"."competition_id" is null)
        or ("chat"."sponsorship"."scope" = 'competition' and "chat"."sponsorship"."competition_id" is not null and "chat"."sponsorship"."event_id" is null)
        or ("chat"."sponsorship"."scope" = 'tenant' and "chat"."sponsorship"."event_id" is null and "chat"."sponsorship"."competition_id" is null)),
	CONSTRAINT "sponsorship_pinned_len" CHECK ("chat"."sponsorship"."pinned_text" is null or length("chat"."sponsorship"."pinned_text") between 1 and 200),
	CONSTRAINT "sponsorship_color" CHECK ("chat"."sponsorship"."brand_color" is null or "chat"."sponsorship"."brand_color" ~ '^#[0-9a-fA-F]{6}$'),
	CONSTRAINT "sponsorship_dates" CHECK ("chat"."sponsorship"."ends_at" is null or "chat"."sponsorship"."starts_at" is null or "chat"."sponsorship"."ends_at" > "chat"."sponsorship"."starts_at")
);
--> statement-breakpoint
ALTER TABLE "chat"."sponsorship" ADD CONSTRAINT "sponsorship_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat"."sponsorship" ADD CONSTRAINT "sponsorship_sponsor_fk" FOREIGN KEY ("tenant_id","sponsor_id") REFERENCES "engage"."sponsor"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sponsorship_event_idx" ON "chat"."sponsorship" USING btree ("tenant_id","event_id");--> statement-breakpoint
CREATE INDEX "sponsorship_competition_idx" ON "chat"."sponsorship" USING btree ("tenant_id","competition_id");
