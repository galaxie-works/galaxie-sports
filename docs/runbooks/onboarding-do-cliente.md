# Onboarding do cliente: do primeiro contato à produção

Checklist que a equipe segue com um cliente grande (portal esportivo, empresa de entretenimento, operadora de TV), do
primeiro contato à primeira requisição em produção e aos primeiros 30 dias. Épico #1837, issue #1836. Cada etapa diz o
que entra, o que sai, quem age e onde no produto. Nada aqui tem nome de cliente: o registro dos prospects, as propostas e
as notas de reunião ficam na repo interna (`galaxie-sports-interno`), e os preços ficam em Ajustes da plataforma
(`billing.price`), nunca neste repositório.

Os runbooks de fundo, que este checklist só costura:

- [Cadastro em autoatendimento](cadastro-autoatendimento.md): o provisionamento e o botão **Nova organização**.
- [Ciclo de vida do tenant](ciclo-de-vida-do-tenant.md): os estados, o trial, o teste por módulo e as ações da equipe.
- [Assinatura dos planos pelo Stripe](assinatura-stripe.md): checkout, portal e troca de plano.
- [Webhooks](webhooks.md), [Alertas e monitoramento](alertas-e-monitoramento.md) e [On-call](on-call.md).

## Os estágios

| # | Estágio | Entra quando | Sai quando | Quem age | Registro |
| --- | --- | --- | --- | --- | --- |
| 1 | Contato | Primeira conversa marcada | Dor e superfície entendidas (site, backend, app, TV) | Comercial | Prospect na repo interna |
| 2 | Demo | Reunião de demo marcada | Cliente pede o trial ou recusa | Comercial + produto | Notas da demo na repo interna |
| 3 | Trial assistido | Organização criada no console | Integração de teste funcionando na origem do cliente | Produto + engenharia | Ficha da organização (Ajustes › Clientes) |
| 4 | Proposta | Trial validado pelo cliente | Proposta aceita ou recusada | Comercial (preço vem do dono) | Proposta na repo interna |
| 5 | Contrato | Proposta aceita | Contrato assinado (ou assinatura paga no Stripe) | Dono + jurídico | Contrato fora do repositório |
| 6 | Integração | Contrato assinado | Chave `live` chamada da infraestrutura do cliente | Engenharia do cliente com a nossa | Ficha da organização + uso da organização |
| 7 | Produção | Primeira requisição `live` | 30 dias de uso revisados com o cliente | Produto + suporte | Revisão dos 30 dias na repo interna |

Um estágio só avança com a saída cumprida. Recusa em qualquer estágio: o prospect fica na repo interna com o motivo, e a
organização de trial segue o ciclo de vida normal (vence, vai a `trial_expired` e depois a `cancelled`; nada é apagado).

## 1. Contato

- [ ] Registrar o prospect na repo interna: segmento, países, superfícies (site com widgets, backend próprio, app
      nativo, app de TV), esportes e picos de audiência esperados.
