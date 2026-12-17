import crypto from 'node:crypto';
import { getFirebaseProjectId } from './firebaseAdmin.ts';

function toBase64Url(buf: Buffer | string): string {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64Url(input: string): Buffer {
  const clean = String(input || '').trim().replace(/-/g, '+').replace(/_/g, '/');
  const pad = clean.length % 4 === 0 ? '' : '='.repeat(4 - (clean.length % 4));
  return Buffer.from(clean + pad, 'base64');
}

const RUNTIME_APPLE_SECRET =
  String(process.env.APPLE_STATE_SECRET || process.env.SESSION_SECRET || '').trim() ||
  crypto.randomBytes(32).toString('hex');

export interface AppleServerConfig {
  servicesId: string;
  teamId: string;
  keyId: string;
  privateKey: string;
}

export function getAppleServerConfig(): AppleServerConfig | null {
  const servicesId = String(process.env.APPLE_SERVICES_ID || '').trim();
  const teamId = String(process.env.APPLE_TEAM_ID || '').trim();
  const keyId = String(process.env.APPLE_KEY_ID || '').trim();
  const rawKey = String(process.env.APPLE_PRIVATE_KEY || '').trim();
  const privateKey = rawKey.includes('\\n') ? rawKey.replace(/\\n/g, '\n') : rawKey;

  if (!servicesId || !teamId || !keyId || !privateKey.includes('PRIVATE KEY')) {
    return null;
  }
  return { servicesId, teamId, keyId, privateKey };
}

export function isDirectAppleOAuthConfigured(): boolean {
  return getAppleServerConfig() !== null;
}

export function getAppleConfigurationDiagnostics(origin?: string) {
  const projectId = getFirebaseProjectId();
  const cleanOrigin = origin ? origin.replace(/\/+$/, '') : '';
  return {
    directServerOAuthConfigured: isDirectAppleOAuthConfigured(),
    firebaseAppleCallbackUrl: projectId ? `https://${projectId}.firebaseapp.com/__/auth/handler` : null,
    directAppleCallbackUrl: cleanOrigin ? `${cleanOrigin}/api/auth/apple/callback` : '/api/auth/apple/callback',
  };
}

export function signAppleOAuthToken(payload: Record<string, unknown>, ttlSeconds = 600): string {
  const body = {
    ...payload,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = toBase64Url(JSON.stringify(body));
  const sig = toBase64Url(crypto.createHmac('sha256', RUNTIME_APPLE_SECRET).update(encoded).digest());
  return `${encoded}.${sig}`;
}

export function verifyAppleOAuthToken<T extends Record<string, unknown>>(token: string): T | null {
  try {
    const [encoded, sig] = String(token || '').split('.');
    if (!encoded || !sig) return null;
    const expected = toBase64Url(crypto.createHmac('sha256', RUNTIME_APPLE_SECRET).update(encoded).digest());
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(fromBase64Url(encoded).toString('utf8')) as T & { exp?: number };
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function generateAppleClientSecret(cfg: AppleServerConfig): string {
  const now = Math.floor(Date.now() / 1000);
  const header = toBase64Url(JSON.stringify({ alg: 'ES256', kid: cfg.keyId, typ: 'JWT' }));
  const payload = toBase64Url(
    JSON.stringify({
      iss: cfg.teamId,
      iat: now,
      exp: now + 300,
      aud: 'https://appleid.apple.com',
      sub: cfg.servicesId,
    })
  );
  const signingInput = `${header}.${payload}`;
  const signature = crypto.sign('sha256', Buffer.from(signingInput), {
    key: cfg.privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `${signingInput}.${toBase64Url(signature)}`;
}

interface AppleJwk extends Record<string, unknown> {
  kty: string;
  kid: string;
  use?: string;
  alg?: string;
  n: string;
  e: string;
}

let cachedAppleJwks: { expiresAt: number; keys: AppleJwk[] } | null = null;

async function fetchAppleJwks(forceRefresh = false): Promise<AppleJwk[]> {
  if (!forceRefresh && cachedAppleJwks && cachedAppleJwks.expiresAt > Date.now()) {
    return cachedAppleJwks.keys;
  }
  const res = await fetch('https://appleid.apple.com/auth/keys');
  if (!res.ok) {
    throw new Error(`Unable to fetch Apple public keys (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as { keys?: AppleJwk[] };
  const keys = Array.isArray(data.keys) ? data.keys : [];
  cachedAppleJwks = {
    expiresAt: Date.now() + 15 * 60_000,
    keys,
  };
  return keys;
}

export interface VerifiedAppleIdTokenClaims {
  sub: string;
  email: string;
  emailVerified: boolean;
  isPrivateEmail: boolean;
  nonce?: string;
}

export async function verifyAppleIdentityToken(
  idToken: string,
  expectedClientId: string,
  expectedNonceHash?: string
): Promise<VerifiedAppleIdTokenClaims> {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed Apple identity token.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(fromBase64Url(headerB64).toString('utf8')) as {
    kid?: string;
    alg?: string;
  };
  const payload = JSON.parse(fromBase64Url(payloadB64).toString('utf8')) as {
    iss?: string;
    aud?: string;
    exp?: number;
    sub?: string;
    email?: string;
    email_verified?: boolean | string;
    is_private_email?: boolean | string;
    nonce?: string;
  };

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported Apple ID token signing algorithm.');
  }

  let keys = await fetchAppleJwks(false);
  let matchingKey = keys.find((k) => k.kid === header.kid);
  if (!matchingKey) {
    keys = await fetchAppleJwks(true);
    matchingKey = keys.find((k) => k.kid === header.kid);
  }
  if (!matchingKey) {
    throw new Error('Apple signing key not found.');
  }

  const publicKey = crypto.createPublicKey({ key: matchingKey as crypto.JsonWebKey, format: 'jwk' });
  const verified = crypto.verify(
    'RSA-SHA256',
    Buffer.from(`${headerB64}.${payloadB64}`),
    publicKey,
    fromBase64Url(sigB64)
  );
  if (!verified) {
    throw new Error('Invalid Apple ID token signature.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.iss !== 'https://appleid.apple.com') {
    throw new Error('Invalid Apple token issuer.');
  }
  if (payload.aud !== expectedClientId) {
    throw new Error('Apple token audience mismatch.');
  }
  if (!payload.exp || payload.exp < nowSec - 30) {
    throw new Error('Apple identity token has expired.');
  }
  if (expectedNonceHash && payload.nonce !== expectedNonceHash) {
    throw new Error('Apple identity token nonce mismatch.');
  }
  const sub = String(payload.sub || '').trim();
  if (!sub) {
    throw new Error('Apple identity token is missing subject identifier.');
  }

  const rawEmail = String(payload.email || '').trim().toLowerCase();
  const emailVerified = payload.email_verified === true || payload.email_verified === 'true';
  const isPrivateEmail =
    payload.is_private_email === true ||
    payload.is_private_email === 'true' ||
    rawEmail.endsWith('@privaterelay.appleid.com');

  return {
    sub,
    email: rawEmail,
    emailVerified,
    isPrivateEmail,
    nonce: payload.nonce,
  };
}
