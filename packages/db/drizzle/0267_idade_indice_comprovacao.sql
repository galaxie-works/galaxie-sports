-- galaxie:concurrently
-- #1754: índice parcial da fila de comprovação de idade (dueAgeProofs).
-- A varredura filtra age_proof_requested_at <= corte e deleted_at is null,
-- ordenando por (age_proof_requested_at, id) em keyset. Criado fora da
-- transação para não travar fan.profile em produção.
CREATE INDEX IF NOT EXISTS "profile_age_proof_idx" ON "fan"."profile" USING btree ("age_proof_requested_at","id") WHERE "fan"."profile"."age_proof_requested_at" is not null and "fan"."profile"."deleted_at" is null;
