// Drivewood Link account server: one request handler for Vercel and for local runs.
// Every data query is limited to the signed-in user's own rows (this replaces the
// row-level security rules the Supabase project had).
import crypto from "node:crypto";
import {
  ACCESS_TTL, CERT_RE, DEVICE_KINDS, EMAIL_RE, EMAIL_TOKEN_TTL, HISTORY_DAYS, LEGAL, LIMITS,
  MAX_BODY, MAX_DEVICES, MAX_SESSIONS, REFRESH_GRACE, REFRESH_TTL, TRANSFER_KINDS, USERNAME_RE,
} from "./config.js";
import { db, ensureSchema, nowIso, nowSec } from "./db.js";
import {
  hashPassword, makeAccessToken, randomSecret, readAccessToken, sameHash, sha256, verifyPassword,
} from "./auth.js";
import { sendConfirmation } from "./mail.js";

class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code || "error";
  }
}
const fail = (status, message, code) => { throw new HttpError(status, message, code); };

// ---- request / response helpers ---------------------------------------------------
function send(res, status, body) {
  const data = body === undefined ? "" : JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(data);
}

function sendHtml(res, status, title, message) {
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  res.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>body{font-family:system-ui,sans-serif;background:#0f1513;color:#e6ebe7;display:grid;place-items:center;min-height:100vh;margin:0;padding:16px;box-sizing:border-box}main{max-width:420px}h1{color:#4fd1b5;font-size:22px}</style>
</head><body><main><h1>${esc(title)}</h1><p>${esc(message)}</p></main></body></html>`);
}

// Reads the raw stream (req.body is never touched, so the platform does not parse it first).
async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) fail(413, "Request too large", "too_large");
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (v === null || typeof v !== "object" || Array.isArray(v)) fail(400, "Expected a JSON object", "bad_json");
    return v;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    fail(400, "Invalid JSON", "bad_json");
  }
}

function clientIp(req) {
  if (process.env.VERCEL || process.env.TRUST_PROXY === "1") {
    const real = req.headers["x-real-ip"];
    if (typeof real === "string" && real) return real.trim();
    const fwd = req.headers["x-forwarded-for"];
    if (typeof fwd === "string" && fwd) return fwd.split(",")[0].trim();
  }
  return req.socket?.remoteAddress || "unknown";
}

function publicUrl() {
  const u = process.env.PUBLIC_URL;
  if (!u) fail(500, "Server is not configured (PUBLIC_URL)", "config");
  return u.replace(/\/+$/, "");
}

// ---- rate limits (fixed window, stored in the database) --------------------------
async function limit(key, [max, windowSec]) {
  const now = nowSec();
  const r = await db().execute({
    sql: `INSERT INTO rate_limits (key, count, window_start) VALUES (?, 1, ?)
          ON CONFLICT(key) DO UPDATE SET
            count = CASE WHEN window_start <= ? THEN 1 ELSE count + 1 END,
            window_start = CASE WHEN window_start <= ? THEN excluded.window_start ELSE window_start END
          RETURNING count`,
    args: [key, now, now - windowSec, now - windowSec],
  });
  if (Number(r.rows[0].count) > max) fail(429, "Too many attempts. Wait a few minutes and try again.", "rate_limited");
}

async function housekeeping() {
  const now = nowSec();
  await db().batch([
    { sql: "DELETE FROM rate_limits WHERE window_start < ?", args: [now - 86400] },
    { sql: "DELETE FROM sessions WHERE expires_at < ?", args: [now] },
    { sql: "DELETE FROM email_tokens WHERE expires_at < ?", args: [now] },
  ], "write");
}

// ---- validation -------------------------------------------------------------------
const isTrue = (v) => v === true || v === "true";

function str(v, name, { min = 0, max, re, optional = false } = {}) {
  if (v === undefined || v === null) {
    if (optional) return null;
    fail(400, `${name} is required`, "invalid");
  }
  if (typeof v !== "string") fail(400, `${name} must be text`, "invalid");
  const len = [...v].length;  // characters, not UTF-16 units, the way the apps count
  if (len < min || (max !== undefined && len > max)) fail(400, `${name} has the wrong length`, "invalid");
  if (re && !re.test(v)) fail(400, `${name} is not valid`, "invalid");
  return v;
}

// ---- sessions -------------------------------------------------------------------
async function newSession(user) {
  const sid = crypto.randomUUID();
  const secret = randomSecret();
  const now = nowSec();
  await db().batch([
    { sql: "DELETE FROM sessions WHERE user_id = ? AND expires_at < ?", args: [user.id, now] },
    {
      sql: `INSERT INTO sessions (id, user_id, refresh_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)`,
      args: [sid, user.id, sha256(secret), now + REFRESH_TTL, now],
    },
    {
      // keep only the newest MAX_SESSIONS sign-ins
      sql: `DELETE FROM sessions WHERE user_id = ? AND id NOT IN
              (SELECT id FROM sessions WHERE user_id = ? ORDER BY created_at DESC, id LIMIT ?)`,
      args: [user.id, user.id, MAX_SESSIONS],
    },
  ], "write");
  return tokens(user, sid, secret);
}

function tokens(user, sid, secret) {
  return {
    access_token: makeAccessToken(user.id, sid, ACCESS_TTL),
    token_type: "bearer",
    expires_in: ACCESS_TTL,
    refresh_token: `${sid}.${secret}`,
    user: { id: user.id, email: user.email },
  };
}

async function authenticate(req) {
  const h = req.headers.authorization;
  const m = typeof h === "string" && /^Bearer (.+)$/i.exec(h);
  const claims = m && readAccessToken(m[1].trim());
  if (!claims) fail(401, "Not signed in", "unauthorized");
  const r = await db().execute({
    sql: "SELECT 1 FROM sessions WHERE id = ? AND user_id = ? AND expires_at > ?",
    args: [claims.sid, claims.sub, nowSec()],
  });
  if (!r.rows.length) fail(401, "Signed out. Sign in again.", "unauthorized");
  return { userId: claims.sub, sessionId: claims.sid };
}

// ---- account endpoints ------------------------------------------------------------
async function issueEmailToken(userId, email) {
  const secret = randomSecret();
  await db().execute({
    sql: "INSERT INTO email_tokens (hash, user_id, expires_at) VALUES (?, ?, ?)",
    args: [sha256(secret), userId, nowSec() + EMAIL_TOKEN_TTL],
  });
  await sendConfirmation(email, `${publicUrl()}/v1/confirm?t=${secret}`);
}

async function signup(req) {
  await limit(`signup:ip:${clientIp(req)}`, LIMITS.signupIp);
  const b = await readJson(req);
  const email = str(b.email, "Email", { max: 254 }).trim().toLowerCase();
  if (!EMAIL_RE.test(email)) fail(400, "Enter a valid email address.", "invalid");
  const password = str(b.password, "Password", { max: 200 });
  if (password.length < 8) fail(400, "Password must be at least 8 characters.", "invalid");
  const username = str(b.username, "Username", { max: 24 }).trim().toLowerCase();
  if (!USERNAME_RE.test(username)) fail(400, "Username: 3–24 characters, a–z, 0–9 or _.", "invalid");
  if (!isTrue(b.age_confirmed) || !isTrue(b.accepted_legal) ||
      b.terms_version !== LEGAL.terms || b.privacy_version !== LEGAL.privacy) {
    fail(400, "You must accept the current Terms of Use and Privacy Policy to create an account", "legal");
  }

  // Hash first so a taken address answers as slowly as a new one.
  const passHash = await hashPassword(password);
  const done = { confirmation_sent: true };
  const existing = await db().execute({ sql: "SELECT id, confirmed_at FROM users WHERE email = ?", args: [email] });
  if (existing.rows.length) {
    // Same answer whether or not the address is taken. An unconfirmed account gets a new
    // link, at most a few per hour so nobody can flood someone's inbox.
    const u = existing.rows[0];
    if (!u.confirmed_at) {
      try {
        await limit(`mail:email:${sha256(email)}`, LIMITS.mailEmail);
        await issueEmailToken(u.id, email);
      } catch (e) {
        if (!(e instanceof HttpError)) console.error("confirmation email failed:", e.message);
      }
    }
    return [200, done];
  }

  const taken = await db().execute({ sql: "SELECT 1 FROM profiles WHERE username = ?", args: [username] });
  if (taken.rows.length) fail(409, "That username is taken.", "username_taken");

  const id = crypto.randomUUID();
  const now = nowIso();
  try {
    await db().batch([
      { sql: "INSERT INTO users (id, email, pass_hash, created_at) VALUES (?, ?, ?, ?)", args: [id, email, passHash, now] },
      {
        sql: `INSERT INTO profiles (id, username, terms_version, privacy_version, accepted_at, created_at)
              VALUES (?, ?, ?, ?, ?, ?)`,
        args: [id, username, LEGAL.terms, LEGAL.privacy, now, now],
      },
    ], "write");
  } catch (e) {
    if (/UNIQUE/i.test(String(e.message))) {
      if (/username/i.test(String(e.message))) fail(409, "That username is taken.", "username_taken");
      return [200, done];  // the email was registered at the same moment
    }
    throw e;
  }
  try {
    await issueEmailToken(id, email);
  } catch (e) {
    console.error("confirmation email failed:", e.message);
    fail(502, "Could not send the confirmation email. Sign up again in a minute to get a new one.", "mail_failed");
  }
  return [200, done];
}

async function confirm(req, url, res) {
  try {
    await limit(`confirm:ip:${clientIp(req)}`, LIMITS.confirmIp);
  } catch (e) {
    if (e instanceof HttpError) return sendHtml(res, 429, "Slow down", "Too many attempts. Wait a few minutes and open the link again.");
    throw e;
  }
  const t = url.searchParams.get("t") || "";
  const r = t.length > 0 && t.length <= 128
    ? await db().execute({ sql: "SELECT user_id FROM email_tokens WHERE hash = ? AND expires_at > ?", args: [sha256(t), nowSec()] })
    : { rows: [] };
  if (!r.rows.length) {
    return sendHtml(res, 400, "Link not valid", "This link has expired or was already used. Sign up again with the same email to get a new one.");
  }
  const userId = r.rows[0].user_id;
  await db().batch([
    { sql: "UPDATE users SET confirmed_at = COALESCE(confirmed_at, ?) WHERE id = ?", args: [nowIso(), userId] },
    { sql: "DELETE FROM email_tokens WHERE user_id = ?", args: [userId] },
  ], "write");
  return sendHtml(res, 200, "Email confirmed", "Your Drivewood Link account is ready. Go back to the app and sign in.");
}

async function login(req) {
  const ip = clientIp(req);
  await limit(`login:ip:${ip}`, LIMITS.loginIp);
  const b = await readJson(req);
  const email = str(b.email, "Email", { max: 254 }).trim().toLowerCase();
  const password = str(b.password, "Password", { max: 200 });
  await limit(`login:email:${sha256(email)}`, LIMITS.loginEmail);  // hashed: no addresses in the limits table
  const r = await db().execute({ sql: "SELECT id, email, pass_hash, confirmed_at FROM users WHERE email = ?", args: [email] });
  const user = r.rows[0];
  const ok = await verifyPassword(password, user ? user.pass_hash : null);
  if (!user || !ok) fail(400, "Invalid email or password.", "invalid_credentials");
  if (!user.confirmed_at) fail(403, "Email not confirmed. Open the link we emailed you, then sign in.", "email_not_confirmed");
  if (Math.random() < 0.05) housekeeping().catch(() => {});
  return [200, await newSession({ id: user.id, email: user.email })];
}

async function refresh(req) {
  await limit(`refresh:ip:${clientIp(req)}`, LIMITS.refreshIp);
  const b = await readJson(req);
  const raw = str(b.refresh_token, "refresh_token", { max: 200 });
  const dot = raw.indexOf(".");
  const sid = dot > 0 ? raw.slice(0, dot) : "";
  const secret = dot > 0 ? raw.slice(dot + 1) : "";
  const expired = () => fail(401, "Session expired. Sign in again.", "session_expired");
  if (!sid || !secret) expired();

  // Two refreshes at the same moment: the slower one looks again and uses the grace period.
  for (let attempt = 0; attempt < 4; attempt++) {
    const out = await rotate(sid, secret, expired);
    if (out) return [200, out];
  }
  fail(503, "The account server is busy. Try again.", "busy");
}

async function rotate(sid, secret, expired) {
  const r = await db().execute({
    sql: `SELECT s.refresh_hash, s.prev_hash, s.rotated_at, s.expires_at, u.id, u.email
          FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`,
    args: [sid],
  });
  const s = r.rows[0];
  const now = nowSec();
  if (!s || Number(s.expires_at) <= now) expired();
  const h = sha256(secret);
  const current = sameHash(h, s.refresh_hash);
  const recent = !current && s.prev_hash && sameHash(h, s.prev_hash) && now - Number(s.rotated_at) <= REFRESH_GRACE;
  if (!current && !recent) {
    // An old or wrong token: treat the session as stolen and end it.
    await db().execute({ sql: "DELETE FROM sessions WHERE id = ?", args: [sid] });
    expired();
  }
  const next = randomSecret();
  const u = await db().execute({
    sql: `UPDATE sessions SET prev_hash = refresh_hash, refresh_hash = ?, rotated_at = ?, expires_at = ?
          WHERE id = ? AND refresh_hash = ?`,
    args: [sha256(next), now, now + REFRESH_TTL, sid, s.refresh_hash],
  });
  if (u.rowsAffected !== 1) return null;  // another refresh won the race
  return tokens({ id: s.id, email: s.email }, sid, next);
}

async function logout(req, ctx) {
  await db().execute({ sql: "DELETE FROM sessions WHERE id = ?", args: [ctx.sessionId] });
  return [204];
}

async function me(req, ctx) {
  return [200, { id: ctx.userId }];
}

async function profile(req, ctx) {
  const r = await db().execute({
    sql: "SELECT username, terms_version, privacy_version, accepted_at, created_at FROM profiles WHERE id = ?",
    args: [ctx.userId],
  });
  if (!r.rows.length) fail(404, "No profile", "not_found");
  return [200, { ...r.rows[0] }];
}

async function acceptLegal(req, ctx) {
  const b = await readJson(req);
  if (b.terms !== LEGAL.terms || b.privacy !== LEGAL.privacy) fail(400, "outdated versions", "legal");
  await db().execute({
    sql: "UPDATE profiles SET terms_version = ?, privacy_version = ?, accepted_at = ? WHERE id = ?",
    args: [LEGAL.terms, LEGAL.privacy, nowIso(), ctx.userId],
  });
  return [204];
}

async function deleteAccount(req, ctx) {
  const id = ctx.userId;
  await db().batch([
    { sql: "DELETE FROM transfers WHERE owner = ?", args: [id] },
    { sql: "DELETE FROM devices WHERE owner = ?", args: [id] },
    { sql: "DELETE FROM profiles WHERE id = ?", args: [id] },
    { sql: "DELETE FROM sessions WHERE user_id = ?", args: [id] },
    { sql: "DELETE FROM email_tokens WHERE user_id = ?", args: [id] },
    { sql: "DELETE FROM users WHERE id = ?", args: [id] },
  ], "write");
  return [204];
}

// ---- devices ------------------------------------------------------------------------
const DEVICE_COLS = "id, name, kind, cert_sha256, lan_addr, last_seen, created_at";

function deviceFields(b, partial) {
  const out = {};
  const has = (k) => b[k] !== undefined;
  if (!partial || has("name")) {
    const name = str(b.name, "name", { max: 100 }).trim();
    if (name.length < 1 || [...name].length > 40) fail(400, "Device name: 1–40 characters", "invalid");
    out.name = name;
  }
  if (!partial || has("kind")) {
    if (!DEVICE_KINDS.includes(b.kind)) fail(400, "kind must be computer or phone", "invalid");
    out.kind = b.kind;
  }
  if (!partial || has("cert_sha256")) out.cert_sha256 = str(b.cert_sha256, "cert_sha256", { re: CERT_RE });
  if (has("lan_addr")) out.lan_addr = str(b.lan_addr, "lan_addr", { max: 64, optional: true });
  return out;
}

async function listDevices(req, ctx) {
  const r = await db().execute({ sql: `SELECT ${DEVICE_COLS} FROM devices WHERE owner = ? ORDER BY name, id`, args: [ctx.userId] });
  return [200, r.rows.map((x) => ({ ...x }))];
}

async function createDevice(req, ctx) {
  await limit(`write:user:${ctx.userId}`, LIMITS.writeUser);
  const f = deviceFields(await readJson(req), false);
  const count = await db().execute({ sql: "SELECT COUNT(*) AS n FROM devices WHERE owner = ?", args: [ctx.userId] });
  if (Number(count.rows[0].n) >= MAX_DEVICES) fail(400, `An account can have up to ${MAX_DEVICES} devices`, "too_many");
  const now = nowIso();
  const r = await db().execute({
    sql: `INSERT INTO devices (id, owner, name, kind, cert_sha256, lan_addr, last_seen, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING ${DEVICE_COLS}`,
    args: [crypto.randomUUID(), ctx.userId, f.name, f.kind, f.cert_sha256, f.lan_addr ?? null, now, now],
  });
  return [201, { ...r.rows[0] }];
}

async function updateDevice(req, ctx, id) {
  await limit(`write:user:${ctx.userId}`, LIMITS.writeUser);
  const f = deviceFields(await readJson(req), true);
  const sets = Object.keys(f).map((k) => `${k} = ?`);  // keys come from deviceFields only
  sets.push("last_seen = ?");
  const r = await db().execute({
    sql: `UPDATE devices SET ${sets.join(", ")} WHERE id = ? AND owner = ? RETURNING ${DEVICE_COLS}`,
    args: [...Object.values(f), nowIso(), id, ctx.userId],
  });
  if (!r.rows.length) fail(404, "No such device", "not_found");
  return [200, { ...r.rows[0] }];
}

async function deleteDevice(req, ctx, id) {
  const r = await db().batch([
    { sql: "UPDATE transfers SET from_device = NULL WHERE owner = ? AND from_device = ?", args: [ctx.userId, id] },
    { sql: "UPDATE transfers SET to_device = NULL WHERE owner = ? AND to_device = ?", args: [ctx.userId, id] },
    { sql: "DELETE FROM devices WHERE id = ? AND owner = ?", args: [id, ctx.userId] },
  ], "write");
  if (r[2].rowsAffected !== 1) fail(404, "No such device", "not_found");
  return [204];
}

// ---- transfer history ----------------------------------------------------------------
const TRANSFER_COLS = "id, kind, name, size, ok, created_at, from_device, to_device";
const transferRow = (x) => ({ ...x, ok: Boolean(x.ok) });

async function listTransfers(req, ctx, _id, url) {
  let n = Number.parseInt(url.searchParams.get("limit") || "200", 10);
  if (!Number.isFinite(n) || n < 1) n = 200;
  n = Math.min(n, 1000);
  const r = await db().execute({
    sql: `SELECT ${TRANSFER_COLS} FROM transfers WHERE owner = ? ORDER BY created_at DESC, id DESC LIMIT ?`,
    args: [ctx.userId, n],
  });
  return [200, r.rows.map(transferRow)];
}

async function addTransfer(req, ctx) {
  await limit(`write:user:${ctx.userId}`, LIMITS.writeUser);
  const b = await readJson(req);
  if (!TRANSFER_KINDS.includes(b.kind)) fail(400, "kind is not valid", "invalid");
  const name = b.name === undefined || b.name === null ? "" : str(b.name, "name", { max: 255 });
  const size = b.size === undefined || b.size === null ? 0 : b.size;
  if (!Number.isSafeInteger(size) || size < 0) fail(400, "size is not valid", "invalid");
  const ok = b.ok === undefined ? true : b.ok;
  if (typeof ok !== "boolean") fail(400, "ok must be true or false", "invalid");
  const from = str(b.from_device, "from_device", { max: 64, optional: true });
  const to = str(b.to_device, "to_device", { max: 64, optional: true });
  for (const d of [from, to]) {
    if (d === null) continue;
    const own = await db().execute({ sql: "SELECT 1 FROM devices WHERE id = ? AND owner = ?", args: [d, ctx.userId] });
    if (!own.rows.length) fail(400, "Unknown device", "invalid");
  }
  const cutoff = new Date(Date.now() - HISTORY_DAYS * 86400 * 1000).toISOString();
  await db().batch([
    { sql: "DELETE FROM transfers WHERE owner = ? AND created_at < ?", args: [ctx.userId, cutoff] },
    {
      sql: `INSERT INTO transfers (owner, from_device, to_device, kind, name, size, ok, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [ctx.userId, from, to, b.kind, name, size, ok ? 1 : 0, nowIso()],
    },
  ], "write");
  return [201, {}];
}

