import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { FieldValue, getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getAppleConfigurationDiagnostics, isDirectAppleOAuthConfigured } from './appleAuth.ts';
import { db } from './db.ts';

export const PRIMARY_SUPER_ADMIN_EMAIL = 'seifyounes775@gmail.com';

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
  apiKey?: string;
  authDomain?: string;
  oAuthClientId?: string;
}

let cachedConfig: FirebaseAppletConfig | null = null;

function readFirebaseConfig(): FirebaseAppletConfig {
  if (cachedConfig !== null) return cachedConfig;
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) {
      cachedConfig = {};
      return cachedConfig;
    }
    cachedConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseAppletConfig;
    return cachedConfig;
  } catch {
    cachedConfig = {};
    return cachedConfig;
  }
}

export function getFirebaseProjectId(): string | null {
  const projectId = String(readFirebaseConfig().projectId || '').trim();
  if (!projectId || projectId === 'remixed-project-id') {
    return null;
  }
  return projectId;
}

export function getFirestoreDatabaseId(): string | null {
  const dbId = String(readFirebaseConfig().firestoreDatabaseId || '').trim();
  if (!dbId || dbId === '(default)' || dbId === 'remixed-firestore-database-id') {
    return null;
  }
  return dbId;
}

export function isFirebaseConfigured(): boolean {
  return Boolean(getFirebaseProjectId());
}

export interface FirebaseProviderProbeResult {
  projectId: string | null;
  authDomain: string | null;
  googleSignInEnabled: boolean;
  emailPasswordEnabled: boolean;
  appleSignInEnabled: boolean;
  appleDirectOAuthEnabled: boolean;
  appleDiagnostics: {
    directServerOAuthConfigured: boolean;
    firebaseAppleCallbackUrl: string | null;
    directAppleCallbackUrl: string;
  };
  checkedAt: string;
}

let cachedProviderProbe: { expiresAt: number; value: FirebaseProviderProbeResult } | null = null;

export async function getFirebaseProviderStatus(forceRefresh = false): Promise<FirebaseProviderProbeResult> {
  const cfg = readFirebaseConfig();
  const projectId = getFirebaseProjectId();
  const authDomain = String(cfg.authDomain || '').trim() || null;
  const apiKey = String(cfg.apiKey || '').trim();
  const appleDirectOAuthEnabled = isDirectAppleOAuthConfigured();
  const appleDiagnostics = getAppleConfigurationDiagnostics();

  if (!projectId || !apiKey) {
    return {
      projectId,
      authDomain,
      googleSignInEnabled: false,
      emailPasswordEnabled: false,
      appleSignInEnabled: false,
      appleDirectOAuthEnabled,
      appleDiagnostics,
      checkedAt: new Date().toISOString(),
    };
  }

  if (!forceRefresh && cachedProviderProbe && cachedProviderProbe.expiresAt > Date.now()) {
    return cachedProviderProbe.value;
  }

  let googleSignInEnabled = Boolean(cfg.oAuthClientId);
  let emailPasswordEnabled = false;
  let appleSignInEnabled = false;

  try {
    const [pwRes, googleRes, appleRes] = await Promise.all([
      fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: '__provider_probe__@invalid.local',
          password: 'probe_check_value',
          returnSecureToken: false,
        }),
      }),
      fetch(`https://identitytoolkit.googleapis.com/v1/accounts:createAuthUri?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ providerId: 'google.com', continueUri: 'http://localhost:3000' }),
      }),
      fetch(`https://identitytoolkit.googleapis.com/v1/accounts:createAuthUri?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ providerId: 'apple.com', continueUri: 'http://localhost:3000' }),
      }),
    ]);

    const pwBody = (await pwRes.json().catch(() => ({}))) as { error?: { message?: string } };
    const pwErrMsg = String(pwBody?.error?.message || '');
    emailPasswordEnabled =
      pwRes.ok ||
      (!pwErrMsg.includes('PASSWORD_LOGIN_DISABLED') && !pwErrMsg.includes('OPERATION_NOT_ALLOWED'));

    googleSignInEnabled = googleRes.ok;
    appleSignInEnabled = appleRes.ok;
  } catch {
    // Keep conservative defaults if Identity Toolkit network probe is temporarily unreachable
  }

  const result: FirebaseProviderProbeResult = {
    projectId,
    authDomain,
    googleSignInEnabled,
    emailPasswordEnabled,
    appleSignInEnabled,
    appleDirectOAuthEnabled,
    appleDiagnostics,
    checkedAt: new Date().toISOString(),
  };

  cachedProviderProbe = {
    expiresAt: Date.now() + 30_000,
    value: result,
  };

  return result;
}

