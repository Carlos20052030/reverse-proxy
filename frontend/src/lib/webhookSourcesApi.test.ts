import { describe, it, expect, vi, beforeEach } from 'vitest';
import { setNavigate } from './api';
import {
  buildIngestUrl,
  createWebhookSource,
  deleteWebhookSource,
  deleteWebhookSourceSecret,
  listWebhookSources,
  setWebhookSourceSecret,
  updateWebhookSourceName,
  WebhookSourcesApiError,
  type SetWebhookSourceSecretResponse,
  type WebhookSource,
} from './webhookSourcesApi';

function createMockResponse({
  ok,
  status,
  statusText = '',
  contentType = 'application/json',
  body,
  jsonRejects = false,
}: {
  ok: boolean;
  status: number;
  statusText?: string;
  contentType?: string | null;
  body?: unknown;
  jsonRejects?: boolean;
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
    json: jsonRejects
      ? vi.fn().mockRejectedValue(new SyntaxError('Unexpected end of JSON input'))
      : vi.fn().mockResolvedValue(body),
    text: vi
      .fn()
      .mockResolvedValue(
        typeof body === 'string' ? body : body !== undefined ? JSON.stringify(body) : '',
      ),
  } as unknown as Response;
}

const sampleSource: WebhookSource = {
  id: 'ws_1',
  source_id: 'src_abc123',
  name: 'Stripe Produção',
  ingest_path: '/in/src_abc123',
  has_secret: false,
  secret_updated_at: null,
  created_at: '2026-12-20T12:00:00Z',
  updated_at: '2026-12-20T12:00:00Z',
};

