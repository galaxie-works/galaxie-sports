import type { Dictionary } from '../dictionary';

/**
 * Página do responsável em francês do Québec (`fr-CA`), antecipada do #1024 por decisão do Wagner (05/12/2026): a demo
 * ainda não tem o francês, então só esta página o usa, quando o pedido vem de um Perfil em francês (`locale` da view).
 * Mesmo formato do pt-BR em `messages/guardian.ts` (o TypeScript recusa chave a mais ou a menos); texto ainda sem o aval
 * do advogado, como os outros (versão `2026-12-rascunho-4`, #1113).
 */
const guardianFrCA: Dictionary['guardian'] = {
  meta: { title: 'Autorisation parentale' },
  loading: 'Chargement de la demande…',
  invalid: {
    title: 'Ce lien n’est plus valide',
    body: 'Il a déjà été utilisé, il a expiré (les liens sont valides 7 jours) ou il a été remplacé par une demande plus récente. Si vous êtes le parent ou le tuteur, demandez à l’adolescent de renvoyer sa demande.',
  },
  title: 'Demande d’autorisation',
  intro:
    '{client} demande votre autorisation pour qu’un adolescent dont vous êtes responsable participe aux fonctions pour les partisans. La loi applicable exige cette autorisation à son âge.',
  canTitle: 'Ce que vous pouvez autoriser',
  canHint:
    'Cochez seulement ce que vous voulez permettre. Sans « Lire et réagir », les autres ne fonctionnent pas.',
  features: {
    read: {
      label: 'Lire et réagir',
      hint: 'Voir les matchs, les salons et les communautés, et réagir avec des autocollants.',
    },
    predict: { label: 'Faire des prédictions', hint: 'Prédire le résultat et les jeux, sans argent.' },
    earnPoints: { label: 'Accumuler des points', hint: 'Gagner des points et des réussites en participant.' },
    ranking: {
      label: 'Figurer au classement',
      hint: 'Afficher son pseudonyme au classement visible par les autres partisans.',
    },
  },
  cannotTitle: 'Ce qu’il ne pourra jamais faire avant 18 ans',
  cannot:
    'Écrire du texte libre, discuter en privé, acheter, réclamer des prix ou recevoir de la publicité. Ces règles ne dépendent pas de votre autorisation.',
  dataTitle: 'Ce qui est conservé',
  data: 'La tranche d’âge (jamais la date de naissance), cette autorisation avec sa date, les fonctions que vous avez cochées, la version de ce texte et un code créé à partir de votre courriel, qui sert seulement à reconnaître une nouvelle demande pour la même adresse. Votre courriel n’est pas conservé en clair.',
  retention:
    'La preuve de l’autorisation est conservée tant qu’elle est en vigueur et pendant le délai prévu par la loi ensuite, seulement pour démontrer qu’elle a existé.',
  revoke:
    'Vous pouvez la retirer en tout temps avec le même lien du courriel, ou en communiquant avec {client}. Le retrait prend effet en moins d’une minute.',
  declarationTitle: 'Votre déclaration',
  legalGuardian: 'Je déclare être le parent ou le tuteur légal de cet adolescent.',
  adult: 'Je déclare avoir 18 ans ou plus.',
  estimated:
    'Ici, la loi demande au parent ou au tuteur de confirmer qu’il a 18 ans ou plus avant d’autoriser, et cette étape n’est pas offerte pour cette demande en ce moment. Vous pouvez refuser maintenant; l’adolescent peut demander une autre façon de faire à {client}.',
  verify: {
    title: 'Confirmez votre âge',
    notice:
      'Ici, la loi demande au parent ou au tuteur de confirmer qu’il a 18 ans ou plus avant d’autoriser. Pour cela, {client} utilise Galaxie Sports, qui fait la vérification par Didit, un partenaire spécialisé établi dans l’Union européenne.',
    noticeFace:
      'Didit demande un égoportrait avec preuve de vie (un mouvement rapide pour montrer que vous êtes une vraie personne) et estime votre âge. En cas de doute, Didit demande la photo d’une pièce d’identité et la compare à l’égoportrait.',
    noticeKeep:
      'Nous gardons seulement le résultat (si vous avez 18 ans ou plus). La date de naissance, la photo, la pièce d’identité et les données du visage ne sont pas conservées : Didit les supprime tout de suite après la décision.',
    noticeOptional: 'Vous n’avez pas à utiliser votre visage.',
    noticeDocument: 'Si vous préférez, confirmez seulement avec une pièce d’identité, sans égoportrait.',
    noticeRights: 'Vos droits et la politique de confidentialité :',
    noticePrivacyLink: 'politique de confidentialité de {client}',
    consent:
      'J’accepte que {client}, par l’intermédiaire de Galaxie Sports et de Didit (qui fait la vérification), traite mes données biométriques (égoportrait, détection du vivant et, au besoin, la comparaison avec ma pièce d’identité) seulement pour confirmer si j’ai 18 ans ou plus. Je sais que ces données peuvent être traitées hors de ma province ou de mon pays, que je peux arrêter en tout temps avant la fin et, ensuite, demander à {client} de retirer mon consentement.',
    consentRequired: 'Cochez le consentement pour continuer.',
    button: 'Confirmer mon âge',
    opening: 'Ouverture…',
    waiting: 'Réception de la confirmation de votre âge…',
    failed: 'Votre âge n’a pas pu être confirmé. Vous pouvez réessayer ou refuser.',
    left: 'Tentatives qu’il reste pour cette demande : {left}.',
    review:
      'Notre fournisseur vérifie votre pièce d’identité. Cela peut prendre quelques minutes; vous pouvez laisser cette page ouverte ou revenir plus tard avec le lien du courriel.',
    slow: 'La confirmation de votre âge n’est pas encore arrivée. Revenez dans un moment avec le lien du courriel pour voir le résultat.',
    noAttempts:
      'Cette demande a utilisé ses 3 tentatives de confirmer l’âge. Vous pouvez refuser maintenant; l’adolescent peut faire une nouvelle demande.',
    done: 'Âge confirmé. Choisissez maintenant ce que vous autorisez.',
    documentTitle: 'Vous préférez ne pas utiliser votre visage?',
    documentNotice:
      'Vous pouvez confirmer votre âge seulement avec une pièce d’identité avec photo, sans estimation à partir du visage ni preuve de vie. Didit lit la date de naissance et vérifie que la pièce est valide. Nous gardons seulement le fait que l’âge a été confirmé.',
    documentButton: 'Confirmer avec une pièce d’identité seulement',
  },
  grant: 'Autoriser ce que j’ai coché',
  deny: 'Refuser',
  sending: 'Envoi…',
  expires: 'Ce lien est valide jusqu’au {date}.',
  version: 'Version du texte : {version}',
  granted: {
    title: 'Autorisation enregistrée',
    body: 'Merci. L’adolescent peut maintenant utiliser les fonctions que vous avez cochées.',
  },
  manage: {
    title: 'Autorisation en vigueur',
    intro: 'Vous avez autorisé {client} le {date}. Réglez ce que l’adolescent peut faire :',
    summaryTitle: 'Résumé de l’activité',
    summaryHint:
      'Seulement des chiffres : vous ne voyez ni les messages, ni ce qui a été signalé, ni qui a fait le signalement.',
    points: 'Points',
    achievements: 'Réussites',
    predictions: 'Pronostics des 7 derniers jours',
    reportsReceived: 'Signalements reçus dans les 30 derniers jours',
    reportsMade: 'Signalements faits dans les 30 derniers jours',
    sanctions: 'Restrictions de modération en vigueur',
    usedToday: 'Minutes d’utilisation aujourd’hui',
    onlyAuthorized:
      'Ici, vous activez et désactivez ce que vous avez déjà autorisé. Pour permettre autre chose, l’adolescent doit demander une nouvelle autorisation.',
    dailyLabel: 'Temps d’utilisation par jour',
    dailyHint:
      'Une fois la limite atteinte, il peut seulement lire jusqu’au lendemain. Les pronostics déjà envoyés restent valides.',
    minutes: '{count} minutes',
    hours: '{count} h',
    noLimit: 'Aucune limite',
    save: 'Enregistrer les réglages',
    saved: 'Réglages enregistrés. Ils s’appliquent en moins d’une minute.',
    body: 'Le retrait enlève ces fonctions à l’adolescent en moins d’une minute. Il pourra vous redemander l’autorisation plus tard.',
    confirm: 'Oui, retirer',
    cancel: 'Retour',
    button: 'Retirer l’autorisation',
    sending: 'Retrait…',
  },
  revoked: {
    title: 'Autorisation retirée',
    body: 'C’est fait. L’adolescent perd les fonctions que vous aviez autorisées en moins d’une minute. Le retrait est enregistré comme preuve.',
  },
  ended: {
    title: 'Cette autorisation n’est plus en vigueur',
    body: 'L’autorisation que vous avez donnée par ce lien a pris fin : vous ou l’adolescent l’avez retirée, ou la plateforme l’a remplacée. Si l’adolescent la redemande, vous recevrez un nouveau courriel.',
  },
  denied: {
    title: 'Demande refusée',
    body: 'L’adolescent verra seulement que la demande n’a pas été autorisée, sans la raison. Il ne pourra pas refaire de demande avant 30 jours.',
  },
  errors: {
    declaration: 'Cochez les deux déclarations pour autoriser.',
    features: 'Cochez au moins « Lire et réagir ».',
    textChanged: 'Le texte de cette page a changé. Rechargez pour lire la nouvelle version.',
    verification: 'Ici, vous devez confirmer votre âge avant d’autoriser.',
    rateLimited: 'Trop de tentatives. Attendez une minute et réessayez.',
    generic: 'Impossible d’enregistrer pour le moment. Réessayez dans un instant.',
  },
};

export default guardianFrCA;
