-- IDs externos das transmissões (#2392, épico #2374): equivalência entre o ID permanente (match_channel.id,
-- público como gsb_…) e a grade do cliente, TMS, EIDR e SDX. Só expande.
CREATE TABLE "enrich"."broadcast_external_id" (
	"id" uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
	"broadcast_id" uuid NOT NULL,
	"scheme" text NOT NULL,
	"value" text NOT NULL,
	"tenant_id" uuid,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "broadcast_external_id_value_uq" UNIQUE NULLS NOT DISTINCT("scheme","value","tenant_id"),
	CONSTRAINT "broadcast_external_id_broadcast_uq" UNIQUE NULLS NOT DISTINCT("broadcast_id","scheme","tenant_id"),
	CONSTRAINT "broadcast_external_id_scheme" CHECK ("enrich"."broadcast_external_id"."scheme" in ('tenant', 'tms', 'eidr', 'sdx')),
	CONSTRAINT "broadcast_external_id_tenant_scheme" CHECK ("enrich"."broadcast_external_id"."scheme" <> 'tenant' or "enrich"."broadcast_external_id"."tenant_id" is not null),
	CONSTRAINT "broadcast_external_id_value_len" CHECK (length("enrich"."broadcast_external_id"."value") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "enrich"."broadcast_external_id" ADD CONSTRAINT "broadcast_external_id_broadcast_id_match_channel_id_fk" FOREIGN KEY ("broadcast_id") REFERENCES "enrich"."match_channel"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "broadcast_external_id_tenant_idx" ON "enrich"."broadcast_external_id" USING btree ("tenant_id","broadcast_id");
