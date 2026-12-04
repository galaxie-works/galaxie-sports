ALTER TABLE "chat"."room" ADD COLUMN "cosmos_host" boolean;--> statement-breakpoint
ALTER TABLE "chat"."room_highlight" ADD COLUMN "cosmos_key" text;--> statement-breakpoint
ALTER TABLE "chat"."tenant_config" ADD COLUMN "cosmos_host" boolean;--> statement-breakpoint
CREATE UNIQUE INDEX "room_highlight_cosmos_uq" ON "chat"."room_highlight" USING btree ("tenant_id","event_id","cosmos_key") WHERE "chat"."room_highlight"."cosmos_key" is not null;