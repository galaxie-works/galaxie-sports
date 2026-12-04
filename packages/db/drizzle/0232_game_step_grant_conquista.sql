-- galaxie:concurrently
-- Curadoria do Catálogo (#1719): a contagem de Perfis por Degrau e a conferência antes de mudar um limite leem
-- step_grant por Conquista e Degrau. Sem este índice seria uma varredura da tabela inteira.
CREATE INDEX IF NOT EXISTS "step_grant_achievement_step_idx" ON "game"."step_grant" USING btree ("achievement_id","step");
