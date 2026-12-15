-- galaxie:concurrently
-- A poda da moderação procura a punição de cada caso podado (#2101); a FK moderation_sanction_case_fk não tinha índice.
CREATE INDEX IF NOT EXISTS "moderation_sanction_case_idx" ON "engage"."moderation_sanction" USING btree ("tenant_id","case_id") WHERE "engage"."moderation_sanction"."case_id" is not null;