ALTER TABLE "chat"."room_stats" ADD COLUMN "report_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chat"."room_stats" ADD COLUMN "messages" integer;--> statement-breakpoint
ALTER TABLE "chat"."room_stats" ADD COLUMN "held_messages" integer;--> statement-breakpoint
ALTER TABLE "chat"."room_stats" ADD COLUMN "writers" integer;--> statement-breakpoint
ALTER TABLE "chat"."room_stats" ADD COLUMN "reactions" jsonb;--> statement-breakpoint
ALTER TABLE "chat"."room_stats" ADD COLUMN "moments" jsonb;--> statement-breakpoint
ALTER TABLE "chat"."room_stats" ADD CONSTRAINT "room_stats_report_counts" CHECK (coalesce("chat"."room_stats"."messages", 0) >= 0 and coalesce("chat"."room_stats"."held_messages", 0) >= 0 and coalesce("chat"."room_stats"."writers", 0) >= 0);