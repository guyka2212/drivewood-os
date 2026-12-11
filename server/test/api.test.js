// End-to-end tests against a real local libSQL database file.  Run: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dwapi-"));
process.env.TURSO_DATABASE_URL = "file:" + path.join(dir, "test.db").replace(/\\/g, "/");
process.env.MAIL_MODE = "memory";
process.env.JWT_SECRET = crypto.randomBytes(32).toString("hex");
process.env.PUBLIC_URL = "http://api.test";
process.env.TRUST_PROXY = "1";

const { handle } = await import("../src/app.js");
const { outbox } = await import("../src/mail.js");
const { db, resetDb } = await import("../src/db.js");
const { makeAccessToken } = await import("../src/auth.js");

let server, base;
before(async () => {
  server = http.createServer(handle);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((r) => server.close(r));
  resetDb();
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    // Windows can keep the database file locked for a moment; the temp folder is harmless.
  }
});

let ipCounter = 1;
const freshIp = () => `10.0.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;

async function call(method, p, { body, token, ip = "10.255.255.1", raw } = {}) {
  const headers = { "x-forwarded-for": ip };
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const r = await fetch(base + p, { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const text = await r.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: r.status, body: json };
}

const CERT = "a".repeat(64);
const signupBody = (email, username, extra = {}) => ({
  email, password: "correct horse", username, age_confirmed: true, accepted_legal: true,
  terms_version: "1.0", privacy_version: "1.0", ...extra,
});

function lastLink(email) {
  const m = [...outbox].reverse().find((x) => x.to === email);
  return m && new URL(m.link);
}

async function confirmLink(email) {
  const u = lastLink(email);
  return fetch(base + u.pathname + u.search, { headers: { "x-forwarded-for": freshIp() } });
}

let n = 0;
async function newUser() {
  n++;
  const email = `user${n}@example.com`, username = `user_${n}`;
  const s = await call("POST", "/v1/signup", { body: signupBody(email, username), ip: freshIp() });
  assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.equal((await confirmLink(email)).status, 200);
  const l = await call("POST", "/v1/login", { body: { email, password: "correct horse" }, ip: freshIp() });
  assert.equal(l.status, 200, JSON.stringify(l.body));
  return { email, username, ...l.body };
}

test("health and unknown routes", async () => {
  assert.equal((await call("GET", "/v1/health")).status, 200);
  assert.equal((await call("GET", "/v1/nope")).status, 404);
  assert.equal((await call("PUT", "/v1/devices")).status, 405);
});

test("sign-up validation", async () => {
  const ip = freshIp();
  const bad = [
    signupBody("not-an-email", "abc_1"),
    { ...signupBody("a@b.co", "abc_1"), password: "short" },
    signupBody("a@b.co", "Ab"),
    signupBody("a@b.co", "abc_1", { accepted_legal: false }),
    signupBody("a@b.co", "abc_1", { age_confirmed: false }),
    signupBody("a@b.co", "abc_1", { terms_version: "0.9" }),
    { ...signupBody("a@b.co", "abc_1"), password: 12345678 },
  ];
  for (const b of bad) assert.equal((await call("POST", "/v1/signup", { body: b, ip })).status, 400, JSON.stringify(b));
});

test("sign-up, confirm, sign in, who am I", async () => {
  const email = "Flow@Example.com";
  const s = await call("POST", "/v1/signup", { body: signupBody(email, "flow_user"), ip: freshIp() });
  assert.deepEqual(s.body, { confirmation_sent: true });

  const early = await call("POST", "/v1/login", { body: { email, password: "correct horse" }, ip: freshIp() });
  assert.equal(early.status, 403);
  assert.match(early.body.message, /not confirmed/);

  const page = await confirmLink("flow@example.com");
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Email confirmed/);
  const again = await confirmLink("flow@example.com");
  assert.equal(again.status, 400, "a link works only once");

  const l = await call("POST", "/v1/login", { body: { email: "flow@example.com", password: "correct horse" }, ip: freshIp() });
  assert.equal(l.status, 200);
  assert.ok(l.body.access_token && l.body.refresh_token && l.body.expires_in === 3600);
  const me = await call("GET", "/v1/me", { token: l.body.access_token });
  assert.deepEqual(me.body, { id: l.body.user.id });

  const p = await call("GET", "/v1/profile", { token: l.body.access_token });
  assert.equal(p.body.username, "flow_user");
  assert.equal(p.body.terms_version, "1.0");
});

test("taken email gives the same answer, taken username is refused", async () => {
  const u = await newUser();
  const before = outbox.length;
  const dupEmail = await call("POST", "/v1/signup", { body: signupBody(u.email, "someone_new"), ip: freshIp() });
  assert.equal(dupEmail.status, 200);
  assert.deepEqual(dupEmail.body, { confirmation_sent: true });
  assert.equal(outbox.length, before, "no email for an already confirmed account");

  const dupName = await call("POST", "/v1/signup", { body: signupBody("other@example.com", u.username), ip: freshIp() });
  assert.equal(dupName.status, 409);
});

test("unconfirmed sign-up again sends a new link", async () => {
  const email = "again@example.com";
  await call("POST", "/v1/signup", { body: signupBody(email, "again_1"), ip: freshIp() });
  const first = lastLink(email).href;
  await call("POST", "/v1/signup", { body: signupBody(email, "again_1"), ip: freshIp() });
  assert.notEqual(lastLink(email).href, first);
});

test("repeated sign-ups cannot flood an inbox", async () => {
  const email = "flood@example.com";
  for (let i = 0; i < 8; i++) {
    const r = await call("POST", "/v1/signup", { body: signupBody(email, "flood_1"), ip: freshIp() });
    assert.deepEqual(r.body, { confirmation_sent: true });
  }
  assert.equal(outbox.filter((m) => m.to === email).length, 4, "the first email plus 3 resends per hour");
});

test("wrong password and unknown email look the same", async () => {
  const u = await newUser();
  const a = await call("POST", "/v1/login", { body: { email: u.email, password: "wrong password" }, ip: freshIp() });
  const b = await call("POST", "/v1/login", { body: { email: "nobody@example.com", password: "wrong password" }, ip: freshIp() });
  assert.equal(a.status, 400);
  assert.deepEqual(a.body, b.body);
});

test("refresh rotates the token, a stolen old token ends the session", async () => {
  const u = await newUser();
  const r1 = await call("POST", "/v1/refresh", { body: { refresh_token: u.refresh_token }, ip: freshIp() });
  assert.equal(r1.status, 200);
  assert.notEqual(r1.body.refresh_token, u.refresh_token);
  assert.equal((await call("GET", "/v1/me", { token: r1.body.access_token })).status, 200);

  // the just-replaced token still works for a moment (two parts of an app refreshing together)
  const r2 = await call("POST", "/v1/refresh", { body: { refresh_token: u.refresh_token }, ip: freshIp() });
  assert.equal(r2.status, 200);

  // a made-up secret for this session ends it
  const sid = u.refresh_token.split(".")[0];
  const forged = await call("POST", "/v1/refresh", { body: { refresh_token: `${sid}.AAAA` }, ip: freshIp() });
  assert.equal(forged.status, 401);
  assert.equal((await call("GET", "/v1/me", { token: r2.body.access_token })).status, 401);
  assert.equal((await call("POST", "/v1/refresh", { body: { refresh_token: r2.body.refresh_token }, ip: freshIp() })).status, 401);

  assert.equal((await call("POST", "/v1/refresh", { body: { refresh_token: "garbage" }, ip: freshIp() })).status, 401);
});

test("refreshing twice at the same moment keeps the session", async () => {
  const u = await newUser();
  const go = () => call("POST", "/v1/refresh", { body: { refresh_token: u.refresh_token }, ip: freshIp() });
  for (const r of await Promise.all([go(), go()])) {
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await call("GET", "/v1/me", { token: r.body.access_token })).status, 200);
  }
});

test("replaced token stops working after the grace period", async () => {
  const u = await newUser();
  const r1 = await call("POST", "/v1/refresh", { body: { refresh_token: u.refresh_token }, ip: freshIp() });
  const sid = u.refresh_token.split(".")[0];
  await db().execute({ sql: "UPDATE sessions SET rotated_at = rotated_at - 3600 WHERE id = ?", args: [sid] });
  const late = await call("POST", "/v1/refresh", { body: { refresh_token: u.refresh_token }, ip: freshIp() });
  assert.equal(late.status, 401);
  assert.equal((await call("GET", "/v1/me", { token: r1.body.access_token })).status, 401, "session ended");
});

test("sign-out ends the session", async () => {
  const u = await newUser();
  assert.equal((await call("POST", "/v1/logout", { token: u.access_token })).status, 204);
  assert.equal((await call("GET", "/v1/me", { token: u.access_token })).status, 401);
  assert.equal((await call("POST", "/v1/refresh", { body: { refresh_token: u.refresh_token }, ip: freshIp() })).status, 401);
});

test("forged, altered and expired access tokens are refused", async () => {
  const u = await newUser();
  const [h, p, s] = u.access_token.split(".");
  const none = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const claims = JSON.parse(Buffer.from(p, "base64url").toString());
  const other = Buffer.from(JSON.stringify({ ...claims, sub: "someone-else" })).toString("base64url");
  const expired = makeAccessToken(claims.sub, claims.sid, -10);
  for (const t of [`${none}.${p}.`, `${h}.${other}.${s}`, `${h}.${p}.${s.slice(0, -2)}xx`, expired, "x", ""]) {
    assert.equal((await call("GET", "/v1/me", { token: t })).status, 401, t);
  }
  assert.equal((await call("GET", "/v1/devices")).status, 401);
});

test("devices: add, change, list, and only your own", async () => {
  const a = await newUser(), b = await newUser();
  const c = await call("POST", "/v1/devices", { token: a.access_token, body: { name: "Desk", kind: "computer", cert_sha256: CERT, lan_addr: "192.168.1.5" } });
  assert.equal(c.status, 201);
  const id = c.body.id;
  assert.ok(c.body.last_seen.endsWith("Z"));

  for (const bad of [
    { name: "", kind: "computer", cert_sha256: CERT },
    { name: "x".repeat(41), kind: "computer", cert_sha256: CERT },
    { name: "A", kind: "toaster", cert_sha256: CERT },
    { name: "A", kind: "phone", cert_sha256: "ABC" },
    { name: "A", kind: "phone", cert_sha256: CERT, lan_addr: "x".repeat(65) },
  ]) {
    assert.equal((await call("POST", "/v1/devices", { token: a.access_token, body: bad })).status, 400, JSON.stringify(bad));
  }

  const p = await call("PATCH", `/v1/devices/${id}`, { token: a.access_token, body: { lan_addr: "192.168.1.9", last_seen: "now()" } });
  assert.equal(p.status, 200);
  assert.equal(p.body.lan_addr, "192.168.1.9");
  assert.equal(p.body.name, "Desk");

  // b cannot see, change or remove a's device
  assert.deepEqual((await call("GET", "/v1/devices", { token: b.access_token })).body, []);
  assert.equal((await call("PATCH", `/v1/devices/${id}`, { token: b.access_token, body: { name: "Mine now" } })).status, 404);
  assert.equal((await call("DELETE", `/v1/devices/${id}`, { token: b.access_token })).status, 404);
  assert.equal((await call("PATCH", `/v1/devices/${id}`, { token: b.access_token, body: { owner: "x" } })).status, 404);

  const list = await call("GET", "/v1/devices", { token: a.access_token });
  assert.equal(list.body.length, 1);
  assert.equal(list.body[0].name, "Desk");
  assert.equal(list.body[0].owner, undefined);
});

test("transfers: own devices only, history order, removing a device keeps history", async () => {
  const a = await newUser(), b = await newUser();
  const mk = async (u, name) => (await call("POST", "/v1/devices", { token: u.access_token, body: { name, kind: "phone", cert_sha256: CERT } })).body.id;
  const a1 = await mk(a, "A1"), a2 = await mk(a, "A2"), b1 = await mk(b, "B1");

  assert.equal((await call("POST", "/v1/transfers", { token: a.access_token, body: { kind: "file", name: "x.txt", size: 10, from_device: a1, to_device: a2 } })).status, 201);
  assert.equal((await call("POST", "/v1/transfers", { token: a.access_token, body: { kind: "text", ok: false, from_device: a1, to_device: null } })).status, 201);
  assert.equal((await call("POST", "/v1/transfers", { token: a.access_token, body: { kind: "file", to_device: b1 } })).status, 400, "other user's device");
  assert.equal((await call("POST", "/v1/transfers", { token: a.access_token, body: { kind: "weird" } })).status, 400);
  assert.equal((await call("POST", "/v1/transfers", { token: a.access_token, body: { kind: "file", size: -1 } })).status, 400);
  assert.equal((await call("POST", "/v1/transfers", { token: a.access_token, body: { kind: "file", name: "n".repeat(256) } })).status, 400);

  const h = await call("GET", "/v1/transfers?limit=200", { token: a.access_token });
  assert.equal(h.body.length, 2);
  assert.equal(h.body[0].kind, "text");
  assert.equal(h.body[0].ok, false);
  assert.equal(h.body[1].ok, true);
  assert.equal((await call("GET", "/v1/transfers", { token: b.access_token })).body.length, 0);

  assert.equal((await call("DELETE", `/v1/devices/${a2}`, { token: a.access_token })).status, 204);
  const after = await call("GET", "/v1/transfers", { token: a.access_token });
  assert.equal(after.body.length, 2);
  assert.equal(after.body[1].to_device, null);

  assert.equal((await call("DELETE", "/v1/transfers", { token: a.access_token })).status, 204);
  assert.equal((await call("GET", "/v1/transfers", { token: a.access_token })).body.length, 0);
});

test("history older than 90 days is pruned", async () => {
  const a = await newUser();
  await db().execute({
    sql: "INSERT INTO transfers (owner, kind, name, size, ok, created_at) VALUES (?, 'file', 'old', 1, 1, ?)",
    args: [a.user.id, new Date(Date.now() - 91 * 86400e3).toISOString()],
  });
  await call("POST", "/v1/transfers", { token: a.access_token, body: { kind: "clipboard" } });
  const h = await call("GET", "/v1/transfers", { token: a.access_token });
  assert.deepEqual(h.body.map((x) => x.name), [""]);
});

test("accepting the legal texts needs the current versions", async () => {
  const a = await newUser();
  assert.equal((await call("POST", "/v1/accept-legal", { token: a.access_token, body: { terms: "0.1", privacy: "1.0" } })).status, 400);
  assert.equal((await call("POST", "/v1/accept-legal", { token: a.access_token, body: { terms: "1.0", privacy: "1.0" } })).status, 204);
});

test("export has the account's data and no password hash", async () => {
  const a = await newUser();
  await call("POST", "/v1/devices", { token: a.access_token, body: { name: "D", kind: "computer", cert_sha256: CERT } });
  const e = await call("GET", "/v1/export", { token: a.access_token });
  assert.equal(e.status, 200);
  assert.equal(e.body.account.email, a.email);
  assert.equal(e.body.profile.username, a.username);
  assert.equal(e.body.devices.length, 1);
  assert.doesNotMatch(JSON.stringify(e.body), /scrypt|pass_hash/);
});

test("deleting the account removes everything", async () => {
  const a = await newUser();
  await call("POST", "/v1/devices", { token: a.access_token, body: { name: "D", kind: "computer", cert_sha256: CERT } });
  await call("POST", "/v1/transfers", { token: a.access_token, body: { kind: "text" } });
  assert.equal((await call("DELETE", "/v1/account", { token: a.access_token })).status, 204);
  assert.equal((await call("GET", "/v1/me", { token: a.access_token })).status, 401);
  const l = await call("POST", "/v1/login", { body: { email: a.email, password: "correct horse" }, ip: freshIp() });
  assert.equal(l.status, 400);
  for (const [t, col] of [["users", "id"], ["profiles", "id"], ["devices", "owner"], ["transfers", "owner"], ["sessions", "user_id"]]) {
    const r = await db().execute({ sql: `SELECT COUNT(*) AS n FROM ${t} WHERE ${col} = ?`, args: [a.user.id] });
    assert.equal(Number(r.rows[0].n), 0, t);
  }
  // the username is free again
  const s = await call("POST", "/v1/signup", { body: signupBody("reuse@example.com", a.username), ip: freshIp() });
  assert.equal(s.status, 200);
});

test("sign-in attempts are rate limited", async () => {
  const ip = freshIp();
  let last;
  for (let i = 0; i < 31; i++) {
    last = await call("POST", "/v1/login", { body: { email: `rl${i}@example.com`, password: "whatever1" }, ip });
  }
  assert.equal(last.status, 429);
  const email = "target@example.com";
  for (let i = 0; i < 11; i++) {
    last = await call("POST", "/v1/login", { body: { email, password: "whatever1" }, ip: freshIp() });
  }
  assert.equal(last.status, 429, "per-email limit across addresses");
});

test("bad bodies", async () => {
  assert.equal((await call("POST", "/v1/login", { raw: "{nope", ip: freshIp() })).status, 400);
  assert.equal((await call("POST", "/v1/login", { raw: "[1,2]", ip: freshIp() })).status, 400);
  assert.equal((await call("POST", "/v1/login", { raw: "x".repeat(70 * 1024), ip: freshIp() })).status, 413);
});

test("confirmation link with a bad token", async () => {
  const r = await fetch(base + "/v1/confirm?t=nope", { headers: { "x-forwarded-for": freshIp() } });
  assert.equal(r.status, 400);
  assert.match(r.headers.get("content-security-policy"), /default-src 'none'/);
});
