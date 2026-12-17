import crypto from 'node:crypto';
import type { Request } from 'express';
import { db } from './db.ts';

function toBase64Url(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(input: string): Buffer {
  const clean = String(input || '').trim().replace(/-/g, '+').replace(/_/g, '/');
  const pad = clean.length % 4 === 0 ? '' : '='.repeat(4 - (clean.length % 4));
  return Buffer.from(clean + pad, 'base64');
}

interface CborDecodeResult {
  value: unknown;
  offset: number;
}

function readUintArg(buf: Buffer, offset: number, additional: number): { val: number; offset: number } {
  if (additional < 24) return { val: additional, offset };
  if (additional === 24) {
    if (offset + 1 > buf.length) throw new Error('CBOR truncated');
    return { val: buf.readUInt8(offset), offset: offset + 1 };
  }
  if (additional === 25) {
    if (offset + 2 > buf.length) throw new Error('CBOR truncated');
    return { val: buf.readUInt16BE(offset), offset: offset + 2 };
  }
  if (additional === 26) {
    if (offset + 4 > buf.length) throw new Error('CBOR truncated');
    return { val: buf.readUInt32BE(offset), offset: offset + 4 };
  }
  if (additional === 27) {
    if (offset + 8 > buf.length) throw new Error('CBOR truncated');
    const big = buf.readBigUInt64BE(offset);
    return { val: Number(big), offset: offset + 8 };
  }
  throw new Error(`Unsupported CBOR additional info: ${additional}`);
}

export function decodeCborItem(buf: Buffer, startOffset = 0): CborDecodeResult {
  if (startOffset >= buf.length) {
    throw new Error('Unexpected end of CBOR data');
  }
  const initial = buf[startOffset];
  const major = initial >> 5;
  const additional = initial & 0x1f;
  let offset = startOffset + 1;

  if (major === 0) {
    const arg = readUintArg(buf, offset, additional);
    return { value: arg.val, offset: arg.offset };
  }
  if (major === 1) {
    const arg = readUintArg(buf, offset, additional);
    return { value: -1 - arg.val, offset: arg.offset };
  }
  if (major === 2) {
    const arg = readUintArg(buf, offset, additional);
    const end = arg.offset + arg.val;
    if (end > buf.length) throw new Error('CBOR byte string truncated');
    return { value: buf.subarray(arg.offset, end), offset: end };
  }
  if (major === 3) {
    const arg = readUintArg(buf, offset, additional);
    const end = arg.offset + arg.val;
    if (end > buf.length) throw new Error('CBOR text string truncated');
    return { value: buf.subarray(arg.offset, end).toString('utf8'), offset: end };
  }
  if (major === 4) {
    const arg = readUintArg(buf, offset, additional);
    const arr: unknown[] = [];
    offset = arg.offset;
    for (let i = 0; i < arg.val; i++) {
      const item = decodeCborItem(buf, offset);
      arr.push(item.value);
      offset = item.offset;
    }
    return { value: arr, offset };
  }
  if (major === 5) {
    const arg = readUintArg(buf, offset, additional);
    const map = new Map<string | number, unknown>();
    offset = arg.offset;
    for (let i = 0; i < arg.val; i++) {
      const keyRes = decodeCborItem(buf, offset);
      const valRes = decodeCborItem(buf, keyRes.offset);
      const key =
        typeof keyRes.value === 'number' || typeof keyRes.value === 'string'
          ? keyRes.value
          : String(keyRes.value);
      map.set(key, valRes.value);
      offset = valRes.offset;
    }
    return { value: map, offset };
  }
  if (major === 6) {
    const arg = readUintArg(buf, offset, additional);
    return decodeCborItem(buf, arg.offset);
  }
  if (major === 7) {
    if (additional === 20) return { value: false, offset };
    if (additional === 21) return { value: true, offset };
    if (additional === 22) return { value: null, offset };
    if (additional === 23) return { value: undefined, offset };
    throw new Error(`Unsupported CBOR simple value: ${additional}`);
  }
  throw new Error(`Unsupported CBOR major type: ${major}`);
}

export function coseKeyToPublicKeyPem(coseMap: Map<string | number, unknown>): { pem: string; alg: number } {
  const kty = coseMap.get(1);
  const alg = Number(coseMap.get(3));

  // EC2 (P-256 ES256 = -7)
  if (kty === 2) {
    const crv = coseMap.get(-1);
    const x = coseMap.get(-2);
    const y = coseMap.get(-3);
    if (crv !== 1 || !Buffer.isBuffer(x) || !Buffer.isBuffer(y) || x.length !== 32 || y.length !== 32) {
      throw new Error('Only EC P-256 passkey credentials are supported for EC2 keys.');
    }
    const keyObj = crypto.createPublicKey({
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: toBase64Url(x),
        y: toBase64Url(y),
      },
      format: 'jwk',
    });
    return {
      pem: keyObj.export({ type: 'spki', format: 'pem' }).toString(),
      alg: alg || -7,
    };
  }

  // RSA (RS256 = -257)
  if (kty === 3) {
    const n = coseMap.get(-1);
    const e = coseMap.get(-2);
    if (!Buffer.isBuffer(n) || !Buffer.isBuffer(e)) {
      throw new Error('Invalid RSA COSE public key parameters.');
    }
    const keyObj = crypto.createPublicKey({
      key: {
        kty: 'RSA',
        n: toBase64Url(n),
        e: toBase64Url(e),
      },
      format: 'jwk',
    });
    return {
      pem: keyObj.export({ type: 'spki', format: 'pem' }).toString(),
      alg: alg || -257,
    };
  }

  throw new Error('Unsupported passkey public key algorithm. Use a standard ES256 or RS256 passkey.');
}

