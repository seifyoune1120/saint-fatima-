import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';

const PRIMARY_SUPER_ADMIN_EMAIL = 'seifyounes775@gmail.com';
const FIRESTORE_DATABASE_ID = 'ai-studio-year10class10dsa-0ae1a218-d951-4c04-865a-da1b3a6f21fa';

const app = initializeApp();
const adminAuth = getAuth(app);
const adminDb = getFirestore(app, FIRESTORE_DATABASE_ID);

/**
 * Ensures the designated Primary Super Administrator account receives
 * verified custom claims { role: 'super_admin', super_admin: true } and
 * binds /config/super_admin without creating duplicate accounts.
 */
export const syncSuperAdminClaims = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Authentication is required.');
  }

  const callerEmail = String(request.auth.token.email || '').trim().toLowerCase();
  const hasSuperClaim =
    request.auth.token.role === 'super_admin' && request.auth.token.super_admin === true;

  if (callerEmail !== PRIMARY_SUPER_ADMIN_EMAIL || (!request.auth.token.email_verified && !hasSuperClaim)) {
    throw new HttpsError('permission-denied', 'Only the designated Primary Super Administrator can invoke this operation.');
  }

  const cfgRef = adminDb.doc('config/super_admin');
  const cfgSnap = await cfgRef.get();
  if (cfgSnap.exists && cfgSnap.data()?.uid !== request.auth.uid) {
    throw new HttpsError('permission-denied', 'Primary Super Admin UID binding mismatch.');
  }

  const userRecord = await adminAuth.getUser(request.auth.uid);
  if (!userRecord.emailVerified) {
    await adminAuth.updateUser(userRecord.uid, { emailVerified: true });
  }
  await adminAuth.setCustomUserClaims(userRecord.uid, {
    ...(userRecord.customClaims || {}),
    role: 'super_admin',
    super_admin: true,
  });

  if (!cfgSnap.exists) {
    await cfgRef.set({
      uid: userRecord.uid,
      email: PRIMARY_SUPER_ADMIN_EMAIL,
      boundAt: FieldValue.serverTimestamp(),
    });
  }

  const userRef = adminDb.doc(`users/${userRecord.uid}`);
  const userSnap = await userRef.get();
  if (!userSnap.exists) {
    await userRef.set({
      uid: userRecord.uid,
      fullName: userRecord.displayName || 'Super Administrator',
      className: 'YEAR 10 – CLASS 10 D',
      studentNumber: '',
      avatarUrl: '',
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

  return { ok: true, uid: userRecord.uid, role: 'super_admin' };
});

/**
 * Exclusive Super Admin callable to promote or demote Regular Admins.
 * Enforces that students and Regular Admins cannot promote/demote anyone
 * and that the Primary Super Administrator can never be modified.
 */
export const setUserRole = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Authentication is required.');
  }

  const callerEmail = String(request.auth.token.email || '').trim().toLowerCase();
  const isSuper =
    callerEmail === PRIMARY_SUPER_ADMIN_EMAIL &&
    request.auth.token.role === 'super_admin' &&
    request.auth.token.super_admin === true;

  if (!isSuper) {
    throw new HttpsError('permission-denied', 'Only the Primary Super Administrator may assign or revoke Regular Admin roles.');
  }

  const targetUid = String(request.data?.targetUid || '').trim();
  const nextRole = request.data?.role;
  if (!targetUid || (nextRole !== 'admin' && nextRole !== 'student')) {
    throw new HttpsError('invalid-argument', 'Valid targetUid and role ("admin" or "student") are required.');
  }
  if (targetUid === request.auth.uid) {
    throw new HttpsError('permission-denied', 'The Primary Super Administrator role cannot be modified.');
  }

  const targetUser = await adminAuth.getUser(targetUid);
  if ((targetUser.email || '').toLowerCase() === PRIMARY_SUPER_ADMIN_EMAIL) {
    throw new HttpsError('permission-denied', 'The Primary Super Administrator account cannot be modified.');
  }

  await adminAuth.setCustomUserClaims(targetUid, {
    ...(targetUser.customClaims || {}),
    role: nextRole,
    super_admin: false,
  });

  const adminRef = adminDb.doc(`admins/${targetUid}`);
  if (nextRole === 'admin') {
    await adminRef.set(
      {
        uid: targetUid,
        email: (targetUser.email || '').toLowerCase().slice(0, 160),
        role: 'admin',
        assignedByUid: request.auth.uid,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  } else {
    await adminRef.delete().catch(() => {});
  }

  const userRef = adminDb.doc(`users/${targetUid}`);
  const userSnap = await userRef.get();
  if (userSnap.exists) {
    await userRef.update({
      role: nextRole,
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  const logId = `cf_${Date.now()}_${targetUid.slice(0, 12)}`;
  await adminDb.doc(`moderationAuditLogs/${logId}`).set({
    logId,
    adminUid: request.auth.uid,
    adminRole: 'super_admin',
    actionType: nextRole === 'admin' ? 'promote_regular_admin' : 'demote_regular_admin',
    targetType: 'user',
    targetId: targetUid,
    affectedUserUid: targetUid,
    reason: `Role updated to ${nextRole} via Cloud Function`,
    moderationCaseId: '',
    createdAt: FieldValue.serverTimestamp(),
  });

  return { ok: true, targetUid, role: nextRole };
});

/**
 * Backend Firestore trigger guaranteeing newly created user profiles
 * always receive the student role unless bound to the Primary Super Admin UID.
 */
export const enforceDefaultStudentRole = onDocumentCreated(
  { document: 'users/{userId}', database: FIRESTORE_DATABASE_ID },
  async (event) => {
    const snap = event.data;
    if (!snap) return;

    const uid = event.params.userId;
    const data = snap.data();
    const userRecord = await adminAuth.getUser(uid).catch(() => null);
    const email = (userRecord?.email || '').toLowerCase();

    if (email === PRIMARY_SUPER_ADMIN_EMAIL) {
      const cfgSnap = await adminDb.doc('config/super_admin').get();
      if (!cfgSnap.exists || cfgSnap.data()?.uid === uid) {
        await adminAuth.setCustomUserClaims(uid, {
          ...(userRecord?.customClaims || {}),
          role: 'super_admin',
          super_admin: true,
        });
        if (data.role !== 'super_admin') {
          await snap.ref.update({ role: 'super_admin', updatedAt: FieldValue.serverTimestamp() });
        }
        return;
      }
    }

    if (userRecord) {
      await adminAuth.setCustomUserClaims(uid, {
        ...(userRecord.customClaims || {}),
        role: 'student',
        super_admin: false,
      });
    }
    if (data.role !== 'student') {
      await snap.ref.update({ role: 'student', updatedAt: FieldValue.serverTimestamp() });
    }
  }
);
