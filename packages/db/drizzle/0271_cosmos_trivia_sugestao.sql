-- A Cosmos sugere perguntas de trivia para uma Comunidade (#956): a função, já ativa com o mínimo aprovado. As perguntas
-- entram como rascunho (origem `cosmos`) e a equipe do cliente aprova antes de publicar; o gasto vai para o escopo
-- `community:<id>` (a cota da Comunidade).
INSERT INTO "cosmos"."function_def" ("name", "min_credits", "permission", "screen", "active")
VALUES ('trivia.suggest', 5, 'settings.manage', '/client/communities', true)
ON CONFLICT ("name") DO NOTHING;
