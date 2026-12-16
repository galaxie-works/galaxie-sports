-- galaxie:concurrently
-- Reserva de cota (#2022): o único índice do ledger era (provider, api, day_utc), e a checagem em voo, a janela do
-- minuto e o último envio liam todas as linhas do dia daquela API, uma reserva por vez sob a trava por API e dia.
CREATE INDEX IF NOT EXISTS "quota_ledger_day_sent_idx" ON "ops"."quota_ledger" USING btree ("provider","api","day_utc","sent_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "quota_ledger_pending_idx" ON "ops"."quota_ledger" USING btree ("provider","api","request_hash") WHERE "ops"."quota_ledger"."outcome" = 'pending';
