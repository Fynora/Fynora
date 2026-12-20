/**
 * For the pages an emailed link opens. A link is only called invalid when the server refused it: a
 * dropped connection, a server error or too many attempts says nothing about the link, and the same
 * request can work a moment later.
 */
export function isTemporaryFailure(err: any): boolean {
  const status = err?.response?.status;
  return !err?.response || status === 429 || status >= 500;
}

/** The server's own reason when it gave one. */
export function linkFailureMessage(err: any): string {
  if (!err?.response) return "We couldn't reach Fynora. Check your connection and try again.";
  if (err.response.data?.message) return err.response.data.message;
  return isTemporaryFailure(err)
    ? 'Something went wrong. Please try again.'
    : "This link isn't valid or has expired. Request a new one from Fynora.";
}
