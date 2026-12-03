ALTER TABLE "engage"."moderation_list" DROP CONSTRAINT "moderation_list_locale";--> statement-breakpoint
ALTER TABLE "engage"."moderation_list" DROP CONSTRAINT "moderation_list_domain_locale";--> statement-breakpoint
ALTER TABLE "engage"."moderation_list" ADD CONSTRAINT "moderation_list_locale" CHECK (locale in ('all', 'pt', 'es', 'en', 'es-AR', 'es-MX', 'es-CO', 'es-CL', 'es-PE', 'es-UY', 'es-EC'));--> statement-breakpoint
ALTER TABLE "engage"."moderation_list" ADD CONSTRAINT "moderation_list_domain_locale" CHECK ("engage"."moderation_list"."list" not in ('allowed_domains', 'bet_domains', 'exceptions', 'allowed_handles') or "engage"."moderation_list"."locale" = 'all' or ("engage"."moderation_list"."list" = 'exceptions' and "engage"."moderation_list"."locale" like 'es-%'));--> statement-breakpoint
-- listas por país (#986), versão 1: as mesmas de DEFAULT_MODERATION_LISTS em @galaxie/engage; daí em diante a tela da Galaxie
INSERT INTO "engage"."moderation_list" ("list", "locale", "terms", "version", "updated_by") VALUES
  ('hate', 'es-AR', ARRAY['boliviano de mierda', 'peruano de mierda', 'paraguayo de mierda']::text[], 1, 'migration'),
  ('hate', 'es-MX', ARRAY['joto*']::text[], 1, 'migration'),
  ('hate', 'es-CO', ARRAY['veneco*']::text[], 1, 'migration'),
  ('hate', 'es-CL', ARRAY['veneco*', 'peruano de mierda', 'boliviano de mierda']::text[], 1, 'migration'),
  ('hate', 'es-PE', ARRAY['veneco*', 'cholo de mierda']::text[], 1, 'migration'),
  ('hate', 'es-EC', ARRAY['veneco*', 'longo de mierda']::text[], 1, 'migration'),
  ('threat', 'es-AR', ARRAY['te voy a cagar a trompadas', 'te voy a cagar a palos', 'te vamos a cagar a palos']::text[], 1, 'migration'),
  ('threat', 'es-MX', ARRAY['te voy a partir la madre', 'te voy a romper la madre', 'te voy a dar en la madre']::text[], 1, 'migration'),
  ('threat', 'es-CO', ARRAY['te voy a quebrar', 'lo vamos a quebrar', 'te vamos a quebrar', 'te voy a dar plomo']::text[], 1, 'migration'),
  ('threat', 'es-CL', ARRAY['te voy a sacar la chucha', 'te vamos a sacar la chucha']::text[], 1, 'migration'),
  ('threat', 'es-PE', ARRAY['te voy a sacar la mierda', 'te voy a sacar la chucha']::text[], 1, 'migration'),
  ('profanity', 'es-AR', ARRAY['la puta que te pario', 'forro*', 'conchud*', 'pajer*', 'sorete*']::text[], 1, 'migration'),
  ('profanity', 'es-MX', ARRAY['pinche*', 'chingad*', 'chingues', 'cabron*', 'pendejad*', 'culero*', 'verga', 'mamon*', 'eh puto']::text[], 1, 'migration'),
  ('profanity', 'es-CO', ARRAY['gonorrea', 'malparid*', 'hijueputa*', 'carechimba', 'guevon*']::text[], 1, 'migration'),
  ('profanity', 'es-CL', ARRAY['conchetumare', 'ctm', 'culiao*', 'aweonao*', 'maraco*']::text[], 1, 'migration'),
  ('profanity', 'es-PE', ARRAY['conchatumadre', 'csm', 'cojud*']::text[], 1, 'migration'),
  ('profanity', 'es-UY', ARRAY['bichicome*', 'pichi', 'pichis', 'la concha de tu hermana']::text[], 1, 'migration'),
  ('profanity', 'es-EC', ARRAY['hijueputa*', 'verga', 'chucha de tu madre', 'mamaverga*']::text[], 1, 'migration'),
  ('exceptions', 'es-AR', ARRAY['pendejo', 'pendeja', 'pendejos', 'pendejas']::text[], 1, 'migration'),
  ('exceptions', 'es-UY', ARRAY['pendejo', 'pendeja', 'pendejos', 'pendejas']::text[], 1, 'migration')

ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "engage"."moderation_list_log" ("list_id", "tenant_id", "list", "locale", "version", "terms", "changed_by", "reason")
  SELECT id, NULL, list, locale, 1, terms, 'migration', 'listas por país (#986)' FROM "engage"."moderation_list"
  WHERE tenant_id IS NULL AND version = 1 AND locale LIKE 'es-%' AND updated_by = 'migration'
  ON CONFLICT DO NOTHING;
