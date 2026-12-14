#!/usr/bin/env bash
set -e

# ========================================================
# MyYTStudio Deployment Script for myytstudio.arionextech.in
# Target Port: 5100
# Target Domain: myytstudio.arionextech.in
# ========================================================

echo "=== [1/5] Checking Environment & Pre-requisites ==="

if ! command -v docker &> /dev/null; then
  echo "Error: Docker is not installed. Please install Docker and Docker Compose first."
  exit 1
fi

if [ ! -f .env ]; then
  if [ -f .env.example ]; then
    echo "Creating .env from .env.example..."
    cp .env.example .env
  else
    echo "Error: .env file not found. Please create one with your production secrets."
    exit 1
  fi
fi

# Preserve the port already assigned to this app in its private .env.
APP_HOST_PORT="${APP_HOST_PORT:-$(sed -n 's/^APP_HOST_PORT=//p' .env | head -n 1)}"
APP_HOST_PORT="${APP_HOST_PORT:-5100}"
export APP_HOST_PORT
export APP_DOMAIN="myytstudio.arionextech.in"
export PUBLIC_APP_URL="https://myytstudio.arionextech.in"

if grep -q "^APP_HOST_PORT=" .env; then
  sed -i "s/^APP_HOST_PORT=.*/APP_HOST_PORT=${APP_HOST_PORT}/" .env
else
  echo "APP_HOST_PORT=${APP_HOST_PORT}" >> .env
fi

for setting in \
  "APP_DOMAIN=myytstudio.arionextech.in" \
  "PUBLIC_APP_URL=https://myytstudio.arionextech.in" \
  "ADMIN_DOMAIN=admin.myytstudio.arionextech.in" \
  "COOKIE_DOMAIN=.arionextech.in" \
  "CORS_ORIGINS=https://myytstudio.arionextech.in,https://admin.myytstudio.arionextech.in" \
  "GOOGLE_REDIRECT_URI=https://myytstudio.arionextech.in/api/youtube/oauth/callback" \
  "GOOGLE_AUTH_REDIRECT_URI=https://myytstudio.arionextech.in/api/auth/google/callback" \
  "META_REDIRECT_URI=https://myytstudio.arionextech.in/api/meta/oauth/callback"; do
  key="${setting%%=*}"
  if grep -q "^${key}=" .env; then
    sed -i "s|^${key}=.*|${setting}|" .env
  else
    echo "$setting" >> .env
  fi
done

echo ""
echo "=== [2/5] Building & Launching Docker Container ==="
docker compose up -d --build

echo ""
echo "=== [3/5] Waiting for Container to be Ready ==="
sleep 5
docker compose ps

echo ""
echo "=== [4/5] Testing Local Health Endpoint ==="
for i in {1..12}; do
  if curl -fsS "http://127.0.0.1:${APP_HOST_PORT}/api/health" &> /dev/null; then
    echo "Success: Container is healthy and responding on http://127.0.0.1:${APP_HOST_PORT}/api/health"
    break
  fi
  echo "Waiting for service to become responsive (attempt $i/12)..."
  sleep 3
done

echo ""
echo "=== [5/5] Reverse Proxy Configuration Guide ==="
if command -v caddy &> /dev/null || systemctl is-active --quiet caddy 2>/dev/null; then
  echo "Caddy detected on this VPS!"
  echo "Add the following snippet to your /etc/caddy/Caddyfile:"
  echo ""
  echo "----------------------------------------"
  echo "myytstudio.arionextech.in, admin.myytstudio.arionextech.in {"
  echo "    reverse_proxy 127.0.0.1:${APP_HOST_PORT}"
  echo "}"
  echo "----------------------------------------"
  echo ""
  echo "Then run: sudo caddy validate && sudo systemctl reload caddy"
elif command -v nginx &> /dev/null || systemctl is-active --quiet nginx 2>/dev/null; then
  echo "Nginx detected on this VPS!"
  echo "Add the following server block to /etc/nginx/sites-available/myytstudio.arionextech.in:"
  echo ""
  echo "----------------------------------------"
  echo "server {"
  echo "    server_name myytstudio.arionextech.in admin.myytstudio.arionextech.in;"
  echo "    client_max_body_size 500M;"
  echo "    location / {"
  echo "        proxy_pass http://127.0.0.1:${APP_HOST_PORT};"
  echo "        proxy_http_version 1.1;"
  echo "        proxy_set_header Upgrade \$http_upgrade;"
  echo "        proxy_set_header Connection 'upgrade';"
  echo "        proxy_set_header Host \$host;"
  echo "        proxy_cache_bypass \$http_upgrade;"
  echo "        proxy_set_header X-Real-IP \$remote_addr;"
  echo "        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;"
  echo "        proxy_set_header X-Forwarded-Proto \$scheme;"
  echo "        proxy_connect_timeout 300s;"
  echo "        proxy_send_timeout 300s;"
  echo "        proxy_read_timeout 300s;"
  echo "        send_timeout 300s;"
  echo "    }"
  echo "}"
  echo "----------------------------------------"
  echo ""
  echo "Then run: sudo ln -sf /etc/nginx/sites-available/myytstudio.arionextech.in /etc/nginx/sites-enabled/"
  echo "And reload: sudo nginx -t && sudo systemctl reload nginx"
  echo "Obtain SSL certificate: sudo certbot --nginx -d myytstudio.arionextech.in -d admin.myytstudio.arionextech.in"
fi

echo ""
echo "Studio: https://myytstudio.arionextech.in"
echo "Admin:  https://admin.myytstudio.arionextech.in"
