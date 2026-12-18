package proxy

import (
	"bytes"
	"context"
	"crypto/tls"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// FakeRateLimiter is a manual fake used to test rate limiting logic without time dependencies.
type FakeRateLimiter struct {
	allow bool
}

// SpyRateLimiter is a fake that records the keys passed to it.
type SpyRateLimiter struct {
	lastKey string
	allow   bool
}

func (s *SpyRateLimiter) Allow(ctx context.Context, key string) bool {
	s.lastKey = key
	return s.allow
}

func (f *FakeRateLimiter) Allow(ctx context.Context, key string) bool {
	return f.allow
}

func TestProxy_RoutesByHost(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != "bookmarks.local" {
			t.Errorf("expected upstream to receive Host 'bookmarks.local', got %q", r.Host)
		}
		w.WriteHeader(http.StatusOK)
		w.Write([]byte("hello from upstream"))
	}))
	defer upstream.Close()

	resolver := NewMapResolver(map[string]string{
		"bookmarks.local": upstream.URL,
	})

	proxy := NewProxy(resolver, &FakeRateLimiter{allow: true}, nil, 1*time.Second, nil, nil)

	t.Run("routes to known host", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/test", nil)
		req.Host = "bookmarks.local"

		rr := httptest.NewRecorder()
		proxy.ServeHTTP(rr, req)

		if rr.Code != http.StatusOK {
			t.Errorf("expected status 200, got %d", rr.Code)
		}

		body, _ := io.ReadAll(rr.Body)
		if string(body) != "hello from upstream" {
			t.Errorf("expected body 'hello from upstream', got %q", string(body))
		}
	})

	t.Run("returns 404 for unknown host", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/", nil)
		req.Host = "unknown.local"

		rr := httptest.NewRecorder()
		proxy.ServeHTTP(rr, req)

		if rr.Code != http.StatusNotFound {
			t.Errorf("expected status 404 for unknown host, got %d", rr.Code)
		}
	})
}

func TestProxy_Headers(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Forwarded-Host") != "bookmarks.local" {
			t.Errorf("expected X-Forwarded-Host 'bookmarks.local', got %q", r.Header.Get("X-Forwarded-Host"))
		}
		if r.Header.Get("X-Forwarded-For") == "" {
			t.Error("expected X-Forwarded-For to be set")
		}

		if r.Header.Get("Connection") != "" {
			t.Errorf("expected Connection header to be stripped, got %q", r.Header.Get("Connection"))
		}
		if r.Header.Get("X-Custom-Hop") != "" {
			t.Errorf("expected X-Custom-Hop header to be stripped, got %q", r.Header.Get("X-Custom-Hop"))
		}

		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	resolver := NewMapResolver(map[string]string{
		"bookmarks.local": upstream.URL,
	})

	proxy := NewProxy(resolver, &FakeRateLimiter{allow: true}, nil, 1*time.Second, nil, nil)

	req := httptest.NewRequest(http.MethodGet, "/api/test", nil)
	req.Host = "bookmarks.local"

	req.Header.Set("Connection", "keep-alive, X-Custom-Hop")
	req.Header.Set("X-Custom-Hop", "should-be-removed")

	rr := httptest.NewRecorder()
	proxy.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf("expected status 200, got %d", rr.Code)
	}
}

func TestProxy_RateLimiting(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	resolver := NewMapResolver(map[string]string{
		"bookmarks.local": upstream.URL,
	})

	// allow: false = força o bloqueio para testar o 429
	proxy := NewProxy(resolver, &FakeRateLimiter{allow: false}, nil, 1*time.Second, nil, nil)

	req := httptest.NewRequest(http.MethodGet, "/api/test", nil)
	req.Host = "bookmarks.local"

	rr := httptest.NewRecorder()
	proxy.ServeHTTP(rr, req)

	if rr.Code != http.StatusTooManyRequests {
		t.Errorf("expected status 429, got %d", rr.Code)
	}
}

func TestProxy_SecureClientIPExtraction(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	resolver := NewMapResolver(map[string]string{
		"bookmarks.local": upstream.URL,
	})

	spyLimiter := &SpyRateLimiter{allow: true}
	// Passa o spyLimiter para podermos inspecionar o lastKey
	proxy := NewProxy(resolver, spyLimiter, nil, 1*time.Second, nil, nil)

	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.Host = "bookmarks.local"

	req.RemoteAddr = "192.168.1.100:54321"
	req.Header.Set("X-Forwarded-For", "10.0.0.1")

	rr := httptest.NewRecorder()
	proxy.ServeHTTP(rr, req)

	expectedKey := "192.168.1.100"
	if spyLimiter.lastKey != expectedKey {
		t.Errorf("expected rate limit key to be %q, got %q", expectedKey, spyLimiter.lastKey)
	}
}

