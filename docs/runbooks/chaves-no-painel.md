# Chaves de API trocadas no painel (SETTINGS_KEK)

Issue #1087. As chaves de API (api-sports, OpenAI, Anthropic, Gemini, DeepSeek, YouTube, Stripe, IAs externas da Cosmos,
S3, SMTP, qualidade e o token das sugestões) podem ser trocadas em **Ajustes → Credenciais** (e na página de cada
recurso: Fornecedor e cota, IA interna, Vídeos relacionados, Cosmos AI). O valor fica no banco **cifrado**; quem abre é
a `SETTINGS_KEK`, que fica só no `.env` de cada serviço.

## Como funciona

- O painel grava a chave em `ops.runtime_setting`, na linha `<CHAVE>_SEALED` (ex.: `APISPORTS_KEY_SEALED`), cifrada com
  AES-256-GCM. O dado autenticado é `ops.runtime_setting:<CHAVE>_SEALED`: copiar o cifrado para outra linha não abre.
- O histórico (Ajustes → Histórico e auditoria) registra **quem trocou e quando**, nunca o valor (nem cifrado).
- O valor nunca volta ao navegador. A tela mostra só de onde vem a chave (painel ou `.env`) e, para chaves longas
  gravadas no painel, os 4 últimos caracteres (nunca da senha do SMTP).
