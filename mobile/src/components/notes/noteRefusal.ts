import axios from 'axios';

/**
 * What the server said when it refused a note. `reason` is its own sentence, shown to the person, and
 * only for a refusal of the request (a 4xx): a server fault's text is never shown.
 */
export function noteRefusal(err: unknown): { status: number; reason: string | null } | null {
  if (!axios.isAxiosError(err) || !err.response) return null;
  const { status } = err.response;
  const message = (err.response.data as { message?: unknown } | undefined)?.message;
  return { status, reason: status >= 400 && status < 500 && typeof message === 'string' && message.trim() ? message : null };
}
