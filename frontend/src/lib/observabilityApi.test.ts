import { describe, it, expect, vi, beforeEach } from 'vitest';
import { parsePrometheusMetrics, fetchObservabilityMetrics } from './observabilityApi';

// Mock fetch globally
global.fetch = vi.fn();

describe('observabilityApi - parsePrometheusMetrics', () => {
    it('parses all metrics correctly', () => {
        const prometheusText = `
# HELP reverse_proxy_requests_total Total number of requests handled by the proxy.
# TYPE reverse_proxy_requests_total counter
reverse_proxy_requests_total 1000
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

        const result = parsePrometheusMetrics(prometheusText);

        expect(result.totalRequests).toBe(1000);
        expect(result.rateLimited429).toBe(42);
        expect(result.badGateway502).toBe(5);
        expect(result.gatewayTimeout504).toBe(3);
    });

    it('handles missing metrics gracefully (defaults to 0)', () => {
        const prometheusText = `
# HELP reverse_proxy_requests_total Total number of requests handled by the proxy.
# TYPE reverse_proxy_requests_total counter
reverse_proxy_requests_total 100
`;

        const result = parsePrometheusMetrics(prometheusText);

        expect(result.totalRequests).toBe(100);
        expect(result.rateLimited429).toBe(0);
        expect(result.badGateway502).toBe(0);
        expect(result.gatewayTimeout504).toBe(0);
    });

    it('ignores comments and empty lines', () => {
        const prometheusText = `
# HELP reverse_proxy_requests_total Total number of requests handled by the proxy.
# TYPE reverse_proxy_requests_total counter

reverse_proxy_requests_total 500

# Some other comment
reverse_proxy_rate_limited_total 10
`;

        const result = parsePrometheusMetrics(prometheusText);

        expect(result.totalRequests).toBe(500);
        expect(result.rateLimited429).toBe(10);
    });

    it('handles metrics with timestamps', () => {
        const prometheusText = `
reverse_proxy_requests_total 1000 1699999999999
reverse_proxy_rate_limited_total 50 1699999999999
`;

        const result = parsePrometheusMetrics(prometheusText);

        expect(result.totalRequests).toBe(1000);
        expect(result.rateLimited429).toBe(50);
    });

    it('handles empty input', () => {
        const result = parsePrometheusMetrics('');
        expect(result.totalRequests).toBe(0);
        expect(result.rateLimited429).toBe(0);
        expect(result.badGateway502).toBe(0);
        expect(result.gatewayTimeout504).toBe(0);
    });

    it('handles only comments', () => {
        const prometheusText = `
# HELP test_metric Test metric
# TYPE test_metric counter
`;
        const result = parsePrometheusMetrics(prometheusText);
        expect(result.totalRequests).toBe(0);
    });
});

describe('observabilityApi - fetchObservabilityMetrics', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('fetches and parses metrics successfully', async () => {
        const prometheusText = `
reverse_proxy_requests_total 1234
reverse_proxy_rate_limited_total 56
reverse_proxy_bad_gateway_total 7
reverse_proxy_gateway_timeout_total 8
`;

        (global.fetch as any).mockResolvedValueOnce({
            ok: true,
            status: 200,
            statusText: 'OK',
            text: () => Promise.resolve(prometheusText),
        });

        const result = await fetchObservabilityMetrics();

        expect(global.fetch).toHaveBeenCalledWith('/metrics', {
            method: 'GET',
            headers: { 'Accept': 'text/plain' },
        });
        expect(result.totalRequests).toBe(1234);
        expect(result.rateLimited429).toBe(56);
        expect(result.badGateway502).toBe(7);
        expect(result.gatewayTimeout504).toBe(8);
    });

    it('throws error on failed response', async () => {
        (global.fetch as any).mockResolvedValueOnce({
            ok: false,
            status: 500,
            statusText: 'Internal Server Error',
        });

        await expect(fetchObservabilityMetrics()).rejects.toThrow('Failed to fetch metrics: 500 Internal Server Error');
    });

    it('throws error on network failure', async () => {
        (global.fetch as any).mockRejectedValueOnce(new Error('Network error'));

        await expect(fetchObservabilityMetrics()).rejects.toThrow('Network error');
    });
});