- [ ] Mandar o one-pager e marcar a demo (material do kit de vendas, #1834, na repo interna).
- [ ] Anotar as perguntas difíceis que já surgiram (fonte e licença dos dados, SLA, picos, LGPD, preço, prazo) para a
      demo responder.

## 2. Demo

- [ ] Seguir o roteiro de demo do kit (#1834) num tenant de demonstração, nunca no tenant de um cliente.
- [ ] Mostrar o caminho que o cliente vai usar: Builder e embed para site; `curl` com a chave `test` para backend;
      `@galaxie/widgets-native` para app e TV.
- [ ] Combinar ao fim: quem do cliente recebe o convite de Dono, o país principal, a marca, os domínios onde o widget
      vai rodar e a data do kickoff técnico.

## 3. Trial assistido

Enquanto o cadastro público estiver fechado (`SIGNUP_ENABLED = off` ou `SIGNUP_TERMS_VERSION` vazio), a equipe cria a
conta:

- [ ] Ajustes › Clientes › Organizações e marcas › **Nova organização**: nome e identificador da organização, e-mail de
      trabalho do Dono, país, faixa de capacidade (C1 a C4), marca e motivo ("trial assistido, demo de <data>"). A
      organização criada pela equipe já nasce aprovada (`pending_review` só acontece no `/signup`). O convite sai por
      e-mail.
- [ ] Copiar as chaves que aparecem uma vez na tela (secreta `test`, secreta `live` e a publicável) e entregar ao Dono
      por canal seguro, nunca por e-mail aberto nem chat de grupo. Publicável perdida: o Dono cria outra em Chaves.
      Secreta perdida: pedido à equipe ([política de chaves](../politica-de-chaves.md)); a rotação por
      `POST /v1/account/keys/rotate` exige a chave atual.
- [ ] Origens do widget: a publicável já nasce com a origem padrão (`https://<slug>.<host da plataforma>`). As origens de
      uma chave existente não se editam: para o site do cliente, ele comprova o domínio por TXT em Domínios ou a equipe
      cria outra publicável com as origens de homologação e de produção. Origem fora da lista: 403
      `ORIGIN_NOT_ALLOWED`.
- [ ] Conferir o estado da marca: `trial`, com o prazo de `TRIAL_DAYS` no cabeçalho do console.
- [ ] Precisa de mais prazo? **Estender trial** na ficha, com motivo. Módulo fora do plano do trial: **Ativar teste**
      pela loja (Planos e módulos), quando o módulo estiver `available` no catálogo (hoje os de engajamento estão
      `soon`, e o botão não aparece).
- [ ] Acompanhar o checklist da primeira sessão no console do cliente (primeira chamada, widget no ar, convite, plano)
      e o uso em Ajustes › Clientes: se a primeira chamada não acontece em 3 dias úteis, chamar o cliente.

## 4. Kickoff técnico

Uma reunião com a engenharia do cliente. O guia vale por superfície:

| Superfície | Chave | Guia |
| --- | --- | --- |
| Site com widgets | Publicável, presa às origens | Builder do console + `docs.galaxiesports.com` › Products › Widgets |
| Backend próprio | Secreta, só no servidor | `docs.galaxiesports.com` › Quickstart, Authentication, Realtime e Webhooks |
| App nativo (celular) | Secreta no backend do cliente, ou publicável com `origin` | `packages/widgets-native/README.md` (o guia público vem do épico #688) |
| App de TV | Igual ao app nativo, com o preset `tv` | `packages/widgets-native/README.md` (épico #688) |

- [ ] Definir os contatos técnicos dos dois lados e o canal de suporte (o contato comercial do site até haver um canal
      dedicado).
- [ ] Combinar a janela de testes e o critério de pronto da integração (telas, competições, mercados e idiomas).
- [ ] Explicar os erros que o cliente vai ver e onde está cada um em `docs.galaxiesports.com/errors/<código>`, com o
      código em minúsculas e hífen (ex.: `/errors/module-not-in-plan`): em especial `MODULE_NOT_IN_PLAN` (traz
      `upgrade_url` para Planos e módulos), `ORIGIN_NOT_ALLOWED`, `QUOTA_EXCEEDED` e `TRIAL_EXPIRED`.
- [ ] Lembrar a regra das chaves: a secreta nunca vai para navegador nem app; o widget não cai pela cota diária (a
      chave publicável fica fora do 429 `QUOTA_EXCEEDED`), mas segue o limite por minuto (429 `RATE_LIMITED` por chave
      e IP).

## 5. Proposta e contrato

- [ ] Montar a proposta com a proposta-modelo do kit (#1834): escopo, módulos, mercados, faixa de capacidade e prazo
      de integração. O preço é o de Ajustes da plataforma ou o que o dono definir; nenhum valor neste repositório.
- [ ] Faixa C1 ou C2 com plano de autoatendimento: o cliente pode assinar sozinho em Planos e módulos (Stripe). Faixa
      C3/C4, plano Enterprise ou condição especial: contrato fora do Stripe. A faixa a equipe edita na ficha da
      organização; plano e módulos ainda não têm tela da equipe (ver a virada para produção).
- [ ] Contrato assinado: registrar a data e o escopo na repo interna.

## 6. Virada para produção

- [ ] A marca vai a `active`: pela assinatura paga (webhook do Stripe) ou, no contrato, pela rota interna de admin
      (`PATCH /internal/admin/tenants/{id}`, trocando o plano com prazo pelo plano contratado), que leva `trial` a
      `active`. A ficha não tem essa ação (só Reativar, de `suspended`).
- [ ] Conferir em Planos e módulos do cliente que o plano, os módulos, os países da cobertura e a faixa batem com o
      contrato.
- [ ] Chave `live` em uso: confirmar com o cliente e no uso da organização (nenhuma tela mostra o último uso da chave
      `live`). A chave `test` pode continuar para homologação.
- [ ] Publicável de produção com as origens de produção; a de homologação que não vai ficar, revogada.
- [ ] Webhooks (se o cliente usa): endpoint cadastrado e teste de entrega verde no console. Webhooks só saem com a
      marca em `active` ou `past_due`.
- [ ] Monitoramento: o painel de uso da organização e os alertas da API valem para todos os tenants; anotar na repo
      interna os jogos e datas de pico que o cliente espera, para a equipe acompanhar o ao vivo nesses dias.
- [ ] Mandar ao cliente o contato de suporte e o que fazer num incidente (página de status em `status.galaxie.works`).

## 7. Primeiros 30 dias

- [ ] Semana 1: revisar com o cliente os erros por código (4xx da integração costumam ser origem, chave ou módulo).
- [ ] Semana 2: uso por rota e por mercado, e se a cota diária e a faixa de capacidade aguentam o pico real (avisos
      de 80% e 100% em Faixas do mês).
- [ ] O que travou a integração vira issue (doc, guia ou produto), sem nome do cliente.
- [ ] Dia 30: revisão formal (uso, cota, erros, pedidos de módulo), registrada na repo interna. Pedido de módulo novo
      volta ao estágio 4 só para aquele módulo.

## Ensaio num tenant de teste

O checklist se ensaia inteiro sem cliente: criar uma organização de teste pela **Nova organização** com um e-mail de
teste da equipe, seguir os estágios 3, 4 e 6 com a chave `test` e um widget numa origem de homologação, e no fim
cancelar a conta na ficha (com motivo "ensaio do onboarding"). O ensaio fica registrado na issue #1836.
