import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { calculateAgeFromDob, db } from './db.ts';
import {
  classifyFirebaseAuthError,
  ensureSuperAdminCustomClaims,
  verifyFirebaseIdToken,
} from './firebaseAdmin.ts';

export const PRIMARY_SUPER_ADMIN_EMAIL = 'seifyounes775@gmail.com';
export const SESSION_COOKIE_NAME = 'sfis_session';

export function isSafeStoredFileUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 1500) return false;
  return (
    trimmed.startsWith('/api/files/') ||
    trimmed.startsWith('/api/class-community/files/') ||
    trimmed.startsWith('/src/assets/') ||
    /^https:\/\/firebasestorage\.googleapis\.com\//i.test(trimmed) ||
    /^https:\/\/storage\.googleapis\.com\//i.test(trimmed)
  );
}

export function parseSessionCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try {
        result[k] = decodeURIComponent(v);
      } catch {
        result[k] = v;
      }
    }
  }
  return result;
}

export function setSessionCookie(req: Request, res: Response, rawToken: string) {
  const isHttps = req.protocol === 'https' || req.secure || req.headers['x-forwarded-proto'] === 'https';
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${14 * 86400}`,
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
    ...(isHttps ? ['Secure', 'Partitioned'] : []),
  ];
  res.append('Set-Cookie', attrs.join('; '));
}

export function clearSessionCookie(req: Request, res: Response) {
  const isHttps = req.protocol === 'https' || req.secure || req.headers['x-forwarded-proto'] === 'https';
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
    ...(isHttps ? ['Secure', 'Partitioned'] : []),
  ];
  res.append('Set-Cookie', attrs.join('; '));
}

export type UserRole = 'student' | 'admin' | 'super_admin';

export type CommunityStatus = 'active' | 'restricted' | 'suspended';

export interface AuthUser {
  id: string;
  full_name: string;
  email: string;
  firebase_uid: string | null;
  date_of_birth: string;
  age: number;
  phone: string;
  class_name: string;
  student_number: string | null;
  avatar_url: string;
  about_me: string;
  role: UserRole;
  birthday_visibility: 'month_day_only' | 'full_day' | 'hidden';
  theme_preference: 'light' | 'dark';
  email_notifications: number;
  whatsapp_notifications: number;
  whatsapp_consent: number;
  points: number;
  community_status?: CommunityStatus;
  community_restricted_until?: string | null;
  community_restriction_reason?: string;
  messaging_blocked?: number;
  moderation_warnings?: number;
  birthday_celebrated_year?: number | null;
  apple_linked?: boolean;
  google_linked?: boolean;
  has_password?: boolean;
  created_at: string;
  updated_at: string;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
  sessionTokenHash?: string;
}

export function getPinnedSuperAdminUid(): string {
  const envUid = String(process.env.SUPER_ADMIN_FIREBASE_UID || '').trim();
  if (envUid) return envUid;
  const row = db
    .prepare("SELECT value FROM class_settings WHERE key = 'super_admin_firebase_uid'")
    .get() as { value?: string } | undefined;
  return String(row?.value || '').trim();
}

export function isVerifiedSuperAdminUser(user: Pick<AuthUser, 'role' | 'email' | 'firebase_uid'> | undefined | null): boolean {
  if (!user) return false;
  if (user.role !== 'super_admin') return false;
  if (user.email.trim().toLowerCase() !== PRIMARY_SUPER_ADMIN_EMAIL) return false;
  const pinnedUid = getPinnedSuperAdminUid();
  if (!user.firebase_uid || !pinnedUid) return false;
  return user.firebase_uid === pinnedUid;
}

export function isAdminRoleUser(user: Pick<AuthUser, 'role' | 'email' | 'firebase_uid'> | undefined | null): boolean {
  if (!user) return false;
  return user.role === 'admin' || isVerifiedSuperAdminUser(user);
}

export function toSafeAuthUser(
  row: AuthUser & { password_hash?: string | null; google_sub?: string | null; apple_sub?: string | null }
): AuthUser {
  const dynamicAge = calculateAgeFromDob(row.date_of_birth);
  const pinnedUid = getPinnedSuperAdminUid();
  // Defensive downgrade if a row somehow claimed super_admin without matching email + pinned Firebase UID
  let safeRole: UserRole = row.role;
  if (safeRole === 'super_admin') {
    const validSuperAdmin =
      row.email.trim().toLowerCase() === PRIMARY_SUPER_ADMIN_EMAIL &&
      Boolean(row.firebase_uid) &&
      Boolean(pinnedUid) &&
      row.firebase_uid === pinnedUid;
    if (!validSuperAdmin) {
      safeRole = 'student';
    }
  }

  let communityStatus: CommunityStatus =
    row.community_status === 'suspended' || row.community_status === 'restricted' ? row.community_status : 'active';
  let restrictedUntil = row.community_restricted_until ? String(row.community_restricted_until) : null;
  let restrictionReason = String(row.community_restriction_reason || '');
  if (communityStatus === 'restricted' && restrictedUntil) {
    const expiryMs = new Date(restrictedUntil).getTime();
    if (!Number.isNaN(expiryMs) && expiryMs <= Date.now()) {
      communityStatus = 'active';
      restrictedUntil = null;
      restrictionReason = '';
      db.prepare(`
        UPDATE users
        SET community_status = 'active', community_restricted_until = NULL, community_restriction_reason = ''
        WHERE id = ? AND community_status = 'restricted'
      `).run(row.id);
    }
  }

  return {
    id: row.id,
    full_name: row.full_name,
    email: row.email,
    firebase_uid: row.firebase_uid ? String(row.firebase_uid).trim() : null,
    date_of_birth: row.date_of_birth,
    age: dynamicAge >= 0 ? dynamicAge : Number(row.age || 0),
    phone: row.phone,
    class_name: row.class_name,
    student_number: row.student_number && String(row.student_number).trim() ? String(row.student_number).trim() : null,
    avatar_url: row.avatar_url,
    about_me: row.about_me,
    role: safeRole,
    birthday_visibility: row.birthday_visibility,
    theme_preference: row.theme_preference,
    email_notifications: row.email_notifications,
    whatsapp_notifications: row.whatsapp_notifications,
    whatsapp_consent: row.whatsapp_consent,
    points: Number(row.points || 0),
    community_status: safeRole === 'super_admin' ? 'active' : communityStatus,
    community_restricted_until: safeRole === 'super_admin' ? null : restrictedUntil,
    community_restriction_reason: safeRole === 'super_admin' ? '' : restrictionReason,
    messaging_blocked: safeRole === 'super_admin' ? 0 : Number(row.messaging_blocked || 0),
    moderation_warnings: Number(row.moderation_warnings || 0),
    birthday_celebrated_year:
      row.birthday_celebrated_year !== undefined && row.birthday_celebrated_year !== null
        ? Number(row.birthday_celebrated_year)
        : null,
    apple_linked: Boolean(row.apple_sub && String(row.apple_sub).trim()),
    google_linked: Boolean(row.google_sub && String(row.google_sub).trim()),
    has_password: Boolean(row.password_hash && String(row.password_hash).trim()),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createSession(userId: string): string {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 14 * 86400_000).toISOString();
  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).run(tokenHash, userId, expiresAt, now.toISOString());
  return rawToken;
}

export function deleteSession(tokenHash: string) {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function getUserFromBearerToken(token: string): { user: AuthUser; tokenHash: string } | null {
  const tokenHash = hashToken(token);
  const row = db.prepare(`
    SELECT u.*, s.expires_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND COALESCE(u.is_deleted, 0) = 0
  `).get(tokenHash) as (AuthUser & { expires_at: string; password_hash?: string }) | undefined;

  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    deleteSession(tokenHash);
    return null;
  }
  return { user: toSafeAuthUser(row), tokenHash };
}

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  let token = header && header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
  if (!token) {
    const cookies = parseSessionCookies(req.headers.cookie);
    token = String(cookies[SESSION_COOKIE_NAME] || '').trim();
  }
  if (!token) {
    res.status(401).json({
      error: 'Authentication required',
      code: 'auth_required',
      category: 'UNAUTHENTICATED',
    });
    return;
  }

  let resolved = getUserFromBearerToken(token);

  // Also allow callers to authenticate directly with a Firebase ID token in Authorization: Bearer <jwt>
  if (!resolved && token.split('.').length === 3) {
    try {
      const decoded = await verifyFirebaseIdToken(token, false);
      const firebaseUid = String(decoded.uid || '').trim();
      const cleanEmail = String(decoded.email || '').trim().toLowerCase();
      if (cleanEmail === PRIMARY_SUPER_ADMIN_EMAIL && decoded.email_verified !== true) {
        res.status(401).json({
          error: 'Verified Firebase email ownership is required for Super Administrator authentication.',
          code: 'email_not_verified',
          category: 'EMAIL_NOT_VERIFIED',
        });
        return;
      }
      let row = db.prepare('SELECT * FROM users WHERE firebase_uid = ?').get(firebaseUid) as
        | (AuthUser & { password_hash?: string })
        | undefined;
      if (!row && cleanEmail) {
        const byEmail = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(cleanEmail) as
          | (AuthUser & { password_hash?: string })
          | undefined;
        if (byEmail) {
          row = byEmail;
          if (!row.firebase_uid) {
            db.prepare('UPDATE users SET firebase_uid = ?, updated_at = ? WHERE id = ?').run(firebaseUid, new Date().toISOString(), row.id);
            row.firebase_uid = firebaseUid;
          }
        }
      }
      if (!row) {
        const newId = `user-${crypto.randomUUID()}`;
        const now = new Date().toISOString();
        const fullName = String(decoded.name || cleanEmail.split('@')[0] || 'Class Student').trim();
        const isSuper = cleanEmail === PRIMARY_SUPER_ADMIN_EMAIL;
        const role = isSuper ? 'super_admin' : 'student';
        db.prepare(`
          INSERT INTO users (
            id, full_name, email, firebase_uid, date_of_birth, age, phone,
            class_name, student_number, avatar_url, about_me, role,
            birthday_visibility, theme_preference, email_notifications,
            whatsapp_notifications, whatsapp_consent, created_at, updated_at
          ) VALUES (?, ?, ?, ?, '2000-01-01', 16, '', 'YEAR 10 – CLASS 10 D', NULL, '', '', ?, 'month_day_only', 'light', 1, 0, 0, ?, ?)
        `).run(newId, fullName, cleanEmail, firebaseUid, role, now, now);
        row = db.prepare('SELECT * FROM users WHERE id = ?').get(newId) as any;
      }
      if (Number((row as AuthUser & { is_deleted?: number }).is_deleted || 0) === 1) {
        res.status(401).json({
          error: 'This account has been deactivated by an administrator.',
          code: 'account_deactivated',
          category: 'ACCOUNT_DEACTIVATED',
        });
        return;
      }
      resolved = { user: toSafeAuthUser(row!), tokenHash: hashToken(token) };
    } catch (err) {
      const classified = classifyFirebaseAuthError(err);
      console.warn(`[Auth] Bearer Firebase ID token verification failed: ${classified.category} (${classified.code})`);
      res.status(classified.status).json({
        error: classified.message,
        code: classified.code,
        category: classified.category,
      });
      return;
    }
  }

  if (!resolved) {
    res.status(401).json({
      error: 'Invalid or expired session',
      code: 'session_expired',
      category: 'SESSION_EXPIRED',
    });
    return;
  }

  // When a Firebase ID token header accompanies a Firebase-linked account, verify the Firebase UID cryptographically
  const firebaseTokenHeader = req.headers['x-firebase-id-token'];
  if (typeof firebaseTokenHeader === 'string' && firebaseTokenHeader.trim()) {
    try {
      const decoded = await verifyFirebaseIdToken(firebaseTokenHeader.trim(), false);
      if (resolved.user.firebase_uid && decoded.uid !== resolved.user.firebase_uid) {
        res.status(401).json({
          error: 'Authenticated Firebase user ID mismatch.',
          code: 'uid_mismatch',
          category: 'UID_MISMATCH',
        });
        return;
      }
      if (decoded.super_admin === true && resolved.user.role !== 'super_admin') {
        res.status(403).json({
          error: 'Token claim mismatch detected.',
          code: 'claim_mismatch',
          category: 'CLAIM_MISMATCH',
        });
        return;
      }
    } catch (err) {
      const classified = classifyFirebaseAuthError(err);
      console.warn(`[Auth] X-Firebase-Id-Token verification failed: ${classified.category} (${classified.code})`);
      res.status(classified.status).json({
        error: classified.message,
        code: classified.code,
        category: classified.category,
      });
      return;
    }
  }

  req.user = resolved.user;
  req.sessionTokenHash = resolved.tokenHash;
  next();
}

export function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!isAdminRoleUser(req.user)) {
    res.status(403).json({ error: 'Class Administrator privileges required' });
    return;
  }
  next();
}

export async function requireSuperAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!isVerifiedSuperAdminUser(req.user)) {
    res.status(403).json({
      error: 'Only the verified Primary Super Administrator can perform this action.',
      code: 'super_admin_required',
      category: 'FORBIDDEN',
    });
    return;
  }

  // Verify the Firebase ID token from X-Firebase-Id-Token or Bearer JWT if present
  const headerToken = typeof req.headers['x-firebase-id-token'] === 'string' ? req.headers['x-firebase-id-token'].trim() : '';
  const bearerRaw =
    typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ')
      ? req.headers.authorization.slice('Bearer '.length).trim()
      : '';
  const firebaseTokenToVerify = headerToken || (bearerRaw.split('.').length === 3 ? bearerRaw : '');

  if (firebaseTokenToVerify) {
    try {
      const decoded = await verifyFirebaseIdToken(firebaseTokenToVerify, false);
      const decodedEmail = String(decoded.email || '').trim().toLowerCase();
      if (decoded.uid !== req.user!.firebase_uid || decodedEmail !== PRIMARY_SUPER_ADMIN_EMAIL) {
        res.status(403).json({
          error: 'Firebase Super Administrator UID verification failed.',
          code: 'super_admin_uid_mismatch',
          category: 'UID_MISMATCH',
        });
        return;
      }
      const hasSuperClaim = decoded.role === 'super_admin' && decoded.super_admin === true;
      if (!hasSuperClaim) {
        // Do not reject the bound Primary Super Admin if custom claims are missing or outdated; refresh them asynchronously.
        console.warn(
          `[SuperAdminAuth] Custom claims missing/outdated on token for pinned Super Admin UID ${decoded.uid}; syncing claims.`
        );
        void ensureSuperAdminCustomClaims(decoded.uid).catch(() => {});
      }
    } catch (err) {
      const classified = classifyFirebaseAuthError(err);
      console.warn(`[SuperAdminAuth] Token check failed: ${classified.category} (${classified.code})`);
      res.status(classified.status).json({
        error: classified.message,
        code: classified.code,
        category: classified.category,
      });
      return;
    }
  }
  next();
}

export function sanitizePublicStudent(u: AuthUser, todayMonthDay: string) {
  const dobMonthDay = u.date_of_birth && u.date_of_birth.length >= 10 ? u.date_of_birth.slice(5, 10) : '';
  const visibleBirthday = u.birthday_visibility !== 'hidden';
  return {
    id: u.id,
    firebase_uid: u.firebase_uid || null,
    full_name: u.full_name,
    class_name: u.class_name,
    student_number: u.student_number && String(u.student_number).trim() ? String(u.student_number).trim() : null,
    avatar_url: u.avatar_url,
    about_me: u.about_me,
    role: u.role,
    points: Number(u.points || 0),
    birthday_visibility: u.birthday_visibility,
    birthday_month_day: visibleBirthday ? dobMonthDay : null,
    is_birthday_today: visibleBirthday && dobMonthDay === todayMonthDay,
  };
}
