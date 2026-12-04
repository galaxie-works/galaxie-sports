CREATE TABLE "chat"."room_stats" (
	"tenant_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"peak_connections" integer DEFAULT 0 NOT NULL,
	"peak_at" timestamp with time zone,
	"overflow_connections" integer DEFAULT 0 NOT NULL,
	"first_overflow_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "room_stats_pkey" PRIMARY KEY("tenant_id","event_id"),
	CONSTRAINT "room_stats_counts" CHECK ("chat"."room_stats"."peak_connections" >= 0 and "chat"."room_stats"."overflow_connections" >= 0)
);
--> statement-breakpoint
ALTER TABLE "chat"."room_stats" ADD CONSTRAINT "room_stats_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "room_stats_overflow_idx" ON "chat"."room_stats" USING btree ("tenant_id","first_overflow_at");
