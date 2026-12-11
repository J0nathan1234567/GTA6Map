import "dotenv/config";
import crypto from "node:crypto";
import express from "express";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import pg from "pg";

const { Pool } = pg;
const app = express();
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === "production";
const appOrigin = process.env.APP_ORIGIN;
const sessionSecret = process.env.SESSION_SECRET || "";
const encryptionKey = process.env.TOKEN_ENCRYPTION_KEY || "";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
if (sessionSecret.length < 32) throw new Error("SESSION_SECRET must contain at least 32 characters.");
if (!/^[A-Za-z0-9+/]{43}=$/.test(encryptionKey) || Buffer.from(encryptionKey, "base64").length !== 32) {
  throw new Error("TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.");
}
if (isProduction && (!appOrigin || !appOrigin.startsWith("https://"))) {
  throw new Error("APP_ORIGIN must be an https:// origin in production.");
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: isProduction ? { rejectUnauthorized: true } : undefined,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

const PgSession = connectPgSimple(session);
app.disable("x-powered-by");
app.set("trust proxy", isProduction ? 1 : false);
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
  referrerPolicy: { policy: "strict-origin-when-cross-origin" },
}));
app.use(express.json({ limit: "32kb", strict: true }));
app.use(session({
  store: new PgSession({ pool, tableName: "web_sessions", createTableIfMissing: true, pruneSessionInterval: 15 * 60 }),
  name: isProduction ? "__Host-leonida.sid" : "leonida.sid",
  secret: sessionSecret,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax",
    path: "/",
    maxAge: 7 * 24 * 60 * 60 * 1000,
  },
}));

const apiLimiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-8", legacyHeaders: false });
const syncLimiter = rateLimit({ windowMs: 60_000, limit: 8, standardHeaders: "draft-8", legacyHeaders: false });
app.use("/api/", apiLimiter);

const schemaSql = `
CREATE TABLE IF NOT EXISTS platform_connections (
  user_id UUID NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('xbox', 'playstation')),
  external_user_id TEXT,
  display_name TEXT,
  token_ciphertext TEXT,
  token_iv TEXT,
  token_tag TEXT,
  token_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, platform)
);
CREATE INDEX IF NOT EXISTS platform_connections_updated_at_idx ON platform_connections(updated_at);
`;
let schemaReady;
async function ensureSchema() {
  if (!schemaReady) schemaReady = pool.query(schemaSql).catch((error) => { schemaReady = null; throw error; });
  await schemaReady;
}

function getUserId(req) {
  if (!req.session.userId) req.session.userId = crypto.randomUUID();
  return req.session.userId;
}

function makeCsrfToken(req) {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString("hex");
  return req.session.csrfToken;
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function requireSameOrigin(req, res, next) {
  const origin = req.get("origin");
  if (origin && appOrigin && origin !== appOrigin) return res.status(403).json({ error: "Origin not allowed." });
  if (isProduction && !origin) return res.status(403).json({ error: "Origin header required." });
  next();
}

function requireCsrf(req, res, next) {
  if (!safeEqual(req.get("x-csrf-token"), req.session.csrfToken)) {
    return res.status(403).json({ error: "CSRF validation failed. Refresh the page and try again." });
  }
  next();
}

// AES-256-GCM token envelope. Provider adapters must use this before persisting
// refresh tokens. Raw provider credentials are never returned to the browser.
export function encryptToken(plaintext) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", Buffer.from(encryptionKey, "base64"), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}

export function decryptToken(envelope) {
  const decipher = crypto.createDecipheriv("aes-256-gcm", Buffer.from(encryptionKey, "base64"), Buffer.from(envelope.iv, "base64"));
  decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(envelope.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

async function listConnections(userId) {
  await ensureSchema();
  const { rows } = await pool.query(
    "SELECT platform, display_name FROM platform_connections WHERE user_id = $1 ORDER BY platform",
    [userId],
  );
  return rows;
}

app.get("/healthz", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ ok: true, service: "leonida-console-sync-api" });
  } catch {
    res.status(503).json({ ok: false, service: "leonida-console-sync-api" });
  }
});

app.get("/api/platform/status", async (req, res, next) => {
  try {
    const userId = getUserId(req);
    const rows = await listConnections(userId);
    res.set("Cache-Control", "no-store");
    res.json({
      connectedPlatforms: rows.map((row) => row.platform),
      accounts: rows.map((row) => ({ platform: row.platform, displayName: row.display_name })),
      authUrls: {},
      csrfToken: makeCsrfToken(req),
      providers: {
        xbox: { available: false, reason: "Xbox authorization adapter is not configured." },
        playstation: { available: false, reason: "No official public consumer PSN trophy OAuth/API is available; unofficial access is disabled by default." },
      },
    });
  } catch (error) { next(error); }
});

app.post("/api/platform/sync", requireSameOrigin, requireCsrf, syncLimiter, async (req, res, next) => {
  try {
    const userId = getUserId(req);
    const rows = await listConnections(userId);
    // Intentionally do not invent console data. A provider adapter must be
    // enabled and validated before it can return achievements or playtime.
    res.set("Cache-Control", "no-store");
    res.json({
      connectedPlatforms: rows.map((row) => row.platform),
      achievements: [],
      playtimeMinutes: null,
      syncedAt: null,
      syncAvailable: false,
      message: "No verified console provider is configured. Local map progress is unchanged.",
    });
  } catch (error) { next(error); }
});

app.post("/api/platform/:platform/connect", requireSameOrigin, requireCsrf, (_req, res) => {
  res.status(503).json({
    error: "This provider is not enabled. Configure and review its server-side OAuth adapter before accepting account connections.",
  });
});

app.delete("/api/platform/:platform", requireSameOrigin, requireCsrf, async (req, res, next) => {
  try {
    const platform = req.params.platform;
    if (!["xbox", "playstation"].includes(platform)) return res.status(400).json({ error: "Unknown platform." });
    await ensureSchema();
    await pool.query("DELETE FROM platform_connections WHERE user_id = $1 AND platform = $2", [getUserId(req), platform]);
    res.json({ ok: true, connectedPlatforms: (await listConnections(req.session.userId)).map((row) => row.platform) });
  } catch (error) { next(error); }
});

app.use("/api/", (_req, res) => res.status(404).json({ error: "API route not found." }));
app.use((error, _req, res, _next) => {
  // Keep stack traces and provider/database details in server logs only.
  console.error("API request failed:", error?.message || "unknown error");
  if (res.headersSent) return;
  res.status(500).json({ error: "The server could not complete that request." });
});

export default app;

// Netlify imports the Express app into a serverless function. Keep the
// standalone listener for local/VPS deployments only.
if (!process.env.NETLIFY) {
  const server = app.listen(PORT, () => console.log(`Leonida console sync API listening on ${PORT}`));
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => server.close(async () => { await pool.end(); process.exit(0); }));
  }
}
