/**
 * Painel de Operação, repartido nas páginas de Ajustes (Plataforma → Status dos serviços, Agenda dos jobs, Histórico e
 * auditoria; Produtos → Ao vivo, Pós-jogo; Inteligência → IA interna…; o mapa ajuste → página é `lib/ops/setting-page.ts`).
 * Os rótulos e descrições das flags ficam aqui, em linguagem de negócio; a chave técnica aparece ao lado.
 */
import { defineMessages } from '../define';

interface SettingText {
  label: string;
  /** Credenciais só têm rótulo. */
  description?: string;
  unit?: string;
}

export default defineMessages(
  {
    meta: { title: 'Sistema' },
    secretKeys: {
      title: 'Trocar {name}',
      description:
        'A chave nova é cifrada e gravada no banco; o valor nunca volta para a tela nem para o histórico.',
      applyNextRun: 'Vale na próxima execução dos jobs de: {services}.',
      applyRefresh: 'Vale em até um minuto em: {services}.',
      applyRestart: 'Vale quando reiniciar: {services}.',
      sourcePanel: 'Configurada pelo painel',
      sourcePanelHint: 'Configurada pelo painel · termina em {hint}',
      sourceEnv: 'Configurada pelo .env',
      sourceNone: 'Não configurada',
      changedBy: 'Trocada por {by}',
      unreadableHelp:
        'A chave do painel não abre com a chave de cifra deste contêiner: vale a do .env. Grave de novo ou confira a SETTINGS_KEK.',
      kekMissingHelp: 'Sem SETTINGS_KEK em: {services}. Lá continua valendo a chave do .env.',
      kekMismatchHelp:
        'A chave gravada não abre com a chave atual em: {services} (SETTINGS_KEK diferente ou curta demais). Lá vale a do .env.',
      noKekHelp:
        'Este contêiner não tem a SETTINGS_KEK: sem ela o painel não grava chaves (docs/runbooks/chaves-no-painel.md).',
      newValue: 'Chave nova',
      placeholder: 'Cole a chave nova',
      test: 'Testar antes de salvar',
      testing: 'Testando…',
      testOk: 'O provedor aceitou a chave.',
      save: 'Salvar',
      confirm: 'Confirmar a troca',
      confirmHint: 'Confirme: os serviços passam a usar a chave nova.',
      saved: 'Chave trocada.',
      reset: 'Voltar ao .env',
      resetConfirm: 'Confirmar a volta ao .env',
      resetHint: 'Apaga a chave do painel; os serviços voltam à do .env.',
      resetDone: 'Voltou à chave do .env.',
      cancel: 'Cancelar',
      serverOnly: 'Esta chave fica só no .env do servidor.',
      noKek: 'Este contêiner não tem a SETTINGS_KEK: a chave não foi gravada.',
      saveFailed: 'Não deu para gravar a chave. Tente de novo.',
      kekMissingIn: 'Gravada, mas sem SETTINGS_KEK em: {services}. Lá continua valendo a chave do .env.',
      kekMismatchIn:
        'Gravada, mas não abre com a chave atual em: {services} (SETTINGS_KEK diferente ou curta demais). Lá vale a do .env.',
      feedbackCardOnly:
        'O token das sugestões é trocado no cartão do GitHub, que confere a repo antes de gravar.',
      restartNeeded: 'Gravada. Vale quando reiniciar: {services}.',
      noTest: 'Este provedor não tem teste.',
      testRejected: 'O provedor recusou a chave.',
      testUnreachable: 'O provedor não respondeu a tempo. Tente de novo.',
      resealed: '{n} {n|chave recifrada|chaves recifradas} com a chave atual.',
    },
    prices: {
      title: 'Planos e preços',
      description:
        'Preço de lista de cada plano e faixa de capacidade que se assina sozinho, por mercado, moeda e ciclo. Mudar um preço grava uma linha nova e desativa a antiga; quem já assina segue com o preço dele até a renovação. O id do Stripe aparece sozinho na primeira assinatura.',
      empty: 'Nenhum preço cadastrado. Sem preço, ninguém consegue assinar.',
      item: 'Item',
      market: 'Mercado',
      currency: 'Moeda',
      interval: 'Ciclo',
      amount: 'Valor',
      stripe: 'Stripe',
      createdBy: 'Quem cadastrou',
      marketHint: 'ZZ = qualquer país sem preço próprio',
      amountHint: 'Na moeda escolhida, por ciclo. Ex.: 1500 ou 1.500,00',
      save: 'Gravar preço',
      deactivate: 'Tirar de venda',
      saved: 'Preço gravado.',
      deactivated: 'Preço tirado de venda.',
      pending: 'ainda não criado',
      month: 'Mensal',
      year: 'Anual',
      plan: 'Plano',
      capacity: 'Faixa de capacidade',
      coverage: 'Pacote de cobertura',
      notAllowed: 'Só o admin da Galaxie muda preços.',
      generic: 'Não foi possível gravar. Tente de novo.',
      errors: {
        item: 'Escolha um plano, faixa ou pacote que se assina sozinho.',
        market: 'Mercado é o código do país com 2 letras (ou ZZ).',
        currency: 'Escolha a moeda.',
        interval: 'Escolha o ciclo.',
        amount: 'Valor inválido.',
      },
    },
    page: {
      title: 'Sistema',
      description:
        'Saúde da operação, ao vivo, agenda dos jobs, IA, fornecedor e logos. O que você muda aqui sobrescreve o .env da VPS sem reiniciar os contêineres.',
      generatedAt: 'Atualizado {when}',
      refresh: 'Atualizar',
    },
    nav: {
      title: 'Ajustes',
      label: 'Seções dos ajustes',
      soon: 'Em breve',
      search: 'Buscar ajuste…',
      hide: 'Esconder o menu de Ajustes',
      show: 'Mostrar o menu de Ajustes',
      pending: '{n} esperando ação',
      breadcrumb: 'Caminho',
      home: 'Início',
      tvApps: 'Apps de TV',
      site: 'Site da Galaxie',
      messaging: 'WhatsApp e Telegram',
      subscriptions: 'Assinaturas e carteiras',
      signups: 'Cadastros, trials e ciclo de vida',
      domains: 'Domínios',
      organizations: 'Organizações e marcas',
      users: 'Usuários e equipe',
      webhooks: 'Webhooks',
      catalog: 'Catálogo de módulos',
      metering: 'Medição e uso',
      plans: 'Planos e preços',
      advertising: 'Publicidade',
      countryProfile: 'Ficha por país',
      legalHold: 'Guarda legal e exportações',
      moderation: 'Moderação: regras e listas',
      secondAppeal: 'Segunda apelação',
      terms: 'Termos e políticas',
      crests: 'Escudos e logos',
      corrections: 'Correções de jogos',
      mirror: 'Espelho da api-sports',
      modules: 'Módulos por esporte',
      provider: 'Fornecedor e cota',
      quality: 'Qualidade dos dados',
      review: 'Revisão do catálogo',
      fanIdentity: 'Identidade do torcedor',
      liveChat: 'Chat ao vivo',
      communities: 'Comunidades',
      gamification: 'Gamificação',
      shopping: 'Shopping',
      cosmos: 'Cosmos AI',
      ai: 'IA interna',
      schedule: 'Agenda dos jobs',
      credentials: 'Credenciais',
      emails: 'E-mails e notificações',
      history: 'Histórico e auditoria',
      languages: 'Idiomas',
      status: 'Status dos serviços',
      suggestions: 'Sugestões e reportes',
      tasks: 'Tarefas',
      live: 'Ao vivo',
      lineup: 'Grades e ofertas',
      wtw: 'Onde assistir',
      postgame: 'Pós-jogo',
      narration: 'Lance a lance',
      related: 'Vídeos relacionados',
      widgets: 'Widgets e Builder',
      groups: {
        canais: 'Canais',
        clientes: 'Clientes',
        comercial: 'Comercial',
        conformidade: 'Conformidade',
        dados: 'Dados',
        engajamento: 'Engajamento',
        inteligencia: 'Inteligência',
        plataforma: 'Plataforma',
        produtos: 'Produtos',
      },
    },
    tabs: {
      status: 'Status',
      quality: 'Qualidade dos dados',
      live: 'Ao vivo',
      schedule: 'Agenda dos jobs',
      ai: 'IA e orçamento',
      wtw: 'Onde Assistir',
      related: 'Conteúdo relacionado',
      provider: 'Fornecedor',
      assets: 'Logos',
      suggestions: 'Sugestões',
      cosmos: 'Cosmos AI',
      engage: 'Engajamento',
      history: 'Histórico',
      sports: 'Esportes',
      tasks: 'Tarefas',
      mirror: 'Espelho',
      modules: 'Módulos',
      postgame: 'Pós-jogo',
      credentials: 'Credenciais',
      lineup: 'Grade de canais',
      signup: 'Cadastro',
    },
    soon: {
      badge: 'Em breve',
      lead: 'Esta tela ainda não existe: ela chega com a feature. Até lá, fica no menu para quem decide a hora de fazer.',
      what: 'O que vai ter',
      when: 'Fase ou onda',
      issue: 'Ver a issue',
      epic: 'Ver o épico da navegação',
      noData: 'Sem dados: nada aqui lê ou grava ajustes.',
      items: {
        tvApps: {
          what: 'Apps LG e Samsung em smarttv.galaxiesports.com: versão publicada e clientes ligados.',
          phase: 'Depois da migração para galaxiesports.com',
        },
        site: {
          what: 'A Galaxie como cliente zero: o site informativo e a demo pública.',
          phase: 'Mais à frente',
        },
        messaging: {
          what: 'Teste de canal D2C: campeonato, tom (informativo ou zoeira) e agenda dos posts.',
          phase: 'Teste de canal D2C',
        },
        signups: {
          what: 'Fila de cadastros a aprovar (e-mail grátis), trials por módulo e o que vence.',
          phase: 'F3',
        },
        domains: {
          what: 'Domínios comprovados por TXT e, depois, Cloudflare for SaaS.',
          phase: 'F2 · F7',
        },
        organizations: {
          what: 'Organização acima do tenant, marcas, estado, overrides com motivo e validade.',
          phase: 'F2',
        },
        catalog: {
          what: 'Features, módulos, dependências, faixas, add-ons, faixas de capacidade e níveis de atendimento.',
          phase: 'F1',
        },
        metering: {
          what: 'Visualizações, pico, países ativos e jogos enriquecidos por marca; fechamento do mês.',
          phase: 'F6',
        },
        plans: {
          what: 'Preços por mercado e moeda, ids do Stripe, disponibilidade e self-service.',
          phase: 'F5',
        },
        advertising: {
          what: 'Inventário e regra de revenue share do D2C e do white-label.',
          phase: 'A definir',
        },
        legalHold: {
          what: 'Guarda de 2 anos, legal hold e pedidos de exportação judicial com hash.',
          phase: 'Base do engajamento',
        },
        secondAppeal: {
          what: 'Fila da Galaxie para cliente sem equipe própria, com prazo de 72 h.',
          phase: 'Base do engajamento',
        },
        terms: {
          what: 'Versões do contrato base, DPA e termos do torcedor; aceites.',
          phase: '#1022',
        },
        liveChat: {
          what: 'Padrão e teto da Sala do Jogo (mensagem, histórico, abertura, fechamento), modo lento, faixas de pico e salas abertas.',
          phase: 'Onda 3 · #915',
        },
        communities: {
          what: 'Teto de Comunidades por tenant, janela de exibição e suspender uma Comunidade.',
          phase: 'Onda 4 · #936',
        },
        gamification: {
          what: 'Catálogo de conquistas, Cartas, Piso, Escala de Pontos e teto de prêmios.',
          phase: 'Onda 5 · #904',
        },
        shopping: {
          what: 'Conectores por loja, curadoria, porcentagem e teto do cache de preço.',
          phase: 'Shop the game · #909',
        },
        emails: {
          what: 'E-mails do trial e do ciclo de vida do tenant.',
          phase: 'F3',
        },
        languages: {
          what: 'Idiomas ligados (francês só com cliente canadense).',
          phase: '#1024',
        },
        widgets: {
          what: 'Tipos de widget por módulo, tipos não contratados no Builder e temas padrão.',
          phase: 'F1 · F5',
        },
      },
    },
    views: {
      status: 'Serviços no ar, crédito da IA, cota do fornecedor, gasto da IA e os jobs.',
      quality: 'O que a checagem diária de qualidade encontrou nos dados.',
      live: 'O que entra no ao vivo, com que frescor e quanto da cota ele usa.',
      postgame: 'Pós-jogo de cada esporte (liga/desliga e minutos) e o teto de chamadas do dia.',
      schedule: 'Quando cada job roda, a última execução e o "rodar agora".',
      tasks: 'Tarefas da operação: o que está pendente e quem pegou.',
      ai: 'Política de orçamento, provedor e modelos de todos os agentes de IA.',
      provider: 'Plano padrão e reserva da cota da api-sports, e o plano de cada esporte.',
      credentials: 'Todas as chaves e segredos, configurados ou faltando. Para trocar, edite o .env da VPS.',
      mirror: 'O que o espelho diário da api-sports renova, em que ordem e com quanto da cota.',
      modules:
        'Cada módulo de dados (escalação, ao vivo, elenco, palpites…) ligado ou desligado por esporte e tier, com o custo de cota ao lado.',
      wtw: 'Mercados e limites do Onde Assistir. Os modelos de IA ficam em IA interna.',
      related: 'Cota do YouTube, canais e as regras da busca de vídeos relacionados.',
      lineup: 'Revisão mínima e limites de texto da grade de canais.',
      crests: 'Acervo customizado de logos.',
      suggestions: 'O botão de sugestões e a repo do GitHub que recebe as issues.',
      cosmos: 'Crédito, teste e teto de segurança da Cosmos AI.',
      fanIdentity: 'Validade do token do torcedor. O segredo que assina o token fica em Credenciais.',
      signups:
        'O cadastro em autoatendimento (/signup): liga/desliga, versão dos termos aceita, limite por IP e prazo do trial. E os prazos do ciclo de vida do tenant (trial vencido, inadimplência, suspensão e guarda) que o job tenant-lifecycle aplica.',
      history: 'Quem mudou o quê no painel e os pedidos de "rodar agora".',
      refreshHint: 'O que você muda aqui sobrescreve o .env da VPS sem reiniciar os contêineres.',
    },
    settingLink: {
      modelInUse: 'Modelo em uso',
      keyInUse: 'Chave',
      configured: 'Chave configurada',
      missing: 'Chave faltando',
      providerDefault: 'padrão do provedor',
      open: 'Abrir em {page}',
      movedTitle: 'Editado em outra página',
      movedModels: 'Os modelos de IA ficam todos em IA interna; aqui só o que está em uso.',
      movedKeys: 'Todas as chaves também ficam em Credenciais. Troque aqui ou lá; o valor nunca aparece.',
      change: 'Trocar',
    },
    sections: {
      mirror: {
        title: 'Espelho da api-sports (sync:mirror)',
        description:
          'O que o espelho diário renova além da agenda: de quantos em quantos dias cada endpoint volta, a ordem dos grupos e quanto da cota ele gasta.',
      },
      modules: {
        title: 'Módulos por esporte e tier',
        description:
          'O liga/desliga de cada módulo de dados por esporte e tier da competição. Os módulos do espelho gravam nos períodos do espelho; os demais, em MODULES_<API>.',
      },
      schedule: {
        title: 'Agenda dos jobs',
        description:
          'Quando cada job roda (cron de 5 campos, em UTC). O agendador relê a agenda a cada 30 segundos.',
      },
      ai: { title: 'IA e orçamento', description: 'Provedor, modelos e teto diário dos agentes de IA.' },
      wtw: {
        title: 'Onde Assistir',
        description: 'Mercados pesquisados e limites de gasto do Onde Assistir.',
      },
      related: {
        title: 'Conteúdo relacionado',
        description: 'Cota do YouTube e frequência das buscas de vídeos.',
      },
      postgame: {
        title: 'Pós-jogo',
        description:
          'Fechamento ou tempo real de cada esporte, de quantos em quantos minutos, e o teto de chamadas do dia.',
      },
      lineup: {
        title: 'Grade de canais',
        description:
          'Piso editorial da grade servida na API e quanto texto das páginas de planos vai para a IA.',
      },
      live: {
        title: 'Ao vivo',
        description: 'Como o ao vivo acompanha os jogos em andamento e quanto da cota ele usa.',
      },
      provider: {
        title: 'Fornecedor (plano e cota)',
        description: 'Plano padrão da api-sports e a reserva da cota diária.',
      },
      sports: {
        title: 'Plano de cada esporte',
        description: 'Plano contratado da API de cada esporte na api-sports. Vazio = herda o plano padrão.',
      },
      credentials: {
        title: 'Credenciais',
        description:
          'Todas as chaves: dados esportivos, inteligência artificial e infraestrutura. Só mostramos se estão configuradas; para trocar, edite o .env da VPS.',
      },
      assets: {
        title: 'Acervo customizado de logos',
        description:
          'Escudos de alta qualidade importados de um acervo próprio (assets:acervo), por cima dos logos do fornecedor.',
      },
      feedback: {
        title: 'Sugerir ou reportar algo',
        description: 'O botão de chat no cabeçalho do app, que abre uma issue na repo privada de sugestões.',
      },
      cosmos: {
        title: 'Cosmos AI',
        description:
          'A IA que o cliente paga por uso, com créditos. O teto de segurança da Cosmos é próprio e não mexe no orçamento dos agentes internos.',
      },
      engage: {
        title: 'Engajamento',
        description:
          'A base do Chat ao vivo, das Comunidades, da Gamificação e do Shop the game. Aqui fica a validade do token do torcedor.',
      },
      signup: {
        title: 'Cadastro em autoatendimento',
        description:
          'O cadastro público só abre ligado E com a versão dos termos preenchida (a aprovada pelo advogado). Desligado, /signup mostra "em breve" e a equipe cria os clientes em Organizações e marcas.',
      },
    },
    source: {
      db: 'Painel',
      env: 'Env do contêiner',
      default: 'Padrão do código',
      label: 'Origem do valor',
    },
    sourceDetail: {
      db: 'Alterado por {by} {when}.',
      env: 'Vem do .env da VPS.',
      default: 'Nem o painel nem o .env definem: vale o padrão do código.',
      envBehind: 'No .env: {value}',
      noEnv: 'Sem valor no .env',
      defaultIs: 'Padrão: {value}',
      invalidOverride: 'O valor gravado no painel ({value}) não é mais aceito e está sendo ignorado.',
      notReported: 'O contêiner ainda não relatou o próprio env.',
    },
    apply: {
      refresh: 'Vale em até 1 minuto',
      'next-run': 'Vale na próxima execução',
      restart: 'Vale ao reiniciar: {service}',
    },
    services: {
      ingestor: 'Ingestor',
      agents: 'Agentes de IA',
      live: 'Ao vivo',
      api: 'API',
      demo: 'Demo',
    },
    values: {
      empty: 'vazio',
      unlimited: 'Sem limite',
      inherit: 'Herdar o padrão ({plan})',
      providerDefault: 'Padrão do provedor: {model}',
      tenantsMarkets: 'Nenhum marcado: mercados dos clientes com o módulo',
      off: 'Desligado',
      auto: 'Automático',
      on: 'Ligado',
      priorities: { high: 'Só alta', medium: 'Média e alta', low: 'Baixa, média e alta' },
      plans: {
        free: 'Free · 100/dia',
        pro: 'Pro · 7.500/dia',
        ultra: 'Ultra · 75.000/dia',
        mega: 'Mega · 150.000/dia',
      },
      postgame: {
        off: 'Desligado',
        fechamento: 'Fechamento',
        'tempo-real': 'Tempo real',
      },
    },
    actions: {
      save: 'Salvar',
      cancel: 'Cancelar',
      reset: 'Voltar ao padrão',
      resetTitle: 'Voltar {name} ao padrão?',
      resetBody: 'A sobrescrita do painel é apagada e volta a valer {value}.',
      confirmTitle: 'Confirmar mudança em {name}?',
      confirmBody: 'De {from} para {to}. Esta flag afeta custo ou cobertura da operação.',
      confirm: 'Confirmar',
      runNow: 'Rodar agora',
      runNowTitle: 'Rodar {name} agora?',
      runNowBody:
        'O pedido entra na fila do agendador ({service}), que o executa em até 30 segundos. A execução fica registrada como as demais.',
      checkCredit: 'Verificar agora',
      unlimited: 'Sem limite',
      turnOff: 'Desligar',
      turnOn: 'Ligar',
    },
    feedback: {
      saved: 'Configuração salva.',
      reset: 'Voltou ao padrão.',
      queued: 'Pedido na fila do agendador.',
      serviceOffline:
        'Gravado, mas o agendador desse contêiner não relata há alguns minutos: pode estar parado.',
      failed: 'Não foi possível concluir.',
    },
    suggestions: {
      title: 'Envio ao GitHub',
      description:
        'A repo privada que recebe as sugestões e o token de acesso. Vale sem reiniciar os contêineres e por cima do .env da VPS.',
      repo: 'Repositório',
      repoPlaceholder: 'dono/repositorio',
      repoHint: 'Em branco, vale o do .env da VPS. Sempre uma repo privada.',
      token: 'Token do GitHub',
      tokenPlaceholder: 'Cole um token para definir ou trocar',
      tokenHint:
        'Fine-grained PAT só dessa repo, com Issues: Read and write. Antes de gravar, o GitHub confirma que a repo responde e é privada. Depois de salvo, o token fica cifrado e não aparece mais aqui.',
      noKek:
        'Este contêiner não tem a chave de cifra (SETTINGS_KEK): sem ela o painel não grava token. Defina a chave no .env da VPS.',
      changed: 'Alterado por {by} {when}.',
      status: {
        panel: 'Definido no painel',
        env: 'Usando o do .env',
        none: 'Não definido',
        unreadable: 'Token salvo não abre: salve de novo',
      },
      save: 'Salvar',
      saved: 'Envio ao GitHub salvo.',
      remove: 'Remover do painel',
      removeTitle: 'Remover o token do painel?',
      removeBody: 'O token cifrado é apagado. O envio volta a usar o token do .env da VPS, se houver.',
      removed: 'Token removido do painel.',
      progress: {
        title: 'Andamento das sugestões',
        description:
          'Uma vez por dia, às 9h de Brasília, o app lê as colunas do projeto e os comentários /responder das issues e avisa quem enviou, na caixa de entrada.',
        never: 'Ainda não conferido.',
        last: 'Última conferência {when}: {issues} {issues|sugestão lida|sugestões lidas}, {notices} {notices|aviso novo|avisos novos}.',
        error: 'A última tentativa falhou {when}. O app tenta de novo em 2 horas.',
        run: 'Verificar agora',
        done: 'Andamento conferido.',
        busy: 'Já há uma conferência em andamento.',
        off: 'Envio de sugestões desligado ou sem repo e token: nada a conferir.',
        failed: 'A conferência falhou. Veja o log do contêiner para o detalhe.',
      },
      errors: {
        invalid: 'Dados inválidos.',
        repo: 'Use o formato dono/repositorio.',
        repoRequired: 'Informe o repositório para conferir o token.',
        tokenFormat: 'Token com formato inválido.',
        noKek: 'Sem a chave de cifra (SETTINGS_KEK) neste contêiner: o token não foi gravado.',
        notPrivate: 'Essa repo não é privada: as sugestões trazem dado de cliente. Nada foi gravado.',
        badToken: 'O GitHub recusou o token (inválido ou vencido). Nada foi gravado.',
        noAccess: 'Esse token não enxerga a repo, ou ela não existe. Nada foi gravado.',
        unreachable: 'Não foi possível confirmar com o GitHub agora. Nada foi gravado: tente de novo.',
        save: 'Não foi possível gravar. Nada foi alterado.',
      },
    },
    errors: {
      unknown: 'Flag desconhecida.',
      readonly: 'Credenciais não são editáveis pelo painel.',
      required: 'Informe um valor.',
      enum: 'Use um destes valores: {values}.',
      integer: 'Use um número inteiro.',
      number: 'Use um número.',
      range: 'Use um valor entre {min} e {max}.',
      min: 'Use um valor a partir de {min}.',
      max: 'Use um valor até {max}.',
      cron: 'Agenda inválida: use 5 campos (minuto hora dia mês dia-da-semana) ou "off".',
      markets: 'Mercados não suportados: {values}.',
      format: 'Formato inválido.',
      zero: '0 não é um valor válido: para desligar a IA use AI_STATUS=off (ou AI_AGENT_STATUS para um agente); para tirar o teto, "Sem limite" (unlimited).',
      periodZero: '0 não é um período válido: para parar de buscar, use "off" (desligado).',
      mirrorItem: 'Endpoint fora do espelho desta API: {values}.',
      groupOrder: 'Liste cada grupo uma vez, separados por vírgula: {values}.',
      shares: 'As faixas somam {sum}%: precisam somar 100%.',
      providerKeyMissing: 'A chave desse provedor não está configurada no contêiner dos agentes.',
      alreadyQueued: 'Já existe um pedido para este job na fila.',
      notRunnable: 'Este job não pode ser disparado pelo painel.',
      sealed:
        'A chave gravada no painel não abre com a chave de cifra (SETTINGS_KEK) deste serviço: vale a do .env.',
    },
    cron: {
      next: 'Próximas execuções',
      none: 'Sem próximas execuções',
      off: 'Desligado',
      placeholder: 'ex.: */15 * * * *',
      utc: 'Horários no seu fuso; o cron é em UTC.',
    },
    status: {
      services: 'Agendadores e serviços',
      alive: 'No ar',
      offline: 'Sem sinal',
      never: 'Nunca relatou',
      reported: 'Último sinal {when}',
      startedAt: 'Partida {when}',
      liveLeader: 'Líder {instance} (mandato {epoch}, desde {when})',
      liveNoLeader: 'Nenhuma cópia assumiu a liderança ainda',
      liveLastTick: 'Último tick {when}',
      liveNoTick: 'Sem tick registrado',
      quota: 'Cota da api-sports hoje',
      quotaDay: 'Dia de cota {day} (UTC)',
      llmDay: 'Dia de orçamento {day} (vira às {start}, {timeZone})',
      quotaUsed: '{used} de {limit} chamadas',
      quotaProvider: 'Conta inteira (dev + produção), lida às {when}: {used}/{limit}',
      quotaNoLimit: '{used} chamadas',
      priorities: { BOOTSTRAP: 'Bootstrap', DAILY: 'Diário', LIVE: 'Ao vivo', ADHOC: 'Avulsas' },
      planned: 'planejado {n}',
      noQuota: 'Nenhuma chamada hoje.',
      llm: 'Gasto de IA hoje',
      llmTokens: '{used} de {budget} tokens',
      llmTokensUnlimited: '{used} tokens (sem limite)',
      llmTokenPool: '{agent}: {used} de {budget} tokens (pool próprio, fora do teto global)',
      llmTokenPoolUnlimited: '{agent}: {used} tokens (pool próprio, sem limite)',
      llmErrors: { one: '{count} erro', other: '{count} erros' },
      llmNone: 'Nenhuma chamada de IA hoje.',
      llmUsd: 'US$ {used} de US$ {budget}',
      llmUsdUnlimited: 'US$ {used} (sem limite)',
      llmCalls: '{calls} {calls|chamada|chamadas} · {searches} {searches|busca|buscas}',
      llmOverSearchCap: {
        one: '{count} chamada passou de {max} buscas',
        other: '{count} chamadas passaram de {max} buscas',
      },
      llmAgentCapped: 'no teto',
      llmAgentDefaultCap: 'teto padrão',
      llmCapOrigin: { db: 'painel', env: 'env', code: 'padrão' },
      aiState: 'IA: {state}',
      aiOn: 'ligado',
      aiOff: 'desligado',
      aiLimited: 'limitado',
      aiUnlimited: 'sem limite',
      aiUsdPerDay: 'US$ {value}/dia',
      aiTokensPerDay: '{value} tokens/dia',
      aiInvalid: 'Configuração inválida: {keys}. Os agentes ficam sem IA até corrigir.',
      aiInvalidState: 'configuração inválida · sem IA (os agentes seguem só com texto determinístico)',
      aiAgentOnIgnored: '{agents}: on sem efeito, a IA está desligada (AI_STATUS=off é a chave geral).',
      searchesColumn: 'Buscas',
      agent: 'Agente',
      tokensColumn: 'Tokens',
      costColumn: 'US$',
      credit: 'Conta de IA',
      creditPass: 'Com crédito',
      creditWarn: 'Atenção',
      creditNever: 'Ainda não verificada.',
      creditPending: 'Verificação na fila…',
      creditChecked: '{provider} · {model} · verificada {when}',
      creditCodes: {
        ok: 'A chamada de teste passou.',
        no_key: 'Sem chave do provedor configurada: os agentes seguem só com texto determinístico.',
        ai_off: 'IA desligada (AI_STATUS=off): o crédito não é verificado e nenhuma chamada sai.',
        http: 'O provedor respondeu {http} {error}: agentes no texto determinístico.',
        network: 'Sem conexão com o provedor ({error}).',
      },
    },
    jobs: {
      title: 'Jobs',
      columns: {
        job: 'Job',
        schedule: 'Agenda (UTC)',
        last: 'Última execução',
        actions: 'Ações',
      },
      status: {
        ok: 'OK',
        error: 'Erro',
        running: 'Rodando',
        never: 'Nunca rodou',
        budget_skipped: 'Sem orçamento de IA',
        interrupted: 'Interrompido',
      },
      duration: 'durou {duration}',
      lastOk: 'último sucesso {when}',
      errors24h: { one: '{count} erro em 24 h', other: '{count} erros em 24 h' },
      queued: 'Na fila ({status})',
      triggers: {
        schedule: 'agenda',
        manual: 'manual',
        start: 'partida',
        panel: 'painel',
        keepalive: 'religado',
      },
      off: 'Desligado',
      edit: 'Editar agenda',
      names: {
        'sync-mirror': {
          label: 'Espelho da api-sports',
          description:
            'Renova tabelas, artilharia, elencos, estatísticas, odds e os outros esportes no ritmo de cada dado. Gasta cota do dia.',
        },
        'sync-daily': {
          label: 'Sync diário',
          description: 'Jogos de ontem, hoje e amanhã, lesões e detalhe dos encerrados. Gasta cota do dia.',
        },
        'live-run': {
          label: 'Ao vivo',
          description: 'Acompanha os jogos em andamento enquanto houver janela.',
        },
        'postgame-close': {
          label: 'Fechamento pós-jogo',
          description:
            'Busca de novo a lista do dia dos esportes com jogo sem resultado confirmado, no modo e no intervalo de cada esporte, até o fim. Rodar agora busca todas as datas pendentes, respeitando o teto do dia.',
        },
        'live-sports': {
          label: 'Ao vivo de outros esportes',
          description:
            'Acompanha o placar dos esportes e tiers ligados em Módulos por esporte, enquanto houver jogo. Gasta cota do dia de cada esporte.',
        },
        'live-reconcile': {
          label: 'Reconciliação do ao vivo',
          description:
            'Confirma na fonte os jogos ainda dados como em andamento e corrige status, placar e encerramento. Pela agenda, só os que parecem parados; rodar agora é o botão de pânico: confere todos, até 60 chamadas.',
        },
        'normalize-football': {
          label: 'Normalização do futebol',
          description: 'Transforma o bruto do fornecedor nos dados da API. Não gasta cota.',
        },
        'normalize-sports': {
          label: 'Normalização dos outros esportes',
          description:
            'Transforma em jogos e placares o que o sync diário trouxe dos outros esportes e avança o relógio dos jogos. Não gasta cota.',
        },
        'events-clock': {
          label: 'Relógio dos jogos',
          description: 'Muda o status dos jogos pelo horário (agendado, ao vivo, encerrado).',
        },
        'events-importance': {
          label: 'Importância dos jogos',
          description: 'Recalcula a relevância dos jogos dos próximos 7 dias pela tabela. Não gasta cota.',
        },
        'explore-summary': {
          label: 'Resumo da home Explorar',
          description:
            'Prepara os números e os destaques da home quando um jogo muda de status e a cada 10 min. Não gasta cota.',
        },
        'assets-mirror': {
          label: 'Espelho de imagens',
          description: 'Copia escudos, bandeiras e fotos para o nosso armazenamento.',
        },
        'assets-palette': {
          label: 'Cores dos times',
          description: 'Extrai as cores dos escudos já espelhados.',
        },
        'change-feed-prune': {
          label: 'Limpeza do feed de mudanças',
          description: 'Apaga mudanças antigas do feed que alimenta webhooks e tempo real.',
        },
        'data-retention': {
          label: 'Retenção de dados',
          description:
            'Apaga o bruto do ao vivo com mais de 30 dias e o histórico antigo de operação (execuções, cota, IA agregada por dia).',
        },
        'tenant-lifecycle': {
          label: 'Ciclo de vida dos tenants',
          description:
            'Aplica os prazos do ciclo de vida (trial vencido, inadimplência, suspensão e guarda) e reconfere os domínios comprovados. Não apaga nada.',
        },
        'usage-alerts': {
          label: 'Avisos de uso do mês',
          description:
            'Avisa os Donos e o Financeiro quando uma faixa contratada chega a 80%, a 100% ou passa dela. Nunca desliga nada.',
        },
        'close-month': {
          label: 'Fechamento do mês',
          description:
            'Grava o extrato de uso do mês anterior de cada marca e envia o excedente com preço ao Stripe. Nunca apaga nada.',
        },
        'fixture-people': {
          label: 'Jogadores por partida',
          description:
            'Registra quem jogou e quem dirigiu cada partida antiga, para o perfil da pessoa abrir rápido.',
        },
        'quota-status': {
          label: 'Leitura da cota',
          description: 'Lê o contador oficial do fornecedor (gratuito) e reconcilia a cota do dia.',
        },
        'data-quality': {
          label: 'Qualidade dos dados',
          description:
            'Regras automáticas que comparam o que a API entrega com a referência (F1DB, Wikidata, tabela do fornecedor, dicionário de emissoras) e gravam o placar da aba Qualidade.',
        },
        'cosmos-upkeep': {
          label: 'Manutenção da Cosmos AI',
          description:
            'Devolve reservas que passaram do prazo, tira do saldo o teste vencido e cobra as recargas automáticas pendentes. Não gasta cota do fornecedor nem IA.',
        },
        'bootstrap-catalog': {
          label: 'Catálogo do futebol',
          description: 'Atualiza ligas, temporadas e times. Gasta poucas chamadas, uma vez por semana.',
        },
        'recap-run': {
          label: 'Resumo pós-jogo (IA)',
          description: 'Escreve o resumo dos jogos encerrados em até 10 minutos depois do apito final.',
        },
        'context-run': {
          label: 'Cenário pré-jogo (IA)',
          description: 'O que está em jogo nas próximas 72 horas: tabela, classificação e contexto.',
        },
        'wtw-run': {
          label: 'Onde Assistir: rodadas',
          description: 'Confirma onde cada jogo passa, por mercado, perto do horário do jogo.',
        },
        'wtw-channel': {
          label: 'Onde Assistir: canal do jogo',
          description:
            'Descobre o canal de cada jogo pela escala da rodada: consulta semanal, nova tentativa 3 e 1 dia antes só para quem segue sem canal e, depois do jogo, só os encerrados sem canal.',
        },
        'related-run': {
          label: 'Vídeos relacionados',
          description:
            'Lê os canais oficiais e, como complemento, busca no YouTube os vídeos dos jogos encerrados nas últimas 24 horas.',
        },
        'wtw-rights': {
          label: 'Onde Assistir: direitos',
          description: 'Biblioteca de emissoras e direitos de transmissão por temporada.',
        },
        'review-suggestions': {
          label: 'Revisão semântica: sugestões',
          description:
            'A IA decide as sugestões de edição em aberto: a aprovada entra no ar sem deploy, a recusada fica com o motivo.',
        },
        'lineups-revisit': {
          label: 'Grade de canais: revisita',
          description:
            'Uma vez por semana, relê a página oficial de planos das operadoras vistas há mais de 30 dias; a IA (sem busca na web) só extrai de novo se a página mudou (até 4 chamadas por execução).',
        },
        'curator-run': {
          label: 'Curador semântico',
          description:
            'Uma vez por semana, procura lacunas na base (clube ausente, estádio divergente) e abre um PR em rascunho com as propostas e as fontes, para revisão editorial. Não roda sem o token do GitHub do curador.',
        },
        'lineups-pages': {
          label: 'Grade de canais: página oficial',
          description:
            'Confirma a grade, os inclusos e o preço de cada plano na página oficial da plataforma (com cache de 25 dias, sem IA).',
        },
        'channel-lists': {
          label: 'Lista de canais do cliente',
          description:
            'A IA confere só as sobras do casamento da lista de canais com os direitos; o validador decide o que entra.',
        },
      },
    },
    history: {
      title: 'Histórico de mudanças',
      description: 'Quem mudou o quê e quando, no painel.',
      empty: 'Nenhuma mudança feita pelo painel ainda.',
      when: 'Quando',
      who: 'Quem',
      what: 'Flag',
      change: 'Mudança',
      set: '{from} → {to}',
      base: 'env ou padrão',
      reset: 'Voltou ao padrão (era {from})',
      filtered: 'Só as mudanças de {name}.',
      showAll: 'Ver todas',
      requests: 'Pedidos de "rodar agora"',
      requestsEmpty: 'Nenhum pedido ainda.',
      requestStatus: {
        pending: 'Na fila',
        running: 'Rodando',
        done: 'Concluído',
        error: 'Falhou',
        skipped: 'Recusado',
        expired: 'Expirou',
      },
      requestDetail: {
        not_allowed: 'job não liberado para o painel',
        already_running: 'já estava rodando',
        lock_error: 'trava do banco não respondeu; tente de novo',
        budget_skipped: 'texto determinístico: orçamento de IA recusou',
      },
    },
    quality: {
      title: 'Qualidade dos dados',
      description:
        'Regras automáticas que comparam o que a API entrega com a referência: F1DB, Wikidata, a tabela do fornecedor e o dicionário de emissoras. Rodam todo dia. Cada erro achado na demo vira uma regra.',
      lastRun: 'Última execução: {when} ({trigger})',
      never: 'Ainda não rodou. Use "Rodar agora" ou o quality:run do ingestor.',
      unavailable:
        'As tabelas da qualidade ainda não existem neste banco. Rode as migrations (pnpm db:migrate).',
      triggers: { schedule: 'agendada', cli: 'linha de comando' },
      kpi: {
        results: 'Regras × esportes',
        passing: 'Sem falha',
        failing: 'Com falha',
        skipped: 'Puladas ou com erro',
        failures: 'Itens errados',
      },
      bySport: {
        title: 'Por esporte',
        sport: 'Esporte',
        ok: 'Sem falha',
        failing: 'Com falha',
        failed: 'Errados',
        trend: 'Tendência',
      },
      byRule: {
        title: 'Por regra',
        rule: 'Regra',
        sport: 'Esporte',
        status: 'Status',
        failed: 'Errados',
        trend: 'Tendência',
        ofChecked: 'de {n}',
      },
      status: { pass: 'Ok', fail: 'Falha', skipped: 'Pulada', error: 'Erro' },
      severity: { critical: 'crítica', high: 'alta', medium: 'média', low: 'baixa' },
      trend: {
        up: '+{n} desde a anterior',
        down: '−{n} desde a anterior',
        same: 'igual à anterior',
        first: 'primeira execução',
      },
      origin: 'Origem: {origin}',
      sports: { all: 'Todos', geo: 'Países', watch: 'Grades e ofertas' },
      failures: {
        title: 'Falhas',
        description: 'Itens errados no último resultado de cada regra, os mais graves primeiro.',
        shown: 'Mostrando {shown} de {total}.',
        empty: 'Nenhuma falha.',
        filterRule: 'Regra',
        all: 'todas',
        item: 'Item',
        current: 'Atual',
        expected: 'Esperado',
        since: 'Desde',
      },
    },
    unavailable: {
      title: 'Painel indisponível',
      description:
        'As tabelas da configuração ainda não existem neste banco. Rode as migrations (pnpm db:migrate).',
    },
    secrets: {
      configured: 'Configurada',
      missing: 'Não configurada',
    },
    youtube: {
      title: 'Cota do YouTube hoje',
      day: 'Dia de cota {day} (zera à meia-noite do Pacífico)',
      updated: 'Orçamento gravado {when}',
      never: 'O agente de vídeos ainda não rodou neste dia de cota.',
      search: 'Busca (search.list)',
      searchUnit: 'consultas',
      api: 'Geral: uploads dos canais, vídeos e canais',
      apiUnit: 'unidades',
      used: 'Gasta {n}',
      reserved: 'Reservada {n}',
      free: 'Livre {n}',
      ofLimit: '{used} de {limit} {unit}',
      reservedHint:
        'Reservada = buscas guardadas para os jogos que ainda vão acontecer no dia, pela prioridade.',
      channels:
        'Canais oficiais no mapa: {club} de clubes · {competition} de competições · {broadcaster} de emissoras',
      yieldTitle: 'Rendimento por competição (14 dias)',
      yieldNone: 'Sem histórico nos últimos 14 dias.',
      yieldColumns: {
        competition: 'Competição',
        games: 'Jogos',
        searches: 'Consultas',
        units: 'Unidades',
        searchVideos: 'Vídeos da busca',
        channelVideos: 'Vídeos dos canais',
        perSearch: 'Vídeos por consulta',
      },
      zero: 'rendimento zero: fim da fila',
      skippedTitle: 'Jogos pulados por cota',
      skippedNone: 'Nenhum jogo pulado por cota neste dia.',
      skippedColumns: {
        match: 'Jogo',
        competition: 'Competição',
        score: 'Prioridade',
        reason: 'Motivo',
        at: 'Quando',
      },
    },
    apis: {
      football: 'Futebol',
      afl: 'Futebol australiano',
      baseball: 'Beisebol',
      basketball: 'Basquete',
      'formula-1': 'Fórmula 1',
      handball: 'Handebol',
      hockey: 'Hóquei',
      mma: 'MMA',
      nba: 'NBA',
      'american-football': 'Futebol americano',
      rugby: 'Rúgbi',
      volleyball: 'Vôlei',
    },
    postgameFor: {
      label: 'Fechamento pós-jogo: {api}',
      description:
        'Quando o placar final dos jogos sem ao vivo entra. Fechamento: confere a partir do fim previsto. Tempo real: desde o apito. Desligado: só na agenda do dia seguinte. No futebol, vale para as ligas fora do ao vivo.',
    },
    postgameIntervalFor: {
      label: 'Intervalo do pós-jogo: {api}',
      description:
        'Minutos entre uma consulta e outra da lista do dia (1 para tempo real). No tempo real, a data sem jogo que ainda possa estar em campo é consultada a cada 15 min, se este intervalo for menor. Cada consulta gasta 1 chamada da cota do esporte.',
    },
    mirrorPeriodsFor: {
      label: 'Períodos do espelho: {api}',
      description: 'Só o que difere do padrão do código, no formato endpoint=t1,t2,t3 (off = desligado).',
    },
    modulesFor: {
      label: 'Módulos por tier: {api}',
      description:
        'Módulos do sync diário, do ao vivo e dos agentes ligados por tier, só o que difere do padrão do código, no formato modulo=on,off,off. Os do espelho ficam nos períodos do espelho.',
    },
    modules: {
      intro:
        'Um frame por esporte, uma linha por tier. Cada switch liga ou desliga um módulo de dados naquele tier; ao lado, o custo medido nos últimos {days} dias (ledger da api-sports) e a estimativa do espelho para o tier. Salvar grava as flags da API e fica no histórico com quem mudou.',
      introNoLedger:
        'Um frame por esporte, uma linha por tier. Cada switch liga ou desliga um módulo de dados naquele tier. Sem ledger ainda: o custo medido aparece depois das primeiras execuções.',
      plan: 'Plano {plan} · {limit} chamadas/dia',
      noPlan: 'Plano desconhecido',
      measuredTotal: '{calls} {calls|chamada|chamadas}/dia nos módulos',
      measuredWindow: 'média dos últimos {days} dias',
      measuredApi: 'API inteira {calls}/dia',
      noLedger: 'sem medição',
      allTiers: 'Todos os tiers',
      tier: 'Tier {tier}',
      tierLast: 'Tier {tier}+',
      rowSummary: '{on} de {total} ligados',
      rowEstimate: 'espelho ≈ {calls}/dia',
      measured: '{calls}/dia medidos',
      measuredAllTiers: 'todos os tiers (o ledger não separa)',
      estimated: 'neste tier ≈ {calls}/dia',
      aiCost: 'IA: sem cota da api-sports',
      period: 'a cada {days} d',
      fixed: 'sempre ligado',
      notCovered: 'Sem switch neste tier (o job não cobre): {names}.',
      pending: 'Mudanças pendentes em {keys}.',
      noChanges: 'Sem mudanças pendentes.',
      discard: 'Desfazer',
      save: 'Salvar módulos',
      saveTitle: 'Salvar os módulos de {api}?',
      saveBody:
        'Vale na próxima execução de cada job; o ao vivo relê em até 1 minuto. Fica no histórico com o seu e-mail. O que será gravado:',
      emptyValue: '(padrão)',
      saved: 'Módulos de {api} salvos.',
      partial: 'parcial',
      partialHint:
        'Parte dos endpoints deste módulo está desligada endpoint a endpoint na página do espelho.',
      openMirror: 'Abrir no Espelho',
      liveHint:
        'Quem entra no ao vivo é a prioridade mínima (LIVE_MIN_PRIORITY); o tier só filtra. Ligar o tier 3 não põe jogos tier 3 no ao vivo se a prioridade deles for baixa.',
      openLive: 'Abrir Ao vivo',
      caps: {
        title: 'Tetos diários',
        description:
          'Quantas chamadas por dia cada passo do sync diário pode gastar, abaixo dos módulos que ele governa. Vale na próxima execução.',
        unlimited: 'Ilimitado',
        noCap: 'sem teto',
        planDefault: 'padrão do plano {plan}: {value}',
        max: 'O slider vai até {max}, a cota diária do plano',
        valueCalls: '{value} chamadas/dia',
        valuePages: '{value} páginas/dia',
        governs: 'Vale para: {modules}',
        rotationWarning:
          'Afastamentos ou títulos ligados fora do tier 1 dividem este teto com os elencos: no padrão, o tier 1 passa a atrasar (o /sidelined volta a cada 2 dias). Suba o teto ou deixe ilimitado.',
        explain: {
          DAILY_MAX_DETAILS:
            'Detalhe dos jogos encerrados (escalação, eventos e estatísticas), 20 jogos por chamada, nos tiers ligados em "Escalação, eventos e estatísticas do jogo". Com teto baixo, os jogos de ontem ficam sem escalação e eventos até caber no dia seguinte; o tier 1 e os clássicos passam na frente, o tier 3 fica por último. Com tiers 1 a 3 ligados a demanda normal é cerca de 60 a 100 chamadas por dia (pico de fim de semana maior).',
          DAILY_ROTATION_CALLS:
            'Rodízio de pessoas: elencos, técnicos e transferências dos times (tier 1 por padrão) e afastamentos e títulos das pessoas desses elencos. Um teto só, dividido pelo ritmo de cada endpoint. No tier 1 a demanda normal é cerca de 965 chamadas por dia; ligar afastamentos nos tiers 2 e 3 soma cerca de 590 e títulos cerca de 275. Abaixo da demanda, os itens envelhecem e o dado de 30 dias depois precisa de carga manual.',
          DAILY_SEASON_LISTS:
            'Relista da temporada em jogo (fixtures?league&season) nos tiers ligados em "Relista da temporada": tier 1 a cada 2 dias, os demais a cada 7. Traz remarcações e chaves de copa antes da véspera. Demanda normal com tiers 1 a 3: cerca de 150 chamadas por dia. Abaixo disso, as temporadas revezam e algumas ficam sem a lista atualizada.',
          DAILY_PLAYER_STATS_PAGES:
            'Números dos jogadores da temporada (players?league&season, 20 jogadores por página) nos tiers ligados em "Números dos jogadores na temporada": tier 1 a cada 3 dias, os demais a cada 7. Alimenta artilharia e perfil do jogador. Demanda normal com tiers 1 a 3: cerca de 630 páginas por dia. Abaixo disso, a passada corta e continua no dia seguinte.',
        } as Record<string, string>,
      },
      names: {
        agenda: 'Agenda do dia',
        'injuries-day': 'Lesões do dia',
        'season-list': 'Relista da temporada',
        'match-detail': 'Escalação, eventos e estatísticas do jogo',
        live: 'Ao vivo',
        'people-rotation': 'Elenco, técnicos e transferências',
        'people-mirror': 'Elenco, técnicos e transferências',
        'injuries-season': 'Lesões por temporada',
        sidelined: 'Afastamentos (histórico)',
        trophies: 'Títulos de pessoa',
        predictions: 'Palpites',
        odds: 'Odds',
        'team-stats': 'Estatísticas de time',
        h2h: 'Confronto direto dos clássicos',
        'top-players': 'Artilharia, assistências e cartões',
        standings: 'Classificação',
        'rounds-teams': 'Rodadas e times',
        venues: 'Estádios',
        'player-stats': 'Números dos jogadores na temporada',
        reference: 'Referência',
        wtw: 'Onde assistir',
        'ai-content': 'Resumo, cenário e vídeos',
        'ai-context': 'Resumo e cenário de IA (gerador em preparação)',
        season: 'Temporada inteira',
        teams: 'Times',
        'game-stats': 'Estatísticas e eventos por jogo',
        participants: 'Lutadores',
        roster: 'Elenco e números dos jogadores',
        injuries: 'Lesões',
      } as Record<string, string>,
    },
    mirror: {
      settingsTitle: 'Orçamento e prioridade',
      settingsDescription:
        'Quanto da cota de cada API o espelho pode gastar por dia e em que ordem os grupos recebem o orçamento.',
      quotaProduction:
        'Produção: {reserve}% da cota de cada API ficam para o ao vivo; o espelho divide o resto com o sync diário e as cargas.',
      quotaDev:
        'Dev: a conta da api-sports é a mesma da produção e o dev para em {free}% da cota ({reserve}% ficam para a produção), espelho incluído.',
      periodsTitle: 'Períodos por endpoint',
      periodsDescription:
        'De quantos em quantos dias cada endpoint é renovado, por tier da competição. O job roda uma vez por dia: o mínimo é 1 dia; para parar de buscar, desligue. O alerta de frescor (RawEndpointOverdue) usa o mesmo valor.',
      api: 'API',
      groupNames: {
        temporada: 'Referência e temporada atual',
        'palpites-odds': 'Palpites e odds',
        estatisticas: 'Estatísticas de time e clássicos',
        tier3: 'Temporada atual tier 3',
        elencos: 'Elencos tier 2+',
        'por-jogo': 'Por jogo',
        'por-time': 'Por time',
      } as Record<string, string>,
      columns: {
        endpoint: 'Endpoint',
        group: 'Grupo',
        periods: 'Período (dias)',
        requests: 'Pedidos',
        perDay: 'Chamadas/dia',
      },
      tier: 'Tier {tier}',
      tierLast: 'Tier {tier}+',
      allTiers: 'Todos',
      on: 'Ligado',
      budget: 'Orçamento: {budget} chamadas/dia ({percent}% de {limit})',
      budgetFree: 'Orçamento: {budget} chamadas/dia (plano free)',
      noPlan: 'Plano desconhecido: sem cota para comparar.',
      estimate: 'Estimativa: {calls} {calls|chamada|chamadas}/dia',
      overBudget:
        'A estimativa passa do orçamento: o rodízio renova primeiro os grupos de cima e os itens mais velhos, e o resto atrasa.',
      overFree: 'O orçamento passa da parte livre da cota ({free}%).',
      inventory: 'Pedidos contados na execução de {when}.',
      inventoryOtherPlan:
        'A contagem é do plano {from} e o plano agora é {to}: a estimativa volta depois da próxima execução (ou de um sync:mirror --plan, que não chama o fornecedor).',
      noInventory:
        'O espelho ainda não gravou o inventário desta API: a estimativa aparece depois da próxima execução (ou de um sync:mirror --plan, que não chama o fornecedor).',
      invalid: 'Use um número inteiro de {min} a {max} dias (0 não vale: desligue).',
      changed: 'alterado',
      save: 'Salvar períodos',
      saveTitle: 'Salvar os períodos de {api}?',
      saveBody:
        'A estimativa passa a {calls} {calls|chamada|chamadas}/dia (orçamento de {budget}). Vale na próxima execução do sync:mirror.',
      discard: 'Descartar',
      reset: 'Voltar ao padrão',
      resetTitle: 'Voltar os períodos de {api} ao padrão?',
      resetBody: 'A sobrescrita do painel sai e voltam a valer o .env da VPS ou o padrão do código.',
    },
    planFor: {
      label: 'Plano: {api}',
      description: 'Plano contratado desta API. Vazio herda o plano padrão.',
    },
    tasks: {
      types: {
        'example.echo': {
          label: 'Exemplo da fila',
          description: 'Devolve a mensagem em lotes e grava o checkpoint a cada um. Não muda dado nenhum.',
        },
        'assets.import': {
          label: 'Importar acervo de escudos',
          description:
            'Importa o acervo de escudos de um pacote no S3: liga os escudos do manifesto aos times e competições e desliga os que saíram. Em lotes por país.',
        },
        'assets.mirror': {
          label: 'Espelhar mídia',
          description:
            'Espelha no S3 os logos, bandeiras e fotos que faltam (CDN de mídia; não gasta cota da API), retomando do cursor por tipo de asset.',
        },
        'load.historical': {
          label: 'Carga histórica',
          description:
            'Carga histórica do futebol: temporadas, detalhes, pessoas e perfis, em lotes por liga. Gasta cota; quando a cota do dia acaba, volta à fila para o dia seguinte.',
        },
        'backfill.normalize': {
          label: 'Reprocessar o raw',
          description:
            'Reprocessa o raw do futebol para o core (normalização completa), um endpoint por lote. Não chama o fornecedor.',
        },
        'backfill.standings': {
          label: 'Recalcular tabelas',
          description:
            'Recalcula as tabelas a partir dos resultados do core, em lotes de temporadas. Não chama o fornecedor.',
        },
        'tenant.verify_domain': {
          label: 'Comprovar domínio',
          description:
            'Confere o registro TXT _galaxie-verify.<host> de um domínio da marca e marca o domínio como comprovado quando o valor bate.',
        },
        'tenant.lifecycle': {
          label: 'Ciclo de vida dos clientes',
          description:
            'Trial vencido, inadimplência e suspensão dos clientes, e a reconferência diária dos domínios comprovados. Não apaga nada.',
        },
        'billing.usage_alerts': {
          label: 'Avisos de uso',
          description: 'Avisos de 80%, 100% e excedente das faixas do mês. Nunca desliga nada.',
        },
        'billing.close_month': {
          label: 'Fechamento do mês',
          description:
            'Extrato de uso do mês anterior e excedente no Billing Meter do Stripe. Nunca apaga nada.',
        },
      },
      title: 'Tarefas',
      description:
        'Trabalho avulso e longo na fila (carga, backfill, acervo, espelho), retomado do checkpoint se o contêiner cair. O que apaga, troca ou religa dados roda primeiro em prévia; a execução de verdade sai da aprovação de um admin.',
      enqueue: 'Enfileirar',
      limit: 'As {n} mais recentes. O resto: gs tarefa listar.',
      unavailable: 'A fila de tarefas ainda não existe neste banco (migration pendente).',
      filters: {
        all: 'Todas',
        awaiting: 'Aguardando aprovação',
        pendente: 'Pendentes',
        retomada: 'Retomadas',
        rodando: 'Rodando',
        falha: 'Falhas',
        concluida: 'Concluídas',
        cancelada: 'Canceladas',
      },
      states: {
        pendente: 'Pendente',
        retomada: 'Retomada',
        rodando: 'Rodando',
        concluida: 'Concluída',
        falha: 'Falha',
        cancelada: 'Cancelada',
        outro: 'Outro',
      },
      awaitingBadge: 'Aguarda aprovação',
      previewBadge: 'Prévia',
      approvedBadge: 'Aprovada',
      destructiveBadge: 'Destrutiva',
      columns: {
        type: 'Tipo',
        state: 'Estado',
        priority: 'Prioridade',
        attempts: 'Tentativas',
        age: 'Idade',
        worker: 'Worker',
        progress: 'Progresso',
        actions: 'Ações',
      },
      workers: {
        title: 'Workers',
        description:
          'Quem executa a fila agora, pelas concessões no banco: o worker renova a cada 30 s, e a concessão vence em 90 s sem renovar.',
        none: 'Nenhum worker tomou tarefa nas últimas 24 h. Confira o serviço worker (docker compose ps worker).',
        states: { busy: 'Rodando', idle: 'Ocioso', expired: 'Concessão vencida' },
        task: 'tentativa {attempt}',
        batch: 'Lote: {batch}',
        renewed: 'Concessão renovada {when}, vale até {until}',
        lastSeen: 'Última tarefa encerrada {when}',
        expiredHint:
          'O worker parou de renovar (caiu ou travou): a tarefa volta à fila com o checkpoint, e outro worker a retoma.',
      },
      empty: 'Nenhuma tarefa na fila.',
      emptyFilter: 'Nenhuma tarefa neste estado.',
      view: 'Ver',
      progressOf: '{done} de {total}',
      detail: {
        title: 'Tarefa {type}',
        requested: 'Pedida {when} por {who}',
        loading: 'Carregando a tarefa…',
        attempts: 'Tentativa {n} de {max}',
        worker: 'Worker {worker}, concessão até {until}',
        finished: 'Encerrada {when}',
        approvedFrom: 'Execução aprovada da prévia {id}',
        reprocessOf: 'Reprocessa a tarefa {id}',
        detail: 'Detalhe',
        lastError: 'Último erro',
        params: 'Parâmetros',
        noParams: 'Sem parâmetros.',
        progress: 'Progresso',
        batch: 'Lote: {batch}',
        preview: 'Prévia',
        previewHint: 'O que a execução de verdade vai mudar. Nada mudou ainda.',
        previewPending: 'A prévia ainda não terminou: o plano aparece aqui quando concluir.',
        counts: 'Contagens',
        sample: 'Amostra',
        log: 'Log',
        checkpoint: 'Checkpoint',
        noCheckpoint: 'Nenhum checkpoint gravado.',
        runs: 'Execuções',
        noRuns: 'Ainda não rodou.',
        resumed: 'retomada',
        approvals: 'Execução aprovada',
        reprocesses: 'Reprocessamentos',
        linked: '{status}, por {who}, {when}',
        open: 'Abrir',
      },
      actions: {
        cancel: 'Cancelar tarefa',
        cancelTitle: 'Cancelar a tarefa {type}?',
        cancelBody: 'Ela sai da fila e não roda. Para rodar depois, reprocesse.',
        reprocess: 'Reprocessar',
        reprocessTitle: 'Reprocessar a tarefa {type}?',
        reprocessBody: 'Entra na fila uma tarefa nova com os mesmos parâmetros, ligada a esta.',
        reprocessPreviewBody:
          'Este tipo apaga, troca ou religa dados: o reprocessamento entra como prévia, e a execução de verdade precisa de nova aprovação.',
        approve: 'Aprovar e executar',
        approveTitle: 'Aprovar a execução de {type}?',
        approveBody:
          'Entra na fila a execução de verdade, com os mesmos parâmetros da prévia. Confira o plano da prévia: é ele que vai ser aplicado.',
        back: 'Voltar',
      },
      form: {
        title: 'Enfileirar tarefa',
        description:
          'Os parâmetros seguem o tipo escolhido e são conferidos no servidor antes de entrar na fila.',
        type: 'Tipo',
        priority: 'Prioridade',
        priorityHint: 'Maior sai primeiro (padrão 0).',
        preview: 'Só a prévia',
        previewHint: 'Conta e amostra o que mudaria, sem mudar nada. Depois, aprove a execução.',
        previewRequired: 'Este tipo apaga, troca ou religa dados: entra só em prévia.',
        noPreview: 'Este tipo não tem prévia: roda direto.',
        optional: 'opcional',
        defaultValue: 'padrão {value}',
        json: 'Em JSON.',
        submit: 'Enfileirar',
        cancel: 'Cancelar',
        noTypes: 'Nenhum tipo de tarefa registrado.',
      },
      feedback: {
        queued: 'Tarefa na fila.',
        previewQueued: 'Prévia na fila. Quando concluir, o plano aparece aqui para aprovar.',
        canceled: 'Tarefa cancelada.',
        reprocessed: 'Reprocessamento na fila.',
        approved: 'Execução aprovada e na fila.',
      },
      errors: {
        tipo_desconhecido: 'Tipo de tarefa desconhecido.',
        params_invalidos: 'Parâmetros inválidos.',
        param_reservado: 'Esse parâmetro é preenchido pelo sistema.',
        previa_obrigatoria: 'Este tipo apaga, troca ou religa dados: enfileire em prévia e aprove depois.',
        sem_previa: 'Este tipo não tem modo prévia.',
        nao_encontrada: 'Tarefa não encontrada.',
        nao_pendente: 'Só a tarefa pendente pode ser cancelada.',
        nao_encerrada: 'A tarefa ainda não encerrou: espere ou cancele antes de reprocessar.',
        nao_e_previa: 'Esta tarefa não é uma prévia.',
        previa_nao_concluida: 'Só a prévia concluída pode ser aprovada.',
        previa_sem_resultado: 'A prévia não gravou o plano: reprocesse a prévia.',
        ja_aprovada: 'Esta prévia já foi aprovada.',
        invalidInput: 'Pedido inválido.',
        unknown: 'Não foi possível concluir.',
      },
    },
    blocks: {
      changed: 'alterado',
      required: 'Obrigatório',
      invalid: 'inválido',
      rowMenu: 'Mais ações: {name}',
      resetToEnv: 'Voltar ao padrão do .env',
      viewHistory: 'Ver no histórico',
      undo: 'Desfazer',
      save: 'Salvar',
      pendingCount: 'Alterações sem salvar: {count}',
      saveTitle: 'Salvar {count} {count|alteração|alterações}?',
      saveBody: '{changes}. Cada chave fica registrada no histórico.',
      sports: {
        postgameTitle: 'Pós-jogo por esporte',
        postgameDescription:
          'Fecha o jogo depois do apito: placar final, estatísticas e lances. Um esporte por linha; a Fórmula 1 tem pipeline próprio.',
        postgameOn: '{mode}: consulta a cada {minutes} min.',
        postgameOff: 'Desligado: o resultado vem só na agenda do dia seguinte.',
        mode: 'Modo do pós-jogo: {sport}',
        interval: 'Minutos entre consultas: {sport}',
        toggle: 'Pós-jogo: {sport}',
        turnAllOff: 'Desligar todos',
        turnAllOn: 'Ligar todos',
        allOffTitle: 'Desligar o pós-jogo de todos os esportes?',
        allOffBody:
          '{count|O|Os} {count} {count|esporte ligado passa|esportes ligados passam} a ter o resultado só na agenda do dia seguinte. Cada esporte fica registrado no histórico.',
        allOnTitle: 'Ligar o pós-jogo de todos os esportes?',
        allOnBody:
          '{count|O|Os} {count} {count|esporte desligado volta|esportes desligados voltam} ao modo do .env ou ao fechamento.',
        planTitle: 'Plano por esporte',
        planDescription: 'Plano contratado de cada API. Sem plano próprio, o esporte herda o plano padrão.',
        planOf: 'Plano: {sport}',
        inherits: 'herda o padrão',
        resetBody:
          'A sobrescrita do painel sai destas chaves e volta a valer o .env da VPS ou o padrão do código: {keys}. Cada chave fica registrada no histórico.',
        bulkBlocked: 'Salve ou desfaça as alterações antes de ligar ou desligar todos.',
      },
      mirror: {
        title: 'Períodos por esporte',
        description:
          'Um esporte por linha: quantas chamadas por dia o espelho estima com os períodos gravados. Escolha o esporte para editar os períodos de cada endpoint.',
        estimate: '~{calls} {calls|chamada|chamadas}/dia',
        noInventory: 'sem inventário',
        edit: 'Editar períodos',
        editOf: 'Editar períodos: {sport}',
        editing: 'Editando',
        periodsOf: 'Períodos por endpoint · {sport}',
      },
      jobs: {
        title: 'Agenda dos jobs',
        description:
          'Quando cada job roda (cron de 5 campos, em UTC), agrupado por área. O agendador relê a agenda a cada 30 segundos.',
        search: 'Buscar job…',
        searchLabel: 'Buscar na agenda dos jobs',
        empty: 'Nenhum job com esse nome.',
        state: 'Estado',
        on: 'Ligado',
        off: 'Desligado',
        edit: 'Editar agenda',
        editTitle: 'Agenda: {name}',
        others: 'Outros ajustes da agenda',
        areas: {
          live: 'Ao vivo',
          data: 'Dados',
          ai: 'IA',
          content: 'Conteúdo',
          maintenance: 'Manutenção',
        },
      },
      status: {
        configured: 'Configurada',
        missing: 'Faltando',
        expiresIn: 'Vence em {days} {days|dia|dias}',
        online: 'No ar',
        offline: 'Fora do ar',
        endsWith: 'termina em {hint}',
        menu: 'Ações: {name}',
        change: 'Trocar',
        test: 'Testar',
        changeTitle: 'Trocar {name}',
        changeBody:
          'Esta chave fica só no .env da VPS: ela abre o cofre, o login ou o banco e não pode ser guardada no banco. Troque lá ({keys}) e reinicie: {services}.',
        serverOnly: 'Só no servidor',
        inPanel: 'Pelo painel',
        inEnv: 'Pelo .env',
        unreadable: 'Não abre com a chave atual',
        resetToEnv: 'Voltar ao .env',
        reseal: 'Recifrar com a chave atual',
        resealHint: 'Há chaves gravadas com a chave de cifra antiga.',
        close: 'Fechar',
        credentialsTitle: 'Credenciais',
        credentialsDescription:
          'Todas as chaves num lugar só. O valor nunca aparece: só se está configurada.',
        groups: {
          sports: { title: 'Dados esportivos', description: 'Fornecedor e vídeos.' },
          ai: {
            title: 'Inteligência artificial',
            description: 'Provedores usados pela IA interna e pela Cosmos.',
          },
          infra: {
            title: 'Infraestrutura',
            description: 'Armazenamento, e-mail, login, métricas e assinatura dos webhooks.',
          },
          payments: { title: 'Pagamentos', description: 'Stripe da Cosmos AI e, depois, das assinaturas.' },
          age: {
            title: 'Verificação de idade',
            description: 'Conta da Galaxie no Didit (módulo de verificação de idade).',
          },
        },
        servicesTitle: 'Status dos serviços',
        servicesDescription: 'Cada contêiner relata o próprio estado; a API relata só ao subir.',
      },
      integrations: {
        connected: 'Conectado',
        disconnected: 'Desconectado',
        attention: 'Precisa de atenção',
        openCredentials: 'Ir para Credenciais',
        github: {
          name: 'GitHub',
          description: 'O botão "Sugerir ou reportar algo" abre issue na repo {repo}.',
          noRepo: 'O botão "Sugerir ou reportar algo" abre issue na repo de sugestões (ainda sem repo).',
          unreadable: 'O token gravado não abre com a chave deste contêiner: grave de novo.',
          feedbackLocked: 'Conecte o GitHub (repo e token) para ligar o botão.',
        },
      },
      ai: {
        budgetTitle: 'Orçamento da IA interna',
        today: 'Hoje, {day}',
        rulerMarks: 'Marcas de referência',
        pricingTitle: 'Tabela de preços',
        pricingChecked: 'Conferida em',
        pricingOk: 'Nenhum aviso: preços conferidos há menos de 60 dias e sem mudança nos próximos 30.',
        pricingStale:
          'Preços de {provider} conferidos há {days} {days|dia|dias} ({date}): confira a página oficial e atualize config/ai-pricing.yaml.',
        pricingChange:
          '{model} muda de preço em {date} (daqui a {days} {days|dia|dias}): US$ {input}/{output} por 1 milhão de tokens. Entra sozinho no dia.',
        pricingUnpriced:
          '{model} está em uso sem preço próprio: o teto usa o preço mais caro do provedor. Inclua o preço em AI_MODEL_PRICES.',
        spendTitle: 'Gasto do dia',
        capBadge: 'teto US$ {cap}',
        noCap: 'sem teto',
        ofCap: '{percent}% do teto · vira às {start} ({timeZone})',
        noCapTurn: 'Sem teto · vira às {start} ({timeZone})',
        others: 'Outros',
        noSpend: 'Nenhum gasto hoje.',
        bandsTitle: 'Faixas de prioridade',
        bandsDescription:
          'Escolha a faixa para mudar a parte dela no teto. Cada faixa só gasta a sua parte: a que acaba para primeiro.',
        bandShare: '{share}% do teto',
        modelsTitle: 'Modelo de cada agente',
        modelsDescription: 'Provedor e modelo de cada agente. Vazio usa o padrão do provedor.',
        inUse: 'Em uso: {model}',
        agents: {
          general: 'Geral: nível leve, padrão e pesquisa',
          review: 'Revisão de grades',
          channels: 'Onde Assistir: canais',
          matchChannel: 'Onde Assistir: canal do jogo',
          rights: 'Onde Assistir: direitos',
          context: 'Contexto e resumo dos jogos',
          curator: 'Curadoria',
          f1: 'Fórmula 1: biografias e perfis',
          wtw: 'Onde Assistir: alocação por rodada',
          lineups: 'Grades e ofertas das operadoras',
        },
      },
    },
    aiPolicy: {
      title: 'Política de IA',
      description:
        'Como o teto diário em US$ se divide por prioridade. Cada chamada desconta só da sua faixa; a faixa que acaba não pega saldo de outra e o job segue com o texto determinístico.',
      bands: {
        p0: {
          label: 'P0 · futebol LATAM',
          description:
            'Competições com audiência acima do corte num mercado da região (Brasileirão, Libertadores, Liga MX…).',
        },
        reserve: {
          label: 'Reserva da P0',
          description: 'Colchão que só a P0 usa depois de gastar a própria faixa, para o dia de pico.',
        },
        p1: {
          label: 'P1 · resto do futebol',
          description:
            'Futebol que o produto cobre com audiência abaixo do corte (as europeias, por exemplo).',
        },
        clients: {
          label: 'Clientes e grade',
          description: 'Listas de canais dos clientes e a grade das operadoras.',
        },
        rest: {
          label: 'Resto',
          description: 'Agentes editoriais e de revisão e competições sem audiência na região.',
        },
        manual: {
          label: 'Execução manual',
          description: 'Qualquer comando rodado fora do scheduler, seja qual for o agente.',
        },
      },
      total: 'Total: {sum}%',
      totalInvalid: 'As faixas precisam somar 100% (agora: {sum}%).',
      unlimited: 'Sem limite',
      unlimitedHint: 'Sem teto global, as faixas também ficam sem teto.',
      spent: 'hoje US$ {used} de US$ {limit}',
      spentNoLimit: 'hoje US$ {used} (sem teto)',
      reserveIn: 'dentro do teto da P0',
      day: 'Dia de orçamento {day}: vira às {start} ({timeZone}).',
      save: 'Salvar política',
      saved: 'Política de IA salva',
      reset: 'Desfazer',
      resetDefault: 'Voltar ao padrão',
      resetDone: 'Política de IA de volta ao padrão',
      resetConfirmBody:
        'As sobrescritas do painel das faixas, do teto global em US$ e do corte P0/P1 são apagadas e volta a valer o env ou o padrão do código. Muda o custo da IA a partir da próxima chamada.',
      confirmCost: 'Estas flags afetam o custo da IA.',
      dailyUsd: {
        label: 'Teto global (US$/dia)',
        description: 'O máximo que a IA gasta por dia somando todas as faixas.',
      },
      minAudience: {
        label: 'Corte P0/P1 (audiência mínima)',
        description: 'Pontos de audiência a partir dos quais a competição é P0; abaixo, com audiência, é P1.',
      },
    },
    /** Busca de ajustes (#1071): grupos da paleta ⌘K e do campo do menu de Ajustes. */
    search: {
      settings: 'Ajustes',
      pages: 'Páginas',
      placeholder: 'Buscar ajuste…',
      soon: 'Em breve',
      secret: 'credencial',
      openHint: 'abre a página no ajuste',
      tip: 'Também acha pela chave: “AI_DAILY”, sem acento: “orcamento”',
    },
    /** Topo comum das páginas de Ajustes (#1072). */
    pageChrome: {
      breadcrumb: 'Caminho',
      root: 'Ajustes',
      updated: 'Atualizado {when}',
      refresh: 'Atualizar',
      filter: {
        label: 'Quais ajustes mostrar',
        all: 'Todos',
        changed: 'Alterados no painel ({count})',
        none: 'Nenhum alterado',
        hint: 'Só as linhas cujo valor veio do painel e sobrescreve o .env.',
        empty: 'Nenhum ajuste desta página foi alterado no painel.',
      },
      onThisPage: 'Nesta página',
      job: 'Job {job}',
      history: 'Histórico desta área',
    },
    /** Início de Ajustes (#1073): só o que pede ação. */
    home: {
      title: 'Início',
      groupsTitle: 'Todas as áreas',
      description: 'O que pede ação em Ajustes agora. Cada cartão leva à página onde se resolve.',
      nothing: 'Nada pendente',
      unavailable: 'Sem dados agora',
      soon: 'Em breve',
      cards: {
        review: {
          title: 'Revisão do catálogo',
          description: 'Itens do catálogo esperando revisão.',
          count: { one: '{count} item pendente', other: '{count} itens pendentes' },
        },
        requests: {
          title: 'Pedidos das operadoras',
          description: 'Pedidos de correção das grades ainda abertos.',
          count: { one: '{count} pedido aberto', other: '{count} pedidos abertos' },
        },
        failedJobs: {
          title: 'Jobs com falha',
          description: 'Jobs que falharam nas últimas 24 horas.',
          count: { one: '{count} job com falha', other: '{count} jobs com falha' },
        },
        alerts: {
          title: 'Alertas abertos',
          description: 'Serviços sem sinal e conta de IA com problema.',
          count: { one: '{count} alerta', other: '{count} alertas' },
        },
        credentials: {
          title: 'Credencial faltando',
          description: 'Chaves e segredos que o contêiner não tem.',
          count: { one: '{count} credencial faltando', other: '{count} credenciais faltando' },
        },
        aiCeiling: {
          title: 'IA perto do teto',
          description: 'Gasto de IA de hoje contra o teto diário em US$.',
          near: '{percent}% do teto de hoje',
        },
        signups: {
          title: 'Cadastros a aprovar',
          description: 'Novos cadastros e trials esperando aprovação.',
        },
      },
      recent: {
        title: 'Alterados recentemente',
        description: 'As últimas mudanças feitas no painel.',
        empty: 'Nenhuma mudança no painel ainda.',
        set: '{who} mudou {when}',
        reset: '{who} voltou ao padrão {when}',
        all: 'Ver histórico',
      },
    },
    settings: {
      DAILY_MAX_DETAILS: {
        label: 'Teto diário: detalhe dos encerrados',
        description:
          'Chamadas de fixtures?ids= por dia no sync diário (20 jogos por chamada). Vazio = padrão do plano (free 35, pagos 2.000); unlimited = sem teto.',
      },
      DAILY_ROTATION_CALLS: {
        label: 'Teto diário: rodízio de elencos, afastamentos e títulos',
        description:
          'Chamadas por dia do rodízio de pessoas do sync diário, dividido entre elencos, técnicos, transferências, afastamentos e títulos. Vazio = padrão do plano (free 5, pagos 1.500); unlimited = sem teto.',
      },
      DAILY_SEASON_LISTS: {
        label: 'Teto diário: relista da temporada',
        description:
          'Chamadas de fixtures?league&season por dia no sync diário. Vazio = padrão do plano (free 0, pagos 300); unlimited = sem teto.',
      },
      DAILY_PLAYER_STATS_PAGES: {
        label: 'Teto diário: números dos jogadores',
        description:
          'Páginas de players?league&season por dia no sync diário (1 página = 1 chamada). Vazio = padrão do plano (free 0, pagos 1.000); unlimited = sem teto.',
      },
      MIRROR_BUDGET_PERCENT: {
        label: 'Orçamento do espelho',
        description:
          'Parte da cota diária de cada API paga que o sync:mirror pode gastar (o plano free fica em 10 chamadas). Até 50%: na produção 25% ficam para o ao vivo e o resto é dividido com o sync diário e as cargas.',
        unit: '%',
      },
      MIRROR_GROUP_ORDER_FOOTBALL: {
        label: 'Ordem dos grupos do espelho: futebol',
        description:
          'Cada grupo uma vez, separados por vírgula; o seguinte só recebe o que sobrou do orçamento. temporada (referência e temporada atual), palpites-odds, estatisticas (estatísticas de time e clássicos), tier3 (temporada atual tier 3), elencos (elencos tier 2+).',
      },
      MIRROR_GROUP_ORDER_SPORTS: {
        label: 'Ordem dos grupos do espelho: outros esportes',
        description:
          'Vale para as 11 APIs além do futebol. Cada grupo uma vez, separados por vírgula: temporada (referência e temporada atual), por-jogo, por-time.',
      },
      LIVE_FEATURED: {
        label: 'Detalhe do jogo principal',
        description:
          'Busca escalações, estatísticas e lances do jogo em destaque a cada atualização do ao vivo. Desligado, o ao vivo atualiza só placar e relógio. Automático liga quando a cota do dia comporta (cada atualização passa a custar 2 chamadas).',
      },
      LIVE_MAX_INTERVAL_MINUTES: {
        label: 'Intervalo máximo entre atualizações',
        description:
          'Maior espera aceitável entre duas leituras de um jogo ao vivo. Menor deixa o placar mais fresco e gasta mais cota.',
        unit: 'min',
      },
      LIVE_IDLE_EXIT_MINUTES: {
        label: 'Encerrar o ao vivo ocioso após',
        description:
          'Sem jogo nos próximos minutos, o processo do ao vivo sai e o agendador o reinicia na próxima janela.',
        unit: 'min',
      },
      POSTGAME_MAX_CALLS_DAY: {
        label: 'Teto do pós-jogo por esporte',
        description:
          'Chamadas por dia que o fechamento pós-jogo pode gastar em cada esporte, além da agenda diária. No teto, o resto do dia fica para a agenda do dia seguinte.',
      },
      LIVE_MIN_PRIORITY: {
        label: 'Ligas acompanhadas ao vivo',
        description:
          'Menor prioridade de liga que o ao vivo acompanha. Com cota folgada, incluir as baixas evita jogos marcados como ao vivo sem placar.',
      },
      LIVE_PROTECT_DAILY: {
        label: 'Chamadas reservadas ao sync diário',
        description:
          'Chamadas do dia que o ao vivo nunca usa. Vazio segue o que o controle de cota planejou.',
        unit: 'chamadas',
      },
      LIVE_POLL_INTERVAL_SECONDS: {
        label: 'Frescor esperado do ao vivo',
        description: 'Usado pela API para alertar quando o dado ao vivo atrasa.',
        unit: 's',
      },
      AI_JOB_WTW_RUN_LIMIT: {
        label: 'Onde Assistir: jogos por execução',
        description: 'Quantos jogos o Onde Assistir confere a cada rodada do job.',
      },
      AI_JOB_WTW_RUN_CALLS: {
        label: 'Onde Assistir: pesquisas de IA por execução',
        description: 'Teto de chamadas ao modelo em cada rodada do job do Onde Assistir.',
      },
      AI_JOB_WTW_CHANNEL_CALLS: {
        label: 'Canal do jogo: pesquisas de IA por execução',
        description: 'Teto de chamadas ao modelo em cada rodada da busca do canal pela escala.',
      },
      AI_JOB_WTW_RIGHTS_CALLS: {
        label: 'Direitos de transmissão: pesquisas por execução',
        description: 'Teto de pesquisas de direitos por competição em cada rodada (duas por dia).',
      },
      AI_JOB_REVIEW_MAX: {
        label: 'Revisão semântica: sugestões por execução',
        description: 'Quantas sugestões de edição a IA decide em cada rodada.',
      },
      AI_JOB_LINEUPS_REVISIT_DAYS: {
        label: 'Grade de canais: revisitar depois de',
        description: 'Idade mínima do que foi visto para entrar na revisita semanal.',
        unit: 'dias',
      },
      AI_JOB_LINEUPS_REVISIT_MAX: {
        label: 'Grade de canais: chamadas de IA na revisita',
        description: 'Teto de chamadas ao modelo em cada revisita semanal.',
      },
      AI_JOB_LINEUPS_REVISIT_MAX_PAGES: {
        label: 'Grade de canais: páginas na revisita',
        description: 'Páginas buscadas em cada revisita semanal; o resto fica para a semana seguinte.',
      },
      AI_JOB_LINEUPS_PAGES_MAX_PAGES: {
        label: 'Página oficial do plano: páginas por execução',
        description: 'Páginas de planos lidas em cada rodada diária (sem IA, com cache de 25 dias).',
      },
      AI_JOB_CHANNEL_LISTS_MAX: {
        label: 'Listas de canais do cliente: listas por execução',
        description: 'Quantas listas pendentes a IA confere em cada rodada.',
      },
      CHANGE_FEED_RETENTION_DAYS: {
        label: 'Retenção do feed de mudanças',
        description: 'Por quantos dias as mudanças ficam no feed antes da limpeza.',
        unit: 'dias',
      },
      EXPLORE_MIN_INTERVAL_SEC: {
        label: 'Intervalo mínimo do resumo da home',
        description:
          'Mudança de jogo só refaz o resumo do Explorar depois disso desde a última conta. 0 = sem freio; a conta de 10 em 10 min continua.',
        unit: 's',
      },
      AI_PROVIDER: {
        label: 'Provedor de IA',
        description: 'Quem escreve os textos dos agentes. Trocar exige a chave do novo provedor configurada.',
      },
      AI_MODEL_LIGHT: {
        label: 'Modelo leve',
        description: 'Tarefas curtas e de alto volume: classificação e revalidações.',
      },
      AI_MODEL_STANDARD: { label: 'Modelo padrão', description: 'Resumos pós-jogo e cenários pré-jogo.' },
      AI_MODEL_RESEARCH: { label: 'Modelo de pesquisa', description: 'Pesquisa na web do Onde Assistir.' },
      AI_STATUS: {
        label: 'IA',
        description:
          'Chave geral: ligada ou desligada para todos os agentes. Desligada, nenhuma chamada sai para o provedor (nem a dos agentes com agente=on) e os agentes seguem só com texto determinístico.',
      },
      RECAP_INPUT_MAX_AGE_HOURS: {
        label: 'Revisão completa do resumo',
        description:
          'O resumo pós-jogo pula o jogo cujos dados não mudaram desde a última conferência. Passadas estas horas, confere tudo de novo mesmo sem mudança.',
        unit: 'h',
      },
      AI_AGENT_STATUS: {
        label: 'IA por agente',
        description:
          'Desliga a IA de agentes específicos com a IA ligada, no formato agente=on|off separado por vírgula (ex.: wtw=off). agente=on e agente fora da lista seguem o estado global: com a IA desligada, todos ficam desligados. Vazio: todos seguem o global.',
      },
      AI_DAILY_TOKEN_BUDGET: {
        label: 'Orçamento diário de tokens',
        description:
          'Teto de tokens por dia (UTC), somando todos os agentes: um número, ou "Sem limite". Ao bater, os agentes seguem só com texto determinístico. 0 não é aceito: para desligar a IA, use o estado da IA.',
        unit: 'tokens',
      },
      AI_DAILY_USD_BUDGET: {
        label: 'Orçamento diário em US$',
        description:
          'Teto de gasto de IA por dia (UTC), somando todos os agentes: tokens e buscas na web (a busca do Google no Gemini é cobrada por consulta). Ao bater, os agentes seguem só com texto determinístico. Um número, ou "Sem limite"; 0 não é aceito (para desligar a IA, use o estado da IA).',
        unit: 'US$',
      },
      AI_AGENT_USD_BUDGETS: {
        label: 'Teto diário por agente',
        description:
          'US$ por dia de cada agente, no formato agente=valor separado por vírgula (ex.: lineups=2,wtw=unlimited). O agente que bate o teto fica sem IA até a virada do dia UTC; unlimited tira o teto próprio; agente fora da lista fica com o teto do código ou, sem ele, com o teto padrão do agente novo. A lista mescla agente a agente sobre os padrões do código: só os agentes listados mudam. 0 não é aceito: para desligar um agente, use a IA por agente. Vazio usa o padrão.',
      },
      AI_AGENT_DEFAULT_USD_BUDGET: {
        label: 'Teto diário do agente novo',
        description:
          'US$ por dia de cada agente que não está no teto por agente (um agente novo, por exemplo): ele tem IA, mas só até este valor, e o log avisa uma vez por dia que ele está no padrão. Um número, ou "Sem limite" (fica só no teto global); 0 não é aceito.',
        unit: 'US$',
      },
      AI_BAND_SHARES: {
        label: 'Faixas do orçamento de IA',
        description:
          'Porcentagem do teto diário em US$ de cada faixa, no formato faixa=%: p0 (futebol LATAM), reserve (reserva só da P0), p1 (o resto do futebol), clients (clientes e grade), rest (o resto) e manual (execução fora do scheduler). Somam 100. Faixa esgotada não pega saldo de outra. Edite pelo cartão Política de IA.',
      },
      AI_P0_MIN_AUDIENCE: {
        label: 'Corte P0/P1',
        description:
          'Audiência mínima (pontos de config/geo/market-audience.yaml, de 1 a 40) para uma competição ser P0, o futebol LATAM. Abaixo disso, com audiência, é P1.',
        unit: 'pontos',
      },
      AI_BUDGET_DAY_START: {
        label: 'Virada do dia de orçamento',
        description:
          'Horário local (HH:MM) em que todos os tetos de IA recomeçam. O padrão 06:00 deixa a rodada da noite inteira num dia só.',
      },
      AI_BUDGET_TIMEZONE: {
        label: 'Fuso do dia de orçamento',
        description: 'Fuso IANA da virada do dia de orçamento (ex.: America/Sao_Paulo).',
      },
      AI_MAX_SEARCHES_PER_CALL: {
        label: 'Buscas na web por chamada',
        description:
          'Teto de buscas em cada chamada de pesquisa. OpenAI e Anthropic aplicam o teto; o Gemini recebe a instrução, e as chamadas que passarem dele aparecem no Gasto de IA hoje.',
        unit: 'buscas',
      },
      AI_MAX_RETRIES: {
        label: 'Tentativas extras',
        description: 'Quantas vezes repetir uma chamada em erro passageiro do provedor.',
      },
      AI_MODEL_PRICES: {
        label: 'Preço por token',
        description:
          'Preço dos modelos em US$ por 1 milhão de tokens, no formato modelo=entrada/cache/saída separado por vírgula (ex.: deepseek-flash=0.15/0.003/0.6). Vale por cima da tabela do código na conta do gasto e no teto diário em US$; cache vazio usa o preço da entrada, e um quarto valor opcional é a gravação no cache. Serve para corrigir um preço ou incluir um modelo novo sem deploy. Vazio usa a tabela do código.',
      },
      AI_TIMEOUT_MS: {
        label: 'Tempo limite por chamada',
        description: 'Espera máxima por uma resposta do provedor.',
        unit: 'ms',
      },
      AI_REVIEW_PROVIDER: {
        label: 'IA da revisão semântica',
        description:
          'IA que decide as sugestões de edição da Revisão semântica (Ajustes → Revisão). Padrão: Gemini.',
      },
      AI_REVIEW_MODEL: {
        label: 'Modelo da revisão semântica',
        description:
          'Modelo da IA que decide as sugestões de edição. Vazio usa o padrão do provedor escolhido.',
      },
      AI_CHANNELS_PROVIDER: {
        label: 'IA da lista de canais',
        description:
          'IA que confere as sobras do casamento da lista de canais do cliente com os direitos. Padrão: Gemini.',
      },
      AI_CHANNELS_MODEL: {
        label: 'Modelo da lista de canais',
        description: 'Modelo da IA da lista de canais. Vazio usa o padrão do provedor escolhido.',
      },
      AI_CONTEXT_PROVIDER: {
        label: 'IA do contexto e resumo',
        description: 'IA que escreve o cenário pré-jogo e o resumo. Vazio segue a IA geral (AI_PROVIDER).',
      },
      AI_CONTEXT_MODEL: {
        label: 'Modelo do contexto e resumo',
        description:
          'Modelo do nível padrão para o contexto e o resumo. Vazio usa o padrão do provedor escolhido.',
      },
      AI_CURATOR_PROVIDER: {
        label: 'IA da curadoria',
        description:
          'IA que pesquisa com fontes na curadoria. Só provedores com busca na web. Vazio segue a IA geral.',
      },
      AI_CURATOR_MODEL: {
        label: 'Modelo da curadoria',
        description: 'Modelo do nível de pesquisa da curadoria. Vazio usa o padrão do provedor escolhido.',
      },
      AI_F1_PROVIDER: {
        label: 'IA da Fórmula 1',
        description:
          'IA das biografias e perfis dos pilotos (pesquisa com fontes). Só provedores com busca na web. Vazio segue a IA geral.',
      },
      AI_F1_MODEL: {
        label: 'Modelo da Fórmula 1',
        description:
          'Modelo do nível de pesquisa das biografias e perfis. Vazio usa o padrão do provedor escolhido.',
      },
      AI_WTW_PROVIDER: {
        label: 'IA da alocação por rodada',
        description:
          'IA da alocação por rodada do Onde Assistir. Só provedores com busca na web. Vazio segue a IA geral.',
      },
      AI_WTW_MODEL: {
        label: 'Modelo da alocação por rodada',
        description: 'Modelo do nível de pesquisa da alocação. Vazio usa o padrão do provedor escolhido.',
      },
      AI_LINEUPS_PROVIDER: {
        label: 'IA das grades e ofertas',
        description:
          'IA que pesquisa as grades e os planos das operadoras. Só provedores com busca na web. Vazio segue a IA dos direitos por temporada.',
      },
      AI_LINEUPS_MODEL: {
        label: 'Modelo das grades e ofertas',
        description:
          'Modelo do nível de pesquisa das grades. Vazio segue o modelo dos direitos ou o padrão do provedor.',
      },
      WTW_MARKETS: {
        label: 'Mercados ativos',
        description: 'Países em que o Onde Assistir pesquisa onde passa cada jogo.',
      },
      WTW_MIN_RELEVANCE: {
        label: 'Relevância mínima para usar IA',
        description:
          'Só jogos com relevância no mercado a partir deste valor gastam IA na alocação por rodada.',
        unit: '/100',
      },
      WTW_DAILY_USD_PER_MARKET: {
        label: 'Teto diário por mercado',
        description: 'Gasto máximo de IA por país, por dia.',
        unit: 'US$',
      },
      WTW_CHANNEL_WEEKLY_CRON: {
        label: 'Canal do jogo: consulta semanal',
        description:
          'Quando pesquisar o canal dos jogos das rodadas que começam de 3 a 10 dias à frente (a escala sai pelo menos uma semana antes). Uma pesquisa cobre a rodada inteira; jogo com canal confirmado não volta à pesquisa. Padrão: segunda às 06:00 UTC.',
      },
      WTW_CHANNEL_RETRY_OFFSETS: {
        label: 'Canal do jogo: novas tentativas',
        description:
          'Quanto antes do primeiro jogo da rodada tentar de novo, só para os jogos que seguem sem canal confirmado no mercado (ex.: 3d,1d ou 36h; off desliga). A maior também define onde a consulta semanal começa.',
      },
      WTW_CHANNEL_POST: {
        label: 'Canal do jogo: depois do jogo',
        description:
          'Confirma quem transmitiu os jogos encerrados que ficaram sem canal (até 72 horas depois). Também alimenta o onde assistir dos jogos encerrados.',
      },
      AI_RIGHTS_PROVIDER: {
        label: 'Fonte do Onde Assistir (IA)',
        description:
          'IA que descobre quais canais e plataformas transmitem cada competição em cada país, a base do Onde Assistir. Vazio usa o provedor dos demais agentes; Gemini pesquisa com a busca do Google.',
      },
      AI_RIGHTS_MODEL: {
        label: 'Modelo da fonte do Onde Assistir',
        description:
          'Modelo da IA que pesquisa os canais do Onde Assistir. Vazio usa o padrão do provedor escolhido.',
      },
      LINEUP_MIN_REVIEW_STATUS: {
        label: 'Revisão mínima da grade de canais',
        description:
          'Operadoras, planos e streamings do Onde Assistir só aparecem na API a partir deste status editorial (draft, reviewed ou approved).',
      },
      LINEUP_PROMPT_MAX_CHARS: {
        label: 'Texto das páginas por plataforma (grade de canais)',
        description:
          'Para que serve: limita quanto texto das páginas de planos de uma plataforma vai para a IA em cada extração da grade de canais (pesquisa e revisita diária), dividido igualmente entre as páginas; controla o custo por chamada. Custo aproximado: cada 10 mil caracteres são ~2,5 mil tokens de entrada, ~US$ 0,00075 no Gemini Flash-Lite (~US$ 0,011 no padrão de 150 mil). Efeito colateral: o que passa do teto é cortado do fim da página e a IA não vê esses planos, preços e canais; a revisita não marca nada como removido e o corte aparece no log e no resumo da execução.',
        unit: 'caracteres',
      },
      LINEUP_PAGE_MAX_CHARS: {
        label: 'Texto de uma página (grade de canais)',
        description:
          'Teto de uma página sozinha na extração da grade de canais (pesquisa e revisita), dentro do teto por plataforma. O padrão é igual ao da plataforma: só limita quando é menor. O que passa é cortado do fim da página e a IA não vê esses planos e preços; o corte aparece no log e no resumo da execução.',
        unit: 'caracteres',
      },
      YOUTUBE_SEARCH_DAILY_QUOTA: {
        label: 'Buscas por dia no YouTube',
        description:
          'Balde próprio da busca (search.list), contado em consultas: 100 por dia no projeto padrão. Acima disso, só com aumento aprovado pelo Google.',
        unit: 'consultas',
      },
      YOUTUBE_DAILY_QUOTA: {
        label: 'Cota diária do YouTube (geral)',
        description:
          'Unidades por dia das demais chamadas: uploads dos canais, detalhes dos vídeos e dos canais (zera à meia-noite do Pacífico).',
        unit: 'unidades',
      },
      YOUTUBE_QUOTA_RESERVE_PERCENT: {
        label: 'Reserva da cota do YouTube',
        description: 'Parte dos dois baldes que o agente de vídeos nunca gasta.',
        unit: '%',
      },
      RELATED_MARKETS: {
        label: 'Mercados dos vídeos',
        description:
          'Países cuja relevância decide quais jogos ganham vídeos e em que idioma buscar. Vazio usa os mercados do Onde Assistir.',
      },
      RELATED_MIN_RELEVANCE: {
        label: 'Relevância mínima para buscar vídeos',
        description: 'Jogos abaixo disso, em todos os mercados, não gastam a cota do YouTube.',
      },
      RELATED_MAX_VIDEOS: {
        label: 'Máximo de vídeos por jogo',
        description:
          'Vídeos publicados por jogo e idioma. Menos vídeos também reduz o consumo da cota do YouTube.',
        unit: 'vídeos',
      },
      RELATED_MARKET_WEIGHTS: {
        label: 'Peso de cada mercado',
        description:
          'Multiplica a relevância do jogo no mercado na hora de dividir a busca (ex.: BR:1,AR:0.6). Vazio usa o padrão.',
      },
      RELATED_MAX_SEARCHES_PER_EVENT: {
        label: 'Buscas por jogo (total)',
        description:
          'Teto de consultas de busca por jogo, somando todas as rodadas. Os canais oficiais vêm antes e não contam aqui.',
        unit: 'buscas',
      },
      RELATED_MAX_SEARCHES_PER_RUN: {
        label: 'Buscas por jogo em cada rodada',
        description:
          'Consultas por jogo numa rodada; a busca para cedo quando a primeira não traz vídeo aproveitável.',
        unit: 'buscas',
      },
      RELATED_CHANNEL_ENOUGH: {
        label: 'Vídeos oficiais que dispensam a busca',
        description:
          'Com este número de vídeos aproveitáveis nos canais oficiais (clubes, liga, emissoras), o jogo não gasta busca.',
        unit: 'vídeos',
      },
      RELATED_CHANNEL_REFRESH_MINUTES: {
        label: 'Releitura dos canais oficiais',
        description:
          'Entre as buscas, os uploads dos canais do jogo são lidos de novo a cada intervalo. 0 lê em toda rodada.',
        unit: 'min',
      },
      RELATED_REVALIDATE_MINUTES: {
        label: 'Revalidação dos vídeos',
        description:
          'Os vídeos guardados são conferidos (fora do ar, estatísticas) no máximo a cada intervalo.',
        unit: 'min',
      },
      RELATED_RESERVE_MAX_PERCENT: {
        label: 'Reserva de busca para a agenda do dia',
        description:
          'Teto da parte das buscas do dia guardada para os jogos que ainda vão acontecer, pela prioridade. 0 desliga.',
        unit: '%',
      },
      RELATED_SEARCH_AFTER_KICKOFF_MINUTES: {
        label: 'Primeira busca após o início',
        description:
          'No apito a busca ainda não acha os melhores momentos: antes disto, só os canais oficiais são lidos.',
        unit: 'min',
      },
      RELATED_LOOKBACK_HOURS: {
        label: 'Janela de jogos encerrados',
        description: 'Só jogos encerrados nas últimas horas entram na fila de vídeos.',
        unit: 'h',
      },
      RELATED_SECOND_SEARCH_MINUTES: {
        label: 'Segunda busca após',
        description:
          'Os melhores momentos costumam sair depois do apito: uma segunda busca roda este tempo depois da primeira. 0 desliga.',
        unit: 'min',
      },
      RELATED_RESEARCH_HOURS: {
        label: 'Nova busca completa a cada',
        description: 'Entre uma busca completa e outra do mesmo jogo, só revalida os vídeos.',
        unit: 'h',
      },
      RELATED_CREATOR_MIN_SUBSCRIBERS: {
        label: 'Inscritos mínimos de criadores',
        description:
          'Canais fora da lista curada precisam de pelo menos estes inscritos (só reação e análise).',
        unit: 'inscritos',
      },
      APISPORTS_PLAN: {
        label: 'Plano padrão da api-sports',
        description: 'Vale para toda API sem plano próprio. Define a cota diária e as temporadas acessíveis.',
      },
      QUOTA_LIVE_RESERVE_PERCENT: {
        label: 'Reserva do ao vivo',
        description:
          'Abaixo desta parte da cota do dia, só o ao vivo chama a api-sports. A conta é a mesma do dev, que para antes: lá a reserva é de pelo menos 70% e vale até para o ao vivo.',
        unit: '%',
      },
      ASSETS_CUSTOM_LOGOS: {
        label: 'Usar o acervo customizado de logos',
        description:
          'Ligado, a API mostra o escudo do acervo em tudo que tiver mapeamento (times, jogos, busca, classificação). Desligado, volta na hora para os logos do fornecedor, sem apagar nada.',
      },
      FEEDBACK_ENABLED: {
        label: 'Botão de sugestões',
        description:
          'Desligado, o botão some do app e o servidor recusa o envio. Quem já estava com a página aberta vê o botão sumir ao recarregar.',
      },
      FEEDBACK_GITHUB_REPO: { label: 'Repositório das sugestões' },
      FEEDBACK_GITHUB_TOKEN: { label: 'Token das sugestões' },
      SIGNUP_ENABLED: {
        label: 'Cadastro público',
        description:
          'Ligado, /signup aceita cadastros (se a versão dos termos estiver preenchida). Desligado, a página mostra "em breve" com o contato comercial.',
      },
      SIGNUP_TERMS_VERSION: {
        label: 'Versão dos termos de autoatendimento',
        description:
          'Identificador da versão aprovada pelo advogado (ex.: 2026-11-v1), gravado na organização a cada aceite. Vazio = nenhuma aprovada: o cadastro não abre mesmo ligado.',
      },
      SIGNUP_PER_IP_PER_DAY: {
        label: 'Organizações por IP por dia',
        description:
          'Teto de organizações criadas pelo mesmo IP em 24 h (conta o IP do aceite dos termos). Acima, o cadastro recusa.',
      },
      TRIAL_DAYS: {
        label: 'Dias de trial',
        description:
          'Prazo de todo teste grátis: o do Fan Experience para quem se cadastra ou é criado pela equipe e o do plano trial antigo da API. Vale para as contas novas; as existentes mantêm o prazo gravado.',
      },
      TENANT_TRIAL_EXPIRED_DAYS: {
        label: 'Dias em trial vencido até cancelar',
        description:
          'Depois do fim do trial sem contratação, quantos dias a conta fica em trial vencido antes de o relógio (job tenant-lifecycle) cancelar. Nada é apagado.',
      },
      TENANT_PAST_DUE_DAYS: {
        label: 'Dias de graça na inadimplência',
        description:
          'Quantos dias a conta segue funcionando com pagamento pendente antes de o relógio suspender. O cliente nunca descobre a falha do cartão pelo site fora do ar.',
      },
      TENANT_SUSPENDED_DAYS: {
        label: 'Dias suspensa até cancelar',
        description: 'Quantos dias a conta fica suspensa antes de o relógio cancelar. Nada é apagado.',
      },
      TENANT_CANCELLED_RETENTION_DAYS: {
        label: 'Dias de guarda depois do cancelamento',
        description:
          'Por quantos dias os dados de uma conta cancelada ficam guardados. Vencido, o painel avisa; o expurgo depende de decisão do dono.',
      },
      TRIAL_REMINDER_DAYS: {
        label: 'Dias do trial com e-mail de lembrete',
        description:
          'Dias do trial em que o lembrete sai para os Donos e o Financeiro (separados por vírgula).',
      },
      MODULE_TRIAL_REMINDER_DAYS_BEFORE: {
        label: 'Aviso antes do fim do teste de um módulo',
        description: 'Quantos dias antes do fim do teste de um módulo o lembrete sai.',
      },
      STRIPE_SECRET_KEY: { label: 'Stripe: chave secreta' },
      STRIPE_WEBHOOK_SECRET: { label: 'Stripe: segredo do webhook da Cosmos' },
      STRIPE_BILLING_WEBHOOK_SECRET: { label: 'Stripe: segredo do webhook da assinatura' },
      DIDIT_API_KEY: { label: 'Didit: chave da API' },
      DIDIT_WORKFLOW_ID: { label: 'Didit: id do workflow de idade' },
      DIDIT_DOCUMENT_WORKFLOW_ID: { label: 'Didit: id do workflow só de documento (sem rosto)' },
      DIDIT_WEBHOOK_SECRET: { label: 'Didit: segredo do webhook' },
      WTW_ROUND_ALLOCATION: {
        label: 'Alocação por rodada (desenho anterior)',
        description:
          'Liga a alocação de canais por rodada do wtw-run (48 h antes). Desligado (padrão), o canal de cada jogo vem do job do canal do jogo.',
      },
      AI_MATCH_CHANNEL_PROVIDER: {
        label: 'IA do canal do jogo',
        description:
          'IA que confirma em que canal passa cada jogo (job do canal do jogo). Vazio usa o Gemini, que pesquisa com a busca do Google.',
      },
      AI_MATCH_CHANNEL_MODEL: {
        label: 'Modelo do canal do jogo',
        description: 'Modelo da IA do canal do jogo. Vazio usa o padrão do provedor escolhido.',
      },
      COSMOS_TRIAL_CREDITS: {
        label: 'Créditos de teste da Cosmos',
        description:
          'Créditos que o tenant ganha uma vez, ao ligar a Cosmos AI pela primeira vez. Os comprados não vencem.',
      },
      COSMOS_MOD_HIDE_MAX: {
        label: 'Teto da Cosmos para esconder conteúdo',
        description:
          'Até onde o cliente pode deixar a Cosmos AI esconder conteúdo: só sinalizar, agir e avisar ou agir sozinha.',
      },
      COSMOS_MOD_MUTE_MAX: {
        label: 'Teto da Cosmos para silenciar',
        description:
          'Até onde o cliente pode deixar a Cosmos AI silenciar alguém: só sinalizar, agir e avisar ou agir sozinha.',
      },
      COSMOS_MOD_MUTE_MAX_HOURS: {
        label: 'Silêncio máximo da Cosmos (horas)',
        description: 'Duração máxima de um Silêncio aplicado pela Cosmos AI. Nunca passa de 24 horas.',
      },
      COSMOS_EMBEDDINGS_PROVIDER: {
        label: 'Busca por significado do assistente',
        description:
          'Provedor que lê o sentido da pergunta para achar o trecho certo da documentação. Automático usa o primeiro com chave da Cosmos (OpenAI, depois Gemini); desligado, o assistente busca só por palavras.',
      },
      COSMOS_ASK_USER_PER_MINUTE: {
        label: 'Perguntas ao assistente por pessoa por minuto',
        description:
          'Quantas perguntas cada pessoa faz à Cosmos AI em um minuto. Passou, o assistente pede para esperar.',
      },
      COSMOS_ASK_TENANT_PER_MINUTE: {
        label: 'Perguntas ao assistente por cliente por minuto',
        description: 'Soma de todas as pessoas de um cliente em um minuto.',
      },
      COSMOS_ASK_TENANT_DAILY_PERCENT: {
        label: 'Parte do teto do dia no assistente (%)',
        description: 'Quanto do teto diário da Cosmos AI um cliente pode gastar sozinho no assistente.',
      },
      COSMOS_BRANDBOOK_USER_PER_HOUR: {
        label: 'Leituras de brandbook por pessoa por hora',
        description: 'Quantos manuais de marca cada pessoa manda ler em uma hora.',
      },
      COSMOS_BRANDBOOK_TENANT_PER_HOUR: {
        label: 'Leituras de brandbook por cliente por hora',
        description: 'Soma de todas as pessoas de um cliente em uma hora.',
      },
      COSMOS_BRANDBOOK_WAIVED_PER_DAY: {
        label: 'Leituras sem tema por cliente por dia',
        description:
          'Arquivos que não eram um manual de marca: a Galaxie paga a leitura, então o número fica baixo.',
      },
      COSMOS_BRANDBOOK_TENANT_DAILY_PERCENT: {
        label: 'Parte do teto do dia em brandbooks (%)',
        description: 'Quanto do teto diário da Cosmos AI um cliente pode gastar sozinho lendo brandbooks.',
      },
      COSMOS_TASK_USER_PER_MINUTE: {
        label: 'Tarefas da Cosmos por pessoa por minuto',
        description:
          'Pedidos de uma chamada (montar widget, ligar integração, perguntar sobre os dados…) por pessoa em um minuto, em cada função.',
      },
      COSMOS_ESTIMATES_PER_MINUTE: {
        label: 'Estimativas de custo por pessoa por minuto',
        description:
          'O "cerca de N créditos" do assistente, recalculado a cada pausa na digitação. Não chama o provedor.',
      },
      COSMOS_PREVIEWS_PER_MINUTE: {
        label: 'Testes da moderação por pessoa por minuto',
        description: 'O "testar com uma mensagem" da moderação. Cada teste chama o modelo e gasta créditos.',
      },
      COSMOS_MODERATION_BATCH_ITEMS: {
        label: 'Moderação: mensagens por lote',
        description:
          'Quantas mensagens do chat e das Comunidades vão juntas numa chamada ao modelo. Lote maior gasta menos por mensagem, mas cada resposta demora mais.',
      },
      COSMOS_MODERATION_BATCH_WAIT_MS: {
        label: 'Moderação: espera para juntar um lote (ms)',
        description:
          'Quanto tempo, no máximo, a mensagem espera outras para formar um lote. É o atraso da avaliação quando o movimento está baixo.',
      },
      COSMOS_MODERATION_CONCURRENT_BATCHES: {
        label: 'Moderação: lotes ao mesmo tempo',
        description: 'Quantos lotes cada processo da API manda ao modelo ao mesmo tempo.',
      },
      COSMOS_MODERATION_PENDING_MAX: {
        label: 'Moderação: mensagens esperando',
        description:
          'Mensagens esperando avaliação em cada processo da API. Acima disso, o excedente vai direto para a fila humana, sem passar pela Cosmos.',
      },
      COSMOS_MODERATION_TENANT_PENDING_MAX: {
        label: 'Moderação: mensagens esperando por cliente',
        description:
          'Mensagens esperando de um mesmo cliente, para um jogo grande não ocupar o lugar dos outros. Acima disso, o excedente vai para a fila humana.',
      },
      COSMOS_MODERATION_OVERFLOW_MAX: {
        label: 'Moderação: excedente esperando a fila humana',
        description:
          'Mensagens do excedente esperando para entrar na fila humana. Acima disso, são descartadas, com registro no log.',
      },
      COSMOS_TRIAL_DAYS: {
        label: 'Validade dos créditos de teste',
        description: 'Em quantos dias os créditos de teste da Cosmos AI vencem.',
      },
      COSMOS_DAILY_USD_CEILING: {
        label: 'Teto de segurança da Cosmos AI por dia',
        description:
          'Custo real somado de todos os clientes no dia (UTC). Passou dele, a Cosmos recusa novas chamadas até a virada e a moderação volta para regras e pessoas.',
        unit: 'US$',
      },
      COSMOS_USD_BRL: {
        label: 'Cotação do dólar da Cosmos AI',
        description:
          'Reais por dólar. Converte o custo de 1 crédito em reais para dólar na cobrança e compara a receita em reais com o custo do provedor nas Carteiras. Vazio, o custo em reais não é usado e a margem em reais fica sem valor.',
        unit: 'R$ por US$',
      },
      COSMOS_CREDIT_BRL: {
        label: 'Custo de 1 crédito da Cosmos AI',
        description:
          'Custo de provedor de 1 crédito em reais, o mesmo número da tabela comercial. Vira dólar pela cotação acima e converte o custo real de cada chamada em créditos. Vazio, cada chamada cobra só o mínimo da função. O cliente nunca vê este número.',
        unit: 'R$',
      },
      COSMOS_CREDIT_USD: {
        label: 'Valor de 1 crédito da Cosmos AI em dólar (opcional)',
        description:
          'O mesmo valor direto em dólar. Preenchido, vale no lugar do custo em reais. O normal é deixar vazio. O cliente nunca vê este número.',
        unit: 'US$',
      },
      MODERATION_PURGE: {
        label: 'Apagamento automático da moderação',
        description:
          'Ligado, apaga de hora em hora o que venceu o prazo da ficha do país: conteúdo removido, decisões, notas internas e mensagens do chat. Os prazos se escolhem em Fichas por país. Não tem volta. Ainda não existe a guarda legal do conteúdo denunciado às autoridades: não ligue antes dela.',
      },
      FAN_TOKEN_TTL_SECONDS: {
        label: 'Validade do token do torcedor',
        description:
          'Por quanto tempo vale o token que o servidor do cliente pede. Faixa etária e país só mudam no próximo token; exclusão do Perfil vale na hora.',
        unit: 'segundos',
      },
      FAN_PRESENCE_MAX_GAMES: {
        label: 'Jogos ao mesmo tempo na presença ao vivo',
        description:
          'Em quantos jogos um Perfil pode contar presença ao mesmo tempo. Acima disso, o sinal do jogo novo não conta (antirrobô). O cliente só pode baixar este número.',
        unit: 'jogos',
      },
      SHOP_PRICE_CACHE_HOURS: {
        label: 'Cache do preço no Shopping',
        description:
          'Por quantas horas o preço e o estoque de um produto valem antes de consultar a loja de novo. O teto é 24 horas; a data e a hora da consulta aparecem ao lado do preço.',
        unit: 'horas',
      },
      SHOP_GALAXIE_TENANT_IDS: {
        label: 'Tenants da Galaxie no Shopping',
        description:
          'Os tenants do site e do app Galaxie, os únicos que recebem o código de afiliado da Galaxie. Vazio, nenhum tenant recebe. Ids separados por vírgula.',
      },
      FAN_TOKEN_SECRET: { label: 'Segredo do token do torcedor (.env)' },
      GUARDIAN_CONTACT_KEY: { label: 'Chave do e-mail do responsável (.env)' },
      CHAT_ROOM_OPEN_BEFORE_MINUTES: {
        label: 'Chat: abertura da sala',
        description:
          'Quantos minutos antes do início a Sala do Jogo abre. O cliente pode mudar para a operação dele, até 24 horas.',
        unit: 'minutos',
      },
      CHAT_ROOM_CLOSE_AFTER_MINUTES: {
        label: 'Chat: encerramento da sala',
        description:
          'Quantos minutos depois do fim a sala fecha e fica só leitura. O cliente pode mudar, até 24 horas.',
        unit: 'minutos',
      },
      CHAT_SLOW_MODE_SECONDS: {
        label: 'Chat: modo lento padrão',
        description:
          'Intervalo mínimo entre duas mensagens do mesmo torcedor. 0 desliga. O cliente e a moderação mudam por sala.',
        unit: 'segundos',
      },
      CHAT_FLOOD_MAX_PER_MINUTE: {
        label: 'Chat: limite anti-flood',
        description:
          'Quantas mensagens o mesmo torcedor manda em 60 segundos antes do bloqueio. A mesma mensagem três vezes também bloqueia. O cliente pode mudar.',
        unit: 'mensagens',
      },
      CHAT_FLOOD_BLOCK_SECONDS: {
        label: 'Chat: bloqueio anti-flood',
        description:
          'Quanto tempo o torcedor fica sem enviar depois de passar do limite. O cliente pode mudar.',
        unit: 'segundos',
      },
      CHAT_MESSAGE_MAX_CHARS: {
        label: 'Chat: tamanho da mensagem',
        description: 'Máximo de caracteres por mensagem. Vale para todos os clientes.',
        unit: 'caracteres',
      },
      CHAT_HISTORY_ON_JOIN: {
        label: 'Chat: histórico ao entrar',
        description: 'Quantas mensagens recentes o torcedor recebe ao entrar na sala.',
        unit: 'mensagens',
      },
      APISPORTS_KEY: { label: 'Chave da api-sports' },
      OPENAI_API_KEY: { label: 'Chave da OpenAI' },
      ANTHROPIC_API_KEY: { label: 'Chave da Anthropic' },
      GEMINI_API_KEY: { label: 'Chave do Gemini' },
      DEEPSEEK_API_KEY: { label: 'Chave da DeepSeek' },
      COSMOS_OPENAI_API_KEY: { label: 'Cosmos AI: chave da OpenAI' },
      COSMOS_ANTHROPIC_API_KEY: { label: 'Cosmos AI: chave da Anthropic' },
      COSMOS_GEMINI_API_KEY: { label: 'Cosmos AI: chave do Gemini' },
      COSMOS_DEEPSEEK_API_KEY: { label: 'Cosmos AI: chave da DeepSeek' },
      SETTINGS_KEK: { label: 'Chave de cifra dos ajustes' },
      YOUTUBE_API_KEY: { label: 'Chave do YouTube' },
      QUALITY_API_KEY: { label: 'Qualidade dos dados: chave da API' },
      CURATOR_GITHUB_TOKEN: { label: 'Curador semântico: token do GitHub' },
      S3_ACCESS_KEY: { label: 'Armazenamento: chave de acesso' },
      S3_SECRET_KEY: { label: 'Armazenamento: segredo' },
      METRICS_TOKEN: { label: 'Token das métricas' },
      WEBHOOK_SIGNING_SECRET: { label: 'Assinatura dos webhooks' },
      ADMIN_KEY_HASHES: { label: 'Chaves de admin da API' },
      GALAXIE_DEMO_KEY: { label: 'Chave da demo na API' },
      BETTER_AUTH_SECRET: { label: 'Segredo do login da demo' },
      SMTP_HOST: { label: 'E-mail: servidor' },
      SMTP_USER: { label: 'E-mail: usuário' },
      SMTP_PASSWORD: { label: 'E-mail: senha' },
    } as Record<string, SettingText>,
  },
  {
    en: {
      meta: { title: 'System' },
      secretKeys: {
        title: 'Replace {name}',
        description:
          'The new key is encrypted and stored in the database; the value never comes back to the screen or the history.',
        applyNextRun: 'Applies on the next job run of: {services}.',
        applyRefresh: 'Applies within a minute in: {services}.',
        applyRestart: 'Applies after a restart of: {services}.',
        sourcePanel: 'Set from the panel',
        sourcePanelHint: 'Set from the panel · ends with {hint}',
        sourceEnv: 'Set from .env',
        sourceNone: 'Not set',
        changedBy: 'Replaced by {by}',
        unreadableHelp:
          "The panel key does not open with this container's encryption key: the .env key applies. Save it again or check SETTINGS_KEK.",
        kekMissingHelp: 'No SETTINGS_KEK in: {services}. The .env key still applies there.',
        kekMismatchHelp:
          'The saved key does not open with the current key in: {services} (different or too-short SETTINGS_KEK). The .env key applies there.',
        noKekHelp:
          'This container has no SETTINGS_KEK: without it the panel cannot save keys (docs/runbooks/chaves-no-painel.md).',
        newValue: 'New key',
        placeholder: 'Paste the new key',
        test: 'Test before saving',
        testing: 'Testing…',
        testOk: 'The provider accepted the key.',
        save: 'Save',
        confirm: 'Confirm the change',
        confirmHint: 'Confirm: the services will use the new key.',
        saved: 'Key replaced.',
        reset: 'Back to .env',
        resetConfirm: 'Confirm going back to .env',
        resetHint: 'Deletes the panel key; the services go back to the .env key.',
        resetDone: 'Back to the .env key.',
        cancel: 'Cancel',
        serverOnly: 'This key lives only in the server .env.',
        noKek: 'This container has no SETTINGS_KEK: the key was not saved.',
        saveFailed: 'The key could not be saved. Try again.',
        kekMissingIn: 'Saved, but there is no SETTINGS_KEK in: {services}. The .env key still applies there.',
        kekMismatchIn:
          'Saved, but it does not open with the current key in: {services} (different or too-short SETTINGS_KEK). The .env key applies there.',
        feedbackCardOnly:
          'The suggestions token is changed on the GitHub card, which checks the repository before saving.',
        restartNeeded: 'Saved. Applies after a restart of: {services}.',
        noTest: 'This provider has no test.',
        testRejected: 'The provider rejected the key.',
        testUnreachable: 'The provider did not answer in time. Try again.',
        resealed: '{n} {n|key|keys} re-encrypted with the current key.',
      },
      prices: {
        title: 'Plans and pricing',
        description:
          'List price of each self-service plan and capacity tier, by market, currency and cycle. Changing a price records a new row and deactivates the old one; existing subscribers keep their price until renewal. The Stripe id appears on its own at the first subscription.',
        empty: 'No prices set. Without a price, nobody can subscribe.',
        item: 'Item',
        market: 'Market',
        currency: 'Currency',
        interval: 'Cycle',
        amount: 'Amount',
        stripe: 'Stripe',
        createdBy: 'Set by',
        marketHint: 'ZZ = any country without its own price',
        amountHint: 'In the chosen currency, per cycle. E.g. 1500 or 1,500.00',
        save: 'Save price',
        deactivate: 'Take off sale',
        saved: 'Price saved.',
        deactivated: 'Price taken off sale.',
        pending: 'not created yet',
        month: 'Monthly',
        year: 'Yearly',
        plan: 'Plan',
        capacity: 'Capacity tier',
        coverage: 'Coverage package',
        notAllowed: 'Only Galaxie admins change prices.',
        generic: 'Could not save. Try again.',
        errors: {
          item: 'Pick a self-service plan, tier or package.',
          market: 'Market is the 2-letter country code (or ZZ).',
          currency: 'Pick the currency.',
          interval: 'Pick the cycle.',
          amount: 'Invalid amount.',
        },
      },
      page: {
        title: 'System',
        description:
          'Operational health, live, job schedule, AI, provider and logos. Changes here override the VPS .env without restarting containers.',
        generatedAt: 'Updated {when}',
        refresh: 'Refresh',
      },
      nav: {
        title: 'Settings',
        label: 'Settings sections',
        soon: 'Coming soon',
        search: 'Search settings…',
        hide: 'Hide the Settings menu',
        show: 'Show the Settings menu',
        pending: '{n} awaiting action',
        breadcrumb: 'Breadcrumb',
        home: 'Home',
        tvApps: 'TV apps',
        site: 'Galaxie website',
        messaging: 'WhatsApp and Telegram',
        subscriptions: 'Subscriptions and wallets',
        signups: 'Sign-ups, trials and lifecycle',
        domains: 'Domains',
        organizations: 'Organizations and brands',
        users: 'Users and team',
        webhooks: 'Webhooks',
        catalog: 'Module catalog',
        metering: 'Metering and usage',
        plans: 'Plans and pricing',
        advertising: 'Advertising',
        countryProfile: 'Country profile',
        legalHold: 'Legal hold and exports',
        moderation: 'Moderation: rules and lists',
        secondAppeal: 'Second appeal',
        terms: 'Terms and policies',
        crests: 'Crests and logos',
        corrections: 'Match corrections',
        mirror: 'api-sports mirror',
        modules: 'Modules by sport',
        provider: 'Provider and quota',
        quality: 'Data quality',
        review: 'Catalog review',
        fanIdentity: 'Fan identity',
        liveChat: 'Live chat',
        communities: 'Communities',
        gamification: 'Gamification',
        shopping: 'Shopping',
        cosmos: 'Cosmos AI',
        ai: 'Internal AI',
        schedule: 'Job schedule',
        credentials: 'Credentials',
        emails: 'Emails and notifications',
        history: 'History and audit',
        languages: 'Languages',
        status: 'Service status',
        suggestions: 'Suggestions and reports',
        tasks: 'Tasks',
        live: 'Live',
        lineup: 'Lineups and offers',
        wtw: 'Where to watch',
        postgame: 'Post-game',
        narration: 'Play-by-play',
        related: 'Related videos',
        widgets: 'Widgets and Builder',
        groups: {
          canais: 'Channels',
          clientes: 'Customers',
          comercial: 'Commercial',
          conformidade: 'Compliance',
          dados: 'Data',
          engajamento: 'Engagement',
          inteligencia: 'Intelligence',
          plataforma: 'Platform',
          produtos: 'Products',
        },
      },
      tabs: {
        status: 'Status',
        quality: 'Data quality',
        live: 'Live',
        schedule: 'Job schedule',
        ai: 'AI and budget',
        wtw: 'Where to Watch',
        related: 'Related content',
        provider: 'Provider',
        assets: 'Logos',
        suggestions: 'Suggestions',
        cosmos: 'Cosmos AI',
        engage: 'Engagement',
        history: 'History',
        sports: 'Sports',
        tasks: 'Tasks',
        mirror: 'Mirror',
        modules: 'Modules',
        postgame: 'Post-game',
        credentials: 'Credentials',
        lineup: 'Channel lineup',
        signup: 'Sign-up',
      },
      soon: {
        badge: 'Coming soon',
        lead: 'This screen does not exist yet: it arrives with the feature. Until then it stays in the menu for whoever decides when to build it.',
        what: 'What it will have',
        when: 'Phase or wave',
        issue: 'See the issue',
        epic: 'See the navigation epic',
        noData: 'No data: nothing here reads or writes settings.',
        items: {
          tvApps: {
            what: 'LG and Samsung apps on smarttv.galaxiesports.com: published version and connected clients.',
            phase: 'After the move to galaxiesports.com',
          },
          site: {
            what: 'Galaxie as client zero: the informational website and the public demo.',
            phase: 'Later on',
          },
          messaging: {
            what: 'D2C channel test: competition, tone (informative or banter) and post schedule.',
            phase: 'D2C channel test',
          },
          signups: {
            what: 'Queue of sign-ups to approve (free email), trials per module and what is about to expire.',
            phase: 'F3',
          },
          domains: {
            what: 'Domains verified by TXT record and, later, Cloudflare for SaaS.',
            phase: 'F2 · F7',
          },
          organizations: {
            what: 'Organization above the tenant, brands, status, overrides with reason and expiry.',
            phase: 'F2',
          },
          catalog: {
            what: 'Features, modules, dependencies, tiers, add-ons, capacity tiers and support levels.',
            phase: 'F1',
          },
          metering: {
            what: 'Views, peak, active countries and enriched matches per brand; monthly close.',
            phase: 'F6',
          },
          plans: {
            what: 'Prices per market and currency, Stripe ids, availability and self-service.',
            phase: 'F5',
          },
          advertising: {
            what: 'Inventory and revenue share rule for D2C and white-label.',
            phase: 'To be defined',
          },
          legalHold: {
            what: 'Two-year retention, legal hold and court export requests with hash.',
            phase: 'Engagement base',
          },
          secondAppeal: {
            what: "Galaxie's queue for clients without their own team, with a 72-hour deadline.",
            phase: 'Engagement base',
          },
          terms: {
            what: 'Versions of the base contract, DPA and fan terms; acceptances.',
            phase: '#1022',
          },
          liveChat: {
            what: 'Default and cap of the Match Room (message, history, opening, closing), slow mode, peak tiers and open rooms.',
            phase: 'Wave 3 · #915',
          },
          communities: {
            what: 'Communities cap per tenant, display window and suspending a Community.',
            phase: 'Wave 4 · #936',
          },
          gamification: {
            what: 'Achievement catalog, Cards, Floor, Points scale and prize cap.',
            phase: 'Wave 5 · #904',
          },
          shopping: {
            what: 'Connectors per store, curation, percentage and price cache cap.',
            phase: 'Shop the game · #909',
          },
          emails: {
            what: 'Trial and tenant lifecycle emails.',
            phase: 'F3',
          },
          languages: {
            what: 'Enabled languages (French only with a Canadian client).',
            phase: '#1024',
          },
          widgets: {
            what: 'Widget types per module, non-contracted types in the Builder and default themes.',
            phase: 'F1 · F5',
          },
        },
      },
      views: {
        status: 'Services up, AI credit, provider quota, AI spend and jobs.',
        quality: 'What the daily quality check found in the data.',
        live: 'What goes into live coverage, how fresh it is and how much quota it uses.',
        postgame: 'Post-game per sport (on/off and minutes) and the daily call cap.',
        schedule: 'When each job runs, its last run and "run now".',
        tasks: 'Operations tasks: what is pending and who picked it up.',
        ai: 'Budget policy, provider and models of every AI agent.',
        provider: 'Default api-sports plan, quota reserve and each sport plan.',
        credentials: 'Every key and secret, set or missing. To change them, edit the VPS .env.',
        mirror: 'What the daily api-sports mirror refreshes, in which order and with how much quota.',
        modules:
          'Each data module (lineups, live, squads, predictions…) switched on or off per sport and tier, with its quota cost beside it.',
        wtw: 'Where to Watch markets and limits. AI models live in Internal AI.',
        related: 'YouTube quota, channels and the related video search rules.',
        lineup: 'Minimum review and text limits of the channel lineup.',
        crests: 'Custom logo collection.',
        suggestions: 'The suggestions button and the GitHub repo that receives the issues.',
        cosmos: 'Cosmos AI credit, trial and safety ceiling.',
        fanIdentity: 'How long the fan token lasts. The secret that signs it is in Credentials.',
        signups:
          'Self-service sign-up (/signup): on/off, accepted terms version, per-IP limit and trial length. Plus the tenant lifecycle deadlines (expired trial, past due, suspension and retention) applied by the tenant-lifecycle job.',
        history: 'Who changed what in the panel and the "run now" requests.',
        refreshHint: 'Changes here override the VPS .env without restarting containers.',
      },
      settingLink: {
        modelInUse: 'Model in use',
        keyInUse: 'Key',
        configured: 'Key set',
        missing: 'Key missing',
        providerDefault: 'provider default',
        open: 'Open in {page}',
        movedTitle: 'Edited on another page',
        movedModels: 'All AI models live in Internal AI; here only what is in use.',
        movedKeys: 'Every key is also in Credentials. Replace it here or there; the value never shows.',
        change: 'Replace',
      },
      sections: {
        mirror: {
          title: 'api-sports mirror (sync:mirror)',
          description:
            'What the daily mirror refreshes beyond the schedule: how many days between refreshes of each endpoint, the group order and how much of the quota it spends.',
        },
        modules: {
          title: 'Modules by sport and tier',
          description:
            'The on/off switch of each data module per sport and competition tier. Mirror modules write to the mirror periods; the others to MODULES_<API>.',
        },
        schedule: {
          title: 'Job schedule',
          description:
            'When each job runs (5-field cron, in UTC). The scheduler re-reads the schedule every 30 seconds.',
        },
        ai: { title: 'AI and budget', description: 'Provider, models and daily cap for the AI agents.' },
        wtw: {
          title: 'Where to Watch',
          description: 'Markets researched and spending limits for Where to Watch.',
        },
        related: {
          title: 'Related content',
          description: 'YouTube quota and how often videos are searched.',
        },
        postgame: {
          title: 'Post-game',
          description: 'Close or real time per sport, how many minutes apart, and the daily call cap.',
        },
        lineup: {
          title: 'Channel lineup',
          description:
            'Editorial floor of the lineup served by the API and how much plan page text goes to the AI.',
        },
        live: {
          title: 'Live',
          description: 'How live coverage follows ongoing matches and how much quota it uses.',
        },
        provider: {
          title: 'Provider (plan and quota)',
          description: 'Default api-sports plan and the daily quota reserve.',
        },
        sports: {
          title: 'Plan of each sport',
          description: 'Subscribed plan of each sport API on api-sports. Empty = inherits the default plan.',
        },
        credentials: {
          title: 'Credentials',
          description:
            'Every key: sports data, artificial intelligence and infrastructure. We only show whether they are set; to change them, edit the VPS .env.',
        },
        assets: {
          title: 'Custom logo collection',
          description:
            "High-quality crests imported from our own collection (assets:acervo), layered over the provider's logos.",
        },
        feedback: {
          title: 'Suggest or report something',
          description:
            'The chat button in the app header, which opens an issue in the private suggestions repo.',
        },
        cosmos: {
          title: 'Cosmos AI',
          description:
            'The AI clients pay for as they use it, with credits. Its safety ceiling is its own and does not touch the internal agents budget.',
        },
        engage: {
          title: 'Engagement',
          description:
            'The shared base of Live chat, Communities, Gamification and Shop the game. This is where the fan token lifetime lives.',
        },
        signup: {
          title: 'Self-service sign-up',
          description:
            'Public sign-up only opens when enabled AND the terms version is filled in (the one approved by legal). When off, /signup shows "coming soon" and the team creates customers in Organizations and brands.',
        },
      },
      source: { db: 'Panel', env: 'Container env', default: 'Code default', label: 'Value source' },
      sourceDetail: {
        db: 'Changed by {by} {when}.',
        env: 'Comes from the VPS .env.',
        default: 'Neither the panel nor the .env set it: the code default applies.',
        envBehind: 'In .env: {value}',
        noEnv: 'No value in .env',
        defaultIs: 'Default: {value}',
        invalidOverride: 'The value saved in the panel ({value}) is no longer accepted and is being ignored.',
        notReported: 'The container has not reported its env yet.',
      },
      apply: {
        refresh: 'Applies within 1 minute',
        'next-run': 'Applies on the next run',
        restart: 'Applies on restart: {service}',
      },
      services: { ingestor: 'Ingestor', agents: 'AI agents', live: 'Live', api: 'API', demo: 'Demo' },
      values: {
        empty: 'empty',
        unlimited: 'No limit',
        inherit: 'Inherit default ({plan})',
        providerDefault: 'Provider default: {model}',
        tenantsMarkets: 'None selected: markets of customers with the module',
        off: 'Off',
        auto: 'Automatic',
        on: 'On',
        priorities: { high: 'High only', medium: 'Medium and high', low: 'Low, medium and high' },
        plans: {
          free: 'Free · 100/day',
          pro: 'Pro · 7,500/day',
          ultra: 'Ultra · 75,000/day',
          mega: 'Mega · 150,000/day',
        },
        postgame: {
          off: 'Off',
          fechamento: 'Closing',
          'tempo-real': 'Real time',
        },
      },
      actions: {
        save: 'Save',
        cancel: 'Cancel',
        reset: 'Back to default',
        resetTitle: 'Reset {name} to default?',
        resetBody: 'The panel override is removed and {value} applies again.',
        confirmTitle: 'Confirm change to {name}?',
        confirmBody: 'From {from} to {to}. This flag affects operating cost or coverage.',
        confirm: 'Confirm',
        runNow: 'Run now',
        runNowTitle: 'Run {name} now?',
        runNowBody:
          'The request goes to the scheduler queue ({service}), which runs it within 30 seconds. The run is recorded like any other.',
        checkCredit: 'Check now',
        unlimited: 'No limit',
        turnOff: 'Turn off',
        turnOn: 'Turn on',
      },
      feedback: {
        saved: 'Setting saved.',
        reset: 'Back to default.',
        queued: 'Request queued for the scheduler.',
        serviceOffline:
          "Saved, but this container's scheduler hasn't reported for a few minutes: it may be down.",
        failed: 'Could not complete.',
      },
      suggestions: {
        title: 'Delivery to GitHub',
        description:
          'The private repo that receives the suggestions and its access token. Applies without restarting containers and overrides the VPS .env.',
        repo: 'Repository',
        repoPlaceholder: 'owner/repository',
        repoHint: 'Blank uses the one in the VPS .env. Always a private repo.',
        token: 'GitHub token',
        tokenPlaceholder: 'Paste a token to set or replace it',
        tokenHint:
          'Fine-grained PAT for this repo only, with Issues: Read and write. Before saving, GitHub confirms the repo responds and is private. Once saved, the token is encrypted and no longer shown here.',
        noKek:
          'This container does not have the encryption key (SETTINGS_KEK): without it the panel cannot save a token. Set the key in the VPS .env.',
        changed: 'Changed by {by} {when}.',
        status: {
          panel: 'Set in the panel',
          env: 'Using the one in .env',
          none: 'Not set',
          unreadable: 'Saved token cannot be opened: save it again',
        },
        save: 'Save',
        saved: 'Delivery to GitHub saved.',
        remove: 'Remove from panel',
        removeTitle: 'Remove the token from the panel?',
        removeBody:
          'The encrypted token is deleted. Delivery goes back to the token in the VPS .env, if any.',
        removed: 'Token removed from the panel.',
        progress: {
          title: 'Suggestion progress',
          description:
            'Once a day, at 9 a.m. Brasília time, the app reads the project columns and the /responder comments on the issues and tells the sender in their inbox.',
          never: 'Not checked yet.',
          last: 'Last check {when}: {issues} {issues|suggestion|suggestions} read, {notices} new {notices|notice|notices}.',
          error: 'The last attempt failed {when}. The app tries again in 2 hours.',
          run: 'Check now',
          done: 'Progress checked.',
          busy: 'A check is already running.',
          off: 'Suggestions are off or have no repo and token: nothing to check.',
          failed: 'The check failed. See the container log for details.',
        },
        errors: {
          invalid: 'Invalid data.',
          repo: 'Use the owner/repository format.',
          repoRequired: 'Enter the repository so the token can be checked.',
          tokenFormat: 'The token format is invalid.',
          noKek: 'This container has no encryption key (SETTINGS_KEK): the token was not saved.',
          notPrivate: 'This repo is not private, and suggestions carry customer data. Nothing was saved.',
          badToken: 'GitHub rejected the token (invalid or expired). Nothing was saved.',
          noAccess: 'This token cannot see the repo, or it does not exist. Nothing was saved.',
          unreachable: 'Could not confirm with GitHub right now. Nothing was saved: try again.',
          save: 'Could not save. Nothing was changed.',
        },
      },
      errors: {
        unknown: 'Unknown flag.',
        readonly: 'Credentials cannot be edited in the panel.',
        required: 'Enter a value.',
        enum: 'Use one of these values: {values}.',
        integer: 'Use a whole number.',
        number: 'Use a number.',
        range: 'Use a value between {min} and {max}.',
        min: 'Use a value of at least {min}.',
        max: 'Use a value of at most {max}.',
        cron: 'Invalid schedule: use 5 fields (minute hour day month weekday) or "off".',
        markets: 'Unsupported markets: {values}.',
        format: 'Invalid format.',
        zero: '0 is not a valid value: to turn AI off use AI_STATUS=off (or AI_AGENT_STATUS for one agent); to remove the cap, "No limit" (unlimited).',
        periodZero: '0 is not a valid period: to stop fetching, use "off".',
        mirrorItem: 'Endpoint not in this API mirror: {values}.',
        groupOrder: 'List each group once, comma separated: {values}.',
        shares: 'The bands add up to {sum}%: they must add up to 100%.',
        providerKeyMissing: "This provider's key is not set in the agents container.",
        alreadyQueued: 'There is already a queued request for this job.',
        notRunnable: 'This job cannot be triggered from the panel.',
        sealed:
          "The key saved in the panel does not open with this service's encryption key (SETTINGS_KEK): the .env key applies.",
      },
      cron: {
        next: 'Next runs',
        none: 'No upcoming runs',
        off: 'Off',
        placeholder: 'e.g. */15 * * * *',
        utc: 'Times in your time zone; the cron is in UTC.',
      },
      status: {
        services: 'Schedulers and services',
        alive: 'Up',
        offline: 'No signal',
        never: 'Never reported',
        reported: 'Last signal {when}',
        startedAt: 'Started {when}',
        liveLeader: 'Leader {instance} (term {epoch}, since {when})',
        liveNoLeader: 'No copy has taken the lead yet',
        liveLastTick: 'Last tick {when}',
        liveNoTick: 'No tick recorded',
        quota: 'api-sports quota today',
        quotaDay: 'Quota day {day} (UTC)',
        llmDay: 'Budget day {day} (rolls over at {start}, {timeZone})',
        quotaUsed: '{used} of {limit} calls',
        quotaProvider: 'Whole account (dev + production), read at {when}: {used}/{limit}',
        quotaNoLimit: '{used} calls',
        priorities: { BOOTSTRAP: 'Bootstrap', DAILY: 'Daily', LIVE: 'Live', ADHOC: 'Ad hoc' },
        planned: 'planned {n}',
        noQuota: 'No calls today.',
        llm: 'AI spend today',
        llmTokens: '{used} of {budget} tokens',
        llmTokensUnlimited: '{used} tokens (no limit)',
        llmTokenPool: '{agent}: {used} of {budget} tokens (own pool, outside the global cap)',
        llmTokenPoolUnlimited: '{agent}: {used} tokens (own pool, no limit)',
        llmErrors: { one: '{count} error', other: '{count} errors' },
        llmNone: 'No AI calls today.',
        llmUsd: 'US$ {used} of US$ {budget}',
        llmUsdUnlimited: 'US$ {used} (no limit)',
        llmCalls: '{calls} {calls|call|calls} · {searches} {searches|search|searches}',
        llmOverSearchCap: {
          one: '{count} call went over {max} searches',
          other: '{count} calls went over {max} searches',
        },
        llmAgentCapped: 'capped',
        llmAgentDefaultCap: 'default cap',
        llmCapOrigin: { db: 'panel', env: 'env', code: 'default' },
        aiState: 'AI: {state}',
        aiOn: 'on',
        aiOff: 'off',
        aiLimited: 'limited',
        aiUnlimited: 'no limit',
        aiUsdPerDay: 'US$ {value}/day',
        aiTokensPerDay: '{value} tokens/day',
        aiInvalid: 'Invalid configuration: {keys}. Agents run without AI until it is fixed.',
        aiInvalidState: 'invalid configuration · no AI (agents fall back to deterministic text)',
        aiAgentOnIgnored: '{agents}: on has no effect, AI is off (AI_STATUS=off is the master switch).',
        searchesColumn: 'Searches',
        agent: 'Agent',
        tokensColumn: 'Tokens',
        costColumn: 'US$',
        credit: 'AI account',
        creditPass: 'Has credit',
        creditWarn: 'Attention',
        creditNever: 'Not checked yet.',
        creditPending: 'Check queued…',
        creditChecked: '{provider} · {model} · checked {when}',
        creditCodes: {
          ok: 'The test call passed.',
          no_key: 'No provider key set: agents fall back to deterministic text.',
          ai_off: 'AI is off (AI_STATUS=off): credit is not checked and no call goes out.',
          http: 'The provider answered {http} {error}: agents on deterministic text.',
          network: 'Could not reach the provider ({error}).',
        },
      },
      jobs: {
        title: 'Jobs',
        columns: { job: 'Job', schedule: 'Schedule (UTC)', last: 'Last run', actions: 'Actions' },
        status: {
          ok: 'OK',
          error: 'Error',
          running: 'Running',
          never: 'Never ran',
          budget_skipped: 'Out of AI budget',
          interrupted: 'Interrupted',
        },
        duration: 'took {duration}',
        lastOk: 'last success {when}',
        errors24h: { one: '{count} error in 24 h', other: '{count} errors in 24 h' },
        queued: 'Queued ({status})',
        triggers: {
          schedule: 'schedule',
          manual: 'manual',
          start: 'startup',
          panel: 'panel',
          keepalive: 'restarted',
        },
        off: 'Off',
        edit: 'Edit schedule',
        names: {
          'sync-mirror': {
            label: 'api-sports mirror',
            description:
              'Refreshes tables, top scorers, squads, statistics, odds and the other sports at each data pace. Uses daily quota.',
          },
          'sync-daily': {
            label: 'Daily sync',
            description:
              "Yesterday's, today's and tomorrow's matches, injuries and finished match details. Uses daily quota.",
          },
          'live-run': { label: 'Live', description: 'Follows ongoing matches while there is a window.' },
          'postgame-close': {
            label: 'Post-match closing',
            description:
              'Fetches again the day list of sports with matches whose result is not confirmed, in each sport mode and interval, until full time. Run now fetches every pending date, within the daily cap.',
          },
          'live-sports': {
            label: 'Live for other sports',
            description:
              'Follows the score of the sports and tiers turned on in Modules by sport, while there are games on. Uses each sport’s daily quota.',
          },
          'live-reconcile': {
            label: 'Live reconciliation',
            description:
              'Checks with the source the matches still shown as in play and fixes status, score and full time. On schedule, only those that look stuck; run now is the panic button: checks them all, up to 60 calls.',
          },
          'normalize-football': {
            label: 'Football normalization',
            description: 'Turns raw provider data into API data. Uses no quota.',
          },
          'normalize-sports': {
            label: 'Other sports normalization',
            description:
              'Turns what the daily sync brought for the other sports into matches and scores, then advances the match clock. Uses no quota.',
          },
          'events-clock': {
            label: 'Match clock',
            description: 'Moves match status by kick-off time (scheduled, live, finished).',
          },
          'events-importance': {
            label: 'Match importance',
            description:
              'Recomputes relevance of the next 7 days of matches from the standings. Uses no quota.',
          },
          'explore-summary': {
            label: 'Explore home summary',
            description:
              'Prepares the home numbers and highlights when a match changes status and every 10 min. Uses no quota.',
          },
          'assets-mirror': {
            label: 'Image mirror',
            description: 'Copies crests, flags and photos to our storage.',
          },
          'assets-palette': { label: 'Team colors', description: 'Extracts colors from mirrored crests.' },
          'change-feed-prune': {
            label: 'Change feed cleanup',
            description: 'Deletes old changes from the feed behind webhooks and real time.',
          },
          'data-retention': {
            label: 'Data retention',
            description:
              'Deletes live raw responses older than 30 days and old operations history (runs, quota, AI usage rolled up by day).',
          },
          'tenant-lifecycle': {
            label: 'Tenant lifecycle',
            description:
              'Applies the lifecycle deadlines (expired trial, past due, suspension and retention) and re-checks verified domains. Deletes nothing.',
          },
          'usage-alerts': {
            label: 'Monthly usage alerts',
            description:
              'Tells Owners and Billing when a contracted tier reaches 80%, 100% or goes past it. Never turns anything off.',
          },
          'close-month': {
            label: 'Month close',
            description:
              "Records each brand's usage statement for the previous month and sends priced overage to Stripe. Never deletes anything.",
          },
          'fixture-people': {
            label: 'Players per match',
            description: 'Records who played and who coached each older match, so person profiles load fast.',
          },
          'quota-status': {
            label: 'Quota reading',
            description: "Reads the provider's official counter (free) and reconciles today's quota.",
          },
          'data-quality': {
            label: 'Data quality',
            description:
              'Automatic rules that compare what the API serves with the reference (F1DB, Wikidata, the provider table, the broadcaster dictionary) and store the Quality tab scoreboard.',
          },
          'cosmos-upkeep': {
            label: 'Cosmos AI upkeep',
            description:
              'Returns reservations past their deadline, removes expired trial credits and charges pending auto top-ups. Uses no provider quota and no AI.',
          },
          'bootstrap-catalog': {
            label: 'Football catalog',
            description: 'Refreshes leagues, seasons and teams. Few calls, once a week.',
          },
          'recap-run': {
            label: 'Post-match recap (AI)',
            description: 'Writes the recap of finished matches within 10 minutes of the final whistle.',
          },
          'context-run': {
            label: 'Pre-match context (AI)',
            description: 'What is at stake in the next 72 hours: table, qualification and context.',
          },
          'wtw-run': {
            label: 'Where to Watch: rounds',
            description: 'Confirms where each match airs, per market, close to kick-off.',
          },
          'wtw-channel': {
            label: 'Where to Watch: match channel',
            description:
              'Finds each match channel from the round schedule: a weekly lookup, a new attempt 3 and 1 day before only for matches still without a channel and, after the match, only finished matches without one.',
          },
          'related-run': {
            label: 'Related videos',
            description:
              'Reads the official channels and, as a complement, searches YouTube for videos of matches finished in the last 24 hours.',
          },
          'wtw-rights': {
            label: 'Where to Watch: rights',
            description: 'Broadcaster library and broadcast rights per season.',
          },
          'review-suggestions': {
            label: 'Semantic review: suggestions',
            description:
              'AI decides the open edit suggestions: an approved one goes live without a deploy, a rejected one keeps the reason.',
          },
          'lineups-revisit': {
            label: 'Channel lineups: revisit',
            description:
              'Once a week, re-reads the official plans page of operators seen more than 30 days ago; the AI (no web search) only extracts again when the page changed (up to 4 calls per run).',
          },
          'curator-run': {
            label: 'Semantic curator',
            description:
              "Once a week, looks for gaps in the knowledge base (missing club, mismatched stadium) and opens a draft PR with the proposals and their sources for editorial review. Does not run without the curator's GitHub token.",
          },
          'lineups-pages': {
            label: 'Channel lineup: official page',
            description:
              "Confirms each plan's lineup, included services and price on the platform's official page (25-day cache, no AI).",
          },
          'channel-lists': {
            label: 'Client channel list',
            description:
              'AI checks only the leftovers of matching the channel list with the rights; the validator decides what goes in.',
          },
        },
      },
      history: {
        title: 'Change history',
        description: 'Who changed what and when, in the panel.',
        empty: 'No changes made from the panel yet.',
        when: 'When',
        who: 'Who',
        what: 'Flag',
        change: 'Change',
        set: '{from} → {to}',
        base: 'env or default',
        reset: 'Back to default (was {from})',
        filtered: 'Only the changes to {name}.',
        showAll: 'Show all',
        requests: '"Run now" requests',
        requestsEmpty: 'No requests yet.',
        requestStatus: {
          pending: 'Queued',
          running: 'Running',
          done: 'Done',
          error: 'Failed',
          skipped: 'Refused',
          expired: 'Expired',
        },
        requestDetail: {
          not_allowed: 'job not allowed from the panel',
          already_running: 'was already running',
          lock_error: 'database lock did not respond; try again',
          budget_skipped: 'deterministic text: AI budget refused',
        },
      },
      quality: {
        title: 'Data quality',
        description:
          'Automatic rules that compare what the API serves with the reference: F1DB, Wikidata, the provider table and the broadcaster dictionary. They run every day. Every error found in the demo becomes a rule.',
        lastRun: 'Last run: {when} ({trigger})',
        never: 'Not run yet. Use "Run now" or the ingestor quality:run.',
        unavailable:
          "The quality tables don't exist in this database yet. Run the migrations (pnpm db:migrate).",
        triggers: { schedule: 'scheduled', cli: 'command line' },
        kpi: {
          results: 'Rules × sports',
          passing: 'Passing',
          failing: 'Failing',
          skipped: 'Skipped or errored',
          failures: 'Wrong items',
        },
        bySport: {
          title: 'By sport',
          sport: 'Sport',
          ok: 'Passing',
          failing: 'Failing',
          failed: 'Wrong',
          trend: 'Trend',
        },
        byRule: {
          title: 'By rule',
          rule: 'Rule',
          sport: 'Sport',
          status: 'Status',
          failed: 'Wrong',
          trend: 'Trend',
          ofChecked: 'of {n}',
        },
        status: { pass: 'Ok', fail: 'Failing', skipped: 'Skipped', error: 'Error' },
        severity: { critical: 'critical', high: 'high', medium: 'medium', low: 'low' },
        trend: {
          up: '+{n} since the previous run',
          down: '−{n} since the previous run',
          same: 'same as the previous run',
          first: 'first run',
        },
        origin: 'Origin: {origin}',
        sports: { all: 'All', geo: 'Countries', watch: 'Lineups and offers' },
        failures: {
          title: 'Failures',
          description: "Wrong items in each rule's latest result, most severe first.",
          shown: 'Showing {shown} of {total}.',
          empty: 'No failures.',
          filterRule: 'Rule',
          all: 'all',
          item: 'Item',
          current: 'Current',
          expected: 'Expected',
          since: 'Since',
        },
      },
      unavailable: {
        title: 'Panel unavailable',
        description:
          'The settings tables do not exist in this database yet. Run the migrations (pnpm db:migrate).',
      },
      secrets: { configured: 'Set', missing: 'Not set' },
      youtube: {
        title: 'YouTube quota today',
        day: 'Quota day {day} (resets at Pacific midnight)',
        updated: 'Budget saved {when}',
        never: 'The video agent has not run in this quota day yet.',
        search: 'Search (search.list)',
        searchUnit: 'queries',
        api: 'General: channel uploads, videos and channels',
        apiUnit: 'units',
        used: 'Spent {n}',
        reserved: 'Reserved {n}',
        free: 'Free {n}',
        ofLimit: '{used} of {limit} {unit}',
        reservedHint: 'Reserved = searches kept for matches still to be played today, by priority.',
        channels:
          'Official channels in the map: {club} clubs · {competition} competitions · {broadcaster} broadcasters',
        yieldTitle: 'Yield by competition (14 days)',
        yieldNone: 'No history in the last 14 days.',
        yieldColumns: {
          competition: 'Competition',
          games: 'Matches',
          searches: 'Queries',
          units: 'Units',
          searchVideos: 'Videos from search',
          channelVideos: 'Videos from channels',
          perSearch: 'Videos per query',
        },
        zero: 'zero yield: end of the queue',
        skippedTitle: 'Matches skipped for quota',
        skippedNone: 'No match skipped for quota in this day.',
        skippedColumns: {
          match: 'Match',
          competition: 'Competition',
          score: 'Priority',
          reason: 'Reason',
          at: 'When',
        },
      },
      apis: {
        football: 'Football',
        afl: 'Australian football',
        baseball: 'Baseball',
        basketball: 'Basketball',
        'formula-1': 'Formula 1',
        handball: 'Handball',
        hockey: 'Hockey',
        mma: 'MMA',
        nba: 'NBA',
        'american-football': 'American football',
        rugby: 'Rugby',
        volleyball: 'Volleyball',
      },
      postgameFor: {
        label: 'Post-match closing: {api}',
        description:
          'When the final score of matches without live coverage comes in. Closing: checks from the expected end. Real time: from kick-off. Off: only in the next day schedule. In football, applies to leagues outside live.',
      },
      postgameIntervalFor: {
        label: 'Post-match interval: {api}',
        description:
          'Minutes between checks of the day list (1 for real time). In real time, a date with no game that could still be in play is checked every 15 min if this interval is shorter. Each check spends 1 call from the sport quota.',
      },
      mirrorPeriodsFor: {
        label: 'Mirror periods: {api}',
        description: 'Only what differs from the code default, as endpoint=t1,t2,t3 (off = turned off).',
      },
      modulesFor: {
        label: 'Modules by tier: {api}',
        description:
          'Daily sync, live and agent modules switched on per tier, only what differs from the code default, as module=on,off,off. Mirror modules live in the mirror periods.',
      },
      modules: {
        intro:
          'One frame per sport, one row per tier. Each switch turns a data module on or off for that tier; beside it, the cost measured over the last {days} days (api-sports ledger) and the mirror estimate for the tier. Saving writes the API flags and goes to the history with who changed it.',
        introNoLedger:
          'One frame per sport, one row per tier. Each switch turns a data module on or off for that tier. No ledger yet: the measured cost shows up after the first runs.',
        plan: 'Plan {plan} · {limit} calls/day',
        noPlan: 'Unknown plan',
        measuredTotal: '{calls} {calls|call|calls}/day in the modules',
        measuredWindow: 'average of the last {days} days',
        measuredApi: 'whole API {calls}/day',
        noLedger: 'not measured',
        allTiers: 'All tiers',
        tier: 'Tier {tier}',
        tierLast: 'Tier {tier}+',
        rowSummary: '{on} of {total} on',
        rowEstimate: 'mirror ≈ {calls}/day',
        measured: '{calls}/day measured',
        measuredAllTiers: 'all tiers (the ledger does not split them)',
        estimated: 'this tier ≈ {calls}/day',
        aiCost: 'AI: no api-sports quota',
        period: 'every {days} d',
        fixed: 'always on',
        notCovered: 'No switch in this tier (the job does not cover it): {names}.',
        pending: 'Pending changes in {keys}.',
        noChanges: 'No pending changes.',
        discard: 'Undo',
        save: 'Save modules',
        saveTitle: 'Save the {api} modules?',
        saveBody:
          'Applies on the next run of each job; live re-reads within a minute. Goes to the history with your e-mail. What will be written:',
        emptyValue: '(default)',
        saved: '{api} modules saved.',
        partial: 'partial',
        partialHint: 'Some endpoints of this module are switched off one by one on the mirror page.',
        openMirror: 'Open in Mirror',
        liveHint:
          'What enters live is the minimum priority (LIVE_MIN_PRIORITY); the tier only filters. Turning tier 3 on does not put tier-3 matches live if their priority is low.',
        openLive: 'Open Live',
        caps: {
          title: 'Daily caps',
          description:
            'How many calls per day each daily-sync step may spend, below the modules it governs. Applies on the next run.',
          unlimited: 'Unlimited',
          noCap: 'no cap',
          planDefault: '{plan} plan default: {value}',
          max: 'The slider goes up to {max}, the plan daily quota',
          valueCalls: '{value} calls/day',
          valuePages: '{value} pages/day',
          governs: 'Applies to: {modules}',
          rotationWarning:
            'Sidelined or trophies switched on outside tier 1 share this cap with squads: at the default, tier 1 starts to lag (/sidelined comes back every 2 days). Raise the cap or set it unlimited.',
          explain: {
            DAILY_MAX_DETAILS:
              'Details of finished matches (lineups, events and statistics), 20 matches per call, in the tiers switched on in "Lineups, events and match statistics". With a low cap, yesterday\'s matches stay without lineups and events until they fit the next day; tier 1 and derbies go first, tier 3 last. With tiers 1 to 3 on, normal demand is about 60 to 100 calls per day (higher at weekends).',
            DAILY_ROTATION_CALLS:
              'People rotation: squads, coaches and transfers of the teams (tier 1 by default) and sidelined and trophies of the people in those squads. One cap, shared by the pace of each endpoint. In tier 1 normal demand is about 965 calls per day; switching sidelined on in tiers 2 and 3 adds about 590 and trophies about 275. Below demand the items age, and 30 days later the data needs a manual load.',
            DAILY_SEASON_LISTS:
              'Relist of the season in play (fixtures?league&season) in the tiers switched on in "Season relist": tier 1 every 2 days, the others every 7. Brings reschedules and cup brackets before the eve. Normal demand with tiers 1 to 3: about 150 calls per day. Below that, seasons take turns and some stay without the updated list.',
            DAILY_PLAYER_STATS_PAGES:
              'Season player numbers (players?league&season, 20 players per page) in the tiers switched on in "Season player numbers": tier 1 every 3 days, the others every 7. Feeds top scorers and player profiles. Normal demand with tiers 1 to 3: about 630 pages per day. Below that, the pass is cut and continues the next day.',
          } as Record<string, string>,
        },
        names: {
          agenda: 'Daily schedule',
          'injuries-day': 'Injuries of the day',
          'season-list': 'Season relist',
          'match-detail': 'Lineups, events and match statistics',
          live: 'Live',
          'people-rotation': 'Squads, coaches and transfers',
          'people-mirror': 'Squads, coaches and transfers',
          'injuries-season': 'Injuries by season',
          sidelined: 'Sidelined (history)',
          trophies: 'Trophies',
          predictions: 'Predictions',
          odds: 'Odds',
          'team-stats': 'Team statistics',
          h2h: 'Derby head-to-head',
          'top-players': 'Top scorers, assists and cards',
          standings: 'Standings',
          'rounds-teams': 'Rounds and teams',
          venues: 'Venues',
          'player-stats': 'Season player numbers',
          reference: 'Reference',
          wtw: 'Where to watch',
          'ai-content': 'Recap, scenario and videos',
          'ai-context': 'AI recap and scenario (generator in progress)',
          season: 'Full season',
          teams: 'Teams',
          'game-stats': 'Statistics and events per game',
          participants: 'Fighters',
          roster: 'Roster and player numbers',
          injuries: 'Injuries',
        } as Record<string, string>,
      },
      mirror: {
        settingsTitle: 'Budget and priority',
        settingsDescription:
          'How much of each API quota the mirror may spend per day and in which order the groups get the budget.',
        quotaProduction:
          'Production: {reserve}% of each API quota is kept for live; the mirror shares the rest with the daily sync and the loads.',
        quotaDev:
          'Dev: the api-sports account is the same as production and dev stops at {free}% of the quota ({reserve}% is kept for production), mirror included.',
        periodsTitle: 'Periods per endpoint',
        periodsDescription:
          'How many days between refreshes of each endpoint, by competition tier. The job runs once a day: the minimum is 1 day; to stop fetching, turn it off. The freshness alert (RawEndpointOverdue) uses the same value.',
        api: 'API',
        groupNames: {
          temporada: 'Reference and current season',
          'palpites-odds': 'Predictions and odds',
          estatisticas: 'Team statistics and derbies',
          tier3: 'Current season tier 3',
          elencos: 'Squads tier 2+',
          'por-jogo': 'Per game',
          'por-time': 'Per team',
        } as Record<string, string>,
        columns: {
          endpoint: 'Endpoint',
          group: 'Group',
          periods: 'Period (days)',
          requests: 'Requests',
          perDay: 'Calls/day',
        },
        tier: 'Tier {tier}',
        tierLast: 'Tier {tier}+',
        allTiers: 'All',
        on: 'On',
        budget: 'Budget: {budget} calls/day ({percent}% of {limit})',
        budgetFree: 'Budget: {budget} calls/day (free plan)',
        noPlan: 'Unknown plan: no quota to compare.',
        estimate: 'Estimate: {calls} {calls|call|calls}/day',
        overBudget:
          'The estimate exceeds the budget: the rotation refreshes the top groups and the oldest items first, and the rest falls behind.',
        overFree: 'The budget exceeds the free share of the quota ({free}%).',
        inventory: 'Requests counted in the run of {when}.',
        inventoryOtherPlan:
          'The count is from the {from} plan and the plan is now {to}: the estimate comes back after the next run (or a sync:mirror --plan, which does not call the provider).',
        noInventory:
          'The mirror has not saved the inventory for this API yet: the estimate shows up after the next run (or a sync:mirror --plan, which does not call the provider).',
        invalid: 'Use a whole number from {min} to {max} days (0 is not allowed: turn it off).',
        changed: 'changed',
        save: 'Save periods',
        saveTitle: 'Save the periods for {api}?',
        saveBody:
          'The estimate becomes {calls} {calls|call|calls}/day (budget of {budget}). It applies on the next sync:mirror run.',
        discard: 'Discard',
        reset: 'Back to default',
        resetTitle: 'Reset the periods for {api}?',
        resetBody: 'The panel override is removed and the VPS .env or the code default applies again.',
      },
      planFor: {
        label: 'Plan: {api}',
        description: 'Subscribed plan for this API. Empty inherits the default plan.',
      },
      tasks: {
        types: {
          'example.echo': {
            label: 'Queue example',
            description:
              'Returns the message in batches and saves the checkpoint after each one. Changes no data.',
          },
          'assets.import': {
            label: 'Import crest collection',
            description:
              'Imports the crest collection from a package in S3: links the manifest crests to teams and competitions and unlinks the ones that left. In batches per country.',
          },
          'assets.mirror': {
            label: 'Mirror media',
            description:
              'Mirrors the missing logos, flags and photos to S3 (media CDN; uses no API quota), resuming from the cursor per asset type.',
          },
          'load.historical': {
            label: 'Historical load',
            description:
              'Historical football load: seasons, details, people and profiles, in batches per league. Uses quota; when the daily quota runs out, it goes back to the queue for the next day.',
          },
          'backfill.normalize': {
            label: 'Reprocess raw data',
            description:
              'Reprocesses the football raw data into the core (full normalization), one endpoint per batch. Does not call the provider.',
          },
          'backfill.standings': {
            label: 'Recompute standings',
            description:
              'Recomputes the standings from the core results, in batches of seasons. Does not call the provider.',
          },
          'tenant.verify_domain': {
            label: 'Verify domain',
            description:
              'Checks the _galaxie-verify.<host> TXT record of a brand domain and marks the domain as verified when the value matches.',
          },
          'tenant.lifecycle': {
            label: 'Client lifecycle',
            description:
              'Expired trials, overdue payments and suspension of clients, plus the daily recheck of verified domains. Deletes nothing.',
          },
          'billing.usage_alerts': {
            label: 'Usage alerts',
            description: '80%, 100% and overage alerts for the tiers of the month. Never turns anything off.',
          },
          'billing.close_month': {
            label: 'Month close',
            description:
              'Previous month usage statement and overage on the Stripe Billing Meter. Never deletes anything.',
          },
        },
        title: 'Tasks',
        description:
          'One-off, long-running work in the queue (loads, backfills, logo library, mirror), resumed from the checkpoint if the container dies. Anything that deletes, replaces or relinks data runs as a preview first; the real run only starts when an admin approves it.',
        enqueue: 'Enqueue',
        limit: 'The {n} most recent. For the rest: gs tarefa listar.',
        unavailable: 'The task queue does not exist in this database yet (pending migration).',
        filters: {
          all: 'All',
          awaiting: 'Awaiting approval',
          pendente: 'Pending',
          retomada: 'Resuming',
          rodando: 'Running',
          falha: 'Failed',
          concluida: 'Done',
          cancelada: 'Canceled',
        },
        states: {
          pendente: 'Pending',
          retomada: 'Resuming',
          rodando: 'Running',
          concluida: 'Done',
          falha: 'Failed',
          cancelada: 'Canceled',
          outro: 'Other',
        },
        awaitingBadge: 'Awaiting approval',
        previewBadge: 'Preview',
        approvedBadge: 'Approved',
        destructiveBadge: 'Destructive',
        columns: {
          type: 'Type',
          state: 'State',
          priority: 'Priority',
          attempts: 'Attempts',
          age: 'Age',
          worker: 'Worker',
          progress: 'Progress',
          actions: 'Actions',
        },
        workers: {
          title: 'Workers',
          description:
            'Who is running the queue right now, from the leases in the database: the worker renews every 30 s, and the lease expires after 90 s without renewal.',
          none: 'No worker has taken a task in the last 24 h. Check the worker service (docker compose ps worker).',
          states: { busy: 'Running', idle: 'Idle', expired: 'Lease expired' },
          task: 'attempt {attempt}',
          batch: 'Batch: {batch}',
          renewed: 'Lease renewed {when}, valid until {until}',
          lastSeen: 'Last task finished {when}',
          expiredHint:
            'The worker stopped renewing (crashed or stuck): the task goes back to the queue with its checkpoint, and another worker resumes it.',
        },
        empty: 'No tasks in the queue.',
        emptyFilter: 'No tasks in this state.',
        view: 'View',
        progressOf: '{done} of {total}',
        detail: {
          title: 'Task {type}',
          requested: 'Requested {when} by {who}',
          loading: 'Loading the task…',
          attempts: 'Attempt {n} of {max}',
          worker: 'Worker {worker}, lease until {until}',
          finished: 'Finished {when}',
          approvedFrom: 'Approved run of preview {id}',
          reprocessOf: 'Reprocesses task {id}',
          detail: 'Detail',
          lastError: 'Last error',
          params: 'Parameters',
          noParams: 'No parameters.',
          progress: 'Progress',
          batch: 'Batch: {batch}',
          preview: 'Preview',
          previewHint: 'What the real run will change. Nothing has changed yet.',
          previewPending: 'The preview has not finished yet: the plan shows up here when it does.',
          counts: 'Counts',
          sample: 'Sample',
          log: 'Log',
          checkpoint: 'Checkpoint',
          noCheckpoint: 'No checkpoint saved.',
          runs: 'Runs',
          noRuns: 'Has not run yet.',
          resumed: 'resumed',
          approvals: 'Approved run',
          reprocesses: 'Reprocessing',
          linked: '{status}, by {who}, {when}',
          open: 'Open',
        },
        actions: {
          cancel: 'Cancel task',
          cancelTitle: 'Cancel task {type}?',
          cancelBody: 'It leaves the queue and does not run. To run it later, reprocess it.',
          reprocess: 'Reprocess',
          reprocessTitle: 'Reprocess task {type}?',
          reprocessBody: 'A new task with the same parameters, linked to this one, goes into the queue.',
          reprocessPreviewBody:
            'This type deletes, replaces or relinks data: the reprocessing goes in as a preview, and the real run needs a new approval.',
          approve: 'Approve and run',
          approveTitle: 'Approve the run of {type}?',
          approveBody:
            'The real run goes into the queue with the same parameters as the preview. Check the preview plan: that is what will be applied.',
          back: 'Back',
        },
        form: {
          title: 'Enqueue task',
          description:
            'Parameters follow the chosen type and are checked on the server before entering the queue.',
          type: 'Type',
          priority: 'Priority',
          priorityHint: 'Higher goes first (default 0).',
          preview: 'Preview only',
          previewHint:
            'Counts and samples what would change, without changing anything. Then approve the run.',
          previewRequired: 'This type deletes, replaces or relinks data: it only goes in as a preview.',
          noPreview: 'This type has no preview: it runs directly.',
          optional: 'optional',
          defaultValue: 'default {value}',
          json: 'In JSON.',
          submit: 'Enqueue',
          cancel: 'Cancel',
          noTypes: 'No task types registered.',
        },
        feedback: {
          queued: 'Task queued.',
          previewQueued: 'Preview queued. When it finishes, the plan shows up here for approval.',
          canceled: 'Task canceled.',
          reprocessed: 'Reprocessing queued.',
          approved: 'Run approved and queued.',
        },
        errors: {
          tipo_desconhecido: 'Unknown task type.',
          params_invalidos: 'Invalid parameters.',
          param_reservado: 'This parameter is filled in by the system.',
          previa_obrigatoria:
            'This type deletes, replaces or relinks data: enqueue a preview and approve it later.',
          sem_previa: 'This type has no preview mode.',
          nao_encontrada: 'Task not found.',
          nao_pendente: 'Only a pending task can be canceled.',
          nao_encerrada: 'The task has not finished yet: wait or cancel it before reprocessing.',
          nao_e_previa: 'This task is not a preview.',
          previa_nao_concluida: 'Only a finished preview can be approved.',
          previa_sem_resultado: 'The preview did not save its plan: reprocess the preview.',
          ja_aprovada: 'This preview has already been approved.',
          invalidInput: 'Invalid request.',
          unknown: 'Could not complete.',
        },
      },
      blocks: {
        changed: 'changed',
        required: 'Required',
        invalid: 'invalid',
        rowMenu: 'More actions: {name}',
        resetToEnv: 'Back to the .env default',
        viewHistory: 'View in history',
        undo: 'Undo',
        save: 'Save',
        pendingCount: 'Unsaved changes: {count}',
        saveTitle: 'Save {count} {count|change|changes}?',
        saveBody: '{changes}. Each key is recorded in the history.',
        sports: {
          postgameTitle: 'Post-match by sport',
          postgameDescription:
            'Closes the match after the final whistle: final score, stats and plays. One sport per row; Formula 1 has its own pipeline.',
          postgameOn: '{mode}: checks every {minutes} min.',
          postgameOff: 'Off: the result only comes with the next day schedule.',
          mode: 'Post-match mode: {sport}',
          interval: 'Minutes between checks: {sport}',
          toggle: 'Post-match: {sport}',
          turnAllOff: 'Turn all off',
          turnAllOn: 'Turn all on',
          allOffTitle: 'Turn post-match off for every sport?',
          allOffBody:
            'The {count} {count|sport that is|sports that are} on will only get results with the next day schedule. Each sport is recorded in the history.',
          allOnTitle: 'Turn post-match on for every sport?',
          allOnBody:
            'The {count} {count|sport that is off goes|sports that are off go} back to the .env mode or to closing.',
          planTitle: 'Plan by sport',
          planDescription:
            'Contracted plan of each API. Without its own plan, the sport inherits the default plan.',
          planOf: 'Plan: {sport}',
          inherits: 'inherits the default',
          resetBody:
            'The panel override is removed from these keys and the VPS .env or the code default applies again: {keys}. Each key is logged in the history.',
          bulkBlocked: 'Save or undo your changes before turning all on or off.',
        },
        mirror: {
          title: 'Periods by sport',
          description:
            'One sport per row: how many calls per day the mirror estimates with the saved periods. Pick a sport to edit the periods of each endpoint.',
          estimate: '~{calls} {calls|call|calls}/day',
          noInventory: 'no inventory',
          edit: 'Edit periods',
          editOf: 'Edit periods: {sport}',
          editing: 'Editing',
          periodsOf: 'Periods by endpoint · {sport}',
        },
        jobs: {
          title: 'Job schedule',
          description:
            'When each job runs (5-field cron, in UTC), grouped by area. The scheduler rereads the schedule every 30 seconds.',
          search: 'Search jobs…',
          searchLabel: 'Search the job schedule',
          empty: 'No job with that name.',
          state: 'State',
          on: 'On',
          off: 'Off',
          edit: 'Edit schedule',
          editTitle: 'Schedule: {name}',
          others: 'Other schedule settings',
          areas: {
            live: 'Live',
            data: 'Data',
            ai: 'AI',
            content: 'Content',
            maintenance: 'Maintenance',
          },
        },
        status: {
          configured: 'Set',
          missing: 'Missing',
          expiresIn: 'Expires in {days} {days|day|days}',
          online: 'Up',
          offline: 'Down',
          endsWith: 'ends with {hint}',
          menu: 'Actions: {name}',
          change: 'Replace',
          test: 'Test',
          changeTitle: 'Replace {name}',
          changeBody:
            'This key lives only in the VPS .env: it opens the vault, the sign-in or the database and cannot be stored in the database. Replace it there ({keys}) and restart: {services}.',
          serverOnly: 'Server only',
          inPanel: 'From the panel',
          inEnv: 'From .env',
          unreadable: 'Does not open with the current key',
          resetToEnv: 'Back to .env',
          reseal: 'Re-encrypt with the current key',
          resealHint: 'Some keys were saved with the old encryption key.',
          close: 'Close',
          credentialsTitle: 'Credentials',
          credentialsDescription: 'Every key in one place. The value never shows: only whether it is set.',
          groups: {
            sports: { title: 'Sports data', description: 'Provider and videos.' },
            ai: {
              title: 'Artificial intelligence',
              description: 'Providers used by the internal AI and by Cosmos.',
            },
            infra: {
              title: 'Infrastructure',
              description: 'Storage, email, login, metrics and webhook signing.',
            },
            payments: {
              title: 'Payments',
              description: 'Stripe for Cosmos AI and, later, for subscriptions.',
            },
            age: {
              title: 'Age verification',
              description: 'Galaxie account at Didit (age verification module).',
            },
          },
          servicesTitle: 'Service status',
          servicesDescription: 'Each container reports its own state; the API reports only on startup.',
        },
        integrations: {
          connected: 'Connected',
          disconnected: 'Disconnected',
          attention: 'Needs attention',
          openCredentials: 'Go to Credentials',
          github: {
            name: 'GitHub',
            description: 'The "Suggest or report something" button opens an issue in the {repo} repo.',
            noRepo:
              'The "Suggest or report something" button opens an issue in the suggestions repo (no repo yet).',
            unreadable: 'The saved token does not open with this container key: save it again.',
            feedbackLocked: 'Connect GitHub (repo and token) to turn the button on.',
          },
        },
        ai: {
          budgetTitle: 'Internal AI budget',
          today: 'Today, {day}',
          rulerMarks: 'Reference marks',
          pricingTitle: 'Price table',
          pricingChecked: 'Checked on',
          pricingOk: 'No warnings: prices checked less than 60 days ago and no change in the next 30.',
          pricingStale:
            '{provider} prices checked {days} {days|day|days} ago ({date}): check the official page and update config/ai-pricing.yaml.',
          pricingChange:
            '{model} changes price on {date} (in {days} {days|day|days}): US$ {input}/{output} per 1 million tokens. It applies on that day automatically.',
          pricingUnpriced:
            '{model} is in use without its own price: the cap uses the provider’s most expensive price. Add the price in AI_MODEL_PRICES.',
          spendTitle: 'Spend today',
          capBadge: 'cap US$ {cap}',
          noCap: 'no cap',
          ofCap: '{percent}% of the cap · resets at {start} ({timeZone})',
          noCapTurn: 'No cap · resets at {start} ({timeZone})',
          others: 'Others',
          noSpend: 'No spend today.',
          bandsTitle: 'Priority bands',
          bandsDescription:
            'Pick a band to change its share of the cap. Each band only spends its share: the one that runs out stops first.',
          bandShare: '{share}% of the cap',
          modelsTitle: 'Model of each agent',
          modelsDescription: 'Provider and model of each agent. Empty uses the provider default.',
          inUse: 'In use: {model}',
          agents: {
            general: 'General: light, standard and research tiers',
            review: 'Lineup review',
            channels: 'Where to Watch: channels',
            matchChannel: 'Where to Watch: match channel',
            rights: 'Where to Watch: rights',
            context: 'Match context and recap',
            curator: 'Curation',
            f1: 'Formula 1: bios and profiles',
            wtw: 'Where to Watch: round allocation',
            lineups: 'Operator lineups and offers',
          },
        },
      },
      aiPolicy: {
        title: 'AI policy',
        description:
          'How the daily US$ cap is split by priority. Each call only draws from its own band; a band that runs out never takes from another, and the job falls back to deterministic text.',
        bands: {
          p0: {
            label: 'P0 · LATAM football',
            description:
              'Competitions above the audience cut in a market of the region (Brasileirão, Libertadores, Liga MX…).',
          },
          reserve: {
            label: 'P0 reserve',
            description: 'Cushion only P0 can use once its own band is spent, for peak days.',
          },
          p1: {
            label: 'P1 · other football',
            description:
              'Football the product covers with audience below the cut (the European leagues, for example).',
          },
          clients: {
            label: 'Clients and line-ups',
            description: 'Client channel lists and operator channel line-ups.',
          },
          rest: {
            label: 'Rest',
            description: 'Editorial and review agents, and competitions with no audience in the region.',
          },
          manual: {
            label: 'Manual runs',
            description: 'Any command run outside the scheduler, whatever the agent.',
          },
        },
        total: 'Total: {sum}%',
        totalInvalid: 'The bands must add up to 100% (now: {sum}%).',
        unlimited: 'No limit',
        unlimitedHint: 'Without a global cap, the bands have no cap either.',
        spent: 'today US$ {used} of US$ {limit}',
        spentNoLimit: 'today US$ {used} (no cap)',
        reserveIn: 'inside the P0 cap',
        day: 'Budget day {day}: rolls over at {start} ({timeZone}).',
        save: 'Save policy',
        saved: 'AI policy saved',
        reset: 'Undo',
        resetDefault: 'Back to default',
        resetDone: 'AI policy back to default',
        resetConfirmBody:
          'The panel overrides for the bands, the global US$ cap and the P0/P1 cut are removed, and the env or the code default applies again. AI cost changes from the next call on.',
        confirmCost: 'These flags affect AI cost.',
        dailyUsd: {
          label: 'Global cap (US$/day)',
          description: 'The most AI spends per day across all bands.',
        },
        minAudience: {
          label: 'P0/P1 cut (minimum audience)',
          description:
            'Audience points from which a competition is P0; below that, with any audience, it is P1.',
        },
      },
      search: {
        settings: 'Settings',
        pages: 'Pages',
        placeholder: 'Search settings…',
        soon: 'Coming soon',
        secret: 'credential',
        openHint: 'opens the page at the setting',
        tip: 'Also finds by key: “AI_DAILY”, without accents: “orcamento”',
      },
      pageChrome: {
        breadcrumb: 'Breadcrumb',
        root: 'Settings',
        updated: 'Updated {when}',
        refresh: 'Refresh',
        filter: {
          label: 'Which settings to show',
          all: 'All',
          changed: 'Changed in the panel ({count})',
          none: 'None changed',
          hint: 'Only rows whose value comes from the panel and overrides the .env.',
          empty: 'No setting on this page was changed in the panel.',
        },
        onThisPage: 'On this page',
        job: 'Job {job}',
        history: 'History of this area',
      },
      home: {
        title: 'Home',
        groupsTitle: 'All areas',
        description:
          'What needs action in Settings right now. Each card leads to the page where it gets solved.',
        nothing: 'Nothing pending',
        unavailable: 'No data right now',
        soon: 'Coming soon',
        cards: {
          review: {
            title: 'Catalog review',
            description: 'Catalog items waiting for review.',
            count: { one: '{count} pending item', other: '{count} pending items' },
          },
          requests: {
            title: 'Operator requests',
            description: 'Lineup correction requests still open.',
            count: { one: '{count} open request', other: '{count} open requests' },
          },
          failedJobs: {
            title: 'Failed jobs',
            description: 'Jobs that failed in the last 24 hours.',
            count: { one: '{count} failed job', other: '{count} failed jobs' },
          },
          alerts: {
            title: 'Open alerts',
            description: 'Services without signal and AI account problems.',
            count: { one: '{count} alert', other: '{count} alerts' },
          },
          credentials: {
            title: 'Missing credential',
            description: 'Keys and secrets the container does not have.',
            count: { one: '{count} missing credential', other: '{count} missing credentials' },
          },
          aiCeiling: {
            title: 'AI near the ceiling',
            description: "Today's AI spend against the daily US$ ceiling.",
            near: "{percent}% of today's ceiling",
          },
          signups: {
            title: 'Sign-ups to approve',
            description: 'New sign-ups and trials waiting for approval.',
          },
        },
        recent: {
          title: 'Recently changed',
          description: 'The latest changes made in the panel.',
          empty: 'No changes in the panel yet.',
          set: '{who} changed it {when}',
          reset: '{who} reset it to default {when}',
          all: 'View history',
        },
      },
      settings: {
        DAILY_MAX_DETAILS: {
          label: 'Daily cap: finished match details',
          description:
            'fixtures?ids= calls per day in the daily sync (20 matches per call). Empty = plan default (free 35, paid 2,000); unlimited = no cap.',
        },
        DAILY_ROTATION_CALLS: {
          label: 'Daily cap: squads, sidelined and trophies rotation',
          description:
            'Calls per day of the people rotation in the daily sync, shared by squads, coaches, transfers, sidelined and trophies. Empty = plan default (free 5, paid 1,500); unlimited = no cap.',
        },
        DAILY_SEASON_LISTS: {
          label: 'Daily cap: season relist',
          description:
            'fixtures?league&season calls per day in the daily sync. Empty = plan default (free 0, paid 300); unlimited = no cap.',
        },
        DAILY_PLAYER_STATS_PAGES: {
          label: 'Daily cap: player numbers',
          description:
            'players?league&season pages per day in the daily sync (1 page = 1 call). Empty = plan default (free 0, paid 1,000); unlimited = no cap.',
        },
        MIRROR_BUDGET_PERCENT: {
          label: 'Mirror budget',
          description:
            'Share of the daily quota of each paid API that sync:mirror may spend (the free plan stays at 10 calls). Up to 50%: in production 25% is kept for live and the rest is shared with the daily sync and the loads.',
          unit: '%',
        },
        MIRROR_GROUP_ORDER_FOOTBALL: {
          label: 'Mirror group order: football',
          description:
            'Each group once, comma separated; the next one only gets what is left of the budget. temporada (reference and current season), palpites-odds, estatisticas (team statistics and derbies), tier3 (current season tier 3), elencos (squads tier 2+).',
        },
        MIRROR_GROUP_ORDER_SPORTS: {
          label: 'Mirror group order: other sports',
          description:
            'Applies to the 11 APIs besides football. Each group once, comma separated: temporada (reference and current season), por-jogo (per game), por-time (per team).',
        },
        LIVE_FEATURED: {
          label: 'Main match detail',
          description:
            'Fetches lineups, statistics and events of the featured match on every live update. Off, live only updates score and clock. Automatic turns it on when the daily quota allows (each update then costs 2 calls).',
        },
        LIVE_MAX_INTERVAL_MINUTES: {
          label: 'Maximum interval between updates',
          description:
            'Longest acceptable wait between two readings of a live match. Lower means fresher scores and more quota.',
          unit: 'min',
        },
        LIVE_IDLE_EXIT_MINUTES: {
          label: 'Stop idle live after',
          description:
            'With no match in the next minutes, the live process exits and the scheduler restarts it in the next window.',
          unit: 'min',
        },
        POSTGAME_MAX_CALLS_DAY: {
          label: 'Post-match cap per sport',
          description:
            'Calls per day post-match closing may spend in each sport, besides the daily schedule. At the cap, the rest of the day waits for the next day schedule.',
        },
        LIVE_MIN_PRIORITY: {
          label: 'Leagues followed live',
          description:
            'Lowest league priority live follows. With spare quota, including low avoids matches marked live with no score.',
        },
        LIVE_PROTECT_DAILY: {
          label: 'Calls reserved for the daily sync',
          description: 'Calls of the day live never uses. Empty follows what quota control planned.',
          unit: 'calls',
        },
        LIVE_POLL_INTERVAL_SECONDS: {
          label: 'Expected live freshness',
          description: 'Used by the API to alert when live data falls behind.',
          unit: 's',
        },
        AI_JOB_WTW_RUN_LIMIT: {
          label: 'Where to Watch: fixtures per run',
          description: 'How many fixtures Where to Watch checks in each run of the job.',
        },
        AI_JOB_WTW_RUN_CALLS: {
          label: 'Where to Watch: AI searches per run',
          description: 'Cap on model calls in each run of the Where to Watch job.',
        },
        AI_JOB_WTW_CHANNEL_CALLS: {
          label: 'Fixture channel: AI searches per run',
          description: 'Cap on model calls in each run of the channel search from the round schedule.',
        },
        AI_JOB_WTW_RIGHTS_CALLS: {
          label: 'Broadcast rights: searches per run',
          description: 'Cap on rights searches per competition in each run (twice a day).',
        },
        AI_JOB_REVIEW_MAX: {
          label: 'Semantic review: suggestions per run',
          description: 'How many edit suggestions the AI decides in each run.',
        },
        AI_JOB_LINEUPS_REVISIT_DAYS: {
          label: 'Channel lineup: revisit after',
          description: 'Minimum age of what was seen to enter the weekly revisit.',
          unit: 'days',
        },
        AI_JOB_LINEUPS_REVISIT_MAX: {
          label: 'Channel lineup: AI calls in the revisit',
          description: 'Cap on model calls in each weekly revisit.',
        },
        AI_JOB_LINEUPS_REVISIT_MAX_PAGES: {
          label: 'Channel lineup: pages in the revisit',
          description: 'Pages fetched in each weekly revisit; the rest waits for the next week.',
        },
        AI_JOB_LINEUPS_PAGES_MAX_PAGES: {
          label: 'Official plan page: pages per run',
          description: 'Plan pages read in each daily run (no AI, 25-day cache).',
        },
        AI_JOB_CHANNEL_LISTS_MAX: {
          label: 'Client channel lists: lists per run',
          description: 'How many pending lists the AI checks in each run.',
        },
        CHANGE_FEED_RETENTION_DAYS: {
          label: 'Change feed retention',
          description: 'How many days changes stay in the feed before cleanup.',
          unit: 'days',
        },
        EXPLORE_MIN_INTERVAL_SEC: {
          label: 'Home summary minimum interval',
          description:
            'A game change only rebuilds the Explore summary this long after the last build. 0 = no brake; the 10-minute rebuild still runs.',
          unit: 's',
        },
        AI_PROVIDER: {
          label: 'AI provider',
          description: "Who writes the agents' texts. Switching requires the new provider's key to be set.",
        },
        AI_MODEL_LIGHT: {
          label: 'Light model',
          description: 'Short, high-volume tasks: classification and revalidation.',
        },
        AI_MODEL_STANDARD: {
          label: 'Standard model',
          description: 'Post-match recaps and pre-match context.',
        },
        AI_MODEL_RESEARCH: { label: 'Research model', description: 'Web research for Where to Watch.' },
        AI_STATUS: {
          label: 'AI',
          description:
            'Master switch: on or off for every agent. Off, no call goes to the provider (not even for agents set to agent=on) and agents fall back to deterministic text.',
        },
        RECAP_INPUT_MAX_AGE_HOURS: {
          label: 'Full recap recheck',
          description:
            'The post-match recap skips a game whose data has not changed since the last check. After this many hours it rechecks everything even without changes.',
          unit: 'h',
        },
        AI_AGENT_STATUS: {
          label: 'AI per agent',
          description:
            'Turns AI off for specific agents while AI is on, as agent=on|off separated by commas (e.g. wtw=off). agent=on and agents not listed follow the global state: with AI off, all are off. Empty: all follow the global state.',
        },
        AI_DAILY_TOKEN_BUDGET: {
          label: 'Daily token budget',
          description:
            'Token cap per day (UTC) across all agents: a number, or "No limit". Once reached, agents fall back to deterministic text. 0 is not accepted: to turn AI off, use the AI state.',
          unit: 'tokens',
        },
        AI_DAILY_USD_BUDGET: {
          label: 'Daily budget in US$',
          description:
            'AI spend cap per day (UTC) across all agents: tokens plus web searches (Google Search on Gemini is billed per query). Once reached, agents fall back to deterministic text. A number, or "No limit"; 0 is not accepted (to turn AI off, use the AI state).',
          unit: 'US$',
        },
        AI_AGENT_USD_BUDGETS: {
          label: 'Daily cap per agent',
          description:
            'US$ per day for each agent, as agent=value separated by commas (e.g. lineups=2,wtw=unlimited). An agent that hits its cap gets no AI until the UTC day rolls over; unlimited removes its own cap; agents not listed keep the code cap or, without one, the new-agent cap. The list merges agent by agent over the code defaults: only the agents listed change. 0 is not accepted: to turn an agent off, use AI per agent. Empty uses the default.',
        },
        AI_AGENT_DEFAULT_USD_BUDGET: {
          label: 'Daily cap for a new agent',
          description:
            'US$ per day for each agent missing from the per-agent caps (a new agent, for example): it gets AI, but only up to this amount, and the log warns once a day that it is on the default. A number, or "No limit" (only the global cap applies); 0 is not accepted.',
          unit: 'US$',
        },

        AI_BAND_SHARES: {
          label: 'AI budget bands',
          description:
            'Share of the daily US$ cap for each band, as band=%: p0 (LATAM football), reserve (P0-only reserve), p1 (other football), clients (clients and channel line-ups), rest (everything else) and manual (runs outside the scheduler). They add up to 100. A band that runs out never takes from another. Edit it in the AI policy card.',
        },
        AI_P0_MIN_AUDIENCE: {
          label: 'P0/P1 cut',
          description:
            'Minimum audience (points in config/geo/market-audience.yaml, 1 to 40) for a competition to be P0, LATAM football. Below that, with any audience, it is P1.',
          unit: 'points',
        },
        AI_BUDGET_DAY_START: {
          label: 'Budget day rollover',
          description:
            'Local time (HH:MM) when every AI cap starts over. The 06:00 default keeps the whole evening round in a single day.',
        },
        AI_BUDGET_TIMEZONE: {
          label: 'Budget day time zone',
          description: 'IANA time zone of the budget day rollover (e.g. America/Sao_Paulo).',
        },
        AI_MAX_SEARCHES_PER_CALL: {
          label: 'Web searches per call',
          description:
            'Search cap for each research call. OpenAI and Anthropic enforce it; Gemini gets it as an instruction, and calls that go over show up in AI spend today.',
          unit: 'searches',
        },
        AI_MAX_RETRIES: {
          label: 'Extra attempts',
          description: 'How many times to retry a call on a transient provider error.',
        },
        AI_MODEL_PRICES: {
          label: 'Price per token',
          description:
            'Model prices in US$ per 1 million tokens, as model=input/cache/output separated by commas (e.g. deepseek-flash=0.15/0.003/0.6). Applies over the code table in the spend count and the daily US$ cap; an empty cache uses the input price, and an optional fourth value is the cache write. Use it to fix a price or add a new model without a deploy. Empty uses the code table.',
        },
        AI_TIMEOUT_MS: {
          label: 'Timeout per call',
          description: 'Longest wait for a provider answer.',
          unit: 'ms',
        },
        AI_REVIEW_PROVIDER: {
          label: 'Semantic review AI',
          description:
            'AI that decides the edit suggestions of the Semantic review (Settings → Review). Default: Gemini.',
        },
        AI_REVIEW_MODEL: {
          label: 'Semantic review model',
          description:
            "Model of the AI that decides edit suggestions. Empty uses the chosen provider's default.",
        },
        AI_CHANNELS_PROVIDER: {
          label: 'Channel list AI',
          description:
            "AI that checks the leftovers of matching the client's channel list with the rights. Default: Gemini.",
        },
        AI_CHANNELS_MODEL: {
          label: 'Channel list model',
          description: "Model of the channel list AI. Empty uses the chosen provider's default.",
        },
        AI_CONTEXT_PROVIDER: {
          label: 'Context and recap AI',
          description:
            'AI that writes the pre-match scenario and the recap. Empty follows the general AI (AI_PROVIDER).',
        },
        AI_CONTEXT_MODEL: {
          label: 'Context and recap model',
          description: 'Standard-tier model for context and recap. Empty uses the chosen provider’s default.',
        },
        AI_CURATOR_PROVIDER: {
          label: 'Curation AI',
          description:
            'AI that researches with sources for curation. Only providers with web search. Empty follows the general AI.',
        },
        AI_CURATOR_MODEL: {
          label: 'Curation model',
          description: 'Research-tier model for curation. Empty uses the chosen provider’s default.',
        },
        AI_F1_PROVIDER: {
          label: 'Formula 1 AI',
          description:
            'AI for driver bios and profiles (research with sources). Only providers with web search. Empty follows the general AI.',
        },
        AI_F1_MODEL: {
          label: 'Formula 1 model',
          description: 'Research-tier model for bios and profiles. Empty uses the chosen provider’s default.',
        },
        AI_WTW_PROVIDER: {
          label: 'Round allocation AI',
          description:
            'AI for Where to Watch round allocation. Only providers with web search. Empty follows the general AI.',
        },
        AI_WTW_MODEL: {
          label: 'Round allocation model',
          description: 'Research-tier model for allocation. Empty uses the chosen provider’s default.',
        },
        AI_LINEUPS_PROVIDER: {
          label: 'Lineups and offers AI',
          description:
            'AI that researches operator lineups and plans. Only providers with web search. Empty follows the season rights AI.',
        },
        AI_LINEUPS_MODEL: {
          label: 'Lineups and offers model',
          description:
            'Research-tier model for lineups. Empty follows the rights model or the provider’s default.',
        },
        WTW_MARKETS: {
          label: 'Active markets',
          description: 'Countries where Where to Watch researches where each match airs.',
        },
        WTW_MIN_RELEVANCE: {
          label: 'Minimum relevance to use AI',
          description: 'Only matches with market relevance from this value up spend AI on round allocation.',
          unit: '/100',
        },
        WTW_DAILY_USD_PER_MARKET: {
          label: 'Daily cap per market',
          description: 'Maximum AI spend per country, per day.',
          unit: 'US$',
        },
        WTW_CHANNEL_WEEKLY_CRON: {
          label: 'Match channel: weekly lookup',
          description:
            'When to research the channel of matches in rounds starting 3 to 10 days ahead (schedules come out at least a week before). One lookup covers the whole round; a match with a confirmed channel is never researched again. Default: Monday at 06:00 UTC.',
        },
        WTW_CHANNEL_RETRY_OFFSETS: {
          label: 'Match channel: new attempts',
          description:
            'How long before the first match of the round to try again, only for matches still without a confirmed channel in the market (e.g. 3d,1d or 36h; off disables). The largest one also sets where the weekly lookup starts.',
        },
        WTW_CHANNEL_POST: {
          label: 'Match channel: after the match',
          description:
            'Confirms who aired the finished matches left without a channel (up to 72 hours later). It also feeds Where to Watch for finished matches.',
        },
        AI_RIGHTS_PROVIDER: {
          label: 'Where to Watch source (AI)',
          description:
            "AI that finds which channels and platforms carry each competition in each country — the basis of Where to Watch. Empty uses the other agents' provider; Gemini researches with Google Search.",
        },
        AI_RIGHTS_MODEL: {
          label: 'Where to Watch source model',
          description:
            "Model of the AI that researches Where to Watch channels. Empty uses the chosen provider's default.",
        },
        LINEUP_MIN_REVIEW_STATUS: {
          label: 'Minimum review of the channel lineup',
          description:
            'Operators, plans and streaming services in Where to Watch only reach the API from this editorial status on (draft, reviewed or approved).',
        },
        LINEUP_PROMPT_MAX_CHARS: {
          label: 'Page text per platform (channel lineup)',
          description:
            "What it does: caps how much text from a platform's plan pages goes to the AI in each channel lineup extraction (research and the daily revisit), split evenly across the pages; it controls the cost per call. Approximate cost: every 10,000 characters are ~2,500 input tokens, ~US$ 0.00075 on Gemini Flash-Lite (~US$ 0.011 at the 150,000 default). Side effect: whatever goes past the cap is cut from the end of the page and the AI does not see those plans, prices and channels; the revisit marks nothing as removed and the cut shows in the log and in the run summary.",
          unit: 'characters',
        },
        LINEUP_PAGE_MAX_CHARS: {
          label: 'Text of one page (channel lineup)',
          description:
            'Cap for a single page in the channel lineup extraction (research and revisit), within the per-platform cap. The default equals the platform cap: it only limits when lower. Whatever goes past it is cut from the end of the page and the AI does not see those plans and prices; the cut shows in the log and in the run summary.',
          unit: 'characters',
        },
        YOUTUBE_SEARCH_DAILY_QUOTA: {
          label: 'YouTube searches per day',
          description:
            'The search bucket (search.list), counted in queries: 100 per day on a default project. More requires an increase approved by Google.',
          unit: 'queries',
        },
        YOUTUBE_DAILY_QUOTA: {
          label: 'YouTube daily quota (general)',
          description:
            'Units per day for the other calls: channel uploads, video and channel details (resets at Pacific midnight).',
          unit: 'units',
        },
        YOUTUBE_QUOTA_RESERVE_PERCENT: {
          label: 'YouTube quota reserve',
          description: 'Share of both buckets the video agent never spends.',
          unit: '%',
        },
        RELATED_MARKETS: {
          label: 'Video markets',
          description:
            'Countries whose relevance decides which matches get videos and which language to search. Empty uses the Where to Watch markets.',
        },
        RELATED_MIN_RELEVANCE: {
          label: 'Minimum relevance to search videos',
          description: 'Matches below this in every market do not spend YouTube quota.',
        },
        RELATED_MAX_VIDEOS: {
          label: 'Maximum videos per match',
          description:
            'Videos published per match and language. Fewer videos also reduces YouTube quota use.',
          unit: 'videos',
        },
        RELATED_MARKET_WEIGHTS: {
          label: 'Weight of each market',
          description:
            "Multiplies the match's relevance in the market when sharing the searches (e.g. BR:1,AR:0.6). Empty uses the default.",
        },
        RELATED_MAX_SEARCHES_PER_EVENT: {
          label: 'Searches per match (total)',
          description:
            'Cap on search queries per match across all rounds. Official channels come first and do not count here.',
          unit: 'searches',
        },
        RELATED_MAX_SEARCHES_PER_RUN: {
          label: 'Searches per match in each round',
          description:
            'Queries per match in one round; the search stops early when the first brings no usable video.',
          unit: 'searches',
        },
        RELATED_CHANNEL_ENOUGH: {
          label: 'Official videos that skip the search',
          description:
            'With this many usable videos on the official channels (clubs, league, broadcasters), the match spends no search.',
          unit: 'videos',
        },
        RELATED_CHANNEL_REFRESH_MINUTES: {
          label: 'Official channels re-read',
          description:
            "Between searches, the match's channel uploads are read again at this interval. 0 reads every round.",
          unit: 'min',
        },
        RELATED_REVALIDATE_MINUTES: {
          label: 'Video revalidation',
          description: 'Stored videos are re-checked (taken down, statistics) at most once per interval.',
          unit: 'min',
        },
        RELATED_RESERVE_MAX_PERCENT: {
          label: "Search reserve for the day's schedule",
          description:
            "Cap on the share of the day's searches kept for matches still to be played, by priority. 0 disables it.",
          unit: '%',
        },
        RELATED_SEARCH_AFTER_KICKOFF_MINUTES: {
          label: 'First search after kickoff',
          description:
            'At the final whistle the search does not find the highlights yet: before this, only the official channels are read.',
          unit: 'min',
        },
        RELATED_LOOKBACK_HOURS: {
          label: 'Finished matches window',
          description: 'Only matches finished in the last hours enter the video queue.',
          unit: 'h',
        },
        RELATED_SECOND_SEARCH_MINUTES: {
          label: 'Second search after',
          description:
            'Highlights are often published after full time: a second search runs this long after the first. 0 turns it off.',
          unit: 'min',
        },
        RELATED_RESEARCH_HOURS: {
          label: 'Full search every',
          description: 'Between two full searches of the same match, videos are only revalidated.',
          unit: 'h',
        },
        RELATED_CREATOR_MIN_SUBSCRIBERS: {
          label: 'Minimum creator subscribers',
          description:
            'Channels outside the curated list need at least this many subscribers (reaction and analysis only).',
          unit: 'subscribers',
        },
        APISPORTS_PLAN: {
          label: 'Default api-sports plan',
          description:
            'Applies to every API without its own plan. Sets the daily quota and accessible seasons.',
        },
        QUOTA_LIVE_RESERVE_PERCENT: {
          label: 'Live reserve',
          description:
            'Below this share of the daily quota, only live polling calls api-sports. The account is shared with dev, which stops earlier: there the reserve is at least 70% and applies to live too.',
          unit: '%',
        },
        ASSETS_CUSTOM_LOGOS: {
          label: 'Use the custom logo collection',
          description:
            "On, the API serves the collection's crest wherever there is a mapping (teams, matches, search, standings). Off, it goes straight back to the provider's logos, deleting nothing.",
        },
        FEEDBACK_ENABLED: {
          label: 'Suggestions button',
          description:
            'When off, the button disappears from the app and the server refuses submissions. Anyone with the page already open sees the button go away on reload.',
        },
        FEEDBACK_GITHUB_REPO: { label: 'Suggestions repository' },
        FEEDBACK_GITHUB_TOKEN: { label: 'Suggestions token' },
        SIGNUP_ENABLED: {
          label: 'Public sign-up',
          description:
            'On, /signup accepts sign-ups (when the terms version is filled in). Off, the page shows "coming soon" with the sales contact.',
        },
        SIGNUP_TERMS_VERSION: {
          label: 'Self-service terms version',
          description:
            'Identifier of the version approved by legal (e.g. 2026-11-v1), stored on the organization at every acceptance. Empty = none approved: sign-up stays closed even when on.',
        },
        SIGNUP_PER_IP_PER_DAY: {
          label: 'Organizations per IP per day',
          description:
            'Ceiling of organizations created by the same IP in 24 h (counts the IP of the terms acceptance). Above it, sign-up refuses.',
        },
        TRIAL_DAYS: {
          label: 'Trial days',
          description:
            'Length of every free trial: the Fan Experience trial for self-service sign-ups and team-created customers, and the legacy API trial plan. Applies to new accounts; existing ones keep the stored date.',
        },
        TENANT_TRIAL_EXPIRED_DAYS: {
          label: 'Days in expired trial before cancelling',
          description:
            'After the trial ends without a purchase, how many days the account stays in expired trial before the clock (tenant-lifecycle job) cancels it. Nothing is deleted.',
        },
        TENANT_PAST_DUE_DAYS: {
          label: 'Grace days when past due',
          description:
            'How many days the account keeps working with a pending payment before the clock suspends it. The customer never learns about a failed card from a site that is down.',
        },
        TENANT_SUSPENDED_DAYS: {
          label: 'Days suspended before cancelling',
          description:
            'How many days the account stays suspended before the clock cancels it. Nothing is deleted.',
        },
        TENANT_CANCELLED_RETENTION_DAYS: {
          label: 'Retention days after cancellation',
          description:
            'How many days the data of a cancelled account is kept. Once over, the panel warns; purging depends on the owner’s decision.',
        },
        TRIAL_REMINDER_DAYS: {
          label: 'Trial days with a reminder email',
          description:
            'Days of the trial on which the reminder goes to the Owners and Billing (comma-separated).',
        },
        MODULE_TRIAL_REMINDER_DAYS_BEFORE: {
          label: 'Notice before a module trial ends',
          description: 'How many days before a module trial ends the reminder goes out.',
        },
        STRIPE_SECRET_KEY: { label: 'Stripe: secret key' },
        STRIPE_WEBHOOK_SECRET: { label: 'Stripe: Cosmos webhook secret' },
        STRIPE_BILLING_WEBHOOK_SECRET: { label: 'Stripe: subscription webhook secret' },
        DIDIT_API_KEY: { label: 'Didit: API key' },
        DIDIT_WORKFLOW_ID: { label: 'Didit: age workflow id' },
        DIDIT_DOCUMENT_WORKFLOW_ID: { label: 'Didit: document-only workflow id (no face)' },
        DIDIT_WEBHOOK_SECRET: { label: 'Didit: webhook secret' },
        WTW_ROUND_ALLOCATION: {
          label: 'Per-round allocation (previous design)',
          description:
            'Turns on wtw-run per-round channel allocation (48 h before). Off (default), each match channel comes from the match channel job.',
        },
        AI_MATCH_CHANNEL_PROVIDER: {
          label: 'Match channel AI',
          description:
            'AI that confirms which channel shows each match (match channel job). Empty uses Gemini, which searches with Google Search.',
        },
        AI_MATCH_CHANNEL_MODEL: {
          label: 'Match channel model',
          description: 'Model of the match channel AI. Empty uses the chosen provider default.',
        },
        COSMOS_TRIAL_CREDITS: {
          label: 'Cosmos trial credits',
          description:
            'Credits a tenant gets once, when it turns Cosmos AI on for the first time. Purchased credits do not expire.',
        },
        COSMOS_MOD_HIDE_MAX: {
          label: 'Cosmos ceiling for hiding content',
          description:
            'How far a client can let Cosmos AI hide content: flag only, act and notify, or act on its own.',
        },
        COSMOS_MOD_MUTE_MAX: {
          label: 'Cosmos ceiling for muting',
          description:
            'How far a client can let Cosmos AI mute someone: flag only, act and notify, or act on its own.',
        },
        COSMOS_MOD_MUTE_MAX_HOURS: {
          label: 'Longest Cosmos mute (hours)',
          description: 'Longest mute Cosmos AI can apply. Never more than 24 hours.',
        },
        COSMOS_EMBEDDINGS_PROVIDER: {
          label: 'Assistant search by meaning',
          description:
            'Provider that reads the meaning of the question to find the right part of the docs. Automatic uses the first one with a Cosmos key (OpenAI, then Gemini); off, the assistant searches by words only.',
        },
        COSMOS_ASK_USER_PER_MINUTE: {
          label: 'Assistant questions per person per minute',
          description:
            'How many questions each person can ask Cosmos AI in a minute. Past that, the assistant asks them to wait.',
        },
        COSMOS_ASK_TENANT_PER_MINUTE: {
          label: 'Assistant questions per client per minute',
          description: "All of a client's people combined, in a minute.",
        },
        COSMOS_ASK_TENANT_DAILY_PERCENT: {
          label: 'Share of the daily ceiling for the assistant (%)',
          description: 'How much of the Cosmos AI daily ceiling one client can spend alone on the assistant.',
        },
        COSMOS_BRANDBOOK_USER_PER_HOUR: {
          label: 'Brandbook reads per person per hour',
          description: 'How many brand manuals each person can have read in an hour.',
        },
        COSMOS_BRANDBOOK_TENANT_PER_HOUR: {
          label: 'Brandbook reads per client per hour',
          description: "All of a client's people combined, in an hour.",
        },
        COSMOS_BRANDBOOK_WAIVED_PER_DAY: {
          label: 'Reads without a theme per client per day',
          description:
            'Files that were not a brand manual: Galaxie pays for the read, so the number stays low.',
        },
        COSMOS_BRANDBOOK_TENANT_DAILY_PERCENT: {
          label: 'Share of the daily ceiling for brandbooks (%)',
          description:
            'How much of the Cosmos AI daily ceiling one client can spend alone reading brandbooks.',
        },
        COSMOS_TASK_USER_PER_MINUTE: {
          label: 'Cosmos tasks per person per minute',
          description:
            'Single-call requests (build a widget, connect an integration, ask about the data…) per person in a minute, for each function.',
        },
        COSMOS_ESTIMATES_PER_MINUTE: {
          label: 'Cost estimates per person per minute',
          description:
            'The assistant\'s "about N credits", recalculated at each typing pause. It does not call the provider.',
        },
        COSMOS_PREVIEWS_PER_MINUTE: {
          label: 'Moderation tests per person per minute',
          description: 'Moderation\'s "test with a message". Each test calls the model and spends credits.',
        },
        COSMOS_MODERATION_BATCH_ITEMS: {
          label: 'Moderation: messages per batch',
          description:
            'How many chat and Community messages go together in one model call. Bigger batches cost less per message, but each answer takes longer.',
        },
        COSMOS_MODERATION_BATCH_WAIT_MS: {
          label: 'Moderation: wait to fill a batch (ms)',
          description:
            'The longest a message waits for others to form a batch. This is the review delay when traffic is low.',
        },
        COSMOS_MODERATION_CONCURRENT_BATCHES: {
          label: 'Moderation: batches at once',
          description: 'How many batches each API process sends to the model at the same time.',
        },
        COSMOS_MODERATION_PENDING_MAX: {
          label: 'Moderation: messages waiting',
          description:
            'Messages waiting for review in each API process. Above this, the excess goes straight to the human queue, skipping Cosmos.',
        },
        COSMOS_MODERATION_TENANT_PENDING_MAX: {
          label: 'Moderation: messages waiting per client',
          description:
            "Messages waiting from a single client, so a big match doesn't crowd out the others. Above this, the excess goes to the human queue.",
        },
        COSMOS_MODERATION_OVERFLOW_MAX: {
          label: 'Moderation: excess waiting for the human queue',
          description:
            'Excess messages waiting to enter the human queue. Above this, they are dropped and logged.',
        },
        COSMOS_TRIAL_DAYS: {
          label: 'Trial credits validity',
          description: 'How many days until the Cosmos AI trial credits expire.',
        },
        COSMOS_DAILY_USD_CEILING: {
          label: 'Cosmos AI daily safety ceiling',
          description:
            'Real cost summed across all clients for the day (UTC). Above it, Cosmos refuses new calls until the day rolls over and moderation falls back to rules and people.',
          unit: 'US$',
        },
        COSMOS_USD_BRL: {
          label: 'Cosmos AI dollar exchange rate',
          description:
            'Reais per dollar. Converts the BRL cost of 1 credit to dollars for billing and compares BRL revenue with provider cost in the wallets. Empty, the BRL cost is not used and the BRL margin shows no value.',
          unit: 'R$ per US$',
        },
        COSMOS_CREDIT_BRL: {
          label: 'Cost of 1 Cosmos AI credit',
          description:
            'Provider cost of 1 credit in reais, the same number as in the pricing table. It becomes dollars at the rate above and turns the real cost of each call into credits. Empty, each call charges only the function minimum. Clients never see this number.',
          unit: 'R$',
        },
        COSMOS_CREDIT_USD: {
          label: 'Value of 1 Cosmos AI credit in dollars (optional)',
          description:
            'The same value directly in dollars. When filled, it replaces the cost in reais. Normally left empty. Clients never see this number.',
          unit: 'US$',
        },
        MODERATION_PURGE: {
          label: 'Automatic moderation deletion',
          description:
            "When on, deletes every hour what passed the country rules sheet's deadline: removed content, decisions, internal notes and chat messages. Deadlines are chosen in Country rules. It cannot be undone. The legal hold for content reported to the authorities does not exist yet: do not turn this on before it does.",
        },
        FAN_TOKEN_TTL_SECONDS: {
          label: 'Fan token lifetime',
          description:
            "How long the token the client's server requests stays valid. Age band and country only change on the next token; deleting a Profile takes effect at once.",
          unit: 'seconds',
        },
        FAN_PRESENCE_MAX_GAMES: {
          label: 'Simultaneous games for live presence',
          description:
            'How many games a Profile can count presence in at once. Above that, the signal from a new game does not count (anti-bot). Clients can only lower this number.',
          unit: 'games',
        },
        SHOP_PRICE_CACHE_HOURS: {
          label: 'Shopping price cache',
          description:
            'For how many hours a product price and stock stay valid before the store is asked again. The ceiling is 24 hours; the date and time of the check appear next to the price.',
          unit: 'hours',
        },
        SHOP_GALAXIE_TENANT_IDS: {
          label: 'Galaxie tenants in Shopping',
          description:
            "The Galaxie site and app tenants, the only ones that get Galaxie's affiliate code. Empty, no tenant gets it. Ids separated by commas.",
        },
        FAN_TOKEN_SECRET: { label: 'Fan token secret (.env)' },
        GUARDIAN_CONTACT_KEY: { label: 'Guardian email key (.env)' },
        CHAT_ROOM_OPEN_BEFORE_MINUTES: {
          label: 'Chat: room opening',
          description:
            'How many minutes before kickoff the Match Room opens. The client can change it for its operation, up to 24 hours.',
          unit: 'minutes',
        },
        CHAT_ROOM_CLOSE_AFTER_MINUTES: {
          label: 'Chat: room closing',
          description:
            'How many minutes after the final whistle the room closes and becomes read-only. The client can change it, up to 24 hours.',
          unit: 'minutes',
        },
        CHAT_SLOW_MODE_SECONDS: {
          label: 'Chat: default slow mode',
          description:
            'Minimum interval between two messages from the same fan. 0 turns it off. The client and moderators change it per room.',
          unit: 'seconds',
        },
        CHAT_FLOOD_MAX_PER_MINUTE: {
          label: 'Chat: anti-flood limit',
          description:
            'How many messages the same fan can send in 60 seconds before being blocked. Sending the same message three times also blocks. The client can change it.',
          unit: 'messages',
        },
        CHAT_FLOOD_BLOCK_SECONDS: {
          label: 'Chat: anti-flood block',
          description: 'How long the fan cannot send after crossing the limit. The client can change it.',
          unit: 'seconds',
        },
        CHAT_MESSAGE_MAX_CHARS: {
          label: 'Chat: message length',
          description: 'Maximum characters per message. Applies to every client.',
          unit: 'characters',
        },
        CHAT_HISTORY_ON_JOIN: {
          label: 'Chat: history on join',
          description: 'How many recent messages a fan receives when joining the room.',
          unit: 'messages',
        },
        APISPORTS_KEY: { label: 'api-sports key' },
        OPENAI_API_KEY: { label: 'OpenAI key' },
        ANTHROPIC_API_KEY: { label: 'Anthropic key' },
        GEMINI_API_KEY: { label: 'Gemini key' },
        DEEPSEEK_API_KEY: { label: 'DeepSeek key' },
        COSMOS_OPENAI_API_KEY: { label: 'Cosmos AI: OpenAI key' },
        COSMOS_ANTHROPIC_API_KEY: { label: 'Cosmos AI: Anthropic key' },
        COSMOS_GEMINI_API_KEY: { label: 'Cosmos AI: Gemini key' },
        COSMOS_DEEPSEEK_API_KEY: { label: 'Cosmos AI: DeepSeek key' },
        SETTINGS_KEK: { label: 'Settings encryption key' },
        YOUTUBE_API_KEY: { label: 'YouTube key' },
        QUALITY_API_KEY: { label: 'Data quality: API key' },
        CURATOR_GITHUB_TOKEN: { label: 'Semantic curator: GitHub token' },
        S3_ACCESS_KEY: { label: 'Storage: access key' },
        S3_SECRET_KEY: { label: 'Storage: secret' },
        METRICS_TOKEN: { label: 'Metrics token' },
        WEBHOOK_SIGNING_SECRET: { label: 'Webhook signing' },
        ADMIN_KEY_HASHES: { label: 'API admin keys' },
        GALAXIE_DEMO_KEY: { label: 'Demo key for the API' },
        BETTER_AUTH_SECRET: { label: 'Demo sign-in secret' },
        SMTP_HOST: { label: 'Email: server' },
        SMTP_USER: { label: 'Email: user' },
        SMTP_PASSWORD: { label: 'Email: password' },
      },
    },
    es: {
      meta: { title: 'Sistema' },
      secretKeys: {
        title: 'Cambiar {name}',
        description:
          'La clave nueva se cifra y se guarda en la base; el valor nunca vuelve a la pantalla ni al historial.',
        applyNextRun: 'Vale en la próxima ejecución de los jobs de: {services}.',
        applyRefresh: 'Vale en hasta un minuto en: {services}.',
        applyRestart: 'Vale al reiniciar: {services}.',
        sourcePanel: 'Configurada desde el panel',
        sourcePanelHint: 'Configurada desde el panel · termina en {hint}',
        sourceEnv: 'Configurada desde el .env',
        sourceNone: 'Sin configurar',
        changedBy: 'Cambiada por {by}',
        unreadableHelp:
          'La clave del panel no abre con la clave de cifrado de este contenedor: vale la del .env. Guárdala de nuevo o revisa la SETTINGS_KEK.',
        kekMissingHelp: 'Sin SETTINGS_KEK en: {services}. Allá sigue valiendo la clave del .env.',
        kekMismatchHelp:
          'La clave guardada no abre con la clave actual en: {services} (SETTINGS_KEK distinta o demasiado corta). Allá vale la del .env.',
        noKekHelp:
          'Este contenedor no tiene la SETTINGS_KEK: sin ella el panel no guarda claves (docs/runbooks/chaves-no-painel.md).',
        newValue: 'Clave nueva',
        placeholder: 'Pega la clave nueva',
        test: 'Probar antes de guardar',
        testing: 'Probando…',
        testOk: 'El proveedor aceptó la clave.',
        save: 'Guardar',
        confirm: 'Confirmar el cambio',
        confirmHint: 'Confirma: los servicios pasan a usar la clave nueva.',
        saved: 'Clave cambiada.',
        reset: 'Volver al .env',
        resetConfirm: 'Confirmar la vuelta al .env',
        resetHint: 'Borra la clave del panel; los servicios vuelven a la del .env.',
        resetDone: 'Volvió a la clave del .env.',
        cancel: 'Cancelar',
        serverOnly: 'Esta clave está solo en el .env del servidor.',
        noKek: 'Este contenedor no tiene la SETTINGS_KEK: la clave no se guardó.',
        saveFailed: 'No se pudo guardar la clave. Prueba de nuevo.',
        kekMissingIn:
          'Guardada, pero sin SETTINGS_KEK en: {services}. Allá sigue valiendo la clave del .env.',
        kekMismatchIn:
          'Guardada, pero no abre con la clave actual en: {services} (SETTINGS_KEK distinta o demasiado corta). Allá vale la del .env.',
        feedbackCardOnly:
          'El token de sugerencias se cambia en la tarjeta de GitHub, que verifica el repositorio antes de guardar.',
        restartNeeded: 'Guardada. Vale al reiniciar: {services}.',
        noTest: 'Este proveedor no tiene prueba.',
        testRejected: 'El proveedor rechazó la clave.',
        testUnreachable: 'El proveedor no respondió a tiempo. Prueba de nuevo.',
        resealed: '{n} {n|clave cifrada|claves cifradas} de nuevo con la clave actual.',
      },
      prices: {
        title: 'Planes y precios',
        description:
          'Precio de lista de cada plan y franja de capacidad que se suscribe solo, por mercado, moneda y ciclo. Cambiar un precio graba una fila nueva y desactiva la anterior; quien ya suscribe sigue con su precio hasta la renovación. El id de Stripe aparece solo en la primera suscripción.',
        empty: 'No hay precios cargados. Sin precio, nadie puede suscribir.',
        item: 'Ítem',
        market: 'Mercado',
        currency: 'Moneda',
        interval: 'Ciclo',
        amount: 'Valor',
        stripe: 'Stripe',
        createdBy: 'Quién lo cargó',
        marketHint: 'ZZ = cualquier país sin precio propio',
        amountHint: 'En la moneda elegida, por ciclo. Ej.: 1500 o 1.500,00',
        save: 'Guardar precio',
        deactivate: 'Sacar de venta',
        saved: 'Precio guardado.',
        deactivated: 'Precio sacado de venta.',
        pending: 'todavía no creado',
        month: 'Mensual',
        year: 'Anual',
        plan: 'Plan',
        capacity: 'Franja de capacidad',
        coverage: 'Paquete de cobertura',
        notAllowed: 'Solo el admin de Galaxie cambia precios.',
        generic: 'No se pudo guardar. Prueba de nuevo.',
        errors: {
          item: 'Elige un plan, franja o paquete que se suscribe solo.',
          market: 'El mercado es el código del país de 2 letras (o ZZ).',
          currency: 'Elige la moneda.',
          interval: 'Elige el ciclo.',
          amount: 'Valor inválido.',
        },
      },
      page: {
        title: 'Sistema',
        description:
          'Salud de la operación, en vivo, agenda de los jobs, IA, proveedor y logos. Lo que cambies aquí pisa el .env de la VPS sin reiniciar los contenedores.',
        generatedAt: 'Actualizado {when}',
        refresh: 'Actualizar',
      },
      nav: {
        title: 'Ajustes',
        label: 'Secciones de ajustes',
        soon: 'Próximamente',
        search: 'Buscar ajuste…',
        hide: 'Ocultar el menú de Ajustes',
        show: 'Mostrar el menú de Ajustes',
        pending: '{n} esperando acción',
        breadcrumb: 'Ruta',
        home: 'Inicio',
        tvApps: 'Apps de TV',
        site: 'Sitio de Galaxie',
        messaging: 'WhatsApp y Telegram',
        subscriptions: 'Suscripciones y billeteras',
        signups: 'Registros, pruebas y ciclo de vida',
        domains: 'Dominios',
        organizations: 'Organizaciones y marcas',
        users: 'Usuarios y equipo',
        webhooks: 'Webhooks',
        catalog: 'Catálogo de módulos',
        metering: 'Medición y uso',
        plans: 'Planes y precios',
        advertising: 'Publicidad',
        countryProfile: 'Ficha por país',
        legalHold: 'Custodia legal y exportaciones',
        moderation: 'Moderación: reglas y listas',
        secondAppeal: 'Segunda apelación',
        terms: 'Términos y políticas',
        crests: 'Escudos y logos',
        corrections: 'Correcciones de partidos',
        mirror: 'Espejo de api-sports',
        modules: 'Módulos por deporte',
        provider: 'Proveedor y cuota',
        quality: 'Calidad de los datos',
        review: 'Revisión del catálogo',
        fanIdentity: 'Identidad del hincha',
        liveChat: 'Chat en vivo',
        communities: 'Comunidades',
        gamification: 'Gamificación',
        shopping: 'Shopping',
        cosmos: 'Cosmos AI',
        ai: 'IA interna',
        schedule: 'Agenda de los jobs',
        credentials: 'Credenciales',
        emails: 'Correos y notificaciones',
        history: 'Historial y auditoría',
        languages: 'Idiomas',
        status: 'Estado de los servicios',
        suggestions: 'Sugerencias y reportes',
        tasks: 'Tareas',
        live: 'En vivo',
        lineup: 'Guías de canales y ofertas',
        wtw: 'Dónde ver',
        postgame: 'Pospartido',
        narration: 'Jugada a jugada',
        related: 'Videos relacionados',
        widgets: 'Widgets y Builder',
        groups: {
          canais: 'Canales',
          clientes: 'Clientes',
          comercial: 'Comercial',
          conformidade: 'Cumplimiento',
          dados: 'Datos',
          engajamento: 'Participación',
          inteligencia: 'Inteligencia',
          plataforma: 'Plataforma',
          produtos: 'Productos',
        },
      },
      tabs: {
        status: 'Estado',
        quality: 'Calidad de los datos',
        live: 'En vivo',
        schedule: 'Agenda de los jobs',
        ai: 'IA y presupuesto',
        wtw: 'Dónde ver',
        related: 'Contenido relacionado',
        provider: 'Proveedor',
        assets: 'Logos',
        suggestions: 'Sugerencias',
        cosmos: 'Cosmos AI',
        engage: 'Interacción',
        history: 'Historial',
        sports: 'Deportes',
        tasks: 'Tareas',
        mirror: 'Espejo',
        modules: 'Módulos',
        postgame: 'Pospartido',
        credentials: 'Credenciales',
        lineup: 'Guía de canales',
        signup: 'Registro',
      },
      soon: {
        badge: 'Próximamente',
        lead: 'Esta pantalla todavía no existe: llega con la feature. Hasta entonces queda en el menú para quien decide cuándo hacerla.',
        what: 'Qué va a tener',
        when: 'Fase u ola',
        issue: 'Ver la issue',
        epic: 'Ver el épico de la navegación',
        noData: 'Sin datos: nada aquí lee ni graba ajustes.',
        items: {
          tvApps: {
            what: 'Apps de LG y Samsung en smarttv.galaxiesports.com: versión publicada y clientes conectados.',
            phase: 'Después de la migración a galaxiesports.com',
          },
          site: {
            what: 'Galaxie como cliente cero: el sitio informativo y la demo pública.',
            phase: 'Más adelante',
          },
          messaging: {
            what: 'Prueba de canal D2C: campeonato, tono (informativo o en broma) y agenda de los posts.',
            phase: 'Prueba de canal D2C',
          },
          signups: {
            what: 'Cola de registros por aprobar (correo gratuito), pruebas por módulo y lo que vence.',
            phase: 'F3',
          },
          domains: {
            what: 'Dominios comprobados por TXT y, después, Cloudflare for SaaS.',
            phase: 'F2 · F7',
          },
          organizations: {
            what: 'Organización por encima del tenant, marcas, estado, overrides con motivo y vigencia.',
            phase: 'F2',
          },
          catalog: {
            what: 'Features, módulos, dependencias, franjas, add-ons, franjas de capacidad y niveles de atención.',
            phase: 'F1',
          },
          metering: {
            what: 'Visualizaciones, pico, países activos y partidos enriquecidos por marca; cierre del mes.',
            phase: 'F6',
          },
          plans: {
            what: 'Precios por mercado y moneda, ids de Stripe, disponibilidad y self-service.',
            phase: 'F5',
          },
          advertising: {
            what: 'Inventario y regla de revenue share del D2C y del white-label.',
            phase: 'A definir',
          },
          legalHold: {
            what: 'Custodia de 2 años, legal hold y pedidos de exportación judicial con hash.',
            phase: 'Base de la participación',
          },
          secondAppeal: {
            what: 'Cola de Galaxie para clientes sin equipo propio, con plazo de 72 h.',
            phase: 'Base de la participación',
          },
          terms: {
            what: 'Versiones del contrato base, DPA y términos del hincha; aceptaciones.',
            phase: '#1022',
          },
          liveChat: {
            what: 'Valor por defecto y tope de la Sala del Partido (mensaje, historial, apertura, cierre), modo lento, franjas de pico y salas abiertas.',
            phase: 'Ola 3 · #915',
          },
          communities: {
            what: 'Tope de Comunidades por tenant, ventana de exhibición y suspender una Comunidad.',
            phase: 'Ola 4 · #936',
          },
          gamification: {
            what: 'Catálogo de logros, Cartas, Piso, Escala de Puntos y tope de premios.',
            phase: 'Ola 5 · #904',
          },
          shopping: {
            what: 'Conectores por tienda, curaduría, porcentaje y tope del caché de precios.',
            phase: 'Shop the game · #909',
          },
          emails: {
            what: 'Correos de la prueba y del ciclo de vida del tenant.',
            phase: 'F3',
          },
          languages: {
            what: 'Idiomas activos (francés solo con cliente canadiense).',
            phase: '#1024',
          },
          widgets: {
            what: 'Tipos de widget por módulo, tipos no contratados en el Builder y temas por defecto.',
            phase: 'F1 · F5',
          },
        },
      },
      views: {
        status: 'Servicios activos, crédito de la IA, cuota del proveedor, gasto de la IA y los jobs.',
        quality: 'Lo que el control diario de calidad encontró en los datos.',
        live: 'Qué entra en el en vivo, con qué frescura y cuánta cuota usa.',
        postgame: 'Pospartido de cada deporte (activar/desactivar y minutos) y el tope de llamadas del día.',
        schedule: 'Cuándo corre cada job, la última ejecución y el "ejecutar ahora".',
        tasks: 'Tareas de la operación: qué está pendiente y quién la tomó.',
        ai: 'Política de presupuesto, proveedor y modelos de todos los agentes de IA.',
        provider: 'Plan por defecto y reserva de la cuota de api-sports, y el plan de cada deporte.',
        credentials:
          'Todas las claves y secretos, configurados o faltantes. Para cambiarlos, edita el .env de la VPS.',
        mirror: 'Lo que el espejo diario de api-sports renueva, en qué orden y con cuánta cuota.',
        modules:
          'Cada módulo de datos (alineaciones, en vivo, plantel, pronósticos…) encendido o apagado por deporte y tier, con el costo de cuota al lado.',
        wtw: 'Mercados y límites de Dónde ver. Los modelos de IA están en IA interna.',
        related: 'Cuota de YouTube, canales y las reglas de la búsqueda de videos relacionados.',
        lineup: 'Revisión mínima y límites de texto de la guía de canales.',
        crests: 'Acervo propio de logos.',
        suggestions: 'El botón de sugerencias y el repo de GitHub que recibe las issues.',
        cosmos: 'Crédito, prueba y tope de seguridad de Cosmos AI.',
        fanIdentity: 'Validez del token del hincha. El secreto que lo firma está en Credenciales.',
        signups:
          'El registro en autoservicio (/signup): encendido/apagado, versión de los términos aceptada, límite por IP y plazo de la prueba. Y los plazos del ciclo de vida del tenant (prueba vencida, mora, suspensión y retención) que aplica el job tenant-lifecycle.',
        history: 'Quién cambió qué en el panel y los pedidos de "ejecutar ahora".',
        refreshHint: 'Lo que cambies aquí sobrescribe el .env de la VPS sin reiniciar los contenedores.',
      },
      settingLink: {
        modelInUse: 'Modelo en uso',
        keyInUse: 'Clave',
        configured: 'Clave configurada',
        missing: 'Clave faltante',
        providerDefault: 'por defecto del proveedor',
        open: 'Abrir en {page}',
        movedTitle: 'Se edita en otra página',
        movedModels: 'Todos los modelos de IA están en IA interna; aquí solo el que está en uso.',
        movedKeys:
          'Todas las claves también están en Credenciales. Cámbiala aquí o allá; el valor nunca aparece.',
        change: 'Cambiar',
      },
      sections: {
        mirror: {
          title: 'Espejo de api-sports (sync:mirror)',
          description:
            'Lo que el espejo diario renueva además de la agenda: cada cuántos días vuelve cada endpoint, el orden de los grupos y cuánto de la cuota gasta.',
        },
        modules: {
          title: 'Módulos por deporte y tier',
          description:
            'El encendido/apagado de cada módulo de datos por deporte y tier de la competición. Los módulos del espejo escriben en los períodos del espejo; los demás, en MODULES_<API>.',
        },
        schedule: {
          title: 'Agenda de los jobs',
          description:
            'Cuándo corre cada job (cron de 5 campos, en UTC). El programador relee la agenda cada 30 segundos.',
        },
        ai: {
          title: 'IA y presupuesto',
          description: 'Proveedor, modelos y tope diario de los agentes de IA.',
        },
        wtw: { title: 'Dónde ver', description: 'Mercados investigados y límites de gasto de Dónde ver.' },
        related: {
          title: 'Contenido relacionado',
          description: 'Cuota de YouTube y frecuencia de las búsquedas de videos.',
        },
        postgame: {
          title: 'Pospartido',
          description:
            'Cierre o tiempo real de cada deporte, cada cuántos minutos, y el tope de llamadas del día.',
        },
        lineup: {
          title: 'Guía de canales',
          description:
            'Piso editorial de la guía de canales servida en la API y cuánto texto de las páginas de planes va a la IA.',
        },
        live: {
          title: 'En vivo',
          description: 'Cómo el en vivo sigue los partidos en curso y cuánta cuota usa.',
        },
        provider: {
          title: 'Proveedor (plan y cuota)',
          description: 'Plan por defecto de api-sports y la reserva de la cuota diaria.',
        },
        sports: {
          title: 'Plan de cada deporte',
          description:
            'Plan contratado de la API de cada deporte en api-sports. Vacío = hereda el plan por defecto.',
        },
        credentials: {
          title: 'Credenciales',
          description:
            'Todas las claves: datos deportivos, inteligencia artificial e infraestructura. Solo mostramos si están configuradas; para cambiarlas, edita el .env de la VPS.',
        },
        assets: {
          title: 'Acervo propio de escudos',
          description:
            'Escudos de alta calidad importados de un acervo propio (assets:acervo), por encima de los logos del proveedor.',
        },
        feedback: {
          title: 'Sugerir o reportar algo',
          description:
            'El botón de chat del encabezado de la app, que abre un issue en el repo privado de sugerencias.',
        },
        cosmos: {
          title: 'Cosmos AI',
          description:
            'La IA que el cliente paga por uso, con créditos. Su tope de seguridad es propio y no toca el presupuesto de los agentes internos.',
        },
        engage: {
          title: 'Interacción',
          description:
            'La base del Chat en vivo, las Comunidades, la Gamificación y Shop the game. Aquí está la validez del token del hincha.',
        },
        signup: {
          title: 'Registro en autoservicio',
          description:
            'El registro público solo abre encendido Y con la versión de los términos completada (la aprobada por el abogado). Apagado, /signup muestra "próximamente" y el equipo crea los clientes en Organizaciones y marcas.',
        },
      },
      source: {
        db: 'Panel',
        env: 'Env del contenedor',
        default: 'Valor por defecto',
        label: 'Origen del valor',
      },
      sourceDetail: {
        db: 'Cambiado por {by} {when}.',
        env: 'Viene del .env de la VPS.',
        default: 'Ni el panel ni el .env lo definen: vale el valor por defecto del código.',
        envBehind: 'En el .env: {value}',
        noEnv: 'Sin valor en el .env',
        defaultIs: 'Por defecto: {value}',
        invalidOverride: 'El valor guardado en el panel ({value}) ya no es aceptado y se ignora.',
        notReported: 'El contenedor todavía no informó su env.',
      },
      apply: {
        refresh: 'Rige en hasta 1 minuto',
        'next-run': 'Rige en la próxima ejecución',
        restart: 'Rige al reiniciar: {service}',
      },
      services: { ingestor: 'Ingestor', agents: 'Agentes de IA', live: 'En vivo', api: 'API', demo: 'Demo' },
      values: {
        empty: 'vacío',
        unlimited: 'Sin límite',
        inherit: 'Heredar el plan por defecto ({plan})',
        providerDefault: 'Por defecto del proveedor: {model}',
        tenantsMarkets: 'Ninguno marcado: mercados de los clientes con el módulo',
        off: 'Apagado',
        auto: 'Automático',
        on: 'Encendido',
        priorities: { high: 'Solo alta', medium: 'Media y alta', low: 'Baja, media y alta' },
        plans: {
          free: 'Free · 100/día',
          pro: 'Pro · 7.500/día',
          ultra: 'Ultra · 75.000/día',
          mega: 'Mega · 150.000/día',
        },
        postgame: {
          off: 'Apagado',
          fechamento: 'Cierre',
          'tempo-real': 'Tiempo real',
        },
      },
      actions: {
        save: 'Guardar',
        cancel: 'Cancelar',
        reset: 'Volver al valor por defecto',
        resetTitle: '¿Volver {name} al valor por defecto?',
        resetBody: 'Se borra lo guardado en el panel y vuelve a regir {value}.',
        confirmTitle: '¿Confirmar el cambio en {name}?',
        confirmBody: 'De {from} a {to}. Esta flag afecta el costo o la cobertura de la operación.',
        confirm: 'Confirmar',
        runNow: 'Correr ahora',
        runNowTitle: '¿Correr {name} ahora?',
        runNowBody:
          'El pedido entra en la cola del programador ({service}), que lo ejecuta en hasta 30 segundos. La ejecución queda registrada como las demás.',
        checkCredit: 'Verificar ahora',
        unlimited: 'Sin límite',
        turnOff: 'Apagar',
        turnOn: 'Encender',
      },
      feedback: {
        saved: 'Configuración guardada.',
        reset: 'Volvió al valor por defecto.',
        queued: 'Pedido en la cola del programador.',
        serviceOffline:
          'Guardado, pero el programador de ese contenedor no informa hace unos minutos: puede estar parado.',
        failed: 'No se pudo completar.',
      },
      suggestions: {
        title: 'Envío a GitHub',
        description:
          'El repo privado que recibe las sugerencias y su token de acceso. Se aplica sin reiniciar los contenedores y por encima del .env de la VPS.',
        repo: 'Repositorio',
        repoPlaceholder: 'dueño/repositorio',
        repoHint: 'En blanco, se usa el del .env de la VPS. Siempre un repo privado.',
        token: 'Token de GitHub',
        tokenPlaceholder: 'Pega un token para definirlo o cambiarlo',
        tokenHint:
          'Fine-grained PAT solo de este repo, con Issues: Read and write. Antes de guardar, GitHub confirma que el repo responde y es privado. Una vez guardado, el token queda cifrado y ya no aparece aquí.',
        noKek:
          'Este contenedor no tiene la clave de cifrado (SETTINGS_KEK): sin ella el panel no guarda el token. Define la clave en el .env de la VPS.',
        changed: 'Cambiado por {by} {when}.',
        status: {
          panel: 'Definido en el panel',
          env: 'Usando el del .env',
          none: 'Sin definir',
          unreadable: 'El token guardado no abre: guárdalo de nuevo',
        },
        save: 'Guardar',
        saved: 'Envío a GitHub guardado.',
        remove: 'Quitar del panel',
        removeTitle: '¿Quitar el token del panel?',
        removeBody:
          'El token cifrado se elimina. El envío vuelve a usar el token del .env de la VPS, si lo hay.',
        removed: 'Token quitado del panel.',
        progress: {
          title: 'Avance de las sugerencias',
          description:
            'Una vez por día, a las 9 h de Brasilia, la app lee las columnas del proyecto y los comentarios /responder de los issues y avisa a quien envió, en su bandeja de entrada.',
          never: 'Todavía sin comprobar.',
          last: 'Última comprobación {when}: {issues} {issues|sugerencia leída|sugerencias leídas}, {notices} {notices|aviso nuevo|avisos nuevos}.',
          error: 'El último intento falló {when}. La app vuelve a intentar en 2 horas.',
          run: 'Comprobar ahora',
          done: 'Avance comprobado.',
          busy: 'Ya hay una comprobación en curso.',
          off: 'Las sugerencias están apagadas o sin repo y token: nada que comprobar.',
          failed: 'La comprobación falló. Mira el log del contenedor para el detalle.',
        },
        errors: {
          invalid: 'Datos no válidos.',
          repo: 'Usa el formato dueño/repositorio.',
          repoRequired: 'Indica el repositorio para comprobar el token.',
          tokenFormat: 'El formato del token no es válido.',
          noKek: 'Este contenedor no tiene la clave de cifrado (SETTINGS_KEK): el token no se guardó.',
          notPrivate:
            'Este repo no es privado y las sugerencias llevan datos de clientes. No se guardó nada.',
          badToken: 'GitHub rechazó el token (no válido o vencido). No se guardó nada.',
          noAccess: 'Este token no ve el repo, o el repo no existe. No se guardó nada.',
          unreachable:
            'No se pudo confirmar con GitHub en este momento. No se guardó nada: inténtalo de nuevo.',
          save: 'No se pudo guardar. No se cambió nada.',
        },
      },
      errors: {
        unknown: 'Flag desconocida.',
        readonly: 'Las credenciales no se editan desde el panel.',
        required: 'Ingresa un valor.',
        enum: 'Usa uno de estos valores: {values}.',
        integer: 'Usa un número entero.',
        number: 'Usa un número.',
        range: 'Usa un valor entre {min} y {max}.',
        min: 'Usa un valor desde {min}.',
        max: 'Usa un valor hasta {max}.',
        cron: 'Agenda inválida: usa 5 campos (minuto hora día mes día-de-la-semana) u "off".',
        markets: 'Mercados no soportados: {values}.',
        format: 'Formato inválido.',
        zero: '0 no es un valor válido: para apagar la IA usa AI_STATUS=off (o AI_AGENT_STATUS para un agente); para quitar el tope, "Sin límite" (unlimited).',
        periodZero: '0 no es un período válido: para dejar de buscar, usa "off" (apagado).',
        mirrorItem: 'Endpoint fuera del espejo de esta API: {values}.',
        groupOrder: 'Lista cada grupo una vez, separados por coma: {values}.',
        shares: 'Las franjas suman {sum}%: tienen que sumar 100%.',
        providerKeyMissing: 'La clave de ese proveedor no está configurada en el contenedor de los agentes.',
        alreadyQueued: 'Ya hay un pedido para este job en la cola.',
        notRunnable: 'Este job no se puede disparar desde el panel.',
        sealed:
          'La clave guardada en el panel no abre con la clave de cifrado (SETTINGS_KEK) de este servicio: vale la del .env.',
      },
      cron: {
        next: 'Próximas ejecuciones',
        none: 'Sin próximas ejecuciones',
        off: 'Apagado',
        placeholder: 'ej.: */15 * * * *',
        utc: 'Horarios en tu huso; el cron es en UTC.',
      },
      status: {
        services: 'Programadores y servicios',
        alive: 'En línea',
        offline: 'Sin señal',
        never: 'Nunca informó',
        reported: 'Última señal {when}',
        startedAt: 'Arranque {when}',
        liveLeader: 'Líder {instance} (mandato {epoch}, desde {when})',
        liveNoLeader: 'Ninguna copia asumió el liderazgo todavía',
        liveLastTick: 'Último tick {when}',
        liveNoTick: 'Sin tick registrado',
        quota: 'Cuota de api-sports hoy',
        quotaDay: 'Día de cuota {day} (UTC)',
        llmDay: 'Día de presupuesto {day} (cambia a las {start}, {timeZone})',
        quotaUsed: '{used} de {limit} llamadas',
        quotaProvider: 'Cuenta completa (dev + producción), leída a las {when}: {used}/{limit}',
        quotaNoLimit: '{used} llamadas',
        priorities: { BOOTSTRAP: 'Bootstrap', DAILY: 'Diario', LIVE: 'En vivo', ADHOC: 'Sueltas' },
        planned: 'planificado {n}',
        noQuota: 'Ninguna llamada hoy.',
        llm: 'Gasto de IA hoy',
        llmTokens: '{used} de {budget} tokens',
        llmTokensUnlimited: '{used} tokens (sin límite)',
        llmTokenPool: '{agent}: {used} de {budget} tokens (pool propio, fuera del tope global)',
        llmTokenPoolUnlimited: '{agent}: {used} tokens (pool propio, sin límite)',
        llmErrors: { one: '{count} error', other: '{count} errores' },
        llmNone: 'Ninguna llamada de IA hoy.',
        llmUsd: 'US$ {used} de US$ {budget}',
        llmUsdUnlimited: 'US$ {used} (sin límite)',
        llmCalls: '{calls} {calls|llamada|llamadas} · {searches} {searches|búsqueda|búsquedas}',
        llmOverSearchCap: {
          one: '{count} llamada superó {max} búsquedas',
          other: '{count} llamadas superaron {max} búsquedas',
        },
        llmAgentCapped: 'en el tope',
        llmAgentDefaultCap: 'tope por defecto',
        llmCapOrigin: { db: 'panel', env: 'env', code: 'predeterminado' },
        aiState: 'IA: {state}',
        aiOn: 'encendido',
        aiOff: 'apagado',
        aiLimited: 'limitado',
        aiUnlimited: 'sin límite',
        aiUsdPerDay: 'US$ {value}/día',
        aiTokensPerDay: '{value} tokens/día',
        aiInvalid: 'Configuración inválida: {keys}. Los agentes quedan sin IA hasta corregirla.',
        aiInvalidState: 'configuración inválida · sin IA (los agentes siguen solo con texto determinístico)',
        aiAgentOnIgnored:
          '{agents}: on sin efecto, la IA está apagada (AI_STATUS=off es el interruptor general).',
        searchesColumn: 'Búsquedas',
        agent: 'Agente',
        tokensColumn: 'Tokens',
        costColumn: 'US$',
        credit: 'Cuenta de IA',
        creditPass: 'Con crédito',
        creditWarn: 'Atención',
        creditNever: 'Todavía no verificada.',
        creditPending: 'Verificación en la cola…',
        creditChecked: '{provider} · {model} · verificada {when}',
        creditCodes: {
          ok: 'La llamada de prueba pasó.',
          no_key: 'Sin clave del proveedor configurada: los agentes siguen solo con texto determinístico.',
          ai_off: 'IA apagada (AI_STATUS=off): no se verifica el crédito y no sale ninguna llamada.',
          http: 'El proveedor respondió {http} {error}: agentes con texto determinístico.',
          network: 'Sin conexión con el proveedor ({error}).',
        },
      },
      jobs: {
        title: 'Jobs',
        columns: { job: 'Job', schedule: 'Agenda (UTC)', last: 'Última ejecución', actions: 'Acciones' },
        status: {
          ok: 'OK',
          error: 'Error',
          running: 'Corriendo',
          never: 'Nunca corrió',
          budget_skipped: 'Sin presupuesto de IA',
          interrupted: 'Interrumpido',
        },
        duration: 'duró {duration}',
        lastOk: 'último éxito {when}',
        errors24h: { one: '{count} error en 24 h', other: '{count} errores en 24 h' },
        queued: 'En la cola ({status})',
        triggers: {
          schedule: 'agenda',
          manual: 'manual',
          start: 'arranque',
          panel: 'panel',
          keepalive: 'reiniciado',
        },
        off: 'Apagado',
        edit: 'Editar agenda',
        names: {
          'sync-mirror': {
            label: 'Espejo de api-sports',
            description:
              'Renueva tablas, goleadores, planteles, estadísticas, cuotas y los otros deportes al ritmo de cada dato. Gasta cuota del día.',
          },
          'sync-daily': {
            label: 'Sync diario',
            description:
              'Partidos de ayer, hoy y mañana, lesiones y detalle de los terminados. Gasta cuota del día.',
          },
          'live-run': { label: 'En vivo', description: 'Sigue los partidos en curso mientras haya ventana.' },
          'postgame-close': {
            label: 'Cierre pospartido',
            description:
              'Vuelve a buscar la lista del día de los deportes con partidos sin resultado confirmado, en el modo y el intervalo de cada deporte, hasta el final. Correr ahora busca todas las fechas pendientes, dentro del tope del día.',
          },
          'live-sports': {
            label: 'En vivo de otros deportes',
            description:
              'Sigue el marcador de los deportes y niveles activados en Módulos por deporte, mientras haya partidos. Usa la cuota diaria de cada deporte.',
          },
          'live-reconcile': {
            label: 'Reconciliación del en vivo',
            description:
              'Confirma en la fuente los partidos que siguen en curso y corrige estado, marcador y final. Por la agenda, solo los que parecen detenidos; correr ahora es el botón de pánico: revisa todos, hasta 60 llamadas.',
          },
          'normalize-football': {
            label: 'Normalización del fútbol',
            description: 'Transforma lo crudo del proveedor en los datos de la API. No gasta cuota.',
          },
          'normalize-sports': {
            label: 'Normalización de los otros deportes',
            description:
              'Convierte en partidos y marcadores lo que el sync diario trajo de los otros deportes y avanza el reloj de los partidos. No gasta cuota.',
          },
          'events-clock': {
            label: 'Reloj de los partidos',
            description: 'Cambia el estado de los partidos por el horario (programado, en vivo, terminado).',
          },
          'events-importance': {
            label: 'Importancia de los partidos',
            description:
              'Recalcula la relevancia de los partidos de los próximos 7 días por la tabla. No gasta cuota.',
          },
          'explore-summary': {
            label: 'Resumen de la home Explorar',
            description:
              'Prepara los números y los destacados de la home cuando un partido cambia de estado y cada 10 min. No gasta cuota.',
          },
          'assets-mirror': {
            label: 'Espejo de imágenes',
            description: 'Copia escudos, banderas y fotos a nuestro almacenamiento.',
          },
          'assets-palette': {
            label: 'Colores de los equipos',
            description: 'Extrae los colores de los escudos ya espejados.',
          },
          'change-feed-prune': {
            label: 'Limpieza del feed de cambios',
            description: 'Borra cambios viejos del feed que alimenta webhooks y tiempo real.',
          },
          'data-retention': {
            label: 'Retención de datos',
            description:
              'Borra el bruto del en vivo con más de 30 días y el historial viejo de operación (ejecuciones, cuota, IA agregada por día).',
          },
          'tenant-lifecycle': {
            label: 'Ciclo de vida de los tenants',
            description:
              'Aplica los plazos del ciclo de vida (prueba vencida, mora, suspensión y retención) y vuelve a comprobar los dominios verificados. No borra nada.',
          },
          'usage-alerts': {
            label: 'Avisos de uso del mes',
            description:
              'Avisa a los Dueños y a Finanzas cuando una franja contratada llega al 80%, al 100% o la supera. Nunca apaga nada.',
          },
          'close-month': {
            label: 'Cierre del mes',
            description:
              'Graba el extracto de uso del mes anterior de cada marca y envía el excedente con precio a Stripe. Nunca borra nada.',
          },
          'fixture-people': {
            label: 'Jugadores por partido',
            description:
              'Registra quién jugó y quién dirigió cada partido viejo, para que el perfil de la persona abra rápido.',
          },
          'quota-status': {
            label: 'Lectura de la cuota',
            description: 'Lee el contador oficial del proveedor (gratis) y concilia la cuota del día.',
          },
          'data-quality': {
            label: 'Calidad de los datos',
            description:
              'Reglas automáticas que comparan lo que entrega la API con la referencia (F1DB, Wikidata, la tabla del proveedor, el diccionario de emisoras) y guardan el marcador de la pestaña Calidad.',
          },
          'cosmos-upkeep': {
            label: 'Mantenimiento de Cosmos AI',
            description:
              'Devuelve reservas vencidas, saca del saldo la prueba vencida y cobra las recargas automáticas pendientes. No gasta cuota del proveedor ni IA.',
          },
          'bootstrap-catalog': {
            label: 'Catálogo del fútbol',
            description: 'Actualiza ligas, temporadas y equipos. Pocas llamadas, una vez por semana.',
          },
          'recap-run': {
            label: 'Resumen post-partido (IA)',
            description:
              'Escribe el resumen de los partidos terminados hasta 10 minutos después del pitazo final.',
          },
          'context-run': {
            label: 'Escenario previo (IA)',
            description: 'Qué está en juego en las próximas 72 horas: tabla, clasificación y contexto.',
          },
          'wtw-run': {
            label: 'Dónde ver: fechas',
            description: 'Confirma dónde pasan cada partido, por mercado, cerca del horario.',
          },
          'wtw-channel': {
            label: 'Dónde ver: canal del partido',
            description:
              'Descubre el canal de cada partido por la programación de la fecha: consulta semanal, nuevo intento 3 y 1 día antes solo para los que siguen sin canal y, después del partido, solo los terminados sin canal.',
          },
          'related-run': {
            label: 'Videos relacionados',
            description:
              'Lee los canales oficiales y, como complemento, busca en YouTube los videos de los partidos terminados en las últimas 24 horas.',
          },
          'wtw-rights': {
            label: 'Dónde ver: derechos',
            description: 'Biblioteca de señales y derechos de transmisión por temporada.',
          },
          'review-suggestions': {
            label: 'Revisión semántica: sugerencias',
            description:
              'La IA decide las sugerencias de edición abiertas: la aprobada sale al aire sin deploy, la rechazada queda con el motivo.',
          },
          'lineups-revisit': {
            label: 'Guía de canales: revisión',
            description:
              'Una vez por semana, vuelve a leer la página oficial de planes de los operadores vistos hace más de 30 días; la IA (sin búsqueda web) solo extrae de nuevo si la página cambió (hasta 4 llamadas por ejecución).',
          },
          'curator-run': {
            label: 'Curador semántico',
            description:
              'Una vez por semana, busca huecos en la base (club ausente, estadio distinto) y abre un PR en borrador con las propuestas y sus fuentes, para revisión editorial. No corre sin el token de GitHub del curador.',
          },
          'lineups-pages': {
            label: 'Guía de canales: página oficial',
            description:
              'Confirma la guía de canales, los incluidos y el precio de cada plan en la página oficial de la plataforma (con caché de 25 días, sin IA).',
          },
          'channel-lists': {
            label: 'Lista de canales del cliente',
            description:
              'La IA revisa solo lo que sobra del cruce de la lista de canales con los derechos; el validador decide qué entra.',
          },
        },
      },
      history: {
        title: 'Historial de cambios',
        description: 'Quién cambió qué y cuándo, en el panel.',
        empty: 'Todavía no hubo cambios desde el panel.',
        when: 'Cuándo',
        who: 'Quién',
        what: 'Flag',
        change: 'Cambio',
        set: '{from} → {to}',
        base: 'env o por defecto',
        reset: 'Volvió al valor por defecto (era {from})',
        filtered: 'Solo los cambios de {name}.',
        showAll: 'Ver todos',
        requests: 'Pedidos de "correr ahora"',
        requestsEmpty: 'Todavía no hay pedidos.',
        requestStatus: {
          pending: 'En la cola',
          running: 'Corriendo',
          done: 'Listo',
          error: 'Falló',
          skipped: 'Rechazado',
          expired: 'Venció',
        },
        requestDetail: {
          not_allowed: 'job no habilitado para el panel',
          already_running: 'ya estaba corriendo',
          lock_error: 'el bloqueo de la base no respondió; inténtalo de nuevo',
          budget_skipped: 'texto determinístico: el presupuesto de IA rechazó',
        },
      },
      quality: {
        title: 'Calidad de los datos',
        description:
          'Reglas automáticas que comparan lo que entrega la API con la referencia: F1DB, Wikidata, la tabla del proveedor y el diccionario de emisoras. Corren todos los días. Cada error encontrado en la demo se vuelve una regla.',
        lastRun: 'Última ejecución: {when} ({trigger})',
        never: 'Todavía no corrió. Usa "Ejecutar ahora" o el quality:run del ingestor.',
        unavailable:
          'Las tablas de calidad todavía no existen en esta base. Ejecuta las migraciones (pnpm db:migrate).',
        triggers: { schedule: 'agendada', cli: 'línea de comandos' },
        kpi: {
          results: 'Reglas × deportes',
          passing: 'Sin fallas',
          failing: 'Con fallas',
          skipped: 'Salteadas o con error',
          failures: 'Ítems con error',
        },
        bySport: {
          title: 'Por deporte',
          sport: 'Deporte',
          ok: 'Sin fallas',
          failing: 'Con fallas',
          failed: 'Con error',
          trend: 'Tendencia',
        },
        byRule: {
          title: 'Por regla',
          rule: 'Regla',
          sport: 'Deporte',
          status: 'Estado',
          failed: 'Con error',
          trend: 'Tendencia',
          ofChecked: 'de {n}',
        },
        status: { pass: 'Ok', fail: 'Falla', skipped: 'Salteada', error: 'Error' },
        severity: { critical: 'crítica', high: 'alta', medium: 'media', low: 'baja' },
        trend: {
          up: '+{n} desde la anterior',
          down: '−{n} desde la anterior',
          same: 'igual a la anterior',
          first: 'primera ejecución',
        },
        origin: 'Origen: {origin}',
        sports: { all: 'Todos', geo: 'Países', watch: 'Guías de canales y ofertas' },
        failures: {
          title: 'Fallas',
          description: 'Ítems con error en el último resultado de cada regla, los más graves primero.',
          shown: 'Mostrando {shown} de {total}.',
          empty: 'Ninguna falla.',
          filterRule: 'Regla',
          all: 'todas',
          item: 'Ítem',
          current: 'Actual',
          expected: 'Esperado',
          since: 'Desde',
        },
      },
      unavailable: {
        title: 'Panel no disponible',
        description:
          'Las tablas de configuración todavía no existen en esta base. Ejecuta las migraciones (pnpm db:migrate).',
      },
      secrets: { configured: 'Configurada', missing: 'Sin configurar' },
      youtube: {
        title: 'Cuota de YouTube hoy',
        day: 'Día de cuota {day} (se reinicia a la medianoche del Pacífico)',
        updated: 'Presupuesto guardado {when}',
        never: 'El agente de videos aún no corrió en este día de cuota.',
        search: 'Búsqueda (search.list)',
        searchUnit: 'consultas',
        api: 'General: subidas de los canales, videos y canales',
        apiUnit: 'unidades',
        used: 'Gastada {n}',
        reserved: 'Reservada {n}',
        free: 'Libre {n}',
        ofLimit: '{used} de {limit} {unit}',
        reservedHint:
          'Reservada = búsquedas guardadas para los partidos que aún se jugarán hoy, por prioridad.',
        channels:
          'Canales oficiales en el mapa: {club} de clubes · {competition} de competiciones · {broadcaster} de emisoras',
        yieldTitle: 'Rendimiento por competición (14 días)',
        yieldNone: 'Sin historial en los últimos 14 días.',
        yieldColumns: {
          competition: 'Competición',
          games: 'Partidos',
          searches: 'Consultas',
          units: 'Unidades',
          searchVideos: 'Videos de la búsqueda',
          channelVideos: 'Videos de los canales',
          perSearch: 'Videos por consulta',
        },
        zero: 'rendimiento cero: final de la cola',
        skippedTitle: 'Partidos omitidos por cuota',
        skippedNone: 'Ningún partido omitido por cuota en este día.',
        skippedColumns: {
          match: 'Partido',
          competition: 'Competición',
          score: 'Prioridad',
          reason: 'Motivo',
          at: 'Cuándo',
        },
      },
      apis: {
        football: 'Fútbol',
        afl: 'Fútbol australiano',
        baseball: 'Béisbol',
        basketball: 'Baloncesto',
        'formula-1': 'Fórmula 1',
        handball: 'Balonmano',
        hockey: 'Hockey',
        mma: 'MMA',
        nba: 'NBA',
        'american-football': 'Fútbol americano',
        rugby: 'Rugby',
        volleyball: 'Voleibol',
      },
      postgameFor: {
        label: 'Cierre pospartido: {api}',
        description:
          'Cuándo entra el marcador final de los partidos sin en vivo. Cierre: revisa desde el final previsto. Tiempo real: desde el inicio. Apagado: solo en la agenda del día siguiente. En fútbol, vale para las ligas fuera del en vivo.',
      },
      postgameIntervalFor: {
        label: 'Intervalo del pospartido: {api}',
        description:
          'Minutos entre una consulta y otra de la lista del día (1 para tiempo real). En tiempo real, la fecha sin partido que aún pueda estar en juego se consulta cada 15 min si este intervalo es menor. Cada consulta gasta 1 llamada de la cuota del deporte.',
      },
      mirrorPeriodsFor: {
        label: 'Períodos del espejo: {api}',
        description:
          'Solo lo que difiere del valor por defecto del código, en el formato endpoint=t1,t2,t3 (off = apagado).',
      },
      modulesFor: {
        label: 'Módulos por tier: {api}',
        description:
          'Módulos del sync diario, del en vivo y de los agentes encendidos por tier, solo lo que difiere del valor por defecto del código, en el formato modulo=on,off,off. Los del espejo están en los períodos del espejo.',
      },
      modules: {
        intro:
          'Un marco por deporte, una fila por tier. Cada switch enciende o apaga un módulo de datos en ese tier; al lado, el costo medido en los últimos {days} días (ledger de api-sports) y la estimación del espejo para el tier. Guardar escribe las flags de la API y queda en el historial con quién cambió.',
        introNoLedger:
          'Un marco por deporte, una fila por tier. Cada switch enciende o apaga un módulo de datos en ese tier. Sin ledger todavía: el costo medido aparece después de las primeras ejecuciones.',
        plan: 'Plan {plan} · {limit} llamadas/día',
        noPlan: 'Plan desconocido',
        measuredTotal: '{calls} {calls|llamada|llamadas}/día en los módulos',
        measuredWindow: 'promedio de los últimos {days} días',
        measuredApi: 'API entera {calls}/día',
        noLedger: 'sin medición',
        allTiers: 'Todos los tiers',
        tier: 'Tier {tier}',
        tierLast: 'Tier {tier}+',
        rowSummary: '{on} de {total} encendidos',
        rowEstimate: 'espejo ≈ {calls}/día',
        measured: '{calls}/día medidos',
        measuredAllTiers: 'todos los tiers (el ledger no los separa)',
        estimated: 'en este tier ≈ {calls}/día',
        aiCost: 'IA: sin cuota de api-sports',
        period: 'cada {days} d',
        fixed: 'siempre encendido',
        notCovered: 'Sin switch en este tier (el job no lo cubre): {names}.',
        pending: 'Cambios pendientes en {keys}.',
        noChanges: 'Sin cambios pendientes.',
        discard: 'Deshacer',
        save: 'Guardar módulos',
        saveTitle: '¿Guardar los módulos de {api}?',
        saveBody:
          'Vale en la próxima ejecución de cada job; el en vivo relee en hasta 1 minuto. Queda en el historial con tu e-mail. Lo que se escribirá:',
        emptyValue: '(por defecto)',
        saved: 'Módulos de {api} guardados.',
        partial: 'parcial',
        partialHint: 'Parte de los endpoints de este módulo está apagada uno a uno en la página del espejo.',
        openMirror: 'Abrir en el Espejo',
        liveHint:
          'Lo que entra al en vivo es la prioridad mínima (LIVE_MIN_PRIORITY); el tier solo filtra. Encender el tier 3 no pone partidos tier 3 en vivo si su prioridad es baja.',
        openLive: 'Abrir En vivo',
        caps: {
          title: 'Topes diarios',
          description:
            'Cuántas llamadas por día puede gastar cada paso del sync diario, debajo de los módulos que gobierna. Vale en la próxima ejecución.',
          unlimited: 'Ilimitado',
          noCap: 'sin tope',
          planDefault: 'valor del plan {plan}: {value}',
          max: 'El slider llega hasta {max}, la cuota diaria del plan',
          valueCalls: '{value} llamadas/día',
          valuePages: '{value} páginas/día',
          governs: 'Vale para: {modules}',
          rotationWarning:
            'Ausencias o títulos encendidos fuera del tier 1 comparten este tope con los planteles: en el valor por defecto, el tier 1 empieza a atrasarse (/sidelined vuelve cada 2 días). Sube el tope o déjalo ilimitado.',
          explain: {
            DAILY_MAX_DETAILS:
              'Detalle de los partidos terminados (alineaciones, eventos y estadísticas), 20 partidos por llamada, en los tiers encendidos en "Alineaciones, eventos y estadísticas del partido". Con un tope bajo, los partidos de ayer quedan sin alineación y eventos hasta caber al día siguiente; el tier 1 y los clásicos van primero, el tier 3 último. Con tiers 1 a 3 encendidos la demanda normal es de unas 60 a 100 llamadas por día (más los fines de semana).',
            DAILY_ROTATION_CALLS:
              'Rotación de personas: planteles, técnicos y transferencias de los equipos (tier 1 por defecto) y ausencias y títulos de las personas de esos planteles. Un solo tope, repartido por el ritmo de cada endpoint. En el tier 1 la demanda normal es de unas 965 llamadas por día; encender ausencias en los tiers 2 y 3 suma unas 590 y títulos unas 275. Por debajo de la demanda los ítems envejecen y 30 días después el dato necesita carga manual.',
            DAILY_SEASON_LISTS:
              'Relistado de la temporada en juego (fixtures?league&season) en los tiers encendidos en "Relistado de la temporada": tier 1 cada 2 días, los demás cada 7. Trae reprogramaciones y llaves de copa antes de la víspera. Demanda normal con tiers 1 a 3: unas 150 llamadas por día. Por debajo, las temporadas se alternan y algunas quedan sin la lista actualizada.',
            DAILY_PLAYER_STATS_PAGES:
              'Números de los jugadores de la temporada (players?league&season, 20 jugadores por página) en los tiers encendidos en "Números de los jugadores en la temporada": tier 1 cada 3 días, los demás cada 7. Alimenta goleadores y perfil del jugador. Demanda normal con tiers 1 a 3: unas 630 páginas por día. Por debajo, la pasada se corta y sigue al día siguiente.',
          } as Record<string, string>,
        },
        names: {
          agenda: 'Agenda del día',
          'injuries-day': 'Lesiones del día',
          'season-list': 'Relistado de la temporada',
          'match-detail': 'Alineaciones, eventos y estadísticas del partido',
          live: 'En vivo',
          'people-rotation': 'Plantel, técnicos y transferencias',
          'people-mirror': 'Plantel, técnicos y transferencias',
          'injuries-season': 'Lesiones por temporada',
          sidelined: 'Ausencias (historial)',
          trophies: 'Títulos de persona',
          predictions: 'Pronósticos',
          odds: 'Cuotas',
          'team-stats': 'Estadísticas de equipo',
          h2h: 'Historial de los clásicos',
          'top-players': 'Goleadores, asistencias y tarjetas',
          standings: 'Tabla de posiciones',
          'rounds-teams': 'Fechas y equipos',
          venues: 'Estadios',
          'player-stats': 'Números de los jugadores en la temporada',
          reference: 'Referencia',
          wtw: 'Dónde ver',
          'ai-content': 'Resumen, escenario y videos',
          'ai-context': 'Resumen y escenario de IA (generador en preparación)',
          season: 'Temporada completa',
          teams: 'Equipos',
          'game-stats': 'Estadísticas y eventos por partido',
          participants: 'Luchadores',
          roster: 'Plantel y números de los jugadores',
          injuries: 'Lesiones',
        } as Record<string, string>,
      },
      mirror: {
        settingsTitle: 'Presupuesto y prioridad',
        settingsDescription:
          'Cuánto de la cuota de cada API puede gastar el espejo por día y en qué orden los grupos reciben el presupuesto.',
        quotaProduction:
          'Producción: el {reserve}% de la cuota de cada API queda para el en vivo; el espejo reparte el resto con el sync diario y las cargas.',
        quotaDev:
          'Dev: la cuenta de api-sports es la misma de producción y el dev se detiene en el {free}% de la cuota (el {reserve}% queda para producción), espejo incluido.',
        periodsTitle: 'Períodos por endpoint',
        periodsDescription:
          'Cada cuántos días se renueva cada endpoint, por tier de la competición. El job corre una vez por día: el mínimo es 1 día; para dejar de buscar, apágalo. La alerta de frescura (RawEndpointOverdue) usa el mismo valor.',
        api: 'API',
        groupNames: {
          temporada: 'Referencia y temporada actual',
          'palpites-odds': 'Pronósticos y cuotas',
          estatisticas: 'Estadísticas de equipo y clásicos',
          tier3: 'Temporada actual tier 3',
          elencos: 'Planteles tier 2+',
          'por-jogo': 'Por partido',
          'por-time': 'Por equipo',
        } as Record<string, string>,
        columns: {
          endpoint: 'Endpoint',
          group: 'Grupo',
          periods: 'Período (días)',
          requests: 'Pedidos',
          perDay: 'Llamadas/día',
        },
        tier: 'Tier {tier}',
        tierLast: 'Tier {tier}+',
        allTiers: 'Todos',
        on: 'Encendido',
        budget: 'Presupuesto: {budget} llamadas/día ({percent}% de {limit})',
        budgetFree: 'Presupuesto: {budget} llamadas/día (plan free)',
        noPlan: 'Plan desconocido: sin cuota para comparar.',
        estimate: 'Estimación: {calls} {calls|llamada|llamadas}/día',
        overBudget:
          'La estimación supera el presupuesto: la rotación renueva primero los grupos de arriba y los ítems más viejos, y el resto se atrasa.',
        overFree: 'El presupuesto supera la parte libre de la cuota ({free}%).',
        inventory: 'Pedidos contados en la ejecución de {when}.',
        inventoryOtherPlan:
          'El conteo es del plan {from} y el plan ahora es {to}: la estimación vuelve después de la próxima ejecución (o de un sync:mirror --plan, que no llama al proveedor).',
        noInventory:
          'El espejo todavía no guardó el inventario de esta API: la estimación aparece después de la próxima ejecución (o de un sync:mirror --plan, que no llama al proveedor).',
        invalid: 'Usa un número entero de {min} a {max} días (0 no vale: apágalo).',
        changed: 'cambiado',
        save: 'Guardar períodos',
        saveTitle: '¿Guardar los períodos de {api}?',
        saveBody:
          'La estimación pasa a {calls} {calls|llamada|llamadas}/día (presupuesto de {budget}). Vale en la próxima ejecución del sync:mirror.',
        discard: 'Descartar',
        reset: 'Volver al valor por defecto',
        resetTitle: '¿Volver los períodos de {api} al valor por defecto?',
        resetBody:
          'La sobrescritura del panel se quita y vuelven a valer el .env de la VPS o el valor por defecto del código.',
      },
      planFor: {
        label: 'Plan: {api}',
        description: 'Plan contratado de esta API. Vacío hereda el plan por defecto.',
      },
      tasks: {
        types: {
          'example.echo': {
            label: 'Ejemplo de la cola',
            description:
              'Devuelve el mensaje en lotes y guarda el checkpoint en cada uno. No cambia ningún dato.',
          },
          'assets.import': {
            label: 'Importar acervo de escudos',
            description:
              'Importa el acervo de escudos de un paquete en S3: vincula los escudos del manifiesto a los equipos y competiciones y desvincula los que salieron. En lotes por país.',
          },
          'assets.mirror': {
            label: 'Espejar medios',
            description:
              'Espeja en S3 los logos, banderas y fotos que faltan (CDN de medios; no gasta cuota de la API), retomando desde el cursor por tipo de asset.',
          },
          'load.historical': {
            label: 'Carga histórica',
            description:
              'Carga histórica del fútbol: temporadas, detalles, personas y perfiles, en lotes por liga. Gasta cuota; cuando se agota la cuota del día, vuelve a la cola para el día siguiente.',
          },
          'backfill.normalize': {
            label: 'Reprocesar el raw',
            description:
              'Reprocesa el raw del fútbol hacia el core (normalización completa), un endpoint por lote. No llama al proveedor.',
          },
          'backfill.standings': {
            label: 'Recalcular tablas',
            description:
              'Recalcula las tablas a partir de los resultados del core, en lotes de temporadas. No llama al proveedor.',
          },
          'tenant.verify_domain': {
            label: 'Verificar dominio',
            description:
              'Revisa el registro TXT _galaxie-verify.<host> de un dominio de la marca y lo marca como verificado cuando el valor coincide.',
          },
          'tenant.lifecycle': {
            label: 'Ciclo de vida de los clientes',
            description:
              'Trials vencidos, morosidad y suspensión de los clientes, y la reverificación diaria de los dominios verificados. No borra nada.',
          },
          'billing.usage_alerts': {
            label: 'Avisos de uso',
            description: 'Avisos de 80%, 100% y excedente de las franjas del mes. Nunca apaga nada.',
          },
          'billing.close_month': {
            label: 'Cierre del mes',
            description:
              'Extracto de uso del mes anterior y excedente en el Billing Meter de Stripe. Nunca borra nada.',
          },
        },
        title: 'Tareas',
        description:
          'Trabajo puntual y largo en la cola (cargas, backfill, acervo, espejo), retomado desde el checkpoint si el contenedor cae. Lo que borra, reemplaza o revincula datos corre primero como vista previa; la ejecución real sale de la aprobación de un admin.',
        enqueue: 'Encolar',
        limit: 'Las {n} más recientes. El resto: gs tarefa listar.',
        unavailable: 'La cola de tareas todavía no existe en esta base (migración pendiente).',
        filters: {
          all: 'Todas',
          awaiting: 'Esperando aprobación',
          pendente: 'Pendientes',
          retomada: 'Retomadas',
          rodando: 'En curso',
          falha: 'Fallidas',
          concluida: 'Terminadas',
          cancelada: 'Canceladas',
        },
        states: {
          pendente: 'Pendiente',
          retomada: 'Retomada',
          rodando: 'En curso',
          concluida: 'Terminada',
          falha: 'Fallida',
          cancelada: 'Cancelada',
          outro: 'Otro',
        },
        awaitingBadge: 'Espera aprobación',
        previewBadge: 'Vista previa',
        approvedBadge: 'Aprobada',
        destructiveBadge: 'Destructiva',
        columns: {
          type: 'Tipo',
          state: 'Estado',
          priority: 'Prioridad',
          attempts: 'Intentos',
          age: 'Antigüedad',
          worker: 'Worker',
          progress: 'Progreso',
          actions: 'Acciones',
        },
        workers: {
          title: 'Workers',
          description:
            'Quién ejecuta la cola ahora, según las concesiones en la base: el worker renueva cada 30 s, y la concesión vence a los 90 s sin renovar.',
          none: 'Ningún worker tomó tareas en las últimas 24 h. Revisa el servicio worker (docker compose ps worker).',
          states: { busy: 'Ejecutando', idle: 'Inactivo', expired: 'Concesión vencida' },
          task: 'intento {attempt}',
          batch: 'Lote: {batch}',
          renewed: 'Concesión renovada {when}, válida hasta {until}',
          lastSeen: 'Última tarea cerrada {when}',
          expiredHint:
            'El worker dejó de renovar (cayó o se trabó): la tarea vuelve a la cola con su checkpoint y otro worker la retoma.',
        },
        empty: 'No hay tareas en la cola.',
        emptyFilter: 'No hay tareas en este estado.',
        view: 'Ver',
        progressOf: '{done} de {total}',
        detail: {
          title: 'Tarea {type}',
          requested: 'Pedida {when} por {who}',
          loading: 'Cargando la tarea…',
          attempts: 'Intento {n} de {max}',
          worker: 'Worker {worker}, concesión hasta {until}',
          finished: 'Terminada {when}',
          approvedFrom: 'Ejecución aprobada de la vista previa {id}',
          reprocessOf: 'Reprocesa la tarea {id}',
          detail: 'Detalle',
          lastError: 'Último error',
          params: 'Parámetros',
          noParams: 'Sin parámetros.',
          progress: 'Progreso',
          batch: 'Lote: {batch}',
          preview: 'Vista previa',
          previewHint: 'Lo que la ejecución real va a cambiar. Todavía no cambió nada.',
          previewPending: 'La vista previa todavía no terminó: el plan aparece aquí cuando termine.',
          counts: 'Conteos',
          sample: 'Muestra',
          log: 'Log',
          checkpoint: 'Checkpoint',
          noCheckpoint: 'No hay checkpoint guardado.',
          runs: 'Ejecuciones',
          noRuns: 'Todavía no corrió.',
          resumed: 'retomada',
          approvals: 'Ejecución aprobada',
          reprocesses: 'Reprocesamientos',
          linked: '{status}, por {who}, {when}',
          open: 'Abrir',
        },
        actions: {
          cancel: 'Cancelar tarea',
          cancelTitle: '¿Cancelar la tarea {type}?',
          cancelBody: 'Sale de la cola y no corre. Para correrla después, reprocésala.',
          reprocess: 'Reprocesar',
          reprocessTitle: '¿Reprocesar la tarea {type}?',
          reprocessBody: 'Entra en la cola una tarea nueva con los mismos parámetros, vinculada a esta.',
          reprocessPreviewBody:
            'Este tipo borra, reemplaza o revincula datos: el reprocesamiento entra como vista previa y la ejecución real necesita una nueva aprobación.',
          approve: 'Aprobar y ejecutar',
          approveTitle: '¿Aprobar la ejecución de {type}?',
          approveBody:
            'Entra en la cola la ejecución real, con los mismos parámetros de la vista previa. Revisa el plan de la vista previa: es el que se va a aplicar.',
          back: 'Volver',
        },
        form: {
          title: 'Encolar tarea',
          description:
            'Los parámetros siguen el tipo elegido y se controlan en el servidor antes de entrar en la cola.',
          type: 'Tipo',
          priority: 'Prioridad',
          priorityHint: 'Mayor sale primero (por defecto 0).',
          preview: 'Solo la vista previa',
          previewHint: 'Cuenta y muestra lo que cambiaría, sin cambiar nada. Después, aprueba la ejecución.',
          previewRequired: 'Este tipo borra, reemplaza o revincula datos: entra solo como vista previa.',
          noPreview: 'Este tipo no tiene vista previa: corre directo.',
          optional: 'opcional',
          defaultValue: 'por defecto {value}',
          json: 'En JSON.',
          submit: 'Encolar',
          cancel: 'Cancelar',
          noTypes: 'No hay tipos de tarea registrados.',
        },
        feedback: {
          queued: 'Tarea en la cola.',
          previewQueued: 'Vista previa en la cola. Cuando termine, el plan aparece aquí para aprobar.',
          canceled: 'Tarea cancelada.',
          reprocessed: 'Reprocesamiento en la cola.',
          approved: 'Ejecución aprobada y en la cola.',
        },
        errors: {
          tipo_desconhecido: 'Tipo de tarea desconocido.',
          params_invalidos: 'Parámetros inválidos.',
          param_reservado: 'Ese parámetro lo completa el sistema.',
          previa_obrigatoria:
            'Este tipo borra, reemplaza o revincula datos: encola una vista previa y apruébala después.',
          sem_previa: 'Este tipo no tiene modo vista previa.',
          nao_encontrada: 'Tarea no encontrada.',
          nao_pendente: 'Solo se puede cancelar una tarea pendiente.',
          nao_encerrada: 'La tarea todavía no terminó: espera o cancélala antes de reprocesar.',
          nao_e_previa: 'Esta tarea no es una vista previa.',
          previa_nao_concluida: 'Solo se puede aprobar una vista previa terminada.',
          previa_sem_resultado: 'La vista previa no guardó el plan: reprocésala.',
          ja_aprovada: 'Esta vista previa ya fue aprobada.',
          invalidInput: 'Pedido inválido.',
          unknown: 'No se pudo completar.',
        },
      },
      blocks: {
        changed: 'modificado',
        required: 'Obligatorio',
        invalid: 'inválido',
        rowMenu: 'Más acciones: {name}',
        resetToEnv: 'Volver al valor del .env',
        viewHistory: 'Ver en el historial',
        undo: 'Deshacer',
        save: 'Guardar',
        pendingCount: 'Cambios sin guardar: {count}',
        saveTitle: '¿Guardar {count} {count|cambio|cambios}?',
        saveBody: '{changes}. Cada clave queda registrada en el historial.',
        sports: {
          postgameTitle: 'Pospartido por deporte',
          postgameDescription:
            'Cierra el partido después del pitazo: resultado final, estadísticas y jugadas. Un deporte por fila; la Fórmula 1 tiene su propio pipeline.',
          postgameOn: '{mode}: consulta cada {minutes} min.',
          postgameOff: 'Apagado: el resultado llega solo con la agenda del día siguiente.',
          mode: 'Modo del pospartido: {sport}',
          interval: 'Minutos entre consultas: {sport}',
          toggle: 'Pospartido: {sport}',
          turnAllOff: 'Apagar todos',
          turnAllOn: 'Encender todos',
          allOffTitle: '¿Apagar el pospartido de todos los deportes?',
          allOffBody:
            '{count|El|Los} {count} {count|deporte encendido tendrá|deportes encendidos tendrán} el resultado solo con la agenda del día siguiente. Cada deporte queda registrado en el historial.',
          allOnTitle: '¿Encender el pospartido de todos los deportes?',
          allOnBody:
            '{count|El|Los} {count} {count|deporte apagado vuelve|deportes apagados vuelven} al modo del .env o al cierre.',
          planTitle: 'Plan por deporte',
          planDescription:
            'Plan contratado de cada API. Sin plan propio, el deporte hereda el plan por defecto.',
          planOf: 'Plan: {sport}',
          inherits: 'hereda el valor por defecto',
          resetBody:
            'Se borra lo guardado en el panel en estas claves y vuelve a regir el .env del VPS o el valor por defecto del código: {keys}. Cada clave queda registrada en el historial.',
          bulkBlocked: 'Guarda o deshaz los cambios antes de encender o apagar todos.',
        },
        mirror: {
          title: 'Períodos por deporte',
          description:
            'Un deporte por fila: cuántas llamadas por día estima el espejo con los períodos guardados. Elige el deporte para editar los períodos de cada endpoint.',
          estimate: '~{calls} {calls|llamada|llamadas}/día',
          noInventory: 'sin inventario',
          edit: 'Editar períodos',
          editOf: 'Editar períodos: {sport}',
          editing: 'Editando',
          periodsOf: 'Períodos por endpoint · {sport}',
        },
        jobs: {
          title: 'Agenda de los jobs',
          description:
            'Cuándo corre cada job (cron de 5 campos, en UTC), agrupado por área. El programador relee la agenda cada 30 segundos.',
          search: 'Buscar job…',
          searchLabel: 'Buscar en la agenda de los jobs',
          empty: 'Ningún job con ese nombre.',
          state: 'Estado',
          on: 'Encendido',
          off: 'Apagado',
          edit: 'Editar agenda',
          editTitle: 'Agenda: {name}',
          others: 'Otros ajustes de la agenda',
          areas: {
            live: 'En vivo',
            data: 'Datos',
            ai: 'IA',
            content: 'Contenido',
            maintenance: 'Mantenimiento',
          },
        },
        status: {
          configured: 'Configurada',
          missing: 'Falta',
          expiresIn: 'Vence en {days} {days|día|días}',
          online: 'En línea',
          offline: 'Caído',
          endsWith: 'termina en {hint}',
          menu: 'Acciones: {name}',
          change: 'Cambiar',
          test: 'Probar',
          changeTitle: 'Cambiar {name}',
          changeBody:
            'Esta clave está solo en el .env de la VPS: abre el cofre, el login o la base de datos y no se puede guardar en la base. Cámbiala allá ({keys}) y reinicia: {services}.',
          serverOnly: 'Solo en el servidor',
          inPanel: 'Desde el panel',
          inEnv: 'Desde el .env',
          unreadable: 'No abre con la clave actual',
          resetToEnv: 'Volver al .env',
          reseal: 'Volver a cifrar con la clave actual',
          resealHint: 'Hay claves guardadas con la clave de cifrado anterior.',
          close: 'Cerrar',
          credentialsTitle: 'Credenciales',
          credentialsDescription:
            'Todas las claves en un solo lugar. El valor nunca aparece: solo si está configurada.',
          groups: {
            sports: { title: 'Datos deportivos', description: 'Proveedor y videos.' },
            ai: {
              title: 'Inteligencia artificial',
              description: 'Proveedores usados por la IA interna y por Cosmos.',
            },
            infra: {
              title: 'Infraestructura',
              description: 'Almacenamiento, correo, login, métricas y firma de los webhooks.',
            },
            payments: {
              title: 'Pagos',
              description: 'Stripe de Cosmos AI y, después, de las suscripciones.',
            },
            age: {
              title: 'Verificación de edad',
              description: 'Cuenta de Galaxie en Didit (módulo de verificación de edad).',
            },
          },
          servicesTitle: 'Estado de los servicios',
          servicesDescription: 'Cada contenedor informa su propio estado; la API informa solo al arrancar.',
        },
        integrations: {
          connected: 'Conectado',
          disconnected: 'Desconectado',
          attention: 'Requiere atención',
          openCredentials: 'Ir a Credenciales',
          github: {
            name: 'GitHub',
            description: 'El botón "Sugerir o reportar algo" abre un issue en el repo {repo}.',
            noRepo:
              'El botón "Sugerir o reportar algo" abre un issue en el repo de sugerencias (todavía sin repo).',
            unreadable: 'El token guardado no abre con la clave de este contenedor: guárdalo de nuevo.',
            feedbackLocked: 'Conecta GitHub (repo y token) para encender el botón.',
          },
        },
        ai: {
          budgetTitle: 'Presupuesto de la IA interna',
          today: 'Hoy, {day}',
          rulerMarks: 'Marcas de referencia',
          pricingTitle: 'Tabla de precios',
          pricingChecked: 'Revisada el',
          pricingOk: 'Sin avisos: precios revisados hace menos de 60 días y sin cambios en los próximos 30.',
          pricingStale:
            'Precios de {provider} revisados hace {days} {days|día|días} ({date}): revisa la página oficial y actualiza config/ai-pricing.yaml.',
          pricingChange:
            '{model} cambia de precio el {date} (en {days} {days|día|días}): US$ {input}/{output} por 1 millón de tokens. Entra solo ese día.',
          pricingUnpriced:
            '{model} está en uso sin precio propio: el tope usa el precio más caro del proveedor. Agrega el precio en AI_MODEL_PRICES.',
          spendTitle: 'Gasto del día',
          capBadge: 'tope US$ {cap}',
          noCap: 'sin tope',
          ofCap: '{percent}% del tope · se reinicia a las {start} ({timeZone})',
          noCapTurn: 'Sin tope · se reinicia a las {start} ({timeZone})',
          others: 'Otros',
          noSpend: 'Ningún gasto hoy.',
          bandsTitle: 'Franjas de prioridad',
          bandsDescription:
            'Elige la franja para cambiar su parte del tope. Cada franja solo gasta su parte: la que se agota se detiene primero.',
          bandShare: '{share}% del tope',
          modelsTitle: 'Modelo de cada agente',
          modelsDescription:
            'Proveedor y modelo de cada agente. Vacío usa el valor por defecto del proveedor.',
          inUse: 'En uso: {model}',
          agents: {
            general: 'General: niveles ligero, estándar e investigación',
            review: 'Revisión de guías de canales',
            channels: 'Dónde ver: canales',
            matchChannel: 'Dónde ver: canal del partido',
            rights: 'Dónde ver: derechos',
            context: 'Contexto y resumen de los partidos',
            curator: 'Curaduría',
            f1: 'Fórmula 1: biografías y perfiles',
            wtw: 'Dónde ver: asignación por jornada',
            lineups: 'Guías de canales y ofertas de las operadoras',
          },
        },
      },
      aiPolicy: {
        title: 'Política de IA',
        description:
          'Cómo se divide el tope diario en US$ por prioridad. Cada llamada descuenta solo de su franja; la franja que se agota no toma saldo de otra y el job sigue con el texto determinístico.',
        bands: {
          p0: {
            label: 'P0 · fútbol LATAM',
            description:
              'Competiciones con audiencia por encima del corte en un mercado de la región (Brasileirão, Libertadores, Liga MX…).',
          },
          reserve: {
            label: 'Reserva de la P0',
            description: 'Colchón que solo la P0 usa después de gastar su propia franja, para el día pico.',
          },
          p1: {
            label: 'P1 · resto del fútbol',
            description:
              'Fútbol que el producto cubre con audiencia por debajo del corte (las europeas, por ejemplo).',
          },
          clients: {
            label: 'Clientes y guía de canales',
            description: 'Listas de canales de los clientes y la guía de canales de los operadores.',
          },
          rest: {
            label: 'Resto',
            description: 'Agentes editoriales y de revisión y competiciones sin audiencia en la región.',
          },
          manual: {
            label: 'Ejecución manual',
            description: 'Cualquier comando que corre fuera del scheduler, sea cual sea el agente.',
          },
        },
        total: 'Total: {sum}%',
        totalInvalid: 'Las franjas tienen que sumar 100% (ahora: {sum}%).',
        unlimited: 'Sin límite',
        unlimitedHint: 'Sin tope global, las franjas tampoco tienen tope.',
        spent: 'hoy US$ {used} de US$ {limit}',
        spentNoLimit: 'hoy US$ {used} (sin tope)',
        reserveIn: 'dentro del tope de la P0',
        day: 'Día de presupuesto {day}: cambia a las {start} ({timeZone}).',
        save: 'Guardar política',
        saved: 'Política de IA guardada',
        reset: 'Deshacer',
        resetDefault: 'Volver al valor por defecto',
        resetDone: 'Política de IA de vuelta al valor por defecto',
        resetConfirmBody:
          'Se borran del panel las franjas, el tope global en US$ y el corte P0/P1, y vuelve a regir el env o el valor por defecto del código. El costo de la IA cambia desde la próxima llamada.',
        confirmCost: 'Estas flags afectan el costo de la IA.',
        dailyUsd: {
          label: 'Tope global (US$/día)',
          description: 'Lo máximo que la IA gasta por día sumando todas las franjas.',
        },
        minAudience: {
          label: 'Corte P0/P1 (audiencia mínima)',
          description:
            'Puntos de audiencia a partir de los cuales la competición es P0; por debajo, con audiencia, es P1.',
        },
      },
      search: {
        settings: 'Ajustes',
        pages: 'Páginas',
        placeholder: 'Buscar ajuste…',
        soon: 'Próximamente',
        secret: 'credencial',
        openHint: 'abre la página en el ajuste',
        tip: 'También encuentra por la clave: “AI_DAILY”, sin tilde: “orcamento”',
      },
      pageChrome: {
        breadcrumb: 'Ruta',
        root: 'Ajustes',
        updated: 'Actualizado {when}',
        refresh: 'Actualizar',
        filter: {
          label: 'Qué ajustes mostrar',
          all: 'Todos',
          changed: 'Cambiados en el panel ({count})',
          none: 'Ninguno cambiado',
          hint: 'Solo las filas cuyo valor viene del panel y sobrescribe el .env.',
          empty: 'Ningún ajuste de esta página se cambió en el panel.',
        },
        onThisPage: 'En esta página',
        job: 'Job {job}',
        history: 'Historial de esta área',
      },
      home: {
        title: 'Inicio',
        groupsTitle: 'Todas las áreas',
        description: 'Lo que pide acción en Ajustes ahora. Cada tarjeta lleva a la página donde se resuelve.',
        nothing: 'Nada pendiente',
        unavailable: 'Sin datos ahora',
        soon: 'Próximamente',
        cards: {
          review: {
            title: 'Revisión del catálogo',
            description: 'Ítems del catálogo esperando revisión.',
            count: { one: '{count} ítem pendiente', other: '{count} ítems pendientes' },
          },
          requests: {
            title: 'Pedidos de las operadoras',
            description: 'Pedidos de corrección de las guías de canales todavía abiertos.',
            count: { one: '{count} pedido abierto', other: '{count} pedidos abiertos' },
          },
          failedJobs: {
            title: 'Jobs con falla',
            description: 'Jobs que fallaron en las últimas 24 horas.',
            count: { one: '{count} job con falla', other: '{count} jobs con falla' },
          },
          alerts: {
            title: 'Alertas abiertas',
            description: 'Servicios sin señal y cuenta de IA con problemas.',
            count: { one: '{count} alerta', other: '{count} alertas' },
          },
          credentials: {
            title: 'Credencial faltante',
            description: 'Claves y secretos que el contenedor no tiene.',
            count: { one: '{count} credencial faltante', other: '{count} credenciales faltantes' },
          },
          aiCeiling: {
            title: 'IA cerca del tope',
            description: 'Gasto de IA de hoy contra el tope diario en US$.',
            near: '{percent}% del tope de hoy',
          },
          signups: {
            title: 'Registros por aprobar',
            description: 'Nuevos registros y trials esperando aprobación.',
          },
        },
        recent: {
          title: 'Cambiados recientemente',
          description: 'Los últimos cambios hechos en el panel.',
          empty: 'Todavía no hay cambios en el panel.',
          set: '{who} lo cambió {when}',
          reset: '{who} volvió al valor por defecto {when}',
          all: 'Ver historial',
        },
      },
      settings: {
        DAILY_MAX_DETAILS: {
          label: 'Tope diario: detalle de los partidos terminados',
          description:
            'Llamadas de fixtures?ids= por día en el sync diario (20 partidos por llamada). Vacío = valor del plan (free 35, pagos 2.000); unlimited = sin tope.',
        },
        DAILY_ROTATION_CALLS: {
          label: 'Tope diario: rotación de planteles, ausencias y títulos',
          description:
            'Llamadas por día de la rotación de personas del sync diario, compartida entre planteles, técnicos, transferencias, ausencias y títulos. Vacío = valor del plan (free 5, pagos 1.500); unlimited = sin tope.',
        },
        DAILY_SEASON_LISTS: {
          label: 'Tope diario: relistado de la temporada',
          description:
            'Llamadas de fixtures?league&season por día en el sync diario. Vacío = valor del plan (free 0, pagos 300); unlimited = sin tope.',
        },
        DAILY_PLAYER_STATS_PAGES: {
          label: 'Tope diario: números de los jugadores',
          description:
            'Páginas de players?league&season por día en el sync diario (1 página = 1 llamada). Vacío = valor del plan (free 0, pagos 1.000); unlimited = sin tope.',
        },
        MIRROR_BUDGET_PERCENT: {
          label: 'Presupuesto del espejo',
          description:
            'Parte de la cuota diaria de cada API paga que el sync:mirror puede gastar (el plan free queda en 10 llamadas). Hasta 50%: en producción el 25% queda para el en vivo y el resto se reparte con el sync diario y las cargas.',
          unit: '%',
        },
        MIRROR_GROUP_ORDER_FOOTBALL: {
          label: 'Orden de los grupos del espejo: fútbol',
          description:
            'Cada grupo una vez, separados por coma; el siguiente solo recibe lo que sobró del presupuesto. temporada (referencia y temporada actual), palpites-odds (pronósticos y cuotas), estatisticas (estadísticas de equipo y clásicos), tier3 (temporada actual tier 3), elencos (planteles tier 2+).',
        },
        MIRROR_GROUP_ORDER_SPORTS: {
          label: 'Orden de los grupos del espejo: otros deportes',
          description:
            'Vale para las 11 APIs además del fútbol. Cada grupo una vez, separados por coma: temporada (referencia y temporada actual), por-jogo (por partido), por-time (por equipo).',
        },
        LIVE_FEATURED: {
          label: 'Detalle del partido principal',
          description:
            'Trae formaciones, estadísticas y jugadas del partido destacado en cada actualización del en vivo. Apagado, el en vivo actualiza solo marcador y reloj. Automático lo enciende cuando la cuota del día alcanza (cada actualización pasa a costar 2 llamadas).',
        },
        LIVE_MAX_INTERVAL_MINUTES: {
          label: 'Intervalo máximo entre actualizaciones',
          description:
            'Mayor espera aceptable entre dos lecturas de un partido en vivo. Menos deja el marcador más fresco y gasta más cuota.',
          unit: 'min',
        },
        LIVE_IDLE_EXIT_MINUTES: {
          label: 'Cerrar el en vivo ocioso después de',
          description:
            'Sin partidos en los próximos minutos, el proceso del en vivo sale y el programador lo reinicia en la próxima ventana.',
          unit: 'min',
        },
        POSTGAME_MAX_CALLS_DAY: {
          label: 'Tope del pospartido por deporte',
          description:
            'Llamadas por día que el cierre pospartido puede gastar en cada deporte, además de la agenda diaria. En el tope, el resto del día queda para la agenda del día siguiente.',
        },
        LIVE_MIN_PRIORITY: {
          label: 'Ligas seguidas en vivo',
          description:
            'Menor prioridad de liga que sigue el en vivo. Con cuota holgada, incluir las bajas evita partidos marcados en vivo sin marcador.',
        },
        LIVE_PROTECT_DAILY: {
          label: 'Llamadas reservadas al sync diario',
          description:
            'Llamadas del día que el en vivo nunca usa. Vacío sigue lo que planificó el control de cuota.',
          unit: 'llamadas',
        },
        LIVE_POLL_INTERVAL_SECONDS: {
          label: 'Frescura esperada del en vivo',
          description: 'La API lo usa para alertar cuando el dato en vivo se atrasa.',
          unit: 's',
        },
        AI_JOB_WTW_RUN_LIMIT: {
          label: 'Dónde ver: partidos por ejecución',
          description: 'Cuántos partidos revisa Dónde ver en cada ejecución del job.',
        },
        AI_JOB_WTW_RUN_CALLS: {
          label: 'Dónde ver: búsquedas de IA por ejecución',
          description: 'Tope de llamadas al modelo en cada ejecución del job de Dónde ver.',
        },
        AI_JOB_WTW_CHANNEL_CALLS: {
          label: 'Canal del partido: búsquedas de IA por ejecución',
          description:
            'Tope de llamadas al modelo en cada ejecución de la búsqueda del canal por la programación.',
        },
        AI_JOB_WTW_RIGHTS_CALLS: {
          label: 'Derechos de transmisión: búsquedas por ejecución',
          description: 'Tope de búsquedas de derechos por competición en cada ejecución (dos por día).',
        },
        AI_JOB_REVIEW_MAX: {
          label: 'Revisión semántica: sugerencias por ejecución',
          description: 'Cuántas sugerencias de edición decide la IA en cada ejecución.',
        },
        AI_JOB_LINEUPS_REVISIT_DAYS: {
          label: 'Guía de canales: revisitar después de',
          description: 'Antigüedad mínima de lo visto para entrar en la revisita semanal.',
          unit: 'días',
        },
        AI_JOB_LINEUPS_REVISIT_MAX: {
          label: 'Guía de canales: llamadas de IA en la revisita',
          description: 'Tope de llamadas al modelo en cada revisita semanal.',
        },
        AI_JOB_LINEUPS_REVISIT_MAX_PAGES: {
          label: 'Guía de canales: páginas en la revisita',
          description: 'Páginas buscadas en cada revisita semanal; el resto queda para la semana siguiente.',
        },
        AI_JOB_LINEUPS_PAGES_MAX_PAGES: {
          label: 'Página oficial del plan: páginas por ejecución',
          description: 'Páginas de planes leídas en cada ejecución diaria (sin IA, con caché de 25 días).',
        },
        AI_JOB_CHANNEL_LISTS_MAX: {
          label: 'Listas de canales del cliente: listas por ejecución',
          description: 'Cuántas listas pendientes revisa la IA en cada ejecución.',
        },
        CHANGE_FEED_RETENTION_DAYS: {
          label: 'Retención del feed de cambios',
          description: 'Cuántos días quedan los cambios en el feed antes de la limpieza.',
          unit: 'días',
        },
        EXPLORE_MIN_INTERVAL_SEC: {
          label: 'Intervalo mínimo del resumen de inicio',
          description:
            'Un cambio de partido solo rehace el resumen de Explorar pasado este tiempo desde el último cálculo. 0 = sin freno; el cálculo cada 10 min sigue.',
          unit: 's',
        },
        AI_PROVIDER: {
          label: 'Proveedor de IA',
          description:
            'Quién escribe los textos de los agentes. Cambiarlo exige la clave del nuevo proveedor configurada.',
        },
        AI_MODEL_LIGHT: {
          label: 'Modelo liviano',
          description: 'Tareas cortas y de alto volumen: clasificación y revalidaciones.',
        },
        AI_MODEL_STANDARD: {
          label: 'Modelo estándar',
          description: 'Resúmenes post-partido y escenarios previos.',
        },
        AI_MODEL_RESEARCH: { label: 'Modelo de investigación', description: 'Búsqueda web de Dónde ver.' },
        AI_STATUS: {
          label: 'IA',
          description:
            'Interruptor general: encendida o apagada para todos los agentes. Apagada, ninguna llamada va al proveedor (ni la de los agentes con agente=on) y los agentes siguen solo con texto determinístico.',
        },
        RECAP_INPUT_MAX_AGE_HOURS: {
          label: 'Revisión completa del resumen',
          description:
            'El resumen pospartido omite el partido cuyos datos no cambiaron desde la última verificación. Pasadas estas horas, verifica todo de nuevo aunque no haya cambios.',
          unit: 'h',
        },
        AI_AGENT_STATUS: {
          label: 'IA por agente',
          description:
            'Apaga la IA de agentes específicos con la IA encendida, en el formato agente=on|off separado por comas (ej.: wtw=off). agente=on y un agente fuera de la lista siguen el estado global: con la IA apagada, todos quedan apagados. Vacío: todos siguen el global.',
        },
        AI_DAILY_TOKEN_BUDGET: {
          label: 'Presupuesto diario de tokens',
          description:
            'Tope de tokens por día (UTC), sumando todos los agentes: un número, o "Sin límite". Al llegar, los agentes siguen solo con texto determinístico. 0 no se acepta: para apagar la IA, usa el estado de la IA.',
          unit: 'tokens',
        },
        AI_DAILY_USD_BUDGET: {
          label: 'Presupuesto diario en US$',
          description:
            'Tope de gasto de IA por día (UTC), sumando todos los agentes: tokens y búsquedas web (la búsqueda de Google en Gemini se cobra por consulta). Al llegar, los agentes siguen solo con texto determinístico. Un número, o "Sin límite"; 0 no se acepta (para apagar la IA, usa el estado de la IA).',
          unit: 'US$',
        },
        AI_AGENT_USD_BUDGETS: {
          label: 'Tope diario por agente',
          description:
            'US$ por día de cada agente, en el formato agente=valor separado por comas (ej.: lineups=2,wtw=unlimited). El agente que llega al tope queda sin IA hasta el cambio de día UTC; unlimited quita su tope propio; un agente fuera de la lista queda con el tope del código o, sin él, con el tope del agente nuevo. La lista se combina agente por agente sobre los valores del código: solo cambian los agentes listados. 0 no se acepta: para apagar un agente, usa la IA por agente. Vacío usa el valor por defecto.',
        },
        AI_AGENT_DEFAULT_USD_BUDGET: {
          label: 'Tope diario del agente nuevo',
          description:
            'US$ por día de cada agente que no está en el tope por agente (un agente nuevo, por ejemplo): tiene IA, pero solo hasta este valor, y el log avisa una vez por día que está en el valor por defecto. Un número, o "Sin límite" (solo cuenta el tope global); 0 no se acepta.',
          unit: 'US$',
        },
        AI_BAND_SHARES: {
          label: 'Franjas del presupuesto de IA',
          description:
            'Porcentaje del tope diario en US$ de cada franja, en el formato franja=%: p0 (fútbol LATAM), reserve (reserva solo de la P0), p1 (el resto del fútbol), clients (clientes y guía de canales), rest (el resto) y manual (ejecución fuera del scheduler). Suman 100. Una franja agotada no toma saldo de otra. Edítalo en la tarjeta Política de IA.',
        },
        AI_P0_MIN_AUDIENCE: {
          label: 'Corte P0/P1',
          description:
            'Audiencia mínima (puntos de config/geo/market-audience.yaml, de 1 a 40) para que una competición sea P0, el fútbol LATAM. Por debajo, con audiencia, es P1.',
          unit: 'puntos',
        },
        AI_BUDGET_DAY_START: {
          label: 'Cambio del día de presupuesto',
          description:
            'Hora local (HH:MM) en que todos los topes de IA vuelven a empezar. El valor por defecto 06:00 deja toda la fecha de la noche en un solo día.',
        },
        AI_BUDGET_TIMEZONE: {
          label: 'Huso del día de presupuesto',
          description: 'Huso IANA del cambio del día de presupuesto (ej.: America/Sao_Paulo).',
        },
        AI_MAX_SEARCHES_PER_CALL: {
          label: 'Búsquedas web por llamada',
          description:
            'Tope de búsquedas en cada llamada de investigación. OpenAI y Anthropic aplican el tope; Gemini lo recibe como instrucción, y las llamadas que lo superan aparecen en Gasto de IA hoy.',
          unit: 'búsquedas',
        },
        AI_MAX_RETRIES: {
          label: 'Intentos extra',
          description: 'Cuántas veces repetir una llamada ante un error pasajero del proveedor.',
        },
        AI_MODEL_PRICES: {
          label: 'Precio por token',
          description:
            'Precio de los modelos en US$ por 1 millón de tokens, en el formato modelo=entrada/caché/salida separado por comas (ej.: deepseek-flash=0.15/0.003/0.6). Vale por encima de la tabla del código en la cuenta del gasto y en el tope diario en US$; caché vacío usa el precio de la entrada, y un cuarto valor opcional es la escritura en caché. Sirve para corregir un precio o incluir un modelo nuevo sin deploy. Vacío usa la tabla del código.',
        },
        AI_TIMEOUT_MS: {
          label: 'Tiempo límite por llamada',
          description: 'Espera máxima por una respuesta del proveedor.',
          unit: 'ms',
        },
        AI_REVIEW_PROVIDER: {
          label: 'IA de la revisión semántica',
          description:
            'IA que decide las sugerencias de edición de la Revisión semántica (Ajustes → Revisión). Predeterminado: Gemini.',
        },
        AI_REVIEW_MODEL: {
          label: 'Modelo de la revisión semántica',
          description:
            'Modelo de la IA que decide las sugerencias de edición. Vacío usa el predeterminado del proveedor elegido.',
        },
        AI_CHANNELS_PROVIDER: {
          label: 'IA de la lista de canales',
          description:
            'IA que revisa lo que sobra del cruce de la lista de canales del cliente con los derechos. Predeterminado: Gemini.',
        },
        AI_CHANNELS_MODEL: {
          label: 'Modelo de la lista de canales',
          description:
            'Modelo de la IA de la lista de canales. Vacío usa el predeterminado del proveedor elegido.',
        },
        AI_CONTEXT_PROVIDER: {
          label: 'IA del contexto y resumen',
          description:
            'IA que escribe el escenario previo y el resumen. Vacío sigue la IA general (AI_PROVIDER).',
        },
        AI_CONTEXT_MODEL: {
          label: 'Modelo del contexto y resumen',
          description:
            'Modelo del nivel estándar para contexto y resumen. Vacío usa el predeterminado del proveedor elegido.',
        },
        AI_CURATOR_PROVIDER: {
          label: 'IA de la curaduría',
          description:
            'IA que investiga con fuentes en la curaduría. Solo proveedores con búsqueda web. Vacío sigue la IA general.',
        },
        AI_CURATOR_MODEL: {
          label: 'Modelo de la curaduría',
          description:
            'Modelo del nivel de investigación de la curaduría. Vacío usa el predeterminado del proveedor elegido.',
        },
        AI_F1_PROVIDER: {
          label: 'IA de Fórmula 1',
          description:
            'IA de biografías y perfiles de pilotos (investigación con fuentes). Solo proveedores con búsqueda web. Vacío sigue la IA general.',
        },
        AI_F1_MODEL: {
          label: 'Modelo de Fórmula 1',
          description:
            'Modelo del nivel de investigación de biografías y perfiles. Vacío usa el predeterminado del proveedor elegido.',
        },
        AI_WTW_PROVIDER: {
          label: 'IA de la asignación por jornada',
          description:
            'IA de la asignación por jornada de Dónde ver. Solo proveedores con búsqueda web. Vacío sigue la IA general.',
        },
        AI_WTW_MODEL: {
          label: 'Modelo de la asignación por jornada',
          description:
            'Modelo del nivel de investigación de la asignación. Vacío usa el predeterminado del proveedor elegido.',
        },
        AI_LINEUPS_PROVIDER: {
          label: 'IA de guías de canales y ofertas',
          description:
            'IA que investiga las guías de canales y planes de las operadoras. Solo proveedores con búsqueda web. Vacío sigue la IA de derechos por temporada.',
        },
        AI_LINEUPS_MODEL: {
          label: 'Modelo de guías de canales y ofertas',
          description:
            'Modelo del nivel de investigación de las guías de canales. Vacío sigue el modelo de derechos o el predeterminado del proveedor.',
        },
        WTW_MARKETS: {
          label: 'Mercados activos',
          description: 'Países en los que Dónde ver investiga dónde pasan cada partido.',
        },
        WTW_MIN_RELEVANCE: {
          label: 'Relevancia mínima para usar IA',
          description:
            'Solo partidos con relevancia en el mercado desde este valor gastan IA en la asignación por fecha.',
          unit: '/100',
        },
        WTW_DAILY_USD_PER_MARKET: {
          label: 'Tope diario por mercado',
          description: 'Gasto máximo de IA por país, por día.',
          unit: 'US$',
        },
        WTW_CHANNEL_WEEKLY_CRON: {
          label: 'Canal del partido: consulta semanal',
          description:
            'Cuándo investigar el canal de los partidos de las fechas que empiezan de 3 a 10 días adelante (la programación sale al menos una semana antes). Una consulta cubre la fecha entera; un partido con canal confirmado no vuelve a investigarse. Predeterminado: lunes a las 06:00 UTC.',
        },
        WTW_CHANNEL_RETRY_OFFSETS: {
          label: 'Canal del partido: nuevos intentos',
          description:
            'Cuánto antes del primer partido de la fecha intentar de nuevo, solo para los partidos que siguen sin canal confirmado en el mercado (ej.: 3d,1d o 36h; off desactiva). El mayor también define dónde empieza la consulta semanal.',
        },
        WTW_CHANNEL_POST: {
          label: 'Canal del partido: después del partido',
          description:
            'Confirma quién transmitió los partidos terminados que quedaron sin canal (hasta 72 horas después). También alimenta Dónde ver de los partidos terminados.',
        },
        AI_RIGHTS_PROVIDER: {
          label: 'Fuente de Dónde ver (IA)',
          description:
            'IA que descubre qué canales y plataformas transmiten cada competición en cada país, la base de Dónde ver. Vacío usa el proveedor de los demás agentes; Gemini busca con Google.',
        },
        AI_RIGHTS_MODEL: {
          label: 'Modelo de la fuente de Dónde ver',
          description:
            'Modelo de la IA que busca los canales de Dónde ver. Vacío usa el predeterminado del proveedor elegido.',
        },
        LINEUP_MIN_REVIEW_STATUS: {
          label: 'Revisión mínima de la guía de canales',
          description:
            'Operadoras, planes y streamings de Dónde ver solo llegan a la API desde este estado editorial (draft, reviewed o approved).',
        },
        LINEUP_PROMPT_MAX_CHARS: {
          label: 'Texto de las páginas por plataforma (guía de canales)',
          description:
            'Para qué sirve: limita cuánto texto de las páginas de planes de una plataforma va a la IA en cada extracción de la guía de canales (investigación y revisita diaria), dividido en partes iguales entre las páginas; controla el costo por llamada. Costo aproximado: cada 10 mil caracteres son ~2,5 mil tokens de entrada, ~US$ 0,00075 en Gemini Flash-Lite (~US$ 0,011 con el valor por defecto de 150 mil). Efecto secundario: lo que pasa del tope se corta del final de la página y la IA no ve esos planes, precios y canales; la revisita no marca nada como eliminado y el corte aparece en el log y en el resumen de la ejecución.',
          unit: 'caracteres',
        },
        LINEUP_PAGE_MAX_CHARS: {
          label: 'Texto de una página (guía de canales)',
          description:
            'Tope de una sola página en la extracción de la guía de canales (investigación y revisita), dentro del tope por plataforma. El valor por defecto es igual al de la plataforma: solo limita cuando es menor. Lo que pasa se corta del final de la página y la IA no ve esos planes y precios; el corte aparece en el log y en el resumen de la ejecución.',
          unit: 'caracteres',
        },
        YOUTUBE_SEARCH_DAILY_QUOTA: {
          label: 'Búsquedas por día en YouTube',
          description:
            'Cubo propio de la búsqueda (search.list), contado en consultas: 100 por día en un proyecto estándar. Más que eso requiere un aumento aprobado por Google.',
          unit: 'consultas',
        },
        YOUTUBE_DAILY_QUOTA: {
          label: 'Cuota diaria de YouTube (general)',
          description:
            'Unidades por día de las demás llamadas: subidas de los canales, detalles de videos y canales (se reinicia a la medianoche del Pacífico).',
          unit: 'unidades',
        },
        YOUTUBE_QUOTA_RESERVE_PERCENT: {
          label: 'Reserva de la cuota de YouTube',
          description: 'Parte de los dos cubos que el agente de videos nunca gasta.',
          unit: '%',
        },
        RELATED_MARKETS: {
          label: 'Mercados de los videos',
          description:
            'Países cuya relevancia decide qué partidos tienen videos y en qué idioma buscar. Vacío usa los mercados de Dónde ver.',
        },
        RELATED_MIN_RELEVANCE: {
          label: 'Relevancia mínima para buscar videos',
          description: 'Los partidos por debajo de esto en todos los mercados no gastan la cuota de YouTube.',
        },
        RELATED_MAX_VIDEOS: {
          label: 'Máximo de videos por partido',
          description:
            'Videos publicados por partido e idioma. Menos videos también reduce el consumo de la cuota de YouTube.',
          unit: 'videos',
        },
        RELATED_MARKET_WEIGHTS: {
          label: 'Peso de cada mercado',
          description:
            'Multiplica la relevancia del partido en el mercado al repartir las búsquedas (ej.: BR:1,AR:0.6). Vacío usa el estándar.',
        },
        RELATED_MAX_SEARCHES_PER_EVENT: {
          label: 'Búsquedas por partido (total)',
          description:
            'Tope de consultas de búsqueda por partido, sumando todas las rondas. Los canales oficiales van antes y no cuentan aquí.',
          unit: 'búsquedas',
        },
        RELATED_MAX_SEARCHES_PER_RUN: {
          label: 'Búsquedas por partido en cada ronda',
          description:
            'Consultas por partido en una ronda; la búsqueda se detiene antes cuando la primera no trae video aprovechable.',
          unit: 'búsquedas',
        },
        RELATED_CHANNEL_ENOUGH: {
          label: 'Videos oficiales que evitan la búsqueda',
          description:
            'Con esta cantidad de videos aprovechables en los canales oficiales (clubes, liga, emisoras), el partido no gasta búsqueda.',
          unit: 'videos',
        },
        RELATED_CHANNEL_REFRESH_MINUTES: {
          label: 'Relectura de los canales oficiales',
          description:
            'Entre búsquedas, las subidas de los canales del partido se leen de nuevo en cada intervalo. 0 lee en cada ronda.',
          unit: 'min',
        },
        RELATED_REVALIDATE_MINUTES: {
          label: 'Revalidación de los videos',
          description:
            'Los videos guardados se revisan (fuera de línea, estadísticas) como máximo una vez por intervalo.',
          unit: 'min',
        },
        RELATED_RESERVE_MAX_PERCENT: {
          label: 'Reserva de búsqueda para la agenda del día',
          description:
            'Tope de la parte de las búsquedas del día guardada para los partidos que aún se jugarán, por prioridad. 0 la desactiva.',
          unit: '%',
        },
        RELATED_SEARCH_AFTER_KICKOFF_MINUTES: {
          label: 'Primera búsqueda tras el inicio',
          description:
            'Al pitazo final la búsqueda aún no encuentra el resumen: antes de esto, solo se leen los canales oficiales.',
          unit: 'min',
        },
        RELATED_LOOKBACK_HOURS: {
          label: 'Ventana de partidos terminados',
          description: 'Solo los partidos terminados en las últimas horas entran en la fila de videos.',
          unit: 'h',
        },
        RELATED_SECOND_SEARCH_MINUTES: {
          label: 'Segunda búsqueda después de',
          description:
            'Los resúmenes suelen salir después del final: una segunda búsqueda corre este tiempo después de la primera. 0 la apaga.',
          unit: 'min',
        },
        RELATED_RESEARCH_HOURS: {
          label: 'Nueva búsqueda completa cada',
          description: 'Entre una búsqueda completa y otra del mismo partido, solo se revalidan los videos.',
          unit: 'h',
        },
        RELATED_CREATOR_MIN_SUBSCRIBERS: {
          label: 'Suscriptores mínimos de creadores',
          description:
            'Los canales fuera de la lista curada necesitan al menos estos suscriptores (solo reacción y análisis).',
          unit: 'suscriptores',
        },
        APISPORTS_PLAN: {
          label: 'Plan por defecto de api-sports',
          description:
            'Rige para toda API sin plan propio. Define la cuota diaria y las temporadas accesibles.',
        },
        QUOTA_LIVE_RESERVE_PERCENT: {
          label: 'Reserva del en vivo',
          description:
            'Por debajo de esta parte de la cuota del día, solo el en vivo llama a api-sports. La cuenta es la misma de dev, que se detiene antes: allí la reserva es de al menos 70% y vale incluso para el en vivo.',
          unit: '%',
        },
        ASSETS_CUSTOM_LOGOS: {
          label: 'Usar el acervo propio de escudos',
          description:
            'Encendido, la API muestra el escudo del acervo en todo lo que tenga mapeo (equipos, partidos, búsqueda, tablas). Apagado, vuelve al instante a los logos del proveedor, sin borrar nada.',
        },
        FEEDBACK_ENABLED: {
          label: 'Botón de sugerencias',
          description:
            'Apagado, el botón desaparece de la app y el servidor rechaza el envío. Quien ya tenía la página abierta ve desaparecer el botón al recargar.',
        },
        FEEDBACK_GITHUB_REPO: { label: 'Repositorio de sugerencias' },
        FEEDBACK_GITHUB_TOKEN: { label: 'Token de sugerencias' },
        SIGNUP_ENABLED: {
          label: 'Registro público',
          description:
            'Encendido, /signup acepta registros (si la versión de los términos está completada). Apagado, la página muestra "próximamente" con el contacto comercial.',
        },
        SIGNUP_TERMS_VERSION: {
          label: 'Versión de los términos de autoservicio',
          description:
            'Identificador de la versión aprobada por el abogado (ej.: 2026-11-v1), guardado en la organización en cada aceptación. Vacío = ninguna aprobada: el registro no abre aunque esté encendido.',
        },
        SIGNUP_PER_IP_PER_DAY: {
          label: 'Organizaciones por IP por día',
          description:
            'Tope de organizaciones creadas por la misma IP en 24 h (cuenta la IP de la aceptación de los términos). Por encima, el registro rechaza.',
        },
        TRIAL_DAYS: {
          label: 'Días de prueba',
          description:
            'Plazo de toda prueba gratis: la de Fan Experience para quien se registra o es creado por el equipo y la del plan trial antiguo de la API. Vale para las cuentas nuevas; las existentes mantienen la fecha guardada.',
        },
        TENANT_TRIAL_EXPIRED_DAYS: {
          label: 'Días en prueba vencida hasta cancelar',
          description:
            'Después del fin de la prueba sin contratación, cuántos días la cuenta queda en prueba vencida antes de que el reloj (job tenant-lifecycle) la cancele. No se borra nada.',
        },
        TENANT_PAST_DUE_DAYS: {
          label: 'Días de gracia en mora',
          description:
            'Cuántos días la cuenta sigue funcionando con pago pendiente antes de que el reloj la suspenda. El cliente nunca se entera de la falla de la tarjeta por el sitio caído.',
        },
        TENANT_SUSPENDED_DAYS: {
          label: 'Días suspendida hasta cancelar',
          description:
            'Cuántos días la cuenta queda suspendida antes de que el reloj la cancele. No se borra nada.',
        },
        TENANT_CANCELLED_RETENTION_DAYS: {
          label: 'Días de retención después de la cancelación',
          description:
            'Por cuántos días se conservan los datos de una cuenta cancelada. Vencido, el panel avisa; la purga depende de la decisión del dueño.',
        },
        TRIAL_REMINDER_DAYS: {
          label: 'Días de la prueba con e-mail de recordatorio',
          description:
            'Días de la prueba en que el recordatorio sale para los Dueños y Facturación (separados por coma).',
        },
        MODULE_TRIAL_REMINDER_DAYS_BEFORE: {
          label: 'Aviso antes del fin de la prueba de un módulo',
          description: 'Cuántos días antes del fin de la prueba de un módulo sale el recordatorio.',
        },
        STRIPE_SECRET_KEY: { label: 'Stripe: clave secreta' },
        STRIPE_WEBHOOK_SECRET: { label: 'Stripe: secreto del webhook de Cosmos' },
        STRIPE_BILLING_WEBHOOK_SECRET: { label: 'Stripe: secreto del webhook de la suscripción' },
        DIDIT_API_KEY: { label: 'Didit: clave de la API' },
        DIDIT_WORKFLOW_ID: { label: 'Didit: id del workflow de edad' },
        DIDIT_DOCUMENT_WORKFLOW_ID: { label: 'Didit: id del workflow solo de documento (sin rostro)' },
        DIDIT_WEBHOOK_SECRET: { label: 'Didit: secreto del webhook' },
        WTW_ROUND_ALLOCATION: {
          label: 'Asignación por fecha (diseño anterior)',
          description:
            'Activa la asignación de canales por fecha del wtw-run (48 h antes). Desactivado (por defecto), el canal de cada partido viene del job del canal del partido.',
        },
        AI_MATCH_CHANNEL_PROVIDER: {
          label: 'IA del canal del partido',
          description:
            'IA que confirma en qué canal pasa cada partido (job del canal del partido). Vacío usa Gemini, que busca con la búsqueda de Google.',
        },
        AI_MATCH_CHANNEL_MODEL: {
          label: 'Modelo del canal del partido',
          description:
            'Modelo de la IA del canal del partido. Vacío usa el valor por defecto del proveedor elegido.',
        },
        COSMOS_TRIAL_CREDITS: {
          label: 'Créditos de prueba de Cosmos',
          description:
            'Créditos que el tenant recibe una vez, al activar Cosmos AI por primera vez. Los comprados no vencen.',
        },
        COSMOS_MOD_HIDE_MAX: {
          label: 'Tope de Cosmos para ocultar contenido',
          description:
            'Hasta dónde el cliente puede dejar que Cosmos AI oculte contenido: solo señalar, actuar y avisar o actuar sola.',
        },
        COSMOS_MOD_MUTE_MAX: {
          label: 'Tope de Cosmos para silenciar',
          description:
            'Hasta dónde el cliente puede dejar que Cosmos AI silencie a alguien: solo señalar, actuar y avisar o actuar sola.',
        },
        COSMOS_MOD_MUTE_MAX_HOURS: {
          label: 'Silencio máximo de Cosmos (horas)',
          description: 'Duración máxima de un Silencio aplicado por Cosmos AI. Nunca supera las 24 horas.',
        },
        COSMOS_EMBEDDINGS_PROVIDER: {
          label: 'Búsqueda por significado del asistente',
          description:
            'Proveedor que lee el sentido de la pregunta para encontrar la parte correcta de la documentación. Automático usa el primero con clave de Cosmos (OpenAI, luego Gemini); apagado, el asistente busca solo por palabras.',
        },
        COSMOS_ASK_USER_PER_MINUTE: {
          label: 'Preguntas al asistente por persona por minuto',
          description:
            'Cuántas preguntas hace cada persona a Cosmos AI en un minuto. Pasado eso, el asistente pide esperar.',
        },
        COSMOS_ASK_TENANT_PER_MINUTE: {
          label: 'Preguntas al asistente por cliente por minuto',
          description: 'Suma de todas las personas de un cliente en un minuto.',
        },
        COSMOS_ASK_TENANT_DAILY_PERCENT: {
          label: 'Parte del tope del día en el asistente (%)',
          description: 'Cuánto del tope diario de Cosmos AI puede gastar solo un cliente en el asistente.',
        },
        COSMOS_BRANDBOOK_USER_PER_HOUR: {
          label: 'Lecturas de brandbook por persona por hora',
          description: 'Cuántos manuales de marca manda leer cada persona en una hora.',
        },
        COSMOS_BRANDBOOK_TENANT_PER_HOUR: {
          label: 'Lecturas de brandbook por cliente por hora',
          description: 'Suma de todas las personas de un cliente en una hora.',
        },
        COSMOS_BRANDBOOK_WAIVED_PER_DAY: {
          label: 'Lecturas sin tema por cliente por día',
          description:
            'Archivos que no eran un manual de marca: Galaxie paga la lectura, así que el número queda bajo.',
        },
        COSMOS_BRANDBOOK_TENANT_DAILY_PERCENT: {
          label: 'Parte del tope del día en brandbooks (%)',
          description: 'Cuánto del tope diario de Cosmos AI puede gastar solo un cliente leyendo brandbooks.',
        },
        COSMOS_TASK_USER_PER_MINUTE: {
          label: 'Tareas de Cosmos por persona por minuto',
          description:
            'Pedidos de una llamada (armar widget, conectar integración, preguntar sobre los datos…) por persona en un minuto, en cada función.',
        },
        COSMOS_ESTIMATES_PER_MINUTE: {
          label: 'Estimaciones de costo por persona por minuto',
          description:
            'El "cerca de N créditos" del asistente, recalculado en cada pausa al escribir. No llama al proveedor.',
        },
        COSMOS_PREVIEWS_PER_MINUTE: {
          label: 'Pruebas de moderación por persona por minuto',
          description:
            'El "probar con un mensaje" de la moderación. Cada prueba llama al modelo y gasta créditos.',
        },
        COSMOS_MODERATION_BATCH_ITEMS: {
          label: 'Moderación: mensajes por lote',
          description:
            'Cuántos mensajes del chat y de las Comunidades van juntos en una llamada al modelo. Un lote más grande cuesta menos por mensaje, pero cada respuesta tarda más.',
        },
        COSMOS_MODERATION_BATCH_WAIT_MS: {
          label: 'Moderación: espera para juntar un lote (ms)',
          description:
            'Cuánto tiempo, como máximo, el mensaje espera a otros para formar un lote. Es la demora de la evaluación cuando hay poco movimiento.',
        },
        COSMOS_MODERATION_CONCURRENT_BATCHES: {
          label: 'Moderación: lotes al mismo tiempo',
          description: 'Cuántos lotes envía cada proceso de la API al modelo al mismo tiempo.',
        },
        COSMOS_MODERATION_PENDING_MAX: {
          label: 'Moderación: mensajes en espera',
          description:
            'Mensajes esperando evaluación en cada proceso de la API. Por encima de esto, el excedente va directo a la cola humana, sin pasar por Cosmos.',
        },
        COSMOS_MODERATION_TENANT_PENDING_MAX: {
          label: 'Moderación: mensajes en espera por cliente',
          description:
            'Mensajes en espera de un mismo cliente, para que un partido grande no ocupe el lugar de los demás. Por encima de esto, el excedente va a la cola humana.',
        },
        COSMOS_MODERATION_OVERFLOW_MAX: {
          label: 'Moderación: excedente esperando la cola humana',
          description:
            'Mensajes del excedente esperando entrar en la cola humana. Por encima de esto, se descartan y quedan registrados en el log.',
        },
        COSMOS_TRIAL_DAYS: {
          label: 'Vigencia de los créditos de prueba',
          description: 'En cuántos días vencen los créditos de prueba de Cosmos AI.',
        },
        COSMOS_DAILY_USD_CEILING: {
          label: 'Tope de seguridad diario de Cosmos AI',
          description:
            'Costo real sumado de todos los clientes en el día (UTC). Si se supera, Cosmos rechaza nuevas llamadas hasta el cambio de día y la moderación vuelve a reglas y personas.',
          unit: 'US$',
        },
        COSMOS_USD_BRL: {
          label: 'Cotización del dólar de Cosmos AI',
          description:
            'Reales por dólar. Convierte a dólares el costo de 1 crédito en reales para el cobro y compara el ingreso en reales con el costo del proveedor en las carteras. Vacío, el costo en reales no se usa y el margen en reales queda sin valor.',
          unit: 'R$ por US$',
        },
        COSMOS_CREDIT_BRL: {
          label: 'Costo de 1 crédito de Cosmos AI',
          description:
            'Costo de proveedor de 1 crédito en reales, el mismo número de la tabla comercial. Se convierte a dólares con la cotización de arriba y transforma el costo real de cada llamada en créditos. Vacío, cada llamada cobra solo el mínimo de la función. El cliente nunca ve este número.',
          unit: 'R$',
        },
        COSMOS_CREDIT_USD: {
          label: 'Valor de 1 crédito de Cosmos AI en dólares (opcional)',
          description:
            'El mismo valor directo en dólares. Completo, vale en lugar del costo en reales. Lo normal es dejarlo vacío. El cliente nunca ve este número.',
          unit: 'US$',
        },
        MODERATION_PURGE: {
          label: 'Borrado automático de la moderación',
          description:
            'Encendido, borra cada hora lo que venció el plazo de la ficha del país: contenido eliminado, decisiones, notas internas y mensajes del chat. Los plazos se eligen en Fichas por país. No tiene vuelta atrás. Todavía no existe la retención legal del contenido denunciado a las autoridades: no lo enciendas antes.',
        },
        FAN_TOKEN_TTL_SECONDS: {
          label: 'Validez del token del hincha',
          description:
            'Cuánto tiempo vale el token que pide el servidor del cliente. La franja de edad y el país solo cambian en el próximo token; la eliminación del Perfil vale al instante.',
          unit: 'segundos',
        },
        FAN_PRESENCE_MAX_GAMES: {
          label: 'Partidos a la vez en la presencia en vivo',
          description:
            'En cuántos partidos un Perfil puede contar presencia a la vez. Por encima de eso, la señal del partido nuevo no cuenta (antirrobot). El cliente solo puede bajar este número.',
          unit: 'partidos',
        },
        SHOP_PRICE_CACHE_HOURS: {
          label: 'Caché del precio en Shopping',
          description:
            'Por cuántas horas el precio y el stock de un producto valen antes de consultar la tienda de nuevo. El tope es de 24 horas; la fecha y la hora de la consulta aparecen junto al precio.',
          unit: 'horas',
        },
        SHOP_GALAXIE_TENANT_IDS: {
          label: 'Tenants de Galaxie en Shopping',
          description:
            'Los tenants del sitio y de la app Galaxie, los únicos que reciben el código de afiliado de Galaxie. Vacío, ningún tenant lo recibe. Ids separados por comas.',
        },
        FAN_TOKEN_SECRET: { label: 'Secreto del token del hincha (.env)' },
        GUARDIAN_CONTACT_KEY: { label: 'Clave del correo del representante (.env)' },
        CHAT_ROOM_OPEN_BEFORE_MINUTES: {
          label: 'Chat: apertura de la sala',
          description:
            'Cuántos minutos antes del inicio abre la Sala del Partido. El cliente puede cambiarlo para su operación, hasta 24 horas.',
          unit: 'minutos',
        },
        CHAT_ROOM_CLOSE_AFTER_MINUTES: {
          label: 'Chat: cierre de la sala',
          description:
            'Cuántos minutos después del final cierra la sala y queda solo de lectura. El cliente puede cambiarlo, hasta 24 horas.',
          unit: 'minutos',
        },
        CHAT_SLOW_MODE_SECONDS: {
          label: 'Chat: modo lento por defecto',
          description:
            'Intervalo mínimo entre dos mensajes del mismo hincha. 0 lo desactiva. El cliente y la moderación lo cambian por sala.',
          unit: 'segundos',
        },
        CHAT_FLOOD_MAX_PER_MINUTE: {
          label: 'Chat: límite anti-flood',
          description:
            'Cuántos mensajes envía el mismo hincha en 60 segundos antes del bloqueo. El mismo mensaje tres veces también bloquea. El cliente puede cambiarlo.',
          unit: 'mensajes',
        },
        CHAT_FLOOD_BLOCK_SECONDS: {
          label: 'Chat: bloqueo anti-flood',
          description:
            'Cuánto tiempo el hincha queda sin enviar después de pasar el límite. El cliente puede cambiarlo.',
          unit: 'segundos',
        },
        CHAT_MESSAGE_MAX_CHARS: {
          label: 'Chat: largo del mensaje',
          description: 'Máximo de caracteres por mensaje. Vale para todos los clientes.',
          unit: 'caracteres',
        },
        CHAT_HISTORY_ON_JOIN: {
          label: 'Chat: historial al entrar',
          description: 'Cuántos mensajes recientes recibe el hincha al entrar a la sala.',
          unit: 'mensajes',
        },
        APISPORTS_KEY: { label: 'Clave de api-sports' },
        OPENAI_API_KEY: { label: 'Clave de OpenAI' },
        ANTHROPIC_API_KEY: { label: 'Clave de Anthropic' },
        GEMINI_API_KEY: { label: 'Clave de Gemini' },
        DEEPSEEK_API_KEY: { label: 'Clave de DeepSeek' },
        COSMOS_OPENAI_API_KEY: { label: 'Cosmos AI: clave de OpenAI' },
        COSMOS_ANTHROPIC_API_KEY: { label: 'Cosmos AI: clave de Anthropic' },
        COSMOS_GEMINI_API_KEY: { label: 'Cosmos AI: clave de Gemini' },
        COSMOS_DEEPSEEK_API_KEY: { label: 'Cosmos AI: clave de DeepSeek' },
        SETTINGS_KEK: { label: 'Clave de cifrado de los ajustes' },
        YOUTUBE_API_KEY: { label: 'Clave de YouTube' },
        QUALITY_API_KEY: { label: 'Calidad de los datos: clave de la API' },
        CURATOR_GITHUB_TOKEN: { label: 'Curador semántico: token de GitHub' },
        S3_ACCESS_KEY: { label: 'Almacenamiento: clave de acceso' },
        S3_SECRET_KEY: { label: 'Almacenamiento: secreto' },
        METRICS_TOKEN: { label: 'Token de las métricas' },
        WEBHOOK_SIGNING_SECRET: { label: 'Firma de los webhooks' },
        ADMIN_KEY_HASHES: { label: 'Claves de admin de la API' },
        GALAXIE_DEMO_KEY: { label: 'Clave de la demo en la API' },
        BETTER_AUTH_SECRET: { label: 'Secreto del login de la demo' },
        SMTP_HOST: { label: 'Correo: servidor' },
        SMTP_USER: { label: 'Correo: usuario' },
        SMTP_PASSWORD: { label: 'Correo: contraseña' },
      },
    },
  },
);
