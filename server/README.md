# Leonida Console Sync API

This is a same-origin backend foundation for the GTA6Map console progress UI.

## Security model

- PostgreSQL-backed server sessions; session IDs are stored server-side.
- HttpOnly, SameSite=Lax cookies. Secure cookies and HTTPS are required in production.
- CSRF token bound to the server session and checked on state-changing routes.
- Origin checks, Helmet security headers, JSON request-size limit, and rate limits.
- AES-256-GCM helper for provider refresh tokens. Encryption key is supplied only by the deployment environment.
- Provider tokens and secrets are never sent to browser JavaScript.
- No passwords, PSN cookies, or Xbox credentials are accepted by this API.

## Current integration status

The backend deliberately returns providers as unavailable. Xbox's console authorization/API flow needs an app registration and a verified, currently supported Xbox Live/XSTS + achievements adapter. A Microsoft identity login by itself does not prove access to Xbox gaming data. PlayStation does not provide a generally available official consumer OAuth/API for third-party trophy apps; unofficial integrations can break and may rely on undocumented services. Do not enable either provider until its adapter, provider terms, scopes, and token lifecycle have been reviewed.

The current `POST /api/platform/sync` is safe and honest: it returns an empty achievement list and does not claim a successful provider sync. The existing local map checklist is unaffected.

## Endpoints

- `GET /healthz`: database connectivity health check.
- `GET /api/platform/status`: creates/reads a browser session and returns connection status plus a session CSRF token.
- `POST /api/platform/sync`: protected by origin, CSRF, and rate-limit checks.
- `POST /api/platform/:platform/connect`: intentionally returns 503 until a provider adapter is configured.
- `DELETE /api/platform/:platform`: removes a provider connection for the current session user.

## Local development

Requires Node.js 22+ and PostgreSQL.

1. Create a database, e.g. `createdb leonida`.
2. Copy `.env.example` to `.env`.
3. Generate secrets:

   ```sh
   openssl rand -hex 32
   openssl rand -base64 32
   ```

   Use the hex output for `SESSION_SECRET` and the base64 output for `TOKEN_ENCRYPTION_KEY`.
4. Install and start:

   ```sh
   npm install
   npm start
   ```

5. Serve the static site and proxy `/api/*` to this service on the same origin. Do not expose a cross-origin token endpoint to the browser.

## Netlify deployment

The repository includes a Netlify Functions adapter and `netlify.toml`. Netlify installs the API dependencies with `npm --prefix server install`, then bundles the Express app as a serverless function. The rewrite keeps the browser-facing routes same-origin at `/api/*`.

1. Keep the Netlify site's existing publish directory and build settings unless your site requires a custom build command. The root `netlify.toml` sets the dependency-install command and function routing, but intentionally does not choose a publish directory.
2. Provision a managed PostgreSQL database reachable from Netlify Functions. Use its connection string as `DATABASE_URL`.
3. In Netlify site environment variables, set the variables below with the **Functions** scope (not only Builds). Use your exact primary site origin for `APP_ORIGIN`, for example `https://your-site.netlify.app` or your custom domain.
4. Redeploy after setting or changing environment variables. Netlify makes function environment variables available at runtime from the Functions scope.
5. Test `/healthz` and `/api/platform/status` on the deployed site. The latter should return a CSRF token and both providers should remain unavailable until verified provider adapters are implemented.

Netlify Functions are on-demand serverless executions, not a continuously running Node process. This API is suitable for short request/response operations; do not use it for long-running provider jobs. The existing sync route currently returns a truthful unavailable status and does not claim console data was synchronized.

Configure these environment variables:

- `NODE_ENV=production`
- `APP_ORIGIN=https://your-real-site-domain` (origin only, no path)
- `DATABASE_URL` (private database URL)
- `SESSION_SECRET` (32+ random bytes)
- `TOKEN_ENCRYPTION_KEY` (base64-encoded 32-byte key)

Terminate TLS at the hosting provider and configure its trusted proxy correctly. Restrict database network access to the app service. Back up PostgreSQL and rotate secrets using a planned re-encryption process. Never commit `.env`, credentials, tokens, or production keys.

For a non-Netlify deployment, run this folder as a Node 22 container or web service with a managed PostgreSQL database. A static-only host without serverless functions cannot run this API.