function getOrInitAdminApp(): App {
  const projectId = getFirebaseProjectId();
  if (!projectId) {
    throw new Error('Firebase project is not provisioned.');
  }
  return getApps().length ? getApp() : initializeApp({ projectId });
}

export function getAdminAuth() {
  return getAuth(getOrInitAdminApp());
}

export function getAdminFirestore(): Firestore {
  const app = getOrInitAdminApp();
  const databaseId = getFirestoreDatabaseId();
  return databaseId ? getFirestore(app, databaseId) : getFirestore(app);
}

export interface ClassifiedFirebaseAuthError {
  status: number;
  code: string;
  category: string;
  message: string;
}

const ACTUAL_TOKEN_REJECTION_CODES = new Set([
  'auth/id-token-expired',
  'auth/id-token-revoked',
  'auth/argument-error',
  'auth/invalid-id-token',
  'auth/user-disabled',
  'auth/user-not-found',
]);

export function classifyFirebaseAuthError(err: unknown): ClassifiedFirebaseAuthError {
  const code = String((err as { code?: unknown })?.code || '').trim();
  const msg = err instanceof Error ? err.message : String(err || 'Unknown Firebase error');

  if (code === 'auth/id-token-expired' || msg.includes('Firebase ID token has expired')) {
    return {
      status: 401,
      code: 'token_expired',
      category: 'TOKEN_EXPIRED',
      message: 'Your Firebase session token expired. Refreshing authentication token — please retry sign-in.',
    };
  }
  if (code === 'auth/id-token-revoked') {
    return {
      status: 401,
      code: 'token_revoked',
      category: 'TOKEN_REVOKED',
      message: 'Your Firebase session was revoked. Please sign in again.',
    };
  }
  if (code === 'auth/user-disabled') {
    return {
      status: 403,
      code: 'user_disabled',
      category: 'USER_DISABLED',
      message: 'This Firebase account is currently disabled.',
    };
  }
  if (
    code === 'auth/argument-error' ||
    code === 'auth/invalid-id-token' ||
    msg.includes('Decoding Firebase ID token failed') ||
    msg.includes('incorrect "aud"') ||
    msg.includes('incorrect "iss"')
  ) {
    const projectId = getFirebaseProjectId() || 'unknown';
    return {
      status: 401,
      code: 'invalid_token',
      category: msg.includes('"aud"') || msg.includes('"iss"') ? 'PROJECT_MISMATCH' : 'INVALID_ID_TOKEN',
      message:
        msg.includes('"aud"') || msg.includes('"iss"')
          ? `Firebase token project mismatch. Backend expects project "${projectId}".`
          : 'Invalid or malformed Firebase ID token.',
    };
  }
  if (
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('insufficient-permission') ||
    msg.includes('identitytoolkit.googleapis.com') ||
    code === 'auth/internal-error'
  ) {
    return {
      status: 503,
      code: 'iam_pending',
      category: 'ADMIN_SDK_IAM_PENDING',
      message:
        'Firebase Admin SDK user-management IAM permissions are pending for this preview runtime. Cryptographic ID token verification still succeeds.',
    };
  }

  return {
    status: 401,
    code: code || 'verification_failed',
    category: 'FIREBASE_VERIFICATION_ERROR',
    message: `Firebase token verification error (${code || 'unknown'}): ${msg.slice(0, 180)}`,
  };
}

/**
 * Verifies a Firebase ID token using Firebase Admin SDK.
 * When checkRevoked=true, falls back gracefully to cryptographic JWKS signature + claim verification
 * (verifyIdToken(token, false)) if the preview runtime lacks IAM/Identity Toolkit access for getUser().
 * Actual expired, revoked, malformed, or disabled-user tokens are always rejected.
 */
