# App de smart TV da Samsung (Tizen) — #711

Casca hospedada: o `config.xml` abre `https://smarttv.galaxiesports.com/` (`tizen:content`), que é a página `/tv` do site
(#710). Mudança de tela ou de widget sai no deploy do site, sem nova versão na loja. O `index.html` só entra quando a
TV abre o pacote sem rede.

- **Voltar**: a tecla 10009 chega à página e os widgets tratam (`isBackKey`, #698). Na tela inicial a página chama
  `tizen.application.getCurrentApplication().exit()` quando a TV expõe o objeto `tizen` à página hospedada; numa TV
  que não expõe, Voltar fica na tela inicial e o botão Exit do controle fecha o app.
- **Teclas extras** (cores, mídia): não usadas na primeira versão; o privilégio `tv.inputdevice` já está no manifesto.

## Gerar o pacote

O CI (`.github/workflows/smarttv-pacotes.yml`) gera `GalaxieSports-tizen-sem-assinatura.wgt`. Para instalar na TV ou no
emulador ele precisa ser assinado:

1. Tizen Studio com a extensão **Samsung TV** e o **Certificate Manager**.
2. Criar o perfil de certificado Samsung (autor + distribuidor) com a conta Samsung da Galaxie.
3. `tizen package -t wgt -s <perfil> -- examples/smarttv-tizen`.
4. Emulador: **Tizen Emulator Manager** → TV → iniciar; `tizen install -n GalaxieSports.wgt -t <emulador>`.
5. TV real: modo desenvolvedor (Apps → 1 2 3 4 5 → IP do PC), conectar pelo **Device Manager** e instalar.

## Antes da loja (Seller Office)

- A Samsung trata app hospedado como caso à parte: confirmar no envio que a conta pode publicar app hospedado.
- O `tizen:application id` acima é de desenvolvimento; o definitivo vem do Seller Office.
- Ícone 512×423 (`icon.png`), gerado do símbolo da marca.
