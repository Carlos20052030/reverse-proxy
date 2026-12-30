import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import WebhookSources from './WebhookSources';
import { buildIngestUrl, type WebhookSource } from '../lib/webhookSourcesApi';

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

const mockSources: WebhookSource[] = [
  {
    id: 'ws_1',
    source_id: 'src_stripe_01',
    name: 'Stripe Produção',
    ingest_path: '/in/src_stripe_01',
    created_at: '2026-12-20T12:30:00Z',
    updated_at: '2026-12-20T12:30:00Z',
  },
  {
    id: 'ws_2',
    source_id: 'src_github_02',
    name: 'GitHub Eventos',
    ingest_path: '/in/src_github_02',
    created_at: '2026-12-21T15:45:00Z',
    updated_at: '2026-12-21T15:45:00Z',
  },
];

const renderPage = () =>
  render(
    <BrowserRouter>
      <WebhookSources />
    </BrowserRouter>,
  );

describe('WebhookSources Page', () => {
  const mockFetch = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.clearAllMocks();
    mockFetch.mockReset();
    globalThis.fetch = mockFetch;
    vi.mocked(window.localStorage.getItem).mockImplementation((key) =>
      key === 'token' ? 'mock-token' : null,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows loading state initially and empty state when sources list is empty', async () => {
    let resolveList!: (res: Response) => void;
    mockFetch.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveList = resolve;
        }),
    );

    renderPage();

    expect(screen.getByText(/Carregando fontes de webhook/i)).toBeInTheDocument();

    resolveList(
      createMockResponse({
        ok: true,
        status: 200,
        statusText: 'OK',
        body: { sources: [] },
      }),
    );

    await waitFor(() => {
      expect(screen.queryByText(/Carregando fontes de webhook/i)).not.toBeInTheDocument();
    });

    expect(screen.getByText(/Nenhuma fonte de webhook cadastrada/i)).toBeInTheDocument();
  });

  it('renders listed sources with full ingest URL and source_id', async () => {
    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: true,
        status: 200,
        statusText: 'OK',
        body: { sources: mockSources },
      }),
    );

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Stripe Produção')).toBeInTheDocument();
    });

    expect(screen.getByText('GitHub Eventos')).toBeInTheDocument();
    expect(screen.getByText(buildIngestUrl('/in/src_stripe_01'))).toBeInTheDocument();
    expect(screen.getByText(buildIngestUrl('/in/src_github_02'))).toBeInTheDocument();
    expect(screen.getByText('src_stripe_01')).toBeInTheDocument();
    expect(screen.getByText('src_github_02')).toBeInTheDocument();
  });

  it('creates a valid source, updates the list, and displays the green URL banner with copy and dismiss', async () => {
    const user = userEvent.setup();
    const writeTextSpy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);

    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: true,
        status: 200,
        statusText: 'OK',
        body: { sources: [mockSources[0]] },
      }),
    );

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Stripe Produção')).toBeInTheDocument();
    });

    const created: WebhookSource = {
      id: 'ws_new',
      source_id: 'src_shopify_99',
      name: 'Shopify Loja',
      ingest_path: '/in/src_shopify_99',
      created_at: '2026-12-25T10:00:00Z',
      updated_at: '2026-12-25T10:00:00Z',
    };

    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: true,
        status: 201,
        statusText: 'Created',
        body: created,
      }),
    );

    const input = screen.getByLabelText(/Nome da fonte/i);
    await user.type(input, '  Shopify Loja  ');
    await user.click(screen.getByRole('button', { name: /Criar Fonte/i }));

    await waitFor(() => {
      expect(screen.getByRole('status', { name: /Fonte de webhook criada/i })).toBeInTheDocument();
    });

    const expectedUrl = buildIngestUrl('/in/src_shopify_99');
    const banner = screen.getByRole('status', { name: /Fonte de webhook criada/i });
    expect(within(banner).getByText(expectedUrl)).toBeInTheDocument();

    // Verify trimmed name was sent
    expect(mockFetch).toHaveBeenNthCalledWith(2, '/api/webhook-sources', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer mock-token',
      },
      body: JSON.stringify({ name: 'Shopify Loja' }),
    });

    // Verify list updated and input cleared
    const table = screen.getByRole('table');
    expect(within(table).getByText('Shopify Loja')).toBeInTheDocument();
    expect(input).toHaveValue('');

    // Copy from banner
    await user.click(within(banner).getByRole('button', { name: 'Copiar' }));
    expect(writeTextSpy).toHaveBeenCalledWith(expectedUrl);
    expect(within(banner).getByRole('button', { name: 'Copiado!' })).toBeInTheDocument();

    // Dismiss banner
    await user.click(within(banner).getByRole('button', { name: 'Dispensar' }));
    expect(screen.queryByRole('status', { name: /Fonte de webhook criada/i })).not.toBeInTheDocument();
  });

  it('validates empty name and names exceeding 100 Unicode characters (accents and emojis)', async () => {
    const user = userEvent.setup();

    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: true,
        status: 200,
        statusText: 'OK',
        body: { sources: [] },
      }),
    );

    renderPage();

    await waitFor(() => {
      expect(screen.getByText(/Nenhuma fonte de webhook cadastrada/i)).toBeInTheDocument();
    });

    const input = screen.getByLabelText(/Nome da fonte/i);
    const submitButton = screen.getByRole('button', { name: /Criar Fonte/i });

    // Empty / whitespace only
    await user.type(input, '    ');
    await user.click(submitButton);
    expect(screen.getByRole('alert')).toHaveTextContent(/obrigatório|informe um nome/i);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // 101 accented characters -> rejected
    await user.clear(input);
    await user.type(input, 'á'.repeat(101));
    await user.click(submitButton);
    expect(screen.getByRole('alert')).toHaveTextContent(/100 caracteres/i);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // 101 emojis -> rejected
    await user.clear(input);
    await user.type(input, '🚀'.repeat(101));
    await user.click(submitButton);
    expect(screen.getByRole('alert')).toHaveTextContent(/100 caracteres/i);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // Exactly 100 emojis (UTF-16 length = 200, code point length = 100) -> accepted
    const hundredEmojis = '🚀'.repeat(100);
    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: true,
        status: 201,
        statusText: 'Created',
        body: {
          id: 'ws_emoji',
          source_id: 'src_emoji',
          name: hundredEmojis,
          ingest_path: '/in/src_emoji',
          created_at: '2026-12-25T10:00:00Z',
          updated_at: '2026-12-25T10:00:00Z',
        },
      }),
    );

    await user.clear(input);
    await user.type(input, hundredEmojis);
    await user.click(submitButton);

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });

  it('shows plan limit message with link to /billing on 403 plan_limit_reached', async () => {
    const user = userEvent.setup();

    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: true,
        status: 200,
        statusText: 'OK',
        body: { sources: mockSources },
      }),
    );

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Stripe Produção')).toBeInTheDocument();
    });

    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: false,
        status: 403,
        statusText: 'Forbidden',
        body: {
          error: 'plan_limit_reached',
          message: 'Plan limit reached for webhook sources',
        },
      }),
    );

    await user.type(screen.getByLabelText(/Nome da fonte/i), 'Fonte Extra');
    await user.click(screen.getByRole('button', { name: /Criar Fonte/i }));

    await waitFor(() => {
      expect(screen.getByText(/limite.*plano/i)).toBeInTheDocument();
    });

    const billingLink = screen.getByRole('link', { name: /upgrade/i });
    expect(billingLink).toHaveAttribute('href', '/billing');
  });

  it('supports inline rename: cancel, error keeping typed text, and successful PATCH', async () => {
    const user = userEvent.setup();

    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: true,
        status: 200,
        statusText: 'OK',
        body: { sources: mockSources },
      }),
    );

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Stripe Produção')).toBeInTheDocument();
    });

    const stripeRow = screen.getByText('Stripe Produção').closest('tr')!;

    // Open inline edit and cancel
    await user.click(within(stripeRow).getByRole('button', { name: 'Renomear' }));
    const editInput = within(stripeRow).getByLabelText(/Novo nome da fonte/i);
    expect(editInput).toHaveValue('Stripe Produção');

    await user.clear(editInput);
    await user.type(editInput, 'Cancelado');
    await user.click(within(stripeRow).getByRole('button', { name: 'Cancelar' }));

    expect(within(stripeRow).queryByLabelText(/Novo nome da fonte/i)).not.toBeInTheDocument();
    expect(screen.getByText('Stripe Produção')).toBeInTheDocument();
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // Open inline edit and trigger PATCH error -> keeps typed text and shows feedback
    await user.click(within(stripeRow).getByRole('button', { name: 'Renomear' }));
    const editInput2 = within(stripeRow).getByLabelText(/Novo nome da fonte/i);
    await user.clear(editInput2);
    await user.type(editInput2, 'Stripe Novo');

    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        body: { error: 'internal_error', message: 'Falha ao atualizar nome' },
      }),
    );

    await user.click(within(stripeRow).getByRole('button', { name: 'Salvar' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Falha ao atualizar nome');
    });
    expect(within(stripeRow).getByLabelText(/Novo nome da fonte/i)).toHaveValue('Stripe Novo');

    // Retry PATCH and succeed
    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: true,
        status: 200,
        statusText: 'OK',
        body: {
          ...mockSources[0],
          name: 'Stripe Novo',
          updated_at: '2026-12-26T00:00:00Z',
        },
      }),
    );

    await user.click(within(stripeRow).getByRole('button', { name: 'Salvar' }));

    await waitFor(() => {
      expect(screen.getByText('Stripe Novo')).toBeInTheDocument();
    });

    expect(mockFetch).toHaveBeenLastCalledWith('/api/webhook-sources/ws_1', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer mock-token',
      },
      body: JSON.stringify({ name: 'Stripe Novo' }),
    });
  });

  it('handles delete via ConfirmModal: cancel skips API and confirm calls DELETE and removes item', async () => {
    const user = userEvent.setup();

    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: true,
        status: 200,
        statusText: 'OK',
        body: { sources: mockSources },
      }),
    );

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Stripe Produção')).toBeInTheDocument();
    });

    const stripeRow = screen.getByText('Stripe Produção').closest('tr')!;
    await user.click(within(stripeRow).getByRole('button', { name: 'Excluir' }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/\/in\/src_stripe_01/)).toBeInTheDocument();
    expect(within(dialog).getByText(/404/)).toBeInTheDocument();

    // Cancel does not call DELETE
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // Reopen and confirm delete
    await user.click(within(stripeRow).getByRole('button', { name: 'Excluir' }));
    const confirmDialog = screen.getByRole('dialog');

    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: true,
        status: 204,
        statusText: 'No Content',
        contentType: null,
      }),
    );

    await user.click(within(confirmDialog).getByRole('button', { name: 'Excluir' }));

    await waitFor(() => {
      expect(screen.queryByText('Stripe Produção')).not.toBeInTheDocument();
    });
    expect(screen.getByText('GitHub Eventos')).toBeInTheDocument();

    expect(mockFetch).toHaveBeenLastCalledWith('/api/webhook-sources/ws_1', {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer mock-token',
      },
    });
  });

  it('copies ingest URL per row (Copiar -> Copiado!) and handles clipboard failure gracefully', async () => {
    const user = userEvent.setup();
    const writeTextSpy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValueOnce(undefined);

    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: true,
        status: 200,
        statusText: 'OK',
        body: { sources: mockSources },
      }),
    );

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Stripe Produção')).toBeInTheDocument();
    });

    const stripeRow = screen.getByText('Stripe Produção').closest('tr')!;
    const githubRow = screen.getByText('GitHub Eventos').closest('tr')!;

    await user.click(within(stripeRow).getByRole('button', { name: 'Copiar' }));

    expect(writeTextSpy).toHaveBeenCalledWith(buildIngestUrl('/in/src_stripe_01'));
    expect(within(stripeRow).getByRole('button', { name: 'Copiado!' })).toBeInTheDocument();

    // Now simulate clipboard failure on second row
    writeTextSpy.mockRejectedValueOnce(new Error('Clipboard blocked'));
    await user.click(within(githubRow).getByRole('button', { name: 'Copiar' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Não foi possível copiar/i);
    });
    expect(within(githubRow).getByRole('button', { name: 'Copiar' })).toBeInTheDocument();
  });

  it('silences isAuthRedirectError without rendering an error alert', async () => {
    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        contentType: 'application/json',
        body: { error: 'unauthorized' },
      }),
    );

    renderPage();

    await waitFor(() => {
      expect(screen.queryByText(/Carregando fontes de webhook/i)).not.toBeInTheDocument();
    });

    expect(window.localStorage.removeItem).toHaveBeenCalledWith('token');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows error banner when initial load fails', async () => {
    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        body: { error: 'internal_error', message: 'Erro interno ao buscar fontes' },
      }),
    );

    renderPage();

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Erro interno ao buscar fontes');
    });
  });

  it('disables submit button while create request is in flight', async () => {
    const user = userEvent.setup();

    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: true,
        status: 200,
        statusText: 'OK',
        body: { sources: [] },
      }),
    );

    renderPage();

    await waitFor(() => {
      expect(screen.getByText(/Nenhuma fonte de webhook cadastrada/i)).toBeInTheDocument();
    });

    let resolveCreate!: (res: Response) => void;
    mockFetch.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveCreate = resolve;
        }),
    );

    await user.type(screen.getByLabelText(/Nome da fonte/i), 'Pagamentos');
    await user.click(screen.getByRole('button', { name: /Criar Fonte/i }));

    const creatingButton = screen.getByRole('button', { name: /Criando/i });
    expect(creatingButton).toBeDisabled();

    resolveCreate(
      createMockResponse({
        ok: true,
        status: 201,
        statusText: 'Created',
        body: {
          id: 'ws_pay',
          source_id: 'src_pay',
          name: 'Pagamentos',
          ingest_path: '/in/src_pay',
          created_at: '2026-12-25T10:00:00Z',
          updated_at: '2026-12-25T10:00:00Z',
        },
      }),
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Criar Fonte/i })).toBeEnabled();
    });
  });

  it('shows error toast and preserves item when delete fails', async () => {
    const user = userEvent.setup();

    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: true,
        status: 200,
        statusText: 'OK',
        body: { sources: mockSources },
      }),
    );

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Stripe Produção')).toBeInTheDocument();
    });

    const stripeRow = screen.getByText('Stripe Produção').closest('tr')!;
    await user.click(within(stripeRow).getByRole('button', { name: 'Excluir' }));

    mockFetch.mockResolvedValueOnce(
      createMockResponse({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        body: { error: 'delete_failed', message: 'Falha ao remover fonte' },
      }),
    );

    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Excluir' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Falha ao remover fonte');
    });
    expect(screen.getByText('Stripe Produção')).toBeInTheDocument();
  });
});
