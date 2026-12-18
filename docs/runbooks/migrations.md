# Migrations: expandir e contrair

Regra para toda migration em `packages/db/drizzle/`. Issue #549 (épico "Deploy por unidade", fase 4).

## Por que

A troca de versão no deploy é **lado a lado**, e o candidato aplica a migration **antes** da troca
(`infra/vps-telemetry/deploy-gh.sh` › 5b):

```text
migrate (schema novo)  ──►  versão antiga ainda no ar  ──►  troca  ──►  versão nova no ar
                            └─ alguns segundos sobre o schema novo ─┘
```

Nesse intervalo a versão antiga, que não conhece a migration, roda sobre o schema novo. Se a migration tirou ou
mudou algo que ela usa, a versão antiga quebra ao vivo. O mesmo vale para a volta: voltar o código depois de uma
migration só funciona se a versão anterior ainda serve ao schema.

A saída é dividir toda mudança destrutiva em duas: **expandir** primeiro (o schema passa a servir às duas versões) e
**contrair** num deploy seguinte, quando nenhum código no ar usa mais o que vai embora.

## A regra

| Expandir: em qualquer PR | Contrair: só em PR próprio, com o rótulo `contrair` |
|---|---|
| `CREATE TABLE` | `DROP TABLE`, `DROP SCHEMA`, `DROP TYPE`, `DROP VIEW` |
| `ADD COLUMN` opcional (`NULL`) ou com `DEFAULT` | `DROP COLUMN` |
| `CREATE INDEX` (em tabela que já existe, `-- galaxie:concurrently`, ver abaixo) | `DROP INDEX` (mesmo o trocado por outro), `DROP CONSTRAINT` |
| tabela ou coluna nova que o código novo lê e o antigo ignora | `RENAME` de tabela, coluna, constraint, índice ou valor de enum |
| `ALTER COLUMN … SET DEFAULT`, `DROP DEFAULT`, `DROP NOT NULL` | `ALTER COLUMN … TYPE`, `SET NOT NULL` |
| `ADD VALUE` em enum | `ADD COLUMN … NOT NULL` sem `DEFAULT`, `TRUNCATE` |

O PR `contrair` só é aberto **depois do deploy que parou de usar** o que sai: o código que lia a coluna já foi
trocado, o deploy dele está no ar e estável. Ele leva só a migration, nada de código de produto (exceção: alargar um CHECK, ver abaixo). A coluna ou a
tabela já saiu de `packages/db/src/schema` no PR anterior (ver "Remover coluna ou tabela").

## Receitas

