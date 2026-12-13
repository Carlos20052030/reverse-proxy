package proxy

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httputil"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// CORSConfig holds the CORS configuration
type CORSConfig struct {
	AllowedOrigins   []string
	AllowedMethods   []string
	AllowedHeaders   []string
	ExposedHeaders   []string
	AllowCredentials bool
	MaxAge           int
}

// DefaultCORSConfig returns a default CORS configuration for the nuntix domains
func DefaultCORSConfig() *CORSConfig {
	return &CORSConfig{
		AllowedOrigins: []string{
			"https://nuntix.com.br",
			"http://localhost:5173", // Vite dev server
			"http://localhost:3000", // Alternative dev port
		},
		AllowedMethods: []string{
			"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS",
		},
		AllowedHeaders: []string{
			"Authorization", "Content-Type", "X-Requested-With", "X-API-Key",
		},
		ExposedHeaders: []string{
			"Content-Length", "Content-Type",
		},
		AllowCredentials: true,
		MaxAge:           86400, // 24 hours
	}
}

// isOriginAllowed checks if the origin is in the allowed list
func (c *CORSConfig) isOriginAllowed(origin string) bool {
	for _, allowed := range c.AllowedOrigins {
		if allowed == origin || allowed == "*" {
			return true
		}
		// Support wildcard subdomains if needed
		if strings.HasPrefix(allowed, "*.") {
			domain := strings.TrimPrefix(allowed, "*.")
			if strings.HasSuffix(origin, domain) {
				return true
			}
		}
	}
	return false
}

// SecurityHeadersConfig holds the security headers configuration
type SecurityHeadersConfig struct {
	// EnableHSTS enables Strict-Transport-Security header (should only be used with HTTPS)
	EnableHSTS bool
	// HSTSMaxAge is the max-age value for HSTS in seconds (default: 31536000 = 1 year)
	HSTSMaxAge int
	// HSTSIncludeSubDomains enables includeSubDomains directive
	HSTSIncludeSubDomains bool
	// HSTSPreload enables preload directive
	HSTSPreload bool
}

// DefaultSecurityHeadersConfig returns a default security headers configuration
func DefaultSecurityHeadersConfig() *SecurityHeadersConfig {
	return &SecurityHeadersConfig{
		EnableHSTS:            true,
		HSTSMaxAge:            31536000, // 1 year
		HSTSIncludeSubDomains: true,
		HSTSPreload:           false,
	}
}

// securityHeadersResponseWriter wraps http.ResponseWriter to add security headers
// only if they haven't been set by the upstream handler.
type securityHeadersResponseWriter struct {
	http.ResponseWriter
	config      *SecurityHeadersConfig
	request     *http.Request
	headersSent bool
}

func (w *securityHeadersResponseWriter) WriteHeader(statusCode int) {
	if !w.headersSent {
		w.addSecurityHeaders()
		w.headersSent = true
	}
	w.ResponseWriter.WriteHeader(statusCode)
}

func (w *securityHeadersResponseWriter) Write(data []byte) (int, error) {
	if !w.headersSent {
		w.addSecurityHeaders()
		w.headersSent = true
	}
	return w.ResponseWriter.Write(data)
}

func (w *securityHeadersResponseWriter) addSecurityHeaders() {
	h := w.Header()
	// Only set if not already present (avoids duplicating upstream headers)
	if h.Get("X-Content-Type-Options") == "" {
		h.Set("X-Content-Type-Options", "nosniff")
	}
	if h.Get("X-Frame-Options") == "" {
		h.Set("X-Frame-Options", "DENY")
	}
	if h.Get("Referrer-Policy") == "" {
		h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
	}
	if w.config.EnableHSTS && w.request.TLS != nil && h.Get("Strict-Transport-Security") == "" {
		hstsValue := fmt.Sprintf("max-age=%d", w.config.HSTSMaxAge)
		if w.config.HSTSIncludeSubDomains {
			hstsValue += "; includeSubDomains"
		}
		if w.config.HSTSPreload {
			hstsValue += "; preload"
		}
		h.Set("Strict-Transport-Security", hstsValue)
	}
}

