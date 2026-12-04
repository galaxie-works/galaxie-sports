import { defineMessages } from '../define';

/**
 * Página do responsável legal (#1108, épico #1103): o link que o e-mail manda (decide uma vez e depois serve para revogar, #1112). Pública e sem sessão.
 * Texto ainda sem o aval do advogado (versão `2026-12-rascunho-1` na API): a revisão por país fica no #1113 e nada vai
 * para produção antes do #1114. Linguagem simples: quem lê é o pai, a mãe ou o responsável, não o cliente.
 */
export default defineMessages(
  {
    meta: { title: 'Autorização do responsável' },
    loading: 'Carregando o pedido…',
    invalid: {
      title: 'Este link não vale mais',
      body: 'Ele já foi usado, venceu (os links valem 7 dias) ou foi trocado por um pedido mais novo. Se você é o responsável, peça ao adolescente para enviar o pedido de novo.',
    },
    title: 'Pedido de autorização',
    intro:
      '{client} pede a sua autorização para que um adolescente sob a sua responsabilidade participe dos recursos de torcida. A lei do país pede essa autorização para a idade dele.',
    canTitle: 'O que você pode autorizar',
    canHint: 'Marque só o que quiser liberar. Ler é a base: sem ele, nada vale.',
    features: {
      read: {
        label: 'Ler e reagir',
        hint: 'Ver os jogos, as salas e as comunidades e reagir com figurinhas.',
      },
      predict: { label: 'Dar palpites', hint: 'Palpitar no resultado e nos lances, sem dinheiro.' },
      earnPoints: { label: 'Ganhar pontos', hint: 'Somar pontos e conquistas pela participação.' },
      ranking: {
        label: 'Aparecer no ranking',
        hint: 'Mostrar o apelido no ranking para os outros torcedores.',
      },
    },
    cannotTitle: 'O que ele nunca poderá fazer antes dos 18 anos',
    cannot:
      'Escrever texto livre, conversar em privado, comprar, resgatar prêmios ou receber publicidade. Essas regras não dependem da sua autorização.',
    dataTitle: 'O que fica guardado',
    data: 'A faixa de idade (nunca a data de nascimento), esta autorização com a data, os recursos que você marcou, a versão deste texto e um código gerado a partir do seu e-mail. O seu e-mail em si não fica guardado.',
    retention:
      'A prova da autorização fica guardada enquanto ela valer e pelo prazo legal depois, só para demonstrar que ela existiu.',
    revoke:
      'Você pode revogar quando quiser pelo mesmo link do e-mail, ou falando com {client}. A revogação vale em até 1 minuto.',
    declarationTitle: 'Sua declaração',
    legalGuardian: 'Declaro que sou o responsável legal por este adolescente.',
    adult: 'Declaro que tenho 18 anos ou mais.',
    estimated:
      'Neste país, a lei pede que o responsável confirme a idade por uma estimativa facial antes de autorizar, e esse passo não está disponível para este pedido. Você pode não autorizar agora; o adolescente pode pedir a {client} outro caminho.',
    verify: {
      title: 'Confirme a sua idade',
      notice:
        'Neste país, a lei pede que o responsável confirme ter 18 anos ou mais antes de autorizar. A confirmação é uma estimativa de idade pelo rosto, com prova de vida, feita pelo nosso fornecedor (Didit). Se a estimativa ficar em dúvida, ele pode pedir um documento. Nenhuma imagem, documento ou data de nascimento fica guardada: guardamos só que a idade foi confirmada.',
      consent: 'Concordo com o uso do meu rosto só para estimar a minha idade.',
      consentRequired: 'Marque a concordância para continuar.',
      button: 'Confirmar minha idade',
      opening: 'Abrindo…',
      waiting: 'Recebendo a confirmação da sua idade…',
      failed:
        'Não deu para confirmar a sua idade. Você pode tentar de novo (até 3 vezes por pedido) ou não autorizar.',
      done: 'Idade confirmada. Agora escolha o que autorizar.',
    },
    grant: 'Autorizar o que marquei',
    deny: 'Não autorizar',
    sending: 'Enviando…',
    expires: 'Este link vale até {date}.',
    version: 'Versão do texto: {version}',
    granted: {
      title: 'Autorização registrada',
      body: 'Obrigado. O adolescente já pode usar os recursos que você marcou.',
    },
    manage: {
      title: 'Autorização em vigor',
      intro: 'Você autorizou {client} em {date}. Ajuste o que o adolescente pode fazer:',
      summaryTitle: 'Resumo da atividade',
      summaryHint: 'Só números: você não vê mensagens, o que foi denunciado nem quem denunciou.',
      points: 'Pontos',
      achievements: 'Conquistas',
      predictions: 'Palpites nos últimos 7 dias',
      reportsReceived: 'Denúncias recebidas nos últimos 30 dias',
      reportsMade: 'Denúncias feitas nos últimos 30 dias',
      sanctions: 'Restrições de moderação valendo agora',
      usedToday: 'Minutos de uso hoje',
      onlyAuthorized:
        'Aqui você liga e desliga o que já autorizou. Para liberar outra coisa, o adolescente pede uma autorização nova.',
      dailyLabel: 'Tempo de uso por dia',
      dailyHint:
        'Ao chegar no limite, ele só lê até o dia seguinte. Os palpites já enviados continuam valendo.',
      minutes: '{count} minutos',
      hours: '{count} h',
      noLimit: 'Sem limite',
      save: 'Salvar ajustes',
      saved: 'Ajustes salvos. Valem em até 1 minuto.',
      body: 'Revogar tira esses recursos do adolescente em até 1 minuto. Ele pode pedir a sua autorização de novo depois.',
      confirm: 'Sim, revogar',
      cancel: 'Voltar',
      button: 'Revogar a autorização',
      sending: 'Revogando…',
    },
    revoked: {
      title: 'Autorização revogada',
      body: 'Pronto. O adolescente perde os recursos que você tinha autorizado em até 1 minuto. A revogação fica registrada como prova.',
    },
    denied: {
      title: 'Pedido não autorizado',
      body: 'O adolescente verá apenas que o pedido não foi autorizado, sem o motivo. Ele só poderá pedir de novo daqui a 30 dias.',
    },
    errors: {
      declaration: 'Marque as duas declarações para autorizar.',
      features: 'Marque ao menos "Ler e reagir".',
      textChanged: 'O texto desta página mudou. Recarregue para ler a versão nova.',
      verification: 'Neste país, autorizar exige a estimativa de idade do responsável.',
      rateLimited: 'Muitas tentativas. Espere um minuto e tente de novo.',
      generic: 'Não foi possível registrar agora. Tente de novo em instantes.',
    },
  },
  {
    en: {
      meta: { title: 'Parental consent' },
      loading: 'Loading the request…',
      invalid: {
        title: 'This link is no longer valid',
        body: 'It was already used, expired (links last 7 days) or was replaced by a newer request. If you are the parent or guardian, ask the teen to send the request again.',
      },
      title: 'Permission request',
      intro:
        '{client} is asking for your permission for a teenager in your care to join its fan features. The law of their country requires this permission at their age.',
      canTitle: 'What you can allow',
      canHint: 'Tick only what you want to allow. Reading is the basis: without it, nothing applies.',
      features: {
        read: {
          label: 'Read and react',
          hint: 'See matches, rooms and communities and react with stickers.',
        },
        predict: { label: 'Make predictions', hint: 'Predict results and plays, with no money involved.' },
        earnPoints: { label: 'Earn points', hint: 'Collect points and achievements for taking part.' },
        ranking: {
          label: 'Appear in the leaderboard',
          hint: 'Show their nickname in the leaderboard to other fans.',
        },
      },
      cannotTitle: 'What they can never do before turning 18',
      cannot:
        'Write free text, chat privately, buy, redeem prizes or receive advertising. These rules do not depend on your permission.',
      dataTitle: 'What is kept',
      data: 'The age band (never the date of birth), this permission with its date, the features you ticked, the version of this text and a code derived from your email. Your email itself is not stored.',
      retention:
        'The record of this permission is kept while it is valid and for the legal period afterwards, only to show that it existed.',
      revoke:
        'You can withdraw it at any time through the same link in the email, or by contacting {client}. Withdrawal takes effect within 1 minute.',
      declarationTitle: 'Your declaration',
      legalGuardian: 'I declare that I am the parent or legal guardian of this teenager.',
      adult: 'I declare that I am 18 or older.',
      estimated:
        'In this country the law requires the parent or guardian to confirm their age with a facial age estimate before giving permission, and that step is not available for this request. You can refuse now; the teen can ask {client} for another way.',
      verify: {
        title: 'Confirm your age',
        notice:
          'In this country the law requires the parent or guardian to confirm they are 18 or older before giving permission. This is done with a facial age estimate, with a liveness check, run by our provider (Didit). If the estimate is unclear, it may ask for an ID document. No image, document or date of birth is kept: we only keep that your age was confirmed.',
        consent: 'I agree to the use of my face only to estimate my age.',
        consentRequired: 'Tick the agreement to continue.',
        button: 'Confirm my age',
        opening: 'Opening…',
        waiting: 'Receiving your age confirmation…',
        failed: 'We could not confirm your age. You can try again (up to 3 times per request) or refuse.',
        done: 'Age confirmed. Now choose what to allow.',
      },
      grant: 'Allow what I ticked',
      deny: 'Do not allow',
      sending: 'Sending…',
      expires: 'This link is valid until {date}.',
      version: 'Text version: {version}',
      granted: {
        title: 'Permission recorded',
        body: 'Thank you. The teen can now use the features you ticked.',
      },
      manage: {
        title: 'Permission in effect',
        intro: 'You gave {client} permission on {date}. Adjust what the teen can do:',
        summaryTitle: 'Activity summary',
        summaryHint: 'Numbers only: you do not see messages, what was reported or who reported it.',
        points: 'Points',
        achievements: 'Achievements',
        predictions: 'Predictions in the last 7 days',
        reportsReceived: 'Reports received in the last 30 days',
        reportsMade: 'Reports made in the last 30 days',
        sanctions: 'Moderation restrictions in force now',
        usedToday: 'Minutes used today',
        onlyAuthorized:
          'Here you turn on and off what you already authorized. To allow something else, the teen asks for a new authorization.',
        dailyLabel: 'Daily usage time',
        dailyHint:
          'Once the limit is reached, they can only read until the next day. Predictions already sent still count.',
        minutes: '{count} minutes',
        hours: '{count} h',
        noLimit: 'No limit',
        save: 'Save changes',
        saved: 'Changes saved. They take effect within 1 minute.',
        body: 'Withdrawing removes these features from the teen within 1 minute. They can ask for your permission again later.',
        confirm: 'Yes, withdraw',
        cancel: 'Back',
        button: 'Withdraw permission',
        sending: 'Withdrawing…',
      },
      revoked: {
        title: 'Permission withdrawn',
        body: 'Done. The teen loses the features you had allowed within 1 minute. The withdrawal is kept on record as proof.',
      },
      denied: {
        title: 'Request not allowed',
        body: 'The teen will only see that the request was not allowed, without the reason. They can only ask again in 30 days.',
      },
      errors: {
        declaration: 'Tick both declarations to give permission.',
        features: 'Tick at least "Read and react".',
        textChanged: 'The text on this page changed. Reload to read the new version.',
        verification: 'In this country, giving permission requires confirming the guardian age first.',
        rateLimited: 'Too many attempts. Wait a minute and try again.',
        generic: 'Could not record it right now. Try again in a moment.',
      },
    },
    'es-AR': {
      meta: { title: 'Autorización del representante legal' },
      loading: 'Cargando la solicitud…',
      invalid: {
        title: 'Este enlace ya no vale',
        body: 'Ya se usó, venció (los enlaces valen 7 días) o fue reemplazado por una solicitud más nueva. Si usted es el representante, pídale al adolescente que envíe la solicitud de nuevo.',
      },
      title: 'Solicitud de autorización',
      intro:
        '{client} pide su autorización para que un adolescente a su cargo participe en las funciones para hinchas. La ley del país exige esta autorización para su edad.',
      canTitle: 'Lo que puede autorizar',
      canHint: 'Marque solo lo que quiera habilitar. Leer es la base: sin eso, nada vale.',
      features: {
        read: {
          label: 'Leer y reaccionar',
          hint: 'Ver los partidos, las salas y las comunidades y reaccionar con stickers.',
        },
        predict: { label: 'Hacer pronósticos', hint: 'Pronosticar resultados y jugadas, sin dinero.' },
        earnPoints: { label: 'Ganar puntos', hint: 'Sumar puntos y logros por participar.' },
        ranking: {
          label: 'Aparecer en el ranking',
          hint: 'Mostrar su apodo en el ranking a los otros hinchas.',
        },
      },
      cannotTitle: 'Lo que nunca podrá hacer antes de los 18 años',
      cannot:
        'Escribir texto libre, conversar en privado, comprar, canjear premios o recibir publicidad. Estas reglas no dependen de su autorización.',
      dataTitle: 'Lo que se guarda',
      data: 'La franja de edad (nunca la fecha de nacimiento), esta autorización con la fecha, las funciones que marcó, la versión de este texto y un código generado a partir de su correo. Su correo en sí no se guarda.',
      retention:
        'La prueba de la autorización se guarda mientras esté vigente y por el plazo legal después, solo para demostrar que existió.',
      revoke:
        'Puede revocarla cuando quiera con el mismo enlace del correo, o comunicándose con {client}. La revocación vale en hasta 1 minuto.',
      declarationTitle: 'Su declaración',
      legalGuardian: 'Declaro que soy el representante legal de este adolescente.',
      adult: 'Declaro que tengo 18 años o más.',
      estimated:
        'En este país la ley pide que el representante confirme su edad con una estimación facial antes de autorizar, y ese paso no está disponible para esta solicitud. Puede no autorizar ahora; el adolescente puede pedirle a {client} otro camino.',
      verify: {
        title: 'Confirme su edad',
        notice:
          'En este país la ley pide que el representante confirme tener 18 años o más antes de autorizar. La confirmación es una estimación de edad por el rostro, con prueba de vida, hecha por nuestro proveedor (Didit). Si la estimación queda en duda, puede pedir un documento. No se guarda ninguna imagen, documento ni fecha de nacimiento: solo guardamos que la edad fue confirmada.',
        consent: 'Acepto el uso de mi rostro solo para estimar mi edad.',
        consentRequired: 'Marque la aceptación para continuar.',
        button: 'Confirmar mi edad',
        opening: 'Abriendo…',
        waiting: 'Recibiendo la confirmación de su edad…',
        failed:
          'No pudimos confirmar su edad. Puede intentar de nuevo (hasta 3 veces por solicitud) o no autorizar.',
        done: 'Edad confirmada. Ahora elija qué autorizar.',
      },
      grant: 'Autorizar lo que marqué',
      deny: 'No autorizar',
      sending: 'Enviando…',
      expires: 'Este enlace vale hasta el {date}.',
      version: 'Versión del texto: {version}',
      granted: {
        title: 'Autorización registrada',
        body: 'Gracias. El adolescente ya puede usar las funciones que marcó.',
      },
      manage: {
        title: 'Autorización vigente',
        intro: 'Usted autorizó a {client} el {date}. Ajuste lo que el adolescente puede hacer:',
        summaryTitle: 'Resumen de la actividad',
        summaryHint: 'Solo números: usted no ve mensajes, lo denunciado ni quién denunció.',
        points: 'Puntos',
        achievements: 'Logros',
        predictions: 'Pronósticos en los últimos 7 días',
        reportsReceived: 'Denuncias recibidas en los últimos 30 días',
        reportsMade: 'Denuncias hechas en los últimos 30 días',
        sanctions: 'Restricciones de moderación vigentes ahora',
        usedToday: 'Minutos de uso hoy',
        onlyAuthorized:
          'Aquí activa y desactiva lo que ya autorizó. Para permitir otra cosa, el adolescente pide una autorización nueva.',
        dailyLabel: 'Tiempo de uso por día',
        dailyHint:
          'Al llegar al límite, solo lee hasta el día siguiente. Los pronósticos ya enviados siguen valiendo.',
        minutes: '{count} minutos',
        hours: '{count} h',
        noLimit: 'Sin límite',
        save: 'Guardar cambios',
        saved: 'Cambios guardados. Valen en hasta 1 minuto.',
        body: 'Revocar le quita estas funciones al adolescente en hasta 1 minuto. Él puede volver a pedir su autorización después.',
        confirm: 'Sí, revocar',
        cancel: 'Volver',
        button: 'Revocar la autorización',
        sending: 'Revocando…',
      },
      revoked: {
        title: 'Autorización revocada',
        body: 'Listo. El adolescente pierde las funciones que usted había autorizado en hasta 1 minuto. La revocación queda registrada como prueba.',
      },
      denied: {
        title: 'Solicitud no autorizada',
        body: 'El adolescente solo verá que la solicitud no fue autorizada, sin el motivo. Podrá pedir de nuevo dentro de 30 días.',
      },
      errors: {
        declaration: 'Marque las dos declaraciones para autorizar.',
        features: 'Marque al menos "Leer y reaccionar".',
        textChanged: 'El texto de esta página cambió. Recargue para leer la versión nueva.',
        verification: 'En este país, autorizar exige la estimación de edad del representante.',
        rateLimited: 'Demasiados intentos. Espere un minuto y vuelva a intentar.',
        generic: 'No se pudo registrar ahora. Intente de nuevo en unos instantes.',
      },
    },
  },
);
