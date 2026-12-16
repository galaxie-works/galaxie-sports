import { defineMessages } from '../define';

/** Ajustes → Webhooks (só admin): o que está ligado, pausa geral, recusa de texto puro e a cifra dos legados. */
export default defineMessages(
  {
    meta: { title: 'Webhooks · Ajustes' },
    status: {
      title: 'Situação',
      description: 'O que está ligado agora nos webhooks para clientes.',
      workerKek: 'Chave de cifra no worker',
      panelKek: 'Chave de cifra no painel',
      worker: 'Worker de entregas',
      endpoints: 'Webhooks cadastrados',
      queue: 'Fila e DLQ',
      plaintext: 'Segredos sem cifra',
      yes: 'Configurada',
      no: 'Ausente',
      unknown: 'Sem relato',
      alive: 'No ar',
      down: 'Fora do ar',
      neverReported: 'Nunca relatou (versão sem o relato ou fora do ar)',
      lastReport: 'Último relato {when}',
      endpointsValue: '{n} ({active} {active|ativo|ativos})',
      queueValue: '{pending} na fila · {dead} na DLQ',
      overdue: 'a mais antiga está atrasada {duration}',
      noneLeft: 'Nenhum',
      kekHint:
        'A chave de cifra (WEBHOOK_SIGNING_SECRET) é criada no .env da VPS, nunca aqui: no banco ela ficaria ao lado dos segredos que protege. Veja o runbook de webhooks.',
    },
    controls: {
      title: 'Controles',
      description: 'Valem para todos os clientes. O worker aplica em até 15 s.',
      delivery: 'Entregas ligadas',
      deliveryHint:
        'Desligado, nada sai para os clientes: as entregas ficam na fila, sem gastar tentativas, e saem quando religar.',
      reject: 'Recusar segredo sem cifra',
      rejectHint:
        'Endpoint com segredo em texto puro deixa de receber. Só liga quando todos os segredos estiverem cifrados.',
      rejectBlocked: 'Cifre {n|o|os} {n} {n|segredo antigo|segredos antigos} antes de ligar.',
      seal: 'Cifrar segredos antigos',
      sealHint:
        'Cifra os segredos gravados antes da chave e recifra os que usam uma chave antiga. Pode rodar com o worker no ar.',
      sealNoKek: 'O painel precisa da chave de cifra para isto.',
      pending: 'O worker ainda não aplicou esta mudança.',
    },
    toasts: {
      paused: 'Entregas pausadas.',
      resumed: 'Entregas religadas.',
      rejectOn: 'Segredo sem cifra passa a ser recusado.',
      rejectOff: 'Segredo sem cifra volta a ser aceito.',
      sealed: '{n} {n|segredo cifrado|segredos cifrados}.',
      sealedNone: 'Nenhum segredo precisava de cifra.',
      sealFailed:
        '{n} {n|segredo não abriu|segredos não abriram} com a chave atual: veja o runbook (troca da chave).',
    },
    errors: {
      generic: 'Não deu certo. Tente de novo.',
      noKek: 'O painel está sem a chave de cifra (WEBHOOK_SIGNING_SECRET).',
      plaintextLeft: 'Ainda há segredos sem cifra: cifre antes de recusar.',
    },
  },
  {
    en: {
      meta: { title: 'Webhooks · Settings' },
      status: {
        title: 'Status',
        description: 'What is on right now for customer webhooks.',
        workerKek: 'Encryption key in the worker',
        panelKek: 'Encryption key in the panel',
        worker: 'Delivery worker',
        endpoints: 'Registered webhooks',
        queue: 'Queue and DLQ',
        plaintext: 'Unencrypted secrets',
        yes: 'Configured',
        no: 'Missing',
        unknown: 'No report',
        alive: 'Up',
        down: 'Down',
        neverReported: 'Never reported (old version or down)',
        lastReport: 'Last report {when}',
        endpointsValue: '{n} ({active} enabled)',
        queueValue: '{pending} queued · {dead} in DLQ',
        overdue: 'the oldest is {duration} late',
        noneLeft: 'None',
        kekHint:
          'The encryption key (WEBHOOK_SIGNING_SECRET) is created in the VPS .env, never here: in the database it would sit next to the secrets it protects. See the webhooks runbook.',
      },
      controls: {
        title: 'Controls',
        description: 'They apply to every customer. The worker picks them up within 15 s.',
        delivery: 'Deliveries on',
        deliveryHint:
          'When off, nothing goes out to customers: deliveries wait in the queue without using attempts and go out when turned back on.',
        reject: 'Reject unencrypted secrets',
        rejectHint:
          'Endpoints with a plain-text secret stop receiving. Only turn on once every secret is encrypted.',
        rejectBlocked: 'Encrypt the {n} old {n|secret|secrets} before turning this on.',
        seal: 'Encrypt old secrets',
        sealHint:
          'Encrypts secrets saved before the key existed and re-encrypts those using an old key. Safe with the worker running.',
        sealNoKek: 'The panel needs the encryption key for this.',
        pending: 'The worker has not applied this change yet.',
      },
      toasts: {
        paused: 'Deliveries paused.',
        resumed: 'Deliveries back on.',
        rejectOn: 'Unencrypted secrets are now rejected.',
        rejectOff: 'Unencrypted secrets are accepted again.',
        sealed: '{n} {n|secret|secrets} encrypted.',
        sealedNone: 'No secret needed encryption.',
        sealFailed:
          "{n} {n|secret|secrets} didn't open with the current key: see the runbook (key rotation).",
      },
      errors: {
        generic: 'Something went wrong. Try again.',
        noKek: 'The panel has no encryption key (WEBHOOK_SIGNING_SECRET).',
        plaintextLeft: 'Some secrets are still unencrypted: encrypt them first.',
      },
    },
    'es-AR': {
      meta: { title: 'Webhooks · Ajustes' },
      status: {
        title: 'Estado',
        description: 'Lo que está prendido ahora en los webhooks para clientes.',
        workerKek: 'Clave de cifrado en el worker',
        panelKek: 'Clave de cifrado en el panel',
        worker: 'Worker de entregas',
        endpoints: 'Webhooks registrados',
        queue: 'Cola y DLQ',
        plaintext: 'Secretos sin cifrar',
        yes: 'Configurada',
        no: 'Falta',
        unknown: 'Sin reporte',
        alive: 'Activo',
        down: 'Caído',
        neverReported: 'Nunca reportó (versión vieja o caído)',
        lastReport: 'Último reporte {when}',
        endpointsValue: '{n} ({active} {active|activo|activos})',
        queueValue: '{pending} en cola · {dead} en la DLQ',
        overdue: 'la más vieja está atrasada {duration}',
        noneLeft: 'Ninguno',
        kekHint:
          'La clave de cifrado (WEBHOOK_SIGNING_SECRET) se crea en el .env del VPS, nunca aquí: en la base quedaría al lado de los secretos que protege. Mira el runbook de webhooks.',
      },
      controls: {
        title: 'Controles',
        description: 'Valen para todos los clientes. El worker los aplica en hasta 15 s.',
        delivery: 'Entregas prendidas',
        deliveryHint:
          'Apagado, no sale nada a los clientes: las entregas quedan en la cola, sin gastar intentos, y salen al volver a prender.',
        reject: 'Rechazar secretos sin cifrar',
        rejectHint:
          'Un endpoint con secreto en texto plano deja de recibir. Enciéndelo solo cuando todos los secretos estén cifrados.',
        rejectBlocked: 'Cifra {n|el|los} {n} {n|secreto viejo|secretos viejos} antes de encenderlo.',
        seal: 'Cifrar secretos viejos',
        sealHint:
          'Cifra los secretos guardados antes de la clave y vuelve a cifrar los que usan una clave vieja. Se puede correr con el worker activo.',
        sealNoKek: 'El panel necesita la clave de cifrado para esto.',
        pending: 'El worker todavía no aplicó este cambio.',
      },
      toasts: {
        paused: 'Entregas pausadas.',
        resumed: 'Entregas prendidas de nuevo.',
        rejectOn: 'Los secretos sin cifrar pasan a ser rechazados.',
        rejectOff: 'Los secretos sin cifrar vuelven a aceptarse.',
        sealed: '{n} {n|secreto cifrado|secretos cifrados}.',
        sealedNone: 'Ningún secreto necesitaba cifrado.',
        sealFailed:
          '{n} {n|secreto no abrió|secretos no abrieron} con la clave actual: mira el runbook (cambio de clave).',
      },
      errors: {
        generic: 'No salió bien. Prueba de nuevo.',
        noKek: 'El panel no tiene la clave de cifrado (WEBHOOK_SIGNING_SECRET).',
        plaintextLeft: 'Todavía hay secretos sin cifrar: cífralos antes de rechazar.',
      },
    },
  },
);
