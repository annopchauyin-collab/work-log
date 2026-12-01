import crypto from 'node:crypto';
import { env } from '../config/env.js';

export const SESSION_COOKIE_NAME = 'worklog_session';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

export function verifyPassword(password, storedHash) {
  if (!password || !storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  const derived = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(hexHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function signPayload(payloadB64) {
  return crypto
    .createHmac('sha256', env.authSecret)
    .update(payloadB64)
    .digest('base64url');
}

export function createSessionToken(user) {
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = nowSec + Math.max(1, env.sessionTtlHours) * 3600;
  const payload = {
    uid: Number(user.id),
    sub: user.username,
    role: user.role || 'user',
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
    if (!payload.uid || !payload.sub || !payload.exp || payload.exp < nowSec) {
      return null;
    }
    return {
      userId: Number(payload.uid),
      username: payload.sub,
      role: payload.role || 'user',
      exp: payload.exp,
    };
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
