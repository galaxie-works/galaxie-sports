'use client';

import { useEffect, useState } from 'react';

import { dictionary, isLocale } from '@/lib/i18n';

/** API fora do ar (ou outro erro do servidor): aviso no idioma da página e um "tentar de novo". */
export default function AppError({ reset }: { error: Error; reset: () => void }) {
  const [t, setT] = useState(() => dictionary('en'));
  useEffect(() => {
    const lang = document.documentElement.lang;
    if (isLocale(lang)) setT(dictionary(lang));
  }, []);
  return (
    <div className="card">
      <p>{t.unavailable}</p>
      <button className="button" type="button" onClick={reset}>
        {t.retry}
      </button>
    </div>
  );
}
