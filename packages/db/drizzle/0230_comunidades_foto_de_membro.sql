CREATE TABLE "community"."post_photo" (
	"tenant_id" uuid NOT NULL,
	"post_id" uuid NOT NULL,
	"url" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"ref" uuid NOT NULL,
	"hash" text,
	"checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "post_photo_pkey" PRIMARY KEY("tenant_id","post_id"),
	CONSTRAINT "post_photo_status" CHECK (status in ('pending', 'visible', 'held', 'removed')),
	CONSTRAINT "post_photo_url" CHECK ("community"."post_photo"."url" ~ '^https://' and length("community"."post_photo"."url") <= 2048)
);
--> statement-breakpoint
ALTER TABLE "community"."community" ADD COLUMN "member_photos" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "community"."post_photo" ADD CONSTRAINT "post_photo_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community"."post_photo" ADD CONSTRAINT "post_photo_post_fk" FOREIGN KEY ("tenant_id","post_id") REFERENCES "community"."post"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "post_photo_ref_uq" ON "community"."post_photo" USING btree ("tenant_id","ref");--> statement-breakpoint
CREATE INDEX "post_photo_pending_idx" ON "community"."post_photo" USING btree ("checked_at") WHERE "community"."post_photo"."status" = 'pending';