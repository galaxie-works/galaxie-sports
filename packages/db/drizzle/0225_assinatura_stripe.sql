CREATE TABLE "billing"."stripe_event" (
	"id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"organization_id" uuid,
	"outcome" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "billing"."subscription" (
	"id" uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"stripe_subscription_id" text NOT NULL,
	"stripe_customer_id" text NOT NULL,
	"status" text NOT NULL,
	"currency" text NOT NULL,
	"interval" text NOT NULL,
	"current_period_end" timestamp with time zone,
	"cancel_at_period_end" boolean DEFAULT false NOT NULL,
	"canceled_at" timestamp with time zone,
	"last_event_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscription_stripe_subscription_id_unique" UNIQUE("stripe_subscription_id"),
	CONSTRAINT "subscription_status" CHECK ("billing"."subscription"."status" in ('incomplete', 'incomplete_expired', 'trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused')),
	CONSTRAINT "subscription_currency" CHECK ("billing"."subscription"."currency" in ('usd', 'brl')),
	CONSTRAINT "subscription_interval" CHECK ("billing"."subscription"."interval" in ('month', 'year'))
);
--> statement-breakpoint
CREATE TABLE "billing"."subscription_item" (
	"id" uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
	"subscription_id" uuid NOT NULL,
	"stripe_subscription_item_id" text NOT NULL,
	"price_id" uuid NOT NULL,
	"tenant_id" uuid,
	"quantity" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscription_item_stripe_subscription_item_id_unique" UNIQUE("stripe_subscription_item_id"),
	CONSTRAINT "subscription_item_quantity" CHECK ("billing"."subscription_item"."quantity" > 0)
);
--> statement-breakpoint
ALTER TABLE "billing"."stripe_event" ADD CONSTRAINT "stripe_event_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "billing"."organization"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing"."subscription" ADD CONSTRAINT "subscription_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "billing"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing"."subscription_item" ADD CONSTRAINT "subscription_item_subscription_id_subscription_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "billing"."subscription"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing"."subscription_item" ADD CONSTRAINT "subscription_item_price_id_price_id_fk" FOREIGN KEY ("price_id") REFERENCES "billing"."price"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing"."subscription_item" ADD CONSTRAINT "subscription_item_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stripe_event_organization_idx" ON "billing"."stripe_event" USING btree ("organization_id","received_at");--> statement-breakpoint
CREATE UNIQUE INDEX "subscription_live_organization_uq" ON "billing"."subscription" USING btree ("organization_id") WHERE "billing"."subscription"."status" not in ('canceled', 'incomplete_expired');--> statement-breakpoint
CREATE INDEX "subscription_customer_idx" ON "billing"."subscription" USING btree ("stripe_customer_id");--> statement-breakpoint
CREATE INDEX "subscription_item_subscription_idx" ON "billing"."subscription_item" USING btree ("subscription_id");--> statement-breakpoint
CREATE INDEX "subscription_item_tenant_idx" ON "billing"."subscription_item" USING btree ("tenant_id");