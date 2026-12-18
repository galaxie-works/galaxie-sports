-- #2104, passo 1 de 4: chave própria para core.roster. Coluna sem default (não reescreve a tabela) e depois o default
-- (só vale para as linhas novas). Fica numa migration só dela: o ACCESS EXCLUSIVE do ADD COLUMN acaba no COMMIT,
-- antes do preenchimento da 0316.
ALTER TABLE "core"."roster" ADD COLUMN IF NOT EXISTS "id" uuid;--> statement-breakpoint
ALTER TABLE "core"."roster" ALTER COLUMN "id" SET DEFAULT public.uuid_generate_v7();
