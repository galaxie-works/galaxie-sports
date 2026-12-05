ALTER TABLE "fan"."points_ledger" ALTER COLUMN "balance_delta" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "fan"."points_ledger" ALTER COLUMN "balance_after" DROP NOT NULL;
