CREATE TABLE "community"."trivia_answer" (
	"tenant_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"option_index" smallint NOT NULL,
	"correct" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trivia_answer_pkey" PRIMARY KEY("tenant_id","question_id","profile_id"),
	CONSTRAINT "trivia_answer_option" CHECK ("community"."trivia_answer"."option_index" between 0 and 3)
);
--> statement-breakpoint
CREATE TABLE "community"."trivia_question" (
	"tenant_id" uuid NOT NULL,
	"id" uuid DEFAULT public.uuid_generate_v7() NOT NULL,
	"scope" text NOT NULL,
	"community_id" uuid,
	"event_id" uuid,
	"question" text NOT NULL,
	"options" text[] NOT NULL,
	"correct_index" smallint NOT NULL,
	"explanation" text,
	"source" text DEFAULT 'staff' NOT NULL,
	"status" text DEFAULT 'published' NOT NULL,
	"created_by" text NOT NULL,
	"published_by" text,
	"published_at" timestamp with time zone,
	"closes_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"closed_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trivia_question_pkey" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "trivia_question_scope" CHECK (scope in ('community', 'room')),
	CONSTRAINT "trivia_question_source" CHECK (source in ('staff', 'cosmos')),
	CONSTRAINT "trivia_question_status" CHECK (status in ('draft', 'published', 'closed')),
	CONSTRAINT "trivia_question_scope_target" CHECK (("community"."trivia_question"."scope" = 'community' and "community"."trivia_question"."community_id" is not null) or ("community"."trivia_question"."scope" = 'room' and "community"."trivia_question"."community_id" is null and "community"."trivia_question"."event_id" is not null)),
	CONSTRAINT "trivia_question_len" CHECK (length("community"."trivia_question"."question") between 1 and 300),
	CONSTRAINT "trivia_question_options" CHECK (cardinality("community"."trivia_question"."options") between 2 and 4),
	CONSTRAINT "trivia_question_correct" CHECK ("community"."trivia_question"."correct_index" >= 0 and "community"."trivia_question"."correct_index" < cardinality("community"."trivia_question"."options")),
	CONSTRAINT "trivia_question_explanation_len" CHECK ("community"."trivia_question"."explanation" is null or length("community"."trivia_question"."explanation") between 1 and 500),
	CONSTRAINT "trivia_question_published" CHECK (("community"."trivia_question"."status" = 'draft') = ("community"."trivia_question"."published_at" is null))
);
--> statement-breakpoint
ALTER TABLE "community"."trivia_answer" ADD CONSTRAINT "trivia_answer_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community"."trivia_answer" ADD CONSTRAINT "trivia_answer_question_fk" FOREIGN KEY ("tenant_id","question_id") REFERENCES "community"."trivia_question"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community"."trivia_answer" ADD CONSTRAINT "trivia_answer_profile_fk" FOREIGN KEY ("tenant_id","profile_id") REFERENCES "fan"."profile"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community"."trivia_question" ADD CONSTRAINT "trivia_question_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community"."trivia_question" ADD CONSTRAINT "trivia_question_community_fk" FOREIGN KEY ("tenant_id","community_id") REFERENCES "community"."community"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "trivia_answer_created_idx" ON "community"."trivia_answer" USING btree ("created_at") WHERE "community"."trivia_answer"."correct";--> statement-breakpoint
CREATE INDEX "trivia_question_community_idx" ON "community"."trivia_question" USING btree ("tenant_id","community_id","id");--> statement-breakpoint
CREATE INDEX "trivia_question_event_idx" ON "community"."trivia_question" USING btree ("tenant_id","event_id","id");--> statement-breakpoint
-- Gamificação (#904): a trivia passa a emitir o sinal de acerto (#960, GameScorer.sweepTrivia), então a Conquista
-- "Conhecedor" passa a contar. Só muda a linha do Catálogo da Galaxie; nada do torcedor.
UPDATE "game"."catalog_achievement"
   SET "active" = true,
       "inactive_reason" = NULL,
       "updated_at" = now()
 WHERE "id" = 'knowledge.trivia';
