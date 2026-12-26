import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { fynApi } from '../../api/endpoints';
import { FYN_NOTICE } from '../../lib/fyn';
import { FYN_HOME } from './useFynChat';

/** In the question box's place until the person has agreed, once, to what a typed question sends to the AI. */
export function FynNotice({ onAgreed }: { onAgreed: () => void }) {
  const client = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function agree() {
    setSaving(true);
    setError(null);
    try {
      await fynApi.agree(FYN_NOTICE.version);
      onAgreed();
      await client.invalidateQueries({ queryKey: FYN_HOME });
    } catch (e) {
      setError((e as { response?: { data?: { message?: string } } }).response?.data?.message ?? "We couldn't save that. Please try again.");
    }
    setSaving(false);
  }

  return (
    <section className="glass-panel fyn-notice" aria-labelledby="fyn-notice-title">
      {/* The words scroll in a low window, so that the button stays in reach. */}
      <div className="max-h-[40vh] overflow-y-auto">
        <h2 id="fyn-notice-title" className="font-semibold">{FYN_NOTICE.title}</h2>
        <p className="mt-1">{FYN_NOTICE.intro}</p>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          {FYN_NOTICE.sent.map((line) => <li key={line}>{line}</li>)}
        </ul>
        <p className="mt-2">{FYN_NOTICE.kept}</p>
      </div>
      {error && <p role="alert" className="mt-2 text-danger">{error}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
        <button type="button" className="fyn-agree" disabled={saving} onClick={() => void agree()}>Agree and type</button>
        <Link to="/privacy" target="_blank" rel="noopener noreferrer" className="look-text inline-flex min-h-[44px] items-center">Privacy Policy</Link>
      </div>
    </section>
  );
}
