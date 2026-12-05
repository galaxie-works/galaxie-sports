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

## Testes

`pnpm --filter @galaxie/widgets-native test`: o Vitest desenha os componentes com o `react-native-web` no happy-dom,
sem Metro nem aparelho. O teste em celular e em Android TV fica no app de exemplo (#723).
