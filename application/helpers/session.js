"use strict";

const crypto = require("crypto");

// Signed-cookie sessions. The cookie value is signed with SESSION_SECRET via
// cookie-parser, so a client cannot forge or edit it.
const SESSION_COOKIE_NAME = "session";
const SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours
const MIN_SECRET_LENGTH = 32;

function isProduction(env = process.env) {
  return env.NODE_ENV === "production" || Boolean(env.RAILWAY_ENVIRONMENT);
}

/**
 * Returns the secret used to sign session cookies.
 * Production (NODE_ENV=production or running on Railway) fails closed when
 * SESSION_SECRET is missing or too short. Local development falls back to a
 * random per-process secret, so sessions reset when the server restarts.
 */
function resolveSessionSecret(env = process.env) {
  const secret = env.SESSION_SECRET;
  if (secret && secret.length >= MIN_SECRET_LENGTH) {
    return secret;
  }
  if (isProduction(env)) {
    throw new Error(
      `SESSION_SECRET must be set to at least ${MIN_SECRET_LENGTH} characters in production`
    );
  }
  if (env.NODE_ENV !== "test") {
    console.warn(
      "SESSION_SECRET is not set; using a random secret for this process (sessions reset on restart)."
    );
  }
  return crypto.randomBytes(32).toString("hex");
}

function cookieOptions() {
  return {
    httpOnly: true,
    secure: isProduction(),
    sameSite: "strict",
    signed: true,
  };
}

function setSession(res, user) {
  res.cookie(
    SESSION_COOKIE_NAME,
    { uid: user.id, name: user.username, iat: Date.now() },
    { ...cookieOptions(), maxAge: SESSION_MAX_AGE_MS }
  );
}

function clearSession(res) {
  res.clearCookie(SESSION_COOKIE_NAME, cookieOptions());
}

/**
 * Reads and validates the signed session cookie.
 * Returns { id, username } or null when missing, tampered with or expired.
 */
function readSession(req) {
  const data = req.signedCookies ? req.signedCookies[SESSION_COOKIE_NAME] : undefined;
  if (!data || typeof data !== "object") {
    return null;
  }
  const { uid, name, iat } = data;
  if (!Number.isInteger(uid) || uid < 1 || typeof name !== "string" || !Number.isFinite(iat)) {
    return null;
  }
  const age = Date.now() - iat;
  if (age < 0 || age > SESSION_MAX_AGE_MS) {
    return null;
  }
  return { id: uid, username: name };
}

module.exports = {
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_MS,
  isProduction,
  resolveSessionSecret,
  setSession,
  clearSession,
  readSession,
};
