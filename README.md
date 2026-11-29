# myyoutubeautomation

Private YouTube channel workspace for preparing, scheduling, and publishing videos to connected channels.

Production domain: [myyoutube.arionextech.in](https://myyoutube.arionextech.in)

This is one application with a web dashboard, API, and video-rendering engine. The folders are source areas for that same app, not separate VPS projects:

- `dashboard/` — browser frontend
- `server/` — API, authentication, scheduling, and publishing
- `src/` — Remotion video compositions and rendering engine
- `public/` — app assets and runtime media directories
- `scripts/` — asset generation and manual render helpers

## Features

- Connect multiple YouTube channels with Google OAuth.
- Upload videos, edit metadata, and publish now or schedule for later.
- Review channel publishing activity and YouTube analytics.
- Configure optional per-channel daily AI writing, video rendering, scheduling, and publishing.
- Optionally cross-post to connected Meta destinations.

## Run locally

Requirements: Node.js 22.19+ and Chrome/Chromium for Remotion rendering.

```bash
git clone https://github.com/Manishmatre/myyoutubeautomation.git
cd myyoutubeautomation
npm ci
Copy-Item .env.example .env
```

Fill the required server-side OAuth, session/encryption, database, and provider credentials in `.env`. Never commit `.env` or runtime database/media files.

Run the local API and dashboard in separate terminals:

```bash
npm run server
npm run dashboard
```

The API defaults to `http://localhost:4000`; Vite serves the dashboard at `http://localhost:5173`.

## Deploy to the VPS

See [DEPLOY_MYYOUTUBE.md](DEPLOY_MYYOUTUBE.md). It uses a localhost-only Docker port behind the VPS's existing reverse proxy. Inspect active VPS ports before setting `APP_HOST_PORT`.

## Google OAuth callbacks

Register these exact redirect URIs on the Google OAuth Web client:

```text
https://myyoutube.arionextech.in/api/auth/google/callback
https://myyoutube.arionextech.in/api/youtube/oauth/callback
```

## Security and runtime data

Keep API keys and OAuth secrets in server-side environment variables only. Local workspace data, channel tokens, uploads, rendered videos, and generated voiceover files are excluded from this repository.
