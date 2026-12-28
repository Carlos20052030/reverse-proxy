import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router-dom';
import { vi } from 'vitest';
import Webhooks from './Webhooks';
import type { Delivery, DeliveryAttempt } from '../lib/webhooksApi';

// Mock localStorage
const mockLocalStorage = {
    getItem: vi.fn(),
    setItem: vi.fn(),
    removeItem: vi.fn(),
    clear: vi.fn(),
};

Object.defineProperty(window, 'localStorage', {
    value: mockLocalStorage,
    writable: true,
});

// Mock fetch
global.fetch = vi.fn();

// Reset fetch mock after each test for proper test isolation
afterEach(() => {
    vi.resetAllMocks();
    global.fetch = vi.fn();
});

const mockWebhooks = [
    {
        id: 'wh_1',
        url: 'https://api.example.com/webhooks/github',
        subscriptions: ['bookmark.created', 'pull_request'],
        secret: 'whsec_abc123...',
        status: 'active',
        created_at: '2024-01-15T10:30:00Z',
        updated_at: '2024-01-15T10:30:00Z',
        last_delivery_status: 'succeeded',
    },
    {
        id: 'wh_2',
        url: 'https://staging.example.com/hooks/deploy',
        subscriptions: ['deployment', 'release'],
        secret: 'whsec_xyz789...',
        status: 'active',
        created_at: '2024-02-20T14:45:00Z',
        updated_at: '2024-02-20T14:45:00Z',
        last_delivery_status: 'pending',
    },
    {
        id: 'wh_3',
        url: 'https://legacy.example.com/old-webhook',
        subscriptions: ['bookmark.created'],
        secret: 'whsec_legacy...',
        status: 'inactive',
        created_at: '2023-11-10T09:15:00Z',
        updated_at: '2024-01-05T16:20:00Z',
        last_delivery_status: null,
    },
];

const renderWithRouter = () => {
    mockLocalStorage.getItem.mockReturnValue('mock-token');
    return render(
        <BrowserRouter>
            <Webhooks />
        </BrowserRouter>
    );
};

const mockFetchSuccess = (data: any, ok = true) => {
    (global.fetch as any).mockResolvedValueOnce({
        ok,
        status: 200,
        statusText: 'OK',
        headers: {
            get: (name: string) => {
                if (name.toLowerCase() === 'content-type') {
                    return 'application/json';
                }
                return null;
            },
        },
        json: () => Promise.resolve(data),
        text: () => Promise.resolve(JSON.stringify(data)),
    });
};

const mockFetchError = (status = 500, message = 'Failed', isJson = true) => {
    const statusTexts: Record<number, string> = {
        400: 'Bad Request',
        401: 'Unauthorized',
        403: 'Forbidden',
        404: 'Not Found',
        500: 'Internal Server Error',
        502: 'Bad Gateway',
        503: 'Service Unavailable',
    };
    const responseBody = isJson ? { message } : statusTexts[status] || 'Internal Server Error';
    (global.fetch as any).mockResolvedValueOnce({
        ok: false,
        status,
        statusText: statusTexts[status] || 'Internal Server Error',
        headers: {
            get: (name: string) => {
                if (name.toLowerCase() === 'content-type') {
                    return isJson ? 'application/json' : 'text/plain';
                }
                return null;
            },
        },
        json: isJson ? () => Promise.resolve(responseBody) : () => Promise.reject(new Error('Not JSON')),
        text: () => Promise.resolve(typeof responseBody === 'string' ? responseBody : JSON.stringify(responseBody)),
    });
};

const mockFetch401 = () => {
    (global.fetch as any).mockResolvedValueOnce({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        headers: {
            get: (name: string) => {
                if (name.toLowerCase() === 'content-type') {
                    return 'application/json';
                }
                return null;
            },
        },
        json: () => Promise.resolve({ message: 'Unauthorized' }),
        text: () => Promise.resolve('Unauthorized'),
    });
};

describe('Webhooks Page - Loading & Display', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockLocalStorage.getItem.mockReturnValue('mock-token');
    });

    it('renders the page content', () => {
        mockFetchSuccess(mockWebhooks);
        renderWithRouter();

        // Webhooks page content (navigation is in Layout component)
        expect(screen.getByText('Novo Webhook')).toBeInTheDocument();
    });

    it('shows loading state initially', () => {
        // Don't resolve the fetch immediately
        (global.fetch as any).mockImplementation(() => new Promise(() => {}));
        renderWithRouter();

        expect(screen.getByText('Carregando webhooks...')).toBeInTheDocument();
    });

    it('displays webhooks in table after loading', async () => {
        mockFetchSuccess(mockWebhooks);
        renderWithRouter();

        await waitFor(() => {
            expect(screen.queryByText('Carregando webhooks...')).not.toBeInTheDocument();
        });

        expect(screen.getByText('https://api.example.com/webhooks/github')).toBeInTheDocument();
        expect(screen.getByText('https://staging.example.com/hooks/deploy')).toBeInTheDocument();
        expect(screen.getByText('https://legacy.example.com/old-webhook')).toBeInTheDocument();
    });

    it('displays webhook events as badges', async () => {
        mockFetchSuccess(mockWebhooks);
        renderWithRouter();

        await waitFor(() => {
            expect(screen.queryByText('Carregando webhooks...')).not.toBeInTheDocument();
        });

        // "push" appears in two webhooks (wh_1 and wh_3)
        const pushBadges = screen.getAllByText('bookmark.created');
        expect(pushBadges.length).toBe(2);
        expect(screen.getByText('pull_request')).toBeInTheDocument();
        expect(screen.getByText('deployment')).toBeInTheDocument();
        expect(screen.getByText('release')).toBeInTheDocument();
    });

    it('displays last delivery status badges correctly', async () => {
        mockFetchSuccess(mockWebhooks);
        renderWithRouter();

        await waitFor(() => {
            expect(screen.queryByText('Carregando webhooks...')).not.toBeInTheDocument();
        });

        // wh_1 has last_delivery_status: 'succeeded' (green)
        expect(screen.getByText('succeeded')).toBeInTheDocument();
        // wh_2 has last_delivery_status: 'pending' (yellow)
        expect(screen.getByText('pending')).toBeInTheDocument();
        // wh_3 has last_delivery_status: null, shows "Nenhuma entrega"
        expect(screen.getByText('Nenhuma entrega')).toBeInTheDocument();
    });

    it('shows error message when fetch fails', async () => {
        mockFetchError(500, 'Failed to fetch webhooks', true);
        renderWithRouter();

        await waitFor(() => {
            expect(screen.getByText('Failed to fetch webhooks')).toBeInTheDocument();
        });
    });

    it('shows empty state when no webhooks', async () => {
        mockFetchSuccess([]);
        renderWithRouter();

        await waitFor(() => {
            expect(screen.queryByText('Carregando webhooks...')).not.toBeInTheDocument();
        });

        expect(screen.getByText('Nenhum webhook configurado. Clique em "Novo Webhook" para começar.')).toBeInTheDocument();
    });

    it('shows error message from JSON response body when fetch fails', async () => {
        mockFetchError(500, 'Internal server error', true);
        renderWithRouter();

        await waitFor(() => {
            expect(screen.getByText('Internal server error')).toBeInTheDocument();
        });
    });

    it('shows error message from status text when response is not JSON', async () => {
        mockFetchError(502, 'Bad Gateway', false);
        renderWithRouter();

        await waitFor(() => {
            expect(screen.getByText('Expected JSON response but got text/plain: Bad Gateway')).toBeInTheDocument();
        });
    });

    it('redirects to login on 401 Unauthorized', async () => {
        mockFetch401();
        renderWithRouter();

        await waitFor(() => {
            expect(mockLocalStorage.removeItem).toHaveBeenCalledWith('token');
        }, { timeout: 1000 });
    });
});