async function clearTransfers(req, ctx) {
  await db().execute({ sql: "DELETE FROM transfers WHERE owner = ?", args: [ctx.userId] });
  return [204];
}

async function exportData(req, ctx) {
  const id = ctx.userId;
  const [acct, prof, devs, hist] = await db().batch([
    { sql: "SELECT id, email, confirmed_at, created_at FROM users WHERE id = ?", args: [id] },
    { sql: "SELECT username, terms_version, privacy_version, accepted_at, created_at FROM profiles WHERE id = ?", args: [id] },
    { sql: `SELECT ${DEVICE_COLS} FROM devices WHERE owner = ? ORDER BY created_at`, args: [id] },
    { sql: `SELECT ${TRANSFER_COLS} FROM transfers WHERE owner = ? ORDER BY created_at`, args: [id] },
  ], "read");
  return [200, {
    account: acct.rows[0] ? { ...acct.rows[0] } : null,
    profile: prof.rows[0] ? { ...prof.rows[0] } : null,
    devices: devs.rows.map((x) => ({ ...x })),
    history: hist.rows.map(transferRow),
  }];
}

// ---- routing ----------------------------------------------------------------------------
const routes = [
  ["GET", "/v1/health", async () => [200, { ok: true }]],
  ["GET", "/v1/legal-versions", async () => [200, { ...LEGAL }]],
  ["POST", "/v1/signup", signup],
  ["GET", "/v1/confirm", confirm, { raw: true }],
  ["POST", "/v1/login", login],
  ["POST", "/v1/refresh", refresh],
  ["POST", "/v1/logout", logout, { auth: true }],
  ["GET", "/v1/me", me, { auth: true }],
  ["GET", "/v1/profile", profile, { auth: true }],
  ["POST", "/v1/accept-legal", acceptLegal, { auth: true }],
  ["DELETE", "/v1/account", deleteAccount, { auth: true }],
  ["GET", "/v1/devices", listDevices, { auth: true }],
  ["POST", "/v1/devices", createDevice, { auth: true }],
  ["PATCH", "/v1/devices/:id", updateDevice, { auth: true }],
  ["DELETE", "/v1/devices/:id", deleteDevice, { auth: true }],
  ["GET", "/v1/transfers", listTransfers, { auth: true }],
  ["POST", "/v1/transfers", addTransfer, { auth: true }],
  ["DELETE", "/v1/transfers", clearTransfers, { auth: true }],
  ["GET", "/v1/export", exportData, { auth: true }],
];

