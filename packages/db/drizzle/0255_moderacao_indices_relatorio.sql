-- galaxie:concurrently
-- Relatório de transparência do mês (#1707, achado da revisão do #975 parte 2): as consultas filtram por cliente e
-- por data (`created_at` dos casos, denúncias, punições e apelações; `decided_at` das apelações), e nenhum índice
-- começava por (tenant_id, <data>): cada abertura da aba lia o histórico inteiro do cliente nessas tabelas. O migrate
-- cria os índices com CREATE INDEX CONCURRENTLY, fora de transação, antes de aplicar este arquivo
-- (packages/db/src/concurrent-indexes.ts); aqui o IF NOT EXISTS vira no-op.
CREATE INDEX IF NOT EXISTS "moderation_appeal_created_idx" ON "engage"."moderation_appeal" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "moderation_appeal_decided_idx" ON "engage"."moderation_appeal" USING btree ("tenant_id","decided_at") WHERE "engage"."moderation_appeal"."decided_at" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "moderation_case_created_idx" ON "engage"."moderation_case" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "moderation_report_created_idx" ON "engage"."moderation_report" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "moderation_sanction_created_idx" ON "engage"."moderation_sanction" USING btree ("tenant_id","created_at");
