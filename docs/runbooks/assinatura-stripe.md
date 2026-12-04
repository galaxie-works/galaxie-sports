# Assinatura dos planos pelo Stripe (F4)

A organização assina sozinha, pelo Stripe, o plano da marca com a faixa de capacidade (issue #1638, épico #1136). O
código não guarda preço nenhum: a repo é pública, e o preço é dado em `billing.price`, cadastrado em Ajustes. Desenho:
doc 04 da plataforma (§Telas) e a decisão do Wagner de 03/12/2026 (tabela em dólar para todos os países).

## Como funciona

1. **Preço.** A equipe cadastra o preço de lista em **Ajustes › Comercial › Planos e preços** (só o admin grava). Uma
   linha por item (plano ou faixa de capacidade), mercado (`ZZ` vale para qualquer país sem preço próprio), moeda e
   ciclo (mensal ou anual). Trocar um preço grava uma linha nova e tira a antiga de venda; quem já assina segue com o
   preço dele no Stripe até mudar de plano.
2. **Cotação.** Em **Planos e módulos** do cliente, o Dono e o Financeiro veem o valor mensal e o anual: o plano da
   marca mais a faixa de capacidade da organização (faixa sem preço, ou com preço zero, é a incluída no plano). Só
   plano e faixa `selfService` no catálogo se assinam sozinhos; o resto é por contrato. Organização em reais sem preço
   em reais assina em dólar (os itens de uma assinatura no Stripe têm a mesma moeda).
3. **Checkout.** "Assinar mensal" ou "Assinar anual" cria (uma vez, com chave de idempotência) o cliente e os preços no
   Stripe a partir de `billing.price` e abre o Checkout em modo assinatura, só cartão, com endereço e CNPJ/Tax ID. O id
   do preço no Stripe volta para `billing.price.stripe_price_id`. Ninguém cria produto ou preço à mão no Stripe.
4. **Webhook.** O Stripe avisa a API em `POST /webhooks/stripe` (assinatura conferida com
   `STRIPE_BILLING_WEBHOOK_SECRET`). A API busca a assinatura no Stripe, grava `billing.subscription` e os itens, e
   leva a marca pelo ciclo de vida ([ciclo-de-vida-do-tenant.md](ciclo-de-vida-do-tenant.md)):

   | Status no Stripe | Estado da marca |
   | --- | --- |
   | `active`, `trialing` | `active` (de `suspended`, só com `invoice.paid` ou `checkout.session.completed`: suspensão da equipe não cai sozinha) |
   | `past_due`, `unpaid` | `past_due` (só a partir de `active`) |
   | `canceled` | `cancelled` (motivo `request` quando o cliente cancelou, senão `payment`) |

   Pagando, o plano da marca, os módulos e os limites seguem o modelo do plano no catálogo, e a faixa de capacidade da
   organização é a assinada. Evento repetido é ignorado (`billing.stripe_event`).
5. **Troca de plano, faixa ou ciclo (#1737).** Em Planos e módulos, quem assina escolhe outro plano, outra faixa
   (só as de autoatendimento) ou outro ciclo, vê os valores e confirma. Decisão do Wagner de 04/12/2026: **subir vale
   na hora**, com a diferença proporcional cobrada no cartão (se o cartão recusar, nada muda); **descer vale no fim do
   ciclo pago**, por uma agenda (subscription schedule) no Stripe; em teste grátis não há ciclo pago e a descida vale
   na hora, sem cobrança. Mensal → anual conta como subir. Cartão que pede autenticação (3DS) na cobrança da subida
   recusa a troca: o cliente usa outro cartão no portal ou fala com a equipe. A tela mostra a
   troca agendada; escolher de novo o que está assinado desfaz a agenda. Faixa abaixo do uso: só o aviso de excedente
   (o widget nunca desliga). Os direitos mudam pelo webhook, como na assinatura.
6. **Portal.** "Gerenciar cobrança" abre o portal do Stripe (cartão, notas, cancelamento).

## Configurar (uma vez)

1. **Chave secreta.** `STRIPE_SECRET_KEY` em Ajustes › Credenciais (a mesma da Cosmos; a API passa a ler também).
2. **Webhook no Stripe.** Em Developers › Webhooks, endpoint `https://api.galaxiesports.com/webhooks/stripe` com os
   eventos:
   - `checkout.session.completed`
   - `customer.subscription.created`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
   - `invoice.paid`
   - `invoice.payment_failed`
3. **Segredo do webhook.** O `whsec_…` desse endpoint vai em `STRIPE_BILLING_WEBHOOK_SECRET` (Ajustes › Credenciais),
   separado do `STRIPE_WEBHOOK_SECRET` da Cosmos. Vale quando a API reiniciar. Na troca do segredo, cadastre os dois
   separados por vírgula até o Stripe parar de usar o antigo. Desde o #1706 o da Cosmos aceita a mesma lista: os dois
   webhooks usam o mesmo cliente do Stripe (`@galaxie/billing`), com a mesma versão fixa da API.
4. **Portal do cliente.** Em Settings › Billing › Customer portal, salve a configuração padrão (sem ela o Stripe recusa
   abrir o portal) com **trocar plano desligado** (a assinatura tem dois itens e a troca é pelo app), cancelamento no
   fim do período, cartão, faturas e endereço/Tax ID ligados e pausa desligada.
5. **Preços.** Cadastre os valores em Ajustes › Comercial › Planos e preços (a tela começa vazia; sem preço, ninguém
   assina).

## Problemas comuns

| Sintoma | Causa provável |
| --- | --- |
| O webhook responde 503 | Falta `STRIPE_BILLING_WEBHOOK_SECRET` ou `STRIPE_SECRET_KEY` na API, ou a API não reiniciou depois de gravar |
| O webhook responde 401 | O segredo não é o do endpoint (ou é o da Cosmos) |
| `unknown_organization` na resposta | A assinatura foi criada fora do Checkout da plataforma (sem `organization_id` nos metadados nem cliente conhecido) |
| Cliente não vê os botões de assinar | Sem preço do plano no mercado/moeda/ciclo, plano ou faixa por contrato, ou o usuário não é Dono nem Financeiro |
| "Gerenciar cobrança" falha | Portal do Stripe sem a configuração padrão salva |
