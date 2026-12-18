/**
 * Páginas públicas: moldura (cabeçalho, rodapé, empresa), metadados, termos de uso, termos padrão
 * da API e política de privacidade. O conteúdo da apresentação fica em `landing.ts`. Texto real e indexável: é o que filtros web corporativos e buscadores leem para
 * classificar o domínio. Só no servidor (não vai ao navegador).
 *
 * MASTER EM INGLÊS (#2218) na moldura, nos metadados e no texto de apresentação: mudança de copy entra primeiro no
 * bloco `en`, e o pt-BR e o espanhol neutro (com tú) saem dele. Termos de uso, termos da API e política de
 * privacidade seguem o texto aprovado pelo jurídico em cada idioma, não uma tradução livre do inglês. O pt-BR
 * continua no primeiro argumento só porque define o tipo do dicionário.
 */
import { defineMessages } from '../define';

export default defineMessages(
  {
    meta: {
      title: 'Galaxie Sports · Camada de experiência do torcedor para mídia esportiva',
      description:
        'Onde assistir em 8 países, clássicos e torcidas em português e espanhol regional e contexto ao vivo com IA, numa API white-label para empresas de mídia, entretenimento e portais esportivos da América Latina.',
    },
    nav: {
      home: 'Galaxie Sports, página inicial',
      logoAlt: 'Galaxie Works',
      signIn: 'Entrar',
      about: 'Sobre',
      layer: 'A camada',
      audience: 'Para quem',
      features: 'Na prática',
      sports: 'Esportes',
      markets: 'Mercados',
      access: 'Acesso',
      menu: 'Seções da página',
      legal: 'Institucional',
      skip: 'Ir para o conteúdo',
      terms: 'Termos de uso',
      privacy: 'Privacidade',
      apiTerms: 'Termos da API',
      status: 'Status',
    },
    footer: {
      product: 'Galaxie Sports é um produto da Galaxie Works.',
    },
    legal: {
      updated: 'Atualizado em 18 de dezembro de 2026',
      back: 'Voltar para a apresentação',
      terms: {
        title: 'Termos de uso',
        description: 'Condições de uso do site e da demonstração da API Galaxie Sports.',
        intro:
          'Estes termos valem para o site {site} e para a demonstração da API Galaxie Sports, oferecidos pela Galaxie Works. Ao entrar, você concorda com eles.',
        sections: {
          access: {
            title: 'Acesso por convite',
            body: 'O uso é restrito a pessoas convidadas, em geral profissionais de empresas clientes ou em avaliação. O convite é pessoal e não pode ser compartilhado. Ele pode ter prazo e pode ser desativado a qualquer momento.',
          },
          use: {
            title: 'Uso permitido',
            body: 'A demonstração serve para conhecer e avaliar os dados e a API. Não é permitido copiar a base em massa, automatizar o acesso às páginas, tentar burlar a autenticação nem revender o conteúdo sem contrato.',
          },
          content: {
            title: 'Conteúdo',
            body: 'Dados esportivos podem ter atrasos ou erros vindos das fontes. Textos de contexto gerados com apoio de inteligência artificial podem conter imprecisões: não os use como fonte única para decisões, nem para apostas. Marcas, escudos e nomes de competições pertencem aos seus titulares e aparecem só para identificação.',
          },
          changes: {
            title: 'Disponibilidade e mudanças',
            body: 'A demonstração pode mudar, ficar fora do ar ou ser encerrada sem aviso. Estes termos podem ser atualizados; a data no topo mostra a versão em vigor.',
          },
          law: {
            title: 'Lei e foro',
            body: 'Estes termos seguem a lei brasileira. Fica eleito o foro de São Paulo/SP.',
          },
          company: {
            title: 'Empresa responsável',
            body: 'O Galaxie Sports é oferecido pela {company}, CNPJ {cnpj}, {city}.',
          },
          contact: {
            title: 'Contato',
            body: 'Dúvidas sobre estes termos: <email>{email}</email>.',
          },
          youtube: {
            title: 'Vídeos do YouTube',
            body: 'Os vídeos de conteúdo relacionado vêm do YouTube e são exibidos no player oficial. O Galaxie Sports usa os serviços de API do YouTube: ao usar o Galaxie Sports, você concorda com os <ytterms>Termos de Serviço do YouTube</ytterms>.',
          },
        },
      },
      apiTerms: {
        title: 'Termos padrão da API',
        description:
          'Condições padrão de licença da API Galaxie Sports para empresas: uso dos dados, imagens, dados pessoais, limites e responsabilidade.',
        updated: 'Atualizado em 11 de dezembro de 2026',
        intro:
          'Estes são os termos padrão de licença da API Galaxie Sports, oferecida pela Galaxie Works a empresas de mídia, entretenimento e portais esportivos. Eles mostram como a licença funciona. As condições finais valem pelo contrato assinado com cada cliente, que prevalece sobre este texto.',
        sections: {
          scope: {
            title: 'O que é licenciado',
            body: 'A Galaxie dá ao cliente acesso à API e uma licença não exclusiva, intransferível e sem direito de sublicenciar para usar os dados esportivos factuais (agenda, resultados, placares, escalações, estatísticas, tabelas e cadastros) e o conteúdo criado pela Galaxie (onde assistir, clássicos e rivalidades, textos gerados com IA, traduções). A licença vale durante o contrato, nos países e módulos contratados.',
          },
          use: {
            title: 'Uso permitido',
            body: 'O cliente pode exibir, guardar em cache, combinar com outros dados e publicar os dados factuais nos próprios sites, aplicativos, serviços de TV conectada, notificações e materiais editoriais, com a marca dele. Matérias já publicadas podem continuar no ar depois do fim do contrato. O cliente deixa de exibir o conteúdo criado pela Galaxie em até 30 dias depois do fim, salvo trechos incorporados a matérias já publicadas.',
          },
          limits: {
            title: 'O que não é permitido',
            body: 'Não é permitido revender, sublicenciar ou repassar os dados a terceiros como feed, API, arquivo ou base de dados, nem usar a API para construir produto concorrente. Também não é permitido compartilhar chaves entre empresas, contornar limites de requisição, fazer extração em massa, apresentar os dados como "dados oficiais" de uma competição sem licença do titular, nem usar a API para apostas, integridade esportiva ou trading sem autorização no contrato. Empresas do mesmo grupo só usam a API se estiverem nomeadas no contrato.',
          },
          images: {
            title: 'Imagens',
            body: 'A API entrega escudos, logos, fotos e logos de canais junto com os dados. Cada imagem informa a origem e a situação de licença. Quando a imagem estiver marcada como licenciada, o cliente pode exibi-la nos próprios produtos, no limite da licença que a Galaxie tem do titular. As demais imagens servem só para identificar o time, a competição, o atleta ou o canal ao lado do dado a que se referem: a Galaxie não concede direito de marca, de imagem nem autoral sobre elas, e o uso fica por conta do cliente. Nenhuma imagem pode ser alterada, usada em publicidade ou em mercadorias, nem sugerir patrocínio, endosso ou vínculo oficial. O cliente pode desligar o envio de imagens para a conta dele.',
          },
          takedown: {
            title: 'Remoção mediante aviso',
            body: 'Titulares de direitos podem pedir a retirada de um dado, texto ou imagem pelo e-mail <email>{email}</email>, com a identificação do item e do direito. A Galaxie analisa o pedido e, se ele for procedente, retira o item da API em até 2 dias úteis. O cliente avisado retira o item dos próprios produtos, inclusive do cache, em até 5 dias úteis.',
          },
          sources: {
            title: 'Fontes e qualidade',
            body: 'A Galaxie obtém dados factuais de fornecedores de dados e de fontes públicas e registra a origem de cada dado. Pode trocar ou somar fontes nas condições do contrato, buscando manter cobertura e qualidade equivalentes, com aviso de 30 dias quando a mudança afetar o que o cliente recebe. Os dados são entregues como recebidos das fontes: placares e eventos ao vivo podem ter atraso ou correção posterior.',
          },
          ai: {
            title: 'Conteúdo gerado por IA',
            body: 'Textos e cenários gerados com IA saem marcados com fontes, nível de confiança e situação de revisão. A decisão de publicar é do cliente. A Galaxie analisa o que for apontado, corrige os erros confirmados e não usa dados do cliente nem dos usuários dele para treinar modelos.',
          },
          keys: {
            title: 'Chaves, limites e disponibilidade',
            body: 'A Galaxie entrega chaves de teste e de produção, com escopo pelos módulos contratados, e o cliente responde pelo uso feito com elas. Os limites de requisição e o nível de serviço (SLA) são os do plano contratado. Mudanças que quebrem a compatibilidade da API são avisadas com 90 dias de antecedência, com a versão anterior mantida nesse período, salvo por segurança, exigência legal ou mudança de uma fonte de dados.',
          },
          privacy: {
            title: 'Dados pessoais',
            body: 'A API de dados não precisa de dados pessoais dos usuários do cliente. Quando o cliente usa módulos de engajamento (comentários, gamificação, comunidades), ele é o controlador dos dados dos torcedores e a Galaxie é a operadora, tratando os dados só conforme as instruções dele. As partes assinam um acordo de tratamento de dados conforme a LGPD e as leis dos países contratados, com a lista de suboperadores e as garantias de transferência internacional. Os logs da Galaxie não guardam chaves nem o IP completo de usuários finais.',
          },
          liability: {
            title: 'Responsabilidade',
            body: 'Cada parte responde até o valor pago ou devido nos 12 meses anteriores ao fato, e nenhuma responde por lucros cessantes ou danos indiretos, com o limite e as exceções previstos no contrato. A Galaxie defende o cliente contra alegações de que o software da API, o conteúdo criado por ela ou uma imagem marcada como licenciada violam direitos de terceiros, quando o uso segue o contrato, dentro do limite e nas condições do contrato. O cliente responde pelos próprios produtos, pelas imagens usadas fora destes termos e pelo uso fora do contrato.',
          },
          ip: {
            title: 'Propriedade intelectual',
            body: 'A API, o software, a base semântica e o conteúdo criado pela Galaxie são da Galaxie. Os produtos e as marcas do cliente são do cliente. Marcas, escudos e nomes de competições pertencem aos seus titulares.',
          },
          contract: {
            title: 'Contrato, lei e contato',
            body: 'A entidade contratante, os preços, o prazo, os níveis de serviço e a lei aplicável ficam no contrato assinado. Estes termos padrão podem ser atualizados; a data no topo mostra a versão em vigor. Dúvidas: <email>{email}</email>.',
          },
        },
      },
      privacy: {
        title: 'Política de privacidade',
        description: 'Que dados a Galaxie Sports coleta, para quê e como pedir acesso ou exclusão.',
        intro:
          'Esta política explica que dados pessoais o site {site} trata e por quê. Coletamos o mínimo necessário para controlar o acesso por convite.',
        sections: {
          controller: {
            title: 'Quem trata os seus dados',
            body: 'Quem trata os seus dados é a {company}, CNPJ {cnpj}, {city}. Nosso encarregado de dados é {dpo}, no e-mail <dpomail>{dpoEmail}</dpomail>.',
          },
          collected: {
            title: 'O que coletamos',
            body: 'O e-mail usado no login (e o nome, quando informado no convite), o idioma escolhido, o endereço IP e o navegador de cada sessão, e registros de uso, como data, hora e páginas visitadas.',
          },
          cookies: {
            title: 'Cookies',
            body: 'Usamos só cookies necessários: o de sessão, que mantém você conectado, e os de preferência de idioma e fuso horário. Não usamos cookies de publicidade nem de rastreamento de terceiros. O player do YouTube só grava cookies do YouTube quando você reproduz um vídeo.',
          },
          use: {
            title: 'Para que usamos',
            body: 'Para enviar o código de acesso, manter a sessão, aplicar o prazo do convite, proteger o serviço contra abuso e melhorar a demonstração.',
          },
          basis: {
            title: 'Por que podemos tratar',
            body: 'Tratamos esses dados para cumprir o contrato de acesso que você aceitou, por legítimo interesse em proteger o serviço e para cumprir a lei.',
          },
          sharing: {
            title: 'Compartilhamento',
            body: 'Não vendemos nem alugamos dados pessoais. Eles passam só pelos fornecedores de infraestrutura que operam o serviço (hospedagem e envio de e-mail), para essa finalidade. Quando você usa o assistente de IA, o que você escreve, os arquivos que anexa e o texto da tela aberta vão ao provedor de IA; antes, trocamos e-mail, telefone, CPF e CNPJ da tela por marcadores. Parte do serviço roda em servidores fora do Brasil, com as garantias da LGPD.',
          },
          youtube: {
            title: 'Vídeos do YouTube',
            body: 'Os vídeos de conteúdo relacionado são exibidos com o player do YouTube, pelos serviços de API do YouTube, no modo de privacidade aprimorada (youtube-nocookie.com). Não acessamos, não coletamos e não guardamos dados da sua conta do YouTube. Para exibir cada vídeo, guardamos o identificador e dados públicos dele (título, trecho da descrição, miniatura, canal, data, duração e estatísticas). Revalidamos esses dados enquanto o jogo é recente, e o vídeo que deixa de estar disponível nesse período sai do site. Apagamos tudo o que veio do YouTube (inclusive o identificador) 30 dias depois de obtido. Ao reproduzir um vídeo, o YouTube e o Google tratam dados conforme a <gprivacy>Política de Privacidade do Google</gprivacy> e os <ytterms>Termos de Serviço do YouTube</ytterms>.',
          },
          retention: {
            title: 'Retenção',
            body: 'Mantemos os dados enquanto o acesso estiver ativo e pelo tempo necessário para segurança e obrigações legais. Depois, eles são apagados ou anonimizados. O registro de acesso (IP, data e hora) fica guardado por 6 meses, como pede o Marco Civil da Internet.',
          },
          rights: {
            title: 'Seus direitos',
            body: 'Você pode pedir acesso, correção ou exclusão dos seus dados, ou o fim do seu acesso, a qualquer momento, pelo e-mail <email>{email}</email>. Atendemos de acordo com a LGPD e as demais leis de proteção de dados aplicáveis. Você também pode reclamar à Autoridade Nacional de Proteção de Dados (ANPD).',
          },
        },
      },
    },
  },
  {
    en: {
      meta: {
        title: 'Galaxie Sports · Fan experience layer for sports media',
        description:
          'Where to watch in 8 countries, derbies and fan culture in Portuguese and regional Spanish, and live AI context, in a white-label API for media, entertainment and sports news companies in Latin America.',
      },
      nav: {
        home: 'Galaxie Sports, home page',
        logoAlt: 'Galaxie Works',
        signIn: 'Sign in',
        about: 'About',
        layer: 'The layer',
        audience: 'Who it is for',
        features: 'In practice',
        sports: 'Sports',
        markets: 'Markets',
        access: 'Access',
        menu: 'Page sections',
        legal: 'Company',
        skip: 'Skip to content',
        terms: 'Terms of use',
        privacy: 'Privacy',
        apiTerms: 'API terms',
        status: 'Status',
      },
      footer: {
        product: 'Galaxie Sports is a product of Galaxie Works.',
      },
      legal: {
        updated: 'Updated on December 18, 2026',
        back: 'Back to the overview',
        terms: {
          title: 'Terms of use',
          description: 'Terms for using the Galaxie Sports website and API demo.',
          intro:
            'These terms apply to the {site} website and to the Galaxie Sports API demo, provided by Galaxie Works. By signing in, you agree to them.',
          sections: {
            access: {
              title: 'Invitation-only access',
              body: 'Use is restricted to invited people, usually professionals from customer companies or companies evaluating the service. Invitations are personal and cannot be shared. They may have an expiry date and can be disabled at any time.',
            },
            use: {
              title: 'Permitted use',
              body: 'The demo is for getting to know and evaluating the data and the API. Bulk copying of the database, automated access to the pages, attempts to bypass authentication and reselling the content without a contract are not allowed.',
            },
            content: {
              title: 'Content',
              body: 'Sports data may contain delays or errors from its sources. Context texts produced with the help of artificial intelligence may contain inaccuracies: do not use them as your only source for decisions, or for betting. Trademarks, crests and competition names belong to their owners and appear for identification only.',
            },
            changes: {
              title: 'Availability and changes',
              body: 'The demo may change, go offline or be discontinued without notice. These terms may be updated; the date at the top shows the version in force.',
            },
            law: {
              title: 'Governing law',
              body: 'These terms are governed by Brazilian law. The courts of São Paulo, Brazil, have jurisdiction.',
            },
            company: {
              title: 'Company',
              body: 'Galaxie Sports is provided by {company}, CNPJ {cnpj}, {city}.',
            },
            contact: {
              title: 'Contact',
              body: 'Questions about these terms: <email>{email}</email>.',
            },
            youtube: {
              title: 'YouTube videos',
              body: 'Related videos come from YouTube and play in the official YouTube player. Galaxie Sports uses the YouTube API Services: by using Galaxie Sports, you agree to the <ytterms>YouTube Terms of Service</ytterms>.',
            },
          },
        },
        apiTerms: {
          title: 'Standard API terms',
          description:
            'Standard license terms for the Galaxie Sports API for businesses: data use, images, personal data, limits and liability.',
          updated: 'Updated on December 11, 2026',
          intro:
            'These are the standard license terms for the Galaxie Sports API, offered by Galaxie Works to media, entertainment and sports portal companies. They show how the license works. The final terms are set by the contract signed with each customer, which prevails over this text.',
          sections: {
            scope: {
              title: 'What is licensed',
              body: 'Galaxie gives the customer access to the API and a non-exclusive, non-transferable, non-sublicensable license to use factual sports data (schedules, results, scores, lineups, statistics, standings and reference data) and the content Galaxie creates (where to watch, derbies and rivalries, AI-generated text, translations). The license runs for the term of the contract, in the countries and modules contracted.',
            },
            use: {
              title: 'Permitted use',
              body: 'The customer may display, cache, combine with other data and publish the factual data in its own websites, apps, connected TV services, notifications and editorial materials, under its own brand. Articles already published may stay online after the contract ends. The customer stops displaying content created by Galaxie within 30 days of the end, except excerpts in articles already published.',
            },
            limits: {
              title: 'What is not allowed',
              body: 'The customer may not resell, sublicense or pass the data on to third parties as a feed, API, file or database, or use the API to build a competing product. Nor may it share keys between companies, get around rate limits, scrape in bulk, present the data as a competition\'s "official data" without the rights holder\'s license, or use the API for betting, sports integrity or trading without authorization in the contract. Group companies use the API only if named in the contract.',
            },
            images: {
              title: 'Images',
              body: "The API delivers crests, logos, photos and channel logos together with the data. Each image states its source and license status. For an image marked as licensed, the customer may display it in its own products, within the license Galaxie holds from the rights holder. Other images are only for identifying the team, competition, athlete or channel next to the data they refer to: Galaxie grants no trademark, publicity or copyright rights in them, and their use is at the customer's own risk. No image may be altered, used in advertising or on merchandise, or suggest sponsorship, endorsement or official affiliation. The customer may turn image delivery off for its account.",
            },
            takedown: {
              title: 'Notice and takedown',
              body: 'Rights holders may request removal of a data item, text or image by email at <email>{email}</email>, identifying the item and the right. Galaxie reviews the request and, if it is valid, removes the item from the API within 2 business days. A customer that is notified removes the item from its own products, cache included, within 5 business days.',
            },
            sources: {
              title: 'Sources and quality',
              body: "Galaxie obtains factual data from data providers and public sources and records the source of each item. It may change or add sources under the terms of the contract, using reasonable efforts to keep equivalent coverage and quality, with 30 days' notice when the change affects what the customer receives. Data is delivered as received from the sources: live scores and events may be delayed or later corrected.",
            },
            ai: {
              title: 'AI-generated content',
              body: "AI-generated text and scenarios are labeled with sources, confidence level and review status. The decision to publish is the customer's. Galaxie reviews reports, corrects confirmed errors and does not use the customer's or its users' data to train models.",
            },
            keys: {
              title: 'Keys, limits and availability',
              body: 'Galaxie issues test and production keys scoped to the contracted modules, and the customer is responsible for use made with them. Rate limits and the service level (SLA) are those of the contracted plan. Breaking changes to the API are announced 90 days in advance, with the previous version kept during that period, except for security reasons, a legal requirement or a change by a data source.',
            },
            privacy: {
              title: 'Personal data',
              body: "The data API does not need personal data about the customer's users. When the customer uses engagement modules (comments, gamification, communities), it is the controller of fans' data and Galaxie is the processor, handling the data only on its instructions. The parties sign a data processing agreement under Brazil's LGPD and the laws of the contracted countries, with the list of subprocessors and the safeguards for international transfers. Galaxie's logs do not keep keys or end users' full IP addresses.",
            },
            liability: {
              title: 'Liability',
              body: "Each party's liability is capped at the amount paid or due in the 12 months before the event, and neither is liable for lost profits or indirect damages, with the cap and the exceptions set out in the contract. Galaxie defends the customer against claims that the API software, the content it creates or an image marked as licensed infringe third-party rights, when use follows the contract, within the cap and on the terms of the contract. The customer is responsible for its own products, for images used outside these terms and for use outside the contract.",
            },
            ip: {
              title: 'Intellectual property',
              body: "The API, the software, the semantic base and the content Galaxie creates belong to Galaxie. The customer's products and brands belong to the customer. Trademarks, crests and competition names belong to their owners.",
            },
            contract: {
              title: 'Contract, law and contact',
              body: 'The contracting entity, prices, term, service levels and governing law are set in the signed contract. These standard terms may be updated; the date at the top shows the version in force. Questions: <email>{email}</email>.',
            },
          },
        },
        privacy: {
          title: 'Privacy policy',
          description: 'What data Galaxie Sports collects, why, and how to request access or deletion.',
          intro:
            'This policy explains what personal data the {site} website processes and why. We collect the minimum needed to control invitation-only access.',
          sections: {
            controller: {
              title: 'Who processes your data',
              body: 'Your data is processed by {company}, CNPJ {cnpj}, {city}. Our data protection officer is {dpo}, at <dpomail>{dpoEmail}</dpomail>.',
            },
            collected: {
              title: 'What we collect',
              body: 'The email used to sign in (and the name, when given in the invitation), the chosen language, the IP address and browser of each session, and usage records such as date, time and pages visited.',
            },
            cookies: {
              title: 'Cookies',
              body: 'We only use necessary cookies: the session cookie, which keeps you signed in, and the language and time zone preference cookies. We do not use advertising or third-party tracking cookies. The YouTube player only sets YouTube cookies when you play a video.',
            },
            use: {
              title: 'How we use it',
              body: 'To send the access code, keep the session, apply the invitation’s expiry, protect the service against abuse and improve the demo.',
            },
            basis: {
              title: 'Legal basis',
              body: 'We process this data to perform the access agreement you accepted, for our legitimate interest in protecting the service, and to comply with the law.',
            },
            sharing: {
              title: 'Sharing',
              body: 'We do not sell or rent personal data. It only goes through the infrastructure providers that run the service (hosting and email delivery), for that purpose. When you use the AI assistant, what you write, the files you attach and the text of the open screen go to the AI provider; before that, we replace emails, phone numbers and Brazilian tax IDs on the screen with placeholders. Part of the service runs on servers outside Brazil, with the safeguards required by the LGPD.',
            },
            youtube: {
              title: 'YouTube videos',
              body: 'Related videos are shown with the YouTube player, through the YouTube API Services, in privacy-enhanced mode (youtube-nocookie.com). We do not access, collect or store data from your YouTube account. To display each video, we keep its ID and public data (title, description excerpt, thumbnail, channel, date, duration and statistics). We refresh that data while the match is recent, and a video that becomes unavailable during that period is removed from the site. We delete everything that came from YouTube (the ID included) 30 days after it was obtained. When you play a video, YouTube and Google process data under the <gprivacy>Google Privacy Policy</gprivacy> and the <ytterms>YouTube Terms of Service</ytterms>.',
            },
            retention: {
              title: 'Retention',
              body: 'We keep the data while access is active and for as long as needed for security and legal obligations. After that, it is deleted or anonymized. The access log (IP address, date and time) is kept for 6 months, as required by Brazil’s Internet Act (Marco Civil da Internet).',
            },
            rights: {
              title: 'Your rights',
              body: 'You can request access to, correction or deletion of your data, or the end of your access, at any time, by emailing <email>{email}</email>. We handle requests under Brazil’s LGPD and other applicable data protection laws. You can also file a complaint with Brazil’s data protection authority (ANPD).',
            },
          },
        },
      },
    },
    es: {
      meta: {
        title: 'Galaxie Sports · Capa de experiencia del hincha para medios deportivos',
        description:
          'Dónde ver en 8 países, clásicos e hinchadas en portugués y español regional, y contexto en vivo con IA, en una API white-label para empresas de medios, entretenimiento y portales deportivos de América Latina.',
      },
      nav: {
        home: 'Galaxie Sports, página de inicio',
        logoAlt: 'Galaxie Works',
        signIn: 'Ingresar',
        about: 'Acerca de',
        layer: 'La capa',
        audience: 'Para quién',
        features: 'En la práctica',
        sports: 'Deportes',
        markets: 'Mercados',
        access: 'Acceso',
        menu: 'Secciones de la página',
        legal: 'Institucional',
        skip: 'Ir al contenido',
        terms: 'Términos de uso',
        privacy: 'Privacidad',
        apiTerms: 'Términos de la API',
        status: 'Estado',
      },
      footer: {
        product: 'Galaxie Sports es un producto de Galaxie Works.',
      },
      legal: {
        updated: 'Actualizado el 18 de diciembre de 2026',
        back: 'Volver a la presentación',
        terms: {
          title: 'Términos de uso',
          description: 'Condiciones de uso del sitio y de la demo de la API Galaxie Sports.',
          intro:
            'Estos términos se aplican al sitio {site} y a la demo de la API Galaxie Sports, ofrecidos por Galaxie Works. Al ingresar, los aceptas.',
          sections: {
            access: {
              title: 'Acceso por invitación',
              body: 'El uso está restringido a personas invitadas, en general profesionales de empresas clientes o en evaluación. La invitación es personal y no se puede compartir. Puede tener vencimiento y puede desactivarse en cualquier momento.',
            },
            use: {
              title: 'Uso permitido',
              body: 'La demo sirve para conocer y evaluar los datos y la API. No está permitido copiar la base en forma masiva, automatizar el acceso a las páginas, intentar eludir la autenticación ni revender el contenido sin contrato.',
            },
            content: {
              title: 'Contenido',
              body: 'Los datos deportivos pueden tener demoras o errores de origen. Los textos de contexto generados con apoyo de inteligencia artificial pueden contener imprecisiones: no los uses como única fuente para tomar decisiones ni para apostar. Las marcas, escudos y nombres de competiciones pertenecen a sus titulares y aparecen solo para identificarlos.',
            },
            changes: {
              title: 'Disponibilidad y cambios',
              body: 'La demo puede cambiar, quedar fuera de línea o cerrarse sin aviso. Estos términos pueden actualizarse; la fecha de arriba indica la versión vigente.',
            },
            law: {
              title: 'Ley y jurisdicción',
              body: 'Estos términos se rigen por la ley brasileña. Son competentes los tribunales de São Paulo, Brasil.',
            },
            company: {
              title: 'Empresa responsable',
              body: 'Galaxie Sports es ofrecido por {company}, CNPJ {cnpj}, {city}.',
            },
            contact: {
              title: 'Contacto',
              body: 'Consultas sobre estos términos: <email>{email}</email>.',
            },
            youtube: {
              title: 'Videos de YouTube',
              body: 'Los videos de contenido relacionado vienen de YouTube y se reproducen en el reproductor oficial. Galaxie Sports usa los servicios de API de YouTube: al usar Galaxie Sports, aceptas las <ytterms>Condiciones del Servicio de YouTube</ytterms>.',
            },
          },
        },
        apiTerms: {
          title: 'Términos estándar de la API',
          description:
            'Condiciones estándar de licencia de la API Galaxie Sports para empresas: uso de los datos, imágenes, datos personales, límites y responsabilidad.',
          updated: 'Actualizado el 11 de diciembre de 2026',
          intro:
            'Estos son los términos estándar de licencia de la API Galaxie Sports, que Galaxie Works ofrece a empresas de medios, entretenimiento y portales deportivos. Muestran cómo funciona la licencia. Las condiciones finales son las del contrato firmado con cada cliente, que prevalece sobre este texto.',
          sections: {
            scope: {
              title: 'Qué se licencia',
              body: 'Galaxie da al cliente acceso a la API y una licencia no exclusiva, intransferible y sin derecho a sublicenciar para usar los datos deportivos fácticos (agenda, resultados, marcadores, alineaciones, estadísticas, tablas y registros) y el contenido creado por Galaxie (dónde ver, clásicos y rivalidades, textos generados con IA, traducciones). La licencia vale durante el contrato, en los países y módulos contratados.',
            },
            use: {
              title: 'Uso permitido',
              body: 'El cliente puede mostrar, guardar en caché, combinar con otros datos y publicar los datos fácticos en sus propios sitios, aplicaciones, servicios de TV conectada, notificaciones y materiales editoriales, con su marca. Las notas ya publicadas pueden seguir en línea después del fin del contrato. El cliente deja de mostrar el contenido creado por Galaxie dentro de los 30 días posteriores al fin, salvo fragmentos incorporados a notas ya publicadas.',
            },
            limits: {
              title: 'Lo que no está permitido',
              body: 'No está permitido revender, sublicenciar ni pasar los datos a terceros como feed, API, archivo o base de datos, ni usar la API para construir un producto competidor. Tampoco compartir claves entre empresas, eludir límites de solicitudes, hacer extracción masiva, presentar los datos como "datos oficiales" de una competición sin licencia del titular, ni usar la API para apuestas, integridad deportiva o trading sin autorización en el contrato. Las empresas del mismo grupo usan la API solo si están nombradas en el contrato.',
            },
            images: {
              title: 'Imágenes',
              body: 'La API entrega escudos, logos, fotos y logos de canales junto con los datos. Cada imagen informa su origen y su situación de licencia. Sobre una imagen marcada como licenciada, el cliente puede mostrarla en sus propios productos, dentro de la licencia que Galaxie tiene del titular. Las demás imágenes sirven solo para identificar al equipo, la competición, el atleta o el canal junto al dato al que se refieren: Galaxie no concede derechos de marca, de imagen ni de autor sobre ellas, y su uso corre por cuenta del cliente. Ninguna imagen puede alterarse, usarse en publicidad o en mercadería, ni sugerir patrocinio, aval o vínculo oficial. El cliente puede desactivar el envío de imágenes para su cuenta.',
            },
            takedown: {
              title: 'Retiro previo aviso',
              body: 'Los titulares de derechos pueden pedir el retiro de un dato, texto o imagen por correo a <email>{email}</email>, identificando el elemento y el derecho. Galaxie analiza el pedido y, si corresponde, retira el elemento de la API dentro de los 2 días hábiles. El cliente avisado retira el elemento de sus propios productos, caché incluida, dentro de los 5 días hábiles.',
            },
            sources: {
              title: 'Fuentes y calidad',
              body: 'Galaxie obtiene datos fácticos de proveedores de datos y de fuentes públicas y registra el origen de cada dato. Puede cambiar o sumar fuentes en las condiciones del contrato, procurando mantener cobertura y calidad equivalentes, con aviso de 30 días cuando el cambio afecte lo que recibe el cliente. Los datos se entregan tal como llegan de las fuentes: los marcadores y eventos en vivo pueden tener demora o corrección posterior.',
            },
            ai: {
              title: 'Contenido generado con IA',
              body: 'Los textos y escenarios generados con IA salen marcados con fuentes, nivel de confianza y estado de revisión. La decisión de publicar es del cliente. Galaxie analiza lo que se le señala, corrige los errores confirmados y no usa datos del cliente ni de sus usuarios para entrenar modelos.',
            },
            keys: {
              title: 'Claves, límites y disponibilidad',
              body: 'Galaxie entrega claves de prueba y de producción, con alcance según los módulos contratados, y el cliente responde por el uso que se haga con ellas. Los límites de solicitudes y el nivel de servicio (SLA) son los del plan contratado. Los cambios que rompan la compatibilidad de la API se avisan con 90 días de anticipación, manteniendo la versión anterior durante ese período, salvo por seguridad, exigencia legal o cambio de una fuente de datos.',
            },
            privacy: {
              title: 'Datos personales',
              body: 'La API de datos no necesita datos personales de los usuarios del cliente. Cuando el cliente usa módulos de participación (comentarios, gamificación, comunidades), es el responsable de los datos de los hinchas y Galaxie es la encargada, que los trata solo según sus instrucciones. Las partes firman un acuerdo de tratamiento de datos conforme a la LGPD de Brasil y a las leyes de los países contratados, con la lista de subencargados y las garantías de transferencia internacional. Los registros de Galaxie no guardan claves ni la IP completa de los usuarios finales.',
            },
            liability: {
              title: 'Responsabilidad',
              body: 'Cada parte responde hasta el monto pagado o adeudado en los 12 meses anteriores al hecho, y ninguna responde por lucro cesante ni daños indirectos, con el límite y las excepciones previstos en el contrato. Galaxie defiende al cliente frente a reclamos de que el software de la API, el contenido creado por ella o una imagen marcada como licenciada violan derechos de terceros, cuando el uso sigue el contrato, dentro del límite y en las condiciones del contrato. El cliente responde por sus propios productos, por las imágenes usadas fuera de estos términos y por el uso fuera del contrato.',
            },
            ip: {
              title: 'Propiedad intelectual',
              body: 'La API, el software, la base semántica y el contenido creado por Galaxie son de Galaxie. Los productos y las marcas del cliente son del cliente. Las marcas, escudos y nombres de competiciones pertenecen a sus titulares.',
            },
            contract: {
              title: 'Contrato, ley y contacto',
              body: 'La entidad contratante, los precios, el plazo, los niveles de servicio y la ley aplicable están en el contrato firmado. Estos términos estándar pueden actualizarse; la fecha de arriba muestra la versión vigente. Consultas: <email>{email}</email>.',
            },
          },
        },
        privacy: {
          title: 'Política de privacidad',
          description: 'Qué datos recopila Galaxie Sports, para qué y cómo pedir acceso o eliminación.',
          intro:
            'Esta política explica qué datos personales trata el sitio {site} y por qué. Recopilamos lo mínimo necesario para controlar el acceso por invitación.',
          sections: {
            controller: {
              title: 'Quién trata tus datos',
              body: 'Tus datos los trata {company}, CNPJ {cnpj}, {city}. Nuestro encargado de datos es {dpo}, en el e-mail <dpomail>{dpoEmail}</dpomail>.',
            },
            collected: {
              title: 'Qué recopilamos',
              body: 'El e-mail usado para ingresar (y el nombre, si figura en la invitación), el idioma elegido, la dirección IP y el navegador de cada sesión, y registros de uso como fecha, hora y páginas visitadas.',
            },
            cookies: {
              title: 'Cookies',
              body: 'Usamos solo cookies necesarias: la de sesión, que te mantiene conectado, y las de preferencia de idioma y huso horario. No usamos cookies publicitarias ni de seguimiento de terceros. El reproductor de YouTube solo guarda cookies de YouTube cuando reproduces un video.',
            },
            use: {
              title: 'Para qué los usamos',
              body: 'Para enviar el código de acceso, mantener la sesión, aplicar el vencimiento de la invitación, proteger el servicio contra abusos y mejorar la demo.',
            },
            basis: {
              title: 'Por qué podemos tratarlos',
              body: 'Tratamos estos datos para cumplir el contrato de acceso que aceptaste, por interés legítimo en proteger el servicio y para cumplir la ley.',
            },
            sharing: {
              title: 'Datos compartidos',
              body: 'No vendemos ni alquilamos datos personales. Solo pasan por los proveedores de infraestructura que operan el servicio (hosting y envío de e-mails), con esa finalidad. Cuando usas el asistente de IA, lo que escribes, los archivos que adjuntas y el texto de la pantalla abierta van al proveedor de IA; antes, reemplazamos los e-mails, teléfonos y documentos fiscales brasileños de la pantalla por marcadores. Parte del servicio funciona en servidores fuera de Brasil, con las garantías de la LGPD.',
            },
            youtube: {
              title: 'Videos de YouTube',
              body: 'Los videos de contenido relacionado se muestran con el reproductor de YouTube, a través de los servicios de API de YouTube, en modo de privacidad mejorada (youtube-nocookie.com). No accedemos, no recopilamos ni guardamos datos de tu cuenta de YouTube. Para mostrar cada video, guardamos su identificador y datos públicos (título, extracto de la descripción, miniatura, canal, fecha, duración y estadísticas). Revalidamos esos datos mientras el partido es reciente, y el video que deja de estar disponible en ese período sale del sitio. Borramos todo lo que vino de YouTube (incluido el identificador) 30 días después de obtenido. Al reproducir un video, YouTube y Google tratan datos según la <gprivacy>Política de Privacidad de Google</gprivacy> y las <ytterms>Condiciones del Servicio de YouTube</ytterms>.',
            },
            retention: {
              title: 'Conservación',
              body: 'Conservamos los datos mientras el acceso esté activo y el tiempo necesario por seguridad y obligaciones legales. Después, se eliminan o se anonimizan. El registro de acceso (IP, fecha y hora) se conserva durante 6 meses, como exige el Marco Civil de Internet de Brasil.',
            },
            rights: {
              title: 'Tus derechos',
              body: 'Puedes pedir acceso, corrección o eliminación de tus datos, o el fin de tu acceso, en cualquier momento, escribiendo a <email>{email}</email>. Atendemos los pedidos según la LGPD de Brasil y las demás leyes de protección de datos aplicables. También puedes presentar un reclamo ante la autoridad de protección de datos de Brasil (ANPD).',
            },
          },
        },
      },
    },
  },
);