**Remover coluna ou tabela.**
1. PR A: o código para de ler e escrever **e a coluna sai do schema do drizzle** (`packages/db/src/schema`), sem
   migration. O `insert` do drizzle nomeia toda coluna declarada, com `default` nas que não vieram
   (`insert into "chat"."room" ("tenant_id", "shield") values ($1, default)`): se a coluna ficar no schema da versão
   no ar, todo insert dela na tabela falha com 42703 nos segundos entre o migrate e a troca (#1928). O
   `drizzle-kit generate` vai propor o `DROP`: não versione essa migration. Ponha `schema.tabela.coluna` em
   `packages/db/pending-drops.txt`, e o check de drift do CI aceita esse `DROP` (e só ele).
2. Deploy.
3. PR B, rótulo `contrair`: o `DROP COLUMN` que o `pnpm db:generate` gera, e a linha sai do `pending-drops.txt`.
   Abra logo depois do deploy: até ele entrar, o `generate` de qualquer frente também propõe esse `DROP`, e o check
   do CI barra o PR dela sem o rótulo (tire a declaração do `.sql` e siga; o snapshot pode ficar como veio). Se o
   snapshot da `main` já não tem a coluna por causa disso, o `generate` do PR B não acha nada: crie a migration com
   `pnpm db:generate --custom --name=<nome>` e escreva o `DROP COLUMN` à mão.

Tabela inteira é diferente: depois do PR A nenhum código insere nela, então a tabela pode ficar no schema até o PR
B, que a tira do schema e leva o `DROP TABLE`. O cuidado do insert é só com coluna de tabela que continua em uso.

**Renomear coluna.** Nunca `RENAME`: a antiga quebra no ato.
1. PR A: `ADD COLUMN novo`; o código escreve nas duas e lê da nova (com `COALESCE(novo, antigo)` enquanto há linha sem
   preencher); backfill em lotes.
2. Deploy. Confira que não sobrou linha sem a coluna nova.
3. PR B: o código só usa a nova. Deploy.
4. PR C, rótulo `contrair`: `DROP COLUMN antigo`.

**Mudar o tipo.** Mesma receita do rename: coluna nova com o tipo certo, escrita dupla, backfill, troca de leitura,
`DROP COLUMN` no fim. `ALTER COLUMN … TYPE` reescreve a tabela com lock e quebra a antiga.

**Tornar obrigatória (`NOT NULL`).**
1. PR A: `ADD COLUMN … DEFAULT x NOT NULL` serve (a antiga insere sem a coluna e o default preenche); numa coluna que
   já existe, o código passa a sempre preencher e o backfill cobre as linhas antigas.
2. Deploy. Confira que não há `NULL`.
3. PR B, rótulo `contrair`: `SET NOT NULL`.

**Trocar um índice.** `CREATE INDEX` do novo no PR A; o `DROP INDEX` do antigo no PR `contrair` seguinte. A versão
antiga ainda pode depender do índice (num índice único, é o alvo do `ON CONFLICT` do código velho). Por isso o
`DROP INDEX` conta sempre, até o `DROP INDEX CONCURRENTLY IF EXISTS` de um índice substituído.

**Índice novo em tabela que já existe** (#2110). Sempre `-- galaxie:concurrently`, mesmo quando a tabela é pequena
hoje: o `CREATE INDEX` comum trava a escrita até terminar, e tabela de torcedor (`fan.*`, `chat.*`, `game.*`) cresce
sem aviso. O arquivo marcado começa pelo marcador e só tem `CREATE [UNIQUE] INDEX IF NOT EXISTS "nome" ON
"schema"."tabela" (…)` (`packages/db/src/concurrent-indexes.ts`; o mesmo check do CI confere): o migrate cria o
índice com `CONCURRENTLY`, sem travar a escrita. O `drizzle-kit generate` põe o índice sem `IF NOT EXISTS` no meio
dos outros comandos, então tire-o do `.sql` gerado e crie o arquivo com `pnpm db:generate --custom --name=<nome>`,
como na 0286 e na 0290. Coluna nova com índice: a coluna vai na migration anterior. Índice de tabela criada no mesmo
PR (ainda não aplicada na produção) pode ficar no arquivo comum.

**Índices de FK que esperam a exclusão** (#2107). A auditoria achou 108 FKs sem índice que comece pelas colunas delas.
Hoje o código não apaga tenant, `game.rule_version` nem Perfil físico, então só a cascata dessas exclusões pagaria a
varredura. O PR que passar a apagar algum deles cria antes, com `-- galaxie:concurrently`, os índices dos filhos:
`enrich.broadcast_audit (event_id)`, `multisport.unit (core_event_id)`, cada tabela do `game` com FK para
`rule_version` (`tenant_id, program_country, rule_version`: `prediction`, `program_achievement`, `step_grant`,
`card_grant`, `collection_completed`) e `chat.message (tenant_id, profile_id)`. Confira a lista com o script da
auditoria no snapshot da vez.

**Alargar um CHECK** (aceitar um valor a mais, #2106). O padrão é não fazer `DROP CONSTRAINT` + `ADD CONSTRAINT`
com o mesmo nome no PR de produto: o `DROP` é contração. Também não basta pôr o `VALIDATE` numa migration seguinte
do mesmo PR, porque hoje as pendentes de um deploy rodam na mesma transação e o `ADD` seguraria a trava da
tabela durante a varredura. Só um arquivo `-- galaxie:concurrently` no meio faz o commit antes (é o que a 0292 faz
entre a 0291 e a 0293). Quando cada migration rodar na sua transação (#2086), esta receita pode ser revista.

1. PR A (expandir): `ADD CONSTRAINT <nome_novo> CHECK (…lista nova…) NOT VALID`. O `NOT VALID` não existe no schema
   do drizzle: ponha à mão no `.sql` gerado. O CHECK antigo continua no schema e ainda barra o valor novo.
2. Deploy.
3. PR B, rótulo `contrair`, só migration: `VALIDATE CONSTRAINT <nome_novo>` (trava leve, sem parar a escrita) e
   `DROP CONSTRAINT <nome_antigo>`, que sai do schema no mesmo PR.
4. Deploy. O código que grava o valor novo vem num PR depois desse deploy.

Se o valor novo precisa entrar no mesmo deploy, o PR de produto vai inteiro com o rótulo `contrair` (exceção à regra
de "só a migration": tirar um CHECK que só alarga não quebra a versão no ar). A revisão confere que o código no ar
não depende do CHECK antigo. Foi o caso da 0222 e da 0245; a 0277 também troca com o mesmo nome e deixa o CHECK
`NOT VALID` sem validar. Não é o padrão.

**Correção de dado** (#2105). Migration não depende de dado que só existe na produção nem grava nome de pessoa.
`UPDATE … WHERE slug = 'x'` com o slug de um cliente não faz nada, em silêncio, no banco novo e no de dev, e o dev
passa a divergir da produção; `created_by = '<nome>'` fica para sempre em campo de auditoria. Status e placar de
jogo se corrigem pela tela Ajustes → Dados → Correções de jogos (#1690); o resto, por seed ou CLI idempotente.
Quando precisar mesmo de migration, `created_by` neutro (`'migration'`) e sem depender de linha que pode não existir.
A 0215 fica como está (já aplicada).

## O check do CI

Passo "Migration destrutiva sem o rótulo contrair" (`.github/workflows/ci.yml`, job `checks`):

1. Migrations novas = os `.sql` que o PR **acrescenta** em `packages/db/drizzle/` sobre a base (1º pai do commit
   testado).
2. `packages/db/src/destructive-migrations.ts` lê cada uma e lista as declarações da coluna "Contrair" da tabela
   acima, com arquivo, linha e trecho. Comentários (`--`, `/* */`), texto entre aspas simples e nomes entre aspas
   duplas não contam: uma coluna chamada `"drop"` é só uma coluna.
3. **PR**: com declaração destrutiva e sem o rótulo `contrair`, o passo falha com a mensagem da regra. Com o rótulo,
   lista o que achou e passa.
4. **Fila de merge e push na main**: só avisa. O PR já passou pelo check, e o rótulo não existe na fila.
5. **Coluna ainda no schema da base** (`packages/db/src/dropped-columns.ts`, #1928): um `DROP COLUMN` de coluna que o
   `packages/db/src/schema` da base ainda declara falha **mesmo com o rótulo**, porque o insert do drizzle da versão
   antiga nomeia a coluna. Tire a coluna do schema num PR anterior e faça o deploy dele (ver "Remover coluna ou
   tabela"). Na fila e no push, só avisa. A procura é de texto: `x.table('tabela', { … boolean('coluna') … })`, com o
   schema do Postgres de `pgSchema('…')`.

Para pôr o rótulo num PR que já falhou: `gh pr edit <n> --add-label contrair` e reexecute o job `checks` (o rótulo é
lido da API na hora, não do evento original). Colocar o rótulo sozinho não dispara o CI de novo.

### Decisões e limites

- **`DROP INDEX` conta**, mesmo `CONCURRENTLY IF EXISTS` de índice substituído (ver "Trocar um índice").
- **`DROP DEFAULT`, `DROP NOT NULL`, `DROP IDENTITY` e `DROP EXPRESSION` não contam**: só afrouxam a coluna.
- **`ADD COLUMN … NOT NULL` sem `DEFAULT` conta**: o `INSERT` da versão antiga, que não conhece a coluna, falha.
  Com `DEFAULT` (menos `DEFAULT NULL`, que não preenche nada), `GENERATED` ou `serial` não conta; `ADD` sem a palavra `COLUMN` vale igual.
- **`DROP TRIGGER`/`DROP POLICY` seguido de `CREATE`** (padrão de reaplicar um objeto) também conta; prefira
  `CREATE OR REPLACE` quando existir.
- O check é de **texto**: não sabe se a coluna ainda é usada pelo código. Quem abre o PR `contrair` atesta que não é.
- O que ele **não pega**, e a revisão tem que olhar: `ADD CONSTRAINT` (FK, `UNIQUE`, `CHECK` novos podem rejeitar o
  `INSERT` da versão antiga), `UPDATE`/`DELETE` de dados, e `CREATE INDEX` sem `CONCURRENTLY` em tabela que já existe.

## Rollback

O deploy automático só volta o código (`restore_previous` em `deploy-gh.sh`) quando **nenhuma migration nova foi
aplicada**. Com migration nova ele recusa e imprime o rollback manual.

- Migration de **expandir** é compatível com a versão anterior, então voltar a imagem à mão é seguro.
- Migration `contrair` aplicada: **voltar o código é proibido**. A versão anterior ainda usa o que a migration tirou
  e quebra. O caminho é corrigir para frente (um novo PR, também com o schema como está) ou, se não houver outro, o
  dump de antes do migrate (`pre-migrate-dump.sh`, com a API e o ingestor parados), que perde as gravações feitas
  depois dele.

Por isso o `contrair` espera o deploy anterior estar estável: depois dele, o código antigo já não precisa voltar.

## Checklist do PR com migration

- [ ] A migration só expande? Então segue sem rótulo.
- [ ] Contrai? PR próprio, rótulo `contrair`, e o deploy que parou de usar já está no ar.
- [ ] Coluna nova obrigatória tem `DEFAULT`; índice em tabela que já existe é `-- galaxie:concurrently`.
- [ ] `CHECK` ou `FOREIGN KEY` em tabela que já existe vai com `NOT VALID`, e o `VALIDATE CONSTRAINT` numa migration seguinte, separada (padrão da 0277). Sem isso a validação varre a tabela segurando a trava: `ACCESS EXCLUSIVE` no `CHECK`; no `FOREIGN KEY`, `SHARE ROW EXCLUSIVE` nas duas tabelas (a escrita para). Coluna nova com `REFERENCES`/`CHECK` na definição valida igual: separe em `ADD COLUMN` e `ADD CONSTRAINT … NOT VALID`. `PRIMARY KEY`/`UNIQUE` em tabela existente: `CREATE UNIQUE INDEX` concurrently antes e `ADD CONSTRAINT … USING INDEX`. O CI avisa (#2099).
- [ ] Alargou um CHECK? Nome novo com `NOT VALID`; `VALIDATE` e `DROP` do antigo num `contrair` depois do deploy.
- [ ] Sem dado da produção nem nome de pessoa na migration (correção pela tela ou seed).
- [ ] `pnpm db:generate` rodado e `drizzle/` commitada (o CI confere drift e a ordem do journal).
- [ ] Número conferido contra os PRs abertos (comando no [CONTRIBUTING](../../CONTRIBUTING.md), regra 11) e sem encaixe no meio da pilha de outra frente; quem entra depois renumera contra a `main`.
- [ ] Renumerou? Nenhum snapshot antigo sobrescrito: `git diff --stat origin/main -- packages/db/drizzle/meta` só mostra o snapshot novo e o journal (o `journal-check` do CI confere a cadeia).
