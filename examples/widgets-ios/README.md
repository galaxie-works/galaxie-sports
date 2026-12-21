# App de referência iOS (Swift, WKWebView) — #717

App SwiftUI que mostra os widgets pela **página hospedada** (`/w/<id>?display=mobile&navigation=app`) num `WKWebView`,
dentro de uma tela com rolagem. É o código do guia "Widgets em TVs e apps", seção iOS, compilado e testado no CI
(`.github/workflows/widgets-ios.yml`, simulador do iPhone).

- **`GalaxieWidgetView.swift`**: a view para copiar para o seu app.
  - As ações chegam por um script message handler chamado `galaxie`. Só vale a mensagem do quadro principal e da
    origem da plataforma, com `source: "galaxie-sports"`. O handler fica num proxy fraco: o
    `WKUserContentController` segura o handler, e sem o proxy a view nunca sairia da memória.
  - `resized` traz a altura em pontos, a unidade das constraints: a view ajusta `intrinsicContentSize` e avisa
    `onHeightChange`.
  - Só a página da Galaxie abre no WebView; link de fora vai para o Safari (`openOutside`).
  - 404 (id errado, widget arquivado) e falta de rede chegam em `onLoadError`. Se o sistema matar o processo da
    página por falta de memória, ela abre de novo.
- **`App.swift`**: lista de widgets e a tela com texto antes e depois do widget, para ver a altura automática.
- **`Galaxie.plist`**: endereço, chave publicável e widgets. O padrão aponta para o ambiente de teste local
  (`http://localhost:3500`, chave de teste); no seu app, use `https://platform.galaxiesports.com`, a sua chave
  publicável e os ids dos widgets salvos no Builder.

## Gerar e rodar

Precisa de um Mac com Xcode 16 e do [XcodeGen](https://github.com/yonaskolb/XcodeGen) (o `.xcodeproj` não fica no git):

```bash
brew install xcodegen
cd examples/widgets-ios
xcodegen generate
open GalaxieWidgets.xcodeproj           # ou: xcodebuild test -scheme GalaxieWidgets -destination 'platform=iOS Simulator,name=iPhone 16'
```

Os testes (`GalaxieWidgetsTests`) rodam no WebKit de verdade: uma página na origem da plataforma manda as ações pelo
`window.webkit.messageHandlers.galaxie`, como a página hospedada faz, e conferem a ação, a altura, a mensagem
ignorada de outra fonte, a página de outra origem que não abre no WebView, o link de fora e a view saindo da memória.

A Apple TV (tvOS) não tem WebView: use o pacote React Native (`@galaxie/widgets-native`).
