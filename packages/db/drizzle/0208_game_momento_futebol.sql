-- Gamificação (#1277): game.moment_counted marca cada Perfil e jogo encerrado já avaliado pelas Conquistas de momento
-- (uma vez só, depois da janela de correção) e guarda quais contaram. Só cria.
CREATE TABLE "game"."moment_counted" (
	"tenant_id" uuid NOT NULL,
	"program_country" text NOT NULL,
	"profile_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"achievement_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"rule_version" integer NOT NULL,
	"counted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "moment_counted_pkey" PRIMARY KEY("tenant_id","program_country","profile_id","event_id")
);
--> statement-breakpoint
ALTER TABLE "game"."moment_counted" ADD CONSTRAINT "moment_counted_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game"."moment_counted" ADD CONSTRAINT "moment_counted_profile_fk" FOREIGN KEY ("tenant_id","profile_id") REFERENCES "fan"."profile"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game"."moment_counted" ADD CONSTRAINT "moment_counted_program_fk" FOREIGN KEY ("tenant_id","program_country") REFERENCES "game"."program"("tenant_id","program_country") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "moment_counted_event_idx" ON "game"."moment_counted" USING btree ("tenant_id","profile_id","event_id");--> statement-breakpoint
-- Quando o time do coração atual foi escolhido: o time escolhido depois do início do jogo não vale para os lances dele.
ALTER TABLE "fan"."profile" ADD COLUMN "favorite_team_since" timestamp with time zone;
--> statement-breakpoint
-- O time anterior e quando foi escolhido: quem troca de time entre o início do jogo e a varredura ainda conta pelo
-- time que valia no início.
ALTER TABLE "fan"."profile" ADD COLUMN "favorite_team_prev_id" uuid;--> statement-breakpoint
ALTER TABLE "fan"."profile" ADD COLUMN "favorite_team_prev_since" timestamp with time zone;
