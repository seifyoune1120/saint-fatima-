import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  fetchSignInMethodsForEmail,
  getAuth,
  GoogleAuthProvider,
  linkWithCredential,
  linkWithPopup,
  OAuthProvider,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  type AuthCredential,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';
import type { UserProfile } from '../types';

export const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);
export const firebaseProjectInfo = {
  projectId: firebaseConfig.projectId,
  authDomain: firebaseConfig.authDomain,
  storageBucket: firebaseConfig.storageBucket,
};

export function formatFirebaseAuthClientError(err: unknown, fallbackMessage = 'Firebase Authentication failed.'): string {
  const code = String((err as { code?: unknown })?.code || '').trim();
  const category = String((err as { category?: unknown })?.category || '').trim();
  const rawMsg = err instanceof Error ? err.message : String(err || '');

  if (code === 'auth/operation-not-allowed') {
    return `This sign-in provider is not yet enabled in Firebase project ${firebaseConfig.projectId}. Configure Apple Sign-In in Firebase Console → Authentication → Sign-in method (and Apple Developer) or set server APPLE_* secrets.`;
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return 'An account already exists with this verified email under a different sign-in method. Confirm your existing sign-in method to link Apple without losing data.';
  }
  if (code === 'auth/credential-already-in-use' || code === 'auth/provider-already-linked') {
    return 'This Apple credential is already linked to an existing account.';
  }
  if (code === 'auth/wrong-password' || code === 'auth/invalid-credential' || code === 'auth/invalid-login-credentials') {
    return `Incorrect email or password. Please check your credentials and try again. [${code}]`;
  }
  if (code === 'auth/user-not-found') {
    return `No account found with this email address in Firebase Authentication. [${code}]`;
  }
  if (code === 'auth/user-disabled') {
    return `This Firebase account is currently disabled. [${code}]`;
  }
  if (code === 'auth/too-many-requests') {
    return `Too many sign-in attempts. Please wait a minute and try again. [${code}]`;
  }
  if (code === 'auth/popup-blocked') {
    return `Sign-in popup was blocked by your browser. Allow popups for this site and try again. [${code}]`;
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request' || code === 'user_cancelled_authorize') {
    return 'Apple/Google sign-in was cancelled before authentication finished.';
  }
  if (code === 'auth/unauthorized-domain') {
    return `This domain is not authorized in Firebase Authentication for project ${firebaseConfig.projectId}. Add it under Authorized domains in Firebase Console. [${code}]`;
  }
  if (code === 'auth/network-request-failed') {
    return `Network error contacting authentication servers. Check your connection and retry. [${code}]`;
  }
  if (code === 'auth/id-token-expired' || code === 'token_expired') {
    return `Your authentication session token expired. Please try signing in again. [${category || code}]`;
  }
  if (category && rawMsg) {
    return `${rawMsg} [${category}]`;
  }
  if (code && rawMsg && !rawMsg.includes(code)) {
    return `${rawMsg} [${code}]`;
  }
  return rawMsg || fallbackMessage;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export class AppleCredentialConflictError extends Error {
  email: string;
  existingMethods: string[];
  pendingCredential: AuthCredential | null;

  constructor(message: string, email: string, existingMethods: string[], pendingCredential: AuthCredential | null) {
    super(message);
    this.name = 'AppleCredentialConflictError';
    this.email = email;
    this.existingMethods = existingMethods;
    this.pendingCredential = pendingCredential;
  }
}

function buildAppleOAuthProvider(): OAuthProvider {
  const provider = new OAuthProvider('apple.com');
  provider.addScope('email');
  provider.addScope('name');
  return provider;
}

export async function signInWithGooglePopup(): Promise<{ idToken: string; firebaseUser: FirebaseUser }> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const credential = await signInWithPopup(auth, provider);
  const idToken = await credential.user.getIdToken(true);
  return { idToken, firebaseUser: credential.user };
}

