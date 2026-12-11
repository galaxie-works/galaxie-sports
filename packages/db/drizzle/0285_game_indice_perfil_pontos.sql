-- galaxie:concurrently
-- Apagar o torcedor (#2087): a PK de game.period_points é (cliente, país, período, Perfil), e o Postgres não pula
-- colunas do índice. Sem este índice, o DELETE do eraseFan varre os pontos do cliente inteiro.
CREATE INDEX IF NOT EXISTS "period_points_profile_idx" ON "game"."period_points" USING btree ("tenant_id","profile_id");
