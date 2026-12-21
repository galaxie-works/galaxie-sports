# @galaxie/widgets-native

Os widgets da Galaxie Sports em React Native, para celular e TV (Android TV, Fire TV com Vega OS e Apple TV, que não tem
WebView). Épico #693; este pacote nasceu no #720.

## O que vem do web e o que é daqui

- **Do `@galaxie/widgets`, sem cópia** (`@galaxie/widgets/model`): tipos da API, textos em pt, es e en, horários e fusos,
  regras de atualização, cores das zonas da tabela, temas do Builder e opções.
- **Daqui**: o desenho com `View`, `Text` e `Image`; o tema em objeto de estilo (`nativeTheme`), com o preset `tv`
  (letra, espaços e escudos 1,5 vez maiores e a borda de foco do controle remoto); e os dados (`useGalaxieQuery`), que
  pausam o polling com o app em segundo plano (`AppState`), como o web pausa com a aba escondida.

## Uso

```tsx
import { GalaxieNativeProvider } from '@galaxie/widgets-native';

<GalaxieNativeProvider baseUrl="https://app.parceiro.com/api/galaxie" preset="tv" locale="pt-BR">
  {/* widgets (#721) */}
</GalaxieNativeProvider>;
```

`baseUrl` é o servidor do app do parceiro, que injeta a chave secreta, ou a API pública com a chave publicável
(`publishableKey`). A chave secreta nunca vai dentro do app. Com a chave publicável, passe também `origin`: uma origem
cadastrada na lista da chave (ex.: `https://app.clube.com`). O app não tem página, então o widget manda essa origem no
header `Origin`; sem ela, a API recusa a chave (403 `ORIGIN_NOT_ALLOWED`).

### Screen do Builder

`GalaxieScreen` desenha uma Screen publicada no Builder (vários widgets, com colunas e abas), lida em
`GET /v1/screens/{id}`. Passe o jogo, o campeonato ou o time, conforme o contexto da Screen:

```tsx
<GalaxieScreen
  screenId="<id da Screen>"
  eventId="<id do jogo>"
  onEventPress={(event, eventScreenId) => abrirJogo(event.id, eventScreenId)}
  renderFallback={({ kind }) => null}
/>
```

Colunas ficam lado a lado na TV e uma embaixo da outra no celular; abas viram botões focáveis. Bloco sem versão
nativa (chat ao vivo, por exemplo) vai para `renderFallback`; sem ela, o bloco não aparece e a Screen segue com os
outros. O tema da marca da Screen vem em `theme` na resposta (null = o padrão): o app escolhe se passa ao provider.

## Instalação

```bash
npm install @galaxie/widgets-native
```

Pede `react` 19 ou mais novo e `react-native` 0.80 ou mais novo (no Fire TV com Vega OS, o SDK do Vega com React Native
0.83). O núcleo do `@galaxie/widgets` vai embutido no pacote (`dist/vendor`), então não há outra dependência.

Com o `react-native-tvos` (Apple TV e Android TV), que sai com versão de pré-lançamento (ex.: `0.88.1-0`), o npm
recusa a peer dependency pelo semver: instale com `--legacy-peer-deps` (ou `legacy-peer-deps=true` no `.npmrc`). O app
de exemplo para TV está em `examples/widgets-native-tv`.

## Licença

Proprietária, não é código aberto: estar no npm público só facilita a instalação. O uso exige contrato ativo com a
Galaxie Works LLC; sem contrato, só avaliação interna por 30 dias, sem publicar build. Os termos estão no
[LICENSE.md](LICENSE.md) (em inglês, para os parceiros de fora do Brasil). As mudanças de cada versão ficam no
[CHANGELOG.md](CHANGELOG.md).

## Publicar uma versão

1. Atualize a `version` do `package.json` e a seção da versão no `CHANGELOG.md`.
2. `pnpm --filter @galaxie/widgets-native build && pnpm --filter @galaxie/widgets-native pack:check`: o pack:check
   recusa o pacote com `private`, com dependência de runtime, com import de pacote `@galaxie/` ou com arquivo fora da
   lista (dist, LICENSE.md, CHANGELOG.md, README.md).
3. `pnpm --filter @galaxie/widgets-native publish` com a conta da organização `@galaxie` no npm. Use o pnpm, não o
   npm: ele troca o `workspace:*` das devDependencies pela versão. O `prepublishOnly` repete o build e o pack:check.
   Sem `provenance`: o npm só gera a procedência para repositório público, e este é privado.

## Testes

`pnpm --filter @galaxie/widgets-native test`: o Vitest desenha os componentes com o `react-native-web` no happy-dom,
sem Metro nem aparelho. O teste em celular e em Android TV fica no app de exemplo (#723).