export function resolveRequestRpAndOrigin(req: Request): { rpId: string; expectedOrigins: Set<string>; rpName: string } {
  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const forwardedHost = typeof req.headers['x-forwarded-host'] === 'string' ? req.headers['x-forwarded-host'].split(',')[0].trim() : '';
  const hostHeader = forwardedHost || (typeof req.headers.host === 'string' ? req.headers.host.trim() : 'localhost:3000');
  const hostOnly = hostHeader.split(':')[0] || 'localhost';

  const expectedOrigins = new Set<string>();
  if (originHeader) {
    try {
      const parsed = new URL(originHeader);
      if (parsed.hostname === hostOnly || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
        expectedOrigins.add(parsed.origin);
      }
    } catch {
      // ignore invalid origin header
    }
  }
  const proto =
    typeof req.headers['x-forwarded-proto'] === 'string'
      ? req.headers['x-forwarded-proto'].split(',')[0].trim()
      : req.protocol || 'http';
  expectedOrigins.add(`${proto}://${hostHeader}`);
  if (hostOnly === 'localhost' || hostOnly === '127.0.0.1') {
    expectedOrigins.add(`http://${hostHeader}`);
    expectedOrigins.add(`https://${hostHeader}`);
  }
  const appUrl = String(process.env.APP_URL || '').trim();
  if (appUrl && appUrl !== 'MY_APP_URL') {
    try {
      expectedOrigins.add(new URL(appUrl).origin);
    } catch {
      // ignore
    }
  }

  let rpId = hostOnly;
  if (originHeader) {
    try {
      const originHost = new URL(originHeader).hostname;
      if (originHost === hostOnly || hostOnly.endsWith(`.${originHost}`)) {
        rpId = originHost;
      }
    } catch {
      // keep hostOnly
    }
  }

  return {
    rpId,
    expectedOrigins,
    rpName: 'YEAR 10 – CLASS 10 D | Saint Fatima International School',
  };
}

function cleanupExpiredChallenges() {
  db.prepare('DELETE FROM webauthn_challenges WHERE expires_at < ?').run(new Date().toISOString());
}