export async function signInWithApplePopup(): Promise<{ idToken: string; firebaseUser: FirebaseUser }> {
  const provider = buildAppleOAuthProvider();
  try {
    const credential = await signInWithPopup(auth, provider);
    const idToken = await credential.user.getIdToken(true);
    return { idToken, firebaseUser: credential.user };
  } catch (err) {
    const code = String((err as { code?: unknown })?.code || '').trim();
    if (code === 'auth/account-exists-with-different-credential') {
      const pendingCredential = OAuthProvider.credentialFromError(err as never);
      const email = String((err as { customData?: { email?: string } })?.customData?.email || '')
        .trim()
        .toLowerCase();
      const existingMethods = email ? await fetchSignInMethodsForEmail(auth, email).catch(() => []) : [];
      throw new AppleCredentialConflictError(
        'An account with this verified email already exists using another sign-in method.',
        email,
        existingMethods,
        pendingCredential
      );
    }
    throw err;
  }
}

export async function completeCredentialLinkWithGoogle(
  pendingCredential: AuthCredential
): Promise<{ idToken: string; firebaseUser: FirebaseUser }> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const googleResult = await signInWithPopup(auth, provider);
  const linked = await linkWithCredential(googleResult.user, pendingCredential);
  const idToken = await linked.user.getIdToken(true);
  return { idToken, firebaseUser: linked.user };
}

export async function completeCredentialLinkWithPassword(
  email: string,
  password: string,
  pendingCredential: AuthCredential
): Promise<{ idToken: string; firebaseUser: FirebaseUser }> {
  const pwResult = await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
  const linked = await linkWithCredential(pwResult.user, pendingCredential);
  const idToken = await linked.user.getIdToken(true);
  return { idToken, firebaseUser: linked.user };
}

export async function linkAppleToCurrentFirebaseUser(): Promise<{ idToken: string }> {
  const provider = buildAppleOAuthProvider();
  if (auth.currentUser) {
    const linked = await linkWithPopup(auth.currentUser, provider);
    const idToken = await linked.user.getIdToken(true);
    return { idToken };
  }
  const signedIn = await signInWithPopup(auth, provider);
  const idToken = await signedIn.user.getIdToken(true);
  return { idToken };
}

export function signInWithDirectApplePopup(): Promise<{ handoffToken: string }> {
  return new Promise((resolve, reject) => {
    const width = 520;
    const height = 660;
    const left = Math.max(0, Math.round((window.screen.width - width) / 2));
    const top = Math.max(0, Math.round((window.screen.height - height) / 2));
    const popup = window.open(
      '/api/auth/apple/start',
      'sfis-apple-signin',
      `width=${width},height=${height},left=${left},top=${top},popup=yes`
    );
    if (!popup) {
      reject(Object.assign(new Error('Sign-in popup was blocked by your browser.'), { code: 'auth/popup-blocked' }));
      return;
    }

    let settled = false;
    const cleanup = () => {
      window.removeEventListener('message', onMessage);
      window.clearInterval(closedTimer);
    };

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!event.data || event.data.type !== 'sfis-apple-oauth') return;
      settled = true;
      cleanup();
      const payload = event.data.payload || {};
      if (payload.handoffToken) {
        resolve({ handoffToken: String(payload.handoffToken) });
      } else {
        reject(
          Object.assign(new Error(String(payload.error || 'Apple Sign-In did not complete.')), {
            code: payload.code || 'apple_oauth_error',
          })
        );
      }
    };

    window.addEventListener('message', onMessage);
    const closedTimer = window.setInterval(() => {
      if (popup.closed && !settled) {
        settled = true;
        cleanup();
        reject(
          Object.assign(new Error('Apple Sign-In window was closed before authentication finished.'), {
            code: 'auth/popup-closed-by-user',
          })
        );
      }
    }, 350);
  });
}

export async function signInWithFirebaseEmailPassword(
  email: string,
  password: string
): Promise<{ idToken: string; firebaseUser: FirebaseUser }> {
  const credential = await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
  const idToken = await credential.user.getIdToken(true);
  return { idToken, firebaseUser: credential.user };
}

export async function registerWithFirebaseEmailPassword(
  email: string,
  password: string
): Promise<{ idToken: string; firebaseUser: FirebaseUser }> {
  const credential = await createUserWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
  await sendEmailVerification(credential.user).catch(() => {});
  const idToken = await credential.user.getIdToken(true);
  return { idToken, firebaseUser: credential.user };
}

