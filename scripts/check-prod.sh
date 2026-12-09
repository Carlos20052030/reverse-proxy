#!/usr/bin/env bash
# Production health check script for Nuntix
# Usage: ./scripts/check-prod.sh [--vps]

set -euo pipefail

# Colors for output
readonly RED='\033[0;31m'
readonly GREEN='\033[0;32m'
readonly YELLOW='\033[1;33m'
readonly BLUE='\033[0;34m'
readonly NC='\033[0m' # No Color

# Configuration
readonly FRONTEND_URL="https://nuntix.com.br"
readonly API_URL="https://api.nuntix.com.br"
readonly WEBHOOKS_URL="https://webhooks.nuntix.com.br"

# Parse arguments
CHECK_VPS=false
if [[ "${1:-}" == "--vps" ]]; then
    CHECK_VPS=true
fi

# Counters
PASS_COUNT=0
FAIL_COUNT=0
WARN_COUNT=0

print_pass() {
    echo -e "${GREEN}[PASS]${NC} $*"
    PASS_COUNT=$((PASS_COUNT + 1))
}

print_fail() {
    echo -e "${RED}[FAIL]${NC} $*"
    FAIL_COUNT=$((FAIL_COUNT + 1))
}

print_warn() {
    echo -e "${YELLOW}[WARN]${NC} $*"
    WARN_COUNT=$((WARN_COUNT + 1))
}

print_info() {
    echo -e "${BLUE}[INFO]${NC} $*"
}

