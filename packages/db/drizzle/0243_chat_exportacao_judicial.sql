CREATE TABLE "chat"."legal_export" (
	"tenant_id" uuid NOT NULL,
	"id" uuid DEFAULT public.uuid_generate_v7() NOT NULL,
	"profile_id" uuid NOT NULL,
	"case_ref" text NOT NULL,
	"authority" text NOT NULL,
	"period_from" timestamp with time zone NOT NULL,
	"period_to" timestamp with time zone NOT NULL,
	"note" text,
	"requested_by" text NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"hold_until" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"exported_rows" integer,
	"generated_by" text,
	"generated_at" timestamp with time zone,
	"purge_at" timestamp with time zone NOT NULL,
	CONSTRAINT "legal_export_pkey" PRIMARY KEY("tenant_id","id"),
	CONSTRAINT "legal_export_status" CHECK (status in ('pending', 'delivered', 'rejected')),
	CONSTRAINT "legal_export_case_ref" CHECK (length("chat"."legal_export"."case_ref") between 1 and 120),
	CONSTRAINT "legal_export_authority" CHECK (length("chat"."legal_export"."authority") between 1 and 200),
	CONSTRAINT "legal_export_note" CHECK ("chat"."legal_export"."note" is null or length("chat"."legal_export"."note") <= 1000),
	CONSTRAINT "legal_export_decision_note" CHECK ("chat"."legal_export"."decision_note" is null or length("chat"."legal_export"."decision_note") <= 1000),
	CONSTRAINT "legal_export_period" CHECK ("chat"."legal_export"."period_from" < "chat"."legal_export"."period_to")
);
--> statement-breakpoint
ALTER TABLE "chat"."legal_export" ADD CONSTRAINT "legal_export_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "api"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "legal_export_status_idx" ON "chat"."legal_export" USING btree ("status","requested_at");--> statement-breakpoint
CREATE INDEX "legal_export_profile_idx" ON "chat"."legal_export" USING btree ("tenant_id","profile_id","requested_at");--> statement-breakpoint
CREATE INDEX "legal_export_purge_idx" ON "chat"."legal_export" USING btree ("purge_at");--> statement-breakpoint
-- Guarda herdada (#975): a mensagem e o acesso gravados depois do pedido, mas dentro do período dele (o dia final
-- entra inteiro), nascem com a maior guarda dos pedidos que valem (pendente ou entregue, guarda ainda no futuro).
-- A trava compartilhada por Perfil espera o pedido em andamento: o pedido pega a mesma trava exclusiva antes de
-- gravar, então a linha concorrente ou é vista pelo UPDATE do pedido ou vê o pedido já confirmado.
-- SECURITY DEFINER com search_path fixo: quem grava (a API) não precisa ler chat.legal_export.
CREATE FUNCTION chat.legal_hold_inherit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  at_ts timestamptz;
  hold timestamptz;
BEGIN
  IF TG_TABLE_NAME = 'access_log' THEN at_ts := NEW.at; ELSE at_ts := NEW.created_at; END IF;
  IF at_ts IS NULL THEN at_ts := now(); END IF;
  PERFORM pg_advisory_xact_lock_shared(hashtext('chat.legal_export:' || NEW.tenant_id::text || ':' || NEW.profile_id::text));
  SELECT max(e.hold_until) INTO hold FROM chat.legal_export e
   WHERE e.tenant_id = NEW.tenant_id AND e.profile_id = NEW.profile_id
     AND e.status IN ('pending', 'delivered') AND e.hold_until > now()
     AND at_ts >= e.period_from AND at_ts < e.period_to;
  IF hold IS NOT NULL THEN
    NEW.legal_hold_until := greatest(coalesce(NEW.legal_hold_until, hold), hold);
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER access_log_legal_hold BEFORE INSERT ON chat.access_log
  FOR EACH ROW EXECUTE FUNCTION chat.legal_hold_inherit();
--> statement-breakpoint
CREATE TRIGGER message_legal_hold BEFORE INSERT ON chat.message
  FOR EACH ROW EXECUTE FUNCTION chat.legal_hold_inherit();
