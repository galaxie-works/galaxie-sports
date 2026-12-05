/**
 * Modelos de Campanha (#972): pontos de partida prontos para o cliente dos EUA (NFL, NBA, MLB e MLS) e o do ano. O
 * modelo só preenche o rascunho (tipo, período e nome nos 3 idiomas); Prêmios, passo jurídico e regulamento seguem o
 * caminho de sempre. O modelo de liga também sugere a liga da Campanha (#1962): com ela, o Ranking conta só os
 * Palpites dos jogos dessa liga; o cliente pode tirar a liga e voltar ao Ranking do programa inteiro.
 */

type I18n = { pt: string; es: string; en: string };

export interface CampaignTemplate {
  id: string;
  /** Liga do modelo (null = modelo geral). */
  league: string | null;
  /** Esporte da liga (com Palpite: o teste confere). */
  sport: string | null;
  basis: 'ranking_month' | 'ranking_year';
  /** Meses da temporada (1 a 12): o modelo sugere o mês atual se estiver nela, senão o próximo da temporada. */
  seasonMonths: readonly number[];
  /** Nome com `{month}` (mês por extenso no idioma) ou `{year}`. */
  title: I18n;
}

const ALL_MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

export const CAMPAIGN_TEMPLATES: readonly CampaignTemplate[] = Object.freeze([
  {
    id: 'nfl-month',
    league: 'NFL',
    sport: 'american-football',
    basis: 'ranking_month',
    seasonMonths: [9, 10, 11, 12, 1, 2],
    title: { pt: 'Desafio NFL de {month}', es: 'Desafío NFL de {month}', en: 'NFL {month} Challenge' },
  },
  {
    id: 'nba-month',
    league: 'NBA',
    sport: 'nba',
    basis: 'ranking_month',
    seasonMonths: [10, 11, 12, 1, 2, 3, 4, 5, 6],
    title: { pt: 'Desafio NBA de {month}', es: 'Desafío NBA de {month}', en: 'NBA {month} Challenge' },
  },
  {
    id: 'mlb-month',
    league: 'MLB',
    sport: 'baseball',
    basis: 'ranking_month',
    seasonMonths: [3, 4, 5, 6, 7, 8, 9, 10],
    title: { pt: 'Desafio MLB de {month}', es: 'Desafío MLB de {month}', en: 'MLB {month} Challenge' },
  },
  {
    id: 'mls-month',
    league: 'MLS',
    sport: 'football',
    basis: 'ranking_month',
    seasonMonths: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    title: { pt: 'Desafio MLS de {month}', es: 'Desafío MLS de {month}', en: 'MLS {month} Challenge' },
  },
  {
    id: 'year',
    league: null,
    sport: null,
    basis: 'ranking_year',
    seasonMonths: ALL_MONTHS,
    title: { pt: 'Ranking de {year}', es: 'Ranking de {year}', en: '{year} Ranking' },
  },
]);

export const campaignTemplate = (id: string): CampaignTemplate | undefined =>
  CAMPAIGN_TEMPLATES.find((t) => t.id === id);

/**
 * Período sugerido pelo modelo a partir do mês de hoje (no fuso do programa): o mês atual se estiver na temporada,
 * senão o primeiro mês da próxima temporada; no modelo do ano, o ano atual.
 */
export function templatePeriod(t: CampaignTemplate, today: { year: number; month: number }): string {
  if (t.basis === 'ranking_year') return String(today.year);
  for (let i = 0; i < 12; i += 1) {
    const m = ((today.month - 1 + i) % 12) + 1;
    if (t.seasonMonths.includes(m)) {
      const y = today.year + Math.floor((today.month - 1 + i) / 12);
      return `${y}-${String(m).padStart(2, '0')}`;
    }
  }
  return `${today.year}-${String(today.month).padStart(2, '0')}`;
}

const LOCALE: Record<keyof I18n, string> = { pt: 'pt-BR', es: 'es', en: 'en-US' };

/** Nome do rascunho nos 3 idiomas, com o mês por extenso ou o ano do período. */
export function templateTitle(t: CampaignTemplate, period: string): I18n {
  const [year, month] = period.split('-');
  const name = (lang: keyof I18n) => {
    const monthName = month
      ? new Intl.DateTimeFormat(LOCALE[lang], { month: 'long', timeZone: 'UTC' }).format(
          new Date(Date.UTC(Number(year), Number(month) - 1, 15)),
        )
      : '';
    return t.title[lang].replace('{month}', monthName).replace('{year}', year ?? '');
  };
  return { pt: name('pt'), es: name('es'), en: name('en') };
}
