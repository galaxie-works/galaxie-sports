import { defineMessages } from '../define';

/**
 * Portal do cliente, aba "Minha lista de canais" (`/client/channels`): envio da lista (M3U ou nomes),
 * revisão do casamento com os direitos de transmissão, correção e confirmação.
 */
export default defineMessages(
  {
    meta: { title: 'Minha lista de canais' },
    title: 'Minha lista de canais',
    upload: {
      title: 'Enviar a lista de canais',
      replaceTitle: 'Substituir a lista',
      description:
        'Mande os nomes dos canais: um arquivo M3U, um CSV ou um nome por linha. Com o id (tvg-id) e o número (tvg-chno) do canal na sua operadora, a API devolve os dois no onde assistir e o seu app sintoniza direto. Não envie a programação do EPG: ela é licenciada pelo seu fornecedor e não precisamos dela.',
      privacy:
        'As URLs de stream do M3U são cortadas no seu navegador; guardamos o nome, o grupo, o id e o número do canal.',
      csvHint:
        'CSV: a 1ª linha é o cabeçalho, com as colunas nome, id, numero e grupo (só o nome é obrigatório).',
      file: 'Arquivo M3U ou CSV',
      paste: 'Colar nomes',
      fileLabel: 'Arquivo (.m3u, .m3u8, .csv ou .txt)',
      fileChosen: '{name} · {count} {count|linha|linhas} com nome',
      pasteLabel: 'Um canal por linha',
      pastePlaceholder: 'BR: |SP| GLOBO HD\nARG: FOX SPORTS HD\nESPN HD',
      country: 'País dos canais sem país no nome',
      countryHint: 'Use quando a lista inteira é de um país só e os nomes não trazem prefixo (BR:, ARG:…).',
      countryAuto: 'Detectar pelo nome',
      submit: 'Enviar e casar',
      sent: 'Lista recebida e casada com os direitos.',
      duplicates: { one: '{count} nome repetido ignorado.', other: '{count} nomes repetidos ignorados.' },
      truncated: {
        one: '{count} canal acima do limite ficou de fora.',
        other: '{count} canais acima do limite ficaram de fora.',
      },
    },
    summary: {
      title: 'Casamento com os direitos',
      description:
        'Cada emissora com direitos nos seus mercados e os canais da sua lista que a levam. Praças e afiliadas entram todas: a geolocalização é sua.',
      channels: { one: '{count} canal na lista', other: '{count} canais na lista' },
      processedAt: 'Casada em {date}',
      confirmedAt: 'Confirmada em {date}',
      status: { review: 'Em revisão', confirmed: 'Confirmada' },
      ai: {
        not_needed: 'Sem sobras para a IA',
        pending: 'IA vai conferir as sobras',
        done: 'IA conferiu as sobras',
        failed: 'IA não conferiu (tenta de novo)',
      },
      aiPending:
        'O código já casou o que o dicionário de emissoras reconhece. A IA ainda vai conferir as sobras; você pode confirmar agora e, se ela achar algo, a lista volta para revisão.',
      reprocess: 'Reprocessar',
      reprocessed: 'Lista reprocessada com o dicionário atual.',
      confirm: 'Confirmar casamento',
      confirmed: 'Casamento confirmado: a API já traz os seus canais no onde assistir.',
      confirmedNote:
        'A API traz em client_channels os canais da última confirmação. Mudanças só entram quando você confirmar de novo.',
    },
    kinds: {
      exact: 'Exato',
      generic_feed: 'Feed genérico',
      name_mismatch: 'Nome divergente',
      not_in_list: 'Sem canal na lista',
    },
    kindHints: {
      exact: 'O canal é a emissora no país (qualquer praça).',
      generic_feed: 'Sinal pan-regional ou de outro país, sem o feed do país na sua lista.',
      name_mismatch: 'Mesma marca com sufixo diferente: confira se é o mesmo sinal.',
      not_in_list: 'Nenhum canal da sua lista leva esta emissora.',
    },
    origin: { code: 'Dicionário', ai: 'IA (validada)', client: 'Sua correção' },
    notes: {
      client_fixed: 'Corrigido por você.',
      client_no_channel: 'Sem canal na lista, pela sua correção.',
      suffix_mismatch: 'Mesma marca com sufixo diferente ({suffixes}): confirme se é o sinal de {name}.',
      validator_rejected: 'Recusado pelo validador da IA ({reason}).',
      ai_name_mismatch: 'Nome diferente (IA).',
    },
    table: {
      broadcaster: 'Emissora',
      match: 'Casamento',
      channels: 'Canais da sua lista',
      actions: 'Ações',
      streaming: 'Streaming',
      empty: 'Nenhuma emissora deste país casou com a sua lista.',
      showAll: { one: 'Mostrar {count} emissora sem canal', other: 'Mostrar as {count} emissoras sem canal' },
      hideEmpty: 'Esconder as emissoras sem canal',
    },
    unmatched: {
      title: { one: '{count} canal da lista sem emissora', other: '{count} canais da lista sem emissora' },
      description:
        'Canais que não casaram com nenhuma emissora dos seus mercados (VOD, canais sem esporte ou fora do dicionário). Não aparecem no onde assistir.',
      vod: 'VOD',
    },
    correct: {
      trigger: 'Corrigir',
      title: 'Canais de {name} ({country})',
      description: 'Marque os canais da sua lista que levam esta emissora. Todas as praças podem entrar.',
      search: 'Buscar na sua lista',
      empty: 'Nenhum canal com esse nome.',
      selected: { one: '{count} canal marcado', other: '{count} canais marcados' },
      save: 'Salvar correção',
      none: 'Nenhum canal',
      undo: 'Desfazer correção',
      saved: 'Correção salva. Confirme o casamento para a API usar.',
    },
    empty: {
      title: 'Nenhuma lista enviada',
      description: 'Envie a lista de canais para ver em quais deles cada jogo passa.',
    },
    errors: {
      forbidden: 'Sem acesso ao painel do cliente.',
      noTenant: 'Nenhum tenant ligado ao seu usuário.',
      empty: 'Nenhum nome de canal na lista.',
      tooLarge: 'Lista acima de {max}.',
      csvHeader: 'CSV sem cabeçalho: a 1ª linha precisa da coluna nome e da coluna id, numero ou grupo.',
      country: 'País fora do onde assistir.',
      noList: 'Envie a lista de canais primeiro.',
      notFound: 'Emissora fora dos seus mercados.',
      generic: 'Não foi possível salvar. Tente de novo.',
    },
  },
  {
    en: {
      meta: { title: 'My channel list' },
      title: 'My channel list',
      upload: {
        title: 'Send your channel list',
        replaceTitle: 'Replace the list',
        description:
          'Send the channel names: an M3U file, a CSV or one name per line. With the channel ID (tvg-id) and number (tvg-chno) in your operator, the API returns both in where to watch and your app tunes in directly. Do not send the EPG programmes: they are licensed by your provider and we do not need them.',
        privacy:
          'The M3U stream URLs are cut in your browser; we keep the channel name, group, ID and number.',
        csvHint:
          'CSV: the first row is the header, with the columns name, id, number and group (only name is required).',
        file: 'M3U or CSV file',
        paste: 'Paste names',
        fileLabel: 'File (.m3u, .m3u8, .csv or .txt)',
        fileChosen: '{name} · {count} {count|line|lines} with a name',
        pasteLabel: 'One channel per line',
        pastePlaceholder: 'BR: |SP| GLOBO HD\nARG: FOX SPORTS HD\nESPN HD',
        country: 'Country of channels with no country in the name',
        countryHint: 'Use it when the whole list is from one country and names have no prefix (BR:, ARG:…).',
        countryAuto: 'Detect from the name',
        submit: 'Send and match',
        sent: 'List received and matched with the rights.',
        duplicates: { one: '{count} repeated name ignored.', other: '{count} repeated names ignored.' },
        truncated: {
          one: '{count} channel over the limit was left out.',
          other: '{count} channels over the limit were left out.',
        },
      },
      summary: {
        title: 'Match with the rights',
        description:
          'Each broadcaster with rights in your markets and the channels of your list that carry it. All local stations count: geolocation is yours.',
        channels: { one: '{count} channel in the list', other: '{count} channels in the list' },
        processedAt: 'Matched on {date}',
        confirmedAt: 'Confirmed on {date}',
        status: { review: 'In review', confirmed: 'Confirmed' },
        ai: {
          not_needed: 'No leftovers for the AI',
          pending: 'AI will check the leftovers',
          done: 'AI checked the leftovers',
          failed: 'AI did not check (will retry)',
        },
        aiPending:
          'The code already matched what the broadcaster dictionary knows. The AI will still check the leftovers; you can confirm now and, if it finds something, the list goes back to review.',
        reprocess: 'Reprocess',
        reprocessed: 'List reprocessed with the current dictionary.',
        confirm: 'Confirm match',
        confirmed: 'Match confirmed: the API now returns your channels in where to watch.',
        confirmedNote:
          'The API returns the channels of the last confirmation in client_channels. Changes only go in when you confirm again.',
      },
      kinds: {
        exact: 'Exact',
        generic_feed: 'Generic feed',
        name_mismatch: 'Different name',
        not_in_list: 'No channel in the list',
      },
      kindHints: {
        exact: 'The channel is the broadcaster in the country (any local station).',
        generic_feed: 'Pan-regional or another country’s feed, with no country feed in your list.',
        name_mismatch: 'Same brand with a different suffix: check it is the same signal.',
        not_in_list: 'No channel in your list carries this broadcaster.',
      },
      origin: { code: 'Dictionary', ai: 'AI (validated)', client: 'Your fix' },
      notes: {
        client_fixed: 'Fixed by you.',
        client_no_channel: 'No channel in the list, by your fix.',
        suffix_mismatch: 'Same brand with a different suffix ({suffixes}): check it is the {name} signal.',
        validator_rejected: 'Rejected by the AI validator ({reason}).',
        ai_name_mismatch: 'Different name (AI).',
      },
      table: {
        broadcaster: 'Broadcaster',
        match: 'Match',
        channels: 'Channels in your list',
        actions: 'Actions',
        streaming: 'Streaming',
        empty: 'No broadcaster of this country matched your list.',
        showAll: {
          one: 'Show {count} broadcaster with no channel',
          other: 'Show the {count} broadcasters with no channel',
        },
        hideEmpty: 'Hide broadcasters with no channel',
      },
      unmatched: {
        title: {
          one: '{count} channel in the list with no broadcaster',
          other: '{count} channels in the list with no broadcaster',
        },
        description:
          'Channels that matched no broadcaster of your markets (VOD, non-sports channels or outside the dictionary). They do not show in where to watch.',
        vod: 'VOD',
      },
      correct: {
        trigger: 'Fix',
        title: 'Channels of {name} ({country})',
        description:
          'Tick the channels of your list that carry this broadcaster. All local stations can go in.',
        search: 'Search your list',
        empty: 'No channel with that name.',
        selected: { one: '{count} channel ticked', other: '{count} channels ticked' },
        save: 'Save fix',
        none: 'No channel',
        undo: 'Undo fix',
        saved: 'Fix saved. Confirm the match for the API to use it.',
      },
      empty: {
        title: 'No list sent',
        description: 'Send your channel list to see on which of them each match airs.',
      },
      errors: {
        forbidden: 'No access to the client panel.',
        noTenant: 'No tenant linked to your user.',
        empty: 'No channel name in the list.',
        tooLarge: 'List over {max}.',
        csvHeader:
          'CSV without a header row: the first row needs a name column and an id, number or group column.',
        country: 'Country outside where to watch.',
        noList: 'Send the channel list first.',
        notFound: 'Broadcaster outside your markets.',
        generic: 'Could not save. Try again.',
      },
    },
    'es-AR': {
      meta: { title: 'Mi lista de canales' },
      title: 'Mi lista de canales',
      upload: {
        title: 'Enviar la lista de canales',
        replaceTitle: 'Reemplazar la lista',
        description:
          'Mandá los nombres de los canales: un archivo M3U, un CSV o un nombre por línea. Con el id (tvg-id) y el número (tvg-chno) del canal en tu operadora, la API devuelve los dos en dónde ver y tu app sintoniza directo. No envíes la programación del EPG: la licencia tu proveedor y no la necesitamos.',
        privacy:
          'Las URLs de stream del M3U se cortan en tu navegador; guardamos el nombre, el grupo, el id y el número del canal.',
        csvHint:
          'CSV: la 1ª fila es el encabezado, con las columnas nombre, id, numero y grupo (solo el nombre es obligatorio).',
        file: 'Archivo M3U o CSV',
        paste: 'Pegar nombres',
        fileLabel: 'Archivo (.m3u, .m3u8, .csv o .txt)',
        fileChosen: '{name} · {count} {count|línea|líneas} con nombre',
        pasteLabel: 'Un canal por línea',
        pastePlaceholder: 'BR: |SP| GLOBO HD\nARG: FOX SPORTS HD\nESPN HD',
        country: 'País de los canales sin país en el nombre',
        countryHint:
          'Usalo cuando toda la lista es de un solo país y los nombres no traen prefijo (BR:, ARG:…).',
        countryAuto: 'Detectar por el nombre',
        submit: 'Enviar y cruzar',
        sent: 'Lista recibida y cruzada con los derechos.',
        duplicates: {
          one: '{count} nombre repetido ignorado.',
          other: '{count} nombres repetidos ignorados.',
        },
        truncated: {
          one: '{count} canal por encima del límite quedó afuera.',
          other: '{count} canales por encima del límite quedaron afuera.',
        },
      },
      summary: {
        title: 'Cruce con los derechos',
        description:
          'Cada señal con derechos en tus mercados y los canales de tu lista que la llevan. Entran todas las plazas y afiliadas: la geolocalización es tuya.',
        channels: { one: '{count} canal en la lista', other: '{count} canales en la lista' },
        processedAt: 'Cruzada el {date}',
        confirmedAt: 'Confirmada el {date}',
        status: { review: 'En revisión', confirmed: 'Confirmada' },
        ai: {
          not_needed: 'Nada sobra para la IA',
          pending: 'La IA va a revisar lo que sobra',
          done: 'La IA revisó lo que sobra',
          failed: 'La IA no revisó (reintenta)',
        },
        aiPending:
          'El código ya cruzó lo que reconoce el diccionario de señales. La IA todavía va a revisar lo que sobra; podés confirmar ahora y, si encuentra algo, la lista vuelve a revisión.',
        reprocess: 'Reprocesar',
        reprocessed: 'Lista reprocesada con el diccionario actual.',
        confirm: 'Confirmar cruce',
        confirmed: 'Cruce confirmado: la API ya trae tus canales en dónde ver.',
        confirmedNote:
          'La API trae en client_channels los canales de la última confirmación. Los cambios entran recién cuando confirmes de nuevo.',
      },
      kinds: {
        exact: 'Exacto',
        generic_feed: 'Feed genérico',
        name_mismatch: 'Nombre distinto',
        not_in_list: 'Sin canal en la lista',
      },
      kindHints: {
        exact: 'El canal es la señal en el país (cualquier plaza).',
        generic_feed: 'Señal panregional o de otro país, sin el feed del país en tu lista.',
        name_mismatch: 'Misma marca con otro sufijo: revisá que sea la misma señal.',
        not_in_list: 'Ningún canal de tu lista lleva esta señal.',
      },
      origin: { code: 'Diccionario', ai: 'IA (validada)', client: 'Tu corrección' },
      notes: {
        client_fixed: 'Corregido por ti.',
        client_no_channel: 'Sin canal en la lista, por tu corrección.',
        suffix_mismatch: 'Misma marca con sufijo diferente ({suffixes}): confirma que es la señal de {name}.',
        validator_rejected: 'Rechazado por el validador de la IA ({reason}).',
        ai_name_mismatch: 'Nombre diferente (IA).',
      },
      table: {
        broadcaster: 'Señal',
        match: 'Cruce',
        channels: 'Canales de tu lista',
        actions: 'Acciones',
        streaming: 'Streaming',
        empty: 'Ninguna señal de este país cruzó con tu lista.',
        showAll: { one: 'Mostrar {count} señal sin canal', other: 'Mostrar las {count} señales sin canal' },
        hideEmpty: 'Ocultar las señales sin canal',
      },
      unmatched: {
        title: { one: '{count} canal de la lista sin señal', other: '{count} canales de la lista sin señal' },
        description:
          'Canales que no cruzaron con ninguna señal de tus mercados (VOD, canales sin deportes o fuera del diccionario). No aparecen en dónde ver.',
        vod: 'VOD',
      },
      correct: {
        trigger: 'Corregir',
        title: 'Canales de {name} ({country})',
        description: 'Marcá los canales de tu lista que llevan esta señal. Pueden entrar todas las plazas.',
        search: 'Buscar en tu lista',
        empty: 'Ningún canal con ese nombre.',
        selected: { one: '{count} canal marcado', other: '{count} canales marcados' },
        save: 'Guardar corrección',
        none: 'Ningún canal',
        undo: 'Deshacer corrección',
        saved: 'Corrección guardada. Confirmá el cruce para que la API la use.',
      },
      empty: {
        title: 'Ninguna lista enviada',
        description: 'Enviá la lista de canales para ver en cuáles pasa cada partido.',
      },
      errors: {
        forbidden: 'Sin acceso al panel del cliente.',
        noTenant: 'Ningún tenant vinculado a tu usuario.',
        empty: 'Ningún nombre de canal en la lista.',
        tooLarge: 'Lista por encima de {max}.',
        csvHeader:
          'CSV sin encabezado: la 1ª fila necesita la columna nombre y la columna id, numero o grupo.',
        country: 'País fuera de dónde ver.',
        noList: 'Enviá primero la lista de canales.',
        notFound: 'Señal fuera de tus mercados.',
        generic: 'No se pudo guardar. Probá de nuevo.',
      },
    },
  },
);
