CREATE TABLE "enrich"."event_context_review" (
	"id" uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
	"event_id" uuid NOT NULL,
	"locale" text NOT NULL,
	"kind" text NOT NULL,
	"sentences" jsonb NOT NULL,
	"attempts" jsonb NOT NULL,
	"model" text,
	"facts_hash" text NOT NULL,
	"status" text DEFAULT 'pending_review' NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_context_review_status_ck" CHECK ("enrich"."event_context_review"."status" in ('pending_review', 'approved', 'discarded'))
);
--> statement-breakpoint
ALTER TABLE "enrich"."event_context_review" ADD CONSTRAINT "event_context_review_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "core"."event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "event_context_review_pending_uq" ON "enrich"."event_context_review" USING btree ("event_id","locale","kind") WHERE "enrich"."event_context_review"."status" = 'pending_review';--> statement-breakpoint
CREATE INDEX "event_context_review_queue_idx" ON "enrich"."event_context_review" USING btree ("status","created_at");