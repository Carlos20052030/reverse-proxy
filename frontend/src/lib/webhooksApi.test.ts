import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  fetchDeliveryAttempts,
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

  it('intercepts 401 before JSON parsing, clears token, redirects to login, and throws', async () => {
    const mockNavigate = vi.fn();
    setWebhooksNavigate(mockNavigate);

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
    expect(mockNavigate).toHaveBeenCalledWith('/login');
    expect(response.json).not.toHaveBeenCalled();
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
