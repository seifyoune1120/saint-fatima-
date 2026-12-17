import 'dotenv/config';
import { initDatabase } from './db.ts';
import {
  ensurePrimarySuperAdminProvisioned,
  getFirebaseProjectId,
  getFirestoreDatabaseId,
  PRIMARY_SUPER_ADMIN_EMAIL,
} from './firebaseAdmin.ts';

async function main() {
  initDatabase();
  const projectId = getFirebaseProjectId();
  const dbId = getFirestoreDatabaseId();
  console.log('[SetupSuperAdmin] Firebase Project:', projectId || 'NOT_CONFIGURED');
  console.log('[SetupSuperAdmin] Firestore DB:', dbId || '(default)');
  console.log('[SetupSuperAdmin] Designated Primary Super Admin:', PRIMARY_SUPER_ADMIN_EMAIL);

  const result = await ensurePrimarySuperAdminProvisioned();
  console.log('[SetupSuperAdmin] Status:', {
    configured: result.configured,
    iamReady: result.iamReady,
    superAdminBound: Boolean(result.superAdminUid),
    hasCustomClaims: result.hasCustomClaims,
    message: result.message,
  });

  if (!result.iamReady) {
    process.exitCode = 1;
  }
}

void main();