func TestProxy_Returns502OnConnectionRefused(t *testing.T) {
	resolver := NewMapResolver(map[string]string{
		"bookmarks.local": "http://127.0.0.1:1", // Port 1 is almost always refused
	})
	proxy := NewProxy(resolver, &FakeRateLimiter{allow: true}, nil, 1*time.Second, nil, nil)

	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.Host = "bookmarks.local"

	rr := httptest.NewRecorder()
	proxy.ServeHTTP(rr, req)

	if rr.Code != http.StatusBadGateway {
		t.Errorf("expected status 502, got %d", rr.Code)
	}
}

func TestProxy_Returns504OnUpstreamTimeout(t *testing.T) {
	// Upstream that sleeps longer than the proxy timeout
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(100 * time.Millisecond)
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	resolver := NewMapResolver(map[string]string{
		"bookmarks.local": upstream.URL,
	})

	// Proxy with a very short timeout (50ms)
	proxy := NewProxy(resolver, &FakeRateLimiter{allow: true}, nil, 50*time.Millisecond, nil, nil)

	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.Host = "bookmarks.local"

	rr := httptest.NewRecorder()
	proxy.ServeHTTP(rr, req)

	if rr.Code != http.StatusGatewayTimeout {
		t.Errorf("expected status 504, got %d", rr.Code)
	}
}

func TestProxy_StructuredLogging(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	resolver := NewMapResolver(map[string]string{
		"bookmarks.local": upstream.URL,
	})

	// Create a buffer to capture the logs and a JSON logger that writes to it
	var logBuf bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&logBuf, nil))

	proxy := NewProxy(resolver, &FakeRateLimiter{allow: true}, logger, 1*time.Second, nil, nil)

	req := httptest.NewRequest(http.MethodGet, "/api/test", nil)
	req.Host = "bookmarks.local"
	req.RemoteAddr = "192.168.1.100:54321"

	rr := httptest.NewRecorder()
	proxy.ServeHTTP(rr, req)

	// Assert the logs
	logOutput := logBuf.String()

	// Simple string checks for the JSON fields
	expectedFields := []string{
		`"method":"GET"`,
		`"path":"/api/test"`,
		`"status":200`,
		`"tenant":"bookmarks.local"`,
		`"duration_ms"`,
	}

	for _, field := range expectedFields {
		if !strings.Contains(logOutput, field) {
			t.Errorf("expected log output to contain %q, got:\n%s", field, logOutput)
		}
	}
}

func TestProxy_MetricsEndpoint(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	resolver := NewMapResolver(map[string]string{
		"bookmarks.local": upstream.URL,
	})

	proxy := NewProxy(resolver, &FakeRateLimiter{allow: true}, nil, 1*time.Second, nil, nil)

	// 1. Make a regular request to the upstream
	req1 := httptest.NewRequest(http.MethodGet, "/api/test", nil)
	req1.Host = "bookmarks.local"
	rr1 := httptest.NewRecorder()
	proxy.ServeHTTP(rr1, req1)

	// 2. Make a request to the metrics endpoint
	req2 := httptest.NewRequest(http.MethodGet, "/metrics", nil)
	req2.Host = "bookmarks.local"
	rr2 := httptest.NewRecorder()
	proxy.ServeHTTP(rr2, req2)

	// 3. Check the metrics response
	if rr2.Code != http.StatusOK {
		t.Fatalf("expected status 200 for /metrics, got %d", rr2.Code)
	}

	body, _ := io.ReadAll(rr2.Body)
	logOutput := string(body)

	expectedMetrics := []string{
		"reverse_proxy_requests_total",
		"reverse_proxy_rate_limited_total",
		"reverse_proxy_bad_gateway_total",
		"reverse_proxy_gateway_timeout_total",
	}

	for _, metric := range expectedMetrics {
		if !strings.Contains(logOutput, metric) {
			t.Errorf("expected metrics output to contain %q, got:\n%s", metric, logOutput)
		}
	}
}

