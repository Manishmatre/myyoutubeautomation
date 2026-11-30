# Deploy ViralMotionStudio to `myyoutube.arionextech.in`

The DNS name currently resolves to `2.25.126.135`. The app runs on port 5000 inside Docker. On the VPS, publish that container port to an unused **localhost-only** port and route the domain through the web proxy already serving the other projects.

## 1. Inspect the VPS before changing anything

Connect with your existing VPS SSH user, then run these read-only checks:

```bash
hostname
sudo ss -ltnp
docker ps --format 'table {{.Names}}\t{{.Ports}}' 2>/dev/null || true
for service in caddy nginx apache2; do systemctl is-active "$service" 2>/dev/null || true; done
```

Choose a free port from `5100` to `5199` after reviewing both listening ports and Docker's published ports. Do not stop or reconfigure another project's container. Set the selected value as `APP_HOST_PORT` in the app's production `.env`.

## 2. Configure this app's production environment

Preserve the VPS `.env` and add/update only this app's values:

```env
APP_HOST_PORT=5100
PORT=5000
APP_DOMAIN=myyoutube.arionextech.in
PUBLIC_APP_URL=https://myyoutube.arionextech.in
CORS_ORIGINS=https://myyoutube.arionextech.in,http://myyoutube.arionextech.in,http://127.0.0.1:5100,http://localhost:5100
GOOGLE_REDIRECT_URI=https://myyoutube.arionextech.in/api/youtube/oauth/callback
GOOGLE_AUTH_REDIRECT_URI=https://myyoutube.arionextech.in/api/auth/google/callback
```

Keep the existing database, OAuth client secret, encryption keys, and other production secrets. Do not replace them with `.env.example` values. The container explicitly listens on 5000 internally; Docker publishes `127.0.0.1:5100:5000` so it does not conflict with existing VPS projects.

In Google Cloud Console, add these exact authorized redirect URIs to the existing Web OAuth client:

```text
https://myyoutube.arionextech.in/api/auth/google/callback
https://myyoutube.arionextech.in/api/youtube/oauth/callback
```

## 3. Build and start the app

From the app directory on the VPS:

```bash
docker compose config
docker compose up -d --build
docker compose ps
set -a
. ./.env
set +a
curl -fsS "http://127.0.0.1:${APP_HOST_PORT}/api/health"
```

The shell commands above load the selected port from `.env` for the health check.

## 4. Add a route to the existing reverse proxy

First identify which proxy is already active and inspect its current configuration. Add only this host route to that existing proxy; do not replace its configuration. The upstream is:

```text
127.0.0.1:5100
```

For Caddy, the site block is:

```caddy
myyoutube.arionextech.in {
    reverse_proxy 127.0.0.1:5100
}
```

Validate the full existing Caddy configuration before reloading it:

```bash
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

If the VPS uses Nginx, use this configuration block in `/etc/nginx/sites-available/myyoutube.arionextech.in`:

```nginx
server {
    server_name myyoutube.arionextech.in;
    client_max_body_size 500M;

    location / {
        proxy_pass http://127.0.0.1:5100;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # 300s timeouts prevent 504 Gateway Timeouts during video downloads & FFmpeg transcoding
        proxy_connect_timeout 300s;
        proxy_send_timeout 300s;
        proxy_read_timeout 300s;
        send_timeout 300s;
    }
}
```

Reload Nginx:
```bash
sudo nginx -t && sudo systemctl reload nginx
```

## 5. Verify the live domain

```bash
curl -I https://myyoutube.arionextech.in
curl -fsS https://myyoutube.arionextech.in/api/health
```

Only after HTTPS is serving the app, connect Google OAuth and test sign-in and YouTube channel linking. The new DNS record is already resolving to the VPS, but SSH authentication and the VPS's active proxy/port configuration still need to be verified before routing production traffic.

## Rollback

Remove only the new `myyoutube.arionextech.in` route from the existing proxy and reload it. Stop only this app with `docker compose down`; leave all other VPS projects untouched.
