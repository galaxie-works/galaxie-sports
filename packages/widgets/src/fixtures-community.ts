/**
 * Prévia dos widgets da Comunidade (#939, #1936): a Comunidade do Clube Aurora com um Feed curto, uma enquete e
 * uma pergunta de trivia, só leitura. Só com o token de exemplo (PREVIEW_FAN_TOKEN); escrever, curtir e moderar não
 * fazem nada na prévia, e votar mostra o resultado sem gravar.
 */
import { PREVIEW_FAN_TOKEN } from './fixtures-game.js';

export const COMMUNITY_PREVIEW_ID = '0199a5c0-0000-7000-8000-0000000000f1';
const TEAM_ID = '0199a5c0-0000-7000-8000-0000000000a1';

const community = {
  id: COMMUNITY_PREVIEW_ID,
  name: 'Clube Aurora',
  anchor: { type: 'participant', id: TEAM_ID, sport: 'football' },
  join_mode: 'open',
  members: 12_480,
  terms_version: 1,
  me: { membership: 'active', pending_request: false, accepted_terms_version: 1, needs_acceptance: false },
};

function posts(now: Date) {
  const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();
  const member = (n: number, nickname: string) => ({
    kind: 'member',
    profile_id: `00000000-0000-7000-8000-0000000fc0${String(n).padStart(2, '0')}`,
    nickname,
    avatar_url: null,
  });
  const base = { auto: null, attachment: null, photo_url: null, status: 'published', liked_by_me: false };
  return {
    pinned: [
      {
        ...base,
        id: '0199a5c0-0000-7000-8000-0000000000f2',
        author: { kind: 'staff', profile_id: null, nickname: null, avatar_url: null },
        body: 'Bem-vindos à Comunidade do Clube Aurora! Respeito sempre, aqui é lugar de torcer junto.',
        pinned: true,
        likes: 342,
        comments: 18,
        created_at: ago(60 * 26),
      },
    ],
    posts: [
      {
        ...base,
        id: '0199a5c0-0000-7000-8000-0000000000f3',
        author: member(1, 'Torcedora_Aurora'),
        body: 'Que vitória ontem! O meio-campo jogou demais no segundo tempo.',
        pinned: false,
        likes: 57,
        comments: 2,
        liked_by_me: true,
        created_at: ago(35),
      },
      {
        ...base,
        id: '0199a5c0-0000-7000-8000-0000000000f4',
        author: member(2, 'Gol_de_Placa'),
        body: 'Quem vai ao estádio no domingo? Bora encher a arquibancada.',
        pinned: false,
        likes: 21,
        comments: 0,
        created_at: ago(90),
      },
    ],
  };
}

const comments = (now: Date) => [
  {
    id: '0199a5c0-0000-7000-8000-0000000000f5',
    author: {
      profile_id: '00000000-0000-7000-8000-0000000fc003',
      nickname: 'Arquibancada10',
      avatar_url: null,
    },
    body: 'Concordo, o time encaixou!',
    status: 'published',
    created_at: new Date(now.getTime() - 20 * 60_000).toISOString(),
  },
];

/** Enquete e trivia da prévia (#1936): uma enquete aberta e uma pergunta já respondida, com a certa. */
function polls(now: Date) {
  const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();
  const option = (n: number, label: string, votes: number, total: number) => ({
    id: `0199a5c0-0000-7000-8000-0000000001a${n}`,
    label,
    person: null,
    team: null,
    votes,
    share: votes / total,
  });
  return [
    {
      id: '0199a5c0-0000-7000-8000-0000000001a0',
      scope: 'community',
      community_id: COMMUNITY_PREVIEW_ID,
      fixture_id: null,
      kind: 'free',
      question: 'Qual foi o gol mais bonito do mês?',
      auto_kind: null,
      question_i18n: null,
      open: true,
      closes_at: new Date(now.getTime() + 2 * 86_400_000).toISOString(),
      total_votes: 1_240,
      my_option_id: null,
      options: [
        option(1, 'Voleio do camisa 9', 610, 1_240),
        option(2, 'Falta no ângulo', 420, 1_240),
        option(3, 'Cavadinha no clássico', 210, 1_240),
      ],
      created_at: ago(60 * 5),
    },
  ];
}

function trivia(now: Date) {
  return [
    {
      id: '0199a5c0-0000-7000-8000-0000000001b0',
      scope: 'community',
      community_id: COMMUNITY_PREVIEW_ID,
      fixture_id: null,
      question: 'Em que ano o Clube Aurora foi fundado?',
      options: ['1914', '1920', '1902'],
      source: 'staff',
      status: 'published',
      open: true,
      closes_at: null,
      total_answers: 860,
      correct_answers: 512,
      my_option_index: 0,
      correct_index: 0,
      explanation: 'O Clube Aurora nasceu em 1914, fundado por operários do bairro.',
      created_at: new Date(now.getTime() - 3 * 3_600_000).toISOString(),
    },
  ];
}

/** Resposta da prévia para as rotas das Comunidades (null = não é rota daqui). */
export function communityPreviewBody(url: URL, now: Date, init?: RequestInit): unknown {
  if (new Headers(init?.headers).get('authorization') !== `Bearer ${PREVIEW_FAN_TOKEN}`) return null;
  const path = url.pathname.replace(/\/+$/, '');
  // votar e responder na prévia (#1936): mostra o resultado sem gravar nada
  if ((init?.method ?? 'GET').toUpperCase() === 'POST') {
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    const poll = polls(now).find((p) => path.endsWith(`/v1/polls/${p.id}/votes`));
    if (poll && typeof body.option_id === 'string')
      return { data: { ...poll, my_option_id: body.option_id } };
    const question = trivia(now).find((q) => path.endsWith(`/v1/trivia/${q.id}/answers`));
    if (question && typeof body.option_index === 'number')
      return {
        data: {
          correct: body.option_index === question.correct_index,
          correct_index: question.correct_index,
          explanation: question.explanation,
          question: { ...question, my_option_index: body.option_index },
        },
      };
    return null;
  }
  if ((init?.method ?? 'GET').toUpperCase() !== 'GET') return null;
  if (path.endsWith('/v1/communities')) return { data: [community] };
  const base = `/v1/communities/${COMMUNITY_PREVIEW_ID}`;
  if (path.endsWith(base))
    return { data: { ...community, features: { member_posts: true, chat: false, member_photos: false } } };
  if (path.endsWith(`${base}/posts`)) return { data: posts(now), next: null };
  if (path.endsWith(`${base}/polls`)) return { data: polls(now), next: null };
  if (path.endsWith(`${base}/trivia`)) return { data: trivia(now), next: null };
  if (path.endsWith(`${base}/moderation/me`))
    return { data: { role: null, hide: false, mute_max_minutes: null } };
  if (/\/v1\/posts\/[^/]+\/comments$/.test(path)) return { data: comments(now), next: null };
  return null;
}