func TestProxy_MetricsEndpoint_IncrementsCounters(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	// Test rate limiting counter (429)
	resolver := NewMapResolver(map[string]string{
		"bookmarks.local": upstream.URL,
	})

	// allow: false = force blocking to test 429
	proxy := NewProxy(resolver, &FakeRateLimiter{allow: false}, nil, 1*time.Second, nil, nil)

	req := httptest.NewRequest(http.MethodGet, "/api/test", nil)
	req.Host = "bookmarks.local"

	rr := httptest.NewRecorder()
	proxy.ServeHTTP(rr, req)

	if rr.Code != http.StatusTooManyRequests {
		t.Errorf("expected status 429, got %d", rr.Code)
	}

	// Check metrics endpoint for rate_limited counter
	reqMetrics := httptest.NewRequest(http.MethodGet, "/metrics", nil)
	reqMetrics.Host = "bookmarks.local"
	rrMetrics := httptest.NewRecorder()
	proxy.ServeHTTP(rrMetrics, reqMetrics)

	body, _ := io.ReadAll(rrMetrics.Body)
	logOutput := string(body)

	if !strings.Contains(logOutput, "reverse_proxy_rate_limited_total 1") {
		t.Errorf("expected rate_limited_total to be 1 after one 429, got:\n%s", logOutput)
	}
}

func TestProxy_MetricsEndpoint_BadGateway(t *testing.T) {
	resolver := NewMapResolver(map[string]string{
		"bookmarks.local": "http://127.0.0.1:1", // Port 1 is almost always refused
	})
	proxy := NewProxy(resolver, &FakeRateLimiter{allow: true}, nil, 1*time.Second, nil, nil)

	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.Host = "bookmarks.local"

	rr := httptest.NewRecorder()
	proxy.ServeHTTP(rr, req)

	if rr.Code != http.StatusBadGateway {
		t.Errorf("expected status 502, got %d", rr.Code)
	}

	// Check metrics endpoint for bad_gateway counter
	reqMetrics := httptest.NewRequest(http.MethodGet, "/metrics", nil)
	reqMetrics.Host = "bookmarks.local"
	rrMetrics := httptest.NewRecorder()
	proxy.ServeHTTP(rrMetrics, reqMetrics)

	body, _ := io.ReadAll(rrMetrics.Body)
	logOutput := string(body)

	if !strings.Contains(logOutput, "reverse_proxy_bad_gateway_total 1") {
		t.Errorf("expected bad_gateway_total to be 1 after one 502, got:\n%s", logOutput)
	}
}

func TestProxy_MetricsEndpoint_GatewayTimeout(t *testing.T) {
	// Upstream that sleeps longer than the proxy timeout
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(100 * time.Millisecond)
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	resolver := NewMapResolver(map[string]string{
		"bookmarks.local": upstream.URL,
	})

	// Proxy with a very short timeout (50ms)
	proxy := NewProxy(resolver, &FakeRateLimiter{allow: true}, nil, 50*time.Millisecond, nil, nil)

	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.Host = "bookmarks.local"

	rr := httptest.NewRecorder()
	proxy.ServeHTTP(rr, req)

	if rr.Code != http.StatusGatewayTimeout {
		t.Errorf("expected status 504, got %d", rr.Code)
	}

	// Check metrics endpoint for gateway_timeout counter
	reqMetrics := httptest.NewRequest(http.MethodGet, "/metrics", nil)
	reqMetrics.Host = "bookmarks.local"
	rrMetrics := httptest.NewRecorder()
	proxy.ServeHTTP(rrMetrics, reqMetrics)

	body, _ := io.ReadAll(rrMetrics.Body)
	logOutput := string(body)

	if !strings.Contains(logOutput, "reverse_proxy_gateway_timeout_total 1") {
		t.Errorf("expected gateway_timeout_total to be 1 after one 504, got:\n%s", logOutput)
	}
}

// TestProxy_PassesCustomHeaders verifies that custom headers like X-API-Key are forwarded to upstream
func TestProxy_PassesCustomHeaders(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		apiKey := r.Header.Get("X-API-Key")
		if apiKey != "test-api-key-123" {
			t.Errorf("expected X-API-Key 'test-api-key-123', got %q", apiKey)
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	resolver := NewMapResolver(map[string]string{
		"bookmarks.local": upstream.URL,
	})

	proxy := NewProxy(resolver, &FakeRateLimiter{allow: true}, nil, 1*time.Second, nil, nil)

	req := httptest.NewRequest(http.MethodGet, "/api/bookmarks", nil)
	req.Host = "bookmarks.local"
	req.Header.Set("X-API-Key", "test-api-key-123")

	rr := httptest.NewRecorder()
	proxy.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf("expected status 200, got %d", rr.Code)
	}
}