describe('Webhooks Page - Interactions', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockLocalStorage.getItem.mockReturnValue('mock-token');
    });

    const waitForLoading = async () => {
        await waitFor(() => {
            expect(screen.queryByText('Carregando webhooks...')).not.toBeInTheDocument();
        }, { timeout: 1000 });
    };

    it('opens modal when "Novo Webhook" button is clicked', async () => {
        mockFetchSuccess(mockWebhooks);
        renderWithRouter();
        await waitForLoading();

        const newWebhookButton = screen.getByRole('button', { name: 'Novo Webhook' });
        await userEvent.click(newWebhookButton);

        const modal = screen.getByRole('dialog', { name: 'Criar Novo Webhook' });
        const modalContent = within(modal);

        expect(modal).toBeInTheDocument();
        expect(modalContent.getByLabelText('URL do Endpoint *')).toBeInTheDocument();
        expect(modalContent.queryByLabelText(/Secret/i)).not.toBeInTheDocument();
        expect(modalContent.getByText(/HMAC-SHA256/)).toBeInTheDocument();
        expect(modalContent.getByText(/gerado automaticamente e exibido uma única vez/i)).toBeInTheDocument();
        // Check that checkboxes are rendered for all events (accessible name includes description)
        expect(modalContent.getByRole('checkbox', { name: /bookmark\.created/ })).toBeInTheDocument();
        expect(modalContent.getByRole('checkbox', { name: /bookmark\.updated/ })).toBeInTheDocument();
        expect(modalContent.getByRole('checkbox', { name: /bookmark\.deleted/ })).toBeInTheDocument();
        expect(modalContent.getByRole('checkbox', { name: /bookmark\.tag\.added/ })).toBeInTheDocument();
        expect(modalContent.getByRole('checkbox', { name: /bookmark\.tag\.removed/ })).toBeInTheDocument();
    });

    it('closes modal when Cancel button is clicked', async () => {
        mockFetchSuccess(mockWebhooks);
        renderWithRouter();
        await waitForLoading();

        const newWebhookButton = screen.getByRole('button', { name: 'Novo Webhook' });
        await userEvent.click(newWebhookButton);

        expect(screen.getByRole('dialog')).toBeInTheDocument();

        const cancelButton = screen.getByRole('button', { name: 'Cancelar' });
        await userEvent.click(cancelButton);

        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('closes modal when clicking overlay', async () => {
        mockFetchSuccess(mockWebhooks);
        renderWithRouter();
        await waitForLoading();

        const newWebhookButton = screen.getByRole('button', { name: 'Novo Webhook' });
        await userEvent.click(newWebhookButton);

        expect(screen.getByRole('dialog')).toBeInTheDocument();

        // Click on the overlay (backdrop)
        const overlay = document.querySelector('.fixed.inset-0.bg-gray-500');
        if (overlay) {
            await userEvent.click(overlay);
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        }
    });

    it('creates a new webhook when form is submitted', async () => {
        mockFetchSuccess(mockWebhooks);
        renderWithRouter();
        await waitForLoading();

        const newWebhookButton = screen.getByRole('button', { name: 'Novo Webhook' });
        await userEvent.click(newWebhookButton);

        const modal = screen.getByRole('dialog', { name: 'Criar Novo Webhook' });
        const modalContent = within(modal);

        // Fill form - clear fields first since they have default values
        await userEvent.clear(modalContent.getByLabelText('URL do Endpoint *'));
        await userEvent.type(modalContent.getByLabelText('URL do Endpoint *'), 'https://new.example.com/webhook');

        // Uncheck all events first (they're all checked by default), then check only push and release
        // Since the events are checkboxes, we need to uncheck the ones we don't want
        const bookmarkUpdatedCheckbox = modalContent.getByRole('checkbox', { name: /bookmark\.updated/ }) as HTMLInputElement;
        const bookmarkDeletedCheckbox = modalContent.getByRole('checkbox', { name: /bookmark\.deleted/ }) as HTMLInputElement;
        const tagAddedCheckbox = modalContent.getByRole('checkbox', { name: /bookmark\.tag\.added/ }) as HTMLInputElement;
        const tagRemovedCheckbox = modalContent.getByRole('checkbox', { name: /bookmark\.tag\.removed/ }) as HTMLInputElement;

        // By default all are checked, so uncheck the ones we don't want
        if (bookmarkUpdatedCheckbox.checked) await userEvent.click(bookmarkUpdatedCheckbox);
        if (bookmarkDeletedCheckbox.checked) await userEvent.click(bookmarkDeletedCheckbox);
        if (tagAddedCheckbox.checked) await userEvent.click(tagAddedCheckbox);
        if (tagRemovedCheckbox.checked) await userEvent.click(tagRemovedCheckbox);

        // Mock the POST response
        const newWebhook = {
            id: 'wh_new',
            url: 'https://new.example.com/webhook',
            subscriptions: ['bookmark.created'],
            secret: 'whsec_myse...',
            status: 'active',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
        };
        mockFetchSuccess(newWebhook);

        // Submit
        const submitButton = modalContent.getByRole('button', { name: 'Criar Webhook' });
        await userEvent.click(submitButton);

        // Wait for modal to close
        await waitFor(() => {
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        }, { timeout: 2000 });

        // Check new webhook appears in table
        await waitFor(() => {
            expect(screen.getByText('https://new.example.com/webhook')).toBeInTheDocument();
        }, { timeout: 1000 });

        // Verify POST was called with correct data (second call, first is GET)
        expect(global.fetch).toHaveBeenCalledTimes(2);
        expect(global.fetch).toHaveBeenNthCalledWith(2, '/api/webhooks/webhooks', expect.objectContaining({
            method: 'POST',
            headers: expect.objectContaining({
                'Content-Type': 'application/json',
                'Authorization': 'Bearer mock-token',
            }),
            body: JSON.stringify({
                url: 'https://new.example.com/webhook',
                subscriptions: ['bookmark.created'],
                // secret is generated by the backend, not provided by frontend
            }),
        }));
    });

    it('displays returned webhook secret once with copy action, docs link, and clears on dismiss', async () => {
        mockFetchSuccess(mockWebhooks);
        const user = userEvent.setup();
        const writeTextSpy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
        const consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

        renderWithRouter();
        await waitForLoading();

        await user.click(screen.getByRole('button', { name: 'Novo Webhook' }));

        const modal = screen.getByRole('dialog', { name: 'Criar Novo Webhook' });
        const modalContent = within(modal);

        expect(modalContent.queryByLabelText(/Secret/i)).not.toBeInTheDocument();
        expect(modalContent.getByText(/gerado automaticamente e exibido uma única vez/i)).toBeInTheDocument();

        await user.type(modalContent.getByLabelText('URL do Endpoint *'), 'https://secret.example.com/hook');

        const generatedSecret = 'whsec_one_time_secret_987654';
        mockFetchSuccess({
            id: 'wh_secret_1',
            url: 'https://secret.example.com/hook',
            subscriptions: ['bookmark.created'],
            secret: generatedSecret,
            status: 'active',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
        });

        await user.click(modalContent.getByRole('button', { name: 'Criar Webhook' }));

        await waitFor(() => {
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        });

        const banner = screen.getByRole('status', { name: 'Segredo do webhook criado' });
        expect(within(banner).getByText(/Salve este segredo agora/i)).toBeInTheDocument();
        expect(within(banner).getByText(generatedSecret)).toBeInTheDocument();

        const docsLink = within(banner).getByRole('link', { name: /documentação de webhooks/i });
        expect(docsLink).toHaveAttribute('href', '/docs#webhooks');
        expect(docsLink).toHaveAttribute('target', '_blank');
        expect(docsLink).toHaveAttribute('rel', 'noopener noreferrer');

        await user.click(within(banner).getByRole('button', { name: 'Copiar' }));
        expect(writeTextSpy).toHaveBeenCalledWith(generatedSecret);
        expect(within(banner).getByRole('button', { name: 'Copiado!' })).toBeInTheDocument();

        expect(mockLocalStorage.setItem).not.toHaveBeenCalled();
        expect(consoleLogSpy).not.toHaveBeenCalled();

        await user.click(within(banner).getByRole('button', { name: 'Dispensar' }));
        expect(screen.queryByRole('status', { name: 'Segredo do webhook criado' })).not.toBeInTheDocument();
        expect(screen.queryByText(generatedSecret)).not.toBeInTheDocument();
    });

    it('validates required fields - shows error when no events selected', async () => {
        mockFetchSuccess(mockWebhooks);
        renderWithRouter();
        await waitForLoading();

        const newWebhookButton = screen.getByRole('button', { name: 'Novo Webhook' });
        await userEvent.click(newWebhookButton);

        const modal = screen.getByRole('dialog', { name: 'Criar Novo Webhook' });
        const modalContent = within(modal);

        // Fill URL but uncheck all events
        await userEvent.clear(modalContent.getByLabelText('URL do Endpoint *'));
        await userEvent.type(modalContent.getByLabelText('URL do Endpoint *'), 'https://new.example.com/webhook');

        // Uncheck all events
        const eventNames = [/bookmark\.created/, /bookmark\.updated/, /bookmark\.deleted/, /bookmark\.tag\.added/, /bookmark\.tag\.removed/];
        for (const eventName of eventNames) {
            const checkbox = modalContent.getByRole('checkbox', { name: eventName }) as HTMLInputElement;
            if (checkbox.checked) await userEvent.click(checkbox);
        }

        // Try to submit without any events selected
        const submitButton = modalContent.getByRole('button', { name: 'Criar Webhook' });
        await userEvent.click(submitButton);

        // Should show error message (displayed outside the modal)
        await waitFor(() => {
            expect(screen.getByText('Selecione pelo menos um evento para o webhook')).toBeInTheDocument();
        });

        // Modal should still be open
        expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('deletes a webhook when delete button is clicked and confirmed', async () => {
        mockFetchSuccess(mockWebhooks);
        renderWithRouter();
        await waitForLoading();

        // Find and click delete button for first webhook (the one with text-red-600 class)
        const deleteButtons = screen.getAllByRole('button', { name: 'Excluir' });
        expect(deleteButtons.length).toBeGreaterThan(0);

        // Mock the DELETE response
        mockFetchSuccess({}, true);

        await userEvent.click(deleteButtons[0]);

        // Confirm deletion in the modal (the one with bg-red-600 class)
        const confirmButton = screen.getAllByRole('button', { name: 'Excluir' }).find(btn =>
            btn.className.includes('bg-red-600')
        );
        await userEvent.click(confirmButton!);

        // Wait for webhook to be removed
        await waitFor(() => {
            expect(screen.queryByText('https://api.example.com/webhooks/github')).not.toBeInTheDocument();
        }, { timeout: 2000 });

        // Other webhooks should still be there
        expect(screen.getByText('https://staging.example.com/hooks/deploy')).toBeInTheDocument();

        // Verify DELETE was called with correct URL
        expect(global.fetch).toHaveBeenCalledWith('/api/webhooks/webhooks/wh_1', expect.objectContaining({
            method: 'DELETE',
            headers: expect.objectContaining({
                'Authorization': 'Bearer mock-token',
            }),
        }));
    });

    it('shows error when delete fails', async () => {
        mockFetchSuccess(mockWebhooks);
        renderWithRouter();
        await waitForLoading();

        const deleteButtons = screen.getAllByRole('button', { name: 'Excluir' });

        // Mock the DELETE failure
        mockFetchError(500, 'Failed to delete', true);

        await userEvent.click(deleteButtons[0]);

        // Confirm deletion in the modal (the one with bg-red-600 class)
        const confirmButton = screen.getAllByRole('button', { name: 'Excluir' }).find(btn =>
            btn.className.includes('bg-red-600')
        );
        await userEvent.click(confirmButton!);

        await waitFor(() => {
            expect(screen.getByText('Failed to delete')).toBeInTheDocument();
        });
    });

    it('shows submitting state during create', async () => {
        mockFetchSuccess(mockWebhooks);
        renderWithRouter();
        await waitForLoading();

        const newWebhookButton = screen.getByRole('button', { name: 'Novo Webhook' });
        await userEvent.click(newWebhookButton);

        const modal = screen.getByRole('dialog', { name: 'Criar Novo Webhook' });
        const modalContent = within(modal);

        await userEvent.clear(modalContent.getByLabelText('URL do Endpoint *'));
        await userEvent.type(modalContent.getByLabelText('URL do Endpoint *'), 'https://new.example.com/webhook');
        // Keep push checked (default), uncheck others
        const eventsToUncheck = [/bookmark\.updated/, /bookmark\.deleted/, /bookmark\.tag\.added/, /bookmark\.tag\.removed/];
        for (const event of eventsToUncheck) {
            const checkbox = modalContent.getByRole('checkbox', { name: event }) as HTMLInputElement;
            if (checkbox.checked) await userEvent.click(checkbox);
        }

        // Don't resolve the POST immediately
        let resolvePost: any;
        const postPromise = new Promise(resolve => { resolvePost = resolve; });
        (global.fetch as any).mockImplementationOnce(() => postPromise);

        const submitButton = modalContent.getByRole('button', { name: 'Criar Webhook' });
        await userEvent.click(submitButton);

        // Should show submitting state
        expect(modalContent.getByRole('button', { name: 'Criando...' })).toBeInTheDocument();

        // Resolve the POST with proper headers for safeJson
        resolvePost({
            ok: true,
            status: 200,
            statusText: 'OK',
            headers: {
                get: (name: string) => {
                    if (name.toLowerCase() === 'content-type') {
                        return 'application/json';
                    }
                    return null;
                },
            },
            json: () => Promise.resolve({
                id: 'wh_new',
                url: 'https://new.example.com/webhook',
                subscriptions: ['bookmark.created'],
                secret: 'whsec_auto...',
                status: 'active',
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
            }),
            text: () => Promise.resolve(JSON.stringify({
                id: 'wh_new',
                url: 'https://new.example.com/webhook',
                subscriptions: ['bookmark.created'],
                secret: 'whsec_auto...',
                status: 'active',
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
            })),
        });

        await waitFor(() => {
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        });
    });

    it('shows error when create webhook fails', async () => {
        mockFetchSuccess(mockWebhooks);
        renderWithRouter();
        await waitForLoading();

        const newWebhookButton = screen.getByRole('button', { name: 'Novo Webhook' });
        await userEvent.click(newWebhookButton);

        // Fill form
        await userEvent.clear(screen.getByLabelText('URL do Endpoint *'));
        await userEvent.type(screen.getByLabelText('URL do Endpoint *'), 'https://new.example.com/webhook');

        // Keep at least one event checked (push is checked by default)

        // Mock the POST failure
        mockFetchError(400, 'Invalid URL format', true);

        const submitButton = screen.getByRole('button', { name: 'Criar Webhook' });
        await userEvent.click(submitButton);

        await waitFor(() => {
            expect(screen.getByText('Invalid URL format')).toBeInTheDocument();
        });

        // Modal should still be open
        expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('shows error when create webhook fails with no events selected', async () => {
        mockFetchSuccess(mockWebhooks);
        renderWithRouter();
        await waitForLoading();

        const newWebhookButton = screen.getByRole('button', { name: 'Novo Webhook' });
        await userEvent.click(newWebhookButton);

        const modal = screen.getByRole('dialog', { name: 'Criar Novo Webhook' });
        const modalContent = within(modal);

        // Fill URL but uncheck all events
        await userEvent.clear(modalContent.getByLabelText('URL do Endpoint *'));
        await userEvent.type(modalContent.getByLabelText('URL do Endpoint *'), 'https://new.example.com/webhook');

        // Uncheck all events
        const eventNames = [/bookmark\.created/, /bookmark\.updated/, /bookmark\.deleted/, /bookmark\.tag\.added/, /bookmark\.tag\.removed/];
        for (const eventName of eventNames) {
            const checkbox = modalContent.getByRole('checkbox', { name: eventName }) as HTMLInputElement;
            if (checkbox.checked) await userEvent.click(checkbox);
        }

        // Mock the POST failure
        mockFetchError(400, 'Invalid URL format', true);

        const submitButton = modalContent.getByRole('button', { name: 'Criar Webhook' });
        await userEvent.click(submitButton);

        await waitFor(() => {
            expect(screen.getByText('Selecione pelo menos um evento para o webhook')).toBeInTheDocument();
        });

        // Modal should still be open
        expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('shows plan limit error in modal with link to /billing on 403', async () => {
        mockFetchSuccess(mockWebhooks);
        renderWithRouter();
        await waitForLoading();

        const newWebhookButton = screen.getByRole('button', { name: 'Novo Webhook' });
        await userEvent.click(newWebhookButton);

        // Fill form with URL and at least one event (push is checked by default)
        await userEvent.clear(screen.getByLabelText('URL do Endpoint *'));
        await userEvent.type(screen.getByLabelText('URL do Endpoint *'), 'https://new.example.com/webhook');

        // Mock the POST failure with 403 plan limit - must be set BEFORE clicking submit
        (global.fetch as any).mockResolvedValueOnce({
            ok: false,
            status: 403,
            statusText: 'Forbidden',
            headers: {
                get: (name: string) => {
                    if (name.toLowerCase() === 'content-type') {
                        return 'application/json';
                    }
                    return null;
                },
            },
            json: () => Promise.resolve({ message: 'Plan limit reached' }),
            text: () => Promise.resolve(JSON.stringify({ message: 'Plan limit reached' })),
        });

        const submitButton = screen.getByRole('button', { name: 'Criar Webhook' });
        await userEvent.click(submitButton);

        // Should show plan limit error message inside the modal
        const modal = screen.getByRole('dialog', { name: 'Criar Novo Webhook' });
        await waitFor(() => {
            expect(modal).toBeInTheDocument();
        });

        // Check for error message in the modal
        await screen.findByText('Limite de webhooks do plano atingido.');

        // The link to /billing should be rendered inside the modal
        await screen.getByText(/Fazer upgrade do plano/);
    });

    it('selects all events when "Selecionar todos" is clicked', async () => {
        mockFetchSuccess(mockWebhooks);
        renderWithRouter();
        await waitForLoading();

        const newWebhookButton = screen.getByRole('button', { name: 'Novo Webhook' });
        await userEvent.click(newWebhookButton);

        const modal = screen.getByRole('dialog', { name: 'Criar Novo Webhook' });
        const modalContent = within(modal);

        // First uncheck all events
        const eventNames = [/bookmark\.created/, /bookmark\.updated/, /bookmark\.deleted/, /bookmark\.tag\.added/, /bookmark\.tag\.removed/];
        for (const eventName of eventNames) {
            const checkbox = modalContent.getByRole('checkbox', { name: eventName }) as HTMLInputElement;
            if (checkbox.checked) await userEvent.click(checkbox);
        }

        // Verify all unchecked
        for (const eventName of eventNames) {
            expect(modalContent.getByRole('checkbox', { name: eventName })).not.toBeChecked();
        }

        // Click "Selecionar todos"
        const selectAllButton = modalContent.getByRole('button', { name: 'Selecionar todos' });
        await userEvent.click(selectAllButton);

        // Verify all checked
        for (const eventName of eventNames) {
            expect(modalContent.getByRole('checkbox', { name: eventName })).toBeChecked();
        }
    });

    it('clears all events when "Limpar" is clicked', async () => {
        mockFetchSuccess(mockWebhooks);
        renderWithRouter();
        await waitForLoading();

        const newWebhookButton = screen.getByRole('button', { name: 'Novo Webhook' });
        await userEvent.click(newWebhookButton);

        const modal = screen.getByRole('dialog', { name: 'Criar Novo Webhook' });
        const modalContent = within(modal);

        // Verify all checked by default
        const eventNames = [/bookmark\.created/, /bookmark\.updated/, /bookmark\.deleted/, /bookmark\.tag\.added/, /bookmark\.tag\.removed/];
        for (const eventName of eventNames) {
            expect(modalContent.getByRole('checkbox', { name: eventName })).toBeChecked();
        }

        // Click "Limpar"
        const clearButton = modalContent.getByRole('button', { name: 'Limpar' });
        await userEvent.click(clearButton);

        // Verify all unchecked
        for (const eventName of eventNames) {
            expect(modalContent.getByRole('checkbox', { name: eventName })).not.toBeChecked();
        }
    });
});

describe('Webhooks Page - Auth', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        window.confirm.mockReturnValue(true);
    });

    it('redirects to login when no token', () => {
        mockLocalStorage.getItem.mockReturnValue(null);

        render(
            <BrowserRouter>
                <Webhooks />
            </BrowserRouter>
        );

        // Since we're using fake router, we can't easily test navigation
        // but we can verify the component handles missing token
        // The fetch is still called but without Authorization header
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(global.fetch).toHaveBeenCalledWith('/api/webhooks/webhooks', expect.objectContaining({
            method: 'GET',
            headers: expect.objectContaining({
                'Content-Type': 'application/json',
            }),
        }));
        // Should not have Authorization header
        const call = (global.fetch as any).mock.calls[0];
        expect(call[1].headers.Authorization).toBeUndefined();
    });
});

describe('Webhooks Page - Delivery History', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockLocalStorage.getItem.mockReturnValue('mock-token');
    });

    const mockDeliveries = [
        {
            id: 'dlv_1',
            event_id: 'evt_abc123',
            endpoint_id: 'wh_1',
            event_type: 'bookmark.created',
            status: 'succeeded' as const,
            attempts: 1,
            next_attempt_at: null,
            created_at: '2024-01-15T10:30:00Z',
            updated_at: '2024-01-15T10:31:00Z',
        },
        {
            id: 'dlv_2',
            event_id: 'evt_def456',
            endpoint_id: 'wh_1',
            event_type: 'pull_request',
            status: 'dead' as const,
            attempts: 5,
            next_attempt_at: null,
            created_at: '2024-01-15T11:00:00Z',
            updated_at: '2024-01-15T12:00:00Z',
        },
        {
            id: 'dlv_3',
            event_id: 'evt_ghi789',
            endpoint_id: 'wh_1',
            event_type: 'deployment',
            status: 'pending' as const,
            attempts: 0,
            next_attempt_at: '2024-01-15T12:30:00Z',
            created_at: '2024-01-15T12:00:00Z',
            updated_at: '2024-01-15T12:00:00Z',
        },
        {
            id: 'dlv_4',
            event_id: 'evt_jkl012',
            endpoint_id: 'wh_1',
            event_type: 'release',
            status: 'queued' as const,
            attempts: 0,
            next_attempt_at: '2024-01-15T12:30:00Z',
            created_at: '2024-01-15T12:15:00Z',
            updated_at: '2024-01-15T12:15:00Z',
        },
        {
            id: 'dlv_5',
            event_id: 'evt_mno345',
            endpoint_id: 'wh_1',
            event_type: 'bookmark.created',
            status: 'in_flight' as const,
            attempts: 2,
            next_attempt_at: '2024-01-15T13:00:00Z',
            created_at: '2024-01-15T12:45:00Z',
            updated_at: '2024-01-15T12:50:00Z',
        },
    ];

    const mockFetchDeliveriesSuccess = (deliveries = mockDeliveries) => {
        (global.fetch as any).mockResolvedValueOnce({
            ok: true,
            status: 200,
            statusText: 'OK',
            headers: {
                get: (name: string) => {
                    if (name.toLowerCase() === 'content-type') {
                        return 'application/json';
                    }
                    return null;
                },
            },
            json: () => Promise.resolve({ deliveries, next_cursor: undefined }),
            text: () => Promise.resolve(JSON.stringify({ deliveries, next_cursor: undefined })),
        });
    };

    const mockFetchDeliveriesError = (status = 500, message = 'Failed to fetch deliveries', isJson = true) => {
        const statusTexts: Record<number, string> = {
            400: 'Bad Request',
            401: 'Unauthorized',
            403: 'Forbidden',
            404: 'Not Found',
            500: 'Internal Server Error',
            502: 'Bad Gateway',
            503: 'Service Unavailable',
        };
        const responseBody = isJson ? { message } : statusTexts[status] || 'Internal Server Error';
        (global.fetch as any).mockResolvedValueOnce({
            ok: false,
            status,
            statusText: statusTexts[status] || 'Internal Server Error',
            headers: {
                get: (name: string) => {
                    if (name.toLowerCase() === 'content-type') {
                        return isJson ? 'application/json' : 'text/plain';
                    }
                    return null;
                },
            },
            json: isJson ? () => Promise.resolve(responseBody) : () => Promise.reject(new Error('Not JSON')),
            text: () => Promise.resolve(typeof responseBody === 'string' ? responseBody : JSON.stringify(responseBody)),
        });
    };

    const waitForLoading = async () => {
        await waitFor(() => {
            expect(screen.queryByText('Carregando webhooks...')).not.toBeInTheDocument();
        }, { timeout: 1000 });
    };

    const openDeliveryHistory = async () => {
        const viewHistoryButtons = screen.getAllByRole('button', { name: 'Ver Histórico' });
        expect(viewHistoryButtons.length).toBeGreaterThan(0);
        await userEvent.click(viewHistoryButtons[0]);
    };

    it('opens delivery history modal when "Ver Histórico" button is clicked', async () => {
        mockFetchSuccess(mockWebhooks);
        mockFetchDeliveriesSuccess(mockDeliveries);
        renderWithRouter();
        await waitForLoading();

        await openDeliveryHistory();

        expect(screen.getByRole('dialog', { name: /Histórico de Entregas/ })).toBeInTheDocument();
        expect(screen.getByText(/Histórico de Entregas - https:\/\/api\.example\.com\/webhooks\/github/)).toBeInTheDocument();
    });

    it('calls fetchDeliveries with correct endpoint_id when opening modal', async () => {
        mockFetchSuccess(mockWebhooks);
        mockFetchDeliveriesSuccess(mockDeliveries);
        renderWithRouter();
        await waitForLoading();

        await openDeliveryHistory();

        // Verify fetch was called for deliveries with correct endpoint_id
        expect(global.fetch).toHaveBeenCalledTimes(2);
        const deliveriesCall = (global.fetch as any).mock.calls[1];
        expect(deliveriesCall[0]).toContain('/deliveries?endpoint_id=wh_1&limit=50');
        expect(deliveriesCall[1].method).toBe('GET');
        expect(deliveriesCall[1].headers.Authorization).toBe('Bearer mock-token');
    });

    it('shows loading state while fetching deliveries', async () => {
        mockFetchSuccess(mockWebhooks);
        // Don't resolve the deliveries fetch immediately
        let resolveDeliveries: any;
        const deliveriesPromise = new Promise(resolve => { resolveDeliveries = resolve; });
        (global.fetch as any).mockResolvedValueOnce(deliveriesPromise);

        renderWithRouter();
        await waitForLoading();

        await openDeliveryHistory();

        expect(screen.getByText('Carregando histórico de entregas...')).toBeInTheDocument();

        // Resolve the deliveries fetch
        resolveDeliveries({
            ok: true,
            status: 200,
            statusText: 'OK',
            headers: {
                get: (name: string) => {
                    if (name.toLowerCase() === 'content-type') {
                        return 'application/json';
                    }
                    return null;
                },
            },
            json: () => Promise.resolve({ deliveries: mockDeliveries, next_cursor: undefined }),
            text: () => Promise.resolve(JSON.stringify({ deliveries: mockDeliveries, next_cursor: undefined })),
        });

        await waitFor(() => {
            expect(screen.queryByText('Carregando histórico de entregas...')).not.toBeInTheDocument();
        });
    });

    it('renders deliveries with correct data in table', async () => {
        mockFetchSuccess(mockWebhooks);
        mockFetchDeliveriesSuccess(mockDeliveries);
        renderWithRouter();
        await waitForLoading();

        await openDeliveryHistory();

        await waitFor(() => {
            expect(screen.queryByText('Carregando histórico de entregas...')).not.toBeInTheDocument();
        });

        // Get the modal dialog to query within it
        const modal = screen.getByRole('dialog', { name: /Histórico de Entregas/ });
        const modalContent = within(modal);

        // Check table headers within modal
        expect(modalContent.getByText('Status')).toBeInTheDocument();
        expect(modalContent.getByText('Evento')).toBeInTheDocument();
        expect(modalContent.getByText('Tentativas')).toBeInTheDocument();
        expect(modalContent.getByText('Data/Hora')).toBeInTheDocument();
        expect(modalContent.getByText('Próxima Tentativa')).toBeInTheDocument();

        // Check delivery data within modal - use getAllByText for duplicates
        const pushEvents = modalContent.getAllByText('bookmark.created');
        expect(pushEvents).toHaveLength(2); // dlv_1 and dlv_5
        expect(modalContent.getByText('pull_request')).toBeInTheDocument();
        expect(modalContent.getByText('deployment')).toBeInTheDocument();
        expect(modalContent.getByText('release')).toBeInTheDocument();

        // Check event IDs (unique)
        expect(modalContent.getByText('evt_abc123')).toBeInTheDocument();
        expect(modalContent.getByText('evt_def456')).toBeInTheDocument();
        expect(modalContent.getByText('evt_ghi789')).toBeInTheDocument();
        expect(modalContent.getByText('evt_jkl012')).toBeInTheDocument();
        expect(modalContent.getByText('evt_mno345')).toBeInTheDocument();
    });

    it('shows correct status badge colors for each delivery status', async () => {
        mockFetchSuccess(mockWebhooks);
        mockFetchDeliveriesSuccess(mockDeliveries);
        renderWithRouter();
        await waitForLoading();

        await openDeliveryHistory();

        await waitFor(() => {
            expect(screen.queryByText('Carregando histórico de entregas...')).not.toBeInTheDocument();
        });

        const modal = screen.getByRole('dialog', { name: /Histórico de Entregas/ });
        const modalContent = within(modal);

        // Check status badges have correct colors
        // succeeded = green
        const succeededBadge = modalContent.getByText('succeeded').closest('span');
        expect(succeededBadge).toHaveClass('bg-green-100');
        expect(succeededBadge).toHaveClass('text-green-800');

        // dead = red
        const deadBadge = modalContent.getByText('dead').closest('span');
        expect(deadBadge).toHaveClass('bg-red-100');
        expect(deadBadge).toHaveClass('text-red-800');

        // pending = yellow
        const pendingBadge = modalContent.getByText('pending').closest('span');
        expect(pendingBadge).toHaveClass('bg-yellow-100');
        expect(pendingBadge).toHaveClass('text-yellow-800');

        // queued = blue
        const queuedBadge = modalContent.getByText('queued').closest('span');
        expect(queuedBadge).toHaveClass('bg-blue-100');
        expect(queuedBadge).toHaveClass('text-blue-800');

        // in_flight = purple
        const inFlightBadge = modalContent.getByText('in_flight').closest('span');
        expect(inFlightBadge).toHaveClass('bg-purple-100');
        expect(inFlightBadge).toHaveClass('text-purple-800');
    });

    it('shows attempts count correctly', async () => {
        mockFetchSuccess(mockWebhooks);
        mockFetchDeliveriesSuccess(mockDeliveries);
        renderWithRouter();
        await waitForLoading();

        await openDeliveryHistory();

        await waitFor(() => {
            expect(screen.queryByText('Carregando histórico de entregas...')).not.toBeInTheDocument();
        });

        const modal = screen.getByRole('dialog', { name: /Histórico de Entregas/ });
        const modalContent = within(modal);

        // Check attempts within the modal table - use getAllByText for duplicates
        expect(modalContent.getByText('1')).toBeInTheDocument(); // dlv_1 has 1 attempt
        expect(modalContent.getByText('5')).toBeInTheDocument(); // dlv_2 has 5 attempts
        const zeroAttempts = modalContent.getAllByText('0');
        expect(zeroAttempts.length).toBeGreaterThanOrEqual(2); // dlv_3 and dlv_4 have 0 attempts (also date may contain 0)
        expect(modalContent.getByText('2')).toBeInTheDocument(); // dlv_5 has 2 attempts
    });

    it('shows next attempt date when available, dash when null', async () => {
        mockFetchSuccess(mockWebhooks);
        mockFetchDeliveriesSuccess(mockDeliveries);
        renderWithRouter();
        await waitForLoading();

        await openDeliveryHistory();

        await waitFor(() => {
            expect(screen.queryByText('Carregando histórico de entregas...')).not.toBeInTheDocument();
        });

        // dlv_1 and dlv_2 have next_attempt_at = null, should show dash
        const dashElements = screen.getAllByText('—');
        expect(dashElements.length).toBeGreaterThanOrEqual(2);

        // dlv_3, dlv_4, dlv_5 have next_attempt_at set, should show formatted date
        // We just verify the date is formatted (not a dash)
        const nextAttemptCells = screen.getAllByText(/^\d{2}\/\d{2}\/\d{4}/);
        expect(nextAttemptCells.length).toBeGreaterThan(0);
    });

    it('shows empty state when no deliveries', async () => {
        mockFetchSuccess(mockWebhooks);
        mockFetchDeliveriesSuccess([]);
        renderWithRouter();
        await waitForLoading();

        await openDeliveryHistory();

        await waitFor(() => {
            expect(screen.getByText('Nenhuma entrega encontrada para este webhook.')).toBeInTheDocument();
        });
    });

    it('shows error state when fetch deliveries fails', async () => {
        mockFetchSuccess(mockWebhooks);
        mockFetchDeliveriesError(500, 'Failed to fetch deliveries', true);
        renderWithRouter();
        await waitForLoading();

        await openDeliveryHistory();

        await waitFor(() => {
            expect(screen.getByText('Erro ao carregar entregas: Failed to fetch deliveries')).toBeInTheDocument();
        });
    });

    it('shows error state when fetch deliveries fails with non-JSON response', async () => {
        mockFetchSuccess(mockWebhooks);
        mockFetchDeliveriesError(502, 'Bad Gateway', false);
        renderWithRouter();
        await waitForLoading();

        await openDeliveryHistory();

        await waitFor(() => {
            expect(screen.getByText('Erro ao carregar entregas: Bad Gateway')).toBeInTheDocument();
        });
        expect(screen.queryByText(/Expected JSON/i)).not.toBeInTheDocument();
    });

    it('closes modal when close button is clicked', async () => {
        mockFetchSuccess(mockWebhooks);
        mockFetchDeliveriesSuccess(mockDeliveries);
        renderWithRouter();
        await waitForLoading();

        await openDeliveryHistory();

        expect(screen.getByRole('dialog', { name: /Histórico de Entregas/ })).toBeInTheDocument();

        const closeButton = screen.getByRole('button', { name: 'Fechar' });
        await userEvent.click(closeButton);

        expect(screen.queryByRole('dialog', { name: /Histórico de Entregas/ })).not.toBeInTheDocument();
    });

    it('closes modal when clicking overlay', async () => {
        mockFetchSuccess(mockWebhooks);
        mockFetchDeliveriesSuccess(mockDeliveries);
        renderWithRouter();
        await waitForLoading();

        await openDeliveryHistory();

        expect(screen.getByRole('dialog', { name: /Histórico de Entregas/ })).toBeInTheDocument();

        const overlay = document.querySelector('.fixed.inset-0.bg-gray-500');
        if (overlay) {
            await userEvent.click(overlay);
            expect(screen.queryByRole('dialog', { name: /Histórico de Entregas/ })).not.toBeInTheDocument();
        }
    });

    it('shows correct webhook URL in modal title', async () => {
        mockFetchSuccess(mockWebhooks);
        mockFetchDeliveriesSuccess(mockDeliveries);
        renderWithRouter();
        await waitForLoading();

        // Click on second webhook's "Ver Histórico" button
        const viewHistoryButtons = screen.getAllByRole('button', { name: 'Ver Histórico' });
        await userEvent.click(viewHistoryButtons[1]);

        expect(screen.getByText(/Histórico de Entregas - https:\/\/staging\.example\.com\/hooks\/deploy/)).toBeInTheDocument();
    });
});

