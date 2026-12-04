-- Destaques do anfitrião na Sala do Jogo (#968): recado curto da equipe do cliente no topo da sala, com o selo de
-- anfitrião. Quem conduz é o cargo com chat.host (quadro de cargos). Tirar do ar marca removed_at. Só expandir.
CREATE TABLE "chat"."room_highlight" (
	"tenant_id" uuid NOT NULL,
	"id" uuid DEFAULT public.uuid_generate_v7() NOT NULL,
	"event_id" uuid NOT NULL,
	"body" text NOT NULL,
	"host_label" text NOT NULL,
	"minute" integer,
	"posted_by" text NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "room_highlight_pkey" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "room_highlight_body_len" CHECK (length("chat"."room_highlight"."body") between 1 and 280),
	CONSTRAINT "room_highlight_label_len" CHECK (length("chat"."room_highlight"."host_label") between 1 and 40),
	CONSTRAINT "room_highlight_minute" CHECK ("chat"."room_highlight"."minute" is null or "chat"."room_highlight"."minute" between 0 and 200),
	CONSTRAINT "room_highlight_removed" CHECK (("chat"."room_highlight"."removed_at" is null) = ("chat"."room_highlight"."removed_by" is null))
);
--> statement-breakpoint
ALTER TABLE "chat"."room_highlight" ADD CONSTRAINT "room_highlight_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "room_highlight_event_idx" ON "chat"."room_highlight" USING btree ("tenant_id","event_id","id" DESC NULLS LAST) WHERE "chat"."room_highlight"."removed_at" is null;