describe('webhookSourcesApi', () => {
  const mockFetch = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.clearAllMocks();
    mockFetch.mockReset();
    globalThis.fetch = mockFetch;
    setNavigate(vi.fn());
    vi.mocked(window.localStorage.getItem).mockReturnValue('test-token');
  });

  describe('listWebhookSources', () => {
    it('returns the list of webhook sources from GET /api/webhook-sources', async () => {
      mockFetch.mockResolvedValueOnce(
        createMockResponse({
          ok: true,
          status: 200,
          statusText: 'OK',
          body: { sources: [sampleSource] },
        }),
      );

      const result = await listWebhookSources();

      expect(mockFetch).toHaveBeenCalledWith('/api/webhook-sources', {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-token',
        },
      });
      expect(result).toEqual([sampleSource]);
    });

    it('returns an empty array when sources is empty or omitted', async () => {
      mockFetch.mockResolvedValueOnce(
        createMockResponse({
          ok: true,
          status: 200,
          statusText: 'OK',
          body: { sources: [] },
        }),
      );

      expect(await listWebhookSources()).toEqual([]);

      mockFetch.mockResolvedValueOnce(
        createMockResponse({
          ok: true,
          status: 200,
          statusText: 'OK',
          body: {},
        }),
      );

      expect(await listWebhookSources()).toEqual([]);
    });
  });

  describe('createWebhookSource', () => {
    it('sends POST /api/webhook-sources with { name } and returns created source', async () => {
      mockFetch.mockResolvedValueOnce(
        createMockResponse({
          ok: true,
          status: 201,
          statusText: 'Created',
          body: sampleSource,
        }),
      );

      const result = await createWebhookSource('Stripe Produção');

      expect(mockFetch).toHaveBeenCalledWith('/api/webhook-sources', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-token',
        },
        body: JSON.stringify({ name: 'Stripe Produção' }),
      });
      expect(result).toEqual(sampleSource);
    });
  });

  describe('updateWebhookSourceName', () => {
    it('sends PATCH /api/webhook-sources/{id} with URL-encoded id and { name }', async () => {
      const updated = { ...sampleSource, id: 'ws/123', name: 'Stripe Staging' };
      mockFetch.mockResolvedValueOnce(
        createMockResponse({
          ok: true,
          status: 200,
          statusText: 'OK',
          body: updated,
        }),
      );

      const result = await updateWebhookSourceName('ws/123', 'Stripe Staging');

      expect(mockFetch).toHaveBeenCalledWith('/api/webhook-sources/ws%2F123', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-token',
        },
        body: JSON.stringify({ name: 'Stripe Staging' }),
      });
      expect(result).toEqual(updated);
    });
  });

  describe('deleteWebhookSource', () => {
    it('sends DELETE /api/webhook-sources/{id} with URL-encoded id and handles 204 No Content without parsing JSON', async () => {
      const response = createMockResponse({
        ok: true,
        status: 204,
        statusText: 'No Content',
        contentType: null,
      });
      mockFetch.mockResolvedValueOnce(response);

      await expect(deleteWebhookSource('ws/123')).resolves.toBeUndefined();

      expect(mockFetch).toHaveBeenCalledWith('/api/webhook-sources/ws%2F123', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-token',
        },
      });
      expect(response.json).not.toHaveBeenCalled();
    });
  });

  describe('setWebhookSourceSecret', () => {
    it('sends POST /api/webhook-sources/{id}/secret with URL-encoded id and returns secret payload', async () => {
      const secretResponse: SetWebhookSourceSecretResponse = {
        secret: 'whsec_0123456789abcdef',
        has_secret: true,
        secret_updated_at: '2026-12-28T14:30:00Z',
      };
      mockFetch.mockResolvedValueOnce(
        createMockResponse({
          ok: true,
          status: 200,
          statusText: 'OK',
          body: secretResponse,
        }),
      );

      const result = await setWebhookSourceSecret('ws/123');

      expect(mockFetch).toHaveBeenCalledWith('/api/webhook-sources/ws%2F123/secret', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-token',
        },
      });
      expect(result).toEqual(secretResponse);
    });

    it('throws WebhookSourcesApiError on 503 signing_unavailable', async () => {
      mockFetch.mockResolvedValueOnce(
        createMockResponse({
          ok: false,
          status: 503,
          statusText: 'Service Unavailable',
          body: {
            error: 'signing_unavailable',
            message: 'Webhook signing is not configured on the server',
          },
        }),
      );

      await expect(setWebhookSourceSecret('ws_1')).rejects.toSatisfy((err: unknown) => {
        return (
          err instanceof WebhookSourcesApiError &&
          err.status === 503 &&
          err.code === 'signing_unavailable' &&
          err.message === 'Webhook signing is not configured on the server'
        );
      });
    });
  });

  describe('deleteWebhookSourceSecret', () => {
    it('sends DELETE /api/webhook-sources/{id}/secret with URL-encoded id and handles 204 No Content without parsing JSON', async () => {
      const response = createMockResponse({
        ok: true,
        status: 204,
        statusText: 'No Content',
        contentType: null,
      });
      mockFetch.mockResolvedValueOnce(response);

      await expect(deleteWebhookSourceSecret('ws/123')).resolves.toBeUndefined();

      expect(mockFetch).toHaveBeenCalledWith('/api/webhook-sources/ws%2F123/secret', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-token',
        },
      });
      expect(response.json).not.toHaveBeenCalled();
    });

    it('throws WebhookSourcesApiError on failure', async () => {
      mockFetch.mockResolvedValueOnce(
        createMockResponse({
          ok: false,
          status: 503,
          statusText: 'Service Unavailable',
          body: {
            error: 'signing_unavailable',
            message: 'Signing disabled',
          },
        }),
      );

      await expect(deleteWebhookSourceSecret('ws_1')).rejects.toSatisfy((err: unknown) => {
        return (
          err instanceof WebhookSourcesApiError &&
          err.status === 503 &&
          err.code === 'signing_unavailable' &&
          err.message === 'Signing disabled'
        );
      });
    });
  });

  describe('error parsing', () => {
    it('parses JSON error with both error code and message', async () => {
      mockFetch.mockResolvedValueOnce(
        createMockResponse({
          ok: false,
          status: 403,
          statusText: 'Forbidden',
          body: {
            error: 'plan_limit_reached',
            message: 'Você atingiu o limite de fontes do plano Free.',
          },
        }),
      );

      await expect(createWebhookSource('Nova Fonte')).rejects.toSatisfy((err: unknown) => {
        return (
          err instanceof WebhookSourcesApiError &&
          err.status === 403 &&
          err.code === 'plan_limit_reached' &&
          err.message === 'Você atingiu o limite de fontes do plano Free.'
        );
      });
    });

    it('parses JSON error with only error field', async () => {
      mockFetch.mockResolvedValueOnce(
        createMockResponse({
          ok: false,
          status: 404,
          statusText: 'Not Found',
          body: { error: 'source_not_found' },
        }),
      );

      await expect(deleteWebhookSource('ws_missing')).rejects.toSatisfy((err: unknown) => {
        return (
          err instanceof WebhookSourcesApiError &&
          err.status === 404 &&
          err.code === 'source_not_found' &&
          err.message === 'source_not_found'
        );
      });
    });

    it('parses non-JSON plain text error truncated to 200 characters', async () => {
      const longText = `upstream failure: ${'x'.repeat(250)}`;
      mockFetch.mockResolvedValueOnce(
        createMockResponse({
          ok: false,
          status: 502,
          statusText: 'Bad Gateway',
          contentType: 'text/plain',
          body: longText,
        }),
      );

      await expect(listWebhookSources()).rejects.toSatisfy((err: unknown) => {
        return (
          err instanceof WebhookSourcesApiError &&
          err.status === 502 &&
          err.code === '' &&
          err.message.length === 200 &&
          err.message === longText.slice(0, 200)
        );
      });
    });

    it('falls back to HTTP status text when response body is empty or invalid JSON', async () => {
      mockFetch.mockResolvedValueOnce(
        createMockResponse({
          ok: false,
          status: 503,
          statusText: 'Service Unavailable',
          contentType: 'text/plain',
          body: '   ',
        }),
      );

      await expect(listWebhookSources()).rejects.toSatisfy((err: unknown) => {
        return (
          err instanceof WebhookSourcesApiError &&
          err.status === 503 &&
          err.code === '' &&
          err.message === 'Error 503: Service Unavailable'
        );
      });

      mockFetch.mockResolvedValueOnce(
        createMockResponse({
          ok: false,
          status: 500,
          statusText: 'Internal Server Error',
          contentType: 'application/json',
          jsonRejects: true,
        }),
      );

      await expect(updateWebhookSourceName('ws_1', 'Novo')).rejects.toSatisfy((err: unknown) => {
        return (
          err instanceof WebhookSourcesApiError &&
          err.status === 500 &&
          err.code === '' &&
          err.message === 'Error 500: Internal Server Error'
        );
      });
    });
  });

  describe('buildIngestUrl', () => {
    it('joins origin and ingestPath removing duplicate trailing slashes and ensuring leading slash', () => {
      expect(buildIngestUrl('/in/src_123', 'https://api.nuntix.dev')).toBe(
        'https://api.nuntix.dev/in/src_123',
      );
      expect(buildIngestUrl('/in/src_123', 'https://api.nuntix.dev/')).toBe(
        'https://api.nuntix.dev/in/src_123',
      );
      expect(buildIngestUrl('/in/src_123', 'https://api.nuntix.dev///')).toBe(
        'https://api.nuntix.dev/in/src_123',
      );
      expect(buildIngestUrl('in/src_123', 'https://api.nuntix.dev/')).toBe(
        'https://api.nuntix.dev/in/src_123',
      );
    });

    it('defaults to window.location.origin when origin is omitted', () => {
      const expectedOrigin = window.location.origin.replace(/\/+$/, '');
      expect(buildIngestUrl('/in/src_default')).toBe(`${expectedOrigin}/in/src_default`);
    });
  });
});
