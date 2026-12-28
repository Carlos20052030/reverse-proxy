import { describe, it, expect, vi, beforeEach } from 'vitest';
import api from './api';
import webhooksApi, {
  fetchDeliveries,
  fetchDeliveryAttempts,
  resendDelivery,
  setWebhooksNavigate,
  WebhooksApiError,
  type DeliveryAttempt,
} from './webhooksApi';

function createMockResponse({
  ok,
  status,
  statusText = '',
  contentType = 'application/json',
  body,
}: {
  ok: boolean;
  status: number;
  statusText?: string;
  contentType?: string | null;
  body?: unknown;
}): Response {
  const headers = new Headers();
  if (contentType !== null) {
    headers.set('content-type', contentType);
  }

  return {
    ok,
    status,
    statusText,
    headers,
    json: vi.fn().mockResolvedValue(body),
    text: vi
      .fn()
      .mockResolvedValue(
        typeof body === 'string' ? body : body !== undefined ? JSON.stringify(body) : '',
      ),
  } as unknown as Response;
}

describe('webhooksApi - fetchDeliveries', () => {
  const mockFetch = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.clearAllMocks();
    mockFetch.mockReset();
    globalThis.fetch = mockFetch;
    setWebhooksNavigate(vi.fn());
    vi.mocked(window.localStorage.getItem).mockReturnValue('test-token');
  });

  it('throws WebhooksApiError with { error } message on JSON error response', async () => {
    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        body: { error: 'endpoint not found' },
      }),
    );

    await expect(fetchDeliveries('wh_1')).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof WebhooksApiError &&
        err.status === 404 &&
        err.message === 'endpoint not found'
      );
    });
  });

  it('throws WebhooksApiError with { message } on JSON error response', async () => {
    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        body: { message: 'database unavailable' },
      }),
    );

    await expect(fetchDeliveries('wh_1')).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof WebhooksApiError &&
        err.status === 500 &&
        err.message === 'database unavailable'
      );
    });
  });

  it('throws WebhooksApiError with plain text body on non-JSON error response', async () => {
    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: false,
        status: 502,
        statusText: 'Bad Gateway',
        contentType: 'text/plain',
        body: 'upstream bad gateway',
      }),
    );

    await expect(fetchDeliveries('wh_1')).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof WebhooksApiError &&
        err.status === 502 &&
        err.message === 'upstream bad gateway'
      );
    });
  });
});

describe('webhooksApi - fetchDeliveryAttempts', () => {
  const mockFetch = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.clearAllMocks();
    mockFetch.mockReset();
    globalThis.fetch = mockFetch;
    setWebhooksNavigate(vi.fn());
    vi.mocked(window.localStorage.getItem).mockReturnValue('test-token');
  });

  it('fetches delivery attempts with auth header and URL-encoded deliveryId', async () => {
    const attempts: DeliveryAttempt[] = [
      {
        id: 1,
        delivery_id: 'del/123',
        attempt_number: 1,
        started_at: '2026-12-20T12:00:00Z',
        finished_at: '2026-12-20T12:00:01Z',
        error: 'connection refused',
        duration_ms: 1000,
      },
      {
        id: 2,
        delivery_id: 'del/123',
        attempt_number: 2,
        started_at: '2026-12-20T12:01:00Z',
        finished_at: '2026-12-20T12:01:00.250Z',
        status_code: 200,
        duration_ms: 250,
      },
    ];

    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: true,
        status: 200,
        statusText: 'OK',
        body: { attempts },
      }),
    );

    const result = await fetchDeliveryAttempts('del/123');

    expect(mockFetch).toHaveBeenCalledWith('/api/webhooks/deliveries/del%2F123/attempts', {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-token',
      },
    });
    expect(result).toEqual({ attempts });
  });

  it('returns an empty attempts list when the delivery has no attempts', async () => {
    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: true,
        status: 200,
        statusText: 'OK',
        body: { attempts: [] },
      }),
    );

    const result = await fetchDeliveryAttempts('del_empty');

    expect(result).toEqual({ attempts: [] });
  });

  it.each([
    { status: 400, statusText: 'Bad Request', error: 'invalid delivery id' },
    { status: 404, statusText: 'Not Found', error: 'delivery not found' },
    { status: 500, statusText: 'Internal Server Error', error: 'internal server error' },
  ])('throws WebhooksApiError on $status JSON error response', async ({ status, statusText, error }) => {
    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: false,
        status,
        statusText,
        body: { error },
      }),
    );

    await expect(fetchDeliveryAttempts('del_1')).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof WebhooksApiError &&
        err.status === status &&
        err.message === error
      );
    });
  });

  it('throws WebhooksApiError with plain text body when non-JSON error is returned', async () => {
    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        contentType: 'text/plain',
        body: 'upstream failure',
      }),
    );

    await expect(fetchDeliveryAttempts('del_1')).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof WebhooksApiError &&
        err.status === 500 &&
        err.message === 'upstream failure'
      );
    });
  });

  it('intercepts 401 before JSON parsing, clears tokens, redirects to login, and throws when no refresh token exists', async () => {
    const mockNavigate = vi.fn();
    setWebhooksNavigate(mockNavigate);
    vi.mocked(window.localStorage.getItem).mockImplementation((key) =>
      key === 'token' ? 'test-token' : null,
    );

    const response = createMockResponse({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      contentType: 'text/plain',
      body: 'Unauthorized',
    });
    mockFetch.mockResolvedValueOnce(response);

    await expect(fetchDeliveryAttempts('del_1')).rejects.toThrow(
      'Unauthorized - redirected to login',
    );
    expect(window.localStorage.removeItem).toHaveBeenCalledWith('token');
    expect(window.localStorage.removeItem).toHaveBeenCalledWith('refresh_token');
    expect(mockNavigate).toHaveBeenCalledWith('/login');
    expect(response.json).not.toHaveBeenCalled();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('throws when a 200 response does not return JSON content-type', async () => {
    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: true,
        status: 200,
        statusText: 'OK',
        contentType: 'text/html',
        body: '<html>oops</html>',
      }),
    );

    await expect(fetchDeliveryAttempts('del_1')).rejects.toThrow(
      'Expected JSON response but got text/html: <html>oops</html>',
    );
  });
});