// SecurityHeadersMiddleware wraps an http.Handler with security headers.
// Security headers are added only if the upstream hasn't already set them.
func SecurityHeadersMiddleware(next http.Handler, config *SecurityHeadersConfig) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		wrapped := &securityHeadersResponseWriter{
			ResponseWriter: w,
			config:         config,
			request:        r,
		}
		next.ServeHTTP(wrapped, r)
		// Ensure headers are added even for empty responses (e.g., 204, 304)
		if !wrapped.headersSent {
			wrapped.addSecurityHeaders()
		}
	})
}

// corsMiddleware wraps an http.Handler with CORS handling
func corsMiddleware(next http.Handler, config *CORSConfig) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")

		// Check if origin is allowed
		if origin != "" && config.isOriginAllowed(origin) {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Vary", "Origin")
			if config.AllowCredentials {
				w.Header().Set("Access-Control-Allow-Credentials", "true")
			}
			if len(config.ExposedHeaders) > 0 {
				w.Header().Set("Access-Control-Expose-Headers", strings.Join(config.ExposedHeaders, ", "))
			}
		}

		// Handle preflight requests
		if r.Method == "OPTIONS" {
			w.Header().Set("Access-Control-Allow-Methods", strings.Join(config.AllowedMethods, ", "))
			w.Header().Set("Access-Control-Allow-Headers", strings.Join(config.AllowedHeaders, ", "))
			if config.MaxAge > 0 {
				w.Header().Set("Access-Control-Max-Age", fmt.Sprintf("%d", config.MaxAge))
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}

		next.ServeHTTP(w, r)
	})
}

// RateLimiter defines the interface for rate limiting logic.
type RateLimiter interface {
	Allow(ctx context.Context, key string) bool
}

// statusRecorder is a wrapper around http.ResponseWriter that captures the status code.
type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (r *statusRecorder) WriteHeader(status int) {
	r.status = status
	r.ResponseWriter.WriteHeader(status)
}

// Proxy is our main handler that wraps the standard library's ReverseProxy.
type Proxy struct {
	resolver           Resolver
	limiter            RateLimiter
	logger             *slog.Logger
	timeout            time.Duration
	requests           atomic.Uint64 // Total requests counter
	rateLimited        atomic.Uint64 // Rate limited (429) requests counter
	badGateway         atomic.Uint64 // Bad gateway (502) requests counter
	gatewayTimeout     atomic.Uint64 // Gateway timeout (504) requests counter
	corsConfig         *CORSConfig
	securityHeadersConfig *SecurityHeadersConfig
	statusCache        *statusCache
}

// NewProxy creates a new Proxy with the given Resolver, RateLimiter, Logger, and Timeout.
// If corsConfig is nil, CORS handling will be disabled.
// If securityHeadersConfig is nil, security headers will use defaults (enabled with HSTS).
func NewProxy(resolver Resolver, limiter RateLimiter, logger *slog.Logger, timeout time.Duration, corsConfig *CORSConfig, securityHeadersConfig *SecurityHeadersConfig) *Proxy {
	if securityHeadersConfig == nil {
		securityHeadersConfig = DefaultSecurityHeadersConfig()
	}
	return &Proxy{
		resolver:              resolver,
		limiter:               limiter,
		logger:                logger,
		timeout:               timeout,
		corsConfig:            corsConfig,
		securityHeadersConfig: securityHeadersConfig,
		statusCache:           newStatusCache(15 * time.Second),
	}
}

