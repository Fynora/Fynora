import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { userApi } from '../../api/endpoints';
import { useAuth } from '../../context/AuthContext';
import { ConfirmDialog } from '../../design-system/ConfirmDialog';
import { consentQueryKey } from '../../components/consent/ConsentGate';

/**
 * Settings -> Data -> AI features (privacy workstream 7): the one switch for Ask Fyn, AI insights
 * and AI category suggestions. Turning it off is withdrawal: the backend stops every AI call and
 * deletes the AI insight texts written so far, so the switch asks first. Shares ConsentGate's
 * profile query, so the two never disagree.
 */
export function AiFeaturesSection() {
  const { email } = useAuth();
  const queryClient = useQueryClient();
  const queryKey = consentQueryKey(email);
  const profile = useQuery({ queryKey, queryFn: () => userApi.get(), staleTime: Infinity, retry: false });
  const [saving, setSaving] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const enabled = profile.data?.aiProcessingConsent === true;

  async function save(next: boolean) {
    setSaving(true);
    setError(null);
    try {
      const updated = await userApi.consent({ aiProcessing: next });
      queryClient.setQueryData(queryKey, updated);
      // Insights says whether an answer may come from AI, and turning it off deletes the ones written.
      queryClient.removeQueries({ queryKey: ['insight-answer'] });
      void queryClient.invalidateQueries({ queryKey: ['insights'] });
      setConfirmOff(false);
    } catch {
      setError("We couldn't save that. Please try again.");
      setConfirmOff(false);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="pt-4 mt-4 border-t border-border" data-testid="ai-features">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-ink font-medium text-sm">AI features</p>
          <p className="text-muted text-2xs mt-1">
            Ask Fyn, AI insights and AI category suggestions use Claude, made by Anthropic. When on, Fynora
            sends the questions you type, the text of any screenshot you attach and the account figures
            needed to answer, plus amounts and category names for AI insights. It may also send the
            description of a transaction you add by hand without choosing a category, or ask AI to sort.
            Before sending, Fynora hides people's names and account numbers it recognises.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="AI features"
          disabled={!profile.data || saving}
          onClick={() => (enabled ? setConfirmOff(true) : void save(true))}
          className={`w-11 h-6 rounded-full transition-colors relative flex-shrink-0 disabled:opacity-40 ${enabled ? 'bg-primary' : 'bg-border'}`}
        >
          <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-card transition-transform ${enabled ? 'translate-x-5' : ''}`} />
        </button>
      </div>
      {profile.isError && <p className="text-xs text-warning mt-2">We couldn't load this setting. Please try again.</p>}
      {error && <p role="alert" className="text-xs text-danger mt-2">{error}</p>}
      {confirmOff && (
        <ConfirmDialog
          title="Turn off AI features?"
          message="Fynora stops sending new information to AI. It deletes the AI insight texts written for you so far and clears the details of past AI requests. Your Ask Fyn conversations stay. You can turn AI features back on at any time."
          confirmLabel="Turn off"
          danger
          busy={saving}
          onConfirm={() => void save(false)}
          onCancel={() => setConfirmOff(false)}
        />
      )}
    </div>
  );
}
