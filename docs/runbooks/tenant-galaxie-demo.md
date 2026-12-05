# Tenant `galaxie` da demo: povoar e renovar

O tenant `galaxie` (console em platform.galaxiesports.com) é a vitrine da Galaxie e vai substituir o `demo-vps`. Ele não
tem cliente real: as Comunidades, os torcedores e as interações vêm de um seed versionado (#1935).

## O que o seed cria

- **32 Comunidades:** 29 clubes (BR 12, AR 6, MX 3, CO 2, PE 2, EC 2, UY 2), mais Brasileirão, Liga Profesional e
  Libertadores, com chat e fotos de membros ligados.
- **Torcedores fictícios:** um adulto por rosto gerado (fotos em `apps/demo/public/demo-seed/`, servidas pela demo em
  `/demo-seed/`), mais menores de 13 a 17 anos. Os menores só leem, curtem, votam e respondem trivia, com metade com o
  responsável autorizado e metade pendente. Nenhum nome ou foto é de pessoa real.
- **Interações:**
  - posts da equipe e dos membros, alguns com foto;
  - comentários e curtidas;
  - 2 enquetes e 2 perguntas de trivia por Comunidade;
  - chat do último jogo e do próximo de cada clube.
- **Moderação:**
  - um conteúdo denunciado por Comunidade de clube: spam, ofensa no chat e dado pessoal;
  - parte dos casos já escondida, com várias denúncias.
- **Bolão:**
  - o bolão da Libertadores, montado a partir das oitavas reais;
  - palpites de cerca de 60% dos adultos.
- **App da Comunidade:**
  - endereço `galaxie.community.galaxiesports.com`;
  - chave publicável própria, só para essa origem;
  - é criado uma vez, se o tenant ainda não tiver o site.

Não há aposta, dinheiro nem patrocínio de bebida no conteúdo. Nada depende dos créditos do Cosmos.

## Rodar

O tenant precisa existir, com o módulo `communities`. Na produção, dentro do contêiner da API, depois do deploy que
trouxe o seed:

```bash
node dist/cli/seed-galaxie.js
```

O `COMMUNITY_APP_DOMAIN` do ambiente decide o endereço do App da Comunidade. Sem ele, o seed não cria o site.

Opções: `--slug` (padrão `galaxie`), `--base AAAA-MM-DD` (padrão `2026-12-05`) e `--assets <origem>` (padrão: o
`SITE_URL` ou `NEXT_PUBLIC_SITE_URL` do ambiente; sem eles, passe a origem https do console).

## Idempotência e renovação

Os ids são UUID v7 determinísticos, e toda inserção usa `on conflict do nothing`.

- **Mesma `--base`:** rodar de novo não muda nada.
- **Validade:** o conteúdo fica nos 21 dias antes da `--base` e sai do ar pela ficha do país, em 90 dias.
- **Renovar:** para manter a vitrine viva, rode com uma `--base` nova. Os torcedores continuam os mesmos, e entra uma
  leva nova de posts, chat e enquetes.
