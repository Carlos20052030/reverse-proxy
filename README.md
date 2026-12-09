# Nuntix - API Gateway & Full-Stack Monorepo

A production-ready, multi-tenant API Gateway built from scratch in Go, now serving its own React Frontend from a single unified Docker container.

This is **Project 4** of my backend portfolio. The goal was to master low-level HTTP, network programming, and infrastructure while delivering a complete Full-Stack SaaS foundation.

## Features

### Backend (API Gateway)
- **Host-based Routing:** Routes traffic to different upstreams dynamically based on the `Host` header.
- **Dynamic Tenant Resolution:** Resolves hosts like `api.nuntix.com.br` and `webhooks.nuntix.com.br` to their respective backend services.
- **TLS Termination:** Automatic HTTPS via Let's Encrypt (`autocert`), handling ACME HTTP-01 challenges natively in Go.
- **HTTP Security Headers:** Implements `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and HSTS via custom middleware.
- **CORS Management:** Built-in CORS middleware with configurable origins (e.g., `nuntix.com.br`, `localhost:5173`).
- **In-Memory Rate Limiting:** Thread-safe Token Bucket algorithm per client IP (extracted from `RemoteAddr`).
- **Observability:** Prometheus-compatible `/metrics` endpoint and structured JSON logging via `log/slog`.

### Frontend (React Dashboard)
- **Single Container Deployment:** The Go binary serves the React SPA (`frontend/dist`) directly.
- **Dashboard UI:** Built with React, Vite, and Tailwind CSS v4, featuring:
  - **API Keys Manager:** Generate and revoke Machine-to-Machine keys.
  - **Webhooks:** Interface with styled `ConfirmModal` for safer endpoint management.
  - **Billing & Quotas:** Usage tracking and billing management pages.
  - **Docs:** Integrated documentation and API reference.
  - **Metrics Visualization:** Integrated observability data.

## Architecture

The project is a **Monorepo**. The Go reverse proxy acts as a gateway, an API router, and a static file server for the React frontend.

- `cmd/proxy`: Application entrypoint (Go).
- `internal/proxy`: Core reverse proxy logic, middlewares, and ratelimiter.
- `frontend`: React SPA (Vite + TypeScript + Tailwind CSS).
- `docs`: Project scope, architecture, deployment guide, and roadmap.
- `scripts`: Utility scripts for production monitoring (`check-prod.sh`).

## Tech Stack

- **Backend:** Go 1.27.1 (Standard Library, `autocert`, `pgx`)
- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS v4
- **Database:** PostgreSQL
- **Infrastructure:** Docker, Docker Compose, UFW, Let's Encrypt.

## Getting Started

1. Clone the repository:
   ```bash
   git clone https://github.com/Carlos20052030/reverse-proxy.git
   cd reverse-proxy
   ```

2. Run the local development environment (requires Docker). Ensure you have a `.env` file based on `.env.example` and a `config.json` based on `config.example.json`.
   ```bash
   docker compose up -d --build
   ```

3. Access the dashboard at `http://localhost:8080` (make sure `LOCAL_DEV=true` is set in your `.env` to bypass TLS locally).

## Development and Operations

Use the provided `Makefile` for common tasks:

- `make test`: Run all tests (proxy + 88 Vitest tests in frontend).
- `make check-prod`: Run production health checks via `scripts/check-prod.sh`.
- `make check-vps`: Run health checks and verify VPS container status.
- `make build`: Build both proxy and frontend assets.

### CI/CD Pipeline
The project includes a GitHub Actions workflow (`deploy.yml`) that automates:
1. **Security:** Runs `gosec` for static analysis.
2. **Testing:** Executes E2E tests using Playwright.
3. **Delivery:** Builds and pushes Docker images to GHCR.
4. **Deployment:** Automatically deploys to the production VPS via SSH.

## Production Deployment

The project uses a multi-stage Docker build and runs in `network_mode: "host"` on a Linux VPS. It automatically provisions TLS certificates for `nuntix.com.br`. For detailed instructions, see [docs/deployment.md](docs/deployment.md).

## Documentation

- [Scope & Product Vision](docs/scope.md)
- [Architecture & Design Decisions](docs/architecture.md)
- [Deployment Guide](docs/deployment.md)
- [Roadmap](docs/roadmap.md)
- [Postmortem](docs/postmortem.md)

## Roadmap

- [x] **Phase 1:** Core proxy, rate limiting, and observability.
- [x] **Phase 2:** Multi-tenant registry (Postgres), TLS termination, and Full-Stack Monorepo integration.
- [x] **Phase 2.5:** React UI (Login, Dashboard, API Keys, Webhooks) and Tailwind CSS.
- [x] **Phase 3:** API Key Authentication.
- [ ] **Phase 4:** Dashboard Metrics & Observability (Charts).
- [ ] **Phase 5:** Distributed Rate Limiting (Redis-backed).
```
