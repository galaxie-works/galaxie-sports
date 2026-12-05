-- galaxie:concurrently
-- Painel do responsável (#1111): o resumo conta as denúncias recebidas pelo adolescente nos últimos 30 dias, pelos
-- casos em que ele é o alvo. Sem este índice seria uma varredura dos casos do cliente.
CREATE INDEX IF NOT EXISTS "moderation_case_target_profile_idx" ON "engage"."moderation_case" USING btree ("tenant_id","target_profile_id") WHERE "engage"."moderation_case"."target_profile_id" is not null;
