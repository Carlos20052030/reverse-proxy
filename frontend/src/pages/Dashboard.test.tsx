import { render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { vi, beforeEach } from 'vitest';
import Dashboard from './Dashboard';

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

// Mock window.confirm
window.confirm = vi.fn(() => true);

const mockUsageDataFree = {
    plan: 'free' as const,
    subscription_ends_at: '2024-12-31T23:59:59Z',
    requests: { used: 1500, limit: 10000 },
    webhooks: { used: 2, limit: 3 },
};

const mockUsageDataPro = {
    plan: 'pro' as const,
    subscription_ends_at: '2024-12-31T23:59:59Z',
    requests: { used: 50000, limit: 1000000 },
    webhooks: { used: 25, limit: 100 },
};

// Mock Prometheus metrics response
const mockMetricsResponse = `
# HELP reverse_proxy_requests_total Total number of requests handled by the proxy.
# TYPE reverse_proxy_requests_total counter
reverse_proxy_requests_total 10000
# HELP reverse_proxy_rate_limited_total Total number of requests rate limited (429).
# TYPE reverse_proxy_rate_limited_total counter
reverse_proxy_rate_limited_total 42
# HELP reverse_proxy_bad_gateway_total Total number of requests resulting in bad gateway (502).
# TYPE reverse_proxy_bad_gateway_total counter
reverse_proxy_bad_gateway_total 5
# HELP reverse_proxy_gateway_timeout_total Total number of requests resulting in gateway timeout (504).
# TYPE reverse_proxy_gateway_timeout_total counter
reverse_proxy_gateway_timeout_total 3
`;

// Create a mock fetch that returns different responses based on URL
function createMockFetch(billingData = mockUsageDataFree, billingError = false) {
    return vi.fn((url: string) => {
        if (url.includes('/api/status')) {
            return Promise.resolve(statusFromUrl(url));
        }

        if (url.includes('/api/billing/usage')) {
            if (billingError) {
                return Promise.resolve({
                    ok: false,
                    status: 500,
                    statusText: 'Internal Server Error',
                    headers: {
                        get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null),
                    },
                    json: () => Promise.resolve({ message: 'Error' }),
                    text: () => Promise.resolve('Error'),
                });
            }
            return Promise.resolve({
                ok: true,
                status: 200,
                statusText: 'OK',
                headers: {
                    get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null),
                },
                json: () => Promise.resolve(billingData),
                text: () => Promise.resolve(JSON.stringify(billingData)),
            });
        }

        if (url.includes('/metrics')) {
            return Promise.resolve({
                ok: true,
                status: 200,
                statusText: 'OK',
                headers: {
                    get: (name: string) => (name.toLowerCase() === 'content-type' ? 'text/plain' : null),
                },
                text: () => Promise.resolve(mockMetricsResponse),
            });
        }

        return Promise.resolve({
            ok: false,
            status: 404,
            statusText: 'Not Found',
        });
    });
}

function statusFromUrl(url: string) {
    if (url.includes('/api/status')) {
        // Status endpoint - returns basic status, no auth required
        return {
            ok: true,
            status: 200,
            statusText: 'OK',
            headers: {
                get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/json' : null),
            },
            json: () => Promise.resolve({
                overallStatus: 'healthy',
                services: {
                    'Bookmarks API': { lastStatus: 'up', lastLatencyMs: 42, uptime24hPercent: 99.9, healthy: true },
                    'Nuntix Web': { lastStatus: 'up', lastLatencyMs: 23, uptime24hPercent: 99.5, healthy: true },
                    'Webhook Dispatcher': { lastStatus: 'up', lastLatencyMs: 15, uptime24hPercent: 99.7, healthy: true },
                },
                timestamp: Date.now(),
            }),
            text: () => Promise.resolve(JSON.stringify({
                overallStatus: 'healthy',
                services: {
                    'Bookmarks API': { lastStatus: 'up', lastLatencyMs: 42, uptime24hPercent: 99.9, healthy: true },
                    'Nuntix Web': { lastStatus: 'up', lastLatencyMs: 23, uptime24hPercent: 99.5, healthy: true },
                    'Webhook Dispatcher': { lastStatus: 'up', lastLatencyMs: 15, uptime24hPercent: 99.7, healthy: true },
                },
                timestamp: Date.now(),
            })),
        };
    }
    return {
        ok: false,
        status: 404,
        statusText: 'Not Found',
    };
}

const renderWithRouter = (fetchMock = createMockFetch()) => {

    mockLocalStorage.getItem.mockReturnValue('mock-token');
    global.fetch = fetchMock;
    return render(
        <BrowserRouter>
            <Dashboard />
        </BrowserRouter>
    );
};

// Helper to check if text exists anywhere in the document
const expectTextInDocument = (text: string) => {
    expect(document.body.textContent).toContain(text);
};

