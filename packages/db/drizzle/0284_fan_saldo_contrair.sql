-- #1733 passo 2 (contrair, épico #904) e #2093: o Saldo sai do banco. O código parou de ler e gravar o Saldo no #1963
-- (0279) e as colunas saíram do schema do drizzle no #2095, os dois já no ar. As CHECKs antigas citavam o Saldo e
-- passavam com NULL; as novas valem só com Pontos. nonzero e shape entram NOT VALID: valem para toda linha nova, e o
-- extrato antigo (resgates com points_delta = 0, de antes do #1632) fica como está.
ALTER TABLE "fan"."points_ledger" DROP CONSTRAINT "points_ledger_nonzero";--> statement-breakpoint
ALTER TABLE "fan"."points_ledger" DROP CONSTRAINT "points_ledger_shape";--> statement-breakpoint
ALTER TABLE "fan"."points_ledger" DROP CONSTRAINT "points_ledger_after_nonneg";--> statement-breakpoint
ALTER TABLE "fan"."wallet" DROP CONSTRAINT "wallet_balance_nonneg";--> statement-breakpoint
ALTER TABLE "fan"."points_ledger" DROP COLUMN "balance_delta";--> statement-breakpoint
ALTER TABLE "fan"."points_ledger" DROP COLUMN "balance_after";--> statement-breakpoint
ALTER TABLE "fan"."wallet" DROP COLUMN "balance";--> statement-breakpoint
ALTER TABLE "fan"."points_ledger" ADD CONSTRAINT "points_ledger_nonzero" CHECK ("fan"."points_ledger"."points_delta" <> 0) NOT VALID;--> statement-breakpoint
ALTER TABLE "fan"."points_ledger" ADD CONSTRAINT "points_ledger_shape" CHECK (("fan"."points_ledger"."reason" = 'revert' and "fan"."points_ledger"."reverts_id" is not null and "fan"."points_ledger"."points_delta" < 0)
        or ("fan"."points_ledger"."reason" not in ('revert', 'redeem') and "fan"."points_ledger"."reverts_id" is null and "fan"."points_ledger"."points_delta" > 0)) NOT VALID;--> statement-breakpoint
ALTER TABLE "fan"."points_ledger" ADD CONSTRAINT "points_ledger_after_nonneg" CHECK ("fan"."points_ledger"."points_after" >= 0);
