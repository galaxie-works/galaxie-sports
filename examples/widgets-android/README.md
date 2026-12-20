# App de referência Android: widgets pela página hospedada

App em Kotlin que abre os widgets da Galaxie numa `WebView`, pela página hospedada (`/w/<id>`), e mostra na tela as
ações que eles mandam. É o código do guia "Widgets em TV e apps" das docs, rodando. **O mesmo APK serve para Android TV,
Google TV, Fire TV com Fire OS e celular** (#705, #718). Sem biblioteca além do Android.

- **TV:** menu à esquerda, widget à direita em `display=tv`. As setas andam pelo menu e entram no widget, o OK escolhe, e
  o Voltar sai do widget para o menu (ação `back`) e do menu para fora do app.
- **Celular:** menu em cima, widget em `display=mobile` dentro de uma tela com rolagem. A altura acompanha o conteúdo
  (ação `resized`).

O que copiar para o seu app: [`GalaxieWidgetView.kt`](app/src/main/java/com/galaxiesports/widgets/GalaxieWidgetView.kt).

## Configurar

Crie o `galaxie.properties` nesta pasta (fica fora do git):

```properties
key=gs_pk_live_...
widgets=Jogos do dia=<id do widget>,Onde assistir=<id do widget>
```

A chave é a **publicável** e os ids são os dos widgets salvos no Builder. A chave secreta nunca vai no app. Use
escapes no texto com acento (`Classifica\u00e7\u00e3o`), porque o formato é Latin-1. Também dá para passar na linha de
comando: `-Pgalaxie.key=... -Pgalaxie.widgets=...`. Sem isso, o app abre com o aviso do que falta.

## Gerar e instalar

Com o SDK do Android e o JDK 17 ou mais novo:

```bash
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

O APK de teste aceita `url=http://localhost:<porta>` no `galaxie.properties`, para apontar a um servidor local (com
`adb reverse tcp:<porta> tcp:<porta>`). O de produção só abre HTTPS.

O workflow `widgets-android.yml` gera o APK a cada mudança nesta pasta e o guarda por 30 dias, sem chave. Para uma
demonstração, gere com o seu `galaxie.properties`. Cada execução assina com uma chave de teste nova: antes de instalar um
APK por cima de outro, desinstale com `adb uninstall com.galaxiesports.widgets`.

Depuração por ADB na TV:

- Fire TV: Configurações › Minha Fire TV › Opções do desenvolvedor;
- Android TV e Google TV: Configurações › Sobre › tocar 7 vezes na versão do sistema.

## Fora deste app

- Fire TV com Vega OS não roda APK: use o pacote React Native ([`widgets-native-tv`](../widgets-native-tv)).
- iOS e Apple TV têm app próprio (#718, #725).