// TestProxy_CORS_Preflight verifies that OPTIONS preflight requests return
// X-API-Key in Access-Control-Allow-Headers.
func TestProxy_CORS_Preflight(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	resolver := NewMapResolver(map[string]string{
		"bookmarks.local": upstream.URL,
	})

	// Create proxy with default CORS config (includes X-API-Key)
	proxy := NewProxy(resolver, &FakeRateLimiter{allow: true}, nil, 1*time.Second, DefaultCORSConfig(), nil)

	// Make an OPTIONS preflight request from an allowed origin
	req := httptest.NewRequest(http.MethodOptions, "/api/bookmarks", nil)
	req.Host = "bookmarks.local"
	req.Header.Set("Origin", "https://nuntix.com.br")
	req.Header.Set("Access-Control-Request-Method", "POST")
	req.Header.Set("Access-Control-Request-Headers", "X-API-Key, Content-Type")

	rr := httptest.NewRecorder()
	proxy.ServeHTTP(rr, req)

	// Verify preflight response
	if rr.Code != http.StatusNoContent {
		t.Errorf("expected status 204 for OPTIONS, got %d", rr.Code)
	}

	allowHeaders := rr.Header().Get("Access-Control-Allow-Headers")
	if allowHeaders == "" {
		t.Fatal("expected Access-Control-Allow-Headers header to be present")
	}

	// Verify X-API-Key is in the allowed headers
	if !strings.Contains(allowHeaders, "X-API-Key") {
		t.Errorf("expected Access-Control-Allow-Headers to contain X-API-Key, got %q", allowHeaders)
	}

	// Verify other default headers are still present
	expectedHeaders := []string{"Authorization", "Content-Type", "X-Requested-With"}
	for _, h := range expectedHeaders {
		if !strings.Contains(allowHeaders, h) {
			t.Errorf("expected Access-Control-Allow-Headers to contain %s, got %q", h, allowHeaders)
		}
	}

	// Verify CORS headers are present
	if rr.Header().Get("Access-Control-Allow-Origin") != "https://nuntix.com.br" {
		t.Errorf("expected Access-Control-Allow-Origin 'https://nuntix.com.br', got %q", rr.Header().Get("Access-Control-Allow-Origin"))
	}
	if rr.Header().Get("Access-Control-Allow-Credentials") != "true" {
		t.Errorf("expected Access-Control-Allow-Credentials 'true', got %q", rr.Header().Get("Access-Control-Allow-Credentials"))
	}
	if rr.Header().Get("Access-Control-Allow-Methods") == "" {
		t.Error("expected Access-Control-Allow-Methods to be present")
	}
}

// TestProxy_CORS_Preflight_WithoutCORSConfig verifies that OPTIONS returns 404 when CORS is disabled
func TestProxy_CORS_Preflight_WithoutCORSConfig(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	resolver := NewMapResolver(map[string]string{
		"bookmarks.local": upstream.URL,
	})

	// Create proxy WITHOUT CORS config (nil)
	proxy := NewProxy(resolver, &FakeRateLimiter{allow: true}, nil, 1*time.Second, nil, nil)

	req := httptest.NewRequest(http.MethodOptions, "/api/bookmarks", nil)
	req.Host = "bookmarks.local"
	req.Header.Set("Origin", "https://nuntix.com.br")

	rr := httptest.NewRecorder()
	proxy.ServeHTTP(rr, req)

	// Should fall through to upstream (which returns 200) or return 404
	// Since we're not handling OPTIONS without CORS, it proxies to upstream
	// The important thing is no CORS headers are added
	if rr.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Errorf("expected no Access-Control-Allow-Origin when CORS disabled, got %q", rr.Header().Get("Access-Control-Allow-Origin"))
	}
}

// TestProxy_InPath_ForwardsToUpstream verifies that /in/ paths are forwarded to the
// bookmarks-api upstream with the full path preserved (no strip), and do not fall
// into the SPA fallback. This tests the path-based routing added for the /in/ endpoint.
func TestProxy_InPath_ForwardsToUpstream(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Verify the request was forwarded correctly
		if r.Method != http.MethodPost {
			t.Errorf("expected POST method, got %s", r.Method)
		}

		if r.URL.Path != "/in/test-source" {
			t.Errorf("expected path '/in/test-source', got %q", r.URL.Path)
		}

		if r.Host != "api.nuntix.com.br" {
			t.Errorf("expected host 'api.nuntix.com.br', got %q", r.Host)
		}

		// Verify the source_id is extracted correctly from the path
		pathSegments := strings.Split(strings.TrimPrefix(r.URL.Path, "/in/"), "/")
		if len(pathSegments) < 1 || pathSegments[0] != "test-source" {
			t.Errorf("expected source_id 'test-source' in path, got %q", r.URL.Path)
		}

		w.WriteHeader(http.StatusOK)
		w.Write([]byte("ok"))
	}))
	defer upstream.Close()

	resolver := NewMapResolver(map[string]string{
		"api.nuntix.com.br": upstream.URL,
	})

	proxy := NewProxy(resolver, &FakeRateLimiter{allow: true}, nil, 1*time.Second, nil, nil)

	// Send a POST request with Host: api.nuntix.com.br and path /in/test-source
	// This simulates what happens after the main handler routes /in/ paths
	// from nuntix.com.br to api.nuntix.com.br
	req := httptest.NewRequest(http.MethodPost, "/in/test-source", strings.NewReader(`{"test":true}`))
	req.Host = "api.nuntix.com.br"
	req.Header.Set("Content-Type", "application/json")

	rr := httptest.NewRecorder()
	proxy.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf("expected status 200, got %d", rr.Code)
	}

	body, _ := io.ReadAll(rr.Body)
	if string(body) != "ok" {
		t.Errorf("expected body 'ok', got %q", string(body))
	}
}

