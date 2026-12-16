-- galaxie:concurrently
-- Ativo perdido (#2026): soltar o vínculo (update ... where <coluna>_asset_id = id) e apagar um ativo (a FK confere
-- quem aponta para ele) varriam person, participant, competition e venue inteiras, uma vez por ativo. country é
-- pequena e fica sem índice.
CREATE INDEX IF NOT EXISTS "competition_logo_asset_idx" ON "core"."competition" USING btree ("logo_asset_id") WHERE "core"."competition"."logo_asset_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "competition_custom_logo_asset_idx" ON "core"."competition" USING btree ("custom_logo_asset_id") WHERE "core"."competition"."custom_logo_asset_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "participant_logo_asset_idx" ON "core"."participant" USING btree ("logo_asset_id") WHERE "core"."participant"."logo_asset_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "participant_custom_logo_asset_idx" ON "core"."participant" USING btree ("custom_logo_asset_id") WHERE "core"."participant"."custom_logo_asset_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "person_photo_asset_idx" ON "core"."person" USING btree ("photo_asset_id") WHERE "core"."person"."photo_asset_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "venue_image_asset_idx" ON "core"."venue" USING btree ("image_asset_id") WHERE "core"."venue"."image_asset_id" is not null;
