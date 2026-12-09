# Nuntix Reverse Proxy Makefile

SHELL := /bin/bash

.PHONY: test test-proxy test-frontend check-prod check-vps help

# Default target
help:
	@echo "Available targets:"
	@echo "  make test          - Run all tests (proxy + frontend)"
	@echo "  make test-proxy    - Run Go proxy tests only"
	@echo "  make test-frontend - Run frontend tests only"
	@echo "  make check-prod    - Run production health checks"
	@echo "  make check-vps     - Run production health checks + VPS container status"
	@echo "  make build         - Build proxy binary and frontend"
	@echo "  make build-proxy   - Build Go proxy binary"
	@echo "  make build-frontend- Build frontend assets"
	@echo "  make help          - Show this help"

# Run all tests
test: test-proxy test-frontend

# Run Go proxy tests
test-proxy:
	@echo "Running Go proxy tests..."
	go test ./...

# Run frontend tests
test-frontend:
	@echo "Running frontend tests..."
	cd frontend && npm test

# Run production health checks
check-prod:
	@echo "Running production health checks..."
	./scripts/check-prod.sh

# Run production health checks + VPS container status
check-vps:
	@echo "Running production health checks with VPS..."
	./scripts/check-prod.sh --vps

# Build everything
build: build-proxy build-frontend

# Build Go proxy binary
build-proxy:
	@echo "Building proxy binary..."
	go build -o proxy ./cmd/proxy

# Build frontend assets
build-frontend:
	@echo "Building frontend..."
	cd frontend && npm run build