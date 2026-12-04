// Passwords (scrypt), access tokens (HS256 JWT) and refresh tokens.
// Only Node's built-in crypto is used.
import crypto from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(crypto.scrypt);
const N = 32768, R = 8, P = 1, KEYLEN = 32;
const SCRYPT_OPTS = { N, r: R, p: P, maxmem: 64 * 1024 * 1024 };

const b64u = (buf) => Buffer.from(buf).toString("base64url");

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password.normalize("NFKC"), salt, KEYLEN, SCRYPT_OPTS);
  return `scrypt$${N}$${R}$${P}$${b64u(salt)}$${b64u(key)}`;
}

// A real hash of a random password, used when the email is unknown so a wrong email
// takes as long as a wrong password.
let dummy = null;
async function dummyHash() {
  if (!dummy) dummy = await hashPassword(crypto.randomBytes(16).toString("hex"));
  return dummy;
}

export async function verifyPassword(password, stored) {
  const target = stored || (await dummyHash());
  const parts = target.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, saltB64, keyB64] = parts;
  const want = Buffer.from(keyB64, "base64url");
  const got = await scrypt(password.normalize("NFKC"), Buffer.from(saltB64, "base64url"), want.length,
    { N: Number(n), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024 });
  return crypto.timingSafeEqual(want, got) && Boolean(stored);
}

// ---- access tokens ----------------------------------------------------------
const AUD = "drivewood-link";
const HEADER = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" }));

function secret() {
  const s = process.env.JWT_SECRET || "";
  if (s.length < 32) throw new Error("JWT_SECRET must be set to at least 32 characters");
  return s;
}

const sign = (data) => crypto.createHmac("sha256", secret()).update(data).digest();

export function makeAccessToken(userId, sessionId, ttl) {
  const now = Math.floor(Date.now() / 1000);
  const payload = b64u(JSON.stringify({ sub: userId, sid: sessionId, aud: AUD, iat: now, exp: now + ttl }));
  return `${HEADER}.${payload}.${b64u(sign(`${HEADER}.${payload}`))}`;
}

// Returns { sub, sid } or null.
export function readAccessToken(token) {
  if (typeof token !== "string" || token.length > 2048) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== HEADER) return null;  // only our exact header (no alg tricks)
  const want = sign(`${parts[0]}.${parts[1]}`);
  const got = Buffer.from(parts[2], "base64url");
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  let claims;
  try {
    claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (claims.aud !== AUD || typeof claims.sub !== "string" || typeof claims.sid !== "string") return null;
  if (typeof claims.exp !== "number" || claims.exp <= Math.floor(Date.now() / 1000)) return null;
  return { sub: claims.sub, sid: claims.sid };
}

// ---- refresh tokens and email links -------------------------------------------
export const randomSecret = () => b64u(crypto.randomBytes(32));
export const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

export function sameHash(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
