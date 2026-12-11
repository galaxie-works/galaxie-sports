-- Retenção dos cliques da Loja (#2090): depois de 13 meses, o job data-retention soma o dia em UTC nesta tabela e
-- apaga as linhas de engage.shop_click. Só expande.
CREATE TABLE "engage"."shop_click_daily" (
	"id" uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
	"day" date NOT NULL,
	"event_id" uuid,
	"entity_kind" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"store_id" text NOT NULL,
	"origin" text NOT NULL,
	"tenant_id" uuid,
	"widget_id" text,
	"country" text,
	"locale" text,
	"clicks" bigint NOT NULL,
	CONSTRAINT "shop_click_daily_uq" UNIQUE NULLS NOT DISTINCT("day","event_id","entity_kind","entity_id","product_id","store_id","origin","tenant_id","widget_id","country","locale"),
	CONSTRAINT "shop_click_daily_clicks" CHECK ("engage"."shop_click_daily"."clicks" > 0)
);
--> statement-breakpoint
CREATE INDEX "shop_click_daily_tenant_idx" ON "engage"."shop_click_daily" USING btree ("tenant_id","day");
