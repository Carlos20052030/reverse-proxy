# Deployment Guide — Nuntix Reverse Proxy

This document outlines the production deployment process for the Nuntix Reverse Proxy.

## Overview

Nuntix is deployed as a single Docker container that includes both the Go backend and the React frontend assets. It is designed to run in `network_mode: "host"` on a Linux VPS (e.g., Hetzner, DigitalOcean) to allow the proxy to handle TLS termination and bind to ports 80 and 443 directly.

## Prerequisites

- A Linux VPS with Docker and Docker Compose installed.
- Domains (e.g., `nuntix.com.br`, `api.nuntix.com.br`) pointing to the VPS IP.
- Port 80 and 443 open in the firewall (UFW).

## Deployment Steps

### 1. Environment Configuration

Create a `.env` file in the root directory:

```env
DATABASE_URL=postgres://user:password@localhost:5432/dbname
LOCAL_DEV=false
```

### 2. Build and Run

Use Docker Compose to build and start the service:

```bash
docker compose up -d --build
```

The multi-stage Dockerfile will:
1. Build the React frontend using Node.
2. Build the Go binary.
3. Combine them into a final lightweight image.

### 3. Automated Health Checks

After deployment, run the health check script to verify everything is working:

```bash
make check-prod
```

To also check the container status on the VPS (if running locally):

```bash
make check-vps
```

## Maintenance

### Certificates
The proxy uses `golang.org/x/crypto/acme/autocert` to automatically provision and renew TLS certificates from Let's Encrypt. Certificates are stored in the `/app/certs` directory (mapped via volume in Docker).

### Logs
Structured JSON logs are sent to `stdout`. You can view them using:

```bash
docker compose logs -f proxy
```

### Metrics
Prometheus metrics are available at `https://nuntix.com.br/metrics`.
