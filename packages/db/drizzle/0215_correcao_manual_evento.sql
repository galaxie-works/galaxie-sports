CREATE TABLE "core"."event_override" (
	"id" uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
	"event_id" uuid NOT NULL,
	"field" text NOT NULL,
	"value" jsonb,
	"revokes" uuid,
	"reason" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"provider_value" jsonb,
	"diverged_at" timestamp with time zone,
	CONSTRAINT "event_override_field_ck" CHECK ("core"."event_override"."field" in ('status', 'score')),
	CONSTRAINT "event_override_value_ck" CHECK (("core"."event_override"."revokes" is null) = ("core"."event_override"."value" is not null))
);
--> statement-breakpoint
ALTER TABLE "core"."event_override" ADD CONSTRAINT "event_override_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "core"."event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_override_event_idx" ON "core"."event_override" USING btree ("event_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "event_override_revokes_uq" ON "core"."event_override" USING btree ("revokes") WHERE "core"."event_override"."revokes" is not null;--> statement-breakpoint
-- Primeira correção (#1187, aval do Wagner em 18/11/2026): Fortaleza x Vila Real do Cearense sub-20 de 2026 em 23/05
-- (api-sports 1540213) é duplicata do jogo de 04/07 e foi marcado cancelled à mão. Sem o evento (banco novo), não
-- grava nada.
INSERT INTO "core"."event_override" ("event_id", "field", "value", "reason", "created_by", "created_at")
SELECT m."entity_id", 'status', '"cancelled"'::jsonb,
  'Duplicata do jogo de 04/07 (mesma rodada, Regular Season - 4): contava em dobro na tabela calculada (#1187)',
  'Wagner (migração do ajuste manual de 18/11/2026)', '2026-11-18T00:00:00Z'
FROM "core"."provider_map" m
WHERE m."provider" = 'api-sports' AND m."sport" = 'football' AND m."entity_type" = 'event' AND m."provider_id" = '1540213'
  AND NOT EXISTS (SELECT 1 FROM "core"."event_override" o WHERE o."event_id" = m."entity_id" AND o."field" = 'status');
