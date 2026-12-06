-- galaxie:concurrently
-- Retenção (#2090): o job data-retention apaga em lotes, pela coluna de tempo, a participação diária e a avaliação
-- de momento da Gamificação, a auditoria com mais de 5 anos e os cliques da Loja.
-- Sem estes índices, cada lote varreria a tabela inteira.
CREATE INDEX IF NOT EXISTS "participation_daily_retention_idx" ON "game"."participation_daily" USING btree ("day");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "moment_counted_retention_idx" ON "game"."moment_counted" USING btree ("counted_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shop_click_retention_idx" ON "engage"."shop_click" USING btree ("clicked_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_log_retention_idx" ON "game"."audit_log" USING btree ("created_at");
