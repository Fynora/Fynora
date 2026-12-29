import { afterEach, describe, expect, it } from 'vitest';
import { AxiosError, type AxiosAdapter } from 'axios';
import { api } from './client';
import { statementImportsApi } from './endpoints';
import { NOT_FOUND } from './errorCodes';

const original = api.defaults.adapter;
afterEach(() => { api.defaults.adapter = original; });

/** Answers as a browser does for responseType 'blob': the error body arrives as a Blob too. */
function answer404(body: string) {
  const adapter: AxiosAdapter = (config) => {
    const response = { status: 404, statusText: 'Not Found', headers: {}, config, data: new Blob([body]) };
    return Promise.reject(new AxiosError('Request failed', AxiosError.ERR_BAD_REQUEST, config, null, response));
  };
  api.defaults.adapter = adapter;
}
const failure = (work: Promise<void>) => work.then(() => { throw new Error('it did not fail'); }, (e: unknown) => (e as AxiosError).response);

/** Statement History tells a deleted statement from a server that is restarting by this code. */
describe.each(['downloadFile', 'downloadSummary'] as const)('statementImportsApi.%s refused with a 404', (call) => {
  it("carries Fynora's own code through", async () => {
    answer404(JSON.stringify({ success: false, message: 'Statement import not found', errorCode: NOT_FOUND }));
    expect(await failure(statementImportsApi[call]('nov', 'nov.pdf'))).toMatchObject({ status: 404, data: { errorCode: NOT_FOUND } });
  });

  it.each(['<html>Not Found</html>', '{"status":"error","code":404,"message":"Application not found"}', 'null', ''])(
    "has no code when the answer is not Fynora's: %s", async (body) => {
      answer404(body);
      const response = await failure(statementImportsApi[call]('nov', 'nov.pdf'));
      expect(response?.status).toBe(404);
      expect((response?.data as { errorCode?: string }).errorCode).toBeUndefined();
    });
});
