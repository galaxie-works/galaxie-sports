-- Resumo da Cosmos anfitriã no intervalo e no fim do jogo (#1828 parte 3): a função, já ativa com o mínimo aprovado.
INSERT INTO "cosmos"."function_def" ("name", "min_credits", "permission", "screen", "active")
VALUES ('chat.host_summary', 5, 'settings.manage', '/client/chat', true)
ON CONFLICT ("name") DO NOTHING;
