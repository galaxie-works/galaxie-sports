# App de exemplo: widgets nativos na TV

App em React Native (Expo com `react-native-tvos`) que mostra os 9 widgets do `@galaxie/widgets-native`. O menu fica
à esquerda e o widget à direita, e a última ação (jogo, canal, vídeo, calendário) aparece embaixo. Serve para o teste
em aparelho do #722 e para o #728 (Vega OS). Roda também no celular.

Fica fora do workspace do pnpm: não entra no CI nem no `pnpm-lock.yaml` do monorepo.

## Dados

- **Sem chave** (padrão), o app usa os dados de prévia do `@galaxie/widgets` (`createPreviewFetch`), sem rede e com os
  mesmos jogos de exemplo do Builder.
- **Com a API**, crie um `.env` com a chave publicável de um tenant (o de teste é o `galaxie`) e uma origem cadastrada
  nela. Os ids são opcionais e trocam os da prévia por jogos, time e competição do tenant:

  ```bash
  EXPO_PUBLIC_GALAXIE_KEY=gs_pk_...
  EXPO_PUBLIC_GALAXIE_ORIGIN=https://app.exemplo.com
  EXPO_PUBLIC_EVENT_ID=...
  EXPO_PUBLIC_SCHEDULED_EVENT_ID=...
  EXPO_PUBLIC_FINISHED_EVENT_ID=...
  EXPO_PUBLIC_TEAM_ID=...
  EXPO_PUBLIC_COMPETITION_ID=...
  ```

  Só a chave **publicável** vai no app. A secreta nunca.

## Preparar

```bash
cd examples/widgets-native-tv
node scripts/libs.mjs   # gera e empacota os pacotes do monorepo em vendor/
npm install             # o .npmrc liga legacy-peer-deps (veja abaixo)
```

Rode o `libs.mjs` de novo sempre que os pacotes mudarem. Quando o `@galaxie/widgets-native` estiver no npm (#723), o
app passa a usar a versão publicada. O `@galaxie/widgets` continua vindo do monorepo, só por causa dos dados de prévia.

O `react-native-tvos` é publicado com versão de pré-lançamento (`0.88.1-0`). Pelas regras do semver, essa versão não
casa com a peer dependency `react-native >=0.80` do pacote, por isso o `legacy-peer-deps`. Parceiro que usar o
`react-native-tvos` precisa do mesmo ajuste.

## Android TV e Fire TV antigo (Fire OS)

Com o Android Studio e o SDK do Android instalados:

```bash
npm run android:tv      # gera o projeto nativo para TV e instala no emulador ou aparelho ligado
```

Depois que o `@galaxie/widgets-native` estiver no npm (#723), também dá para gerar o APK pela nuvem da Expo
(`npx eas build --profile tv --platform android`), com uma conta Expo, e instalar com `adb install`. Antes disso a
nuvem não funciona: o EAS segue o `.gitignore` e não envia os `.tgz` de `vendor/`. Para ligar a depuração por ADB:
- no Fire TV antigo: Configurações › Minha Fire TV › Opções do desenvolvedor;
- no Android TV: Configurações › Sobre › tocar 7 vezes em "Versão".

O que conferir:
- O controle navega pelo menu e entra em cada widget.
- A borda de foco aparece no item focado.
- O botão Voltar sai do app, porque o app não prende o foco.
- As letras ficam legíveis a 3 metros (preset `tv`).

## Apple TV (#724)

Precisa de um Mac com Xcode: `npm run ios:tv`. Para a Apple TV de verdade, use o TestFlight (#725).

## Fire TV com Vega OS (#728)

O Vega não usa Expo: o app nasce do modelo do SDK do Vega, com React Native 0.83. Para levar este exemplo:
1. Crie o app pelo SDK do Vega e instale `@galaxie/widgets-native` (e o `@galaxie/widgets`, pela prévia).
2. Copie o `App.tsx`. A única troca é o `StatusBar` do Expo, que sai.
3. Rode no simulador do Vega e confira os mesmos itens do Android TV.

A navegação usa o foco espacial padrão (`focusable` e `hasTVPreferredFocus`). O estudo do #727 está no comentário da
issue.
