'use client';

import { AchievementShelf, useFanSession } from '@galaxie/widgets';

/** Meu Perfil: o que o cliente informou (Apelido, foto) e, com a Gamificação, a estante e o Ranking. */
export function MyProfile({
  gamification,
  t,
}: {
  gamification: boolean;
  t: { loading: string; profileManaged: string; teen: string; error: string; retry: string };
}) {
  const fan = useFanSession();
  if (fan.status === 'checking' || (fan.status === 'ready' && !fan.me))
    return <p className="muted">{t.loading}</p>;
  // sem sessão do torcedor ou com a API fora: erro e um jeito de tentar de novo (recarregar renova a sessão)
  if (fan.status !== 'ready' || !fan.me)
    return (
      <>
        <p className="notice">{t.error}</p>
        <a className="button ghost" href="/eu">
          {t.retry}
        </a>
      </>
    );
  const me = fan.me;
  return (
    <>
      <div className="row">
        <span className="avatar big" aria-hidden="true">
          {me.avatar_url ? <img src={me.avatar_url} alt="" /> : [...me.nickname][0]?.toUpperCase()}
        </span>
        <span className="grow">
          <strong>{me.nickname}</strong>
          {me.age_band === '13_17' ? <span className="muted small">{t.teen}</span> : null}
        </span>
      </div>
      <p className="muted small">{t.profileManaged}</p>
      {gamification ? <AchievementShelf /> : null}
    </>
  );
}