// ServeHTTP implements the http.Handler interface.
func (p *Proxy) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// Create the actual handler that does the proxy work
	var handler http.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		p.requests.Add(1) // Increment the total requests counter

		// 1. Handle the metrics endpoint
		if r.URL.Path == "/metrics" {
			p.serveMetrics(w)
			p.logRequest(r, http.StatusOK, start)
			return
		}

		// 2. Handle the status endpoint with cache and cloudmonitor fetch
		if r.URL.Path == "/api/status" {
			status := p.serveStatus(w, r)
			p.logRequest(r, status, start)
			return
		}

		// 2. Resolve the target upstream based on the Host header
		target, err := p.resolver.Resolve(r.Host)
		if err != nil {
			http.Error(w, "Unknown host", http.StatusNotFound)
			p.logRequest(r, http.StatusNotFound, start)
			return
		}

		// 3. Extract Client IP securely
		ip, _, err := net.SplitHostPort(r.RemoteAddr)
		if err != nil {
			ip = r.RemoteAddr
		}

		// 4. Check Rate Limit
		if !p.limiter.Allow(r.Context(), ip) {
			p.rateLimited.Add(1)
			http.Error(w, "Too Many Requests", http.StatusTooManyRequests)
			p.logRequest(r, http.StatusTooManyRequests, start)
			return
		}

		// 5. Configure the Transport with our timeout
		transport := &http.Transport{
			DialContext: (&net.Dialer{
				Timeout: p.timeout,
			}).DialContext,
			ResponseHeaderTimeout: p.timeout,
		}

		// 6. Setup the standard library's reverse proxy
		proxy := &httputil.ReverseProxy{
			Transport: transport,
			Rewrite: func(pr *httputil.ProxyRequest) {
				pr.SetURL(target)
				pr.Out.Host = pr.In.Host
				pr.SetXForwarded()

				// Strip /api prefix from path before forwarding to backend
				// Frontend calls /api/bookmarks, /api/api-keys, /api/webhooks, etc.
				// Backend expects /bookmarks, /api-keys, /webhooks, etc.
				if strings.HasPrefix(pr.Out.URL.Path, "/api/") {
					pr.Out.URL.Path = strings.TrimPrefix(pr.Out.URL.Path, "/api")
				}
				// Also handle exact /api path
				if pr.Out.URL.Path == "/api" {
					pr.Out.URL.Path = "/"
				}
			},
			ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
				status := http.StatusBadGateway
				if errors.Is(err, context.DeadlineExceeded) {
					status = http.StatusGatewayTimeout
					p.gatewayTimeout.Add(1)
				} else {
					var netErr net.Error
					if errors.As(err, &netErr) && netErr.Timeout() {
						status = http.StatusGatewayTimeout
						p.gatewayTimeout.Add(1)
					} else {
						p.badGateway.Add(1)
					}
				}
				http.Error(w, http.StatusText(status), status)
				p.logRequest(r, status, start)
			},
		}

		// 7. Wrap the ResponseWriter to capture the status code
		recorder := &statusRecorder{ResponseWriter: w, status: http.StatusOK}

		// 8. Serve the request
		proxy.ServeHTTP(recorder, r)

		// 9. Log the completed request (only if it wasn't logged in the ErrorHandler)
		if recorder.status != http.StatusBadGateway && recorder.status != http.StatusGatewayTimeout {
			p.logRequest(r, recorder.status, start)
		}
	})

	// Apply CORS middleware if configured
	if p.corsConfig != nil {
		handler = corsMiddleware(handler, p.corsConfig)
	}

	// Apply security headers middleware
	if p.securityHeadersConfig != nil {
		handler = SecurityHeadersMiddleware(handler, p.securityHeadersConfig)
	}

	handler.ServeHTTP(w, r)
}