describe('Webhooks Page - Delivery Resend', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockLocalStorage.getItem.mockReturnValue('mock-token');
    });

    afterEach(() => {
        vi.useRealTimers();
        window.history.pushState({}, '', '/');
    });

    const createMockResponse = (
        status: number,
        body: unknown,
        contentType = 'application/json',
        statusText = 'OK'
    ): Response => {
        const isJson = contentType.includes('application/json');
        const textBody = typeof body === 'string' ? body : JSON.stringify(body);
        return {
            ok: status >= 200 && status < 300,
            status,
            statusText,
            headers: new Headers({ 'content-type': contentType }),
            json: isJson
                ? () => Promise.resolve(body)
                : () => Promise.reject(new Error('Not JSON')),
            text: () => Promise.resolve(textBody),
        } as Response;
    };

    const makeDelivery = (overrides: Partial<Delivery> = {}): Delivery => ({
        id: 'dlv_dead_1',
        event_id: 'evt_dead_1',
        endpoint_id: 'wh_1',
        event_type: 'bookmark.created',
        status: 'dead',
        attempts: 5,
        next_attempt_at: null,
        created_at: '2024-01-15T11:00:00Z',
        updated_at: '2024-01-15T12:00:00Z',
        ...overrides,
    });

    const getDeliveryRow = (dialog: HTMLElement, eventId: string): HTMLTableRowElement => {
        const row = within(dialog).getByText(eventId).closest('tr');
        if (!row) {
            throw new Error(`Row not found for event_id: ${eventId}`);
        }
        return row;
    };

    const openModalWithDeliveries = async (deliveries: Delivery[]) => {
        vi.mocked(global.fetch)
            .mockResolvedValueOnce(createMockResponse(200, mockWebhooks))
            .mockResolvedValueOnce(createMockResponse(200, { deliveries }));

        renderWithRouter();

        await waitFor(() => {
            expect(screen.queryByText('Carregando webhooks...')).not.toBeInTheDocument();
        });

        await userEvent.click(screen.getAllByRole('button', { name: 'Ver Histórico' })[0]);

        const dialog = await screen.findByRole('dialog');
        await waitFor(() => {
            expect(within(dialog).queryByText('Carregando histórico de entregas...')).not.toBeInTheDocument();
        });

        return dialog;
    };

    it('enables Reenviar only for dead and succeeded deliveries', async () => {
        const deliveries: Delivery[] = [
            makeDelivery({ id: 'dlv_1', event_id: 'evt_ok', status: 'succeeded', attempts: 1 }),
            makeDelivery({ id: 'dlv_2', event_id: 'evt_dead', status: 'dead', attempts: 5 }),
            makeDelivery({ id: 'dlv_3', event_id: 'evt_pend', status: 'pending', attempts: 0 }),
            makeDelivery({ id: 'dlv_4', event_id: 'evt_queue', status: 'queued', attempts: 0 }),
            makeDelivery({ id: 'dlv_5', event_id: 'evt_fly', status: 'in_flight', attempts: 2 }),
        ];

        const dialog = await openModalWithDeliveries(deliveries);

        expect(within(getDeliveryRow(dialog, 'evt_ok')).getByRole('button', { name: 'Reenviar' })).toBeEnabled();
        expect(within(getDeliveryRow(dialog, 'evt_dead')).getByRole('button', { name: 'Reenviar' })).toBeEnabled();
        expect(within(getDeliveryRow(dialog, 'evt_pend')).getByRole('button', { name: 'Reenviar' })).toBeDisabled();
        expect(within(getDeliveryRow(dialog, 'evt_queue')).getByRole('button', { name: 'Reenviar' })).toBeDisabled();
        expect(within(getDeliveryRow(dialog, 'evt_fly')).getByRole('button', { name: 'Reenviar' })).toBeDisabled();
    });

    it('optimistically updates row to pending without request body on 202', async () => {
        const dialog = await openModalWithDeliveries([makeDelivery()]);

        vi.mocked(global.fetch).mockResolvedValueOnce(
            createMockResponse(202, { id: 'dlv_dead_1', status: 'pending', attempts: 5 }, 'application/json', 'Accepted')
        );

        const row = getDeliveryRow(dialog, 'evt_dead_1');
        await userEvent.click(within(row).getByRole('button', { name: 'Reenviar' }));

        await waitFor(() => {
            expect(within(dialog).getByText('Reenvio agendado com sucesso.')).toBeInTheDocument();
        });

        expect(within(row).getByText('pending')).toBeInTheDocument();
        expect(within(row).getByText('5')).toBeInTheDocument();
        expect(within(row).getByRole('button', { name: 'Reenviar' })).toBeDisabled();

        const resendCall = vi.mocked(global.fetch).mock.calls[2];
        expect(resendCall[0]).toBe('/api/webhooks/deliveries/dlv_dead_1/resend');
        expect(resendCall[1]?.method).toBe('POST');
        expect(resendCall[1]?.body).toBeUndefined();
    });

    it('shows conflict feedback and refreshes deliveries on 409', async () => {
        const dialog = await openModalWithDeliveries([makeDelivery()]);

        vi.mocked(global.fetch)
            .mockResolvedValueOnce(
                createMockResponse(409, { error: 'delivery cannot be reset for resend' }, 'application/json', 'Conflict')
            )
            .mockResolvedValueOnce(
                createMockResponse(200, {
                    deliveries: [makeDelivery({ status: 'in_flight', attempts: 6 })],
                })
            );

        await userEvent.click(within(getDeliveryRow(dialog, 'evt_dead_1')).getByRole('button', { name: 'Reenviar' }));

        await waitFor(() => {
            expect(within(dialog).getByText('Entrega já está em processamento ou na fila.')).toBeInTheDocument();
        });

        const updatedRow = getDeliveryRow(dialog, 'evt_dead_1');
        expect(within(updatedRow).getByText('in_flight')).toBeInTheDocument();
        expect(within(updatedRow).getByRole('button', { name: 'Reenviar' })).toBeDisabled();
        expect(vi.mocked(global.fetch)).toHaveBeenCalledTimes(4);
    });

    it('shows backend { error } message on 400 response', async () => {
        const dialog = await openModalWithDeliveries([makeDelivery()]);

        vi.mocked(global.fetch).mockResolvedValueOnce(
            createMockResponse(400, { error: 'invalid delivery id' }, 'application/json', 'Bad Request')
        );

        await userEvent.click(within(getDeliveryRow(dialog, 'evt_dead_1')).getByRole('button', { name: 'Reenviar' }));

        await waitFor(() => {
            expect(within(dialog).getByText('Erro ao reenviar entrega: invalid delivery id')).toBeInTheDocument();
        });
    });

    it('shows backend { error } message on 404 response', async () => {
        const dialog = await openModalWithDeliveries([makeDelivery()]);

        vi.mocked(global.fetch).mockResolvedValueOnce(
            createMockResponse(404, { error: 'delivery not found' }, 'application/json', 'Not Found')
        );

        await userEvent.click(within(getDeliveryRow(dialog, 'evt_dead_1')).getByRole('button', { name: 'Reenviar' }));

        await waitFor(() => {
            expect(within(dialog).getByText('Erro ao reenviar entrega: delivery not found')).toBeInTheDocument();
        });
    });

    it('shows readable message on non-JSON error without JSON parse failure', async () => {
        const dialog = await openModalWithDeliveries([makeDelivery()]);

        vi.mocked(global.fetch).mockResolvedValueOnce(
            createMockResponse(502, 'Bad Gateway from upstream', 'text/plain', 'Bad Gateway')
        );

        await userEvent.click(within(getDeliveryRow(dialog, 'evt_dead_1')).getByRole('button', { name: 'Reenviar' }));

        await waitFor(() => {
            expect(within(dialog).getByText('Erro ao reenviar entrega: Bad Gateway from upstream')).toBeInTheDocument();
        });
        expect(within(dialog).queryByText(/Expected JSON/i)).not.toBeInTheDocument();
    });

    it('clears token and redirects to /login on 401 text/plain without JSON parse error', async () => {
        const dialog = await openModalWithDeliveries([makeDelivery()]);

        vi.mocked(global.fetch).mockResolvedValueOnce(
            createMockResponse(401, 'unauthorized', 'text/plain', 'Unauthorized')
        );

        await userEvent.click(within(getDeliveryRow(dialog, 'evt_dead_1')).getByRole('button', { name: 'Reenviar' }));

        await waitFor(() => {
            expect(mockLocalStorage.removeItem).toHaveBeenCalledWith('token');
        });
        expect(window.location.pathname).toBe('/login');
        expect(within(dialog).queryByText(/Expected JSON/i)).not.toBeInTheDocument();
        expect(within(dialog).queryByText(/Erro ao reenviar/i)).not.toBeInTheDocument();
    });

    it('polls after 1500ms on 202 and stops automatically when status reaches succeeded', async () => {
        const dialog = await openModalWithDeliveries([makeDelivery()]);

        vi.mocked(global.fetch)
            .mockResolvedValueOnce(
                createMockResponse(202, { id: 'dlv_dead_1', status: 'pending', attempts: 5 }, 'application/json', 'Accepted')
            )
            .mockResolvedValueOnce(
                createMockResponse(200, {
                    deliveries: [makeDelivery({ status: 'succeeded', attempts: 6 })],
                })
            );

        const row = getDeliveryRow(dialog, 'evt_dead_1');
        const resendButton = within(row).getByRole('button', { name: 'Reenviar' });

        vi.useFakeTimers();
        await act(async () => {
            fireEvent.click(resendButton);
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(within(row).getByText('pending')).toBeInTheDocument();
        expect(vi.mocked(global.fetch)).toHaveBeenCalledTimes(3);

        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });

        expect(within(row).getByText('succeeded')).toBeInTheDocument();
        expect(within(row).getByText('6')).toBeInTheDocument();
        expect(within(row).getByRole('button', { name: 'Reenviar' })).toBeEnabled();
        expect(vi.mocked(global.fetch)).toHaveBeenCalledTimes(4);

        await act(async () => {
            await vi.advanceTimersByTimeAsync(10000);
        });

        expect(vi.mocked(global.fetch)).toHaveBeenCalledTimes(4);
    });

    it('clears resend success banner when delivery transitions to succeeded or dead via polling', async () => {
        const dialog = await openModalWithDeliveries([makeDelivery({ id: 'dlv_banner_1', event_id: 'evt_banner_1', status: 'dead', attempts: 2 })]);

        vi.mocked(global.fetch)
            .mockResolvedValueOnce(
                createMockResponse(202, { id: 'dlv_banner_1', status: 'pending', attempts: 2 }, 'application/json', 'Accepted')
            )
            .mockResolvedValueOnce(
                createMockResponse(200, {
                    deliveries: [makeDelivery({ id: 'dlv_banner_1', event_id: 'evt_banner_1', status: 'queued', attempts: 2 })],
                })
            )
            .mockResolvedValueOnce(
                createMockResponse(200, {
                    deliveries: [makeDelivery({ id: 'dlv_banner_1', event_id: 'evt_banner_1', status: 'dead', attempts: 3 })],
                })
            );

        const row = getDeliveryRow(dialog, 'evt_banner_1');
        const resendButton = within(row).getByRole('button', { name: 'Reenviar' });

        vi.useFakeTimers();
        await act(async () => {
            fireEvent.click(resendButton);
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(within(dialog).getByText('Reenvio agendado com sucesso.')).toBeInTheDocument();

        // Still active (queued): banner remains visible
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });
        expect(within(row).getByText('queued')).toBeInTheDocument();
        expect(within(dialog).getByText('Reenvio agendado com sucesso.')).toBeInTheDocument();

        // Reaches terminal status (dead): success banner is cleared automatically
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });
        expect(within(row).getByText('dead')).toBeInTheDocument();
        expect(within(dialog).queryByText('Reenvio agendado com sucesso.')).not.toBeInTheDocument();

        // Resend again and verify banner is also cleared on transition to succeeded
        vi.mocked(global.fetch)
            .mockResolvedValueOnce(
                createMockResponse(202, { id: 'dlv_banner_1', status: 'pending', attempts: 3 }, 'application/json', 'Accepted')
            )
            .mockResolvedValueOnce(
                createMockResponse(200, {
                    deliveries: [makeDelivery({ id: 'dlv_banner_1', event_id: 'evt_banner_1', status: 'succeeded', attempts: 4 })],
                })
            );

        await act(async () => {
            fireEvent.click(within(row).getByRole('button', { name: 'Reenviar' }));
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(within(dialog).getByText('Reenvio agendado com sucesso.')).toBeInTheDocument();

        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });
        expect(within(row).getByText('succeeded')).toBeInTheDocument();
        expect(within(dialog).queryByText('Reenvio agendado com sucesso.')).not.toBeInTheDocument();
    });

    it('preserves 409 conflict banner even after polling transitions delivery to terminal status', async () => {
        const dialog = await openModalWithDeliveries([makeDelivery({ id: 'dlv_409_keep', event_id: 'evt_409_keep' })]);

        vi.mocked(global.fetch)
            .mockResolvedValueOnce(
                createMockResponse(409, { error: 'delivery already queued' }, 'application/json', 'Conflict')
            )
            .mockResolvedValueOnce(
                createMockResponse(200, {
                    deliveries: [makeDelivery({ id: 'dlv_409_keep', event_id: 'evt_409_keep', status: 'in_flight', attempts: 6 })],
                })
            )
            .mockResolvedValueOnce(
                createMockResponse(200, {
                    deliveries: [makeDelivery({ id: 'dlv_409_keep', event_id: 'evt_409_keep', status: 'succeeded', attempts: 6 })],
                })
            );

        vi.useFakeTimers();
        await act(async () => {
            fireEvent.click(within(getDeliveryRow(dialog, 'evt_409_keep')).getByRole('button', { name: 'Reenviar' }));
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(within(dialog).getByText('Entrega já está em processamento ou na fila.')).toBeInTheDocument();

        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });

        expect(within(getDeliveryRow(dialog, 'evt_409_keep')).getByText('succeeded')).toBeInTheDocument();
        expect(within(dialog).getByText('Entrega já está em processamento ou na fila.')).toBeInTheDocument();
    });

    it('stops polling automatically when status reaches dead', async () => {
        const dialog = await openModalWithDeliveries([makeDelivery({ status: 'succeeded', attempts: 1 })]);

        vi.mocked(global.fetch)
            .mockResolvedValueOnce(
                createMockResponse(202, { id: 'dlv_dead_1', status: 'pending', attempts: 1 }, 'application/json', 'Accepted')
            )
            .mockResolvedValueOnce(
                createMockResponse(200, {
                    deliveries: [makeDelivery({ status: 'dead', attempts: 2 })],
                })
            );

        const row = getDeliveryRow(dialog, 'evt_dead_1');
        const resendButton = within(row).getByRole('button', { name: 'Reenviar' });

        vi.useFakeTimers();
        await act(async () => {
            fireEvent.click(resendButton);
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(within(row).getByText('pending')).toBeInTheDocument();
        expect(vi.mocked(global.fetch)).toHaveBeenCalledTimes(3);

        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });

        expect(within(row).getByText('dead')).toBeInTheDocument();
        expect(within(row).getByRole('button', { name: 'Reenviar' })).toBeEnabled();
        expect(vi.mocked(global.fetch)).toHaveBeenCalledTimes(4);

        await act(async () => {
            await vi.advanceTimersByTimeAsync(10000);
        });

        expect(vi.mocked(global.fetch)).toHaveBeenCalledTimes(4);
    });
});

