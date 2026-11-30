#!/usr/bin/env bash
set -e

# ========================================================
# ViralMotionStudio Deployment Script for myyoutube.arionextech.in
# Target Port: 5100
# Target Domain: myyoutube.arionextech.in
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

# Ensure domain and port configurations are set
export APP_HOST_PORT=5100
export APP_DOMAIN="myyoutube.arionextech.in"
export PUBLIC_APP_URL="https://myyoutube.arionextech.in"

# Update .env if values are missing or default
if grep -q "APP_HOST_PORT=" .env; then
  sed -i 's/^APP_HOST_PORT=.*/APP_HOST_PORT=5100/' .env
else
  echo "APP_HOST_PORT=5100" >> .env
fi

if grep -q "APP_DOMAIN=" .env; then
  sed -i 's/^APP_DOMAIN=.*/APP_DOMAIN=myyoutube.arionextech.in/' .env
else
  echo "APP_DOMAIN=myyoutube.arionextech.in" >> .env
fi

if grep -q "PUBLIC_APP_URL=" .env; then
  sed -i 's|^PUBLIC_APP_URL=.*|PUBLIC_APP_URL=https://myyoutube.arionextech.in|' .env
else
  echo "PUBLIC_APP_URL=https://myyoutube.arionextech.in" >> .env
fi

echo "Configuration:"
echo "  - Subdomain: $APP_DOMAIN"
echo "  - Local Port: $APP_HOST_PORT"
echo "  - Container Port: 5000"

echo ""
echo "=== [2/5] Building & Launching Docker Container ==="
docker compose down 2>/dev/null || true
docker compose up -d --build

echo ""
echo "=== [3/5] Waiting for Container to be Ready ==="
sleep 5
docker compose ps

echo ""
echo "=== [4/5] Testing Local Health Endpoint ==="
for i in {1..12}; do
  if curl -fsS "http://127.0.0.1:5100/api/health" &> /dev/null; then
    echo "Success: Container is healthy and responding on http://127.0.0.1:5100/api/health"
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
  echo "myyoutube.arionextech.in {"
  echo "    reverse_proxy 127.0.0.1:5100"
  echo "}"
  echo "----------------------------------------"
  echo ""
  echo "Then run: sudo caddy validate && sudo systemctl reload caddy"
elif command -v nginx &> /dev/null || systemctl is-active --quiet nginx 2>/dev/null; then
  echo "Nginx detected on this VPS!"
  echo "Add the following server block to /etc/nginx/sites-available/myyoutube.arionextech.in:"
  echo ""
  echo "----------------------------------------"
  echo "server {"
  echo "    server_name myyoutube.arionextech.in;"
  echo "    client_max_body_size 500M;"
  echo "    location / {"
  echo "        proxy_pass http://127.0.0.1:5100;"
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
  echo "Then run: sudo ln -sf /etc/nginx/sites-available/myyoutube.arionextech.in /etc/nginx/sites-enabled/"
  echo "And reload: sudo nginx -t && sudo systemctl reload nginx"
  echo "Obtain SSL certificate: sudo certbot --nginx -d myyoutube.arionextech.in"
fi

echo ""
echo "Deployment complete! Visit: https://myyoutube.arionextech.in"
