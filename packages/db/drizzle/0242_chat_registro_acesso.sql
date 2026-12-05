CREATE TABLE "chat"."access_log" (
	"tenant_id" uuid NOT NULL,
	"id" uuid DEFAULT public.uuid_generate_v7() NOT NULL,
	"profile_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"message_id" uuid,
	"ip" "inet" NOT NULL,
	"user_agent" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"purge_at" timestamp with time zone NOT NULL,
	"legal_hold_until" timestamp with time zone,
	CONSTRAINT "access_log_pkey" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "access_log_kind" CHECK (kind in ('message', 'reaction')),
	CONSTRAINT "access_log_user_agent" CHECK ("chat"."access_log"."user_agent" is null or length("chat"."access_log"."user_agent") <= 512)
);
--> statement-breakpoint
ALTER TABLE "chat"."access_log" ADD CONSTRAINT "access_log_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "access_log_profile_idx" ON "chat"."access_log" USING btree ("tenant_id","profile_id","at");--> statement-breakpoint
CREATE INDEX "access_log_purge_idx" ON "chat"."access_log" USING btree ("purge_at");