describe('Webhooks Page - Status Sync', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockLocalStorage.getItem.mockReturnValue('mock-token');
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    const createMockResponse = (
        status: number,
        body: unknown,
        contentType = 'application/json',
        statusText = 'OK'
    ): Response => {
        const textBody = typeof body === 'string' ? body : JSON.stringify(body);
        return {
            ok: status >= 200 && status < 300,
            status,
            statusText,
            headers: new Headers({ 'content-type': contentType }),
            json: () => Promise.resolve(body),
            text: () => Promise.resolve(textBody),
        } as Response;
    };

    const webhookWithoutDelivery = {
        ...mockWebhooks[2],
        id: 'wh_sync_1',
        status: 'active',
        last_delivery_status: null,
    };

    const makeDelivery = (overrides: Partial<Delivery> = {}): Delivery => ({
        id: 'dlv_sync_1',
        event_id: 'evt_sync_1',
        endpoint_id: 'wh_sync_1',
        event_type: 'webhook.test',
        status: 'succeeded',
        attempts: 1,
        next_attempt_at: null,
        created_at: '2026-12-20T14:38:00Z',
        updated_at: '2026-12-20T14:38:02Z',
        ...overrides,
    });

    it('updates Nenhuma entrega badge to pending and succeeded after test event without reload', async () => {
        vi.mocked(global.fetch)
            .mockResolvedValueOnce(createMockResponse(200, [webhookWithoutDelivery]))
            .mockResolvedValueOnce(createMockResponse(202, { ok: true }, 'application/json', 'Accepted'))
            .mockResolvedValueOnce(createMockResponse(200, [webhookWithoutDelivery]))
            .mockResolvedValueOnce(createMockResponse(200, [{ ...webhookWithoutDelivery, last_delivery_status: 'pending' }]))
            .mockResolvedValueOnce(createMockResponse(200, [{ ...webhookWithoutDelivery, last_delivery_status: 'succeeded' }]));

        renderWithRouter();

        await waitFor(() => {
            expect(screen.getByText('Nenhuma entrega')).toBeInTheDocument();
        });

        vi.useFakeTimers();
        const testButton = screen.getByRole('button', { name: 'Enviar Teste' });
        await act(async () => {
            fireEvent.click(testButton);
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(screen.getByText('Nenhuma entrega')).toBeInTheDocument();
        expect(vi.mocked(global.fetch)).toHaveBeenCalledTimes(3);

        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });
        expect(screen.getByText('pending')).toBeInTheDocument();
        expect(vi.mocked(global.fetch)).toHaveBeenCalledTimes(4);

        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });
        expect(screen.getByText('succeeded')).toBeInTheDocument();
        expect(vi.mocked(global.fetch)).toHaveBeenCalledTimes(5);

        await act(async () => {
            await vi.advanceTimersByTimeAsync(10000);
        });
        expect(vi.mocked(global.fetch)).toHaveBeenCalledTimes(5);
    });

    it('syncs main table status badge when opening delivery history modal', async () => {
        vi.mocked(global.fetch)
            .mockResolvedValueOnce(createMockResponse(200, [webhookWithoutDelivery]))
            .mockResolvedValueOnce(createMockResponse(200, { deliveries: [makeDelivery({ status: 'succeeded' })] }));

        renderWithRouter();

        await waitFor(() => {
            expect(screen.getByText('Nenhuma entrega')).toBeInTheDocument();
        });

        const mainTable = screen.getByRole('table');
        await userEvent.click(screen.getByRole('button', { name: 'Ver Histórico' }));

        await waitFor(() => {
            expect(within(mainTable).getByText('succeeded')).toBeInTheDocument();
        });
        expect(within(mainTable).queryByText('Nenhuma entrega')).not.toBeInTheDocument();
    });

    it('syncs main table status badge during resend and modal polling', async () => {
        const deadWebhook = { ...webhookWithoutDelivery, last_delivery_status: 'dead' as const };
        vi.mocked(global.fetch)
            .mockResolvedValueOnce(createMockResponse(200, [deadWebhook]))
            .mockResolvedValueOnce(createMockResponse(200, { deliveries: [makeDelivery({ status: 'dead', attempts: 5 })] }))
            .mockResolvedValueOnce(createMockResponse(202, { id: 'dlv_sync_1', status: 'pending', attempts: 5 }, 'application/json', 'Accepted'))
            .mockResolvedValueOnce(createMockResponse(200, { deliveries: [makeDelivery({ status: 'succeeded', attempts: 6 })] }));

        renderWithRouter();

        await waitFor(() => {
            expect(screen.getByText('dead')).toBeInTheDocument();
        });

        const mainTable = screen.getByRole('table');
        await userEvent.click(screen.getByRole('button', { name: 'Ver Histórico' }));

        const dialog = await screen.findByRole('dialog');
        await waitFor(() => {
            expect(within(dialog).getByRole('button', { name: 'Reenviar' })).toBeEnabled();
        });

        vi.useFakeTimers();
        await act(async () => {
            fireEvent.click(within(dialog).getByRole('button', { name: 'Reenviar' }));
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(within(mainTable).getByText('pending')).toBeInTheDocument();
        expect(within(dialog).getByText('pending')).toBeInTheDocument();

        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });

        expect(within(mainTable).getByText('succeeded')).toBeInTheDocument();
        expect(within(dialog).getByText('succeeded')).toBeInTheDocument();
    });
});

