# App de smart TV da LG (webOS) — #712

Casca hospedada no modelo da LG ("hosted web app"): o `index.html` redireciona para
`https://smarttv.galaxiesports.com/`, que é a página `/tv` do site (#710). Mudança de tela ou de widget sai no deploy
do site, sem nova versão na loja.

- **Voltar**: a tecla 461 chega à página e os widgets tratam (`isBackKey`, #698); `disableBackHistoryAPI` impede o
  sistema de voltar o histórico por conta própria. Na tela inicial a página chama `webOS.platformBack()`.
- Ícones 80×80 (`icon.png`) e 130×130 (`largeIcon.png`), fundo de abertura 1920×1080 (`splash.png`).

## Gerar e instalar

```bash
npx -p @webos-tools/cli@3.2.6 ares-package examples/smarttv-webos -o dist
npx -p @webos-tools/cli@3.2.6 ares-setup-device            # emulador (webOS TV Emulator) ou TV em modo desenvolvedor
npx -p @webos-tools/cli@3.2.6 ares-install -d <aparelho> dist/com.galaxiesports.smarttv_0.1.0_all.ipk
npx -p @webos-tools/cli@3.2.6 ares-launch -d <aparelho> com.galaxiesports.smarttv
```

O CI (`.github/workflows/smarttv-pacotes.yml`) gera o mesmo `.ipk` a cada mudança na casca.

TV real: instalar o app **Developer Mode** da LG Content Store e entrar com a conta de desenvolvedor da LG.