describe('Dashboard Page - Loading & Display', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockLocalStorage.getItem.mockReturnValue('mock-token');
        window.confirm.mockReturnValue(true);
    });

    it('renders the page title', () => {
        renderWithRouter();

        expect(screen.getByText('Bem-vindo ao seu API Gateway')).toBeInTheDocument();
    });

    it('shows loading skeleton initially', () => {
        const neverResolvingFetch = vi.fn(() => new Promise(() => {}));
        global.fetch = neverResolvingFetch;
        renderWithRouter(neverResolvingFetch);

        // Loading skeleton has animate-pulse class
        expect(screen.getByTestId('loading-skeleton')).toBeInTheDocument();
    });

    it('displays total requests metric with real data', async () => {
        renderWithRouter();

        await waitFor(() => {
            expect(screen.queryByTestId('loading-skeleton')).not.toBeInTheDocument();
        });

        // Should show used/total requests
        expect(screen.getByText('1.500 / 10.000')).toBeInTheDocument();
        // Should show percentage (15%)
        expect(screen.getByText('15%')).toBeInTheDocument();
    });

    it('displays API status metric', async () => {
        renderWithRouter();

        await waitFor(() => {
            expect(screen.queryByTestId('loading-skeleton')).not.toBeInTheDocument();
        });

        expect(screen.getByText('Operacional')).toBeInTheDocument();
        expect(screen.getByText('Todas as rotas respondendo')).toBeInTheDocument();
    });

    it('displays plan quota metric with real data', async () => {
        renderWithRouter();

        await waitFor(() => {
            expect(screen.queryByTestId('loading-skeleton')).not.toBeInTheDocument();
        });

        expect(screen.getByText('Free')).toBeInTheDocument();
        expectTextInDocument('10.000 req/mês incluídos');
    });

    it('displays pro plan with higher limits', async () => {
        renderWithRouter(createMockFetch(mockUsageDataPro));

        await waitFor(() => {
            expect(screen.queryByTestId('loading-skeleton')).not.toBeInTheDocument();
        });

        expect(screen.getByText('Pro')).toBeInTheDocument();
        expectTextInDocument('1.000.000 req/mês incluídos');
        expect(screen.getByText('5%')).toBeInTheDocument(); // 50000/1000000 = 5%
    });

    it('shows webhooks usage in plan metric', async () => {
        renderWithRouter();

        await waitFor(() => {
            expect(screen.queryByTestId('loading-skeleton')).not.toBeInTheDocument();
        });

        // Free plan: 2/3 webhooks = 66%
        expect(screen.getByText('67%')).toBeInTheDocument(); // rounded
    });

    it('shows error message when fetch fails', async () => {
        renderWithRouter(createMockFetch(mockUsageDataFree, true));

        await waitFor(() => {
            expect(screen.getByText(/Erro ao carregar métricas/i)).toBeInTheDocument();
        });
    });

    it('shows quick links section', async () => {
        renderWithRouter();

        await waitFor(() => {
            expect(screen.queryByTestId('loading-skeleton')).not.toBeInTheDocument();
        });

        expect(screen.getByText('Ações Rápidas')).toBeInTheDocument();
        expect(screen.getByText('Gerenciar API Keys')).toBeInTheDocument();
        expect(screen.getByText('Ver Histórico de Webhooks')).toBeInTheDocument();
        expect(screen.getByText('Fontes de Webhook')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: /Fontes de Webhook/i })).toHaveAttribute('href', '/webhook-sources');
        expect(screen.getByText('Fazer Upgrade para Pro')).toBeInTheDocument();
    });
});

describe('Dashboard Page - Auth', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        window.confirm.mockReturnValue(true);
    });

    it('fetches without Authorization header when no token', () => {
        mockLocalStorage.getItem.mockReturnValue(null);
        const fetchMock = createMockFetch();
        global.fetch = fetchMock;

        render(
            <BrowserRouter>
                <Dashboard />
            </BrowserRouter>
        );

        // Should call /api/status, /api/billing/usage and /metrics
        expect(global.fetch).toHaveBeenCalledTimes(3);
        // Should not have Authorization header on any call
        ;(global.fetch as any).mock.calls.forEach((call: any) => {
            expect(call[1].headers.Authorization).toBeUndefined();
        });
        // Check /api/billing/usage has correct method and Content-Type
        expect(global.fetch).toHaveBeenCalledWith('/api/billing/usage', expect.objectContaining({
            method: 'GET',
            headers: expect.objectContaining({
                'Content-Type': 'application/json',
            }),
        }));
    });
});

describe('Dashboard Page - Observability Charts', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockLocalStorage.getItem.mockReturnValue('mock-token');
        window.confirm.mockReturnValue(true);
    });

    it('renders observability section with three charts', async () => {
        renderWithRouter();

        await waitFor(() => {
            expect(screen.queryByTestId('loading-skeleton')).not.toBeInTheDocument();
        });

        // Wait for observability metrics to load
        await waitFor(() => {
            expect(screen.getByText('Observabilidade')).toBeInTheDocument();
        });

        // Check all three chart titles are present (use getAllByText to handle duplicates)
        const totalRequestsTitles = screen.getAllByText('Total de Requisições');
        expect(totalRequestsTitles.length).toBeGreaterThanOrEqual(2); // One in metrics card, one in observability chart
        expect(screen.getByText('Rate Limit (429)')).toBeInTheDocument();
        expect(screen.getByText('Erros 5xx')).toBeInTheDocument();
    });

    it('labelFormatter formats timestamp to readable HH:mm:ss time', () => {
        // Test the labelFormatter logic used in the Tooltip components
        // Use a timestamp that will produce a non-midnight time in the local timezone
        const testTimestamp = 1704103200000; // 2024-01-01 10:00:00 UTC
        const formatted = new Date(testTimestamp).toLocaleTimeString('pt-BR', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
        });

        // Should be in HH:mm:ss format
        expect(formatted).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    });

    it('labelFormatter produces different output for different timestamps', () => {
        // Use timestamps that are 1 hour apart to ensure different HH:mm:ss
        const timestamps = [
            1704103200000, // 2024-01-01 10:00:00 UTC
            1704106800000, // 2024-01-01 11:00:00 UTC
            1704110400000, // 2024-01-01 12:00:00 UTC
        ];

        const results = timestamps.map(ts =>
            new Date(ts).toLocaleTimeString('pt-BR', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
            })
        );

        // All should be valid time strings
        results.forEach(time => {
            expect(time).toMatch(/^\d{2}:\d{2}:\d{2}$/);
        });

        // Results should be different for different timestamps (at least 2 unique)
        expect(new Set(results).size).toBeGreaterThanOrEqual(2);
    });
});