# Check HTTP status and optionally security headers
check_endpoint() {
    local name="$1"
    local url="$2"
    local expected_status="${3:-200}"
    local check_headers="${4:-true}"

    print_info "Checking $name: $url"

    # Use curl with timeout, follow redirects, silent, show error
    local response
    response=$(curl -sS -L --max-time 10 -w "\n%{http_code}" "$url" 2>/dev/null || true)

    local body
    body=$(echo "$response" | head -n -1)
    local status
    status=$(echo "$response" | tail -n1)

    if [[ "$status" == "$expected_status" ]]; then
        print_pass "$name returned HTTP $status"
    else
        print_fail "$name returned HTTP $status (expected $expected_status)"
    fi

    if [[ "$check_headers" == "true" && "$url" == https://* ]]; then
        # Get headers only
        local headers
        headers=$(curl -sS -L --max-time 10 -I "$url" 2>/dev/null || true)

        # Check for security headers (case-insensitive, count occurrences)
        local x_content_type_options
        x_content_type_options=$(echo "$headers" | grep -i "x-content-type-options:" | wc -l)
        if [[ "$x_content_type_options" -eq 1 ]]; then
            print_pass "$name has unique X-Content-Type-Options header"
        elif [[ "$x_content_type_options" -eq 0 ]]; then
            print_fail "$name is missing X-Content-Type-Options header"
        else
            print_fail "$name has duplicate X-Content-Type-Options headers ($x_content_type_options)"
        fi

        local x_frame_options
        x_frame_options=$(echo "$headers" | grep -i "x-frame-options:" | wc -l)
        if [[ "$x_frame_options" -eq 1 ]]; then
            print_pass "$name has unique X-Frame-Options header"
        elif [[ "$x_frame_options" -eq 0 ]]; then
            print_fail "$name is missing X-Frame-Options header"
        else
            print_fail "$name has duplicate X-Frame-Options headers ($x_frame_options)"
        fi

        local hsts
        hsts=$(echo "$headers" | grep -i "strict-transport-security:" | wc -l)
        if [[ "$hsts" -eq 1 ]]; then
            print_pass "$name has unique Strict-Transport-Security header"
        elif [[ "$hsts" -eq 0 ]]; then
            print_fail "$name is missing Strict-Transport-Security header"
        else
            print_fail "$name has duplicate Strict-Transport-Security headers ($hsts)"
        fi
    fi

    # Always return success to not trigger set -e
    return 0
}

# Check HTTP status with flexible expected status codes (comma-separated)
check_endpoint_flexible() {
    local name="$1"
    local url="$2"
    local expected_statuses="$3"  # comma-separated, e.g., "200,404"
    local check_headers="${4:-true}"

    print_info "Checking $name: $url"

    # Use curl with timeout, follow redirects, silent, show error
    local response
    response=$(curl -sS -L --max-time 10 -w "\n%{http_code}" "$url" 2>/dev/null || true)

    local body
    body=$(echo "$response" | head -n -1)
    local status
    status=$(echo "$response" | tail -n1)

    # Check if status matches any expected status
    local matched=false
    IFS=',' read -ra expected_array <<< "$expected_statuses"
    for expected in "${expected_array[@]}"; do
        if [[ "$status" == "$expected" ]]; then
            matched=true
            break
        fi
    done

    if [[ "$matched" == "true" ]]; then
        print_pass "$name returned HTTP $status (accepted: $expected_statuses)"
    else
        print_fail "$name returned HTTP $status (expected one of: $expected_statuses)"
    fi

    if [[ "$check_headers" == "true" && "$url" == https://* ]]; then
        # Get headers only
        local headers
        headers=$(curl -sS -L --max-time 10 -I "$url" 2>/dev/null || true)

        # Check for security headers (case-insensitive, count occurrences)
        local x_content_type_options
        x_content_type_options=$(echo "$headers" | grep -i "x-content-type-options:" | wc -l)
        if [[ "$x_content_type_options" -eq 1 ]]; then
            print_pass "$name has unique X-Content-Type-Options header"
        elif [[ "$x_content_type_options" -eq 0 ]]; then
            print_fail "$name is missing X-Content-Type-Options header"
        else
            print_fail "$name has duplicate X-Content-Type-Options headers ($x_content_type_options)"
        fi

        local x_frame_options
        x_frame_options=$(echo "$headers" | grep -i "x-frame-options:" | wc -l)
        if [[ "$x_frame_options" -eq 1 ]]; then
            print_pass "$name has unique X-Frame-Options header"
        elif [[ "$x_frame_options" -eq 0 ]]; then
            print_fail "$name is missing X-Frame-Options header"
        else
            print_fail "$name has duplicate X-Frame-Options headers ($x_frame_options)"
        fi

        local hsts
        hsts=$(echo "$headers" | grep -i "strict-transport-security:" | wc -l)
        if [[ "$hsts" -eq 1 ]]; then
            print_pass "$name has unique Strict-Transport-Security header"
        elif [[ "$hsts" -eq 0 ]]; then
            print_fail "$name is missing Strict-Transport-Security header"
        else
            print_fail "$name has duplicate Strict-Transport-Security headers ($hsts)"
        fi
    fi

    return 0
}

# Check auth protection (should return 401 without token)
check_auth_protection() {
    local name="$1"
    local url="$2"
    local method="${3:-GET}"

    print_info "Checking auth protection for $name: $method $url"

    local status
    if [[ "$method" == "POST" ]]; then
        status=$(curl -sS -L --max-time 10 -X POST -w "%{http_code}" -o /dev/null "$url" 2>/dev/null || echo "000")
    else
        status=$(curl -sS -L --max-time 10 -w "%{http_code}" -o /dev/null "$url" 2>/dev/null || echo "000")
    fi

    if [[ "$status" == "401" ]]; then
        print_pass "$name correctly returns 401 without token"
    else
        print_fail "$name returned HTTP $status (expected 401)"
    fi
}

# Check VPS containers via SSH
check_vps() {
    print_info "Checking VPS containers via SSH..."

    # Check if we can connect
    if ! ssh -o ConnectTimeout=10 -o BatchMode=yes nuntix "echo 'SSH OK'" >/dev/null 2>&1; then
        print_fail "Cannot connect to VPS via SSH (host 'nuntix')"
        return 1
    fi
    print_pass "SSH connection to VPS successful"

    # Get container status
    local containers
    containers=$(ssh -o ConnectTimeout=10 -o BatchMode=yes nuntix "docker ps --format '{{.Names}} {{.Status}} {{.RestartCount}}'" 2>/dev/null || true)

    if [[ -z "$containers" ]]; then
        print_warn "No containers found or docker not accessible"
        return 0
    fi

    local all_up=true
    while IFS= read -r line; do
        if [[ -z "$line" ]]; then
            continue
        fi
        local name status restarts
        name=$(echo "$line" | awk '{print $1}')
        status=$(echo "$line" | awk '{print $2}')
        restarts=$(echo "$line" | awk '{print $3}')

        if [[ "$status" == "Up" ]]; then
            if [[ "$restarts" -gt 0 ]]; then
                print_warn "Container $name is Up but has $restarts restart(s)"
            else
                print_pass "Container $name is Up (0 restarts)"
            fi
        else
            print_fail "Container $name is $status"
            all_up=false
        fi
    done <<< "$containers"

    if [[ "$all_up" == "true" ]]; then
        print_pass "All containers are Up"
    fi
}

# Main execution
main() {
    echo "========================================="
    echo "  Nuntix Production Health Check"
    echo "========================================="
    echo ""

    # Check main endpoints
    print_info "=== Checking Public Endpoints ==="
    check_endpoint "Frontend (root)" "$FRONTEND_URL/"
    check_endpoint "Frontend (login)" "$FRONTEND_URL/login"
    check_endpoint "API Health" "$API_URL/health" 200 true
    # Webhooks base route - accept 200 or 404 as valid (no health endpoint)
    check_endpoint_flexible "Webhooks Base" "$WEBHOOKS_URL/" "200,404" true

    echo ""
    print_info "=== Checking Auth Protection ==="
    check_auth_protection "API Bookmarks" "$API_URL/bookmarks" "GET"
    check_auth_protection "Webhooks Test" "$WEBHOOKS_URL/webhooks/test-id/test" "POST"

    if [[ "$CHECK_VPS" == "true" ]]; then
        echo ""
        print_info "=== Checking VPS Containers ==="
        check_vps
    fi

    echo ""
    echo "========================================="
    echo "  Summary"
    echo "========================================="
    echo -e "${GREEN}Passed:${NC} $PASS_COUNT"
    echo -e "${RED}Failed:${NC} $FAIL_COUNT"
    echo -e "${YELLOW}Warnings:${NC} $WARN_COUNT"
    echo "========================================="

    if [[ $FAIL_COUNT -gt 0 ]]; then
        exit 1
    fi
    exit 0
}

main "$@"