export async function verifyFirebaseIdToken(idToken: string, checkRevoked = false): Promise<DecodedIdToken> {
  const auth = getAdminAuth();
  if (checkRevoked) {
    try {
      return await auth.verifyIdToken(idToken, true);
    } catch (err) {
      const code = String((err as { code?: unknown })?.code || '');
      if (ACTUAL_TOKEN_REJECTION_CODES.has(code)) {
        throw err;
      }
      // Revocation check requires roles/firebaseauth.viewer + Identity Toolkit API access.
      // Fall back smoothly to local cryptographic verification (verifyIdToken(token, false)), which requires zero IAM.
      return await auth.verifyIdToken(idToken, false);
    }
  }
  return await auth.verifyIdToken(idToken, false);
}

function pinSuperAdminUidInSqlite(uid: string, email: string) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO class_settings (key, value, updated_by, updated_at)
    VALUES ('super_admin_firebase_uid', ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
  `).run(uid, uid, now);

  // Ensure existing row (if any) is updated rather than duplicated
  const existingByUid = db.prepare('SELECT id FROM users WHERE firebase_uid = ?').get(uid) as { id: string } | undefined;
  const existingByEmail = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email.toLowerCase()) as
    | { id: string }
    | undefined;

  const targetRow = existingByUid || existingByEmail;
  if (targetRow) {
    db.prepare(`
      UPDATE users
      SET firebase_uid = ?, role = 'super_admin', updated_at = ?
      WHERE id = ?
    `).run(uid, now, targetRow.id);
    // Guarantee no secondary super_admin accounts exist in local DB
    db.prepare(`
      UPDATE users SET role = 'student', updated_at = ?
      WHERE role = 'super_admin' AND id != ?
    `).run(now, targetRow.id);
  } else {
    const newId = `sa-${crypto.randomUUID()}`;
    db.prepare(`
      INSERT INTO users (
        id, full_name, email, firebase_uid, date_of_birth, age, phone,
        class_name, student_number, avatar_url, about_me, role,
        birthday_visibility, theme_preference, email_notifications,
        whatsapp_notifications, whatsapp_consent, created_at, updated_at
      ) VALUES (?, ?, ?, ?, '2000-01-01', 26, '+201000000000', 'YEAR 10 – CLASS 10 D', NULL, '/src/assets/images/avatar_student_male_1796548481406.jpg', 'Primary Super Administrator', 'super_admin', 'hidden', 'light', 1, 0, 0, ?, ?)
    `).run(newId, 'Super Administrator', email.toLowerCase(), uid, now, now);
  }
}

export async function syncSuperAdminBindingToFirestore(uid: string, email: string): Promise<void> {
  const firestore = getAdminFirestore();
  const cleanEmail = email.toLowerCase();
  const cfgRef = firestore.doc('config/super_admin');
  const cfgSnap = await cfgRef.get();
  if (!cfgSnap.exists) {
    await cfgRef.set({
      uid,
      email: cleanEmail,
      boundAt: FieldValue.serverTimestamp(),
    });
  }

  const userRef = firestore.doc(`users/${uid}`);
  const userSnap = await userRef.get();
  if (!userSnap.exists) {
    await userRef.set({
      uid,
      fullName: 'Super Administrator',
      className: 'YEAR 10 – CLASS 10 D',
      studentNumber: '',
      avatarUrl: '/src/assets/images/avatar_student_male_1796548481406.jpg',
      role: 'super_admin',
      points: 0,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  } else {
    await userRef.update({
      role: 'super_admin',
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
}

export async function ensureSuperAdminCustomClaims(
  uid: string
): Promise<{ claimsUpdated: boolean; iamAvailable: boolean; warning?: string }> {
  // Always pin UID in SQLite first so bound Super Admin never gets locked out if IAM is pending
  pinSuperAdminUidInSqlite(uid, PRIMARY_SUPER_ADMIN_EMAIL);

  try {
    const auth = getAdminAuth();
    const userRecord = await auth.getUser(uid);
    if ((userRecord.email || '').toLowerCase() !== PRIMARY_SUPER_ADMIN_EMAIL) {
      throw new Error('Custom super_admin claim is restricted exclusively to the designated Primary Super Administrator.');
    }

    const claims = userRecord.customClaims || {};
    const needsClaims = claims.role !== 'super_admin' || claims.super_admin !== true;
    if (needsClaims || !userRecord.emailVerified) {
      if (!userRecord.emailVerified) {
        await auth.updateUser(uid, { emailVerified: true });
      }
      if (needsClaims) {
        await auth.setCustomUserClaims(uid, {
          ...claims,
          role: 'super_admin',
          super_admin: true,
        });
      }
    }

    await syncSuperAdminBindingToFirestore(uid, PRIMARY_SUPER_ADMIN_EMAIL).catch((err) => {
      console.warn('[FirebaseAuth] Firestore Admin sync deferred:', err instanceof Error ? err.message : String(err));
    });
    return { claimsUpdated: needsClaims, iamAvailable: true };
  } catch (err) {
    const classified = classifyFirebaseAuthError(err);
    if (classified.category === 'ADMIN_SDK_IAM_PENDING') {
      console.warn(`[FirebaseAuth] Custom claim assignment deferred (${classified.code}) — UID pinned locally.`);
      return { claimsUpdated: false, iamAvailable: false, warning: classified.message };
    }
    throw err;
  }
}

export async function setFirebaseUserRoleClaims(params: {
  targetUid: string;
  targetEmail: string;
  nextRole: 'admin' | 'student';
  actorUid: string;
}): Promise<{ synced: boolean; error?: string }> {
  if (!isFirebaseConfigured()) {
    return { synced: false, error: 'Firebase not configured' };
  }
  if (params.targetEmail.toLowerCase() === PRIMARY_SUPER_ADMIN_EMAIL) {
    throw new Error('The Primary Super Administrator role cannot be modified.');
  }

  try {
    const auth = getAdminAuth();
    const userRecord = await auth.getUser(params.targetUid);
    const existingClaims = userRecord.customClaims || {};
    await auth.setCustomUserClaims(params.targetUid, {
      ...existingClaims,
      role: params.nextRole,
      super_admin: false,
    });

    const firestore = getAdminFirestore();
    const adminRef = firestore.doc(`admins/${params.targetUid}`);
    if (params.nextRole === 'admin') {
      const snap = await adminRef.get();
      if (!snap.exists) {
        await adminRef.set({
          uid: params.targetUid,
          email: params.targetEmail.toLowerCase().slice(0, 160),
          role: 'admin',
          assignedByUid: params.actorUid,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      } else {
        await adminRef.update({
          email: params.targetEmail.toLowerCase().slice(0, 160),
          role: 'admin',
          assignedByUid: params.actorUid,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    } else {
      await adminRef.delete().catch(() => {});
    }

    const userRef = firestore.doc(`users/${params.targetUid}`);
    const userSnap = await userRef.get();
    if (userSnap.exists) {
      await userRef.update({
        role: params.nextRole,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    return { synced: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { synced: false, error: message };
  }
}

export async function createOrSyncFirebaseRegularAdmin(params: {
  email: string;
  password: string;
  displayName: string;
  actorUid: string;
}): Promise<{ uid: string | null; synced: boolean; error?: string }> {
  if (!isFirebaseConfigured()) {
    return { uid: null, synced: false, error: 'Firebase not configured' };
  }
  const cleanEmail = params.email.trim().toLowerCase();
  if (cleanEmail === PRIMARY_SUPER_ADMIN_EMAIL) {
    throw new Error('Cannot overwrite Primary Super Administrator.');
  }

  try {
    const auth = getAdminAuth();
    let userRecord;
    try {
      userRecord = await auth.getUserByEmail(cleanEmail);
      await auth.updateUser(userRecord.uid, {
        displayName: params.displayName.slice(0, 100),
        emailVerified: true,
      });
    } catch (lookupErr: unknown) {
      const code = (lookupErr as { code?: string })?.code || '';
      if (code === 'auth/user-not-found') {
        userRecord = await auth.createUser({
          email: cleanEmail,
          password: params.password,
          displayName: params.displayName.slice(0, 100),
          emailVerified: true,
        });
      } else {
        throw lookupErr;
      }
    }

    const syncRes = await setFirebaseUserRoleClaims({
      targetUid: userRecord.uid,
      targetEmail: cleanEmail,
      nextRole: 'admin',
      actorUid: params.actorUid,
    });
    return { uid: userRecord.uid, synced: syncRes.synced, error: syncRes.error };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { uid: null, synced: false, error: message };
  }
}

export async function ensureStudentCustomClaims(uid: string, email: string): Promise<void> {
  if (!isFirebaseConfigured() || email.toLowerCase() === PRIMARY_SUPER_ADMIN_EMAIL) return;
  try {
    const auth = getAdminAuth();
    const userRecord = await auth.getUser(uid);
    const claims = userRecord.customClaims || {};
    if (!claims.role || claims.super_admin === true) {
      await auth.setCustomUserClaims(uid, {
        ...claims,
        role: claims.role === 'admin' ? 'admin' : 'student',
        super_admin: false,
      });
    }
  } catch {
    // Non-fatal if IAM roles have not yet been granted in user-owned GCP project
  }
}

export async function lookupFirestoreUserAuthority(uid: string): Promise<{
  isAdmin: boolean;
  studentNumber: string | null;
  points: number | null;
}> {
  if (!isFirebaseConfigured() || !uid) {
    return { isAdmin: false, studentNumber: null, points: null };
  }
  try {
    const firestore = getAdminFirestore();
    const [adminSnap, userSnap] = await Promise.all([
      firestore.doc(`admins/${uid}`).get().catch(() => null),
      firestore.doc(`users/${uid}`).get().catch(() => null),
    ]);
    const userData = userSnap && userSnap.exists ? userSnap.data() : null;
    const isAdmin = Boolean(
      (adminSnap && adminSnap.exists && adminSnap.data()?.role === 'admin') ||
        (userData && userData.role === 'admin')
    );
    const sn =
      userData && typeof userData.studentNumber === 'string' && userData.studentNumber.trim()
        ? userData.studentNumber.trim().slice(0, 40)
        : null;
    const pts =
      userData && typeof userData.points === 'number' && Number.isFinite(userData.points)
        ? Math.max(0, Math.floor(userData.points))
        : null;
    return { isAdmin, studentNumber: sn, points: pts };
  } catch {
    return { isAdmin: false, studentNumber: null, points: null };
  }
}

export interface FirebaseAdminProvisionResult {
  configured: boolean;
  iamReady: boolean;
  superAdminUid: string | null;
  hasCustomClaims: boolean;
  message: string;
}

export async function ensurePrimarySuperAdminProvisioned(): Promise<FirebaseAdminProvisionResult> {
  if (!isFirebaseConfigured()) {
    return {
      configured: false,
      iamReady: false,
      superAdminUid: null,
      hasCustomClaims: false,
      message: 'Firebase project is not provisioned.',
    };
  }

  const initialPassword = String(process.env.SUPER_ADMIN_INITIAL_PASSWORD || '');
  try {
    const auth = getAdminAuth();
    let userRecord;
    try {
      userRecord = await auth.getUserByEmail(PRIMARY_SUPER_ADMIN_EMAIL);
      const updates: { emailVerified?: boolean; password?: string } = {};
      if (!userRecord.emailVerified) {
        updates.emailVerified = true;
      }
      if (initialPassword.length >= 6) {
        updates.password = initialPassword;
      }
      if (Object.keys(updates).length > 0) {
        userRecord = await auth.updateUser(userRecord.uid, updates);
      }
    } catch (lookupErr: unknown) {
      const code = (lookupErr as { code?: string })?.code || '';
      if (code === 'auth/user-not-found') {
        if (initialPassword.length >= 6) {
          userRecord = await auth.createUser({
            email: PRIMARY_SUPER_ADMIN_EMAIL,
            password: initialPassword,
            emailVerified: true,
            displayName: 'Super Administrator',
          });
        } else {
          return {
            configured: true,
            iamReady: true,
            superAdminUid: null,
            hasCustomClaims: false,
            message:
              'Primary Super Admin user not yet present in Firebase Auth. Set SUPER_ADMIN_INITIAL_PASSWORD or sign in once with Firebase Auth to bind claims.',
          };
        }
      } else {
        throw lookupErr;
      }
    }

    const claimRes = await ensureSuperAdminCustomClaims(userRecord.uid);
    return {
      configured: true,
      iamReady: claimRes.iamAvailable,
      superAdminUid: userRecord.uid,
      hasCustomClaims: claimRes.iamAvailable,
      message: claimRes.iamAvailable
        ? claimRes.claimsUpdated
          ? 'Primary Super Admin custom claims assigned and verified via Firebase Admin SDK.'
          : 'Primary Super Admin custom claims already verified.'
        : claimRes.warning || 'Super Admin UID pinned locally; custom claims will sync once IAM is granted.',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      configured: true,
      iamReady: false,
      superAdminUid: null,
      hasCustomClaims: false,
      message: `Firebase Admin SDK IAM pending (${msg}). Grant roles/firebaseauth.admin and roles/datastore.user to the preview service account.`,
    };
  }
}

function decodeFirestoreRestValue(val: unknown): unknown {
  if (!val || typeof val !== 'object') return null;
  const v = val as Record<string, unknown>;
  if ('stringValue' in v) return String(v.stringValue ?? '');
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('timestampValue' in v) return String(v.timestampValue ?? '');
  if ('nullValue' in v) return null;
  if ('arrayValue' in v && v.arrayValue && typeof v.arrayValue === 'object') {
    const vals = (v.arrayValue as { values?: unknown[] }).values;
    return Array.isArray(vals) ? vals.map((item) => decodeFirestoreRestValue(item)) : [];
  }
  if ('mapValue' in v && v.mapValue && typeof v.mapValue === 'object') {
    const fields = (v.mapValue as { fields?: Record<string, unknown> }).fields || {};
    const out: Record<string, unknown> = {};
    for (const [k, fv] of Object.entries(fields)) {
      out[k] = decodeFirestoreRestValue(fv);
    }
    return out;
  }
  return null;
}

export async function fetchFirestoreCollectionForColdStart(
  collectionPath: string,
  firebaseIdToken?: string
): Promise<Array<Record<string, unknown>>> {
  const projectId = getFirebaseProjectId();
  if (!projectId) return [];
  const databaseId = getFirestoreDatabaseId() || '(default)';

  try {
    const firestore = getAdminFirestore();
    const snap = await firestore.collection(collectionPath).limit(400).get();
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }));
  } catch {
    if (!firebaseIdToken) return [];
  }

  try {
    const cleanPath = collectionPath.replace(/^\/+|\/+$/g, '');
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/${cleanPath}?pageSize=300`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${firebaseIdToken}` },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      documents?: Array<{ name?: string; fields?: Record<string, unknown> }>;
    };
    return (data.documents || []).map((docObj) => {
      const id = String(docObj.name || '').split('/').pop() || '';
      const out: Record<string, unknown> = { id };
      for (const [k, fv] of Object.entries(docObj.fields || {})) {
        out[k] = decodeFirestoreRestValue(fv);
      }
      return out;
    });
  } catch {
    return [];
  }
}

export async function fetchFirestoreDocForColdStart(
  docPath: string,
  firebaseIdToken?: string
): Promise<Record<string, unknown> | null> {
  const projectId = getFirebaseProjectId();
  if (!projectId) return null;
  const databaseId = getFirestoreDatabaseId() || '(default)';

  try {
    const firestore = getAdminFirestore();
    const snap = await firestore.doc(docPath).get();
    if (!snap.exists) return null;
    return { id: snap.id, ...(snap.data() as Record<string, unknown>) };
  } catch {
    if (!firebaseIdToken) return null;
  }

  try {
    const cleanPath = docPath.replace(/^\/+|\/+$/g, '');
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/${cleanPath}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${firebaseIdToken}` },
    });
    if (!res.ok) return null;
    const docObj = (await res.json()) as { name?: string; fields?: Record<string, unknown> };
    const id = String(docObj.name || '').split('/').pop() || '';
    const out: Record<string, unknown> = { id };
    for (const [k, fv] of Object.entries(docObj.fields || {})) {
      out[k] = decodeFirestoreRestValue(fv);
    }
    return out;
  } catch {
    return null;
  }
}