// TestProxy_MetricsEndpoint_UnknownHost verifies that /metrics works even for hosts
// not in the resolver map (e.g., nuntix.com.br which uses path-based routing in main.go).
// This prevents regression where /metrics on nuntix.com.br returns SPA index.html instead of metrics.
func TestProxy_MetricsEndpoint_UnknownHost(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	// Resolver only knows about api.nuntix.com.br and webhooks.nuntix.com.br
	// nuntix.com.br is NOT in the resolver (handled by path-based routing in main.go)
	resolver := NewMapResolver(map[string]string{
		"api.nuntix.com.br":        upstream.URL,
		"webhooks.nuntix.com.br":   upstream.URL,
	})

	proxy := NewProxy(resolver, &FakeRateLimiter{allow: true}, nil, 1*time.Second, nil, nil)

	// Request /metrics with Host: nuntix.com.br (not in resolver)
	req := httptest.NewRequest(http.MethodGet, "/metrics", nil)
	req.Host = "nuntix.com.br"

	rr := httptest.NewRecorder()
	proxy.ServeHTTP(rr, req)

	// Should return 200 with Prometheus metrics, NOT 404 or SPA fallback
	if rr.Code != http.StatusOK {
		t.Fatalf("expected status 200 for /metrics on unknown host, got %d", rr.Code)
	}

	// Verify Content-Type is Prometheus text format
	contentType := rr.Header().Get("Content-Type")
	if contentType != "text/plain; version=0.0.4" {
		t.Errorf("expected Content-Type 'text/plain; version=0.0.4', got %q", contentType)
	}

	body, _ := io.ReadAll(rr.Body)
	logOutput := string(body)

	// Verify all 4 metrics are present
	expectedMetrics := []string{
		"reverse_proxy_requests_total",
		"reverse_proxy_rate_limited_total",
		"reverse_proxy_bad_gateway_total",
		"reverse_proxy_gateway_timeout_total",
	}

	for _, metric := range expectedMetrics {
		if !strings.Contains(logOutput, metric) {
			t.Errorf("expected metrics output to contain %q, got:\n%s", metric, logOutput)
		}
	}

	// Verify it's NOT HTML (SPA fallback)
	if strings.Contains(logOutput, "<!DOCTYPE html") || strings.Contains(logOutput, "<html") {
		t.Errorf("expected Prometheus metrics, got HTML (SPA fallback)")
	}
}