- Cada serviço abre as linhas com a própria `SETTINGS_KEK` e põe a chave no env, por cima do `.env`:
  - jobs do scheduler (ingestor, live, agents): na **próxima execução** do job; o ao vivo roda sem parar (líder e
    reserva), então a `APISPORTS_KEY` nova só chega a ele **ao reiniciar** o serviço `live`;
  - tarefas do worker: na próxima tarefa;
  - demo (site e console, incluindo o assistente da Cosmos com as chaves `COSMOS_*_API_KEY`): em até **1 minuto** (e
    na hora, no processo que gravou). O site só abre as chaves dele, com a `SITE_SETTINGS_KEK`; a `STRIPE_SECRET_KEY`
    e as outras, só o console (#2239);
  - API (`STRIPE_WEBHOOK_SECRET`, `STRIPE_BILLING_WEBHOOK_SECRET`, `STRIPE_SECRET_KEY`, `DIDIT_*`): **ao reiniciar** a API.
- Se a `SETTINGS_KEK` faltar, for curta ou não abrir o cifrado, o serviço usa a chave do `.env` e a tela mostra
  "Não abre com a chave atual". Cada serviço relata ao painel os ids (8 hex, não secretos) das KEKs que tem; o diálogo
  da chave lista os serviços cuja KEK é outra ou curta demais.
- O token das sugestões só é trocado no cartão do GitHub das sugestões, que confere a repo antes de gravar.
- "Testar antes de salvar" faz uma chamada barata ao provedor com a chave digitada (api-sports `/status`, listar modelos
  da OpenAI/Anthropic/Gemini/DeepSeek, `videos.list` do YouTube, `balance` do Stripe). Nada é gravado.
- "Voltar ao .env" apaga a linha do painel; os serviços voltam à chave do `.env` na próxima releitura.

### Ficam só no `.env` (selo "Só no servidor")

`SETTINGS_KEK`, `BETTER_AUTH_SECRET`, `ADMIN_KEY_HASHES`, `GALAXIE_DEMO_KEY`, `WEBHOOK_SIGNING_SECRET`, `METRICS_TOKEN`
(o Prometheus manda o mesmo token lido do `.env`) e as URLs e senhas de banco e Valkey. Não dá para guardar no banco a
chave que abre o cofre, o login ou o próprio banco.

## A chave do site (SITE_SETTINGS_KEK, #2239)

O site público é a parte mais exposta, e a `SETTINGS_KEK` abre todas as chaves do painel. Por isso as chaves que o site
lê (SMTP, S3, token das sugestões e as `COSMOS_*_API_KEY`) são cifradas com outra, a `SITE_SETTINGS_KEK`. Os outros serviços
têm as duas. Sem a `SITE_SETTINGS_KEK`, tudo usa a `SETTINGS_KEK`, como antes.

**Passar a produção para ela, nesta ordem:**

1. Publicar a versão que traz a variável. O deploy gera a chave no `.env` (`ensure-secrets.sh`) e avisa para guardar uma
   cópia no cofre.
2. Em Ajustes → Credenciais, clicar em "Recifrar com a chave atual" e conferir que o botão sumiu.
   Conferir também no banco, só leitura: a consulta tem de devolver o mesmo id em todas as linhas, o da chave nova.

   ```sql
   select key, split_part(value, ':', 3) as id from ops.runtime_setting
    where key ~ '^(SMTP_|S3_|COSMOS_|FEEDBACK_GITHUB_TOKEN).*_SEALED$';
   ```
3. Só então publicar a versão que tira a `SETTINGS_KEK` do site. Antes do passo 2, o site perderia as chaves gravadas no
   painel e voltaria às do `.env`. Na produção, o passo 2 foi feito em 21/12/2026, e o 3 sai com o PR #2862.

**Cópia fora da VPS:** a mesma regra das chaves de recuperação. Logo depois do deploy que a gera, uma cópia vai para a
pasta de chaves de recuperação da empresa, com um `.txt` que diz o que ela é, e dali o dono a leva ao cofre. Só então se
recifra. Se ela se perder, só as chaves que o site lê precisam ser cadastradas de novo; os valores vêm do fornecedor.

**Voltar para uma versão anterior à variável** depois do passo 2 (ou de gravar uma dessas chaves já na versão nova): a
versão antiga não abre as chaves do site, e nelas vale o `.env`. As outras abrem. Para abrir todas, antes de voltar ponha
a chave do site no fim da lista, `SETTINGS_KEK=<a atual>,<a SITE_SETTINGS_KEK>`, e recrie os serviços. Ao voltar para a
versão nova, tire-a da lista: com ela ali, os outros serviços aceitariam
qualquer chave cifrada com a do site.

Trocar a `SITE_SETTINGS_KEK` segue os mesmos passos da `SETTINGS_KEK`. Depois do passo 3, uma chave existente que passe a ser
lida pelo site (`demo` em `services`) precisa ser recifrada antes.

## Criar a SETTINGS_KEK

1. Gere uma chave (32 caracteres ou mais):

   ```sh
   openssl rand -base64 32
   ```

2. Ponha no `.env` da VPS (o mesmo do compose):

   ```sh
   SETTINGS_KEK=<a chave gerada>
   ```

   O compose de produção (`infra/vps-telemetry/compose.yml`) passa a variável a todos os serviços Node pelo
   `x-node-env` (ingestor, live, agents, worker, API) e ao console. O site não a recebe: fica só com a
   `SITE_SETTINGS_KEK` (#2239). **Todos precisam da mesma chave.**

3. Recrie os contêineres para pegarem a variável:

   ```sh
   docker compose up -d ingestor live agents worker api site console
   ```

4. Em Ajustes → Credenciais, abra o ⋮ de uma chave e escolha "Trocar". Se aparecer "Este contêiner não tem a
   SETTINGS_KEK", a demo não recebeu a variável. Se aparecer "Sem SETTINGS_KEK em: …", o serviço citado não recebeu (lá
   continua valendo o `.env`).

Guarde a `SETTINGS_KEK` no mesmo cofre das outras credenciais da VPS. **Nunca** a grave no banco nem em issue, log ou
chat.

No ambiente de dev (NAS), deixe a `SETTINGS_KEK` vazia ou use uma diferente da produção: as linhas cifradas que vierem
da cópia da produção não abrem lá e vale o `.env` do dev.

## Trocar a SETTINGS_KEK (recifrar tudo)

A variável aceita várias chaves separadas por vírgula: cifra com a **primeira** e abre com qualquer uma. A troca não
tem janela de indisponibilidade:

1. Gere a chave nova (`openssl rand -base64 32`).
2. No `.env`, ponha a nova na frente e mantenha a antiga:

   ```sh
   SETTINGS_KEK=<nova>,<antiga>
   ```

3. Recrie todos os serviços (passo 3 acima). Tudo continua abrindo com a antiga.
4. Em Ajustes → Credenciais, clique em **"Recifrar com a chave atual"** (o botão aparece quando há chave gravada com a
   KEK antiga). Ele recifra com a nova cada chave que abre; o histórico registra quem recifrou.
5. Confira que o botão sumiu. Depois tire a antiga do `.env` (`SETTINGS_KEK=<nova>`) e recrie os serviços de novo.

O token das sugestões gravado antes deste mecanismo (cifrado com a `WEBHOOK_SIGNING_SECRET`) continua abrindo enquanto a
demo tiver a `WEBHOOK_SIGNING_SECRET`; o mesmo "Recifrar" o passa para a `SETTINGS_KEK`.
Desde o #2239 só o console tem essa variável: um token nesse formato antigo para de abrir no site, então recifre antes. Na
produção não há nenhum (conferido em 20/12/2026).

## Se a SETTINGS_KEK se perder

Nada para: sem a KEK (ou com outra), nenhuma linha cifrada abre e **todos os serviços voltam às chaves do `.env`**. A
tela mostra "Não abre com a chave atual" nas chaves afetadas.

1. Confira se o `.env` tem chaves válidas para o que importa (no mínimo `APISPORTS_KEY` e a chave do provedor de IA
   ativo). Se o `.env` estiver vencido, o serviço fica sem a chave nova até o passo 3.
2. Crie uma `SETTINGS_KEK` nova (seção "Criar") e recrie os serviços.
3. Em Credenciais, grave de novo cada chave marcada (o valor antigo não tem como ser recuperado sem a KEK antiga). Ou
   use "Voltar ao .env" para apagar a linha que não abre.

## Conferir

- `docker compose exec ingestor printenv SETTINGS_KEK | wc -c` (só o tamanho; não imprima o valor).
- Log do scheduler: "chaves trocadas no painel aplicadas aos jobs" lista os nomes (nunca os valores). "sobrescritas do
  painel ignoradas" com `sealed` = a linha não abriu nesse serviço.
- Histórico: filtre pela chave (⋮ → "Ver no histórico").
