import axios, { type AxiosAdapter, AxiosError, type InternalAxiosRequestConfig } from 'axios';

import { installAuthInterceptor } from './auth-interceptor';

/** An axios client whose adapter answers 401 until `renewed` is true, then 200. */
function setup(options: { refresh: () => Promise<boolean> }) {
  const state = { renewed: false, calls: 0 };
  const adapter: AxiosAdapter = (config: InternalAxiosRequestConfig) => {
    state.calls += 1;
    if (!state.renewed) {
      const response = { status: 401, statusText: '', data: {}, headers: {}, config };
      return Promise.reject(new AxiosError('401', 'ERR_BAD_REQUEST', config, null, response));
    }
    return Promise.resolve({
      status: 200,
      statusText: 'OK',
      data: config.url,
      headers: {},
      config,
    });
  };
  const client = axios.create({ adapter });
  const onUnauthorized = vi.fn();
  const refresh = vi.fn(async () => {
    const result = await options.refresh();
    state.renewed = result;
    return result;
  });
  installAuthInterceptor(client, { refresh, onUnauthorized });
  return { client, state, refresh, onUnauthorized };
}

describe('auth interceptor (token refresh)', () => {
  it('refreshes once for concurrent 401s and retries each request', async () => {
    const { client, refresh, onUnauthorized } = setup({
      refresh: () => new Promise((resolve) => setTimeout(() => resolve(true), 10)),
    });
    const results = await Promise.all(['/a', '/b', '/c'].map((url) => client.get(url)));
    expect(results.map((result) => result.data as string)).toEqual(['/a', '/b', '/c']);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('ends the session when the refresh says it is over', async () => {
    const { client, onUnauthorized } = setup({ refresh: () => Promise.resolve(false) });
    await expect(client.get('/a')).rejects.toThrow();
    expect(onUnauthorized).toHaveBeenCalled();
  });

  it('keeps the session when the refresh fails for network reasons', async () => {
    const { client, onUnauthorized } = setup({
      refresh: () => Promise.reject(new Error('offline')),
    });
    await expect(client.get('/a')).rejects.toThrow();
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('ends the session when the retried request is still unauthorized', async () => {
    const { client, state, onUnauthorized } = setup({ refresh: () => Promise.resolve(true) });
    // The refresh "succeeds" but the server keeps answering 401.
    const original = client.defaults.adapter as AxiosAdapter;
    client.defaults.adapter = (config) => {
      state.renewed = false;
      return original(config);
    };
    await expect(client.get('/a')).rejects.toThrow();
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('leaves requests marked skipAuthHandling alone', async () => {
    const { client, refresh, onUnauthorized } = setup({ refresh: () => Promise.resolve(true) });
    await expect(client.get('/login', { skipAuthHandling: true })).rejects.toThrow();
    expect(refresh).not.toHaveBeenCalled();
    expect(onUnauthorized).not.toHaveBeenCalled();
  });
});