function match(pattern, path) {
  if (!pattern.endsWith("/:id")) return pattern === path ? { ok: true } : null;
  const base = pattern.slice(0, -3);
  if (!path.startsWith(base)) return null;
  const id = path.slice(base.length);
  return /^[A-Za-z0-9-]{1,64}$/.test(id) ? { ok: true, id } : null;
}

export async function handle(req, res) {
  let url;
  try {
    url = new URL(req.url || "/", "http://localhost");
  } catch {
    return send(res, 400, { error: "bad_request", message: "Bad request" });
  }
  const path = url.pathname.replace(/\/+$/, "") || "/";
  try {
    let found = null;
    let methodMismatch = false;
    for (const [method, pattern, fn, opts = {}] of routes) {
      const m = match(pattern, path);
      if (!m) continue;
      if (method !== req.method) { methodMismatch = true; continue; }
      found = { fn, opts, id: m.id };
      break;
    }
    if (!found) {
      return methodMismatch ? send(res, 405, { error: "method_not_allowed", message: "Method not allowed" })
                            : send(res, 404, { error: "not_found", message: "Not found" });
    }
    await ensureSchema();
    if (found.opts.raw) return await found.fn(req, url, res);
    const ctx = found.opts.auth ? await authenticate(req) : null;
    const [status, body] = await found.fn(req, ctx, found.id, url);
    return send(res, status, body);
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.code, message: e.message });
    console.error(e);
    return send(res, 500, { error: "server_error", message: "Something went wrong on the account server." });
  }
}
