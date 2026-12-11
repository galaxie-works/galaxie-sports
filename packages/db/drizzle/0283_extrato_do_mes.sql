CREATE TABLE "billing"."usage_statement" (
	"id" uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"month" date NOT NULL,
	"key" text NOT NULL,
	"used" bigint NOT NULL,
	"tier_limit" bigint,
	"overage" bigint DEFAULT 0 NOT NULL,
	"price_id" uuid,
	"currency" text,
	"amount_minor" bigint,
	"meter_event_name" text,
	"meter_identifier" text,
	"reported_at" timestamp with time zone,
	"report_error" text,
	"report_uncertain" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usage_statement_overage_nonnegative" CHECK ("billing"."usage_statement"."overage" >= 0)
);
--> statement-breakpoint
ALTER TABLE "billing"."usage_statement" ADD CONSTRAINT "usage_statement_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing"."usage_statement" ADD CONSTRAINT "usage_statement_price_id_price_id_fk" FOREIGN KEY ("price_id") REFERENCES "billing"."price"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "usage_statement_tenant_month_key_uq" ON "billing"."usage_statement" USING btree ("tenant_id","month","key");--> statement-breakpoint
CREATE UNIQUE INDEX "usage_statement_meter_identifier_uq" ON "billing"."usage_statement" USING btree ("meter_identifier");--> statement-breakpoint
CREATE INDEX "usage_statement_month_idx" ON "billing"."usage_statement" USING btree ("month");