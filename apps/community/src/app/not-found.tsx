import { appContext } from '@/lib/context';
import { dictionary } from '@/lib/i18n';

export default async function NotFound() {
  const ctx = await appContext().catch(() => null);
  const t = ctx?.t ?? dictionary('en');
  return (
    <main>
      <div className="card">
        <h1>{t.notFoundTitle}</h1>
        <p className="muted">{t.notFoundLead}</p>
      </div>
    </main>
  );
}