export function issueWebAuthnChallenge(flow: 'register' | 'authenticate', userId: string | null): string {
  cleanupExpiredChallenges();
  const challenge = toBase64Url(crypto.randomBytes(32));
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 5 * 60_000).toISOString();
  db.prepare(`
    INSERT INTO webauthn_challenges (id, challenge, user_id, flow, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(`wac-${crypto.randomUUID()}`, challenge, userId, flow, expiresAt, now.toISOString());
  return challenge;
}

function consumeWebAuthnChallenge(
  challenge: string,
  flow: 'register' | 'authenticate',
  userId?: string | null
): boolean {
  const row = db
    .prepare('SELECT id, user_id, expires_at FROM webauthn_challenges WHERE challenge = ? AND flow = ?')
    .get(challenge, flow) as { id: string; user_id: string | null; expires_at: string } | undefined;
  if (!row) return false;
  db.prepare('DELETE FROM webauthn_challenges WHERE id = ?').run(row.id);
  if (new Date(row.expires_at).getTime() < Date.now()) return false;
  if (flow === 'register' && row.user_id !== (userId || null)) return false;
  return true;
}

export function getEnrolledPasskeyCount(): number {
  const row = db
    .prepare(`
      SELECT COUNT(*) as c
      FROM webauthn_credentials wc
      JOIN users u ON u.id = wc.user_id
      WHERE COALESCE(u.is_deleted, 0) = 0
    `)
    .get() as { c: number };
  return Number(row?.c || 0);
}

export function listUserWebAuthnCredentials(userId: string) {
  return db
    .prepare(
      'SELECT id, credential_id, device_name, counter, created_at, last_used_at FROM webauthn_credentials WHERE user_id = ? ORDER BY created_at DESC'
    )
    .all(userId) as Array<{
    id: string;
    credential_id: string;
    device_name: string;
    counter: number;
    created_at: string;
    last_used_at: string | null;
  }>;
}

export function verifyAndStorePasskeyRegistration(params: {
  userId: string;
  clientDataJSONB64: string;
  attestationObjectB64: string;
  transports?: string[];
  deviceName?: string;
  rpId: string;
  expectedOrigins: Set<string>;
}) {
  const clientDataBuf = fromBase64Url(params.clientDataJSONB64);
  const clientData = JSON.parse(clientDataBuf.toString('utf8')) as {
    type?: string;
    challenge?: string;
    origin?: string;
  };
  if (clientData.type !== 'webauthn.create') {
    throw new Error('Invalid WebAuthn registration ceremony type.');
  }
  if (!clientData.origin || !params.expectedOrigins.has(clientData.origin)) {
    throw new Error('WebAuthn origin mismatch.');
  }
  if (!clientData.challenge || !consumeWebAuthnChallenge(clientData.challenge, 'register', params.userId)) {
    throw new Error('Passkey registration challenge expired or invalid.');
  }

  const attestationBuf = fromBase64Url(params.attestationObjectB64);
  const decodedAtt = decodeCborItem(attestationBuf).value;
  if (!(decodedAtt instanceof Map)) {
    throw new Error('Malformed WebAuthn attestationObject.');
  }
  const authData = decodedAtt.get('authData');
  if (!Buffer.isBuffer(authData) || authData.length < 55) {
    throw new Error('Invalid authenticatorData in passkey registration.');
  }

  const expectedRpHash = crypto.createHash('sha256').update(params.rpId).digest();
  if (!crypto.timingSafeEqual(authData.subarray(0, 32), expectedRpHash)) {
    throw new Error('Passkey relying party ID mismatch.');
  }

  const flags = authData[32];
  const userPresent = (flags & 0x01) !== 0;
  const attestedCredData = (flags & 0x40) !== 0;
  if (!userPresent || !attestedCredData) {
    throw new Error('Authenticator did not supply attested credential data.');
  }

  const signCount = authData.readUInt32BE(33);
  const credIdLen = authData.readUInt16BE(53);
  if (55 + credIdLen >= authData.length) {
    throw new Error('Invalid credential ID length in authenticatorData.');
  }

  const credentialIdBuf = authData.subarray(55, 55 + credIdLen);
  const credentialIdB64 = toBase64Url(credentialIdBuf);
  const coseKeyBytes = authData.subarray(55 + credIdLen);
  const coseDecoded = decodeCborItem(coseKeyBytes).value;
  if (!(coseDecoded instanceof Map)) {
    throw new Error('Malformed COSE public key in passkey registration.');
  }

  const { pem, alg } = coseKeyToPublicKeyPem(coseDecoded);
  const now = new Date().toISOString();
  const cleanName = String(params.deviceName || 'Device Passkey').trim().slice(0, 80) || 'Device Passkey';
  const cleanTransports = Array.isArray(params.transports)
    ? params.transports.map((t) => String(t).slice(0, 32)).slice(0, 8)
    : [];

  const existing = db
    .prepare('SELECT id FROM webauthn_credentials WHERE credential_id = ?')
    .get(credentialIdB64) as { id: string } | undefined;
  if (existing) {
    throw new Error('This passkey is already registered.');
  }

  const id = `pk-${crypto.randomUUID()}`;
  db.prepare(`
    INSERT INTO webauthn_credentials (
      id, user_id, credential_id, public_key_pem, alg, counter, transports_json, device_name, created_at, last_used_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, params.userId, credentialIdB64, pem, alg, signCount, JSON.stringify(cleanTransports), cleanName, now, now);

  return { id, credentialId: credentialIdB64, deviceName: cleanName, createdAt: now };
}

