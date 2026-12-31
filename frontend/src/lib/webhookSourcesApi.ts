import { fetchWithAuthRefresh, safeJson } from './api';

const WEBHOOK_SOURCES_BASE_URL = '/api/webhook-sources';

export interface WebhookSource {
  id: string;
  source_id: string;
  name: string;
  ingest_path: string;
  has_secret: boolean;
  secret_updated_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SetWebhookSourceSecretResponse {
  secret: string;
  has_secret: boolean;
  secret_updated_at: string;
}

interface ListWebhookSourcesResponse {
  sources?: WebhookSource[] | null;
}

export class WebhookSourcesApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'WebhookSourcesApiError';
    this.status = status;
    this.code = code;
  }
}

async function parseApiError(response: Response): Promise<WebhookSourcesApiError> {
  const fallback = `Error ${response.status}: ${response.statusText}`;
  const contentType = response.headers.get('content-type') ?? '';

  if (contentType.includes('application/json')) {
    try {
      const data: unknown = await response.json();
      if (typeof data === 'object' && data !== null) {
        const errorField =
          'error' in data && typeof data.error === 'string' && data.error.trim()
            ? data.error.trim()
            : '';
        const messageField =
          'message' in data && typeof data.message === 'string' && data.message.trim()
            ? data.message.trim()
            : '';
        return new WebhookSourcesApiError(
          response.status,
          errorField,
          messageField || errorField || fallback,
        );
      }
    } catch {
      return new WebhookSourcesApiError(response.status, '', fallback);
    }
    return new WebhookSourcesApiError(response.status, '', fallback);
  }

  try {
    const text = (await response.text()).trim();
    return new WebhookSourcesApiError(
      response.status,
      '',
      text ? text.slice(0, 200) : fallback,
    );
  } catch {
    return new WebhookSourcesApiError(response.status, '', fallback);
  }
}

export async function listWebhookSources(): Promise<WebhookSource[]> {
  const res = await fetchWithAuthRefresh(WEBHOOK_SOURCES_BASE_URL, {
    method: 'GET',
  });
  if (!res.ok) {
    throw await parseApiError(res);
  }
  const data = await safeJson<ListWebhookSourcesResponse>(res);
  return data.sources ?? [];
}

export async function createWebhookSource(name: string): Promise<WebhookSource> {
  const res = await fetchWithAuthRefresh(WEBHOOK_SOURCES_BASE_URL, {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
  if (!res.ok) {
    throw await parseApiError(res);
  }
  return safeJson<WebhookSource>(res);
}

export async function updateWebhookSourceName(
  id: string,
  name: string,
): Promise<WebhookSource> {
  const res = await fetchWithAuthRefresh(
    `${WEBHOOK_SOURCES_BASE_URL}/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    },
  );
  if (!res.ok) {
    throw await parseApiError(res);
  }
  return safeJson<WebhookSource>(res);
}

export async function deleteWebhookSource(id: string): Promise<void> {
  const res = await fetchWithAuthRefresh(
    `${WEBHOOK_SOURCES_BASE_URL}/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    },
  );
  if (!res.ok) {
    throw await parseApiError(res);
  }
}

export async function setWebhookSourceSecret(
  id: string,
): Promise<SetWebhookSourceSecretResponse> {
  const res = await fetchWithAuthRefresh(
    `${WEBHOOK_SOURCES_BASE_URL}/${encodeURIComponent(id)}/secret`,
    {
      method: 'POST',
    },
  );
  if (!res.ok) {
    throw await parseApiError(res);
  }
  return safeJson<SetWebhookSourceSecretResponse>(res);
}

export async function deleteWebhookSourceSecret(id: string): Promise<void> {
  const res = await fetchWithAuthRefresh(
    `${WEBHOOK_SOURCES_BASE_URL}/${encodeURIComponent(id)}/secret`,
    {
      method: 'DELETE',
    },
  );
  if (!res.ok) {
    throw await parseApiError(res);
  }
}

export function buildIngestUrl(
  ingestPath: string,
  origin = window.location.origin,
): string {
  const normalizedOrigin = origin.replace(/\/+$/, '');
  const normalizedPath = ingestPath.startsWith('/') ? ingestPath : `/${ingestPath}`;
  return `${normalizedOrigin}${normalizedPath}`;
}