describe('webhooksApi - 401 refresh, retry, and concurrency', () => {
  const mockFetch = vi.fn<typeof fetch>();
  let storage: Record<string, string>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockFetch.mockReset();
    globalThis.fetch = mockFetch;
    setWebhooksNavigate(vi.fn());

    storage = {
      token: 'expired-access-token',
      refresh_token: 'valid-refresh-token',
    };

    vi.mocked(window.localStorage.getItem).mockImplementation((key) => storage[key] ?? null);
    vi.mocked(window.localStorage.setItem).mockImplementation((key, value) => {
      storage[key] = value;
    });
    vi.mocked(window.localStorage.removeItem).mockImplementation((key) => {
      delete storage[key];
    });
  });

  it('refreshes JWT on 401 and retries webhooks request preserving method, custom headers, and body', async () => {
    mockFetch
      .mockResolvedValueOnce(
        createMockResponse({
          ok: false,
          status: 401,
          statusText: 'Unauthorized',
          contentType: 'text/plain',
          body: 'expired token',
        }),
      )
      .mockResolvedValueOnce(
        createMockResponse({
          ok: true,
          status: 200,
          statusText: 'OK',
          body: {
            access_token: 'fresh-access-token',
            refresh_token: 'fresh-refresh-token',
          },
        }),
      )
      .mockResolvedValueOnce(
        createMockResponse({
          ok: true,
          status: 202,
          statusText: 'Accepted',
          body: { id: 'dlv_1', status: 'pending', attempts: 2 },
        }),
      );

    const res = await webhooksApi.post(
      '/webhooks',
      { url: 'https://example.com/hook', subscriptions: ['bookmark.created'] },
      { headers: { 'X-Custom-Header': 'custom-val' } },
    );

    expect(res.status).toBe(202);
    expect(storage.token).toBe('fresh-access-token');
    expect(storage.refresh_token).toBe('fresh-refresh-token');
    expect(mockFetch).toHaveBeenCalledTimes(3);

    expect(mockFetch).toHaveBeenNthCalledWith(1, '/api/webhooks/webhooks', {
      method: 'POST',
      body: JSON.stringify({
        url: 'https://example.com/hook',
        subscriptions: ['bookmark.created'],
      }),
      headers: {
        'Content-Type': 'application/json',
        'X-Custom-Header': 'custom-val',
        Authorization: 'Bearer expired-access-token',
      },
    });

    expect(mockFetch).toHaveBeenNthCalledWith(2, '/api/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: 'valid-refresh-token' }),
    });

    expect(mockFetch).toHaveBeenNthCalledWith(3, '/api/webhooks/webhooks', {
      method: 'POST',
      body: JSON.stringify({
        url: 'https://example.com/hook',
        subscriptions: ['bookmark.created'],
      }),
      headers: {
        'Content-Type': 'application/json',
        'X-Custom-Header': 'custom-val',
        Authorization: 'Bearer fresh-access-token',
      },
    });
  });

  it('preserves 204 No Content and 409 Conflict responses after silent token refresh', async () => {
    mockFetch
      .mockResolvedValueOnce(
        createMockResponse({
          ok: false,
          status: 401,
          statusText: 'Unauthorized',
        }),
      )
      .mockResolvedValueOnce(
        createMockResponse({
          ok: true,
          status: 200,
          statusText: 'OK',
          body: { access_token: 'fresh-token-1' },
        }),
      )
      .mockResolvedValueOnce(
        createMockResponse({
          ok: true,
          status: 204,
          statusText: 'No Content',
          contentType: null,
        }),
      );

    const deleteRes = await webhooksApi.delete('/webhooks/wh_1');
    expect(deleteRes.status).toBe(204);

    mockFetch
      .mockResolvedValueOnce(
        createMockResponse({
          ok: false,
          status: 401,
          statusText: 'Unauthorized',
        }),
      )
      .mockResolvedValueOnce(
        createMockResponse({
          ok: true,
          status: 200,
          statusText: 'OK',
          body: { access_token: 'fresh-token-2' },
        }),
      )
      .mockResolvedValueOnce(
        createMockResponse({
          ok: false,
          status: 409,
          statusText: 'Conflict',
          body: { error: 'delivery already queued' },
        }),
      );

    await expect(resendDelivery('dlv_conflict')).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof WebhooksApiError &&
        err.status === 409 &&
        err.message === 'delivery already queued'
      );
    });
  });

  it('clears token and refresh_token and redirects to /login when refresh fails', async () => {
    const mockNavigate = vi.fn();
    setWebhooksNavigate(mockNavigate);

    mockFetch
      .mockResolvedValueOnce(
        createMockResponse({
          ok: false,
          status: 401,
          statusText: 'Unauthorized',
        }),
      )
      .mockResolvedValueOnce(
        createMockResponse({
          ok: false,
          status: 401,
          statusText: 'Unauthorized',
          body: { message: 'Invalid refresh token' },
        }),
      );

    await expect(webhooksApi.get('/webhooks')).rejects.toThrow('Token refresh failed');

    expect(window.localStorage.removeItem).toHaveBeenCalledWith('token');
    expect(window.localStorage.removeItem).toHaveBeenCalledWith('refresh_token');
    expect(storage.token).toBeUndefined();
    expect(storage.refresh_token).toBeUndefined();
    expect(mockNavigate).toHaveBeenCalledWith('/login');
  });

  it('does not loop if retry also returns 401, clearing both tokens and redirecting', async () => {
    const mockNavigate = vi.fn();
    setWebhooksNavigate(mockNavigate);

    mockFetch
      .mockResolvedValueOnce(
        createMockResponse({
          ok: false,
          status: 401,
          statusText: 'Unauthorized',
        }),
      )
      .mockResolvedValueOnce(
        createMockResponse({
          ok: true,
          status: 200,
          statusText: 'OK',
          body: { access_token: 'fresh-but-rejected-token' },
        }),
      )
      .mockResolvedValueOnce(
        createMockResponse({
          ok: false,
          status: 401,
          statusText: 'Unauthorized',
        }),
      );

    await expect(webhooksApi.get('/webhooks')).rejects.toThrow(
      'Unauthorized - redirected to login',
    );

    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(window.localStorage.removeItem).toHaveBeenCalledWith('token');
    expect(window.localStorage.removeItem).toHaveBeenCalledWith('refresh_token');
    expect(mockNavigate).toHaveBeenCalledWith('/login');
  });

  it('shares a single POST /api/auth/refresh across concurrent apiFetch and webhooksApiFetch 401s', async () => {
    let resolveRefresh!: (res: Response) => void;
    const refreshPromise = new Promise<Response>((resolve) => {
      resolveRefresh = resolve;
    });

    mockFetch.mockImplementation((input, init) => {
      const url = String(input);
      const authHeader = (init?.headers as Record<string, string> | undefined)?.Authorization;

      if (url === '/api/auth/refresh') {
        return refreshPromise;
      }

      if (authHeader === 'Bearer expired-access-token') {
        return Promise.resolve(
          createMockResponse({
            ok: false,
            status: 401,
            statusText: 'Unauthorized',
          }),
        );
      }

      if (url === '/api/bookmarks' && authHeader === 'Bearer shared-fresh-token') {
        return Promise.resolve(
          createMockResponse({
            ok: true,
            status: 200,
            statusText: 'OK',
            body: { items: ['b1'] },
          }),
        );
      }

      if (url === '/api/webhooks/webhooks' && authHeader === 'Bearer shared-fresh-token') {
        return Promise.resolve(
          createMockResponse({
            ok: true,
            status: 200,
            statusText: 'OK',
            body: [{ id: 'wh_1' }],
          }),
        );
      }

      return Promise.reject(new Error(`Unexpected fetch call: ${url} (${authHeader})`));
    });

    const apiReq = api.get('/api/bookmarks');
    const webhooksReq = webhooksApi.get('/webhooks');

    await vi.waitFor(() => {
      const refreshCalls = mockFetch.mock.calls.filter(([url]) => url === '/api/auth/refresh');
      expect(refreshCalls).toHaveLength(1);
    });

    resolveRefresh(
      createMockResponse({
        ok: true,
        status: 200,
        statusText: 'OK',
        body: { access_token: 'shared-fresh-token' },
      }),
    );

    const [apiRes, webhooksRes] = await Promise.all([apiReq, webhooksReq]);

    expect(apiRes.status).toBe(200);
    expect(webhooksRes.status).toBe(200);
    expect(await apiRes.json()).toEqual({ items: ['b1'] });
    expect(await webhooksRes.json()).toEqual([{ id: 'wh_1' }]);

    const refreshCalls = mockFetch.mock.calls.filter(([url]) => url === '/api/auth/refresh');
    expect(refreshCalls).toHaveLength(1);
  });
});
