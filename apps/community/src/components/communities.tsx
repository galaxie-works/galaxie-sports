'use client';

import type { CommunityList } from '@galaxie/contracts';

import { useFanJson } from './use-fan-json';

export interface CommunitiesTexts {
  members: string;
  memberOf: string;
  loading: string;
  noCommunities: string;
  error: string;
}

/** As Comunidades do cliente (uma por Âncora), as do torcedor primeiro. */
export function Communities({ t }: { t: CommunitiesTexts }) {
  const [state] = useFanJson<CommunityList>('/v1/communities');
  if (state.status === 'loading') return <p className="muted">{t.loading}</p>;
  if (state.status === 'error') return <p className="notice">{t.error}</p>;
  const list = [...state.data.data].sort(
    (a, b) => Number(b.me.membership === 'active') - Number(a.me.membership === 'active'),
  );
  if (!list.length) return <p className="muted">{t.noCommunities}</p>;
  return (
    <ul className="list">
      {list.map((c) => (
        <li key={c.id}>
          <a className="row" href={`/c/${c.id}`}>
            <span className="avatar" aria-hidden="true">
              {[...(c.name ?? '?')][0]?.toUpperCase()}
            </span>
            <span className="grow">
              <strong>{c.name ?? '—'}</strong>
              <span className="muted small">
                {t.members.replace('{n}', String(c.members))}
                {c.me.membership === 'active' ? ` · ${t.memberOf}` : ''}
              </span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}
