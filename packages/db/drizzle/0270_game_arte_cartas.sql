ALTER TYPE "core"."asset_kind" ADD VALUE IF NOT EXISTS 'game_card' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "core"."asset_origin" ADD VALUE IF NOT EXISTS 'galaxie';--> statement-breakpoint
ALTER TABLE "game"."catalog_collection_card" ADD COLUMN "art_asset_id" uuid;--> statement-breakpoint
ALTER TABLE "game"."catalog_collection_card" ADD CONSTRAINT "catalog_collection_card_art_asset_id_asset_id_fk" FOREIGN KEY ("art_asset_id") REFERENCES "core"."asset"("id") ON DELETE set null ON UPDATE no action;