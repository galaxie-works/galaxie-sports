-- #1279 (épico #1273): o motor lê o filtro `where` (esporte, tipo de competição, fase com o apelido `knockout`,
-- clássico, time do coração em campo, hora e dia locais no fuso do programa). Das 69 Conquistas do Catálogo que a
-- 0202 importou inativas só por causa do `where`, liga as 46 que o motor conta certo com os dados de hoje; as outras
-- 23 ficam inativas com o motivo de cada uma (último bloco). Regra com `count` ou momento
-- segue inativa. Só liga a linha que ainda carrega o motivo da importação, para não religar o que alguém desligou.
-- As que esperam `where` e `count` ficam com o motivo só da contagem.
UPDATE "game"."catalog_achievement"
   SET "active" = true, "inactive_reason" = NULL
 WHERE "active" = false
   AND "inactive_reason" = 'Importada inativa: o motor ainda não lê filtro where (#1279).'
   AND "id" IN (
  'afl.loyalty.dawn_games',
  'afl.loyalty.favorite_games',
  'afl.loyalty.finals_watched',
  'american_football.loyalty.favorite_games',
  'american_football.loyalty.playoff_watched',
  'american_football.loyalty.rivalry_watched',
  'american_football.predictions.playoff_winner',
  'american_football.predictions.rivalry_winner',
  'baseball.loyalty.favorite_games',
  'baseball.loyalty.finals_watched',
  'basketball.loyalty.favorite_games',
  'basketball.loyalty.playoff_games',
  'basketball.predictions.favorite_winner',
  'basketball.predictions.final_winner',
  'basketball.predictions.playoff_winner',
  'basketball.rhythm.morning_game',
  'common.loyalty.derby',
  'common.loyalty.favorite_watched',
  'common.loyalty.finals',
  'common.rhythm.early_bird',
  'common.rhythm.night_owl',
  'common.rhythm.weekend',
  'football.loyalty.derby_watched',
  'football.loyalty.favorite_games',
  'football.loyalty.finals_watched',
  'football.predictions.derby_exact',
  'football.predictions.final_winner',
  'football.predictions.knockout_winner',
  'handball.loyalty.favorite_games',
  'handball.loyalty.knockout_watched',
  'hockey.loyalty.favorite_games',
  'hockey.loyalty.knockout_watched',
  'mma.loyalty.fights_watched',
  'mma.loyalty.saturday_nights',
  'mma.rhythm.early_bird',
  'mma.rhythm.night_owl',
  'nba.loyalty.favorite_games',
  'nba.loyalty.playoff_games',
  'nba.predictions.favorite_winner',
  'nba.predictions.playoff_winner',
  'nba.rhythm.night_owl',
  'rugby.loyalty.dawn_games',
  'rugby.loyalty.favorite_games',
  'rugby.loyalty.knockout_watched',
  'volleyball.loyalty.favorite_games',
  'volleyball.loyalty.finals_watched'
);
--> statement-breakpoint
UPDATE "game"."catalog_achievement"
   SET "inactive_reason" = 'Importada inativa: o motor ainda não lê contagem distinct/streak (#1280).'
 WHERE "active" = false
   AND "inactive_reason" = 'Importada inativa: o motor ainda não lê filtro where (#1279), contagem distinct/streak (#1280).';

--> statement-breakpoint
-- Palpite só existe hoje em football, basketball, nba e american-football (PREDICTION_SPORTS): nos outros esportes a
-- Conquista de Palpite nunca contaria.
UPDATE "game"."catalog_achievement"
   SET "inactive_reason" = 'Importada inativa: o esporte ainda não tem Palpite no app (#904).'
 WHERE "active" = false
   AND "inactive_reason" = 'Importada inativa: o motor ainda não lê filtro where (#1279).'
   AND "id" IN (
  'afl.predictions.finals_winner',
  'baseball.predictions.exact_score',
  'baseball.predictions.playoff_winner',
  'baseball.predictions.runs_quantity',
  'formula_1.predictions.every_race',
  'formula_1.predictions.winner_hits',
  'handball.predictions.final_winner',
  'handball.predictions.knockout_winner',
  'handball.predictions.quantity',
  'hockey.predictions.exact_score',
  'hockey.predictions.knockout_winner',
  'mma.predictions.night_winner',
  'mma.predictions.placed',
  'mma.predictions.winner',
  'rugby.predictions.favorite_winner',
  'rugby.predictions.knockout_winner',
  'volleyball.predictions.playoff_winner',
  'volleyball.predictions.sets_exact'
);
--> statement-breakpoint
-- Cada sessão do GP (treinos, classificação, sprint, corrida) é um jogo de F1: sem filtro de sessão, treino contaria.
UPDATE "game"."catalog_achievement"
   SET "inactive_reason" = 'Importada inativa: o where ainda não separa a corrida dos treinos e da classificação (#1679).'
 WHERE "active" = false
   AND "inactive_reason" = 'Importada inativa: o motor ainda não lê filtro where (#1279).'
   AND "id" IN (
  'formula_1.loyalty.races_watched',
  'formula_1.rhythm.early_bird',
  'formula_1.rhythm.night_owl'
);
--> statement-breakpoint
UPDATE "game"."catalog_achievement"
   SET "inactive_reason" = 'Importada inativa: a fase da NBA ainda não separa as Finais dos playoffs (#1680).'
 WHERE "active" = false
   AND "inactive_reason" = 'Importada inativa: o motor ainda não lê filtro where (#1279).'
   AND "id" = 'nba.predictions.final_winner';
--> statement-breakpoint
UPDATE "game"."catalog_achievement"
   SET "inactive_reason" = 'Importada inativa: nenhuma competição é gravada com o tipo tournament (#1681).'
 WHERE "active" = false
   AND "inactive_reason" = 'Importada inativa: o motor ainda não lê filtro where (#1279).'
   AND "id" = 'handball.loyalty.tournament_games';