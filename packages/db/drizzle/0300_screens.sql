-- Screens (#2529, épico #2541, docs/17): telas compostas por widgets no Builder. ops.screen guarda o rascunho;
-- ops.screen_version, as versões publicadas (linha nunca muda). Só expande.
CREATE TABLE "ops"."screen" (
	"id" uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"draft" jsonb NOT NULL,
	"draft_revision" integer DEFAULT 1 NOT NULL,
	"published_version" integer,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "ops"."screen_version" (
	"screen_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"document" jsonb NOT NULL,
	"restored_from" integer,
	"published_by" text,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "screen_version_screen_id_version_pk" PRIMARY KEY("screen_id","version")
);
--> statement-breakpoint
ALTER TABLE "ops"."screen" ADD CONSTRAINT "screen_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ops"."screen_version" ADD CONSTRAINT "screen_version_screen_id_screen_id_fk" FOREIGN KEY ("screen_id") REFERENCES "ops"."screen"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "screen_tenant_idx" ON "ops"."screen" USING btree ("tenant_id","archived_at");