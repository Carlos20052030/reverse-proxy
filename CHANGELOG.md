# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased] - 2026-12-09

### Added
- **Prometheus Metrics**: Integrated `/metrics` endpoint providing counters for total requests, 429 (rate limited), 502 (bad gateway), and 504 (gateway timeout).
- **HTTP Security Headers**: Middleware adding `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and `Strict-Transport-Security` (HSTS).
- **CORS Support**: Configurable CORS middleware to handle cross-origin requests for the Nuntix domains and local development.
- **Production Health Checks**: New `scripts/check-prod.sh` script and corresponding `make check-prod` and `make check-vps` targets for automated monitoring.
- **Styled Modals**: Replaced native browser `confirm()` with a custom `ConfirmModal` component in the Webhooks management UI.
- **UI Polishing**: Optimized Webhooks table layout and improved toast messages for test webhooks.

### Changed
- **Rate Limiting**: Enhanced in-memory rate limiter using a thread-safe Token Bucket algorithm per client IP.
- **Frontend Build**: Updated to use Tailwind CSS v4 for improved performance and modern styling.
- **Proxy Routing**: Refined routing logic in `main.go` to handle path-based routing for `/api` prefixes while serving the SPA.

### Fixed
- **Table Layout**: Fixed horizontal scrolling issues in the Webhooks table by compacting columns.
- **Test Webhook Button**: Now correctly shown for non-inactive endpoints.
- **SPA Fallback**: Improved path handling for serving the React frontend to prevent directory traversal and ensure correct routing.

## [1.0.0] - 2026-10-25
- Initial release of the Nuntix Reverse Proxy.
- Core proxy logic with host-based routing.
- Let's Encrypt integration via `autocert`.
- React frontend serving from the same binary.
- Basic API key and bookmark management.
