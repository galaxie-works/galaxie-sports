-- Curadoria do Catálogo de Conquistas em Ajustes (#910): histórico das mudanças (game.catalog_revision), a marca de
-- curada (curated_at) e a origem do desligamento (inactive_source). As linhas inativas que já existem ganham a origem
-- pelo motivo: "o motor ainda não lê" = engine; o resto = data. Combinado com o importador do motor (#1275): as
-- migrations dele preenchem inactive_source e não sobrescrevem linha com curated_at. Só expande.
CREATE TABLE "game"."catalog_revision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"achievement_id" text NOT NULL,
	"step" smallint,
	"actor" text NOT NULL,
	"reason" text NOT NULL,
	"before" jsonb NOT NULL,
	"after" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "catalog_revision_step" CHECK ("game"."catalog_revision"."step" is null or "game"."catalog_revision"."step" between 1 and 5),
	CONSTRAINT "catalog_revision_reason_len" CHECK (length("game"."catalog_revision"."reason") between 3 and 500),
	CONSTRAINT "catalog_revision_actor_len" CHECK (length("game"."catalog_revision"."actor") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "game"."catalog_achievement" ADD COLUMN "inactive_source" text;--> statement-breakpoint
ALTER TABLE "game"."catalog_achievement" ADD COLUMN "curated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "game"."catalog_step" ADD COLUMN "curated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "game"."catalog_revision" ADD CONSTRAINT "catalog_revision_achievement_id_catalog_achievement_id_fk" FOREIGN KEY ("achievement_id") REFERENCES "game"."catalog_achievement"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "catalog_revision_achievement_idx" ON "game"."catalog_revision" USING btree ("achievement_id","created_at");--> statement-breakpoint
CREATE INDEX "catalog_revision_recent_idx" ON "game"."catalog_revision" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "game"."catalog_achievement" ADD CONSTRAINT "catalog_achievement_inactive_source" CHECK ("game"."catalog_achievement"."inactive_source" is null or "game"."catalog_achievement"."inactive_source" in ('engine', 'data', 'curation'));--> statement-breakpoint
UPDATE "game"."catalog_achievement"
   SET "inactive_source" = CASE WHEN "inactive_reason" LIKE '%o motor ainda não lê%' THEN 'engine' ELSE 'data' END
 WHERE NOT "active" AND "inactive_source" IS NULL;
