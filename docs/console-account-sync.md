# Console account sync integration

## Current state

The map now includes a console-progress panel, a manual sync action, an app-open status check, and portable progress backups. The existing checklist remains device-local and is not overwritten by an unavailable sync service.

This repository is a static client-side app. The UI deliberately does **not** collect PlayStation or Microsoft passwords, browser tokens, or session cookies. Live account linking is not active until a trusted server-side API is deployed.

## Required server endpoints

Implement these same-origin endpoints behind HTTPS:

- `GET /api/platform/status`
  - Returns `{ "connectedPlatforms": ["xbox", "playstation"] }` for the signed-in site user.
  - May include same-origin `authUrls`, e.g. `{ "xbox": "/auth/xbox", "playstation": "/auth/playstation" }`.
- `POST /api/platform/sync`
  - Requires the user's authenticated server session and CSRF protection.
  - Returns `{ "connectedPlatforms": ["xbox"], "achievements": ["achievement-id"], "playtimeMinutes": 1234 }`.
  - Achievement IDs must match IDs in the `GTA6_ACHIEVEMENTS` list in `app.js`. Unknown IDs are ignored by the display.

The client invokes the status endpoint on app open and invokes sync automatically only when at least one platform is connected. The Sync button invokes the same sync endpoint manually.

## Authentication and provider notes

### Xbox

Use Microsoft identity authorization on the server, validate the authorization response and requested scopes, then exchange/validate Xbox user authorization and XSTS credentials server-side. Keep refresh tokens encrypted at rest. Never expose client secrets, refresh tokens, or XSTS tokens to browser JavaScript.

### PlayStation Network

Label this provider unofficial. Sony does not offer a generally available public consumer API for third-party trophy integrations. Any community PSN integration may depend on undocumented endpoints, can break without notice, and must be reviewed for current terms and security before deployment. Do not ask users to paste PSN passwords or account cookies into this app. Prefer a server-side, user-authorized flow supported by the chosen integration, and disclose its unofficial status.

## Data model and safety

- Associate each provider identity with an internal user ID. Never use a public gamer tag as the authorization credential.
- Store only the minimum achievement and playtime fields needed for the dashboard.
- Use HTTPS, secure HttpOnly SameSite cookies, CSRF protection, rate limiting, and encrypted provider tokens.
- Provide disconnect and token-revocation actions.
- Do not claim that console achievements prove individual map collectibles were found. The map's collectible/activity checklist remains its own player-entered progress.
- The browser backup contains only local map checklist and achievement IDs. It does not contain provider credentials.

## Hosting requirement

GitHub Pages and other static hosting cannot run these authenticated API routes. Deploy a small server/API (or serverless functions) on a trusted host and route `/api/platform/*` and `/auth/*` to it on the same origin before enabling live account connections.


## Backend foundation added

A Node.js 22 API now lives in `server/`. It uses PostgreSQL-backed server sessions, HttpOnly SameSite cookies, CSRF protection, origin checks, Helmet, request limits, rate limiting, and an AES-256-GCM token-encryption helper. The API exposes health, status, sync, connect-disabled, and disconnect routes.

The provider adapters remain deliberately disabled. A Microsoft identity OAuth login is not itself an Xbox gaming-data authorization, and PlayStation has no generally available official consumer OAuth/API for third-party trophy apps. Live console data must not be represented as connected until the relevant provider flow has been verified and implemented. See `server/README.md` for deployment configuration.
