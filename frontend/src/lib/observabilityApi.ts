// No imports needed from api

/**
 * Prometheus metrics response types
 */
export interface PrometheusMetric {
    name: string;
    help: string;
    type: string;
    value: number;
}

/**
 * Parsed observability metrics from /metrics endpoint
 */
export interface ObservabilityMetrics {
    totalRequests: number;
    rateLimited429: number;
    badGateway502: number;
    gatewayTimeout504: number;
}

/**
 * Time series data point for charts
 */
export interface TimeSeriesPoint {
    timestamp: number;
    value: number;
}

/**
 * Extended metrics with time series data for charts
 */
export interface ObservabilityMetricsWithHistory extends ObservabilityMetrics {
    // Time series data (last 60 points = 30 minutes at 30s interval)
    requestsHistory: TimeSeriesPoint[];
    rateLimitedHistory: TimeSeriesPoint[];
    badGatewayHistory: TimeSeriesPoint[];
    gatewayTimeoutHistory: TimeSeriesPoint[];
}

/**
 * Fetches and parses Prometheus metrics from the proxy /metrics endpoint
 */
export async function fetchObservabilityMetrics(): Promise<ObservabilityMetrics> {
    const response = await fetch('/metrics', {
        method: 'GET',
        headers: {
            'Accept': 'text/plain',
        },
    });

    if (!response.ok) {
        throw new Error(`Failed to fetch metrics: ${response.status} ${response.statusText}`);
    }

    const text = await response.text();
    return parsePrometheusMetrics(text);
}

/**
 * Parses Prometheus text format metrics
 * Example format:
 * # HELP reverse_proxy_requests_total Total number of requests handled by the proxy.
 * # TYPE reverse_proxy_requests_total counter
 * reverse_proxy_requests_total 42
 */
export function parsePrometheusMetrics(text: string): ObservabilityMetrics {
    const metrics: ObservabilityMetrics = {
        totalRequests: 0,
        rateLimited429: 0,
        badGateway502: 0,
        gatewayTimeout504: 0,
    };

    const lines = text.split('\n');

    for (const line of lines) {
        const trimmed = line.trim();
        // Skip comments and empty lines
        if (trimmed.startsWith('#') || trimmed === '') {
            continue;
        }

        // Parse metric line: metric_name value [timestamp]
        const parts = trimmed.split(/\s+/);
        if (parts.length < 2) {
            continue;
        }

        const metricName = parts[0];
        const value = parseFloat(parts[1]);

        if (isNaN(value)) {
            continue;
        }

        switch (metricName) {
            case 'reverse_proxy_requests_total':
                metrics.totalRequests = value;
                break;
            case 'reverse_proxy_rate_limited_total':
                metrics.rateLimited429 = value;
                break;
            case 'reverse_proxy_bad_gateway_total':
                metrics.badGateway502 = value;
                break;
            case 'reverse_proxy_gateway_timeout_total':
                metrics.gatewayTimeout504 = value;
                break;
        }
    }

    return metrics;
}

/**
 * Hook for fetching observability metrics with polling and time series tracking
 */
export interface UseObservabilityMetricsOptions {
    pollingIntervalMs?: number;
    enabled?: boolean;
    maxHistoryPoints?: number;
}

export interface UseObservabilityMetricsResult {
    metrics: ObservabilityMetricsWithHistory | null;
    loading: boolean;
    error: string | null;
    refetch: () => Promise<void>;
}

import { useEffect, useState, useCallback, useRef } from 'react';

/**
 * Calculates delta for monotonic counter with protection against counter reset
 * If current < previous, assumes counter was reset (e.g., container restart)
 * and returns current value as the delta (treating it as starting from 0)
 */
function calculateDelta(current: number, previous: number): number {
    if (previous === 0) {
        // First reading - no delta yet
        return 0;
    }
    if (current < previous) {
        // Counter reset detected (container restart, etc.)
        // Return current as delta (treating as if started from 0)
        return current;
    }
    return current - previous;
}

/**
 * Custom hook to fetch observability metrics with optional polling and time series history
 */
export function useObservabilityMetrics(
    options: UseObservabilityMetricsOptions = {}
): UseObservabilityMetricsResult {
    const { pollingIntervalMs = 30000, enabled = true, maxHistoryPoints = 60 } = options;

    const [metrics, setMetrics] = useState<ObservabilityMetricsWithHistory | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    // Use refs to track previous values across renders
    const previousValuesRef = useRef<ObservabilityMetrics | null>(null);

    const fetchMetrics = useCallback(async () => {
        if (!enabled) return;

        try {
            setError(null);
            const currentData = await fetchObservabilityMetrics();

            // Calculate deltas from previous values for time series
            let requestsDelta = 0;
            let rateLimitedDelta = 0;
            let badGatewayDelta = 0;
            let gatewayTimeoutDelta = 0;

            if (previousValuesRef.current) {
                requestsDelta = calculateDelta(currentData.totalRequests, previousValuesRef.current.totalRequests);
                rateLimitedDelta = calculateDelta(currentData.rateLimited429, previousValuesRef.current.rateLimited429);
                badGatewayDelta = calculateDelta(currentData.badGateway502, previousValuesRef.current.badGateway502);
                gatewayTimeoutDelta = calculateDelta(currentData.gatewayTimeout504, previousValuesRef.current.gatewayTimeout504);
            }

            // Update previous values for next iteration
            previousValuesRef.current = currentData;

            const timestamp = Date.now();

            setMetrics(prev => {
                if (!prev) {
                    // First fetch - initialize with current values and empty history
                    return {
                        ...currentData,
                        requestsHistory: [{ timestamp, value: 0 }],
                        rateLimitedHistory: [{ timestamp, value: 0 }],
                        badGatewayHistory: [{ timestamp, value: 0 }],
                        gatewayTimeoutHistory: [{ timestamp, value: 0 }],
                    };
                }

                // Add new data points to history
                const newRequestsHistory = [...prev.requestsHistory, { timestamp, value: requestsDelta }];
                const newRateLimitedHistory = [...prev.rateLimitedHistory, { timestamp, value: rateLimitedDelta }];
                const newBadGatewayHistory = [...prev.badGatewayHistory, { timestamp, value: badGatewayDelta }];
                const newGatewayTimeoutHistory = [...prev.gatewayTimeoutHistory, { timestamp, value: gatewayTimeoutDelta }];

                // Trim history to max points
                const trim = (arr: TimeSeriesPoint[]) => arr.slice(-maxHistoryPoints);

                return {
                    ...currentData,
                    requestsHistory: trim(newRequestsHistory),
                    rateLimitedHistory: trim(newRateLimitedHistory),
                    badGatewayHistory: trim(newBadGatewayHistory),
                    gatewayTimeoutHistory: trim(newGatewayTimeoutHistory),
                };
            });
        } catch (err) {
            if (err instanceof Error) {
                setError(err.message);
            } else {
                setError('Failed to fetch observability metrics');
            }
        } finally {
            setLoading(false);
        }
    }, [enabled, maxHistoryPoints]);

    useEffect(() => {
        fetchMetrics();

        if (!enabled || pollingIntervalMs <= 0) {
            return;
        }

        const interval = setInterval(fetchMetrics, pollingIntervalMs);
        return () => clearInterval(interval);
    }, [fetchMetrics, enabled, pollingIntervalMs]);

    return { metrics, loading, error, refetch: fetchMetrics };
}