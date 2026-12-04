-- galaxie:concurrently
-- Relatório de fim de jogo no painel da sala do chat (#1655, achado da revisão do #1656): a cada abertura ele lê as
-- mensagens seguradas ou ocultas da sala (visibility <> 'public', order by id desc) e os casos de moderação da sala
-- (module = 'chat', room in (sala, jogo)). Sem estes índices, a primeira percorria o message_room_idx da sala inteira
-- e a segunda varria os casos do cliente. O migrate cria os índices com CREATE INDEX CONCURRENTLY, fora de transação,
-- antes de aplicar este arquivo (packages/db/src/concurrent-indexes.ts); aqui o IF NOT EXISTS vira no-op.
CREATE INDEX IF NOT EXISTS "moderation_case_room_idx" ON "engage"."moderation_case" USING btree ("tenant_id","room") WHERE "engage"."moderation_case"."room" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "message_room_held_idx" ON "chat"."message" USING btree ("tenant_id","room_id","id") WHERE "chat"."message"."visibility" <> 'public';
