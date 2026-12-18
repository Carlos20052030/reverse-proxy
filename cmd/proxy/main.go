package main

import (
	"crypto/tls"
	"database/sql"
	"log/slog"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "github.com/jackc/pgx/v5/stdlib"
	"golang.org/x/crypto/acme/autocert"

	"github.com/Carlos20052030/reverse-proxy/internal/proxy"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))

	// Database connection (kept for potential future use / health checks)
	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		dbURL = "postgres://bookmarks:senha_simples_local_123@localhost:5432/webhook_dispatcher?sslmode=disable"
	}

	db, err := sql.Open("pgx", dbURL)
	if err != nil {
		logger.Error("failed to connect to database", "error", err)
		os.Exit(1)
	}
	defer db.Close()

	if err := db.Ping(); err != nil {
		logger.Error("failed to ping database", "error", err)
		os.Exit(1)
	}
	logger.Info("connected to database")

	// Let's Encrypt configuration
	certManager := autocert.Manager{
		Prompt:     autocert.AcceptTOS,
		Cache:      autocert.DirCache("/app/certs"),
		HostPolicy: autocert.HostWhitelist("nuntix.com.br", "api.nuntix.com.br", "webhooks.nuntix.com.br"),
	}

	// Backend URLs (static per requirements)
	bookmarksAPI, _ := url.Parse("http://127.0.0.1:8081")
	webhookDispatcher, _ := url.Parse("http://127.0.0.1:8082")

	// Create the proxy with resolver, rate limiter, and metrics
	// The resolver maps hosts to upstream URLs
	resolver := proxy.NewMapResolver(map[string]string{
		"api.nuntix.com.br":        bookmarksAPI.String(),
		"webhooks.nuntix.com.br":   webhookDispatcher.String(),
		// nuntix.com.br routes based on path prefix in the proxy's ServeHTTP
	})

	// Rate limiter - use InMemoryRateLimiter with high limits for development
	// In production, configure appropriate rate/burst values
	rateLimiter := proxy.NewInMemoryRateLimiter(1000, 2000) // 1000 req/s, burst of 2000

	// Create the proxy with 5s timeout, CORS config, and security headers config
	corsConfig := proxy.DefaultCORSConfig()
	securityHeadersConfig := proxy.DefaultSecurityHeadersConfig()
	proxyInstance := proxy.NewProxy(resolver, rateLimiter, logger, 5*time.Second, corsConfig, securityHeadersConfig)

	// Static file server for React frontend
	staticDir := "./frontend/dist"
	fs := http.FileServer(http.Dir(staticDir))

	// Main handler - wraps the proxy with SPA fallback for nuntix.com.br
	// For webhooks.nuntix.com.br, we use a direct proxy without /api/ path stripping
	// to preserve production behavior (old main.go had "No path rewriting needed")
	webhookDirectProxy := &httputil.ReverseProxy{
		Transport: &http.Transport{
			ResponseHeaderTimeout: 5 * time.Second,
		},
		Rewrite: func(r *httputil.ProxyRequest) {
			r.SetURL(webhookDispatcher)
			r.Out.Host = r.In.Host
			r.SetXForwarded()
			// No path rewriting for webhooks.nuntix.com.br (preserves old behavior)
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			logger.Error("webhook proxy error", "error", err, "path", r.URL.Path)
			http.Error(w, "Bad Gateway", http.StatusBadGateway)
		},
	}

	var mainHandler http.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host := strings.Split(r.Host, ":")[0]
		path := r.URL.Path

		logger.Info("request", "host", host, "path", path, "method", r.Method)

		// Intercept /metrics FIRST - before any host/SPA routing
		// This ensures GET /metrics returns Prometheus metrics on ALL hosts (including nuntix.com.br)
		if path == "/metrics" {
			proxyInstance.ServeHTTP(w, r)
			return
		}

		// Handle webhooks.nuntix.com.br directly without /api/ path stripping
		if host == "webhooks.nuntix.com.br" {
			webhookDirectProxy.ServeHTTP(w, r)
			return
		}

		// For nuntix.com.br, we need to handle SPA fallback for non-API paths
		if host == "nuntix.com.br" {
			// Check if it's an API path that should be proxied
			if strings.HasPrefix(path, "/api/webhooks") {
				// /api/webhooks* → webhook-dispatcher
				r.URL.Path = strings.TrimPrefix(path, "/api/webhooks")
				if r.URL.Path == "" {
					r.URL.Path = "/"
				}
				r.Host = "webhooks.nuntix.com.br"
			} else if strings.HasPrefix(path, "/api/") {
				// /api/* → bookmarks-api
				r.Host = "api.nuntix.com.br"
			} else if strings.HasPrefix(path, "/in/") {
				// /in/* → bookmarks-api, preserving full path (no strip)
				// Frontend calls /in/{source_id}, backend expects /in/{source_id}
				r.Host = "api.nuntix.com.br"
			} else {
				// ALL other paths → React SPA
				serveReactApp(w, r, staticDir, fs)
				return
			}
		}

		// Delegate to the proxy for all other cases (api.nuntix.com.br, etc.)
		proxyInstance.ServeHTTP(w, r)
	})

	// Health check endpoint (optional, for monitoring)
	http.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		w.Write([]byte(`{"status":"ok"}`))
	})

	// Wrap mainHandler with security headers middleware
	// This applies to all routes served by mainHandler (HTTPS on :443 and LOCAL_DEV on :8080)
	// The ACME handler on :80 (certManager.HTTPHandler) is separate and not affected
	mainHandler = proxy.SecurityHeadersMiddleware(mainHandler, securityHeadersConfig)

	// Start HTTP server (ACME challenge and HTTPS redirect)
	go func() {
		logger.Info("starting HTTP redirect server", "address", ":80")
		if err := http.ListenAndServe(":80", certManager.HTTPHandler(nil)); err != nil {
			logger.Error("http server failed", "error", err)
			os.Exit(1)
		}
	}()

	// Local development mode: bypass TLS
	if os.Getenv("LOCAL_DEV") == "true" {
		logger.Info("starting LOCAL DEVELOPMENT HTTP server", "address", ":8080")
		if err := http.ListenAndServe(":8080", mainHandler); err != nil {
			logger.Error("local http server failed", "error", err)
			os.Exit(1)
		}
		return
	}

	// Start HTTPS server
	server := &http.Server{
		Addr:      ":443",
		Handler:   mainHandler,
		TLSConfig: &tls.Config{GetCertificate: certManager.GetCertificate},
	}

	logger.Info("starting HTTPS reverse proxy", "address", ":443")
	if err := server.ListenAndServeTLS("", ""); err != nil {
		logger.Error("https server failed", "error", err)
		os.Exit(1)
	}
}

// serveReactApp serves the React SPA (index.html for non-existent files)
func serveReactApp(w http.ResponseWriter, r *http.Request, staticDir string, fs http.Handler) {
	// Use os.DirFS for safe path handling (prevents path traversal)
	fsys := os.DirFS(staticDir)

	// Clean the request path to prevent traversal, then check if file exists
	cleanPath := filepath.Clean(r.URL.Path)
	// Remove leading slash for fsys.Open
	cleanPath = strings.TrimPrefix(cleanPath, "/")

	// Check if file exists using the safe filesystem abstraction
	if _, err := fsys.Open(cleanPath); err != nil {
		// File doesn't exist, serve index.html for SPA routing
		http.ServeFile(w, r, filepath.Join(staticDir, "index.html"))
		return
	}
	// File exists, serve it via the FileServer
	fs.ServeHTTP(w, r)
}