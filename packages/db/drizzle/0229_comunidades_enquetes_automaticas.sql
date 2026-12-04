ALTER TABLE "chat"."tenant_config" ADD COLUMN "auto_polls" boolean;--> statement-breakpoint
ALTER TABLE "community"."community" ADD COLUMN "auto_polls" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "community"."poll" ADD COLUMN "auto_kind" text;--> statement-breakpoint
CREATE UNIQUE INDEX "poll_auto_room_uq" ON "community"."poll" USING btree ("tenant_id","event_id","auto_kind") WHERE "community"."poll"."auto_kind" is not null and "community"."poll"."scope" = 'room';--> statement-breakpoint
CREATE UNIQUE INDEX "poll_auto_community_uq" ON "community"."poll" USING btree ("tenant_id","community_id","event_id","auto_kind") WHERE "community"."poll"."auto_kind" is not null and "community"."poll"."scope" = 'community';