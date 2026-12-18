-- galaxie:concurrently
-- Transferências por time no overview da pessoa (#2773): a resposta /transfers mais nova de cada time sai por uma
-- descida no índice. Sem ele, a consulta varria todas as respostas /transfers e estourava o statement_timeout.
CREATE INDEX IF NOT EXISTS "api_response_transfers_team_idx" ON "raw"."api_response" USING btree ("provider","sport",("params"->>'team'),"fetched_at" DESC NULLS LAST) WHERE "raw"."api_response"."endpoint" = '/transfers';
