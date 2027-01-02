/**
 * Gives up waiting for `work` after `ms`, with the error axios uses for the same thing. Our requests
 * have no time limit of their own, so on a connection that has died without closing the answer may
 * never come. The work itself is not stopped: it can still have happened on the server.
 */
export async function withTimeLimit<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('No answer in time'), { code: 'ETIMEDOUT' })), ms);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}