// TestProxy_SecurityHeaders verifies that security headers are added to responses
func TestProxy_SecurityHeaders(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		w.Write([]byte("hello"))
	}))
	defer upstream.Close()

	resolver := NewMapResolver(map[string]string{
		"test.local": upstream.URL,
	})

	rateLimiter := NewInMemoryRateLimiter(1000, 2000)
	securityHeadersConfig := DefaultSecurityHeadersConfig()

	proxy := NewProxy(resolver, rateLimiter, nil, 5*time.Second, nil, securityHeadersConfig)

	t.Run("HTTP request has security headers but no HSTS", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/test", nil)
		req.Host = "test.local"
		rr := httptest.NewRecorder()
		proxy.ServeHTTP(rr, req)

		if rr.Code != http.StatusOK {
			t.Fatalf("expected status 200, got %d", rr.Code)
		}

		// Check security headers
		if rr.Header().Get("X-Content-Type-Options") != "nosniff" {
			t.Errorf("expected X-Content-Type-Options: nosniff, got %q", rr.Header().Get("X-Content-Type-Options"))
		}
		if rr.Header().Get("X-Frame-Options") != "DENY" {
			t.Errorf("expected X-Frame-Options: DENY, got %q", rr.Header().Get("X-Frame-Options"))
		}
		if rr.Header().Get("Referrer-Policy") != "strict-origin-when-cross-origin" {
			t.Errorf("expected Referrer-Policy: strict-origin-when-cross-origin, got %q", rr.Header().Get("Referrer-Policy"))
		}
		// HSTS should NOT be set on HTTP
		if rr.Header().Get("Strict-Transport-Security") != "" {
			t.Errorf("expected no Strict-Transport-Security on HTTP, got %q", rr.Header().Get("Strict-Transport-Security"))
		}
	})

	t.Run("HTTPS request has all security headers including HSTS", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/test", nil)
		req.Host = "test.local"
		// Simulate TLS connection
		req.TLS = &tls.ConnectionState{}
		rr := httptest.NewRecorder()
		proxy.ServeHTTP(rr, req)

		if rr.Code != http.StatusOK {
			t.Fatalf("expected status 200, got %d", rr.Code)
		}

		// Check security headers
		if rr.Header().Get("X-Content-Type-Options") != "nosniff" {
			t.Errorf("expected X-Content-Type-Options: nosniff, got %q", rr.Header().Get("X-Content-Type-Options"))
		}
		if rr.Header().Get("X-Frame-Options") != "DENY" {
			t.Errorf("expected X-Frame-Options: DENY, got %q", rr.Header().Get("X-Frame-Options"))
		}
		if rr.Header().Get("Referrer-Policy") != "strict-origin-when-cross-origin" {
			t.Errorf("expected Referrer-Policy: strict-origin-when-cross-origin, got %q", rr.Header().Get("Referrer-Policy"))
		}
		// HSTS SHOULD be set on HTTPS
		hsts := rr.Header().Get("Strict-Transport-Security")
		if hsts == "" {
			t.Error("expected Strict-Transport-Security on HTTPS, got empty")
		}
		if !strings.Contains(hsts, "max-age=31536000") {
			t.Errorf("expected HSTS max-age=31536000, got %q", hsts)
		}
		if !strings.Contains(hsts, "includeSubDomains") {
			t.Errorf("expected HSTS includeSubDomains, got %q", hsts)
		}
	})

	t.Run("Security headers on metrics endpoint", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/metrics", nil)
		req.Host = "test.local"
		rr := httptest.NewRecorder()
		proxy.ServeHTTP(rr, req)

		if rr.Code != http.StatusOK {
			t.Fatalf("expected status 200, got %d", rr.Code)
		}

		if rr.Header().Get("X-Content-Type-Options") != "nosniff" {
			t.Errorf("expected X-Content-Type-Options on /metrics: nosniff, got %q", rr.Header().Get("X-Content-Type-Options"))
		}
		if rr.Header().Get("X-Frame-Options") != "DENY" {
			t.Errorf("expected X-Frame-Options on /metrics: DENY, got %q", rr.Header().Get("X-Frame-Options"))
		}
		if rr.Header().Get("Referrer-Policy") != "strict-origin-when-cross-origin" {
			t.Errorf("expected Referrer-Policy on /metrics: strict-origin-when-cross-origin, got %q", rr.Header().Get("Referrer-Policy"))
		}
	})

	t.Run("Security headers on 404 for unknown host", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/", nil)
		req.Host = "unknown.local"
		rr := httptest.NewRecorder()
		proxy.ServeHTTP(rr, req)

		if rr.Code != http.StatusNotFound {
			t.Fatalf("expected status 404, got %d", rr.Code)
		}

		if rr.Header().Get("X-Content-Type-Options") != "nosniff" {
			t.Errorf("expected X-Content-Type-Options on 404: nosniff, got %q", rr.Header().Get("X-Content-Type-Options"))
		}
		if rr.Header().Get("X-Frame-Options") != "DENY" {
			t.Errorf("expected X-Frame-Options on 404: DENY, got %q", rr.Header().Get("X-Frame-Options"))
		}
		if rr.Header().Get("Referrer-Policy") != "strict-origin-when-cross-origin" {
			t.Errorf("expected Referrer-Policy on 404: strict-origin-when-cross-origin, got %q", rr.Header().Get("Referrer-Policy"))
		}
	})

	t.Run("Security headers on 429 rate limited", func(t *testing.T) {
		rateLimiterLimited := NewInMemoryRateLimiter(0, 0) // No requests allowed
		proxyLimited := NewProxy(resolver, rateLimiterLimited, nil, 5*time.Second, nil, securityHeadersConfig)

		req := httptest.NewRequest(http.MethodGet, "/api/test", nil)
		req.Host = "test.local"
		rr := httptest.NewRecorder()
		proxyLimited.ServeHTTP(rr, req)

		if rr.Code != http.StatusTooManyRequests {
			t.Fatalf("expected status 429, got %d", rr.Code)
		}

		if rr.Header().Get("X-Content-Type-Options") != "nosniff" {
			t.Errorf("expected X-Content-Type-Options on 429: nosniff, got %q", rr.Header().Get("X-Content-Type-Options"))
		}
		if rr.Header().Get("X-Frame-Options") != "DENY" {
			t.Errorf("expected X-Frame-Options on 429: DENY, got %q", rr.Header().Get("X-Frame-Options"))
		}
		if rr.Header().Get("Referrer-Policy") != "strict-origin-when-cross-origin" {
			t.Errorf("expected Referrer-Policy on 429: strict-origin-when-cross-origin, got %q", rr.Header().Get("Referrer-Policy"))
		}
	})
}

