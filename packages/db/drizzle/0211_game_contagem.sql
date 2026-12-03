-- #1280 (épico #1273): contagem distinct e streak das Conquistas. Só expande.
-- game.achievement_progress_key guarda as chaves vistas (competição, mês, time...) por Perfil, Conquista e temporada;
-- streak_len e streak_last no progresso guardam a sequência atual. No fim, liga 45 das 60 Conquistas do Catálogo que
-- esperavam só a contagem (filtra pelo motivo exato da importação, para não religar o que alguém desligou). As outras
-- 15 são de Palpite em esporte que ainda não tem Palpite no app (PREDICTION_SPORTS) e ficam inativas com esse motivo.
CREATE TABLE "game"."achievement_progress_key" (
	"tenant_id" uuid NOT NULL,
	"program_country" text NOT NULL,
	"profile_id" uuid NOT NULL,
	"achievement_id" text NOT NULL,
	"season" text NOT NULL,
	"key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "achievement_progress_key_pkey" PRIMARY KEY("tenant_id","program_country","profile_id","achievement_id","season","key")
);
--> statement-breakpoint
ALTER TABLE "game"."achievement_progress" ADD COLUMN "streak_len" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "game"."achievement_progress" ADD COLUMN "streak_last" text;--> statement-breakpoint
ALTER TABLE "game"."achievement_progress_key" ADD CONSTRAINT "achievement_progress_key_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game"."achievement_progress_key" ADD CONSTRAINT "achievement_progress_key_profile_fk" FOREIGN KEY ("tenant_id","profile_id") REFERENCES "fan"."profile"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game"."achievement_progress_key" ADD CONSTRAINT "achievement_progress_key_program_fk" FOREIGN KEY ("tenant_id","program_country") REFERENCES "game"."program"("tenant_id","program_country") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
UPDATE "game"."catalog_achievement"
   SET "active" = true, "inactive_reason" = NULL
 WHERE "active" = false
   AND "inactive_reason" = 'Importada inativa: o motor ainda não lê contagem distinct/streak (#1280).'
   AND "id" IN (
  'afl.explorer.all_teams',
  'afl.explorer.months',
  'afl.loyalty.favorite_streak',
  'american_football.explorer.months',
  'american_football.explorer.teams',
  'american_football.loyalty.favorite_streak',
  'american_football.predictions.hit_streak',
  'baseball.explorer.countries',
  'baseball.explorer.months',
  'baseball.loyalty.favorite_streak',
  'basketball.explorer.competitions',
  'basketball.explorer.countries',
  'basketball.explorer.months',
  'basketball.loyalty.favorite_streak',
  'basketball.predictions.hit_streak',
  'common.explorer.competitions',
  'common.explorer.countries',
  'common.explorer.sports',
  'common.loyalty.day_streak',
  'common.loyalty.favorite_streak',
  'common.predictions.competitions',
  'common.predictions.round_streak',
  'common.predictions.streak',
  'football.explorer.competitions',
  'football.explorer.countries',
  'football.explorer.months',
  'football.loyalty.favorite_streak',
  'football.predictions.hit_streak',
  'formula_1.explorer.months',
  'handball.explorer.months',
  'handball.loyalty.favorite_streak',
  'hockey.explorer.countries',
  'hockey.explorer.months',
  'hockey.loyalty.favorite_streak',
  'mma.explorer.countries',
  'mma.explorer.months',
  'nba.explorer.months',
  'nba.explorer.teams',
  'nba.loyalty.favorite_streak',
  'nba.predictions.hit_streak',
  'rugby.explorer.months',
  'rugby.explorer.teams',
  'rugby.loyalty.favorite_streak',
  'volleyball.explorer.months',
  'volleyball.loyalty.favorite_streak'
);
--> statement-breakpoint
UPDATE "game"."catalog_achievement"
   SET "inactive_reason" = 'Importada inativa: o esporte ainda não tem Palpite no app (#904).'
 WHERE "active" = false
   AND "inactive_reason" = 'Importada inativa: o motor ainda não lê contagem distinct/streak (#1280).'
   AND "id" IN (
  'afl.predictions.hit_streak',
  'baseball.explorer.competitions',
  'baseball.predictions.hit_streak',
  'formula_1.predictions.hit_streak',
  'handball.explorer.competitions',
  'handball.predictions.hit_streak',
  'hockey.explorer.competitions',
  'hockey.predictions.hit_streak',
  'mma.explorer.months_predicted',
  'mma.predictions.hit_streak',
  'rugby.explorer.competitions',
  'rugby.predictions.hit_streak',
  'rugby.predictions.round_streak',
  'volleyball.explorer.competitions',
  'volleyball.predictions.hit_streak'
);