export async function forceRefreshFirebaseIdToken(): Promise<string | null> {
  if (!auth.currentUser) return null;
  try {
    return await auth.currentUser.getIdToken(true);
  } catch {
    return null;
  }
}

export async function signOutFirebase(): Promise<void> {
  if (auth.currentUser) {
    await firebaseSignOut(auth);
  }
}

export async function getActiveFirebaseIdToken(): Promise<string | null> {
  if (!auth.currentUser) return null;
  try {
    return await auth.currentUser.getIdToken();
  } catch {
    return null;
  }
}

/**
 * Synchronizes a verified Firebase-authenticated user's non-PII profile,
 * isolated PII doc, and (for the designated Primary Super Admin) /config/super_admin.
 */
export async function syncSignedInProfileToFirestore(profile: UserProfile): Promise<void> {
  const current = auth.currentUser;
  if (!current || current.isAnonymous) return;

  const uid = current.uid;
  const email = (current.email || profile.email || '').toLowerCase().slice(0, 160);
  const isSuperAdmin = email === 'seifyounes775@gmail.com' && profile.role === 'super_admin';

  if (isSuperAdmin) {
    const configPath = 'config/super_admin';
    try {
      const cfgSnap = await getDoc(doc(db, 'config', 'super_admin'));
      if (!cfgSnap.exists()) {
        await setDoc(doc(db, 'config', 'super_admin'), {
          uid,
          email,
          boundAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, configPath);
    }
  }

  const userDocPath = `users/${uid}`;
  const fullName = (profile.full_name || 'Student').trim().slice(0, 100);
  const className = (profile.class_name || 'YEAR 10 – CLASS 10 D').trim().slice(0, 80);
  const studentNumber = (profile.student_number || '').trim().slice(0, 40);
  const avatarUrl = (profile.avatar_url || '').slice(0, 1000);
  const aboutMe = (profile.about_me || '').trim().slice(0, 500);
  const points = Math.max(0, Math.min(1000000, Math.floor(Number(profile.points || 0))));

  try {
    const existingSnap = await getDoc(doc(db, 'users', uid));
    if (!existingSnap.exists()) {
      await setDoc(doc(db, 'users', uid), {
        uid,
        fullName: fullName.length >= 2 ? fullName : 'Student',
        className: className.length >= 2 ? className : 'YEAR 10 – CLASS 10 D',
        studentNumber: isSuperAdmin ? studentNumber : '',
        avatarUrl,
        aboutMe,
        role: isSuperAdmin ? 'super_admin' : 'student',
        points: isSuperAdmin ? points : 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'users', uid), {
        fullName: fullName.length >= 2 ? fullName : 'Student',
        className: className.length >= 2 ? className : 'YEAR 10 – CLASS 10 D',
        avatarUrl,
        aboutMe,
        ...(isSuperAdmin
          ? {
              studentNumber,
              role: 'super_admin',
              points,
            }
          : {}),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userDocPath);
  }

  const privatePath = `users/${uid}/private/info`;
  const privatePayload = {
    uid,
    email,
    phone: (profile.phone || '').slice(0, 24),
    dateOfBirth: (profile.date_of_birth || '').slice(0, 10),
    birthdayVisibility: profile.birthday_visibility || 'month_day_only',
    themePreference: profile.theme_preference === 'dark' ? 'dark' : 'light',
    emailNotifications: profile.email_notifications !== 0,
    whatsappNotifications: profile.whatsapp_notifications === 1,
    whatsappConsent: profile.whatsapp_consent === 1,
    ...(typeof profile.birthday_celebrated_year === 'number' && profile.birthday_celebrated_year > 2000
      ? { birthdayCelebratedYear: Math.floor(profile.birthday_celebrated_year) }
      : {}),
    updatedAt: serverTimestamp(),
  };

  try {
    const privSnap = await getDoc(doc(db, 'users', uid, 'private', 'info'));
    if (!privSnap.exists()) {
      await setDoc(doc(db, 'users', uid, 'private', 'info'), privatePayload);
    } else {
      await updateDoc(doc(db, 'users', uid, 'private', 'info'), {
        email: privatePayload.email,
        phone: privatePayload.phone,
        dateOfBirth: privatePayload.dateOfBirth,
        birthdayVisibility: privatePayload.birthdayVisibility,
        themePreference: privatePayload.themePreference,
        emailNotifications: privatePayload.emailNotifications,
        whatsappNotifications: privatePayload.whatsappNotifications,
        whatsappConsent: privatePayload.whatsappConsent,
        ...(typeof privatePayload.birthdayCelebratedYear === 'number'
          ? { birthdayCelebratedYear: privatePayload.birthdayCelebratedYear }
          : {}),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, privatePath);
  }
}

export async function syncAdminRegistryInFirestore(
  targetFirebaseUid: string | null | undefined,
  targetEmail: string,
  nextRole: 'admin' | 'student'
): Promise<void> {
  const current = auth.currentUser;
  if (!current || current.isAnonymous || !targetFirebaseUid) return;

  const adminPath = `admins/${targetFirebaseUid}`;
  try {
    if (nextRole === 'admin') {
      const existing = await getDoc(doc(db, 'admins', targetFirebaseUid));
      if (!existing.exists()) {
        await setDoc(doc(db, 'admins', targetFirebaseUid), {
          uid: targetFirebaseUid,
          email: targetEmail.toLowerCase().slice(0, 160),
          role: 'admin',
          assignedByUid: current.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(doc(db, 'admins', targetFirebaseUid), {
          email: targetEmail.toLowerCase().slice(0, 160),
          role: 'admin',
          assignedByUid: current.uid,
          updatedAt: serverTimestamp(),
        });
      }
    } else {
      await deleteDoc(doc(db, 'admins', targetFirebaseUid));
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, adminPath);
  }
}

export async function syncCommunitySettingsToFirestore(settings: {
  community_privacy_notice: string;
  community_direct_messaging_enabled: boolean;
  community_group_creation_enabled: boolean;
  community_file_sharing_enabled: boolean;
  community_regular_admin_can_restrict: boolean;
  community_regular_admin_can_manage_groups: boolean;
}): Promise<void> {
  const current = auth.currentUser;
  if (!current || current.isAnonymous) return;

  const configPath = 'config/community';
  try {
    await setDoc(doc(db, 'config', 'community'), {
      privacyNotice: settings.community_privacy_notice.slice(0, 600),
      directMessagingEnabled: Boolean(settings.community_direct_messaging_enabled),
      groupCreationEnabled: Boolean(settings.community_group_creation_enabled),
      fileSharingEnabled: Boolean(settings.community_file_sharing_enabled),
      regularAdminCanRestrict: Boolean(settings.community_regular_admin_can_restrict),
      regularAdminCanManageGroups: Boolean(settings.community_regular_admin_can_manage_groups),
      updatedByUid: current.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, configPath);
  }
}

export async function syncModerationAuditToFirestore(entry: {
  logId: string;
  adminRole: 'super_admin' | 'admin';
  actionType: string;
  targetType: string;
  targetId: string;
  affectedUserUid?: string;
  reason: string;
  moderationCaseId?: string;
}): Promise<void> {
  const current = auth.currentUser;
  if (!current || current.isAnonymous) return;

  const safeId = entry.logId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const logPath = `moderationAuditLogs/${safeId}`;
  try {
    await setDoc(doc(db, 'moderationAuditLogs', safeId), {
      logId: safeId,
      adminUid: current.uid,
      adminRole: entry.adminRole,
      actionType: entry.actionType.slice(0, 80),
      targetType: entry.targetType.slice(0, 40),
      targetId: entry.targetId.slice(0, 128),
      affectedUserUid: (entry.affectedUserUid || '').slice(0, 128),
      reason: (entry.reason && entry.reason.trim().length >= 2 ? entry.reason.trim() : 'Moderation action recorded').slice(0, 500),
      moderationCaseId: (entry.moderationCaseId || '').slice(0, 128),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, logPath);
  }
}

