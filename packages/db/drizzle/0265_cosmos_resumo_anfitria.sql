-- Resumo da Cosmos anfitriã no intervalo e no fim do jogo (#1828 parte 3): a função, já ativa com o mínimo aprovado.
INSERT INTO "cosmos"."function_def" ("name", "min_credits", "permission", "screen", "active")
VALUES ('chat.host_summary', 5, 'settings.manage', '/client/chat', true)
ON CONFLICT ("name") DO NOTHING;--> statement-breakpoint

-- A vez de cada sala e momento, tomada antes da chamada ao modelo (duas cópias da API não cobram duas vezes), com o
-- hash dos fatos que o resumo leu (a correção de um lance tira o resumo velho do ar).
CREATE TABLE "chat"."cosmos_summary" (
	"tenant_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"source_key" text NOT NULL,
	"facts_hash" text NOT NULL,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cosmos_summary_pkey" PRIMARY KEY("tenant_id","event_id","source_key")
);
--> statement-breakpoint
ALTER TABLE "chat"."cosmos_summary" ADD CONSTRAINT "cosmos_summary_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;