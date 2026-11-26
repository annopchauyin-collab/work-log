import crypto from 'node:crypto';
import { env } from '../config/env.js';

export const SESSION_COOKIE_NAME = 'worklog_session';

function sha256Buffer(value) {
  return crypto.createHash('sha256').update(String(value)).digest();
}

function timingSafeStringEqual(a, b) {
  return crypto.timingSafeEqual(sha256Buffer(a), sha256Buffer(b));
}

function signPayload(payloadB64) {
  return crypto
    .createHmac('sha256', env.authSecret)
    .update(payloadB64)
    .digest('base64url');
}

export function verifyCredentials(username, password) {
  if (!username || !password) return false;
  const userOk = timingSafeStringEqual(username, env.authUsername);
  const passOk = timingSafeStringEqual(password, env.authPassword);
  return userOk && passOk;
}

export function createSessionToken(username) {
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = nowSec + Math.max(1, env.sessionTtlHours) * 3600;
  const payload = {
    sub: username,
    iat: nowSec,
    exp: expSec,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(payloadB64);
  return `${payloadB64}.${sig}`;
}

export function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expectedSig = signPayload(payloadB64);
  if (sig.length !== expectedSig.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.sub || !payload.exp || payload.exp < nowSec) {
      return null;
    }
    return { username: payload.sub, exp: payload.exp };
  } catch {
    return null;
  }
}

export function extractTokenFromRequest(request) {
  const cookieToken = request.cookies?.[SESSION_COOKIE_NAME];
  if (cookieToken) return cookieToken;

  const authHeader = request.headers?.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return null;
}
