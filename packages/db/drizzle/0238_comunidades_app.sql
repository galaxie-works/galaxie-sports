CREATE TABLE "community"."app_handoff" (
	"code_hash" text PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"profile_ids" uuid[] NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "community"."app_session" (
	"id" uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"secret_hash" text NOT NULL,
	"account_id" uuid NOT NULL,
	"profile_ids" uuid[] NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "community"."app_site" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"custom_host" text,
	"custom_host_state" text,
	"brand_name" text NOT NULL,
	"logo_url" text,
	"primary_color" text NOT NULL,
	"accent_color" text,
	"login_url" text NOT NULL,
	"publishable_key" text,
	"shop_widget_id" uuid,
	"default_locale" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_site_slug_ck" CHECK ("community"."app_site"."slug" ~ '^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$'),
	CONSTRAINT "app_site_custom_host_ck" CHECK (("community"."app_site"."custom_host" is null) = ("community"."app_site"."custom_host_state" is null) and ("community"."app_site"."custom_host_state" is null or "community"."app_site"."custom_host_state" in ('pending', 'active'))),
	CONSTRAINT "app_site_colors_ck" CHECK ("community"."app_site"."primary_color" ~ '^#[0-9A-Fa-f]{6}$' and ("community"."app_site"."accent_color" is null or "community"."app_site"."accent_color" ~ '^#[0-9A-Fa-f]{6}$')),
	CONSTRAINT "app_site_login_url_ck" CHECK ("community"."app_site"."login_url" like 'https://%')
);
--> statement-breakpoint
ALTER TABLE "community"."app_handoff" ADD CONSTRAINT "app_handoff_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community"."app_session" ADD CONSTRAINT "app_session_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community"."app_site" ADD CONSTRAINT "app_site_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "app_handoff_expires_idx" ON "community"."app_handoff" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "app_session_secret_uq" ON "community"."app_session" USING btree ("secret_hash");--> statement-breakpoint
CREATE INDEX "app_session_account_idx" ON "community"."app_session" USING btree ("tenant_id","account_id");--> statement-breakpoint
CREATE INDEX "app_session_expires_idx" ON "community"."app_session" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "app_site_slug_uq" ON "community"."app_site" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "app_site_custom_host_uq" ON "community"."app_site" USING btree ("custom_host");