// serveMetrics writes the Prometheus-compatible metrics.
func (p *Proxy) serveMetrics(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "text/plain; version=0.0.4")

	// Write the total requests metric
	fmt.Fprintf(w, "# HELP reverse_proxy_requests_total Total number of requests handled by the proxy.\n")
	fmt.Fprintf(w, "# TYPE reverse_proxy_requests_total counter\n")
	fmt.Fprintf(w, "reverse_proxy_requests_total %d\n", p.requests.Load())

	// Write the rate limited (429) requests metric
	fmt.Fprintf(w, "# HELP reverse_proxy_rate_limited_total Total number of requests rate limited (429).\n")
	fmt.Fprintf(w, "# TYPE reverse_proxy_rate_limited_total counter\n")
	fmt.Fprintf(w, "reverse_proxy_rate_limited_total %d\n", p.rateLimited.Load())

	// Write the bad gateway (502) requests metric
	fmt.Fprintf(w, "# HELP reverse_proxy_bad_gateway_total Total number of requests resulting in bad gateway (502).\n")
	fmt.Fprintf(w, "# TYPE reverse_proxy_bad_gateway_total counter\n")
	fmt.Fprintf(w, "reverse_proxy_bad_gateway_total %d\n", p.badGateway.Load())

	// Write the gateway timeout (504) requests metric
	fmt.Fprintf(w, "# HELP reverse_proxy_gateway_timeout_total Total number of requests resulting in gateway timeout (504).\n")
	fmt.Fprintf(w, "# TYPE reverse_proxy_gateway_timeout_total counter\n")
	fmt.Fprintf(w, "reverse_proxy_gateway_timeout_total %d\n", p.gatewayTimeout.Load())
}

// logRequest emits a structured JSON log for the request.
func (p *Proxy) logRequest(r *http.Request, status int, start time.Time) {
	if p.logger == nil {
		return
	}

	duration := time.Since(start)
	p.logger.Info("request handled",
		"method", r.Method,
		"path", r.URL.Path,
		"status", status,
		"duration_ms", duration.Milliseconds(),
		"tenant", r.Host,
	)
}
// statusCache holds a cached status fetch with a mutex for thread-safe access.
type statusCache struct {
	data     []byte
	expiresAt time.Time
	mu        sync.RWMutex
}

// newStatusCache creates a new status cache with the given duration.
func newStatusCache(duration time.Duration) *statusCache {
	return &statusCache{
		expiresAt: time.Now().Add(-duration),
	}
}

// get returns the cached data if not expired, otherwise returns nil.
func (sc *statusCache) get() ([]byte, bool) {
	sc.mu.RLock()
	defer sc.mu.RUnlock()
	if time.Now().After(sc.expiresAt) {
		return nil, false
	}
	if len(sc.data) == 0 {
		return nil, false
	}
	return sc.data, true
}

// set updates the cache with new data.
func (sc *statusCache) set(data []byte) {
	sc.mu.Lock()
	defer sc.mu.Unlock()
	sc.data = data
	sc.expiresAt = time.Now().Add(15 * time.Second) // 15s cache TTL
}

// serveStatus handles GET /api/status by fetching from cloudmonitor with cache and timeout.
// Returns the HTTP status code that was sent.
func (p *Proxy) serveStatus(w http.ResponseWriter, r *http.Request) int {
	// Check cache first
	if cached, ok := p.statusCache.get(); ok {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(cached)
		p.logger.Info("serving status from cache")
		return http.StatusOK
	}

	// Fetch from cloudmonitor with short timeout
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, "GET", "http://127.0.0.1:8085/status", nil)
	if err != nil {
		p.logger.Error("failed to create status request", "error", err)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusServiceUnavailable)
		_, _ = w.Write([]byte(`{"error":"service unavailable"}`))
		return http.StatusServiceUnavailable
	}

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		// Timeout or connection refused - return 503
		// Check if it was a context deadline exceeded
		if ctx.Err() == context.DeadlineExceeded {
			p.logger.Warn("cloudmonitor status request timed out")
		} else {
			p.logger.Warn("cloudmonitor status request failed", "error", err)
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusServiceUnavailable)
		_, _ = w.Write([]byte(`{"error":"service unavailable"}`))
		return http.StatusServiceUnavailable
	}
	defer resp.Body.Close()

	// Read the response body
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		p.logger.Error("failed to read cloudmonitor status response", "error", err)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusServiceUnavailable)
		_, _ = w.Write([]byte(`{"error":"service unavailable"}`))
		return http.StatusServiceUnavailable
	}

	// Return the status from cloudmonitor
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body)

	// Update the cache
	p.statusCache.set(body)
	return http.StatusOK
}