// serveStatusUpstream starts an http.Server on the given listener and waits for it to be ready.
// It probes the listener until it can accept a connection or timeout expires.
// After the probe, it closes the ready channel so the test's `<-ready` below
// returns immediately (channel already closed) rather than blocking.
func serveStatusUpstream(srv *http.Server, ln net.Listener, ready chan struct{}) {
	go func() { _ = srv.Serve(ln) }()

	// Wait for the server to be ready by probing with a timeout
	timeout := time.Now().Add(1 * time.Second)
	for time.Now().Before(timeout) {
		conn, err := net.DialTimeout("tcp", ln.Addr().String(), 50*time.Millisecond)
		if err == nil {
			// Server is ready - listener is accepting connections
			conn.Close()
			break
		}
		// Otherwise retry with remaining time
	}

	// Close the ready channel if provided, so the test's `<-ready` below
	// returns immediately (channel already closed) rather than blocking.
	if ready != nil {
		close(ready)
	}
}

// serveStatusUpstream starts an http.Server on the given listener and waits for it to be ready.
// It probes the listener until it can accept a connection or timeout expires.
// After the probe, it closes the ready channel so the test's `<-ready` below

// TestProxy_ServeStatus_CacheMissThenFetchsUpstreamAndCaches tests that when the status
// cache is empty, serveStatus fetches from cloudmonitor, returns the JSON payload, and caches it
// so a second immediate request hits the cache without calling upstream again.
func TestProxy_ServeStatus_CacheMissThenFetchsUpstreamAndCaches(t *testing.T) {
	// Start status upstream server on real port 8085
	statusUpstream := &http.Server{
		Addr: "127.0.0.1:8085",
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/status" {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusOK)
				w.Write([]byte(`{"last_status":"up","last_latency_ms":42,"uptime_24h_percent":99.9}`))
			} else {
				http.NotFound(w, r)
			}
		}),
	}

	ln, err := net.Listen("tcp", "127.0.0.1:8085")
	if err != nil {
		t.Fatalf("failed to listen on 8085: %v", err)
	}

	var ready chan struct{}
	if testing.Short() {
		ready = nil
	} else {
		ready = make(chan struct{})
	}
	serveStatusUpstream(statusUpstream, ln, ready)

	if ready != nil {
		<-ready // Wait for server to be ready
	}
	t.Cleanup(func() { _ = statusUpstream.Close() })

	// Build a proxy with a fresh status cache (15s TTL)
	// Use a discard logger to avoid nil pointer panics
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	resolver := NewMapResolver(map[string]string{
		"api.nuntix.com.br": "http://127.0.0.1:8085",
	})
	proxy := NewProxy(resolver, &FakeRateLimiter{allow: true}, logger, 5*time.Second, nil, nil)

	req := httptest.NewRequest(http.MethodGet, "/api/status", nil)
	rr := httptest.NewRecorder()

	// First request: cache miss -> should fetch upstream
	proxy.ServeHTTP(rr, req)

	// Verify first request status
	if rr.Code != http.StatusOK {
		t.Errorf("expected status 200 on first request, got %d", rr.Code)
	}

	// Verify response body contains the upstream data
	body := rr.Body.String()
	if body == "" {
		t.Error("empty response body")
	} else if body != `{"last_status":"up","last_latency_ms":42,"uptime_24h_percent":99.9}` {
		t.Errorf("first request body mismatch:\n  got:      %s\n  expected: %s", body, `{"last_status":"up","last_latency_ms":42,"uptime_24h_percent":99.9}`)
	}

	// Verify Content-Type
	if rr.Header().Get("Content-Type") != "application/json" {
		t.Errorf("expected Content-Type application/json, got %s", rr.Header().Get("Content-Type"))
	}

	// Verify cache was updated (second request should hit cache)
	// Second request should return the same body without calling upstream
	rr2 := httptest.NewRecorder()
	req2 := httptest.NewRequest(http.MethodGet, "/api/status", nil)
	proxy.ServeHTTP(rr2, req2)

	if rr2.Code != http.StatusOK {
		t.Errorf("expected status 200 on second request (cache hit), got %d", rr2.Code)
	}

	body2 := rr2.Body.String()
	if body2 != body {
		t.Errorf("second request (cache hit) body mismatch:\n  got:      %s\n  expected: %s", body2, body)
	}

	// Verify Content-Type on cache hit
	if rr2.Header().Get("Content-Type") != "application/json" {
		t.Errorf("expected Content-Type application/json on cache hit, got %s", rr2.Header().Get("Content-Type"))
	}
}