describe('Webhooks Page - Delivery Attempts', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockLocalStorage.getItem.mockReturnValue('mock-token');
    });

    afterEach(() => {
        vi.useRealTimers();
        window.history.pushState({}, '', '/');
    });

    const createMockResponse = (
        status: number,
        body: unknown,
        contentType = 'application/json',
        statusText = 'OK'
    ): Response => {
        const isJson = contentType.includes('application/json');
        const textBody = typeof body === 'string' ? body : JSON.stringify(body);
        return {
            ok: status >= 200 && status < 300,
            status,
            statusText,
            headers: new Headers({ 'content-type': contentType }),
            json: isJson
                ? () => Promise.resolve(body)
                : () => Promise.reject(new Error('Not JSON')),
            text: () => Promise.resolve(textBody),
        } as Response;
    };

    const makeDelivery = (overrides: Partial<Delivery> = {}): Delivery => ({
        id: 'dlv_att_1',
        event_id: 'evt_att_1',
        endpoint_id: 'wh_1',
        event_type: 'bookmark.created',
        status: 'dead',
        attempts: 3,
        next_attempt_at: null,
        created_at: '2026-12-20T11:00:00Z',
        updated_at: '2026-12-20T11:05:00Z',
        ...overrides,
    });

    const getDeliveryRow = (dialog: HTMLElement, eventId: string): HTMLTableRowElement => {
        const row = within(dialog).getByText(eventId).closest('tr');
        if (!row) {
            throw new Error(`Row not found for event_id: ${eventId}`);
        }
        return row;
    };

    const openModalWithDeliveries = async (deliveries: Delivery[]) => {
        vi.mocked(global.fetch)
            .mockResolvedValueOnce(createMockResponse(200, mockWebhooks))
            .mockResolvedValueOnce(createMockResponse(200, { deliveries }));

        renderWithRouter();

        await waitFor(() => {
            expect(screen.queryByText('Carregando webhooks...')).not.toBeInTheDocument();
        });

        await userEvent.click(screen.getAllByRole('button', { name: 'Ver Histórico' })[0]);

        const dialog = await screen.findByRole('dialog');
        await waitFor(() => {
            expect(within(dialog).queryByText('Carregando histórico de entregas...')).not.toBeInTheDocument();
        });

        return dialog;
    };

    it('shows loading indicator and renders attempts including omitted status_code/error and error text', async () => {
        const delivery = makeDelivery({ id: 'dlv_att_1', event_id: 'evt_att_1' });
        const dialog = await openModalWithDeliveries([delivery]);

        const attempts: DeliveryAttempt[] = [
            {
                id: 10,
                delivery_id: 'dlv_att_1',
                attempt_number: 1,
                started_at: '2026-12-20T11:00:00Z',
                finished_at: '2026-12-20T11:00:01Z',
                error: 'dial tcp timeout <script>alert(1)</script>',
                duration_ms: 1000,
            },
            {
                id: 11,
                delivery_id: 'dlv_att_1',
                attempt_number: 2,
                started_at: '2026-12-20T11:01:00Z',
                finished_at: '2026-12-20T11:01:00.120Z',
                duration_ms: 120,
            },
            {
                id: 12,
                delivery_id: 'dlv_att_1',
                attempt_number: 3,
                started_at: '2026-12-20T11:02:00Z',
                finished_at: '2026-12-20T11:02:00.250Z',
                status_code: 200,
                duration_ms: 250,
            },
        ];

        let resolveAttempts: ((value: Response) => void) | undefined;
        vi.mocked(global.fetch).mockReturnValueOnce(
            new Promise<Response>((resolve) => {
                resolveAttempts = resolve;
            })
        );

        const row = getDeliveryRow(dialog, 'evt_att_1');
        await userEvent.click(within(row).getByRole('button', { name: 'Detalhes' }));

        expect(within(dialog).getByText('Carregando histórico de tentativas...')).toBeInTheDocument();

        const attemptsCall = vi.mocked(global.fetch).mock.calls[2];
        expect(attemptsCall[0]).toBe('/api/webhooks/deliveries/dlv_att_1/attempts');
        expect(attemptsCall[1]?.method).toBe('GET');

        await act(async () => {
            resolveAttempts?.(createMockResponse(200, { attempts }));
        });

        await waitFor(() => {
            expect(within(dialog).queryByText('Carregando histórico de tentativas...')).not.toBeInTheDocument();
        });

        const detailsSection = within(dialog).getByRole('region', { name: 'Detalhes da entrega' });
        const attemptRows = within(detailsSection).getAllByRole('row');
        // 1 header row + 3 attempt rows in backend order
        expect(attemptRows).toHaveLength(4);

        expect(within(attemptRows[1]).getByText('#1')).toBeInTheDocument();
        expect(within(attemptRows[1]).getByText('—')).toBeInTheDocument();
        expect(within(attemptRows[1]).getByText('1000 ms')).toBeInTheDocument();
        expect(within(attemptRows[1]).getByText('dial tcp timeout <script>alert(1)</script>')).toBeInTheDocument();

        expect(within(attemptRows[2]).getByText('#2')).toBeInTheDocument();
        expect(within(attemptRows[2]).getAllByText('—')).toHaveLength(2);
        expect(within(attemptRows[2]).getByText('120 ms')).toBeInTheDocument();

        expect(within(attemptRows[3]).getByText('#3')).toBeInTheDocument();
        expect(within(attemptRows[3]).getByText('200')).toBeInTheDocument();
        expect(within(attemptRows[3]).getByText('250 ms')).toBeInTheDocument();
        expect(within(attemptRows[3]).getByText('—')).toBeInTheDocument();
    });

    it('shows empty state when delivery has no attempts', async () => {
        const dialog = await openModalWithDeliveries([
            makeDelivery({ id: 'dlv_empty', event_id: 'evt_empty', attempts: 0 }),
        ]);

        vi.mocked(global.fetch).mockResolvedValueOnce(createMockResponse(200, { attempts: [] }));

        await userEvent.click(within(getDeliveryRow(dialog, 'evt_empty')).getByRole('button', { name: 'Detalhes' }));

        await waitFor(() => {
            expect(
                within(dialog).getByText('Ainda não há tentativas registradas para esta entrega.')
            ).toBeInTheDocument();
        });
    });

    it('shows API error message and retries successfully on Tentar novamente', async () => {
        const dialog = await openModalWithDeliveries([
            makeDelivery({ id: 'dlv_err', event_id: 'evt_err' }),
        ]);

        const retryAttempts: DeliveryAttempt[] = [
            {
                id: 99,
                delivery_id: 'dlv_err',
                attempt_number: 1,
                started_at: '2026-12-20T11:00:00Z',
                finished_at: '2026-12-20T11:00:00.080Z',
                status_code: 500,
                error: 'HTTP 500',
                duration_ms: 80,
            },
        ];

        vi.mocked(global.fetch)
            .mockResolvedValueOnce(
                createMockResponse(500, { error: 'failed to load attempts' }, 'application/json', 'Internal Server Error')
            )
            .mockResolvedValueOnce(createMockResponse(200, { attempts: retryAttempts }));

        await userEvent.click(within(getDeliveryRow(dialog, 'evt_err')).getByRole('button', { name: 'Detalhes' }));

        await waitFor(() => {
            expect(
                within(dialog).getByText('Erro ao carregar tentativas: failed to load attempts')
            ).toBeInTheDocument();
        });

        await userEvent.click(within(dialog).getByRole('button', { name: 'Tentar novamente' }));

        await waitFor(() => {
            expect(within(dialog).getByText('#1')).toBeInTheDocument();
        });
        expect(within(dialog).getByText('500')).toBeInTheDocument();
        expect(within(dialog).getByText('80 ms')).toBeInTheDocument();
        expect(within(dialog).getByText('HTTP 500')).toBeInTheDocument();
    });

    it('preserves global 401 redirect when fetching delivery attempts returns 401', async () => {
        const dialog = await openModalWithDeliveries([
            makeDelivery({ id: 'dlv_401', event_id: 'evt_401' }),
        ]);

        vi.mocked(global.fetch).mockResolvedValueOnce(
            createMockResponse(401, 'unauthorized', 'text/plain', 'Unauthorized')
        );

        await userEvent.click(within(getDeliveryRow(dialog, 'evt_401')).getByRole('button', { name: 'Detalhes' }));

        await waitFor(() => {
            expect(mockLocalStorage.removeItem).toHaveBeenCalledWith('token');
        });
        expect(window.location.pathname).toBe('/login');
        expect(within(dialog).queryByText(/Erro ao carregar tentativas/i)).not.toBeInTheDocument();
    });

    it('discards stale response when switching quickly to another delivery', async () => {
        const deliveryA = makeDelivery({ id: 'dlv_a', event_id: 'evt_a' });
        const deliveryB = makeDelivery({ id: 'dlv_b', event_id: 'evt_b' });
        const dialog = await openModalWithDeliveries([deliveryA, deliveryB]);

        let resolveA: ((value: Response) => void) | undefined;
        let resolveB: ((value: Response) => void) | undefined;
        vi.mocked(global.fetch)
            .mockReturnValueOnce(
                new Promise<Response>((resolve) => {
                    resolveA = resolve;
                })
            )
            .mockReturnValueOnce(
                new Promise<Response>((resolve) => {
                    resolveB = resolve;
                })
            );

        await userEvent.click(within(getDeliveryRow(dialog, 'evt_a')).getByRole('button', { name: 'Detalhes' }));
        await userEvent.click(within(getDeliveryRow(dialog, 'evt_b')).getByRole('button', { name: 'Detalhes' }));

        const attemptsB: DeliveryAttempt[] = [
            {
                id: 201,
                delivery_id: 'dlv_b',
                attempt_number: 1,
                started_at: '2026-12-20T12:00:00Z',
                finished_at: '2026-12-20T12:00:00.300Z',
                status_code: 204,
                duration_ms: 300,
            },
        ];
        const attemptsA: DeliveryAttempt[] = [
            {
                id: 101,
                delivery_id: 'dlv_a',
                attempt_number: 1,
                started_at: '2026-12-20T11:00:00Z',
                finished_at: '2026-12-20T11:00:01Z',
                error: 'stale error from delivery A',
                duration_ms: 999,
            },
        ];

        await act(async () => {
            resolveB?.(createMockResponse(200, { attempts: attemptsB }));
        });

        await waitFor(() => {
            expect(within(dialog).getByText('204')).toBeInTheDocument();
            expect(within(dialog).getByText('300 ms')).toBeInTheDocument();
        });

        await act(async () => {
            resolveA?.(createMockResponse(200, { attempts: attemptsA }));
        });

        expect(within(dialog).getByText('204')).toBeInTheDocument();
        expect(within(dialog).getByText('300 ms')).toBeInTheDocument();
        expect(within(dialog).queryByText('stale error from delivery A')).not.toBeInTheDocument();
        expect(within(dialog).queryByText('999 ms')).not.toBeInTheDocument();
    });

    it('discards pending attempts response when closing the modal and resets state', async () => {
        const dialog = await openModalWithDeliveries([
            makeDelivery({ id: 'dlv_close', event_id: 'evt_close' }),
        ]);

        let resolvePending: ((value: Response) => void) | undefined;
        vi.mocked(global.fetch).mockReturnValueOnce(
            new Promise<Response>((resolve) => {
                resolvePending = resolve;
            })
        );

        await userEvent.click(within(getDeliveryRow(dialog, 'evt_close')).getByRole('button', { name: 'Detalhes' }));
        expect(within(dialog).getByText('Carregando histórico de tentativas...')).toBeInTheDocument();

        await userEvent.click(within(dialog).getByRole('button', { name: 'Fechar' }));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

        await act(async () => {
            resolvePending?.(
                createMockResponse(200, {
                    attempts: [
                        {
                            id: 301,
                            delivery_id: 'dlv_close',
                            attempt_number: 1,
                            started_at: '2026-12-20T11:00:00Z',
                            finished_at: '2026-12-20T11:00:01Z',
                            error: 'late error after close',
                            duration_ms: 500,
                        },
                    ],
                })
            );
        });

        // Reopen modal and confirm details panel starts closed with no stale attempts
        vi.mocked(global.fetch).mockResolvedValueOnce(
            createMockResponse(200, {
                deliveries: [makeDelivery({ id: 'dlv_close', event_id: 'evt_close' })],
            })
        );
        await userEvent.click(screen.getAllByRole('button', { name: 'Ver Histórico' })[0]);
        const reopenedDialog = await screen.findByRole('dialog');
        await waitFor(() => {
            expect(within(reopenedDialog).queryByText('Carregando histórico de entregas...')).not.toBeInTheDocument();
        });
        expect(within(reopenedDialog).queryByText('Detalhes da entrega')).not.toBeInTheDocument();
        expect(within(reopenedDialog).queryByText('late error after close')).not.toBeInTheDocument();
    });

    it('does not double-fetch attempts immediately after resend, and refreshes once when polling detects change', async () => {
        const dialog = await openModalWithDeliveries([
            makeDelivery({ id: 'dlv_resend_att', event_id: 'evt_resend_att', status: 'dead', attempts: 1 }),
        ]);

        const initialAttempts: DeliveryAttempt[] = [
            {
                id: 401,
                delivery_id: 'dlv_resend_att',
                attempt_number: 1,
                started_at: '2026-12-20T11:00:00Z',
                finished_at: '2026-12-20T11:00:00.500Z',
                status_code: 500,
                error: 'first failure',
                duration_ms: 500,
            },
        ];
        const refreshedAttempts: DeliveryAttempt[] = [
            ...initialAttempts,
            {
                id: 402,
                delivery_id: 'dlv_resend_att',
                attempt_number: 2,
                started_at: '2026-12-20T11:05:00Z',
                finished_at: '2026-12-20T11:05:00.150Z',
                status_code: 200,
                duration_ms: 150,
            },
        ];

        vi.mocked(global.fetch)
            .mockResolvedValueOnce(createMockResponse(200, { attempts: initialAttempts }))
            .mockResolvedValueOnce(
                createMockResponse(202, { id: 'dlv_resend_att', status: 'pending', attempts: 1 }, 'application/json', 'Accepted')
            )
            .mockResolvedValueOnce(
                createMockResponse(200, {
                    deliveries: [makeDelivery({ id: 'dlv_resend_att', event_id: 'evt_resend_att', status: 'succeeded', attempts: 2 })],
                })
            )
            .mockResolvedValueOnce(createMockResponse(200, { attempts: refreshedAttempts }));

        const row = getDeliveryRow(dialog, 'evt_resend_att');
        await userEvent.click(within(row).getByRole('button', { name: 'Detalhes' }));

        await waitFor(() => {
            expect(within(dialog).getByText('first failure')).toBeInTheDocument();
        });

        vi.useFakeTimers();
        await act(async () => {
            fireEvent.click(within(row).getByRole('button', { name: 'Reenviar' }));
            await vi.advanceTimersByTimeAsync(0);
        });

        // 1: webhooks, 2: deliveries, 3: initial attempts, 4: POST resend — NO immediate GET attempts
        expect(vi.mocked(global.fetch)).toHaveBeenCalledTimes(4);
        expect(vi.mocked(global.fetch).mock.calls[3][0]).toBe(
            '/api/webhooks/deliveries/dlv_resend_att/resend'
        );
        expect(within(dialog).getByText('Reenvio agendado com sucesso.')).toBeInTheDocument();
        expect(within(dialog).getByText('first failure')).toBeInTheDocument();

        // After polling interval, deliveries updates to succeeded/attempts=2 and fetches attempts once
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });

        expect(vi.mocked(global.fetch)).toHaveBeenCalledTimes(6);
        expect(vi.mocked(global.fetch).mock.calls[4][0]).toBe(
            '/api/webhooks/deliveries?endpoint_id=wh_1&limit=50'
        );
        expect(vi.mocked(global.fetch).mock.calls[5][0]).toBe(
            '/api/webhooks/deliveries/dlv_resend_att/attempts'
        );
        expect(within(dialog).getByText('#2')).toBeInTheDocument();
        expect(within(dialog).getByText('150 ms')).toBeInTheDocument();
        expect(within(dialog).queryByText('Reenvio agendado com sucesso.')).not.toBeInTheDocument();
    });

    it('refreshes delivery status and attempts via Atualizar without clearing existing table rows', async () => {
        const dialog = await openModalWithDeliveries([
            makeDelivery({ id: 'dlv_ref', event_id: 'evt_ref', status: 'dead', attempts: 1 }),
        ]);

        const initialAttempts: DeliveryAttempt[] = [
            {
                id: 501,
                delivery_id: 'dlv_ref',
                attempt_number: 1,
                started_at: '2026-12-20T11:00:00Z',
                finished_at: '2026-12-20T11:00:00.500Z',
                status_code: 500,
                error: 'initial error',
                duration_ms: 500,
            },
        ];
        const updatedAttempts: DeliveryAttempt[] = [
            ...initialAttempts,
            {
                id: 502,
                delivery_id: 'dlv_ref',
                attempt_number: 2,
                started_at: '2026-12-20T11:02:00Z',
                finished_at: '2026-12-20T11:02:00.100Z',
                status_code: 200,
                duration_ms: 100,
            },
        ];

        vi.mocked(global.fetch)
            .mockResolvedValueOnce(createMockResponse(200, { attempts: initialAttempts }))
            .mockResolvedValueOnce(
                createMockResponse(202, { id: 'dlv_ref', status: 'pending', attempts: 1 }, 'application/json', 'Accepted')
            );

        const row = getDeliveryRow(dialog, 'evt_ref');
        await userEvent.click(within(row).getByRole('button', { name: 'Detalhes' }));
        await waitFor(() => {
            expect(within(dialog).getByText('initial error')).toBeInTheDocument();
        });

        await userEvent.click(within(row).getByRole('button', { name: 'Reenviar' }));
        await waitFor(() => {
            expect(within(dialog).getByText('Reenvio agendado com sucesso.')).toBeInTheDocument();
        });

        let resolveDeliveries!: (res: Response) => void;
        let resolveAttempts!: (res: Response) => void;
        vi.mocked(global.fetch)
            .mockReturnValueOnce(new Promise<Response>((resolve) => { resolveDeliveries = resolve; }))
            .mockReturnValueOnce(new Promise<Response>((resolve) => { resolveAttempts = resolve; }));

        const detailsSection = within(dialog).getByRole('region', { name: 'Detalhes da entrega' });
        const refreshButton = within(detailsSection).getByRole('button', { name: 'Atualizar' });
        await userEvent.click(refreshButton);

        // While refreshing: button is disabled and existing table rows remain visible (no flicker)
        expect(within(detailsSection).getByRole('button', { name: 'Atualizando...' })).toBeDisabled();
        expect(within(detailsSection).getByText('initial error')).toBeInTheDocument();
        expect(within(detailsSection).queryByText('Carregando histórico de tentativas...')).not.toBeInTheDocument();

        await act(async () => {
            resolveDeliveries(
                createMockResponse(200, {
                    deliveries: [makeDelivery({ id: 'dlv_ref', event_id: 'evt_ref', status: 'succeeded', attempts: 2 })],
                })
            );
            resolveAttempts(createMockResponse(200, { attempts: updatedAttempts }));
        });

        await waitFor(() => {
            expect(within(detailsSection).getByRole('button', { name: 'Atualizar' })).toBeEnabled();
        });
        expect(within(detailsSection).getByText('succeeded')).toBeInTheDocument();
        expect(within(detailsSection).getByText('#2')).toBeInTheDocument();
        expect(within(detailsSection).getByText('100 ms')).toBeInTheDocument();
        expect(within(dialog).queryByText('Reenvio agendado com sucesso.')).not.toBeInTheDocument();
    });

    it('discards out-of-order Atualizar response when switching to another delivery', async () => {
        const deliveryA = makeDelivery({ id: 'dlv_sw_a', event_id: 'evt_sw_a', status: 'dead', attempts: 1 });
        const deliveryB = makeDelivery({ id: 'dlv_sw_b', event_id: 'evt_sw_b', status: 'succeeded', attempts: 1 });
        const dialog = await openModalWithDeliveries([deliveryA, deliveryB]);

        vi.mocked(global.fetch).mockResolvedValueOnce(
            createMockResponse(200, {
                attempts: [
                    {
                        id: 601,
                        delivery_id: 'dlv_sw_a',
                        attempt_number: 1,
                        started_at: '2026-12-20T11:00:00Z',
                        finished_at: '2026-12-20T11:00:00.200Z',
                        error: 'error A',
                        duration_ms: 200,
                    },
                ],
            })
        );

        await userEvent.click(within(getDeliveryRow(dialog, 'evt_sw_a')).getByRole('button', { name: 'Detalhes' }));
        await waitFor(() => {
            expect(within(dialog).getByText('error A')).toBeInTheDocument();
        });

        let resolveRefreshDeliveries!: (res: Response) => void;
        let resolveRefreshAttemptsA!: (res: Response) => void;
        let resolveAttemptsB!: (res: Response) => void;

        vi.mocked(global.fetch)
            .mockReturnValueOnce(new Promise<Response>((resolve) => { resolveRefreshDeliveries = resolve; }))
            .mockReturnValueOnce(new Promise<Response>((resolve) => { resolveRefreshAttemptsA = resolve; }))
            .mockReturnValueOnce(new Promise<Response>((resolve) => { resolveAttemptsB = resolve; }));

        const detailsSection = within(dialog).getByRole('region', { name: 'Detalhes da entrega' });
        await userEvent.click(within(detailsSection).getByRole('button', { name: 'Atualizar' }));

        // Switch to delivery B while refresh of A is in flight
        await userEvent.click(within(getDeliveryRow(dialog, 'evt_sw_b')).getByRole('button', { name: 'Detalhes' }));

        await act(async () => {
            resolveAttemptsB(
                createMockResponse(200, {
                    attempts: [
                        {
                            id: 602,
                            delivery_id: 'dlv_sw_b',
                            attempt_number: 1,
                            started_at: '2026-12-20T12:00:00Z',
                            finished_at: '2026-12-20T12:00:00.090Z',
                            status_code: 201,
                            duration_ms: 90,
                        },
                    ],
                })
            );
        });

        await waitFor(() => {
            expect(within(dialog).getByText('201')).toBeInTheDocument();
            expect(within(dialog).getByText('90 ms')).toBeInTheDocument();
        });

        // Late resolution of delivery A's refresh must be discarded
        await act(async () => {
            resolveRefreshDeliveries(createMockResponse(200, { deliveries: [deliveryA, deliveryB] }));
            resolveRefreshAttemptsA(
                createMockResponse(200, {
                    attempts: [
                        {
                            id: 603,
                            delivery_id: 'dlv_sw_a',
                            attempt_number: 2,
                            started_at: '2026-12-20T11:05:00Z',
                            finished_at: '2026-12-20T11:05:00.888Z',
                            error: 'stale refresh from A',
                            duration_ms: 888,
                        },
                    ],
                })
            );
        });

        expect(within(dialog).getByText('201')).toBeInTheDocument();
        expect(within(dialog).queryByText('stale refresh from A')).not.toBeInTheDocument();
        expect(within(dialog).queryByText('888 ms')).not.toBeInTheDocument();
    });

    it('reactivates polling via Atualizar after max polling attempts expire while delivery stays active', async () => {
        const deadDelivery = makeDelivery({ id: 'dlv_poll_reset', event_id: 'evt_poll_reset', status: 'dead', attempts: 1 });
        const pendingDelivery = makeDelivery({ id: 'dlv_poll_reset', event_id: 'evt_poll_reset', status: 'pending', attempts: 1 });
        const dialog = await openModalWithDeliveries([deadDelivery]);

        vi.mocked(global.fetch).mockResolvedValueOnce(createMockResponse(200, { attempts: [] }));
        const row = getDeliveryRow(dialog, 'evt_poll_reset');
        await userEvent.click(within(row).getByRole('button', { name: 'Detalhes' }));
        await waitFor(() => {
            expect(within(dialog).getByText('Ainda não há tentativas registradas para esta entrega.')).toBeInTheDocument();
        });

        vi.useFakeTimers();

        // Trigger resend under fake timers so the polling timer uses fake timers
        vi.mocked(global.fetch).mockResolvedValueOnce(
            createMockResponse(202, { id: 'dlv_poll_reset', status: 'pending', attempts: 1 }, 'application/json', 'Accepted')
        );
        await act(async () => {
            fireEvent.click(within(row).getByRole('button', { name: 'Reenviar' }));
            await vi.advanceTimersByTimeAsync(0);
        });

        const callsBeforeExhaustion = vi.mocked(global.fetch).mock.calls.length;

        // Exhaust all 10 polling attempts with delivery still pending
        for (let i = 0; i < 10; i += 1) {
            vi.mocked(global.fetch).mockResolvedValueOnce(
                createMockResponse(200, { deliveries: [{ ...pendingDelivery }] })
            );
        }

        for (let i = 0; i < 10; i += 1) {
            await act(async () => {
                await vi.advanceTimersByTimeAsync(1500);
            });
        }

        const callsAfterExhaustion = vi.mocked(global.fetch).mock.calls.length;
        expect(callsAfterExhaustion).toBe(callsBeforeExhaustion + 10);

        // Advancing further does not poll because limit (10) was reached
        await act(async () => {
            await vi.advanceTimersByTimeAsync(5000);
        });
        expect(vi.mocked(global.fetch).mock.calls.length).toBe(callsAfterExhaustion);

        // Clicking Atualizar resets poll counter and fetches deliveries + attempts
        vi.mocked(global.fetch)
            .mockResolvedValueOnce(createMockResponse(200, { deliveries: [{ ...pendingDelivery }] }))
            .mockResolvedValueOnce(createMockResponse(200, { attempts: [] }))
            // Next polling tick succeeds and fetches updated attempts
            .mockResolvedValueOnce(
                createMockResponse(200, {
                    deliveries: [{ ...pendingDelivery, status: 'succeeded', attempts: 2 }],
                })
            )
            .mockResolvedValueOnce(
                createMockResponse(200, {
                    attempts: [
                        {
                            id: 701,
                            delivery_id: 'dlv_poll_reset',
                            attempt_number: 2,
                            started_at: '2026-12-20T12:10:00Z',
                            finished_at: '2026-12-20T12:10:00.075Z',
                            status_code: 200,
                            duration_ms: 75,
                        },
                    ],
                })
            );

        const detailsSection = within(dialog).getByRole('region', { name: 'Detalhes da entrega' });
        await act(async () => {
            fireEvent.click(within(detailsSection).getByRole('button', { name: 'Atualizar' }));
            await vi.advanceTimersByTimeAsync(0);
        });

        expect(vi.mocked(global.fetch).mock.calls.length).toBe(callsAfterExhaustion + 2);

        // Polling is active again after 1500ms and transitions to succeeded
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });

        expect(within(detailsSection).getByText('succeeded')).toBeInTheDocument();
        expect(within(detailsSection).getByText('75 ms')).toBeInTheDocument();
        expect(within(dialog).queryByText('Reenvio agendado com sucesso.')).not.toBeInTheDocument();
    });

    it('does not re-fetch attempts if modal closes before resend completes', async () => {
        const dialog = await openModalWithDeliveries([
            makeDelivery({ id: 'dlv_resend_close', event_id: 'evt_resend_close', status: 'dead', attempts: 1 }),
        ]);

        let resolveResend: ((value: Response) => void) | undefined;
        vi.mocked(global.fetch)
            .mockResolvedValueOnce(createMockResponse(200, { attempts: [] }))
            .mockReturnValueOnce(
                new Promise<Response>((resolve) => {
                    resolveResend = resolve;
                })
            );

        const row = getDeliveryRow(dialog, 'evt_resend_close');
        await userEvent.click(within(row).getByRole('button', { name: 'Detalhes' }));

        await waitFor(() => {
            expect(
                within(dialog).getByText('Ainda não há tentativas registradas para esta entrega.')
            ).toBeInTheDocument();
        });

        await userEvent.click(within(row).getByRole('button', { name: 'Reenviar' }));
        await userEvent.click(within(dialog).getByRole('button', { name: 'Fechar' }));

        await act(async () => {
            resolveResend?.(
                createMockResponse(202, { id: 'dlv_resend_close', status: 'pending', attempts: 1 }, 'application/json', 'Accepted')
            );
        });

        // 1: webhooks, 2: deliveries, 3: initial attempts, 4: resend — no 5th fetch
        expect(vi.mocked(global.fetch)).toHaveBeenCalledTimes(4);
    });

    it('displays Delivery ID, Event ID, and Evento in Detalhes da entrega', async () => {
        const delivery = makeDelivery({
            id: 'dlv_ids_1',
            event_id: 'evt_ids_999',
            event_type: 'bookmark.updated',
        });
        const dialog = await openModalWithDeliveries([delivery]);

        vi.mocked(global.fetch).mockResolvedValueOnce(createMockResponse(200, { attempts: [] }));

        const row = getDeliveryRow(dialog, 'evt_ids_999');
        expect(within(row).getByText('evt_ids_999')).toHaveAttribute('title', 'Event ID');

        await userEvent.click(within(row).getByRole('button', { name: 'Detalhes' }));

        const detailsSection = await within(dialog).findByRole('region', { name: 'Detalhes da entrega' });
        expect(within(detailsSection).getByText('Delivery ID: dlv_ids_1')).toBeInTheDocument();
        expect(within(detailsSection).getByText('Event ID: evt_ids_999')).toBeInTheDocument();
        expect(within(detailsSection).getByText('Evento: bookmark.updated')).toBeInTheDocument();
    });

    it('shows non-destructive refresh warning when GET deliveries fails on Atualizar and clears on next successful refresh', async () => {
        const delivery = makeDelivery({
            id: 'dlv_ref_err',
            event_id: 'evt_ref_err',
            status: 'dead',
            attempts: 1,
        });
        const dialog = await openModalWithDeliveries([delivery]);

        const initialAttempts: DeliveryAttempt[] = [
            {
                id: 801,
                delivery_id: 'dlv_ref_err',
                attempt_number: 1,
                started_at: '2026-12-20T11:00:00Z',
                finished_at: '2026-12-20T11:00:00.200Z',
                status_code: 500,
                error: 'upstream timeout',
                duration_ms: 200,
            },
        ];

        vi.mocked(global.fetch)
            .mockResolvedValueOnce(createMockResponse(200, { attempts: initialAttempts }))
            // First Atualizar: GET deliveries fails, GET attempts succeeds
            .mockResolvedValueOnce(
                createMockResponse(503, { error: 'service temporarily unavailable' }, 'application/json', 'Service Unavailable')
            )
            .mockResolvedValueOnce(createMockResponse(200, { attempts: initialAttempts }))
            // Second Atualizar: both succeed
            .mockResolvedValueOnce(
                createMockResponse(200, {
                    deliveries: [makeDelivery({ id: 'dlv_ref_err', event_id: 'evt_ref_err', status: 'succeeded', attempts: 2 })],
                })
            )
            .mockResolvedValueOnce(createMockResponse(200, { attempts: initialAttempts }));

        const row = getDeliveryRow(dialog, 'evt_ref_err');
        await userEvent.click(within(row).getByRole('button', { name: 'Detalhes' }));
        await waitFor(() => {
            expect(within(dialog).getByText('upstream timeout')).toBeInTheDocument();
        });

        const detailsSection = within(dialog).getByRole('region', { name: 'Detalhes da entrega' });
        await userEvent.click(within(detailsSection).getByRole('button', { name: 'Atualizar' }));

        await waitFor(() => {
            expect(
                within(detailsSection).getByText(/Não foi possível atualizar o status da entrega: service temporarily unavailable/)
            ).toBeInTheDocument();
        });

        // Table and details remain visible (non-destructive)
        expect(within(dialog).getByText('evt_ref_err')).toBeInTheDocument();
        expect(within(detailsSection).getByText('upstream timeout')).toBeInTheDocument();
        expect(within(dialog).queryByText(/Erro ao carregar entregas:/)).not.toBeInTheDocument();

        // Successful Atualizar clears the inline warning
        await userEvent.click(within(detailsSection).getByRole('button', { name: 'Atualizar' }));

        await waitFor(() => {
            expect(
                within(detailsSection).queryByText(/Não foi possível atualizar o status da entrega:/)
            ).not.toBeInTheDocument();
        });
        expect(within(detailsSection).getByText('succeeded')).toBeInTheDocument();
    });

    it('prevents a delayed GET deliveries started before Reenviar from overwriting optimistic pending back to dead', async () => {
        const delivery = makeDelivery({
            id: 'dlv_race_1',
            event_id: 'evt_race_1',
            status: 'dead',
            attempts: 3,
        });
        const dialog = await openModalWithDeliveries([delivery]);

        vi.mocked(global.fetch).mockResolvedValueOnce(createMockResponse(200, { attempts: [] }));

        const row = getDeliveryRow(dialog, 'evt_race_1');
        await userEvent.click(within(row).getByRole('button', { name: 'Detalhes' }));
        await waitFor(() => {
            expect(
                within(dialog).getByText('Ainda não há tentativas registradas para esta entrega.')
            ).toBeInTheDocument();
        });

        let resolveStaleDeliveries!: (res: Response) => void;
        let resolveRefreshAttempts!: (res: Response) => void;
        vi.mocked(global.fetch)
            .mockReturnValueOnce(new Promise<Response>((resolve) => { resolveStaleDeliveries = resolve; }))
            .mockReturnValueOnce(new Promise<Response>((resolve) => { resolveRefreshAttempts = resolve; }))
            .mockResolvedValueOnce(
                createMockResponse(202, { id: 'dlv_race_1', status: 'pending', attempts: 3 }, 'application/json', 'Accepted')
            );

        const detailsSection = within(dialog).getByRole('region', { name: 'Detalhes da entrega' });
        await userEvent.click(within(detailsSection).getByRole('button', { name: 'Atualizar' }));

        // User clicks Reenviar while Atualizar's GET deliveries is still in flight
        await userEvent.click(within(row).getByRole('button', { name: 'Reenviar' }));

        await waitFor(() => {
            expect(within(row).getByText('pending')).toBeInTheDocument();
            expect(within(detailsSection).getByText('pending')).toBeInTheDocument();
        });

        // Stale GET deliveries (still reporting dead) resolves after Reenviar
        await act(async () => {
            resolveStaleDeliveries(
                createMockResponse(200, {
                    deliveries: [makeDelivery({ id: 'dlv_race_1', event_id: 'evt_race_1', status: 'dead', attempts: 3 })],
                })
            );
            resolveRefreshAttempts(createMockResponse(200, { attempts: [] }));
        });

        // Optimistic pending status is preserved and not overwritten back to dead
        expect(within(row).getByText('pending')).toBeInTheDocument();
        expect(within(detailsSection).getByText('pending')).toBeInTheDocument();
        expect(within(row).queryByText('dead')).not.toBeInTheDocument();
        expect(within(row).getByRole('button', { name: 'Reenviar' })).toBeDisabled();
    });

    it('pauses polling while Atualizar is in flight and resumes once Atualizar finishes if delivery stays active', async () => {
        const pendingDelivery = makeDelivery({
            id: 'dlv_poll_pause',
            event_id: 'evt_poll_pause',
            status: 'pending',
            attempts: 1,
        });
        const dialog = await openModalWithDeliveries([pendingDelivery]);

        vi.mocked(global.fetch).mockResolvedValueOnce(createMockResponse(200, { attempts: [] }));
        await userEvent.click(within(getDeliveryRow(dialog, 'evt_poll_pause')).getByRole('button', { name: 'Detalhes' }));
        await waitFor(() => {
            expect(
                within(dialog).getByText('Ainda não há tentativas registradas para esta entrega.')
            ).toBeInTheDocument();
        });

        vi.useFakeTimers();

        let resolveRefreshDeliveries!: (res: Response) => void;
        let resolveRefreshAttempts!: (res: Response) => void;
        vi.mocked(global.fetch)
            .mockReturnValueOnce(new Promise<Response>((resolve) => { resolveRefreshDeliveries = resolve; }))
            .mockReturnValueOnce(new Promise<Response>((resolve) => { resolveRefreshAttempts = resolve; }));

        const detailsSection = within(dialog).getByRole('region', { name: 'Detalhes da entrega' });
        await act(async () => {
            fireEvent.click(within(detailsSection).getByRole('button', { name: 'Atualizar' }));
            await vi.advanceTimersByTimeAsync(0);
        });

        const callsDuringRefresh = vi.mocked(global.fetch).mock.calls.length;

        // Advancing past polling interval while refreshingDetails is true must NOT trigger polling
        await act(async () => {
            await vi.advanceTimersByTimeAsync(5000);
        });
        expect(vi.mocked(global.fetch).mock.calls.length).toBe(callsDuringRefresh);

        // Finish Atualizar with delivery still pending
        vi.mocked(global.fetch)
            .mockResolvedValueOnce(
                createMockResponse(200, {
                    deliveries: [makeDelivery({ id: 'dlv_poll_pause', event_id: 'evt_poll_pause', status: 'succeeded', attempts: 2 })],
                })
            )
            .mockResolvedValueOnce(createMockResponse(200, { attempts: [] }));

        await act(async () => {
            resolveRefreshDeliveries(createMockResponse(200, { deliveries: [pendingDelivery] }));
            resolveRefreshAttempts(createMockResponse(200, { attempts: [] }));
            await vi.advanceTimersByTimeAsync(0);
        });

        // Polling resumes after Atualizar completes and picks up succeeded after 1500ms
        await act(async () => {
            await vi.advanceTimersByTimeAsync(1500);
        });

        expect(within(detailsSection).getByText('succeeded')).toBeInTheDocument();
        expect(vi.mocked(global.fetch).mock.calls.length).toBe(callsDuringRefresh + 2);
    });
});
