// Settings that are not secrets. Secrets come only from environment variables.

// Current legal versions. Bump these (and the apps' constants) when the texts change;
// signed-in users are then asked to accept again.
export const LEGAL = { terms: "1.0", privacy: "1.0" };

export const ACCESS_TTL = 60 * 60;                 // access token: 1 hour
export const REFRESH_TTL = 30 * 24 * 60 * 60;      // refresh token: 30 days, renewed on use
export const REFRESH_GRACE = 60;                   // a just-replaced refresh token still works this long
export const EMAIL_TOKEN_TTL = 24 * 60 * 60;       // confirmation link: 24 hours
export const HISTORY_DAYS = 90;                    // transfer history kept this long
export const MAX_SESSIONS = 20;                    // signed-in apps per account
export const MAX_DEVICES = 50;                     // devices per account
export const MAX_BODY = 64 * 1024;                 // request body limit in bytes

// [requests, window in seconds]
export const LIMITS = {
  signupIp: [10, 3600],
  loginIp: [30, 600],
  loginEmail: [10, 600],
  refreshIp: [300, 600],
  confirmIp: [30, 600],
  mailEmail: [3, 3600],
  writeUser: [600, 600],
};

export const USERNAME_RE = /^[a-z0-9_]{3,24}$/;
export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const CERT_RE = /^[0-9a-f]{64}$/;
export const DEVICE_KINDS = ["computer", "phone"];
export const TRANSFER_KINDS = ["file", "text", "clipboard", "control"];