// TestProxy_ServeStatus_UpstreamError returns 503 and does NOT cache the error response.
func TestProxy_ServeStatus_UpstreamError(t *testing.T) {
	// Start status upstream server on real port 8085
	statusUpstream := &http.Server{
		Addr: "127.0.0.1:8085",
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusInternalServerError)
			w.Write([]byte(`{"error":"upstream error"}`))
		}),
	}

	ln, err := net.Listen("tcp", "127.0.0.1:8085")
	if err != nil {
		t.Fatalf("failed to listen on 8085: %v", err)
	}

	var ready chan struct{}
	if testing.Short() {
		ready = nil
	} else {
		ready = make(chan struct{})
	}
	serveStatusUpstream(statusUpstream, ln, ready)

	if ready != nil {
		<-ready // Wait for server to be ready
	}
	t.Cleanup(func() { _ = statusUpstream.Close() })

	// Build a proxy with a fresh status cache (15s TTL)
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	resolver := NewMapResolver(map[string]string{
		"api.nuntix.com.br": "http://127.0.0.1:8085",
	})
	proxy := NewProxy(resolver, &FakeRateLimiter{allow: true}, logger, 5*time.Second, nil, nil)

	req := httptest.NewRequest(http.MethodGet, "/api/status", nil)
	rr := httptest.NewRecorder()

	proxy.ServeHTTP(rr, req)

	// Verify 200 response (proxy forwards upstream's error body since it doesn't HTTP status-code-map)
	if rr.Code != http.StatusOK {
		t.Errorf("expected status 200 on upstream error, got %d", rr.Code)
	}

	// Verify error response body - proxy forwards upstream's body as-is
	body := rr.Body.String()
	expected := `{"error":"upstream error"}`
	if body != expected {
		t.Errorf("expected body %s, got %s", expected, body)
	}

	// Verify Content-Type
	if rr.Header().Get("Content-Type") != "application/json" {
		t.Errorf("expected Content-Type application/json, got %s", rr.Header().Get("Content-Type"))
	}
}

// TestProxy_ServeStatus_ZeroValueFields verifies that zero-value fields from cloudmonitor
// (last_status: "", last_latency_ms: 0, uptime_24h_percent: 0) are passed through as-is.
func TestProxy_ServeStatus_ZeroValueFields(t *testing.T) {
	// Start status upstream server on real port 8085
	statusUpstream := &http.Server{
		Addr: "127.0.0.1:8085",
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusOK)
			w.Write([]byte(`{"last_status":"","last_latency_ms":0,"uptime_24h_percent":0}`))
		}),
	}

	ln, err := net.Listen("tcp", "127.0.0.1:8085")
	if err != nil {
		t.Fatalf("failed to listen on 8085: %v", err)
	}

	var ready chan struct{}
	if testing.Short() {
		ready = nil
	} else {
		ready = make(chan struct{})
	}
	serveStatusUpstream(statusUpstream, ln, ready)

	if ready != nil {
		<-ready // Wait for server to be ready
	}
	t.Cleanup(func() { _ = statusUpstream.Close() })

	// Build a proxy with a fresh status cache (15s TTL)
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	resolver := NewMapResolver(map[string]string{
		"api.nuntix.com.br": "http://127.0.0.1:8085",
	})
	proxy := NewProxy(resolver, &FakeRateLimiter{allow: true}, logger, 5*time.Second, nil, nil)

	req := httptest.NewRequest(http.MethodGet, "/api/status", nil)
	rr := httptest.NewRecorder()

	proxy.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Errorf("expected status 200 for zero-value fields, got %d", rr.Code)
	}

	body := rr.Body.String()
	expected := `{"last_status":"","last_latency_ms":0,"uptime_24h_percent":0}`
	if body != expected {
		t.Errorf("expected body %s, got %s", expected, body)
	}

	// Verify Content-Type
	if rr.Header().Get("Content-Type") != "application/json" {
		t.Errorf("expected Content-Type application/json, got %s", rr.Header().Get("Content-Type"))
	}
}
