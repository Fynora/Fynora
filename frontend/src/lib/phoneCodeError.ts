/**
 * What to tell someone whose texted code could not be confirmed, on the sign-in pages. Covers both
 * halves of that step: Firebase checking the code, and our own server taking the proof. A server
 * refusal carries its own message and is shown instead of this.
 */
export function friendlyCodeError(err: any): string {
  switch (err?.code) {
    case 'auth/invalid-verification-code':
      return 'That code is incorrect. Check it and try again.';
    case 'auth/code-expired':
      return 'This code has expired. Request a new one.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please try again later.';
    // The first is Firebase's, the others are our own request's. None of them says anything about
    // the code.
    case 'auth/network-request-failed':
    case 'ERR_NETWORK':
    case 'ECONNABORTED':
    case 'ETIMEDOUT':
      return "We couldn't connect. Check your connection and try again.";
    default:
      return "We couldn't verify the code. Please try again.";
  }
}