export function verifyPasskeyAssertion(params: {
  credentialIdB64: string;
  clientDataJSONB64: string;
  authenticatorDataB64: string;
  signatureB64: string;
  rpId: string;
  expectedOrigins: Set<string>;
}): { userId: string; credentialRecordId: string } {
  const clientDataBuf = fromBase64Url(params.clientDataJSONB64);
  const clientData = JSON.parse(clientDataBuf.toString('utf8')) as {
    type?: string;
    challenge?: string;
    origin?: string;
  };
  if (clientData.type !== 'webauthn.get') {
    throw new Error('Invalid WebAuthn assertion ceremony type.');
  }
  if (!clientData.origin || !params.expectedOrigins.has(clientData.origin)) {
    throw new Error('WebAuthn origin mismatch.');
  }
  if (!clientData.challenge || !consumeWebAuthnChallenge(clientData.challenge, 'authenticate')) {
    throw new Error('Passkey sign-in challenge expired or invalid.');
  }

  const credRow = db
    .prepare('SELECT * FROM webauthn_credentials WHERE credential_id = ?')
    .get(params.credentialIdB64) as
    | {
        id: string;
        user_id: string;
        credential_id: string;
        public_key_pem: string;
        alg: number;
        counter: number;
      }
    | undefined;
  if (!credRow) {
    throw new Error('No registered passkey matched this credential.');
  }

  const authDataBuf = fromBase64Url(params.authenticatorDataB64);
  if (authDataBuf.length < 37) {
    throw new Error('Invalid authenticatorData length.');
  }

  const expectedRpHash = crypto.createHash('sha256').update(params.rpId).digest();
  if (!crypto.timingSafeEqual(authDataBuf.subarray(0, 32), expectedRpHash)) {
    throw new Error('Passkey relying party ID mismatch.');
  }

  const flags = authDataBuf[32];
  const userPresent = (flags & 0x01) !== 0;
  if (!userPresent) {
    throw new Error('Passkey user presence check failed.');
  }

  const newCounter = authDataBuf.readUInt32BE(33);
  if ((credRow.counter > 0 || newCounter > 0) && newCounter <= credRow.counter) {
    throw new Error('Passkey counter regression detected. Credential rejected for security.');
  }

  const clientDataHash = crypto.createHash('sha256').update(clientDataBuf).digest();
  const signedPayload = Buffer.concat([authDataBuf, clientDataHash]);
  const signatureBuf = fromBase64Url(params.signatureB64);

  const pubKey = crypto.createPublicKey(credRow.public_key_pem);
  const validSig = crypto.verify('sha256', signedPayload, pubKey, signatureBuf);
  if (!validSig) {
    throw new Error('Passkey cryptographic signature verification failed.');
  }

  db.prepare('UPDATE webauthn_credentials SET counter = ?, last_used_at = ? WHERE id = ?').run(
    newCounter,
    new Date().toISOString(),
    credRow.id
  );

  return { userId: credRow.user_id, credentialRecordId: credRow.id };
}
