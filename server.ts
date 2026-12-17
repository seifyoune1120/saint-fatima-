import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import nodemailer from 'nodemailer';
import { PDFParse } from 'pdf-parse';
import { WebSocketServer, WebSocket } from 'ws';
import {
  clearSessionCookie,
  createSession,
  deleteSession,
  getPinnedSuperAdminUid,
  getUserFromBearerToken,
  hashPassword,
  hashToken,
  isAdminRoleUser,
  isSafeStoredFileUrl,
  isVerifiedSuperAdminUser,
  parseSessionCookies,
  PRIMARY_SUPER_ADMIN_EMAIL,
  requireAdmin,
  requireAuth,
  requireSuperAdmin,
  sanitizePublicStudent,
  SESSION_COOKIE_NAME,
  setSessionCookie,
  toSafeAuthUser,
  verifyPassword,
  type AuthUser,
  type AuthedRequest,
} from './server/auth.ts';
import {
  classifyFirebaseAuthError,
  createOrSyncFirebaseRegularAdmin,
  ensurePrimarySuperAdminProvisioned,
  ensureStudentCustomClaims,
  ensureSuperAdminCustomClaims,
  fetchFirestoreCollectionForColdStart,
  fetchFirestoreDocForColdStart,
  getFirebaseProjectId,
  getFirebaseProviderStatus,
  isFirebaseConfigured,
  lookupFirestoreUserAuthority,
  setFirebaseUserRoleClaims,
  verifyFirebaseIdToken,
} from './server/firebaseAdmin.ts';
import {
  generateAppleClientSecret,
  getAppleConfigurationDiagnostics,
  getAppleServerConfig,
  isDirectAppleOAuthConfigured,
  signAppleOAuthToken,
  verifyAppleIdentityToken,
  verifyAppleOAuthToken,
} from './server/appleAuth.ts';
import {
  getEnrolledPasskeyCount,
  issueWebAuthnChallenge,
  listUserWebAuthnCredentials,
  resolveRequestRpAndOrigin,
  verifyAndStorePasskeyRegistration,
  verifyPasskeyAssertion,
} from './server/webauthn.ts';
import {
  calculateAgeFromDob,
  db,
  getCairoMonthDay,
  initDatabase,
  logAdminAudit,
  UPLOADS_DIR,
} from './server/db.ts';
import { validateAndNormalizeEgyptianPhone } from './src/lib/phone.ts';
import { runStudyAssistantQuery, type AiStudyMode } from './server/gemini.ts';
import {
  applyManualPointsAdjustment,
  awardManualBadges,
  awardPoints,
  BADGE_CATALOG,
  getAllBadgesCatalog,
  getUserStatsForBadges,
  resetStudentPointsPermanent,
  revokePoints,
  revokeStudentBadge,
  type BadgeCategory,
  type BadgeRarity,
} from './server/gamification.ts';
import {
  broadcastNotificationToClass,
  dispatchNotificationToUser,
  getExternalChannelStatus,
  registerNotificationPush,
} from './server/notifications.ts';
import {
  getCommunitySettings,
  getDeterministicConversationId,
  getUserCommunityAccess,
  logModerationAudit,
  notifySuperAdminsOfEscalation,
} from './server/moderation.ts';
import {
  canUserAccessGroup,
  getSingleCommunityMessage,
  GIRLS_COMMUNITY_GROUP_ID,
  MAIN_COMMUNITY_GROUP_ID,
  registerClassCommunityRoutes,
} from './server/classCommunity.ts';
import { runScheduledChecks, startBackendScheduler } from './server/scheduler.ts';

initDatabase();
void ensurePrimarySuperAdminProvisioned()
  .then((res) => {
    if (res.configured) {
      console.log(`[FirebaseAdmin] ${res.message}`);
    }
  })
  .catch(() => {});

function getClassSettingsPayload() {
  const rows = db.prepare('SELECT key, value FROM class_settings').all() as Array<{ key: string; value: string }>;
  const map: Record<string, string> = {};
  for (const r of rows) {
    map[r.key] = r.value;
  }
  return {
    final_exam_target_iso: map.final_exam_target_iso || '',
    final_exam_label: map.final_exam_label || 'Final IGCSE May/June 2027 Examinations',
    final_exam_zero_message:
      map.final_exam_zero_message ||
      'The May/June 2027 IGCSE Examination session has officially begun! Stay calm and give your best, Year 10!',
    class_year_group: map.class_year_group || 'Year 10',
    class_programme: map.class_programme || 'IGCSE',
    class_session: map.class_session || 'May/June 2027',
    class_country: map.class_country || 'Egypt',
  };
}

export type GlobalThemeMode = 'classic' | 'christmas' | 'ramadan' | 'birthday';

function getGlobalThemePayload() {
  const rows = db
    .prepare(
      "SELECT key, value, updated_by, updated_at FROM class_settings WHERE key IN ('global_theme', 'birthday_system_enabled', 'birthday_celebration_headline', 'birthday_celebration_message')"
    )
    .all() as Array<{ key: string; value: string; updated_by?: string; updated_at?: string }>;
  const map: Record<string, string> = {};
  let latestUpdatedAt = '';
  let latestUpdatedBy = '';
  for (const r of rows) {
    map[r.key] = r.value;
    if (r.updated_at && r.updated_at > latestUpdatedAt) {
      latestUpdatedAt = r.updated_at;
      latestUpdatedBy = r.updated_by || '';
    }
  }
  const rawTheme = String(map.global_theme || 'classic').trim().toLowerCase();
  const active_theme: GlobalThemeMode =
    rawTheme === 'christmas' || rawTheme === 'ramadan' || rawTheme === 'birthday' ? rawTheme : 'classic';
  return {
    active_theme,
    birthday_system_enabled: map.birthday_system_enabled !== 'false',
    birthday_celebration_headline:
      map.birthday_celebration_headline || 'Happy Birthday from Class 10 D!',
    birthday_celebration_message:
      map.birthday_celebration_message ||
      'Wishing you an unforgettable birthday filled with joy, confidence, and a brilliant IGCSE year ahead!',
    updated_at: latestUpdatedAt || new Date().toISOString(),
    updated_by: latestUpdatedBy || undefined,
  };
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: false, limit: '256kb' }));

// Allowed uploaded file extensions
const ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.txt',
  '.md',
  '.doc',
  '.docx',
  '.ppt',
  '.pptx',
  '.xls',
  '.xlsx',
]);

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '.bin';
      cb(null, `${crypto.randomUUID()}${safeExt}`);
    },
  }),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      cb(new Error('Unsupported file type. Allowed: PDF, images, TXT, MD, Word, PowerPoint, Excel.'));
      return;
    }
    cb(null, true);
  },
});

async function extractTextFromFile(filePath: string, ext: string): Promise<string> {
  try {
    if (ext === '.txt' || ext === '.md') {
      return fs.readFileSync(filePath, 'utf8').slice(0, 25000);
    }
    if (ext === '.pdf') {
      const buf = fs.readFileSync(filePath);
      const parser = new PDFParse({ data: buf });
      try {
        const res = await parser.getText();
        return (res.text || '').slice(0, 25000);
      } finally {
        await parser.destroy();
      }
    }
  } catch (err) {
    console.error('Text extraction error:', err);
  }
  return '';
}

// WebSocket setup (real-time notifications, study group chat, sessions, whiteboard & WebRTC signaling)
interface WsCallParticipant {
  userId: string;
  fullName: string;
  avatarUrl: string;
  role: AuthUser['role'];
  audioMuted: boolean;
  videoOff: boolean;
  screenSharing: boolean;
  joinedAt: string;
}

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });
const wsClients = new Map<WebSocket, { userId: string; callGroupIds: Set<string> }>();
const groupCallRooms = new Map<string, Map<string, WsCallParticipant>>();

function getActiveCallPeers(groupId: string): WsCallParticipant[] {
  const room = groupCallRooms.get(groupId);
  if (!room) return [];
  return Array.from(room.values());
}

function isActiveGroupModerator(groupId: string, userId: string): boolean {
  return Boolean(
    db
      .prepare("SELECT 1 FROM super_admin_group_moderator_logs WHERE group_id = ? AND super_admin_id = ? AND status = 'active' LIMIT 1")
      .get(groupId, userId)
  );
}

function canUserCollaborateInGroup(groupId: string, user: AuthUser): boolean {
  const group = db.prepare('SELECT id, is_archived FROM study_groups WHERE id = ?').get(groupId) as
    | { id: string; is_archived?: number }
    | undefined;
  if (!group) return false;
  const isSuper = isVerifiedSuperAdminUser(user);
  if (group.is_archived && !isSuper) return false;
  if (isSuper && isActiveGroupModerator(groupId, user.id)) return true;
  return Boolean(
    db.prepare('SELECT 1 FROM study_group_members WHERE group_id = ? AND user_id = ?').get(groupId, user.id)
  );
}

function pushToUserWs(userId: string, payload: unknown) {
  const msg = JSON.stringify(payload);
  for (const [client, meta] of wsClients.entries()) {
    if (meta.userId === userId && client.readyState === WebSocket.OPEN) {
      client.send(msg);
    }
  }
}

function broadcastToAllWs(payload: unknown) {
  const msg = JSON.stringify(payload);
  for (const [client] of wsClients.entries()) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(msg);
    }
  }
}

function getOnlineCommunityUserIds(): string[] {
  const set = new Set<string>();
  for (const [client, meta] of wsClients.entries()) {
    if (client.readyState === WebSocket.OPEN) {
      set.add(meta.userId);
    }
  }
  return Array.from(set);
}

function broadcastCommunityWs(payload: unknown, excludeUserId?: string) {
  const p = payload as { groupId?: string; event?: string } | null;
  const isGirlsPrivateEvent =
    p?.groupId === GIRLS_COMMUNITY_GROUP_ID && p?.event !== 'community:members-updated';
  let allowedGirlsUsers: Set<string> | null = null;
  if (isGirlsPrivateEvent) {
    const memberRows = db
      .prepare('SELECT user_id FROM class_community_group_members WHERE group_id = ?')
      .all(GIRLS_COMMUNITY_GROUP_ID) as Array<{ user_id: string }>;
    const superRows = db
      .prepare("SELECT id FROM users WHERE role = 'super_admin' AND COALESCE(is_deleted, 0) = 0")
      .all() as Array<{ id: string }>;
    allowedGirlsUsers = new Set([...memberRows.map((r) => r.user_id), ...superRows.map((r) => r.id)]);
  }
  const msg = JSON.stringify(payload);
  for (const [client, meta] of wsClients.entries()) {
    if (client.readyState !== WebSocket.OPEN) continue;
    if (excludeUserId && meta.userId === excludeUserId) continue;
    if (allowedGirlsUsers && !allowedGirlsUsers.has(meta.userId)) continue;
    client.send(msg);
  }
}

function broadcastToGroupWs(groupId: string, payload: unknown, excludeBlockedForUser?: string, excludeUserId?: string) {
  const members = db.prepare('SELECT user_id FROM study_group_members WHERE group_id = ?').all(groupId) as Array<{
    user_id: string;
  }>;
  const activeModerators = db
    .prepare("SELECT super_admin_id as user_id FROM super_admin_group_moderator_logs WHERE group_id = ? AND status = 'active'")
    .all(groupId) as Array<{ user_id: string }>;
  const memberSet = new Set([...members.map((m) => m.user_id), ...activeModerators.map((m) => m.user_id)]);
  const msg = JSON.stringify(payload);

  for (const [client, meta] of wsClients.entries()) {
    if (!memberSet.has(meta.userId) || client.readyState !== WebSocket.OPEN) continue;
    if (excludeUserId && meta.userId === excludeUserId) continue;
    if (excludeBlockedForUser) {
      const blocked = db.prepare(
        'SELECT 1 FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?'
      ).get(meta.userId, excludeBlockedForUser);
      if (blocked) continue;
    }
    client.send(msg);
  }
}

function removeUserFromCallRoom(groupId: string, userId: string, socketToSkip?: WebSocket) {
  // Keep user in call if another tab belonging to the same user is still in this call room
  for (const [client, meta] of wsClients.entries()) {
    if (client !== socketToSkip && meta.userId === userId && meta.callGroupIds.has(groupId) && client.readyState === WebSocket.OPEN) {
      return;
    }
  }
  const room = groupCallRooms.get(groupId);
  if (!room || !room.has(userId)) return;
  room.delete(userId);
  if (room.size === 0) {
    groupCallRooms.delete(groupId);
  }
  const peers = getActiveCallPeers(groupId);
  broadcastToGroupWs(groupId, { event: 'rtc:peer-left', groupId, userId });
  broadcastToGroupWs(groupId, { event: 'group:call-status', groupId, peers });
}

registerNotificationPush(pushToUserWs);

server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
  if (url.pathname !== '/ws') {
    return;
  }
  const cookies = parseSessionCookies(request.headers.cookie);
  const token = url.searchParams.get('token') || cookies[SESSION_COOKIE_NAME] || '';
  const resolved = token ? getUserFromBearerToken(token) : null;
  if (!resolved) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
    return;
  }
  wss.handleUpgrade(request, socket, head, (ws) => {
    const meta = { userId: resolved.user.id, callGroupIds: new Set<string>() };
    wsClients.set(ws, meta);
    broadcastCommunityWs({
      event: 'community:presence',
      groupId: MAIN_COMMUNITY_GROUP_ID,
      onlineUserIds: getOnlineCommunityUserIds(),
    });

    ws.on('message', (rawData) => {
      try {
        const msg = JSON.parse(String(rawData || '{}')) as Record<string, unknown>;
        const eventName = typeof msg.event === 'string' ? msg.event : '';
        const groupId = typeof msg.groupId === 'string' ? msg.groupId.trim() : '';
        if (!eventName) return;

        const currentRow = db.prepare('SELECT * FROM users WHERE id = ?').get(meta.userId) as
          | (AuthUser & { password_hash?: string })
          | undefined;
        if (!currentRow) return;
        const currentUser = toSafeAuthUser(currentRow);

        if (eventName === 'community:typing') {
          const targetGroup =
            groupId === GIRLS_COMMUNITY_GROUP_ID ? GIRLS_COMMUNITY_GROUP_ID : MAIN_COMMUNITY_GROUP_ID;
          if (!canUserAccessGroup(currentUser, targetGroup)) return;
          broadcastCommunityWs(
            {
              event: 'community:typing',
              groupId: targetGroup,
              userId: currentUser.id,
              fullName: currentUser.full_name,
              isTyping: Boolean(msg.isTyping),
            },
            currentUser.id
          );
          return;
        }

        if (!groupId) return;

        if (eventName === 'rtc:join') {
          if (!canUserCollaborateInGroup(groupId, currentUser)) return;
          let room = groupCallRooms.get(groupId);
          if (!room) {
            room = new Map<string, WsCallParticipant>();
            groupCallRooms.set(groupId, room);
          }
          const participant: WsCallParticipant = {
            userId: currentUser.id,
            fullName: currentUser.full_name,
            avatarUrl: currentUser.avatar_url,
            role: currentUser.role,
            audioMuted: Boolean(msg.audioMuted),
            videoOff: Boolean(msg.videoOff),
            screenSharing: Boolean(msg.screenSharing),
            joinedAt: new Date().toISOString(),
          };
          const existingPeers = Array.from(room.values()).filter((p) => p.userId !== currentUser.id);
          room.set(currentUser.id, participant);
          meta.callGroupIds.add(groupId);

          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ event: 'rtc:peers', groupId, peers: existingPeers }));
          }
          broadcastToGroupWs(groupId, { event: 'rtc:peer-joined', groupId, peer: participant }, undefined, currentUser.id);
          broadcastToGroupWs(groupId, { event: 'group:call-status', groupId, peers: getActiveCallPeers(groupId) });
          return;
        }

        if (eventName === 'rtc:leave') {
          meta.callGroupIds.delete(groupId);
          removeUserFromCallRoom(groupId, currentUser.id, ws);
          return;
        }

        if (eventName === 'rtc:media-state') {
          const room = groupCallRooms.get(groupId);
          const existing = room?.get(currentUser.id);
          if (!existing) return;
          existing.audioMuted = Boolean(msg.audioMuted);
          existing.videoOff = Boolean(msg.videoOff);
          existing.screenSharing = Boolean(msg.screenSharing);
          broadcastToGroupWs(
            groupId,
            {
              event: 'rtc:media-state',
              groupId,
              userId: currentUser.id,
              audioMuted: existing.audioMuted,
              videoOff: existing.videoOff,
              screenSharing: existing.screenSharing,
            },
            undefined,
            currentUser.id
          );
          broadcastToGroupWs(groupId, { event: 'group:call-status', groupId, peers: getActiveCallPeers(groupId) });
          return;
        }

        if (eventName === 'rtc:offer' || eventName === 'rtc:answer' || eventName === 'rtc:ice-candidate') {
          const targetUserId = typeof msg.targetUserId === 'string' ? msg.targetUserId.trim() : '';
          const room = groupCallRooms.get(groupId);
          if (!targetUserId || !room || !room.has(currentUser.id) || !room.has(targetUserId)) return;
          pushToUserWs(targetUserId, {
            event: eventName,
            groupId,
            fromUserId: currentUser.id,
            sdp: msg.sdp,
            candidate: msg.candidate,
          });
          return;
        }

        if (eventName === 'whiteboard:cursor') {
          if (!canUserCollaborateInGroup(groupId, currentUser)) return;
          const x = typeof msg.x === 'number' ? Math.max(0, Math.min(1, msg.x)) : null;
          const y = typeof msg.y === 'number' ? Math.max(0, Math.min(1, msg.y)) : null;
          if (x === null || y === null) return;
          broadcastToGroupWs(
            groupId,
            {
              event: 'group:whiteboard:cursor',
              groupId,
              userId: currentUser.id,
              fullName: currentUser.full_name,
              x,
              y,
            },
            undefined,
            currentUser.id
          );
        }
      } catch {
        // ignore malformed websocket payload
      }
    });

    ws.on('close', () => {
      const joinedGroups = Array.from(meta.callGroupIds);
      wsClients.delete(ws);
      for (const gid of joinedGroups) {
        removeUserFromCallRoom(gid, meta.userId, ws);
      }
      broadcastCommunityWs({
        event: 'community:presence',
        groupId: MAIN_COMMUNITY_GROUP_ID,
        onlineUserIds: getOnlineCommunityUserIds(),
      });
    });
  });
});

// ==================== FILE ROUTES ====================
app.get('/api/files/:filename', (req, res) => {
  const safeName = path.basename(req.params.filename);
  const resolved = path.resolve(UPLOADS_DIR, safeName);
  if (resolved.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(resolved)) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(resolved);
    return;
  }
  const cloudFile = db
    .prepare(
      `SELECT download_url, storage_provider FROM uploaded_files
       WHERE storage_path = ? AND COALESCE(is_deleted, 0) = 0 LIMIT 1`
    )
    .get(safeName) as { download_url?: string; storage_provider?: string } | undefined;
  if (cloudFile?.download_url && /^https:\/\//i.test(cloudFile.download_url)) {
    res.redirect(302, cloudFile.download_url);
    return;
  }
  res.status(404).json({ error: 'File not found' });
});

app.patch('/api/uploaded-files/:id/cloud', requireAuth, (req: AuthedRequest, res) => {
  const existing = db.prepare('SELECT id, uploaded_by FROM uploaded_files WHERE id = ?').get(req.params.id) as
    | { id: string; uploaded_by: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Uploaded file record not found.' });
    return;
  }
  if (existing.uploaded_by !== req.user!.id && !isAdminRoleUser(req.user)) {
    res.status(403).json({ error: 'Not authorized to update this file record.' });
    return;
  }
  const { downloadUrl, storagePath, storageProvider } = req.body ?? {};
  const safeProvider = ['firebase_storage', 'firestore_fallback', 'server_uploads'].includes(String(storageProvider))
    ? String(storageProvider)
    : 'server_uploads';
  const safeDownloadUrl = isSafeStoredFileUrl(downloadUrl)
    ? downloadUrl.trim().slice(0, 1000)
    : undefined;
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE uploaded_files
    SET download_url = COALESCE(?, download_url),
        storage_path = COALESCE(?, storage_path),
        storage_provider = ?,
        updated_at = ?
    WHERE id = ?
  `).run(
    safeDownloadUrl || null,
    typeof storagePath === 'string' && storagePath.trim() ? storagePath.trim().slice(0, 500) : null,
    safeProvider,
    now,
    req.params.id
  );
  res.json({ ok: true });
});

app.post('/api/upload', requireAuth, upload.single('file'), async (req: AuthedRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'No file provided' });
    return;
  }
  const ext = path.extname(req.file.originalname).toLowerCase();
  const extractedText = await extractTextFromFile(req.file.path, ext);
  const fileId = `file-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const fileUrl = `/api/files/${req.file.filename}`;
  db.prepare(`
    INSERT INTO uploaded_files (
      id, file_name, mime_type, size_bytes, storage_path, download_url,
      storage_provider, extracted_text, uploaded_by, is_deleted, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'server_uploads', ?, ?, 0, ?, ?)
  `).run(
    fileId,
    req.file.originalname,
    req.file.mimetype || 'application/octet-stream',
    req.file.size,
    req.file.filename,
    fileUrl,
    extractedText,
    req.user!.id,
    now,
    now
  );
  res.json({
    fileId,
    fileName: req.file.originalname,
    storagePath: req.file.filename,
    fileUrl,
    mimeType: req.file.mimetype,
    size: req.file.size,
    extractedText,
  });
});

app.post('/api/files/restore-blob', requireAuth, (req: AuthedRequest, res) => {
  const { fileId, storagePath, base64Data } = req.body ?? {};
  const cleanFileId = String(fileId || '').trim();
  const cleanStoragePath = path.basename(String(storagePath || '').trim());
  if (!cleanFileId || !cleanStoragePath || typeof base64Data !== 'string' || base64Data.length > 750_000) {
    res.status(400).json({ error: 'Invalid file blob payload.' });
    return;
  }
  const row = db
    .prepare('SELECT id, storage_path FROM uploaded_files WHERE id = ? AND COALESCE(is_deleted, 0) = 0')
    .get(cleanFileId) as { id: string; storage_path: string } | undefined;
  if (!row || path.basename(row.storage_path) !== cleanStoragePath) {
    res.status(404).json({ error: 'File metadata not found.' });
    return;
  }
  const resolved = path.resolve(UPLOADS_DIR, cleanStoragePath);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    res.status(400).json({ error: 'Invalid file path.' });
    return;
  }
  if (!fs.existsSync(resolved)) {
    const buf = Buffer.from(base64Data, 'base64');
    fs.writeFileSync(resolved, buf);
  }
  res.json({ ok: true, fileUrl: `/api/files/${cleanStoragePath}` });
});

app.post('/api/auth/upload-avatar', upload.single('file'), (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'No image file provided' });
    return;
  }
  const ext = path.extname(req.file.originalname).toLowerCase();
  if (!['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
    fs.unlinkSync(req.file.path);
    res.status(400).json({ error: 'Profile pictures must be PNG, JPG, or WEBP.' });
    return;
  }
  res.json({ fileUrl: `/api/files/${req.file.filename}` });
});

// ==================== AUTH ROUTES ====================
app.get('/api/auth/bootstrap-status', async (req, res) => {
  const totalUsers = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  const totalAdmins = (
    db.prepare("SELECT COUNT(*) as c FROM users WHERE role IN ('admin', 'super_admin')").get() as { c: number }
  ).c;
  const channels = getExternalChannelStatus();
  const forceRefresh = req.query.refresh === '1';
  const firebaseProviders = await getFirebaseProviderStatus(forceRefresh);
  const enrolledPasskeyCount = getEnrolledPasskeyCount();
  const reqOrigin = `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
  const appleDiagnostics = getAppleConfigurationDiagnostics(reqOrigin);
  res.json({
    hasUsers: totalUsers > 0,
    hasAdmin: totalAdmins > 0,
    firebaseConfigured: isFirebaseConfigured(),
    ...channels,
    providers: {
      googleSignInEnabled: firebaseProviders.googleSignInEnabled,
      emailPasswordEnabled: firebaseProviders.emailPasswordEnabled,
      appleSignInEnabled: firebaseProviders.appleSignInEnabled,
      appleDirectOAuthEnabled: firebaseProviders.appleDirectOAuthEnabled,
      appleDiagnostics,
      passkeysEnabled: enrolledPasskeyCount > 0,
      enrolledPasskeyCount,
      localStudentEmailPasswordEnabled: true,
      projectId: firebaseProviders.projectId,
    },
  });
});

app.get('/api/auth/firebase-diagnostics', async (req, res) => {
  const forceRefresh = req.query.refresh === '1';
  const firebaseProviders = await getFirebaseProviderStatus(forceRefresh);
  const enrolledPasskeyCount = getEnrolledPasskeyCount();
  const reqOrigin = `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
  const appleDiagnostics = getAppleConfigurationDiagnostics(reqOrigin);
  res.json({
    firebaseConfigured: isFirebaseConfigured(),
    projectId: firebaseProviders.projectId || getFirebaseProjectId(),
    authDomain: firebaseProviders.authDomain,
    superAdminBound: Boolean(getPinnedSuperAdminUid()),
    providers: {
      googleSignInEnabled: firebaseProviders.googleSignInEnabled,
      emailPasswordEnabled: firebaseProviders.emailPasswordEnabled,
      appleSignInEnabled: firebaseProviders.appleSignInEnabled,
      appleDirectOAuthEnabled: firebaseProviders.appleDirectOAuthEnabled,
      appleDiagnostics,
      passkeysEnabled: enrolledPasskeyCount > 0,
      enrolledPasskeyCount,
      localStudentEmailPasswordEnabled: true,
    },
    checkedAt: firebaseProviders.checkedAt,
  });
});

app.post('/api/auth/register', async (req, res) => {
  try {
    const {
      fullName,
      email,
      password,
      dateOfBirth,
      phone,
      countryCode,
      className,
      avatarUrl,
      aboutMe,
      role: requestedRole,
      firebaseIdToken,
    } = req.body ?? {};

    if (typeof requestedRole === 'string' && requestedRole !== 'student') {
      res.status(403).json({
        error: 'New accounts automatically receive the student role. Administrator roles cannot be self-assigned.',
      });
      return;
    }

    if (!fullName || !email || !password || !dateOfBirth || !phone || !className) {
      res.status(400).json({ error: 'Please complete all required registration fields.' });
      return;
    }
    const cleanName = String(fullName).trim();
    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Please enter your full name.' });
      return;
    }
    const cleanEmail = String(email).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (cleanEmail === PRIMARY_SUPER_ADMIN_EMAIL) {
      res.status(403).json({
        error: 'The designated Primary Super Administrator account cannot be created via student registration.',
      });
      return;
    }
    if (String(password).length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters.' });
      return;
    }

    const phoneResult = validateAndNormalizeEgyptianPhone(
      String(phone),
      typeof countryCode === 'string' && countryCode.trim() ? countryCode.trim() : '+20'
    );
    if (!phoneResult.valid) {
      res.status(400).json({ error: phoneResult.error || 'Invalid Egyptian mobile number.' });
      return;
    }

    const existingEmail = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
    if (existingEmail) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const age = calculateAgeFromDob(String(dateOfBirth));
    if (age < 10 || age > 80) {
      res.status(400).json({ error: 'Please enter a valid date of birth.' });
      return;
    }

    // Optional verified Firebase UID link from Firebase Email/Password signup
    let linkedFirebaseUid: string | null = null;
    if (typeof firebaseIdToken === 'string' && firebaseIdToken.trim() && isFirebaseConfigured()) {
      try {
        const decoded = await verifyFirebaseIdToken(firebaseIdToken.trim());
        if (String(decoded.email || '').toLowerCase() === cleanEmail && decoded.uid) {
          linkedFirebaseUid = decoded.uid;
          void ensureStudentCustomClaims(decoded.uid, cleanEmail);
        }
      } catch {
        // Ignore non-fatal token link error during local registration
      }
    }

    // Security requirement: regular students can NEVER assign themselves administrator privileges.
    const assignedRole = 'student' as const;

    const id = `stu-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const pwHash = hashPassword(String(password));
    const safeAvatar = isSafeStoredFileUrl(avatarUrl)
      ? avatarUrl.trim()
      : '/src/assets/images/avatar_student_male_1796548481406.jpg';

    // Student numbers are NEVER self-assigned at registration; new accounts start as Pending (NULL)
    db.prepare(`
      INSERT INTO users (
        id, full_name, email, password_hash, firebase_uid, date_of_birth, age, phone,
        class_name, student_number, avatar_url, about_me, role,
        birthday_visibility, theme_preference, email_notifications,
        whatsapp_notifications, whatsapp_consent, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 'month_day_only', 'light', 1, 0, 0, ?, ?)
    `).run(
      id,
      cleanName.slice(0, 100),
      cleanEmail,
      pwHash,
      linkedFirebaseUid,
      String(dateOfBirth).slice(0, 10),
      age,
      phoneResult.normalized,
      String(className).trim().slice(0, 60),
      safeAvatar,
      String(aboutMe || '').trim().slice(0, 500),
      assignedRole,
      now,
      now
    );

    await awardPoints({
      userId: id,
      actionKey: 'welcome:reg',
      points: 25,
      reason: 'Joined YEAR 10 – CLASS 10 D | Saint Fatima International School',
      category: 'bonus',
    });

    const token = createSession(id);
    setSessionCookie(req, res, token);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as AuthUser & { password_hash?: string };
    const safeUser = toSafeAuthUser(user);

    void dispatchNotificationToUser({
      userId: id,
      type: 'system',
      title: 'Welcome to YEAR 10 – CLASS 10 D | Saint Fatima International School',
      body: 'Your Year 10 Class 10 D account is ready (+25 welcome points!). Your Student Number is currently Pending Student Number until assigned by your Class Administrator.',
      linkPage: 'dashboard',
    });

    res.status(201).json({ token, user: safeUser });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Registration failed. Please verify your details.' });
  }
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body ?? {};
  if (!email || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }
  const cleanEmail = String(email).trim().toLowerCase();
  if (cleanEmail === PRIMARY_SUPER_ADMIN_EMAIL) {
    res.status(403).json({
      error: 'The Primary Super Administrator must sign in using Firebase Authentication so the Firebase user ID can be verified on the backend.',
    });
    return;
  }
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail) as
    | (AuthUser & { password_hash?: string })
    | undefined;

  if (!row || !verifyPassword(String(password), row.password_hash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  if (Number((row as AuthUser & { is_deleted?: number }).is_deleted || 0) === 1) {
    res.status(403).json({
      error: 'This student account has been deactivated by the Super Administrator and awaits recovery.',
    });
    return;
  }
  if (row.role === 'super_admin') {
    res.status(403).json({
      error: 'Super Administrator accounts must sign in using Firebase Authentication.',
    });
    return;
  }

  const token = createSession(row.id);
  setSessionCookie(req, res, token);
  res.json({ token, user: toSafeAuthUser(row) });
});

function extractFirebaseProviderIdentifiers(decoded: {
  uid: string;
  email?: string;
  firebase?: { sign_in_provider?: string; identities?: Record<string, string[]> };
}) {
  const signInProvider = String(decoded.firebase?.sign_in_provider || '').trim();
  const identities = (decoded.firebase?.identities || {}) as Record<string, unknown>;
  const appleArr = Array.isArray(identities['apple.com']) ? identities['apple.com'] : [];
  const googleArr = Array.isArray(identities['google.com']) ? identities['google.com'] : [];
  const appleSub =
    appleArr.length > 0 && typeof appleArr[0] === 'string' && appleArr[0].trim()
      ? appleArr[0].trim()
      : signInProvider === 'apple.com'
      ? String(decoded.uid || '').trim()
      : null;
  const googleSub =
    googleArr.length > 0 && typeof googleArr[0] === 'string' && googleArr[0].trim()
      ? googleArr[0].trim()
      : null;
  const cleanEmail = String(decoded.email || '').trim().toLowerCase();
  const isPrivateRelay = cleanEmail.endsWith('@privaterelay.appleid.com');
  return { signInProvider, appleSub, googleSub, cleanEmail, isPrivateRelay };
}

function getExistingSignInMethodsForRow(row: {
  password_hash?: string | null;
  google_sub?: string | null;
  apple_sub?: string | null;
  firebase_uid?: string | null;
}): string[] {
  const methods: string[] = [];
  if (row.password_hash) methods.push('password');
  if (row.google_sub) methods.push('google.com');
  if (row.apple_sub) methods.push('apple.com');
  if (methods.length === 0 && row.firebase_uid) methods.push('google.com');
  return methods;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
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

type FullUserRow = AuthUser & {
  password_hash?: string | null;
  google_sub?: string | null;
  apple_sub?: string | null;
  is_deleted?: number;
};

app.post('/api/auth/firebase', async (req, res) => {
  try {
    if (!isFirebaseConfigured()) {
      res.status(503).json({
        error: 'Firebase Authentication is not provisioned on this server.',
        code: 'firebase_not_configured',
        category: 'FIREBASE_NOT_CONFIGURED',
      });
      return;
    }

    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
    const bodyToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
    const firebaseIdToken = bearerToken || bodyToken;
    const { registrationProfile } = req.body ?? {};

    if (!firebaseIdToken) {
      res.status(400).json({
        error: 'Firebase ID token is required in Authorization Bearer header or request body.',
        code: 'missing_id_token',
        category: 'MISSING_ID_TOKEN',
      });
      return;
    }

    const decoded = await verifyFirebaseIdToken(firebaseIdToken, true);
    const firebaseUid = String(decoded.uid || '').trim();
    const { signInProvider, appleSub, googleSub, cleanEmail, isPrivateRelay } = extractFirebaseProviderIdentifiers(decoded);
    const isPrimaryEmail = Boolean(cleanEmail && cleanEmail === PRIMARY_SUPER_ADMIN_EMAIL);

    if (!firebaseUid) {
      res.status(401).json({
        error: 'Invalid Firebase user identifier.',
        code: 'invalid_token',
        category: 'INVALID_ID_TOKEN',
      });
      return;
    }

    // Check returning users FIRST by persistent cryptographic identifiers (firebase_uid / apple_sub / google_sub)
    const byUid = db.prepare('SELECT * FROM users WHERE firebase_uid = ?').get(firebaseUid) as FullUserRow | undefined;
    const byAppleSub =
      !byUid && appleSub
        ? (db.prepare('SELECT * FROM users WHERE apple_sub = ?').get(appleSub) as FullUserRow | undefined)
        : undefined;
    const byGoogleSub =
      !byUid && !byAppleSub && googleSub
        ? (db.prepare('SELECT * FROM users WHERE google_sub = ?').get(googleSub) as FullUserRow | undefined)
        : undefined;
    const matchedByProviderId = byUid || byAppleSub || byGoogleSub;

    if (matchedByProviderId) {
      if (Number(matchedByProviderId.is_deleted || 0) === 1) {
        res.status(403).json({
          error: 'This account has been deactivated by the Super Administrator and awaits recovery.',
          code: 'account_deactivated',
          category: 'ACCOUNT_DEACTIVATED',
        });
        return;
      }

      let pinnedSuperUid = getPinnedSuperAdminUid();
      const rowIsPrimary =
        matchedByProviderId.email.trim().toLowerCase() === PRIMARY_SUPER_ADMIN_EMAIL ||
        matchedByProviderId.role === 'super_admin';
      if (rowIsPrimary && pinnedSuperUid && pinnedSuperUid !== firebaseUid) {
        res.status(403).json({
          error: 'Authenticated Firebase user ID does not match the bound Primary Super Administrator.',
          code: 'super_admin_uid_mismatch',
          category: 'UID_MISMATCH',
        });
        return;
      }

      if (matchedByProviderId.firebase_uid && matchedByProviderId.firebase_uid !== firebaseUid) {
        res.status(409).json({
          error: 'This account is already linked to another Firebase authentication profile. Please sign in with your original method to link.',
          code: 'needs_account_linking',
          category: 'ACCOUNT_LINKING_REQUIRED',
          needsAccountLinking: true,
          email: matchedByProviderId.email,
          existingMethods: getExistingSignInMethodsForRow(matchedByProviderId),
          pendingProvider: signInProvider || 'apple.com',
        });
        return;
      }

      // Prevent stealing an apple_sub/google_sub belonging to a different user
      if (appleSub && matchedByProviderId.apple_sub && matchedByProviderId.apple_sub !== appleSub) {
        res.status(409).json({
          error: 'A different Apple ID is already linked to this account.',
          code: 'apple_already_linked_different',
          category: 'PROVIDER_CONFLICT',
        });
        return;
      }

      const nextRole =
        rowIsPrimary && firebaseUid === pinnedSuperUid
          ? 'super_admin'
          : decoded.role === 'admin' && matchedByProviderId.role === 'admin'
          ? 'admin'
          : matchedByProviderId.role === 'super_admin'
          ? 'student'
          : matchedByProviderId.role;

      const nextAppleSub = matchedByProviderId.apple_sub || appleSub || null;
      const nextGoogleSub = matchedByProviderId.google_sub || googleSub || null;

      db.prepare(
        'UPDATE users SET firebase_uid = ?, apple_sub = ?, google_sub = ?, role = ?, updated_at = ? WHERE id = ?'
      ).run(firebaseUid, nextAppleSub, nextGoogleSub, nextRole, new Date().toISOString(), matchedByProviderId.id);

      const refreshed = db.prepare('SELECT * FROM users WHERE id = ?').get(matchedByProviderId.id) as unknown as FullUserRow;
      const token = createSession(refreshed.id);
      setSessionCookie(req, res, token);
      res.json({ token, user: toSafeAuthUser(refreshed) });
      return;
    }

    // For brand-new or email-based resolution, require a verified email (never auto-merge unverified email!)
    const emailIsVerified = decoded.email_verified === true;
    if (
      !cleanEmail ||
      (isPrimaryEmail && !emailIsVerified) ||
      (!isPrimaryEmail && !emailIsVerified && signInProvider !== 'password')
    ) {
      res.status(401).json({
        error: isPrimaryEmail
          ? 'Primary Super Administrator sign-in requires a verified Firebase email.'
          : 'A verified email claim is required to link or create an account safely.',
        code: 'email_not_verified',
        category: 'EMAIL_NOT_VERIFIED',
      });
      return;
    }

    let pinnedSuperUid = getPinnedSuperAdminUid();
    let claimsRefreshed = false;
    let superAdminClaimStatus: 'verified' | 'refreshed' | 'iam_pending' | undefined;

    if (isPrimaryEmail) {
      if (pinnedSuperUid && pinnedSuperUid !== firebaseUid) {
        res.status(403).json({
          error: 'Authenticated Firebase user ID does not match the bound Primary Super Administrator.',
          code: 'super_admin_uid_mismatch',
          category: 'UID_MISMATCH',
        });
        return;
      }
      if (!pinnedSuperUid) {
        db.prepare(`
          INSERT INTO class_settings (key, value, updated_by, updated_at)
          VALUES ('super_admin_firebase_uid', ?, ?, ?)
          ON CONFLICT(key) DO NOTHING
        `).run(firebaseUid, firebaseUid, new Date().toISOString());
        pinnedSuperUid = getPinnedSuperAdminUid();
        if (pinnedSuperUid !== firebaseUid) {
          res.status(403).json({
            error: 'Primary Super Administrator Firebase UID binding mismatch.',
            code: 'super_admin_uid_mismatch',
            category: 'UID_MISMATCH',
          });
          return;
        }
      }
      try {
        const claimRes = await ensureSuperAdminCustomClaims(firebaseUid);
        claimsRefreshed = claimRes.claimsUpdated;
        superAdminClaimStatus = !claimRes.iamAvailable
          ? 'iam_pending'
          : claimRes.claimsUpdated
          ? 'refreshed'
          : 'verified';
      } catch (claimErr) {
        console.warn('Super Admin claim sync note:', claimErr instanceof Error ? claimErr.message : String(claimErr));
        superAdminClaimStatus = 'iam_pending';
      }
    } else {
      void ensureStudentCustomClaims(firebaseUid, cleanEmail);
    }

    const byEmail = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(cleanEmail) as FullUserRow | undefined;

    if (byEmail) {
      if (Number(byEmail.is_deleted || 0) === 1) {
        res.status(403).json({
          error: 'This account has been deactivated by the Super Administrator and awaits recovery.',
          code: 'account_deactivated',
          category: 'ACCOUNT_DEACTIVATED',
        });
        return;
      }

      // Never merge if email is unverified
      if (!emailIsVerified) {
        res.status(403).json({
          error: 'Cannot automatically link to an existing account without a verified email address.',
          code: 'email_not_verified',
          category: 'EMAIL_NOT_VERIFIED',
        });
        return;
      }

      // If account already belongs to a different Firebase UID, or is a password-protected local account authenticating via Apple/federated provider -> require explicit linking verification!
      const hasConflictUid = Boolean(byEmail.firebase_uid && byEmail.firebase_uid !== firebaseUid);
      const hasLocalPasswordWithoutApple = Boolean(
        byEmail.password_hash && signInProvider === 'apple.com' && !byEmail.apple_sub
      );
      if (hasConflictUid || hasLocalPasswordWithoutApple) {
        res.status(409).json({
          error:
            'An account with this verified email already exists. Confirm your existing sign-in method to link Apple cleanly without losing data or creating duplicates.',
          code: 'needs_account_linking',
          category: 'ACCOUNT_LINKING_REQUIRED',
          needsAccountLinking: true,
          email: cleanEmail,
          existingMethods: getExistingSignInMethodsForRow(byEmail),
          pendingProvider: signInProvider || 'apple.com',
        });
        return;
      }

      const nextRole =
        isPrimaryEmail && firebaseUid === pinnedSuperUid
          ? 'super_admin'
          : decoded.role === 'admin' && byEmail.role === 'admin'
          ? 'admin'
          : byEmail.role === 'super_admin'
          ? 'student'
          : byEmail.role;
      const nextAppleSub = byEmail.apple_sub || appleSub || null;
      const nextGoogleSub = byEmail.google_sub || googleSub || null;

      db.prepare(
        'UPDATE users SET firebase_uid = ?, apple_sub = ?, google_sub = ?, role = ?, updated_at = ? WHERE id = ?'
      ).run(firebaseUid, nextAppleSub, nextGoogleSub, nextRole, new Date().toISOString(), byEmail.id);
      const refreshed = db.prepare('SELECT * FROM users WHERE id = ?').get(byEmail.id) as unknown as FullUserRow;
      const token = createSession(refreshed.id);
      setSessionCookie(req, res, token);
      res.json({ token, user: toSafeAuthUser(refreshed), claimsRefreshed, superAdminClaimStatus });
      return;
    }

    if (isPrimaryEmail && firebaseUid === pinnedSuperUid) {
      const saId = `sa-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      const saName =
        typeof decoded.name === 'string' && decoded.name.trim()
          ? decoded.name.trim().slice(0, 100)
          : 'Super Administrator';
      db.prepare(`
        INSERT INTO users (
          id, full_name, email, firebase_uid, google_sub, apple_sub, date_of_birth, age, phone,
          class_name, student_number, avatar_url, about_me, role,
          birthday_visibility, theme_preference, email_notifications,
          whatsapp_notifications, whatsapp_consent, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, '2000-01-01', 26, '+201000000000', 'YEAR 10 – CLASS 10 D', NULL, '/src/assets/images/avatar_student_male_1796548481406.jpg', 'Primary Super Administrator', 'super_admin', 'hidden', 'light', 1, 0, 0, ?, ?)
      `).run(saId, saName, cleanEmail, firebaseUid, googleSub, appleSub, now, now);
      const createdSa = db.prepare('SELECT * FROM users WHERE id = ?').get(saId) as unknown as FullUserRow;
      const token = createSession(saId);
      setSessionCookie(req, res, token);
      res.status(201).json({ token, user: toSafeAuthUser(createdSa), claimsRefreshed, superAdminClaimStatus });
      return;
    }

    if (
      !registrationProfile ||
      !registrationProfile.dateOfBirth ||
      !registrationProfile.phone ||
      !registrationProfile.className
    ) {
      res.status(200).json({
        needsProfileCompletion: true,
        firebaseEmail: cleanEmail,
        firebaseName: typeof decoded.name === 'string' ? decoded.name : '',
        firebasePicture: typeof decoded.picture === 'string' ? decoded.picture : '',
        isSuperAdmin: false,
        isPrivateRelay,
        provider: signInProvider || 'firebase',
      });
      return;
    }

    const cleanName = String(registrationProfile.fullName || decoded.name || '').trim();
    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Please enter your full name.' });
      return;
    }

    const phoneResult = validateAndNormalizeEgyptianPhone(
      String(registrationProfile.phone),
      typeof registrationProfile.countryCode === 'string' && registrationProfile.countryCode.trim()
        ? registrationProfile.countryCode.trim()
        : '+20'
    );
    if (!phoneResult.valid) {
      res.status(400).json({ error: phoneResult.error || 'Invalid Egyptian mobile number.' });
      return;
    }

    const age = calculateAgeFromDob(String(registrationProfile.dateOfBirth));
    if (age < 10 || age > 80) {
      res.status(400).json({ error: 'Please enter a valid date of birth.' });
      return;
    }

    const firestoreAuthority = await lookupFirestoreUserAuthority(firebaseUid);
    const assignedRole =
      isPrimaryEmail && firebaseUid === pinnedSuperUid
        ? 'super_admin'
        : decoded.role === 'admin' || firestoreAuthority.isAdmin
        ? 'admin'
        : 'student';
    const id = `stu-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const safeAvatar = isSafeStoredFileUrl(registrationProfile.avatarUrl)
      ? registrationProfile.avatarUrl.trim()
      : '/src/assets/images/avatar_student_male_1796548481406.jpg';
    const validBdayVis = ['month_day_only', 'full_day', 'hidden'].includes(String(registrationProfile.birthdayVisibility))
      ? String(registrationProfile.birthdayVisibility)
      : 'month_day_only';
    const validThemePref = registrationProfile.themePreference === 'dark' ? 'dark' : 'light';
    const restoredStudentNum = firestoreAuthority.studentNumber;

    db.prepare(`
      INSERT INTO users (
        id, full_name, email, firebase_uid, google_sub, apple_sub, date_of_birth, age, phone,
        class_name, student_number, avatar_url, about_me, role,
        birthday_visibility, theme_preference, email_notifications,
        whatsapp_notifications, whatsapp_consent, points, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      cleanName.slice(0, 100),
      cleanEmail,
      firebaseUid,
      googleSub,
      appleSub,
      String(registrationProfile.dateOfBirth).slice(0, 10),
      age,
      phoneResult.normalized,
      String(registrationProfile.className).trim().slice(0, 60),
      restoredStudentNum,
      safeAvatar,
      String(registrationProfile.aboutMe || '').trim().slice(0, 500),
      assignedRole,
      validBdayVis,
      validThemePref,
      registrationProfile.emailNotifications === false ? 0 : 1,
      registrationProfile.whatsappNotifications === true ? 1 : 0,
      registrationProfile.whatsappConsent === true ? 1 : 0,
      firestoreAuthority.points ?? 0,
      now,
      now
    );

    if (firestoreAuthority.points === null) {
      await awardPoints({
        userId: id,
        actionKey: 'welcome:reg',
        points: 25,
        reason: 'Joined YEAR 10 – CLASS 10 D | Saint Fatima International School',
        category: 'bonus',
      });
    }

    const token = createSession(id);
    setSessionCookie(req, res, token);
    const created = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as FullUserRow;
    void dispatchNotificationToUser({
      userId: id,
      type: 'system',
      title:
        assignedRole === 'super_admin'
          ? 'Super Administrator Account Verified'
          : 'Welcome to YEAR 10 – CLASS 10 D | Saint Fatima International School',
      body:
        assignedRole === 'super_admin'
          ? 'Your verified Firebase UID is bound as Primary Super Administrator with full Admin Control Panel access.'
          : 'Your Year 10 Class 10 D account is ready (+25 welcome points!). Your Student Number starts as Pending Student Number.',
      linkPage: assignedRole === 'super_admin' ? 'admin-panel' : 'dashboard',
    });
    res.status(201).json({ token, user: toSafeAuthUser(created), claimsRefreshed, superAdminClaimStatus });
  } catch (err) {
    const classified = classifyFirebaseAuthError(err);
    console.error(`[AuthFirebase] Verification failed: category=${classified.category} code=${classified.code}`);
    res.status(classified.status).json({
      error: classified.message,
      code: classified.code,
      category: classified.category,
    });
  }
});

// Linked sign-in methods management (Settings & Account Linking without duplicates)
app.get('/api/auth/linked-methods', requireAuth, (req: AuthedRequest, res) => {
  const row = db
    .prepare('SELECT email, password_hash, firebase_uid, google_sub, apple_sub FROM users WHERE id = ?')
    .get(req.user!.id) as
    | {
        email: string;
        password_hash?: string | null;
        firebase_uid?: string | null;
        google_sub?: string | null;
        apple_sub?: string | null;
      }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }
  const passkeys = listUserWebAuthnCredentials(req.user!.id);
  res.json({
    email: row.email,
    isPrivateRelay: row.email.toLowerCase().endsWith('@privaterelay.appleid.com'),
    hasPassword: Boolean(row.password_hash),
    firebaseLinked: Boolean(row.firebase_uid),
    googleLinked: Boolean(row.google_sub),
    appleLinked: Boolean(row.apple_sub),
    passkeyCount: passkeys.length,
  });
});

app.post('/api/auth/link-firebase-provider', async (req, res) => {
  try {
    const { idToken, directAppleToken, email, password } = req.body ?? {};
    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const bearerSession = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';

    // Verify the target provider proof (either Firebase ID token or direct Apple handoff token)
    let incomingFirebaseUid: string | null = null;
    let incomingAppleSub: string | null = null;
    let incomingGoogleSub: string | null = null;
    let incomingEmail = '';
    let incomingEmailVerified = false;

    if (typeof idToken === 'string' && idToken.trim()) {
      if (!isFirebaseConfigured()) {
        res.status(503).json({ error: 'Firebase Authentication is not configured.' });
        return;
      }
      const decoded = await verifyFirebaseIdToken(idToken.trim(), true);
      incomingFirebaseUid = String(decoded.uid || '').trim();
      const extracted = extractFirebaseProviderIdentifiers(decoded);
      incomingAppleSub = extracted.appleSub;
      incomingGoogleSub = extracted.googleSub;
      incomingEmail = extracted.cleanEmail;
      incomingEmailVerified = decoded.email_verified === true;
    } else if (typeof directAppleToken === 'string' && directAppleToken.trim()) {
      const claims = verifyAppleOAuthToken<{
        sub: string;
        email: string;
        emailVerified: boolean;
      }>(directAppleToken.trim());
      if (!claims || !claims.sub) {
        res.status(401).json({ error: 'Apple verification token expired or invalid. Please retry Apple Sign-In.' });
        return;
      }
      incomingAppleSub = claims.sub;
      incomingEmail = String(claims.email || '').trim().toLowerCase();
      incomingEmailVerified = Boolean(claims.emailVerified);
    } else {
      res.status(400).json({ error: 'A verified provider token is required to link sign-in methods.' });
      return;
    }

    let targetRow: FullUserRow | undefined;
    if (bearerSession) {
      const resolved = getUserFromBearerToken(bearerSession);
      if (!resolved) {
        res.status(401).json({ error: 'Your session has expired. Please sign in again to link providers.' });
        return;
      }
      targetRow = db.prepare('SELECT * FROM users WHERE id = ?').get(resolved.user.id) as FullUserRow | undefined;
    } else {
      // Login-screen password verification flow before linking Apple to a local email/password account
      const cleanEmail = String(email || '').trim().toLowerCase();
      if (!cleanEmail || !password) {
        res.status(400).json({ error: 'Existing account email and password are required to link Apple.' });
        return;
      }
      if (!incomingEmailVerified || !incomingEmail || incomingEmail !== cleanEmail) {
        res.status(403).json({
          error: 'Apple email verification must match the confirmed account email before linking.',
          code: 'email_mismatch',
        });
        return;
      }
      const candidate = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(cleanEmail) as FullUserRow | undefined;
      if (!candidate || !verifyPassword(String(password), candidate.password_hash)) {
        res.status(401).json({ error: 'Incorrect password for the existing account.' });
        return;
      }
      targetRow = candidate;
    }

    if (!targetRow || Number(targetRow.is_deleted || 0) === 1) {
      res.status(404).json({ error: 'Target account not found or deactivated.' });
      return;
    }

    // Ensure identifiers do not belong to another user (prevent duplicate/hijack)
    if (incomingAppleSub) {
      const owner = db
        .prepare('SELECT id FROM users WHERE apple_sub = ? AND id != ?')
        .get(incomingAppleSub, targetRow.id) as { id: string } | undefined;
      if (owner) {
        res.status(409).json({
          error: 'This Apple Account is already linked to a different student profile.',
          code: 'apple_already_linked',
        });
        return;
      }
    }
    if (incomingGoogleSub) {
      const owner = db
        .prepare('SELECT id FROM users WHERE google_sub = ? AND id != ?')
        .get(incomingGoogleSub, targetRow.id) as { id: string } | undefined;
      if (owner) {
        res.status(409).json({
          error: 'This Google Account is already linked to a different student profile.',
          code: 'google_already_linked',
        });
        return;
      }
    }
    if (incomingFirebaseUid) {
      const owner = db
        .prepare('SELECT id FROM users WHERE firebase_uid = ? AND id != ?')
        .get(incomingFirebaseUid, targetRow.id) as { id: string } | undefined;
      if (owner) {
        res.status(409).json({
          error: 'This Firebase authentication profile is already linked to a different student account.',
          code: 'firebase_uid_conflict',
        });
        return;
      }
    }

    const nextFirebaseUid = targetRow.firebase_uid || incomingFirebaseUid || null;
    const nextAppleSub = targetRow.apple_sub || incomingAppleSub || null;
    const nextGoogleSub = targetRow.google_sub || incomingGoogleSub || null;

    db.prepare(
      'UPDATE users SET firebase_uid = ?, apple_sub = ?, google_sub = ?, updated_at = ? WHERE id = ?'
    ).run(nextFirebaseUid, nextAppleSub, nextGoogleSub, new Date().toISOString(), targetRow.id);

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(targetRow.id) as unknown as FullUserRow;
    const token = bearerSession ? bearerSession : createSession(updated.id);
    setSessionCookie(req, res, token);
    res.json({ ok: true, token, user: toSafeAuthUser(updated) });
  } catch (err) {
    const classified = classifyFirebaseAuthError(err);
    res.status(classified.status).json({ error: classified.message, code: classified.code });
  }
});

app.delete('/api/auth/linked-methods/apple', requireAuth, (req: AuthedRequest, res) => {
  const row = db
    .prepare('SELECT id, password_hash, google_sub, apple_sub FROM users WHERE id = ?')
    .get(req.user!.id) as FullUserRow | undefined;
  if (!row) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }
  const passkeys = listUserWebAuthnCredentials(req.user!.id);
  const hasOtherLoginMethod = Boolean(row.password_hash || row.google_sub || passkeys.length > 0);
  if (!hasOtherLoginMethod) {
    res.status(400).json({
      error: 'Cannot unlink Apple Sign-In because you have no password, Google account, or passkey configured as a backup sign-in method.',
    });
    return;
  }
  db.prepare('UPDATE users SET apple_sub = NULL, updated_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    req.user!.id
  );
  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user!.id) as unknown as FullUserRow;
  res.json({ ok: true, user: toSafeAuthUser(updated) });
});

// Direct Apple Web OAuth 2.0 flow (active whenever APPLE_SERVICES_ID, APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY are configured)
app.get('/api/auth/apple/start', (req, res) => {
  const cfg = getAppleServerConfig();
  const reqOrigin = `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
  const diagnostics = getAppleConfigurationDiagnostics(reqOrigin);
  if (!cfg) {
    res.status(503).json({
      error:
        'Direct Apple Web OAuth is not configured on the server. Configure APPLE_SERVICES_ID, APPLE_TEAM_ID, APPLE_KEY_ID, and APPLE_PRIVATE_KEY (or enable Apple Sign-In in Firebase Authentication).',
      code: 'apple_not_configured',
      diagnostics,
    });
    return;
  }

  const rawNonce = crypto.randomBytes(24).toString('hex');
  const nonceHash = crypto.createHash('sha256').update(rawNonce).digest('hex');
  const stateId = crypto.randomBytes(24).toString('hex');
  const stateCookieToken = signAppleOAuthToken({ stateId, nonceHash }, 600);
  const isHttps = req.protocol === 'https' || req.secure;
  const cookieAttrs = [
    `sfis_apple_oauth=${encodeURIComponent(stateCookieToken)}`,
    'Path=/',
    'HttpOnly',
    'Max-Age=600',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
    ...(isHttps ? ['Secure', 'Partitioned'] : []),
  ];
  res.setHeader('Set-Cookie', cookieAttrs.join('; '));

  const redirectUri = `${reqOrigin}/api/auth/apple/callback`;
  const params = new URLSearchParams({
    client_id: cfg.servicesId,
    redirect_uri: redirectUri,
    response_type: 'code id_token',
    response_mode: 'form_post',
    scope: 'name email',
    state: stateId,
    nonce: nonceHash,
  });
  res.redirect(302, `https://appleid.apple.com/auth/authorize?${params.toString()}`);
});

app.post('/api/auth/apple/callback', async (req, res) => {
  const sendPopupBridge = (payload: Record<string, unknown>) => {
    const serialized = JSON.stringify(payload).replace(/</g, '\\u003c');
    res.status(200).type('html').send(`<!doctype html>
<html>
<head><meta charset="utf-8"><title>Sign in with Apple</title></head>
<body style="font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#101C32;color:#F4D77B;">
  <div style="text-align:center;padding:24px;">
    <p style="font-size:14px;margin:0;">Completing Apple Sign-In...</p>
  </div>
  <script>
    (function() {
      var data = ${serialized};
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage({ type: 'sfis-apple-oauth', payload: data }, window.location.origin);
          window.close();
          return;
        }
      } catch (e) {}
      if (data.handoffToken) {
        window.location.replace('/?apple_handoff=' + encodeURIComponent(data.handoffToken));
      } else {
        window.location.replace('/?apple_error=' + encodeURIComponent(data.error || 'Apple Sign-In did not complete.'));
      }
    })();
  </script>
</body>
</html>`);
  };

  try {
    const cfg = getAppleServerConfig();
    if (!cfg) {
      sendPopupBridge({ error: 'Direct Apple Sign-In is not configured on this server.' });
      return;
    }
    const { code, id_token, state, user: appleUserJson, error: appleError } = req.body ?? {};
    if (appleError) {
      const msg =
        appleError === 'user_cancelled_authorize'
          ? 'Apple Sign-In was cancelled before completion.'
          : `Apple Sign-In returned: ${String(appleError)}`;
      sendPopupBridge({ error: msg, code: String(appleError) });
      return;
    }

    const cookies = parseCookies(req.headers.cookie);
    const cookieToken = cookies.sfis_apple_oauth;
    const verifiedCookie = cookieToken
      ? verifyAppleOAuthToken<{ stateId: string; nonceHash: string }>(cookieToken)
      : null;

    if (!verifiedCookie || !state || verifiedCookie.stateId !== String(state)) {
      sendPopupBridge({ error: 'Apple Sign-In security verification expired. Please try again.' });
      return;
    }

    const reqOrigin = `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
    let idTokenToVerify = typeof id_token === 'string' ? id_token.trim() : '';

    if (typeof code === 'string' && code.trim()) {
      const tokenBody = new URLSearchParams({
        client_id: cfg.servicesId,
        client_secret: generateAppleClientSecret(cfg),
        code: code.trim(),
        grant_type: 'authorization_code',
        redirect_uri: `${reqOrigin}/api/auth/apple/callback`,
      });
      const tokenRes = await fetch('https://appleid.apple.com/auth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: tokenBody.toString(),
      });
      if (tokenRes.ok) {
        const tokenData = (await tokenRes.json()) as { id_token?: string };
        if (tokenData.id_token) {
          idTokenToVerify = tokenData.id_token;
        }
      }
    }

    if (!idTokenToVerify) {
      sendPopupBridge({ error: 'Apple did not return an identity token.' });
      return;
    }

    const claims = await verifyAppleIdentityToken(idTokenToVerify, cfg.servicesId, verifiedCookie.nonceHash);

    let fullName = '';
    if (typeof appleUserJson === 'string' && appleUserJson.trim()) {
      try {
        const parsedUser = JSON.parse(appleUserJson) as {
          name?: { firstName?: string; lastName?: string };
        };
        fullName = [parsedUser?.name?.firstName || '', parsedUser?.name?.lastName || '']
          .map((s) => s.trim())
          .filter(Boolean)
          .join(' ');
      } catch {
        // ignore optional Apple user metadata parse error
      }
    }

    const handoffToken = signAppleOAuthToken(
      {
        sub: claims.sub,
        email: claims.email,
        emailVerified: claims.emailVerified,
        isPrivateEmail: claims.isPrivateEmail,
        name: fullName,
      },
      300
    );
    sendPopupBridge({ handoffToken });
  } catch (err) {
    sendPopupBridge({ error: err instanceof Error ? err.message : 'Apple verification failed.' });
  }
});

app.post('/api/auth/apple/complete', async (req, res) => {
  try {
    const { handoffToken, registrationProfile } = req.body ?? {};
    if (typeof handoffToken !== 'string' || !handoffToken.trim()) {
      res.status(400).json({ error: 'Apple verification token is required.' });
      return;
    }
    const claims = verifyAppleOAuthToken<{
      sub: string;
      email: string;
      emailVerified: boolean;
      isPrivateEmail: boolean;
      name?: string;
    }>(handoffToken.trim());
    if (!claims || !claims.sub) {
      res.status(401).json({ error: 'Apple sign-in verification expired. Please try again.' });
      return;
    }

    const appleSub = String(claims.sub).trim();
    const cleanEmail = String(claims.email || '').trim().toLowerCase();

    const bySub = db.prepare('SELECT * FROM users WHERE apple_sub = ?').get(appleSub) as FullUserRow | undefined;
    if (bySub) {
      if (Number(bySub.is_deleted || 0) === 1) {
        res.status(403).json({ error: 'This account has been deactivated by the Super Administrator.' });
        return;
      }
      const token = createSession(bySub.id);
      setSessionCookie(req, res, token);
      res.json({ token, user: toSafeAuthUser(bySub) });
      return;
    }

    if (!cleanEmail || !claims.emailVerified) {
      res.status(401).json({
        error: 'A verified Apple email or private relay email is required on first sign-in.',
        code: 'email_not_verified',
      });
      return;
    }

    const byEmail = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(cleanEmail) as FullUserRow | undefined;
    if (byEmail) {
      if (Number(byEmail.is_deleted || 0) === 1) {
        res.status(403).json({ error: 'This account has been deactivated by the Super Administrator.' });
        return;
      }
      if (byEmail.password_hash || byEmail.firebase_uid || byEmail.google_sub) {
        res.status(409).json({
          error:
            'An account with this verified email already exists. Confirm your existing sign-in method to link Apple cleanly.',
          code: 'needs_account_linking',
          needsAccountLinking: true,
          email: cleanEmail,
          existingMethods: getExistingSignInMethodsForRow(byEmail),
          pendingProvider: 'apple.com',
          directAppleToken: handoffToken.trim(),
        });
        return;
      }
      db.prepare('UPDATE users SET apple_sub = ?, updated_at = ? WHERE id = ?').run(
        appleSub,
        new Date().toISOString(),
        byEmail.id
      );
      const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(byEmail.id) as unknown as FullUserRow;
      const token = createSession(updated.id);
      setSessionCookie(req, res, token);
      res.json({ token, user: toSafeAuthUser(updated) });
      return;
    }

    if (cleanEmail === PRIMARY_SUPER_ADMIN_EMAIL) {
      res.status(403).json({
        error: 'The Primary Super Administrator must sign in using verified Firebase Google or Password Authentication.',
      });
      return;
    }

    if (
      !registrationProfile ||
      !registrationProfile.dateOfBirth ||
      !registrationProfile.phone ||
      !registrationProfile.className
    ) {
      res.status(200).json({
        needsProfileCompletion: true,
        firebaseEmail: cleanEmail,
        firebaseName: claims.name || '',
        firebasePicture: '',
        isSuperAdmin: false,
        isPrivateRelay: claims.isPrivateEmail || cleanEmail.endsWith('@privaterelay.appleid.com'),
        provider: 'apple.com',
      });
      return;
    }

    const cleanName = String(registrationProfile.fullName || claims.name || '').trim();
    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Please enter your full name.' });
      return;
    }
    const phoneResult = validateAndNormalizeEgyptianPhone(
      String(registrationProfile.phone),
      typeof registrationProfile.countryCode === 'string' && registrationProfile.countryCode.trim()
        ? registrationProfile.countryCode.trim()
        : '+20'
    );
    if (!phoneResult.valid) {
      res.status(400).json({ error: phoneResult.error || 'Invalid Egyptian mobile number.' });
      return;
    }
    const age = calculateAgeFromDob(String(registrationProfile.dateOfBirth));
    if (age < 10 || age > 80) {
      res.status(400).json({ error: 'Please enter a valid date of birth.' });
      return;
    }

    const id = `stu-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const safeAvatar = isSafeStoredFileUrl(registrationProfile.avatarUrl)
      ? registrationProfile.avatarUrl.trim()
      : '/src/assets/images/avatar_student_male_1796548481406.jpg';

    db.prepare(`
      INSERT INTO users (
        id, full_name, email, apple_sub, date_of_birth, age, phone,
        class_name, student_number, avatar_url, about_me, role,
        birthday_visibility, theme_preference, email_notifications,
        whatsapp_notifications, whatsapp_consent, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'student', 'month_day_only', 'light', 1, 0, 0, ?, ?)
    `).run(
      id,
      cleanName.slice(0, 100),
      cleanEmail,
      appleSub,
      String(registrationProfile.dateOfBirth).slice(0, 10),
      age,
      phoneResult.normalized,
      String(registrationProfile.className).trim().slice(0, 60),
      safeAvatar,
      String(registrationProfile.aboutMe || '').trim().slice(0, 500),
      now,
      now
    );

    await awardPoints({
      userId: id,
      actionKey: 'welcome:reg',
      points: 25,
      reason: 'Joined YEAR 10 – CLASS 10 D | Saint Fatima International School',
      category: 'bonus',
    });

    const token = createSession(id);
    setSessionCookie(req, res, token);
    const created = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as FullUserRow;
    res.status(201).json({ token, user: toSafeAuthUser(created) });
  } catch (err) {
    console.error('[AuthAppleDirect] Error:', err);
    res.status(500).json({ error: 'Apple Sign-In completion failed.' });
  }
});

app.post('/api/auth/google', async (req, res) => {
  try {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) {
      res.status(501).json({
        error: 'Google Sign-In requires GOOGLE_CLIENT_ID to be configured on the server.',
      });
      return;
    }
    const { idToken, registrationProfile } = req.body ?? {};
    if (!idToken) {
      res.status(400).json({ error: 'Google ID token is required.' });
      return;
    }
    const verifyRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`);
    if (!verifyRes.ok) {
      res.status(401).json({ error: 'Invalid Google sign-in token.' });
      return;
    }
    const payload = (await verifyRes.json()) as {
      aud?: string;
      sub?: string;
      email?: string;
      email_verified?: string;
      name?: string;
    };
    if (payload.aud !== clientId || payload.email_verified !== 'true' || !payload.email || !payload.sub) {
      res.status(401).json({ error: 'Google token verification failed.' });
      return;
    }

    const email = payload.email.toLowerCase();
    const existing = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as unknown as
      | (AuthUser & { password_hash?: string; google_sub?: string | null })
      | undefined;

    if (existing) {
      if (!existing.google_sub) {
        db.prepare('UPDATE users SET google_sub = ? WHERE id = ?').run(payload.sub, existing.id);
      }
      const token = createSession(existing.id);
      setSessionCookie(req, res, token);
      res.json({ token, user: toSafeAuthUser(existing) });
      return;
    }

    // New user via Google Sign-In needs student profile details (student_number remains Pending)
    if (!registrationProfile || !registrationProfile.dateOfBirth || !registrationProfile.phone || !registrationProfile.className) {
      res.status(200).json({
        needsProfileCompletion: true,
        googleEmail: email,
        googleName: payload.name || '',
      });
      return;
    }

    const phoneResult = validateAndNormalizeEgyptianPhone(
      String(registrationProfile.phone),
      typeof registrationProfile.countryCode === 'string' ? registrationProfile.countryCode : '+20'
    );
    if (!phoneResult.valid) {
      res.status(400).json({ error: phoneResult.error || 'Invalid Egyptian mobile number.' });
      return;
    }

    const age = calculateAgeFromDob(String(registrationProfile.dateOfBirth));
    if (age < 10 || age > 80) {
      res.status(400).json({ error: 'Please enter a valid date of birth.' });
      return;
    }

    const id = `stu-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO users (
        id, full_name, email, google_sub, date_of_birth, age, phone,
        class_name, student_number, avatar_url, about_me, role,
        birthday_visibility, theme_preference, email_notifications,
        whatsapp_notifications, whatsapp_consent, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'student', 'month_day_only', 'light', 1, 0, 0, ?, ?)
    `).run(
      id,
      String(registrationProfile.fullName || payload.name || '').trim().slice(0, 100),
      email,
      payload.sub,
      String(registrationProfile.dateOfBirth).slice(0, 10),
      age,
      phoneResult.normalized,
      String(registrationProfile.className).trim().slice(0, 60),
      '/src/assets/images/avatar_student_male_1796548481406.jpg',
      String(registrationProfile.aboutMe || '').trim().slice(0, 500),
      now,
      now
    );

    await awardPoints({
      userId: id,
      actionKey: 'welcome:reg',
      points: 25,
      reason: 'Joined YEAR 10 – CLASS 10 D | Saint Fatima International School',
      category: 'bonus',
    });

    const token = createSession(id);
    setSessionCookie(req, res, token);
    const created = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as AuthUser & { password_hash?: string };
    res.status(201).json({ token, user: toSafeAuthUser(created) });
  } catch (err) {
    console.error('Google auth error:', err);
    res.status(500).json({ error: 'Google Sign-In failed.' });
  }
});

app.post('/api/auth/forgot-password', async (req, res) => {
  const { email } = req.body ?? {};
  const cleanEmail = String(email || '').trim().toLowerCase();
  const { smtpConfigured } = getExternalChannelStatus();

  if (!cleanEmail) {
    res.status(400).json({ error: 'Email address is required.' });
    return;
  }

  const user = db.prepare('SELECT id, email, full_name FROM users WHERE email = ?').get(cleanEmail) as
    | { id: string; email: string; full_name: string }
    | undefined;

  if (user && smtpConfigured) {
    const code = String(crypto.randomInt(100000, 999999));
    const codeHash = hashToken(code);
    const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
    db.prepare(`
      INSERT INTO password_resets (id, user_id, code_hash, expires_at, used, created_at)
      VALUES (?, ?, ?, ?, 0, ?)
    `).run(`rst-${crypto.randomUUID()}`, user.id, codeHash, expiresAt, new Date().toISOString());

    try {
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: Number(process.env.SMTP_PORT || 587) === 465,
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      });
      await transporter.sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER,
        to: user.email,
        subject: 'YEAR 10 – CLASS 10 D | Saint Fatima International School – Password Reset Code',
        text: `Hello ${user.full_name},\n\nYour password reset verification code is: ${code}\nThis code expires in 15 minutes.`,
      });
    } catch (err) {
      console.error('Password reset email error:', err);
    }
  }

  res.json({
    ok: true,
    smtpConfigured,
    message: smtpConfigured
      ? 'If that email is registered, a 6-digit verification code has been sent.'
      : 'Optional email delivery is currently disabled. Please contact your Class Administrator to verify your identity and update your password, or sign in and change your password in Settings.',
  });
});

app.post('/api/auth/reset-password', (req, res) => {
  const { email, code, newPassword } = req.body ?? {};
  if (!email || !code || !newPassword || String(newPassword).length < 8) {
    res.status(400).json({ error: 'Valid email, 6-digit code, and 8+ character password are required.' });
    return;
  }
  const cleanEmail = String(email).trim().toLowerCase();
  const user = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail) as { id: string } | undefined;
  if (!user) {
    res.status(400).json({ error: 'Invalid verification code or email.' });
    return;
  }

  const codeHash = hashToken(String(code).trim());
  const reset = db.prepare(`
    SELECT * FROM password_resets
    WHERE user_id = ? AND code_hash = ? AND used = 0
    ORDER BY created_at DESC LIMIT 1
  `).get(user.id, codeHash) as { id: string; expires_at: string } | undefined;

  if (!reset || new Date(reset.expires_at).getTime() < Date.now()) {
    res.status(400).json({ error: 'Verification code is invalid or expired.' });
    return;
  }

  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
    hashPassword(String(newPassword)),
    new Date().toISOString(),
    user.id
  );
  db.prepare('UPDATE password_resets SET used = 1 WHERE id = ?').run(reset.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
  res.json({ ok: true });
});

app.post('/api/auth/change-password', requireAuth, (req: AuthedRequest, res) => {
  const { currentPassword, newPassword } = req.body ?? {};
  if (!newPassword || String(newPassword).length < 8) {
    res.status(400).json({ error: 'New password must be at least 8 characters.' });
    return;
  }
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user!.id) as {
    password_hash: string | null;
  };
  if (row.password_hash && !verifyPassword(String(currentPassword || ''), row.password_hash)) {
    res.status(400).json({ error: 'Current password is incorrect.' });
    return;
  }
  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
    hashPassword(String(newPassword)),
    new Date().toISOString(),
    req.user!.id
  );
  res.json({ ok: true });
});

app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
  // Cleanly close any active Super Admin group moderator entries on explicit logout
  const activeLogs = db
    .prepare("SELECT id, group_id, entered_at FROM super_admin_group_moderator_logs WHERE super_admin_id = ? AND status = 'active'")
    .all(req.user!.id) as Array<{ id: string; group_id: string; entered_at: string }>;
  if (activeLogs.length > 0) {
    const now = new Date().toISOString();
    const nowMs = Date.now();
    for (const logRow of activeLogs) {
      const durationSec = Math.max(0, Math.floor((nowMs - Date.parse(logRow.entered_at)) / 1000));
      db.prepare(`
        UPDATE super_admin_group_moderator_logs
        SET exited_at = ?, duration_seconds = ?, status = 'exited'
        WHERE id = ?
      `).run(now, durationSec, logRow.id);
      broadcastToGroupWs(logRow.group_id, {
        event: 'group:moderator_left',
        groupId: logRow.group_id,
        moderatorId: req.user!.id,
        exitedAt: now,
        durationSeconds: durationSec,
      });
    }
  }
  if (req.sessionTokenHash) {
    deleteSession(req.sessionTokenHash);
  }
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  const cookies = parseSessionCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME] || '';
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
  let sessionToken = cookieToken || (bearerToken && bearerToken.split('.').length !== 3 ? bearerToken : '');
  if (!sessionToken) {
    sessionToken = createSession(req.user!.id);
    setSessionCookie(req, res, sessionToken);
  }
  res.json({ user: req.user, channels: getExternalChannelStatus(), token: sessionToken });
});

// ==================== WEBAUTHN PASSKEY AUTH ROUTES ====================
app.get('/api/auth/webauthn/credentials', requireAuth, (req: AuthedRequest, res) => {
  res.json({ credentials: listUserWebAuthnCredentials(req.user!.id) });
});

app.delete('/api/auth/webauthn/credentials/:id', requireAuth, (req: AuthedRequest, res) => {
  const result = db
    .prepare('DELETE FROM webauthn_credentials WHERE id = ? AND user_id = ?')
    .run(req.params.id, req.user!.id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Passkey not found.' });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/auth/webauthn/register/options', requireAuth, (req: AuthedRequest, res) => {
  const { rpId, rpName } = resolveRequestRpAndOrigin(req);
  const challenge = issueWebAuthnChallenge('register', req.user!.id);
  const existingCreds = listUserWebAuthnCredentials(req.user!.id).map((c) => ({
    id: c.credential_id,
    type: 'public-key' as const,
  }));

  res.json({
    challenge,
    rp: { id: rpId, name: rpName },
    user: {
      id: Buffer.from(req.user!.id, 'utf8').toString('base64url'),
      name: req.user!.email,
      displayName: req.user!.full_name,
    },
    pubKeyCredParams: [
      { type: 'public-key', alg: -7 },
      { type: 'public-key', alg: -257 },
    ],
    timeout: 60000,
    attestation: 'none',
    authenticatorSelection: {
      residentKey: 'preferred',
      userVerification: 'preferred',
    },
    excludeCredentials: existingCreds,
  });
});

app.post('/api/auth/webauthn/register/verify', requireAuth, (req: AuthedRequest, res) => {
  try {
    const { clientDataJSON, attestationObject, transports, deviceName } = req.body ?? {};
    if (typeof clientDataJSON !== 'string' || typeof attestationObject !== 'string') {
      res.status(400).json({ error: 'Missing WebAuthn registration attestation payload.' });
      return;
    }
    const { rpId, expectedOrigins } = resolveRequestRpAndOrigin(req);
    const saved = verifyAndStorePasskeyRegistration({
      userId: req.user!.id,
      clientDataJSONB64: clientDataJSON,
      attestationObjectB64: attestationObject,
      transports: Array.isArray(transports) ? transports : undefined,
      deviceName: typeof deviceName === 'string' ? deviceName : undefined,
      rpId,
      expectedOrigins,
    });
    res.status(201).json({ credential: saved });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Passkey registration failed.' });
  }
});

app.post('/api/auth/webauthn/login/options', (req, res) => {
  if (getEnrolledPasskeyCount() === 0) {
    res.status(400).json({ error: 'No passkeys are enrolled on this portal yet.' });
    return;
  }
  const { rpId } = resolveRequestRpAndOrigin(req);
  const cleanEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  let allowCredentials: Array<{ id: string; type: 'public-key'; transports?: string[] }> = [];

  if (cleanEmail) {
    const rows = db
      .prepare(`
        SELECT wc.credential_id, wc.transports_json
        FROM webauthn_credentials wc
        JOIN users u ON u.id = wc.user_id
        WHERE LOWER(u.email) = ? AND COALESCE(u.is_deleted, 0) = 0
      `)
      .all(cleanEmail) as Array<{ credential_id: string; transports_json: string }>;
    allowCredentials = rows.map((r) => {
      let transports: string[] | undefined;
      try {
        const parsed = JSON.parse(r.transports_json || '[]');
        if (Array.isArray(parsed) && parsed.length > 0) transports = parsed;
      } catch {
        // ignore
      }
      return { id: r.credential_id, type: 'public-key' as const, ...(transports ? { transports } : {}) };
    });
  }

  const challenge = issueWebAuthnChallenge('authenticate', null);
  res.json({
    challenge,
    rpId,
    timeout: 60000,
    userVerification: 'preferred',
    allowCredentials,
  });
});

app.post('/api/auth/webauthn/login/verify', (req, res) => {
  try {
    const { credentialId, clientDataJSON, authenticatorData, signature } = req.body ?? {};
    if (
      typeof credentialId !== 'string' ||
      typeof clientDataJSON !== 'string' ||
      typeof authenticatorData !== 'string' ||
      typeof signature !== 'string'
    ) {
      res.status(400).json({ error: 'Missing WebAuthn assertion payload.' });
      return;
    }

    const { rpId, expectedOrigins } = resolveRequestRpAndOrigin(req);
    const verified = verifyPasskeyAssertion({
      credentialIdB64: credentialId,
      clientDataJSONB64: clientDataJSON,
      authenticatorDataB64: authenticatorData,
      signatureB64: signature,
      rpId,
      expectedOrigins,
    });

    const userRow = db
      .prepare('SELECT * FROM users WHERE id = ? AND COALESCE(is_deleted, 0) = 0')
      .get(verified.userId) as (AuthUser & { password_hash?: string }) | undefined;
    if (!userRow) {
      res.status(401).json({ error: 'Account associated with this passkey is unavailable.' });
      return;
    }

    const safeUser = toSafeAuthUser(userRow);
    if (userRow.role === 'super_admin' && !isVerifiedSuperAdminUser(safeUser)) {
      res.status(403).json({ error: 'Primary Super Administrator Firebase UID binding mismatch.' });
      return;
    }

    const token = createSession(safeUser.id);
    setSessionCookie(req, res, token);
    res.json({ token, user: safeUser });
  } catch (err) {
    res.status(401).json({ error: err instanceof Error ? err.message : 'Passkey authentication failed.' });
  }
});

// ==================== PROFILE & STUDENT DIRECTORY ====================
app.patch('/api/profile', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  if (req.body && ('student_number' in req.body || 'studentNumber' in req.body)) {
    res.status(403).json({
      error: 'Students cannot create, edit, or assign student numbers. Please contact your Class Administrator.',
    });
    return;
  }

  const {
    full_name,
    date_of_birth,
    phone,
    country_code,
    class_name,
    avatar_url,
    about_me,
    birthday_visibility,
    theme_preference,
    email_notifications,
    whatsapp_notifications,
    whatsapp_consent,
  } = req.body ?? {};

  const current = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as unknown as AuthUser;

  let nextDob = current.date_of_birth;
  if (typeof date_of_birth === 'string' && date_of_birth.trim() !== '') {
    const candidateAge = calculateAgeFromDob(date_of_birth);
    if (candidateAge < 10 || candidateAge > 80) {
      res.status(400).json({ error: 'Please enter a valid date of birth.' });
      return;
    }
    nextDob = date_of_birth.trim().slice(0, 10);
  }
  const nextAge = calculateAgeFromDob(nextDob);

  let nextPhone = current.phone;
  if (typeof phone === 'string' && phone.trim() !== '') {
    const phoneRes = validateAndNormalizeEgyptianPhone(
      phone,
      typeof country_code === 'string' && country_code.trim() ? country_code.trim() : '+20'
    );
    if (!phoneRes.valid) {
      res.status(400).json({ error: phoneRes.error || 'Invalid Egyptian mobile number.' });
      return;
    }
    nextPhone = phoneRes.normalized;
  }

  const safeAvatar = isSafeStoredFileUrl(avatar_url)
    ? avatar_url.trim()
    : current.avatar_url;

  const validBdayVis = ['month_day_only', 'full_day', 'hidden'].includes(birthday_visibility)
    ? birthday_visibility
    : current.birthday_visibility;
  const validTheme = ['light', 'dark'].includes(theme_preference) ? theme_preference : current.theme_preference;

  db.prepare(`
    UPDATE users SET
      full_name = ?,
      date_of_birth = ?,
      age = ?,
      phone = ?,
      class_name = ?,
      avatar_url = ?,
      about_me = ?,
      birthday_visibility = ?,
      theme_preference = ?,
      email_notifications = ?,
      whatsapp_notifications = ?,
      whatsapp_consent = ?,
      updated_at = ?
    WHERE id = ?
  `).run(
    typeof full_name === 'string' && full_name.trim() ? full_name.trim().slice(0, 100) : current.full_name,
    nextDob,
    nextAge >= 0 ? nextAge : current.age,
    nextPhone,
    typeof class_name === 'string' && class_name.trim() ? class_name.trim().slice(0, 60) : current.class_name,
    safeAvatar,
    typeof about_me === 'string' ? about_me.trim().slice(0, 500) : current.about_me,
    validBdayVis,
    validTheme,
    typeof email_notifications === 'boolean' ? (email_notifications ? 1 : 0) : current.email_notifications,
    typeof whatsapp_notifications === 'boolean' ? (whatsapp_notifications ? 1 : 0) : current.whatsapp_notifications,
    typeof whatsapp_consent === 'boolean' ? (whatsapp_consent ? 1 : 0) : current.whatsapp_consent,
    new Date().toISOString(),
    userId
  );

  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as unknown as AuthUser & { password_hash?: string };
  res.json({ user: toSafeAuthUser(updated) });
});

app.get('/api/students', requireAuth, (req, res) => {
  const { monthDay } = getCairoMonthDay();
  const q = String(req.query.q || '').trim().toLowerCase();
  const rows = db.prepare('SELECT * FROM users WHERE COALESCE(is_deleted, 0) = 0 ORDER BY full_name ASC').all() as unknown as AuthUser[];
  const badgeRows = db.prepare('SELECT user_id, badge_id FROM student_badges').all() as Array<{
    user_id: string;
    badge_id: string;
  }>;
  const badgeMap = new Map<string, string[]>();
  for (const br of badgeRows) {
    const arr = badgeMap.get(br.user_id) || [];
    arr.push(br.badge_id);
    badgeMap.set(br.user_id, arr);
  }

  const sanitized = rows
    .map((r) => ({
      ...sanitizePublicStudent(r, monthDay),
      badges: badgeMap.get(r.id) || [],
    }))
    .filter((s) => {
      if (!q) return true;
      return (
        s.full_name.toLowerCase().includes(q) ||
        (s.student_number || 'pending student number').toLowerCase().includes(q) ||
        s.class_name.toLowerCase().includes(q) ||
        s.about_me.toLowerCase().includes(q)
      );
    });
  res.json({ students: sanitized });
});

app.get('/api/students/:id', requireAuth, (req: AuthedRequest, res) => {
  const { monthDay, year } = getCairoMonthDay();
  const row = db.prepare('SELECT * FROM users WHERE id = ? AND COALESCE(is_deleted, 0) = 0').get(req.params.id) as unknown as AuthUser | undefined;
  if (!row) {
    res.status(404).json({ error: 'Student not found' });
    return;
  }
  const wishes = db.prepare(`
    SELECT w.id, w.message, w.created_at, u.id as sender_id, u.full_name as sender_name, u.avatar_url as sender_avatar
    FROM birthday_wishes w
    JOIN users u ON u.id = w.sender_id
    WHERE w.recipient_id = ? AND w.wish_year = ?
    ORDER BY w.created_at DESC
  `).all(row.id, year);

  const badgeRows = db.prepare('SELECT badge_id FROM student_badges WHERE user_id = ?').all(row.id) as Array<{
    badge_id: string;
  }>;

  res.json({
    student: {
      ...sanitizePublicStudent(row, monthDay),
      badges: badgeRows.map((b) => b.badge_id),
    },
    wishes,
  });
});

app.post('/api/students/:id/birthday-wish', requireAuth, async (req: AuthedRequest, res) => {
  const recipientId = req.params.id;
  const message = String(req.body?.message || '').trim();
  if (!message || message.length > 300) {
    res.status(400).json({ error: 'Please write a birthday wish (max 300 characters).' });
    return;
  }
  const recipient = db
    .prepare('SELECT id, full_name, firebase_uid, birthday_visibility FROM users WHERE id = ?')
    .get(recipientId) as
    | { id: string; full_name: string; firebase_uid: string | null; birthday_visibility: string }
    | undefined;
  if (!recipient || recipient.birthday_visibility === 'hidden') {
    res.status(404).json({ error: 'Recipient not available for birthday wishes.' });
    return;
  }
  const { year } = getCairoMonthDay();
  const id = `wish-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO birthday_wishes (id, recipient_id, sender_id, message, wish_year, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, recipientId, req.user!.id, message, year, now);

  await awardPoints({
    userId: req.user!.id,
    actionKey: `bday_wish:${year}:${recipientId}`,
    points: 10,
    reason: `Sent a birthday wish to ${recipient.full_name}`,
    category: 'community',
  });

  await dispatchNotificationToUser({
    userId: recipientId,
    type: 'birthday',
    title: `Birthday wish from ${req.user!.full_name}`,
    body: message,
    linkPage: 'birthdays',
    linkRefId: recipientId,
  });

  res.status(201).json({
    ok: true,
    id,
    wishYear: year,
    recipientUid: recipient.firebase_uid || null,
  });
});

// ==================== ADMIN ROUTES ====================
app.get('/api/admin/students', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const isSuper = isVerifiedSuperAdminUser(req.user);
  const rows = db.prepare(`
    SELECT id, full_name, email, firebase_uid, date_of_birth, phone, class_name,
      student_number, avatar_url, about_me, role, birthday_visibility, points,
      community_status, community_restricted_until, community_restriction_reason,
      messaging_blocked, moderation_warnings, created_at, updated_at
    FROM users
    WHERE COALESCE(is_deleted, 0) = 0
    ORDER BY
      CASE role WHEN 'super_admin' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,
      full_name ASC
  `).all() as unknown as AuthUser[];

  const mapped = rows
    .map((r) => {
      const safe = toSafeAuthUser(r);
      if (!isSuper) {
        return { ...safe, firebase_uid: null };
      }
      return safe;
    })
    .filter((u) => {
      if (!q) return true;
      return (
        u.full_name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.student_number || 'pending student number').toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q)
      );
    });
  res.json({ students: mapped });
});

app.patch('/api/admin/students/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const targetId = req.params.id;
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as unknown as AuthUser | undefined;
  if (!target) {
    res.status(404).json({ error: 'Student not found.' });
    return;
  }
  if (target.role === 'super_admin' && !isVerifiedSuperAdminUser(req.user)) {
    res.status(403).json({ error: 'Only the Primary Super Administrator can edit the Super Admin profile.' });
    return;
  }
  if (req.body && ('role' in req.body || 'student_number' in req.body || 'studentNumber' in req.body)) {
    res.status(400).json({ error: 'Use dedicated role or student-number endpoints to change roles or student numbers.' });
    return;
  }

  const { full_name, date_of_birth, phone, country_code, class_name, about_me, birthday_visibility } = req.body ?? {};
  let nextDob = target.date_of_birth;
  if (typeof date_of_birth === 'string' && date_of_birth.trim() !== '') {
    const candAge = calculateAgeFromDob(date_of_birth);
    if (candAge < 10 || candAge > 80) {
      res.status(400).json({ error: 'Please enter a valid date of birth.' });
      return;
    }
    nextDob = date_of_birth.trim().slice(0, 10);
  }
  const nextAge = calculateAgeFromDob(nextDob);

  let nextPhone = target.phone;
  if (typeof phone === 'string' && phone.trim() !== '') {
    const phoneRes = validateAndNormalizeEgyptianPhone(
      phone,
      typeof country_code === 'string' && country_code.trim() ? country_code.trim() : '+20'
    );
    if (!phoneRes.valid) {
      res.status(400).json({ error: phoneRes.error || 'Invalid Egyptian mobile number.' });
      return;
    }
    nextPhone = phoneRes.normalized;
  }

  const validBdayVis = ['month_day_only', 'full_day', 'hidden'].includes(birthday_visibility)
    ? birthday_visibility
    : target.birthday_visibility;

  db.prepare(`
    UPDATE users SET
      full_name = ?,
      date_of_birth = ?,
      age = ?,
      phone = ?,
      class_name = ?,
      about_me = ?,
      birthday_visibility = ?,
      updated_at = ?
    WHERE id = ?
  `).run(
    typeof full_name === 'string' && full_name.trim() ? full_name.trim().slice(0, 100) : target.full_name,
    nextDob,
    nextAge >= 0 ? nextAge : target.age,
    nextPhone,
    typeof class_name === 'string' && class_name.trim() ? class_name.trim().slice(0, 60) : target.class_name,
    typeof about_me === 'string' ? about_me.trim().slice(0, 500) : target.about_me,
    validBdayVis,
    new Date().toISOString(),
    targetId
  );

  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as unknown as AuthUser;
  res.json({ student: toSafeAuthUser(updated) });
});

app.delete('/api/admin/students/:id', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
  const targetId = req.params.id;
  if (targetId === req.user!.id) {
    res.status(400).json({ error: 'You cannot delete your own active Super Administrator account.' });
    return;
  }
  const target = db.prepare('SELECT id, full_name, role FROM users WHERE id = ?').get(targetId) as
    | { id: string; full_name: string; role: string }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'Student not found.' });
    return;
  }
  if (target.role === 'super_admin') {
    res.status(403).json({ error: 'The Primary Super Administrator account cannot be deleted.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE users SET is_deleted = 1, deleted_at = ?, deleted_by = ?, updated_at = ?
    WHERE id = ?
  `).run(now, req.user!.id, now, targetId);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'soft_delete',
    entityType: 'user',
    entityId: targetId,
    entityTitle: target.full_name,
  });
  logModerationAudit({
    actor: req.user!,
    actionPerformed: 'delete_student_account',
    targetType: 'user',
    targetId,
    affectedUserId: targetId,
    affectedUserName: target.full_name,
    reason: 'Student account deactivated (recoverable) by Super Administrator',
  });
  res.json({ ok: true });
});

// Exclusive Super Admin role delegation endpoint
app.patch('/api/admin/students/:id/role', requireAuth, requireSuperAdmin, async (req: AuthedRequest, res) => {
  const targetId = req.params.id;
  const nextRole = req.body?.role;
  if (nextRole !== 'admin' && nextRole !== 'student') {
    res.status(400).json({ error: 'Role must be either "admin" or "student". Super Admin cannot be reassigned.' });
    return;
  }
  const target = db.prepare('SELECT id, full_name, email, firebase_uid, role FROM users WHERE id = ?').get(targetId) as
    | { id: string; full_name: string; email: string; firebase_uid: string | null; role: string }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'Student not found.' });
    return;
  }
  if (target.role === 'super_admin' || target.email.toLowerCase() === PRIMARY_SUPER_ADMIN_EMAIL) {
    res.status(403).json({ error: 'The designated Primary Super Administrator role cannot be modified or revoked.' });
    return;
  }
  db.prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?').run(
    nextRole,
    new Date().toISOString(),
    targetId
  );

  let firebaseSync = { synced: false } as { synced: boolean; error?: string };
  if (target.firebase_uid) {
    firebaseSync = await setFirebaseUserRoleClaims({
      targetUid: target.firebase_uid,
      targetEmail: target.email,
      nextRole,
      actorUid: req.user!.firebase_uid || req.user!.id,
    });
  }

  logModerationAudit({
    actor: req.user!,
    actionPerformed: nextRole === 'admin' ? 'promote_regular_admin' : 'demote_regular_admin',
    targetType: 'user',
    targetId,
    affectedUserId: targetId,
    affectedUserName: target.full_name,
    reason:
      nextRole === 'admin'
        ? `Promoted ${target.full_name} to Regular Administrator`
        : `Demoted ${target.full_name} to Regular Student`,
  });
  void dispatchNotificationToUser({
    userId: targetId,
    type: 'system',
    title: nextRole === 'admin' ? 'Administrator Role Granted' : 'Administrator Role Updated',
    body:
      nextRole === 'admin'
        ? 'The Primary Super Administrator granted your account Class Administrator access.'
        : 'Your account role has been updated to Regular Student by the Primary Super Administrator.',
    linkPage: nextRole === 'admin' ? 'admin-panel' : 'dashboard',
  });
  res.json({ ok: true, firebaseClaimsSynced: firebaseSync.synced });
});

app.post('/api/super-admin/firebase/sync-claims', requireAuth, requireSuperAdmin, async (_req, res) => {
  const result = await ensurePrimarySuperAdminProvisioned();
  res.json(result);
});

app.post('/api/super-admin/admins', requireAuth, requireSuperAdmin, async (req: AuthedRequest, res) => {
  const { fullName, email, password, phone, countryCode, dateOfBirth, className } = req.body ?? {};
  const cleanName = String(fullName || '').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanPassword = String(password || '');

  if (cleanName.length < 2) {
    res.status(400).json({ error: 'Please enter the Regular Administrator full name.' });
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  if (cleanEmail === PRIMARY_SUPER_ADMIN_EMAIL) {
    res.status(403).json({ error: 'Cannot create a duplicate Primary Super Administrator account.' });
    return;
  }
  if (cleanPassword.length < 8) {
    res.status(400).json({ error: 'Password must be at least 8 characters.' });
    return;
  }

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists. Use Grant Admin Role in the list below.' });
    return;
  }

  const dob = String(dateOfBirth || '1998-01-01').slice(0, 10);
  const age = calculateAgeFromDob(dob);
  const safeAge = age >= 10 && age <= 90 ? age : 26;
  let normalizedPhone = '+201000000000';
  if (typeof phone === 'string' && phone.trim()) {
    const phoneResult = validateAndNormalizeEgyptianPhone(
      phone,
      typeof countryCode === 'string' && countryCode.trim() ? countryCode.trim() : '+20'
    );
    if (!phoneResult.valid) {
      res.status(400).json({ error: phoneResult.error || 'Invalid Egyptian mobile number.' });
      return;
    }
    normalizedPhone = phoneResult.normalized;
  }

  const fbResult = await createOrSyncFirebaseRegularAdmin({
    email: cleanEmail,
    password: cleanPassword,
    displayName: cleanName,
    actorUid: req.user!.firebase_uid || req.user!.id,
  });

  const id = `adm-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const pwHash = hashPassword(cleanPassword);

  db.prepare(`
    INSERT INTO users (
      id, full_name, email, password_hash, firebase_uid, date_of_birth, age, phone,
      class_name, student_number, avatar_url, about_me, role,
      birthday_visibility, theme_preference, email_notifications,
      whatsapp_notifications, whatsapp_consent, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, '/src/assets/images/avatar_student_male_1796548481406.jpg', 'Class Administrator', 'admin', 'hidden', 'light', 1, 0, 0, ?, ?)
  `).run(
    id,
    cleanName.slice(0, 100),
    cleanEmail,
    pwHash,
    fbResult.uid,
    dob,
    safeAge,
    normalizedPhone,
    String(className || 'YEAR 10 – CLASS 10 D').trim().slice(0, 60),
    now,
    now
  );

  logModerationAudit({
    actor: req.user!,
    actionPerformed: 'create_regular_admin',
    targetType: 'user',
    targetId: id,
    affectedUserId: id,
    affectedUserName: cleanName,
    reason: `Created Regular Administrator account (${cleanEmail})`,
  });

  const created = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as AuthUser;
  res.status(201).json({
    admin: toSafeAuthUser(created),
    firebaseClaimsSynced: fbResult.synced,
  });
});

app.post('/api/admin/students/:id/reset-password', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
  const newPassword = String(req.body?.newPassword || '');
  if (newPassword.length < 8) {
    res.status(400).json({ error: 'Temporary password must be at least 8 characters.' });
    return;
  }
  const target = db.prepare('SELECT id, full_name, role FROM users WHERE id = ?').get(req.params.id) as
    | { id: string; full_name: string; role: string }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'Student not found.' });
    return;
  }
  if (target.role === 'super_admin') {
    res.status(403).json({ error: 'Super Administrator credentials cannot be modified via temporary passwords.' });
    return;
  }
  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
    hashPassword(newPassword),
    new Date().toISOString(),
    req.params.id
  );
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.params.id);
  logModerationAudit({
    actor: req.user!,
    actionPerformed: 'reset_student_password',
    targetType: 'user',
    targetId: target.id,
    affectedUserId: target.id,
    affectedUserName: target.full_name,
    reason: 'Temporary password issued by Super Administrator',
  });
  res.json({ ok: true });
});

app.get('/api/admin/student-numbers', requireAuth, requireAdmin, (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const rows = db.prepare(`
    SELECT id, firebase_uid, full_name, class_name, student_number, role, created_at, updated_at
    FROM users
    WHERE COALESCE(is_deleted, 0) = 0
    ORDER BY CASE WHEN student_number IS NULL THEN 0 ELSE 1 END, full_name ASC
  `).all() as Array<{
    id: string;
    firebase_uid: string | null;
    full_name: string;
    class_name: string;
    student_number: string | null;
    role: 'student' | 'admin';
    created_at: string;
    updated_at: string;
  }>;

  const filtered = q
    ? rows.filter(
        (r) =>
          r.full_name.toLowerCase().includes(q) ||
          (r.student_number || 'pending student number').toLowerCase().includes(q)
      )
    : rows;

  res.json({ students: filtered });
});

app.post('/api/admin/student-numbers/generate', requireAuth, requireAdmin, (_req, res) => {
  const existing = db.prepare('SELECT student_number FROM users WHERE student_number IS NOT NULL').all() as Array<{
    student_number: string;
  }>;
  const usedSet = new Set(existing.map((r) => r.student_number.toUpperCase()));
  let maxSeq = 0;
  for (const r of existing) {
    const match = r.student_number.match(/(\d+)$/);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxSeq && n < 10000) maxSeq = n;
    }
  }
  let seq = maxSeq + 1;
  let candidate = `SFIS-10D-${String(seq).padStart(3, '0')}`;
  while (usedSet.has(candidate.toUpperCase())) {
    seq++;
    candidate = `SFIS-10D-${String(seq).padStart(3, '0')}`;
  }
  res.json({ generatedNumber: candidate });
});

app.patch('/api/admin/students/:id/student-number', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const targetId = req.params.id;
  const rawNumber = req.body?.studentNumber;
  const reassign = req.body?.reassign === true;

  const target = db.prepare('SELECT id, firebase_uid, full_name, student_number FROM users WHERE id = ?').get(targetId) as
    | { id: string; firebase_uid: string | null; full_name: string; student_number: string | null }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'Student not found.' });
    return;
  }

  const now = new Date().toISOString();

  if (rawNumber === null || rawNumber === undefined || String(rawNumber).trim() === '') {
    db.prepare('UPDATE users SET student_number = NULL, updated_at = ? WHERE id = ?').run(now, targetId);
    const updated = db.prepare(
      'SELECT id, firebase_uid, full_name, class_name, student_number, role, created_at, updated_at FROM users WHERE id = ?'
    ).get(targetId);
    res.json({ student: updated });
    return;
  }

  const cleanNumber = String(rawNumber).trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9\-_]{1,39}$/.test(cleanNumber)) {
    res.status(400).json({
      error: 'Student number must be 2–40 characters using letters, numbers, hyphens, or underscores (e.g., SFIS-10D-001).',
    });
    return;
  }

  const existingHolder = db.prepare(
    'SELECT id, firebase_uid, full_name FROM users WHERE LOWER(student_number) = LOWER(?) AND id != ?'
  ).get(cleanNumber, targetId) as { id: string; firebase_uid: string | null; full_name: string } | undefined;

  if (existingHolder && !reassign) {
    res.status(409).json({
      error: `Student number "${cleanNumber}" is already assigned to ${existingHolder.full_name}. Enable "Reassign if already assigned" to transfer it.`,
      conflictHolder: existingHolder,
    });
    return;
  }

  try {
    db.exec('BEGIN TRANSACTION;');
    if (existingHolder && reassign) {
      db.prepare('UPDATE users SET student_number = NULL, updated_at = ? WHERE id = ?').run(now, existingHolder.id);
    }
    db.prepare('UPDATE users SET student_number = ?, updated_at = ? WHERE id = ?').run(cleanNumber, now, targetId);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    console.error('Student number assignment error:', err);
    res.status(409).json({ error: 'Could not assign student number because it conflicts with an existing record.' });
    return;
  }

  if (existingHolder && reassign) {
    void dispatchNotificationToUser({
      userId: existingHolder.id,
      type: 'system',
      title: 'Student Number Reassigned',
      body: `Your previous student number (${cleanNumber}) has been reassigned by Class Administration. Your account status is now Pending Student Number until a new number is issued.`,
      linkPage: 'profile',
    });
  }

  void dispatchNotificationToUser({
    userId: targetId,
    type: 'system',
    title: `Student Number Assigned: ${cleanNumber}`,
    body: `Class Administration has assigned your official Year 10 Class 10 D Student Number: ${cleanNumber}.`,
    linkPage: 'profile',
  });

  const updated = db.prepare(
    'SELECT id, firebase_uid, full_name, class_name, student_number, role, created_at, updated_at FROM users WHERE id = ?'
  ).get(targetId);

  res.json({
    student: updated,
    reassignedFromName: existingHolder && reassign ? existingHolder.full_name : undefined,
    reassignedFromFirebaseUid: existingHolder && reassign ? existingHolder.firebase_uid || null : undefined,
  });
});

app.get('/api/admin/reports', requireAuth, requireAdmin, (_req, res) => {
  const reports = db.prepare(`
    SELECT r.*, u.full_name as reporter_name, ru.full_name as reported_user_name,
      ru.community_status as reported_user_community_status,
      ru.messaging_blocked as reported_user_messaging_blocked,
      ru.moderation_warnings as reported_user_warnings,
      g.name as group_name
    FROM moderation_reports r
    JOIN users u ON u.id = r.reporter_id
    LEFT JOIN users ru ON ru.id = r.reported_user_id
    LEFT JOIN study_groups g ON g.id = COALESCE(r.group_id, CASE WHEN r.target_type = 'group' THEN r.target_id ELSE NULL END)
    ORDER BY r.created_at DESC
    LIMIT 150
  `).all();
  res.json({ reports });
});

app.patch('/api/admin/reports/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const status = req.body?.status;
  if (!['open', 'under_review', 'resolved', 'dismissed'].includes(status)) {
    res.status(400).json({ error: 'Invalid status' });
    return;
  }
  const existing = db.prepare('SELECT * FROM moderation_reports WHERE id = ?').get(req.params.id) as
    | { id: string; target_type: string; target_id: string; reported_user_id?: string | null }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Moderation report not found.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE moderation_reports
    SET status = ?, reviewed_by = ?, reviewed_by_name = ?, reviewed_by_role = ?, reviewed_at = ?
    WHERE id = ?
  `).run(
    status,
    req.user!.id,
    req.user!.full_name,
    isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    now,
    req.params.id
  );
  logModerationAudit({
    actor: req.user!,
    actionPerformed: `report_status_${status}`,
    targetType: existing.target_type,
    targetId: existing.target_id,
    affectedUserId: existing.reported_user_id || null,
    reason: String(req.body?.notes || `Marked moderation report ${status}`),
    moderationCaseId: existing.id,
  });
  res.json({ ok: true });
});

// ==================== CLASS SETTINGS, GLOBAL THEME & FINAL IGCSE EXAM COUNTDOWN ====================
app.get('/api/public/global-theme', (_req, res) => {
  res.json(getGlobalThemePayload());
});

app.patch('/api/super-admin/global-theme', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
  const {
    active_theme,
    birthday_system_enabled,
    birthday_celebration_headline,
    birthday_celebration_message,
  } = req.body ?? {};
  const now = new Date().toISOString();
  const upsert = db.prepare(`
    INSERT INTO class_settings (key, value, updated_by, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
  `);

  if (active_theme !== undefined) {
    if (!['classic', 'christmas', 'ramadan', 'birthday'].includes(String(active_theme))) {
      res.status(400).json({ error: 'Invalid global theme. Choose classic, christmas, ramadan, or birthday.' });
      return;
    }
    upsert.run('global_theme', String(active_theme), req.user!.id, now);
  }

  if (typeof birthday_system_enabled === 'boolean') {
    upsert.run('birthday_system_enabled', birthday_system_enabled ? 'true' : 'false', req.user!.id, now);
  }

  if (typeof birthday_celebration_headline === 'string') {
    const clean = birthday_celebration_headline.trim().slice(0, 160);
    if (clean) upsert.run('birthday_celebration_headline', clean, req.user!.id, now);
  }

  if (typeof birthday_celebration_message === 'string') {
    const clean = birthday_celebration_message.trim().slice(0, 400);
    if (clean) upsert.run('birthday_celebration_message', clean, req.user!.id, now);
  }

  const nextTheme = getGlobalThemePayload();
  logModerationAudit({
    actor: req.user!,
    actionPerformed: 'update_global_theme_control_center',
    targetType: 'settings',
    targetId: 'global_theme',
    reason: `Updated Global Theme to ${nextTheme.active_theme} (Birthday System: ${nextTheme.birthday_system_enabled ? 'ON' : 'OFF'})`,
  });

  broadcastToAllWs({
    event: 'theme:global-updated',
    globalTheme: nextTheme,
  });

  res.json(nextTheme);
});

app.get('/api/birthday-celebration/status', requireAuth, (req: AuthedRequest, res) => {
  const rawLocalDate = typeof req.query.localDate === 'string' ? req.query.localDate.trim() : '';
  const fallbackLocalDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
  const localDate = /^\d{4}-\d{2}-\d{2}$/.test(rawLocalDate) ? rawLocalDate : fallbackLocalDate;
  const localYear = Number(localDate.slice(0, 4));
  const localMonthDay = localDate.slice(5, 10);

  const themeCfg = getGlobalThemePayload();
  const dob = String(req.user!.date_of_birth || '').trim();
  const dobMonthDay = dob.length >= 10 ? dob.slice(5, 10) : '';
  const birthYear = dob.length >= 4 ? Number(dob.slice(0, 4)) : NaN;
  const ageTurning = !Number.isNaN(birthYear) && birthYear > 1900 ? localYear - birthYear : null;
  const matchesToday = Boolean(dobMonthDay) && dobMonthDay === localMonthDay;
  const alreadyCelebratedThisYear = Number(req.user!.birthday_celebrated_year || 0) === localYear;

  res.json({
    shouldCelebrate:
      Boolean(themeCfg.birthday_system_enabled) &&
      matchesToday &&
      !alreadyCelebratedThisYear,
    matchesToday,
    alreadyCelebratedThisYear,
    birthdaySystemEnabled: Boolean(themeCfg.birthday_system_enabled),
    celebrationYear: localYear,
    localDate,
    recipientName: req.user!.full_name,
    ageTurning,
    headline: themeCfg.birthday_celebration_headline,
    customMessage: themeCfg.birthday_celebration_message,
  });
});

app.post('/api/birthday-celebration/acknowledge', requireAuth, (req: AuthedRequest, res) => {
  const rawLocalDate = typeof req.body?.localDate === 'string' ? req.body.localDate.trim() : '';
  const fallbackLocalDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
  const localDate = /^\d{4}-\d{2}-\d{2}$/.test(rawLocalDate) ? rawLocalDate : fallbackLocalDate;
  const reqYear = Number(req.body?.year ?? localDate.slice(0, 4));
  if (!Number.isInteger(reqYear) || reqYear < 2024 || reqYear > 2100) {
    res.status(400).json({ error: 'Invalid celebration year.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare('UPDATE users SET birthday_celebrated_year = ?, updated_at = ? WHERE id = ?').run(
    reqYear,
    now,
    req.user!.id
  );

  res.json({ ok: true, celebratedYear: reqYear, localDate });
});

app.get('/api/super-admin/birthday-system/summary', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
  const rawLocalDate = typeof req.query.localDate === 'string' ? req.query.localDate.trim() : '';
  const fallbackLocalDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
  const localDate = /^\d{4}-\d{2}-\d{2}$/.test(rawLocalDate) ? rawLocalDate : fallbackLocalDate;
  const localMonthDay = localDate.slice(5, 10);

  const users = db
    .prepare(
      'SELECT id, full_name, date_of_birth, birthday_visibility, birthday_celebrated_year FROM users WHERE COALESCE(is_deleted, 0) = 0'
    )
    .all() as Array<{
    id: string;
    full_name: string;
    date_of_birth: string;
    birthday_visibility: string;
    birthday_celebrated_year: number | null;
  }>;

  const totalRegistered = users.length;
  const withDob = users.filter((u) => /^\d{4}-\d{2}-\d{2}$/.test(String(u.date_of_birth || '')));
  const todayCelebrants = withDob
    .filter((u) => u.date_of_birth.slice(5, 10) === localMonthDay)
    .map((u) => ({
      id: u.id,
      full_name: u.full_name,
      celebrated_this_year: Number(u.birthday_celebrated_year || 0) === Number(localDate.slice(0, 4)),
    }));

  res.json({
    localDate,
    totalStudents: totalRegistered,
    studentsWithSavedDob: withDob.length,
    todayCelebrants,
  });
});

app.get('/api/public/exam-countdown', (_req, res) => {
  res.json(getClassSettingsPayload());
});

app.get('/api/class-settings', requireAuth, (_req, res) => {
  res.json(getClassSettingsPayload());
});

app.patch('/api/class-settings', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
  const {
    final_exam_target_iso,
    final_exam_label,
    final_exam_zero_message,
    class_year_group,
    class_programme,
    class_session,
    class_country,
  } = req.body ?? {};
  const now = new Date().toISOString();
  const upsert = db.prepare(`
    INSERT INTO class_settings (key, value, updated_by, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
  `);

  if (typeof final_exam_target_iso === 'string') {
    const trimmed = final_exam_target_iso.trim();
    if (trimmed !== '') {
      const parsed = new Date(trimmed);
      if (Number.isNaN(parsed.getTime())) {
        res.status(400).json({ error: 'Invalid target date/time format for Final IGCSE Exam Countdown.' });
        return;
      }
      upsert.run('final_exam_target_iso', parsed.toISOString(), req.user!.id, now);
    } else {
      upsert.run('final_exam_target_iso', '', req.user!.id, now);
    }
  }

  if (typeof final_exam_label === 'string' && final_exam_label.trim()) {
    upsert.run('final_exam_label', final_exam_label.trim().slice(0, 120), req.user!.id, now);
  }
  if (typeof final_exam_zero_message === 'string' && final_exam_zero_message.trim()) {
    upsert.run('final_exam_zero_message', final_exam_zero_message.trim().slice(0, 260), req.user!.id, now);
  }
  if (typeof class_year_group === 'string' && class_year_group.trim()) {
    upsert.run('class_year_group', class_year_group.trim().slice(0, 40), req.user!.id, now);
  }
  if (typeof class_programme === 'string' && class_programme.trim()) {
    upsert.run('class_programme', class_programme.trim().slice(0, 40), req.user!.id, now);
  }
  if (typeof class_session === 'string' && class_session.trim()) {
    upsert.run('class_session', class_session.trim().slice(0, 40), req.user!.id, now);
  }
  if (typeof class_country === 'string' && class_country.trim()) {
    upsert.run('class_country', class_country.trim().slice(0, 60), req.user!.id, now);
  }

  logModerationAudit({
    actor: req.user!,
    actionPerformed: 'update_website_settings',
    targetType: 'settings',
    targetId: 'class_settings',
    reason: 'Updated website cohort & exam countdown settings',
  });

  res.json(getClassSettingsPayload());
});

// ==================== LEADERBOARD, POINTS & BADGES ====================
app.get('/api/leaderboard', requireAuth, (req: AuthedRequest, res) => {
  const users = db.prepare(`
    SELECT id, full_name, class_name, student_number, avatar_url, role, points
    FROM users
    WHERE COALESCE(is_deleted, 0) = 0
    ORDER BY points DESC, full_name ASC
  `).all() as Array<{
    id: string;
    full_name: string;
    class_name: string;
    student_number: string;
    avatar_url: string;
    role: 'student' | 'admin' | 'super_admin';
    points: number;
  }>;

  const badgeRows = db.prepare(`
    SELECT user_id, badge_id, unlocked_at, awarded_by_name, reason_message, is_manual
    FROM student_badges
  `).all() as Array<{
    user_id: string;
    badge_id: string;
    unlocked_at: string;
    awarded_by_name: string;
    reason_message: string;
    is_manual: number;
  }>;
  const hwRows = db.prepare('SELECT user_id, COUNT(*) as c FROM homework_completions GROUP BY user_id').all() as Array<{
    user_id: string;
    c: number;
  }>;
  const quizRows = db.prepare(
    "SELECT user_id, COUNT(DISTINCT quiz_id) as c FROM quiz_attempts WHERE status = 'completed' GROUP BY user_id"
  ).all() as Array<{ user_id: string; c: number }>;

  const badgeMap = new Map<string, string[]>();
  const myUnlockedBadges: Array<{
    badge_id: string;
    unlocked_at: string;
    awarded_by_name: string;
    reason_message: string;
    is_manual: number;
  }> = [];
  for (const b of badgeRows) {
    const arr = badgeMap.get(b.user_id) || [];
    arr.push(b.badge_id);
    badgeMap.set(b.user_id, arr);
    if (b.user_id === req.user!.id) {
      myUnlockedBadges.push({
        badge_id: b.badge_id,
        unlocked_at: b.unlocked_at,
        awarded_by_name: b.awarded_by_name || 'System',
        reason_message: b.reason_message || '',
        is_manual: Number(b.is_manual || 0),
      });
    }
  }

  const hwMap = new Map(hwRows.map((r) => [r.user_id, Number(r.c)]));
  const quizMap = new Map(quizRows.map((r) => [r.user_id, Number(r.c)]));

  const enriched = users
    .map((u) => {
      const badges = badgeMap.get(u.id) || [];
      return {
        id: u.id,
        full_name: u.full_name,
        class_name: u.class_name,
        student_number: u.student_number,
        avatar_url: u.avatar_url,
        role: u.role,
        points: Number(u.points || 0),
        badges,
        badgeCount: badges.length,
        homeworkCompleted: hwMap.get(u.id) || 0,
        quizzesCompleted: quizMap.get(u.id) || 0,
      };
    })
    .sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      const bAct = b.homeworkCompleted + b.quizzesCompleted;
      const aAct = a.homeworkCompleted + a.quizzesCompleted;
      if (bAct !== aAct) return bAct - aAct;
      return a.full_name.localeCompare(b.full_name);
    })
    .map((entry, idx) => ({ ...entry, rank: idx + 1 }));

  const myLedger = db.prepare(`
    SELECT id, action_key, points, reason, category,
           previous_points, new_points, admin_name, tx_type, created_at
    FROM points_ledger
    WHERE user_id = ?
    ORDER BY created_at DESC
    LIMIT 100
  `).all(req.user!.id);

  res.json({
    leaderboard: enriched,
    badgeCatalog: getAllBadgesCatalog(),
    myProfileStats: getUserStatsForBadges(req.user!.id),
    myLedger,
    myUnlockedBadges,
  });
});

app.get('/api/profile/activity', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const badgeCatalog = getAllBadgesCatalog();
  const unlockedBadges = db.prepare(`
    SELECT badge_id, unlocked_at, awarded_by_name, reason_message, is_manual
    FROM student_badges
    WHERE user_id = ?
    ORDER BY unlocked_at DESC
  `).all(userId);
  const ledger = db.prepare(`
    SELECT id, action_key, points, reason, category,
           previous_points, new_points, admin_name, tx_type, created_at
    FROM points_ledger
    WHERE user_id = ?
    ORDER BY created_at DESC
    LIMIT 100
  `).all(userId);

  const rankRow = db.prepare(`
    SELECT COUNT(*) + 1 as rank
    FROM users
    WHERE points > (SELECT points FROM users WHERE id = ?)
  `).get(userId) as { rank: number } | undefined;

  res.json({
    points: Number(req.user!.points || 0),
    rank: Number(rankRow?.rank || 1),
    badgeCatalog,
    unlockedBadges,
    ledger,
  });
});

// ==================== SUPER ADMIN REWARDS MANAGEMENT ====================
app.get('/api/super-admin/rewards/overview', requireAuth, requireSuperAdmin, (_req: AuthedRequest, res) => {
  const users = db.prepare(`
    SELECT id, full_name, email, firebase_uid, student_number, class_name, avatar_url, role, points
    FROM users
    ORDER BY points DESC, full_name ASC
  `).all() as Array<{
    id: string;
    full_name: string;
    email: string;
    firebase_uid: string | null;
    student_number: string | null;
    class_name: string;
    avatar_url: string;
    role: 'student' | 'admin' | 'super_admin';
    points: number;
  }>;

  const studentBadgeRows = db.prepare(`
    SELECT user_id, badge_id, unlocked_at, awarded_by_name, reason_message, is_manual
    FROM student_badges
    ORDER BY unlocked_at DESC
  `).all() as Array<{
    user_id: string;
    badge_id: string;
    unlocked_at: string;
    awarded_by_name: string;
    reason_message: string;
    is_manual: number;
  }>;

  const badgeByUser = new Map<
    string,
    Array<{
      badge_id: string;
      unlocked_at: string;
      awarded_by_name: string;
      reason_message: string;
      is_manual: number;
    }>
  >();

  for (const row of studentBadgeRows) {
    const arr = badgeByUser.get(row.user_id) || [];
    arr.push({
      badge_id: row.badge_id,
      unlocked_at: row.unlocked_at,
      awarded_by_name: row.awarded_by_name || 'System',
      reason_message: row.reason_message || '',
      is_manual: Number(row.is_manual || 0),
    });
    badgeByUser.set(row.user_id, arr);
  }

  const students = users.map((u) => ({
    ...u,
    points: Number(u.points || 0),
    badges: badgeByUser.get(u.id) || [],
  }));

  const auditLog = db.prepare(`
    SELECT * FROM reward_audit_log
    ORDER BY created_at DESC
    LIMIT 300
  `).all();

  res.json({
    students,
    badgeCatalog: getAllBadgesCatalog(),
    auditLog,
  });
});

app.get('/api/super-admin/rewards/students/:id/history', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
  const targetId = String(req.params.id);
  const student = db.prepare(`
    SELECT id, full_name, email, firebase_uid, student_number, class_name, avatar_url, role, points
    FROM users WHERE id = ?
  `).get(targetId) as { id: string; points: number } | undefined;
  if (!student) {
    res.status(404).json({ error: 'Student not found.' });
    return;
  }

  const ledger = db.prepare(`
    SELECT id, action_key, points, reason, category,
           previous_points, new_points, admin_id, admin_name, tx_type, created_at
    FROM points_ledger
    WHERE user_id = ?
    ORDER BY created_at DESC
    LIMIT 500
  `).all(targetId);

  const badges = db.prepare(`
    SELECT badge_id, unlocked_at, awarded_by_name, reason_message, is_manual
    FROM student_badges
    WHERE user_id = ?
    ORDER BY unlocked_at DESC
  `).all(targetId);

  const auditLog = db.prepare(`
    SELECT * FROM reward_audit_log
    WHERE target_user_id = ?
    ORDER BY created_at DESC
    LIMIT 300
  `).all(targetId);

  res.json({ student, ledger, badges, auditLog });
});

app.post('/api/super-admin/rewards/students/:id/points', requireAuth, requireSuperAdmin, async (req: AuthedRequest, res) => {
  const targetId = String(req.params.id);
  const mode = String(req.body?.mode || '').trim();
  const amount = Number(req.body?.amount);
  const reason = String(req.body?.reason || '').trim();
  const idempotencyKey = typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey : undefined;

  if (!['add', 'deduct', 'set'].includes(mode)) {
    res.status(400).json({ error: 'Mode must be add, deduct, or set.' });
    return;
  }

  try {
    const result = await applyManualPointsAdjustment({
      targetUserId: targetId,
      mode: mode as 'add' | 'deduct' | 'set',
      amount,
      reason,
      adminUser: { id: req.user!.id, full_name: req.user!.full_name },
      idempotencyKey,
    });
    res.status(201).json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to update student points.';
    res.status(msg === 'Student not found.' ? 404 : 400).json({ error: msg });
  }
});

app.post('/api/super-admin/rewards/students/:id/badges', requireAuth, requireSuperAdmin, async (req: AuthedRequest, res) => {
  const targetId = String(req.params.id);
  const badgeIds = Array.isArray(req.body?.badgeIds)
    ? req.body.badgeIds.map((x: unknown) => String(x))
    : req.body?.badgeId
      ? [String(req.body.badgeId)]
      : [];
  const personalMessage = String(req.body?.personalMessage || '').trim();
  const idempotencyKey = typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey : undefined;

  try {
    const result = await awardManualBadges({
      targetUserId: targetId,
      badgeIds,
      personalMessage,
      adminUser: { id: req.user!.id, full_name: req.user!.full_name },
      idempotencyKey,
    });
    res.status(201).json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to award badges.';
    res.status(msg === 'Student not found.' ? 404 : 400).json({ error: msg });
  }
});

app.delete('/api/super-admin/rewards/students/:id/badges/:badgeId', requireAuth, requireSuperAdmin, async (req: AuthedRequest, res) => {
  try {
    const result = await revokeStudentBadge({
      targetUserId: String(req.params.id),
      badgeId: String(req.params.badgeId),
      reason: String(req.body?.reason || req.query?.reason || '').trim(),
      adminUser: { id: req.user!.id, full_name: req.user!.full_name },
    });
    res.json({ ok: true, targetFirebaseUid: result.targetFirebaseUid });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Could not remove badge.';
    res.status(msg === 'Student not found.' ? 404 : 400).json({ error: msg });
  }
});

app.post('/api/super-admin/rewards/students/:id/reset-points', requireAuth, requireSuperAdmin, async (req: AuthedRequest, res) => {
  try {
    const result = await resetStudentPointsPermanent({
      targetUserId: String(req.params.id),
      reason: String(req.body?.reason || '').trim(),
      adminUser: { id: req.user!.id, full_name: req.user!.full_name },
    });
    res.json({
      ok: true,
      targetFirebaseUid: result.targetFirebaseUid,
      ledgerId: result.ledgerId,
      previousPoints: result.previousPoints,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Could not reset points.';
    res.status(msg === 'Student not found.' ? 404 : 400).json({ error: msg });
  }
});

const ALLOWED_BADGE_ICONS = new Set([
  'Award',
  'Crown',
  'Trophy',
  'Star',
  'Sparkles',
  'Medal',
  'ShieldCheck',
  'Flame',
  'Rocket',
  'Heart',
  'BookOpen',
  'GraduationCap',
  'Zap',
  'Target',
  'Compass',
]);
const ALLOWED_BADGE_CATEGORIES = new Set<BadgeCategory>([
  'milestone',
  'homework',
  'quiz',
  'study',
  'community',
  'excellence',
  'leadership',
]);
const ALLOWED_BADGE_RARITIES = new Set<BadgeRarity>(['common', 'rare', 'epic', 'legendary']);

app.post('/api/super-admin/rewards/badges', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 64);
  const description = String(req.body?.description || '').trim().slice(0, 220);
  const iconRaw = String(req.body?.icon || 'Award').trim();
  const categoryRaw = String(req.body?.category || 'excellence').trim() as BadgeCategory;
  const rarityRaw = String(req.body?.rarity || 'rare').trim() as BadgeRarity;

  if (name.length < 2 || description.length < 5) {
    res.status(400).json({ error: 'Custom badge name (2+ chars) and description (5+ chars) are required.' });
    return;
  }

  const icon = ALLOWED_BADGE_ICONS.has(iconRaw) ? iconRaw : 'Award';
  const category = ALLOWED_BADGE_CATEGORIES.has(categoryRaw) ? categoryRaw : 'excellence';
  const rarity = ALLOWED_BADGE_RARITIES.has(rarityRaw) ? rarityRaw : 'rare';

  const id = `custom_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO custom_badges (
      id, name, description, icon, category, rarity, target_count,
      created_by_id, created_by_name, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
  `).run(id, name, description, icon, category, rarity, req.user!.id, req.user!.full_name, now);

  db.prepare(`
    INSERT INTO reward_audit_log (
      id, idempotency_key, target_user_id, target_user_name, target_student_number,
      action_type, previous_points, points_delta, new_points,
      badge_id, badge_name, badge_rarity, reason, admin_id, admin_name, created_at
    ) VALUES (?, NULL, ?, ?, NULL, 'badge_create', NULL, NULL, NULL, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    `audit-${crypto.randomUUID()}`,
    req.user!.id,
    'Class 10 D Catalog',
    id,
    name,
    rarity,
    description,
    req.user!.id,
    req.user!.full_name,
    now
  );

  res.status(201).json({
    badge: {
      id,
      name,
      description,
      icon,
      category,
      rarity,
      targetCount: 1,
      isCustom: true,
      createdAt: now,
    },
  });
});

app.delete('/api/super-admin/rewards/badges/:badgeId', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
  const badgeId = String(req.params.badgeId);
  if (BADGE_CATALOG.some((b) => b.id === badgeId)) {
    res.status(400).json({ error: 'Built-in achievement badges cannot be deleted.' });
    return;
  }
  const existing = db.prepare('SELECT id FROM custom_badges WHERE id = ?').get(badgeId);
  if (!existing) {
    res.status(404).json({ error: 'Custom badge not found.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare('UPDATE custom_badges SET is_deleted = 1, deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ?').run(
    now,
    req.user!.id,
    now,
    badgeId
  );
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'soft_delete',
    entityType: 'badge',
    entityId: badgeId,
    entityTitle: badgeId,
  });
  res.json({ ok: true });
});

// Legacy admin points/badges routes locked strictly to Super Admin with full audit trail
app.post('/api/admin/students/:id/award-points', requireAuth, requireSuperAdmin, async (req: AuthedRequest, res) => {
  const targetId = String(req.params.id);
  const pts = Number(req.body?.points);
  const reason = String(req.body?.reason || '').trim();
  if (!Number.isInteger(pts) || pts === 0 || pts < -500 || pts > 500 || !reason) {
    res.status(400).json({ error: 'Points must be a non-zero integer between -500 and 500 with a clear reason.' });
    return;
  }
  try {
    const result = await applyManualPointsAdjustment({
      targetUserId: targetId,
      mode: pts > 0 ? 'add' : 'deduct',
      amount: Math.abs(pts),
      reason,
      adminUser: { id: req.user!.id, full_name: req.user!.full_name },
      idempotencyKey: typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey : undefined,
    });
    res.status(201).json({ totalPoints: result.newPoints, newBadges: result.newBadges });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to adjust points.';
    res.status(msg === 'Student not found.' ? 404 : 400).json({ error: msg });
  }
});

app.post('/api/admin/students/:id/badges', requireAuth, requireSuperAdmin, async (req: AuthedRequest, res) => {
  const targetId = String(req.params.id);
  const badgeId = String(req.body?.badgeId || '').trim();
  const personalMessage = String(req.body?.personalMessage || '').trim();
  try {
    await awardManualBadges({
      targetUserId: targetId,
      badgeIds: [badgeId],
      personalMessage,
      adminUser: { id: req.user!.id, full_name: req.user!.full_name },
    });
    res.status(201).json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Could not award badge.';
    res.status(msg === 'Student not found.' ? 404 : 400).json({ error: msg });
  }
});

app.delete('/api/admin/students/:id/badges/:badgeId', requireAuth, requireSuperAdmin, async (req: AuthedRequest, res) => {
  try {
    await revokeStudentBadge({
      targetUserId: String(req.params.id),
      badgeId: String(req.params.badgeId),
      adminUser: { id: req.user!.id, full_name: req.user!.full_name },
    });
    res.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Could not remove badge.';
    res.status(msg === 'Student not found.' ? 404 : 400).json({ error: msg });
  }
});

app.post('/api/admin/students/:id/reset-points', requireAuth, requireSuperAdmin, async (req: AuthedRequest, res) => {
  try {
    await resetStudentPointsPermanent({
      targetUserId: String(req.params.id),
      reason: String(req.body?.reason || '').trim(),
      adminUser: { id: req.user!.id, full_name: req.user!.full_name },
    });
    res.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Could not reset points.';
    res.status(msg === 'Student not found.' ? 404 : 400).json({ error: msg });
  }
});

// ==================== POP QUIZZES SYSTEM ====================
function normalizeAnswer(val: string): string {
  return String(val || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

app.get('/api/quizzes', requireAuth, (req: AuthedRequest, res) => {
  const isAdmin = isAdminRoleUser(req.user);
  const quizzes = db.prepare(`
    SELECT q.*, s.name as subject_name, s.board, s.accent_color
    FROM quizzes q
    JOIN subjects s ON s.id = q.subject_id
    WHERE COALESCE(q.is_deleted, 0) = 0 AND COALESCE(s.is_deleted, 0) = 0
      ${isAdmin ? '' : "AND q.status != 'draft'"}
    ORDER BY q.created_at DESC
  `).all() as Array<{
    id: string;
    subject_id: string;
    subject_name: string;
    board: string;
    accent_color: string;
    topic: string;
    title: string;
    description: string;
    duration_minutes: number;
    status: 'draft' | 'published' | 'scheduled';
    scheduled_at: string;
    points_reward: number;
    created_at: string;
    updated_at: string;
  }>;

  const nowMs = Date.now();
  const enriched = quizzes.map((q) => {
    const qMeta = db.prepare(
      'SELECT COUNT(*) as c, COALESCE(SUM(marks), 0) as totalMarks FROM quiz_questions WHERE quiz_id = ?'
    ).get(q.id) as { c: number; totalMarks: number };
    const myStats = db.prepare(`
      SELECT COUNT(*) as attempts, MAX(percentage) as bestPct, MAX(score) as bestScore, MAX(submitted_at) as lastAt
      FROM quiz_attempts
      WHERE quiz_id = ? AND user_id = ? AND status = 'completed'
    `).get(q.id, req.user!.id) as {
      attempts: number;
      bestPct: number | null;
      bestScore: number | null;
      lastAt: string | null;
    };

    const schedMs = q.scheduled_at ? new Date(q.scheduled_at).getTime() : 0;
    const isOpenNow =
      q.status === 'published' || (q.status === 'scheduled' && schedMs > 0 && schedMs <= nowMs);

    return {
      ...q,
      questionCount: Number(qMeta?.c || 0),
      totalMarks: Number(qMeta?.totalMarks || 0),
      myAttemptCount: Number(myStats?.attempts || 0),
      myBestPercentage: myStats?.bestPct !== null ? Number(myStats.bestPct) : null,
      myBestScore: myStats?.bestScore !== null ? Number(myStats.bestScore) : null,
      myLastAttemptAt: myStats?.lastAt || null,
      isOpenNow,
    };
  });

  res.json({ quizzes: enriched });
});

app.get('/api/quizzes/history/me', requireAuth, (req: AuthedRequest, res) => {
  const attempts = db.prepare(`
    SELECT a.id, a.quiz_id, a.started_at, a.submitted_at, a.score, a.max_score, a.percentage, a.points_awarded,
      q.title as quiz_title, q.topic, q.subject_id, s.name as subject_name, s.board
    FROM quiz_attempts a
    JOIN quizzes q ON q.id = a.quiz_id
    JOIN subjects s ON s.id = q.subject_id
    WHERE a.user_id = ? AND a.status = 'completed' AND COALESCE(q.is_deleted, 0) = 0 AND COALESCE(s.is_deleted, 0) = 0
    ORDER BY a.submitted_at DESC
    LIMIT 60
  `).all(req.user!.id) as Array<{
    id: string;
    quiz_id: string;
    started_at: string;
    submitted_at: string;
    score: number;
    max_score: number;
    percentage: number;
    points_awarded: number;
    quiz_title: string;
    topic: string;
    subject_id: string;
    subject_name: string;
    board: string;
  }>;

  const uniqueQuizzesCompleted = new Set(attempts.map((a) => a.quiz_id)).size;
  const averagePercentage =
    attempts.length > 0
      ? Math.round(attempts.reduce((sum, a) => sum + Number(a.percentage || 0), 0) / attempts.length)
      : 0;
  const bestPercentage =
    attempts.length > 0 ? Math.max(...attempts.map((a) => Number(a.percentage || 0))) : 0;

  res.json({
    attempts,
    summary: {
      totalAttempts: attempts.length,
      uniqueQuizzesCompleted,
      averagePercentage,
      bestPercentage,
    },
  });
});

app.get('/api/quizzes/:id/manage', requireAuth, requireAdmin, (req, res) => {
  const quiz = db.prepare('SELECT * FROM quizzes WHERE id = ? AND COALESCE(is_deleted, 0) = 0').get(req.params.id);
  if (!quiz) {
    res.status(404).json({ error: 'Quiz not found.' });
    return;
  }
  const questions = db.prepare(
    'SELECT * FROM quiz_questions WHERE quiz_id = ? ORDER BY sort_order ASC'
  ).all(req.params.id) as Array<{
    id: string;
    quiz_id: string;
    sort_order: number;
    question_type: 'mcq' | 'true_false' | 'short_answer';
    prompt: string;
    options_json: string;
    correct_answer: string;
    explanation: string;
    marks: number;
  }>;

  res.json({
    quiz,
    questions: questions.map((q) => ({
      ...q,
      options: (() => {
        try {
          return JSON.parse(q.options_json) as string[];
        } catch {
          return [];
        }
      })(),
    })),
  });
});

app.post('/api/quizzes', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const b = req.body ?? {};
  const questions = Array.isArray(b.questions) ? b.questions : [];
  if (!b.subject_id || !b.topic || !b.title || questions.length === 0) {
    res.status(400).json({ error: 'Subject, topic, title, and at least 1 question are required.' });
    return;
  }
  const status = ['draft', 'published', 'scheduled'].includes(b.status) ? b.status : 'published';
  const duration = Math.min(180, Math.max(1, Number(b.duration_minutes || 10)));
  const pointsReward = Math.min(200, Math.max(5, Number(b.points_reward || 40)));
  const quizId = `quiz-${crypto.randomUUID()}`;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO quizzes (
      id, subject_id, topic, title, description, duration_minutes,
      status, scheduled_at, points_reward, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    quizId,
    String(b.subject_id),
    String(b.topic).trim().slice(0, 120),
    String(b.title).trim().slice(0, 140),
    String(b.description || '').trim().slice(0, 500),
    duration,
    status,
    status === 'scheduled' && b.scheduled_at ? String(b.scheduled_at) : '',
    pointsReward,
    req.user!.id,
    now,
    now
  );

  const insertQ = db.prepare(`
    INSERT INTO quiz_questions (
      id, quiz_id, sort_order, question_type, prompt, options_json, correct_answer, explanation, marks
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  questions.forEach((rawQ: Record<string, unknown>, idx: number) => {
    const qType = ['mcq', 'true_false', 'short_answer'].includes(String(rawQ.question_type))
      ? String(rawQ.question_type)
      : 'mcq';
    const opts =
      qType === 'true_false'
        ? ['True', 'False']
        : qType === 'mcq' && Array.isArray(rawQ.options)
          ? rawQ.options.map((o) => String(o).trim()).filter(Boolean)
          : [];
    insertQ.run(
      `qq-${crypto.randomUUID()}`,
      quizId,
      idx + 1,
      qType,
      String(rawQ.prompt || '').trim(),
      JSON.stringify(opts),
      String(rawQ.correct_answer || '').trim(),
      String(rawQ.explanation || '').trim(),
      Math.max(1, Number(rawQ.marks || 1))
    );
  });

  if (status === 'published') {
    const subj = db.prepare('SELECT name FROM subjects WHERE id = ?').get(String(b.subject_id)) as
      | { name: string }
      | undefined;
    await broadcastNotificationToClass({
      excludeUserId: req.user!.id,
      type: 'system',
      title: `New Pop Quiz: ${String(b.title).trim()}`,
      body: `${subj?.name || 'Subject'} · ${String(b.topic).trim()} (${duration} min, up to +${pointsReward} pts)`,
      linkPage: 'quizzes',
      linkRefId: quizId,
    });
  }

  res.status(201).json({ id: quizId });
});

app.patch('/api/quizzes/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const existing = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(req.params.id) as
    | Record<string, string | number>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Quiz not found.' });
    return;
  }
  const b = req.body ?? {};
  const status = ['draft', 'published', 'scheduled'].includes(b.status) ? b.status : existing.status;
  const duration = b.duration_minutes ? Math.min(180, Math.max(1, Number(b.duration_minutes))) : Number(existing.duration_minutes);
  const pointsReward = b.points_reward ? Math.min(200, Math.max(5, Number(b.points_reward))) : Number(existing.points_reward);

  db.prepare(`
    UPDATE quizzes SET
      subject_id = ?, topic = ?, title = ?, description = ?,
      duration_minutes = ?, status = ?, scheduled_at = ?, points_reward = ?, updated_at = ?
    WHERE id = ?
  `).run(
    String(b.subject_id ?? existing.subject_id),
    String(b.topic ?? existing.topic).trim(),
    String(b.title ?? existing.title).trim(),
    String(b.description ?? existing.description).trim(),
    duration,
    status,
    status === 'scheduled' ? String(b.scheduled_at ?? existing.scheduled_at ?? '') : '',
    pointsReward,
    new Date().toISOString(),
    req.params.id
  );

  if (Array.isArray(b.questions) && b.questions.length > 0) {
    db.prepare('DELETE FROM quiz_questions WHERE quiz_id = ?').run(req.params.id);
    const insertQ = db.prepare(`
      INSERT INTO quiz_questions (
        id, quiz_id, sort_order, question_type, prompt, options_json, correct_answer, explanation, marks
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    b.questions.forEach((rawQ: Record<string, unknown>, idx: number) => {
      const qType = ['mcq', 'true_false', 'short_answer'].includes(String(rawQ.question_type))
        ? String(rawQ.question_type)
        : 'mcq';
      const opts =
        qType === 'true_false'
          ? ['True', 'False']
          : qType === 'mcq' && Array.isArray(rawQ.options)
            ? rawQ.options.map((o) => String(o).trim()).filter(Boolean)
            : [];
      insertQ.run(
        `qq-${crypto.randomUUID()}`,
        req.params.id,
        idx + 1,
        qType,
        String(rawQ.prompt || '').trim(),
        JSON.stringify(opts),
        String(rawQ.correct_answer || '').trim(),
        String(rawQ.explanation || '').trim(),
        Math.max(1, Number(rawQ.marks || 1))
      );
    });
  }

  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'update',
    entityType: 'quiz',
    entityId: req.params.id,
    entityTitle: String(b.title ?? existing.title).trim(),
  });

  res.json({ ok: true });
});

app.delete('/api/quizzes/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const existing = db.prepare('SELECT id, title FROM quizzes WHERE id = ?').get(req.params.id) as
    | { id: string; title: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Quiz not found.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare('UPDATE quizzes SET is_deleted = 1, deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ?').run(
    now,
    req.user!.id,
    now,
    req.params.id
  );
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'soft_delete',
    entityType: 'quiz',
    entityId: req.params.id,
    entityTitle: existing.title,
  });
  res.json({ ok: true });
});

app.get('/api/quizzes/:id/results', requireAuth, requireAdmin, (req, res) => {
  const quiz = db.prepare(`
    SELECT q.*, s.name as subject_name, s.board
    FROM quizzes q JOIN subjects s ON s.id = q.subject_id
    WHERE q.id = ? AND COALESCE(q.is_deleted, 0) = 0
  `).get(req.params.id);
  if (!quiz) {
    res.status(404).json({ error: 'Quiz not found.' });
    return;
  }
  const results = db.prepare(`
    SELECT a.id, a.user_id, a.score, a.max_score, a.percentage, a.points_awarded, a.started_at, a.submitted_at,
      u.full_name, u.student_number, u.class_name
    FROM quiz_attempts a
    JOIN users u ON u.id = a.user_id
    WHERE a.quiz_id = ? AND a.status = 'completed' AND COALESCE(u.is_deleted, 0) = 0
    ORDER BY a.percentage DESC, a.submitted_at DESC
  `).all(req.params.id);

  res.json({ quiz, results });
});

app.post('/api/quizzes/:id/start', requireAuth, (req: AuthedRequest, res) => {
  const quiz = db.prepare(`
    SELECT q.*, s.name as subject_name, s.board
    FROM quizzes q JOIN subjects s ON s.id = q.subject_id
    WHERE q.id = ? AND COALESCE(q.is_deleted, 0) = 0 AND COALESCE(s.is_deleted, 0) = 0
  `).get(req.params.id) as
    | {
        id: string;
        subject_id: string;
        subject_name: string;
        board: string;
        topic: string;
        title: string;
        description: string;
        duration_minutes: number;
        status: string;
        scheduled_at: string;
        points_reward: number;
      }
    | undefined;

  if (!quiz) {
    res.status(404).json({ error: 'Pop Quiz not found.' });
    return;
  }
  const schedMs = quiz.scheduled_at ? new Date(quiz.scheduled_at).getTime() : 0;
  const isOpen =
    quiz.status === 'published' ||
    (quiz.status === 'scheduled' && schedMs > 0 && schedMs <= Date.now()) ||
    isAdminRoleUser(req.user);

  if (!isOpen) {
    res.status(403).json({ error: 'This Pop Quiz is not open yet.' });
    return;
  }

  const questions = db.prepare(
    'SELECT id, sort_order, question_type, prompt, options_json, marks FROM quiz_questions WHERE quiz_id = ? ORDER BY sort_order ASC'
  ).all(quiz.id) as Array<{
    id: string;
    sort_order: number;
    question_type: 'mcq' | 'true_false' | 'short_answer';
    prompt: string;
    options_json: string;
    marks: number;
  }>;

  if (questions.length === 0) {
    res.status(400).json({ error: 'This quiz has no questions configured yet.' });
    return;
  }

  const attemptId = `qat-${crypto.randomUUID()}`;
  const startedAt = new Date().toISOString();
  db.prepare(`
    INSERT INTO quiz_attempts (id, quiz_id, user_id, started_at, status)
    VALUES (?, ?, ?, ?, 'in_progress')
  `).run(attemptId, quiz.id, req.user!.id, startedAt);

  res.status(201).json({
    attemptId,
    startedAt,
    durationMinutes: quiz.duration_minutes,
    quiz,
    questions: questions.map((q) => ({
      id: q.id,
      sort_order: q.sort_order,
      question_type: q.question_type,
      prompt: q.prompt,
      marks: q.marks,
      options: (() => {
        try {
          return JSON.parse(q.options_json) as string[];
        } catch {
          return [];
        }
      })(),
    })),
  });
});

app.post('/api/quizzes/:id/submit', requireAuth, async (req: AuthedRequest, res) => {
  const { attemptId, answers } = req.body ?? {};
  if (!attemptId || typeof answers !== 'object' || answers === null) {
    res.status(400).json({ error: 'Attempt ID and answers are required.' });
    return;
  }

  const attempt = db.prepare('SELECT * FROM quiz_attempts WHERE id = ? AND quiz_id = ? AND user_id = ?').get(
    String(attemptId),
    req.params.id,
    req.user!.id
  ) as { id: string; started_at: string; status: string } | undefined;

  if (!attempt) {
    res.status(404).json({ error: 'Quiz attempt not found.' });
    return;
  }
  if (attempt.status !== 'in_progress') {
    res.status(409).json({ error: 'This quiz attempt has already been submitted.' });
    return;
  }

  const quiz = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(req.params.id) as {
    id: string;
    title: string;
    duration_minutes: number;
    points_reward: number;
  };
  const questions = db.prepare(
    'SELECT * FROM quiz_questions WHERE quiz_id = ? ORDER BY sort_order ASC'
  ).all(req.params.id) as Array<{
    id: string;
    sort_order: number;
    question_type: 'mcq' | 'true_false' | 'short_answer';
    prompt: string;
    options_json: string;
    correct_answer: string;
    explanation: string;
    marks: number;
  }>;

  const deadlineMs = new Date(attempt.started_at).getTime() + quiz.duration_minutes * 60_000 + 20_000;
  const timedOut = Date.now() > deadlineMs;

  let score = 0;
  let maxScore = 0;
  const grading = questions.map((q) => {
    const userAnswer = String((answers as Record<string, unknown>)[q.id] ?? '').trim();
    const normUser = normalizeAnswer(userAnswer);
    let isCorrect = false;

    if (q.question_type === 'short_answer') {
      const accepted = q.correct_answer
        .split('|')
        .map((a) => normalizeAnswer(a))
        .filter(Boolean);
      isCorrect = normUser !== '' && accepted.includes(normUser);
    } else {
      isCorrect = normUser !== '' && normUser === normalizeAnswer(q.correct_answer);
    }

    const earned = isCorrect ? Number(q.marks || 1) : 0;
    score += earned;
    maxScore += Number(q.marks || 1);

    return {
      questionId: q.id,
      sortOrder: q.sort_order,
      questionType: q.question_type,
      prompt: q.prompt,
      userAnswer,
      correctAnswer: q.correct_answer.split('|')[0],
      explanation: q.explanation,
      marks: Number(q.marks || 1),
      earnedMarks: earned,
      isCorrect,
    };
  });

  const percentage = maxScore > 0 ? Math.round((score / maxScore) * 100) : 0;
  const candidatePts =
    percentage >= 50 ? Math.max(10, Math.round((percentage / 100) * quiz.points_reward)) : 5;

  // Idempotent via unique (user_id, action_key = quiz_complete:<quizId>) to prevent duplicate point farming
  const reward = await awardPoints({
    userId: req.user!.id,
    actionKey: `quiz_complete:${quiz.id}`,
    points: candidatePts,
    reason: `Completed Pop Quiz: ${quiz.title} (${percentage}%)`,
    category: 'quiz',
  });

  const submittedAt = new Date().toISOString();
  const awardedThisAttempt = reward.awarded ? candidatePts : 0;

  db.prepare(`
    UPDATE quiz_attempts SET
      submitted_at = ?, answers_json = ?, grading_json = ?,
      score = ?, max_score = ?, percentage = ?, points_awarded = ?, status = 'completed'
    WHERE id = ?
  `).run(
    submittedAt,
    JSON.stringify(answers),
    JSON.stringify(grading),
    score,
    maxScore,
    percentage,
    awardedThisAttempt,
    attempt.id
  );

  res.json({
    attemptId: attempt.id,
    submittedAt,
    score,
    maxScore,
    percentage,
    timedOut,
    pointsAwardedThisAttempt: awardedThisAttempt,
    duplicateRewardPrevented: !reward.awarded,
    totalPoints: reward.totalPoints,
    newBadges: reward.newBadges,
    grading,
  });
});

// ==================== SUBJECTS & LESSONS ====================
app.get('/api/subjects', requireAuth, (_req, res) => {
  const subjects = db
    .prepare('SELECT * FROM subjects WHERE COALESCE(is_deleted, 0) = 0 ORDER BY sort_order ASC')
    .all() as Array<Record<string, unknown>>;
  const enriched = subjects.map((s) => {
    const lessonCount = (
      db
        .prepare('SELECT COUNT(*) as c FROM lessons WHERE subject_id = ? AND COALESCE(is_deleted, 0) = 0')
        .get(String(s.id)) as { c: number }
    ).c;
    const hwCount = (
      db
        .prepare('SELECT COUNT(*) as c FROM homework WHERE subject_id = ? AND COALESCE(is_deleted, 0) = 0')
        .get(String(s.id)) as { c: number }
    ).c;
    return { ...s, lessonCount, hwCount };
  });
  res.json({ subjects: enriched });
});

app.post('/api/subjects', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const b = req.body ?? {};
  if (!b.name || !b.board || !b.code) {
    res.status(400).json({ error: 'Subject name, examination board, and code are required.' });
    return;
  }
  const rawId = String(b.id || b.name)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const id = rawId || `subj-${crypto.randomUUID().slice(0, 8)}`;
  const existing = db.prepare('SELECT id FROM subjects WHERE id = ?').get(id);
  const finalId = existing ? `${id}-${crypto.randomUUID().slice(0, 4)}` : id;
  const maxOrder = (db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM subjects').get() as { m: number }).m;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO subjects (id, name, board, code, accent_color, description, sort_order, is_deleted, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    finalId,
    String(b.name).trim().slice(0, 80),
    String(b.board).trim().slice(0, 80),
    String(b.code).trim().slice(0, 30),
    /^#[0-9A-Fa-f]{6}$/.test(String(b.accent_color || '')) ? String(b.accent_color) : '#1D4ED8',
    String(b.description || '').trim().slice(0, 400),
    Number.isFinite(Number(b.sort_order)) ? Number(b.sort_order) : maxOrder + 1,
    now
  );
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'create',
    entityType: 'subject',
    entityId: finalId,
    entityTitle: String(b.name).trim(),
  });
  res.status(201).json({ id: finalId });
});

app.patch('/api/subjects/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const existing = db.prepare('SELECT * FROM subjects WHERE id = ?').get(req.params.id) as
    | Record<string, string | number>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Subject not found.' });
    return;
  }
  const b = req.body ?? {};
  const nextName = typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 80) : String(existing.name);
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE subjects SET name = ?, board = ?, code = ?, accent_color = ?, description = ?, sort_order = ?, updated_at = ?
    WHERE id = ?
  `).run(
    nextName,
    typeof b.board === 'string' && b.board.trim() ? b.board.trim().slice(0, 80) : existing.board,
    typeof b.code === 'string' && b.code.trim() ? b.code.trim().slice(0, 30) : existing.code,
    typeof b.accent_color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(b.accent_color)
      ? b.accent_color
      : existing.accent_color,
    typeof b.description === 'string' ? b.description.trim().slice(0, 400) : existing.description,
    Number.isFinite(Number(b.sort_order)) ? Number(b.sort_order) : existing.sort_order,
    now,
    req.params.id
  );
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'update',
    entityType: 'subject',
    entityId: req.params.id,
    entityTitle: nextName,
  });
  res.json({ ok: true });
});

app.delete('/api/subjects/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const existing = db.prepare('SELECT id, name FROM subjects WHERE id = ?').get(req.params.id) as
    | { id: string; name: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Subject not found.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare('UPDATE subjects SET is_deleted = 1, deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ?').run(
    now,
    req.user!.id,
    now,
    req.params.id
  );
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'soft_delete',
    entityType: 'subject',
    entityId: req.params.id,
    entityTitle: existing.name,
  });
  res.json({ ok: true });
});

app.get('/api/lessons', requireAuth, (req, res) => {
  const subjectId = String(req.query.subjectId || '');
  const materialType = String(req.query.materialType || '');
  const q = String(req.query.q || '').trim().toLowerCase();

  let rows = db.prepare(`
    SELECT l.*, s.name as subject_name, s.board
    FROM lessons l
    JOIN subjects s ON s.id = l.subject_id
    WHERE COALESCE(l.is_deleted, 0) = 0 AND COALESCE(s.is_deleted, 0) = 0
    ORDER BY l.unit ASC, l.chapter ASC, l.updated_at DESC
  `).all() as Array<Record<string, string>>;

  if (subjectId && subjectId !== 'all') {
    rows = rows.filter((r) => r.subject_id === subjectId);
  }
  if (materialType && materialType !== 'all') {
    rows = rows.filter((r) => r.material_type === materialType);
  }
  if (q) {
    rows = rows.filter((r) =>
      `${r.title} ${r.topic} ${r.unit} ${r.chapter} ${r.summary} ${r.definitions} ${r.revision_notes}`
        .toLowerCase()
        .includes(q)
    );
  }
  res.json({ lessons: rows });
});

app.post('/api/lessons', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const b = req.body ?? {};
  if (!b.subject_id || !b.title || !b.unit || !b.topic || !b.chapter) {
    res.status(400).json({ error: 'Subject, unit, chapter, topic, and title are required.' });
    return;
  }
  const id = `les-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO lessons (
      id, subject_id, unit, topic, chapter, title, material_type,
      summary, written_explanation, step_by_step, worked_examples,
      definitions, revision_notes, exam_questions, attachment_name,
      attachment_url, attachment_mime, extracted_text, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    String(b.subject_id),
    String(b.unit).trim(),
    String(b.topic).trim(),
    String(b.chapter).trim(),
    String(b.title).trim(),
    ['lesson', 'worksheet', 'past_paper', 'revision_guide', 'pdf'].includes(b.material_type) ? b.material_type : 'lesson',
    String(b.summary || ''),
    String(b.written_explanation || ''),
    String(b.step_by_step || ''),
    String(b.worked_examples || ''),
    String(b.definitions || ''),
    String(b.revision_notes || ''),
    String(b.exam_questions || ''),
    String(b.attachment_name || ''),
    String(b.attachment_url || ''),
    String(b.attachment_mime || ''),
    String(b.extracted_text || ''),
    req.user!.id,
    now,
    now
  );

  await broadcastNotificationToClass({
    excludeUserId: req.user!.id,
    type: 'system',
    title: `New Class Material: ${String(b.title).trim()}`,
    body: `Added to ${String(b.unit)} · ${String(b.topic)}.`,
    linkPage: 'subjects',
    linkRefId: String(b.subject_id),
  });

  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'create',
    entityType: 'lesson',
    entityId: id,
    entityTitle: String(b.title).trim(),
  });

  res.status(201).json({ id });
});

app.patch('/api/lessons/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const existing = db.prepare('SELECT * FROM lessons WHERE id = ?').get(req.params.id) as
    | Record<string, string>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Lesson/material not found.' });
    return;
  }
  const b = req.body ?? {};
  const nextTitle = b.title !== undefined ? String(b.title).trim() : existing.title;
  db.prepare(`
    UPDATE lessons SET
      subject_id = ?, unit = ?, topic = ?, chapter = ?, title = ?, material_type = ?,
      summary = ?, written_explanation = ?, step_by_step = ?, worked_examples = ?,
      definitions = ?, revision_notes = ?, exam_questions = ?,
      attachment_name = ?, attachment_url = ?, attachment_mime = ?, extracted_text = ?, updated_at = ?
    WHERE id = ?
  `).run(
    b.subject_id ?? existing.subject_id,
    b.unit !== undefined ? String(b.unit).trim() : existing.unit,
    b.topic !== undefined ? String(b.topic).trim() : existing.topic,
    b.chapter !== undefined ? String(b.chapter).trim() : existing.chapter,
    nextTitle,
    ['lesson', 'worksheet', 'past_paper', 'revision_guide', 'pdf'].includes(b.material_type)
      ? b.material_type
      : existing.material_type,
    b.summary !== undefined ? String(b.summary) : existing.summary,
    b.written_explanation !== undefined ? String(b.written_explanation) : existing.written_explanation,
    b.step_by_step !== undefined ? String(b.step_by_step) : existing.step_by_step,
    b.worked_examples !== undefined ? String(b.worked_examples) : existing.worked_examples,
    b.definitions !== undefined ? String(b.definitions) : existing.definitions,
    b.revision_notes !== undefined ? String(b.revision_notes) : existing.revision_notes,
    b.exam_questions !== undefined ? String(b.exam_questions) : existing.exam_questions,
    b.attachment_name !== undefined ? String(b.attachment_name) : existing.attachment_name,
    b.attachment_url !== undefined ? String(b.attachment_url) : existing.attachment_url,
    b.attachment_mime !== undefined ? String(b.attachment_mime) : existing.attachment_mime,
    b.extracted_text !== undefined ? String(b.extracted_text) : existing.extracted_text,
    new Date().toISOString(),
    req.params.id
  );
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'update',
    entityType: 'lesson',
    entityId: req.params.id,
    entityTitle: nextTitle,
  });
  res.json({ ok: true });
});

app.delete('/api/lessons/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const existing = db.prepare('SELECT id, title FROM lessons WHERE id = ?').get(req.params.id) as
    | { id: string; title: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Lesson/material not found.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare('UPDATE lessons SET is_deleted = 1, deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ?').run(
    now,
    req.user!.id,
    now,
    req.params.id
  );
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'soft_delete',
    entityType: 'lesson',
    entityId: req.params.id,
    entityTitle: existing.title,
  });
  res.json({ ok: true });
});

app.get('/api/admin/uploads', requireAuth, requireAdmin, (_req, res) => {
  try {
    const dbFiles = db
      .prepare('SELECT * FROM uploaded_files WHERE COALESCE(is_deleted, 0) = 0 ORDER BY created_at DESC')
      .all() as Array<{
      id: string;
      file_name: string;
      mime_type: string;
      size_bytes: number;
      storage_path: string;
      download_url: string;
      storage_provider: string;
      created_at: string;
    }>;
    const deletedStorageNames = new Set(
      (
        db
          .prepare('SELECT storage_path FROM uploaded_files WHERE COALESCE(is_deleted, 0) = 1')
          .all() as Array<{ storage_path: string }>
      ).map((r) => r.storage_path)
    );
    const seenUrls = new Set(dbFiles.map((f) => f.download_url));
    const files = dbFiles.map((f) => ({
      id: f.id,
      filename: f.storage_path || f.file_name,
      originalName: f.file_name,
      url: f.download_url,
      size: f.size_bytes,
      provider: f.storage_provider,
      modifiedAt: f.created_at,
    }));
    const entries = fs.readdirSync(UPLOADS_DIR, { withFileTypes: true });
    for (const e of entries) {
      if (!e.isFile()) continue;
      if (deletedStorageNames.has(e.name)) continue;
      const url = `/api/files/${e.name}`;
      if (seenUrls.has(url)) continue;
      const full = path.resolve(UPLOADS_DIR, e.name);
      const st = fs.statSync(full);
      files.push({
        id: e.name,
        filename: e.name,
        originalName: e.name,
        url,
        size: st.size,
        provider: 'server_uploads',
        modifiedAt: st.mtime.toISOString(),
      });
    }
    files.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
    res.json({ files });
  } catch {
    res.json({ files: [] });
  }
});

app.delete('/api/admin/uploads/:filename', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const safeName = path.basename(req.params.filename);
  const now = new Date().toISOString();
  const existing = db
    .prepare('SELECT id, file_name FROM uploaded_files WHERE storage_path = ? OR id = ?')
    .get(safeName, safeName) as { id: string; file_name: string } | undefined;
  if (existing) {
    db.prepare('UPDATE uploaded_files SET is_deleted = 1, deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ?').run(
      now,
      req.user!.id,
      now,
      existing.id
    );
  } else {
    const resolved = path.resolve(UPLOADS_DIR, safeName);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Uploaded file not found.' });
      return;
    }
    const st = fs.statSync(resolved);
    db.prepare(`
      INSERT INTO uploaded_files (
        id, file_name, mime_type, size_bytes, storage_path, download_url,
        storage_provider, extracted_text, uploaded_by, is_deleted, deleted_at, deleted_by, created_at, updated_at
      ) VALUES (?, ?, 'application/octet-stream', ?, ?, ?, 'server_uploads', '', ?, 1, ?, ?, ?, ?)
    `).run(`file-${crypto.randomUUID()}`, safeName, st.size, safeName, `/api/files/${safeName}`, req.user!.id, now, req.user!.id, now, now);
  }
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'soft_delete',
    entityType: 'uploaded_file',
    entityId: existing?.id || safeName,
    entityTitle: existing?.file_name || safeName,
  });
  res.json({ ok: true });
});

// ==================== HOMEWORK ROUTES ====================
app.get('/api/homework', requireAuth, (req: AuthedRequest, res) => {
  const { isoDate } = getCairoMonthDay();
  const rows = db.prepare(`
    SELECT h.*, s.name as subject_name, s.board,
      c.completed_at as completed_at
    FROM homework h
    JOIN subjects s ON s.id = h.subject_id
    LEFT JOIN homework_completions c ON c.homework_id = h.id AND c.user_id = ?
    WHERE COALESCE(h.is_deleted, 0) = 0 AND COALESCE(s.is_deleted, 0) = 0
    ORDER BY h.deadline_date ASC, h.deadline_time ASC
  `).all(req.user!.id) as Array<Record<string, string | null>>;

  const nowMs = Date.now();
  const enriched = rows.map((h) => {
    const deadlineMs = new Date(`${h.deadline_date}T${h.deadline_time || '23:59'}:00`).getTime();
    let status: 'Completed' | 'Overdue' | 'Due Today' | 'Upcoming' = 'Upcoming';
    if (h.completed_at) {
      status = 'Completed';
    } else if (deadlineMs < nowMs) {
      status = 'Overdue';
    } else if (h.deadline_date === isoDate) {
      status = 'Due Today';
    }
    return { ...h, completed: Boolean(h.completed_at), status };
  });
  res.json({ homework: enriched });
});

app.post('/api/homework/:id/toggle-complete', requireAuth, async (req: AuthedRequest, res) => {
  const hwId = req.params.id;
  const hw = db.prepare('SELECT id, title FROM homework WHERE id = ? AND COALESCE(is_deleted, 0) = 0').get(hwId) as
    | { id: string; title: string }
    | undefined;
  if (!hw) {
    res.status(404).json({ error: 'Homework not found.' });
    return;
  }
  const done = db.prepare(
    'SELECT 1 FROM homework_completions WHERE homework_id = ? AND user_id = ?'
  ).get(hwId, req.user!.id);

  if (done) {
    db.prepare('DELETE FROM homework_completions WHERE homework_id = ? AND user_id = ?').run(hwId, req.user!.id);
    const totalPoints = revokePoints(req.user!.id, `hw_complete:${hwId}`);
    res.json({ completed: false, totalPoints });
  } else {
    db.prepare(`
      INSERT INTO homework_completions (homework_id, user_id, completed_at, notes)
      VALUES (?, ?, ?, ?)
    `).run(hwId, req.user!.id, new Date().toISOString(), String(req.body?.notes || ''));
    const reward = await awardPoints({
      userId: req.user!.id,
      actionKey: `hw_complete:${hwId}`,
      points: 20,
      reason: `Completed homework: ${hw.title}`,
      category: 'homework',
    });
    res.json({
      completed: true,
      totalPoints: reward.totalPoints,
      pointsAwarded: reward.awarded ? 20 : 0,
      newBadges: reward.newBadges,
    });
  }
});

app.post('/api/homework', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const b = req.body ?? {};
  if (!b.subject_id || !b.title || !b.deadline_date || !b.deadline_time) {
    res.status(400).json({ error: 'Subject, title, deadline date, and deadline time are required.' });
    return;
  }
  const id = `hw-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const { isoDate } = getCairoMonthDay();
  const datePublished = b.date_published ? String(b.date_published) : isoDate;
  db.prepare(`
    INSERT INTO homework (
      id, subject_id, title, description, instructions,
      attachment_name, attachment_url, date_published,
      deadline_date, deadline_time, created_by, is_deleted, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `).run(
    id,
    String(b.subject_id),
    String(b.title).trim(),
    String(b.description || '').trim(),
    String(b.instructions || '').trim(),
    String(b.attachment_name || ''),
    String(b.attachment_url || ''),
    datePublished,
    String(b.deadline_date),
    String(b.deadline_time),
    req.user!.id,
    now,
    now
  );

  const subj = db.prepare('SELECT name, board FROM subjects WHERE id = ?').get(String(b.subject_id)) as
    | { name: string; board: string }
    | undefined;
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'create',
    entityType: 'homework',
    entityId: id,
    entityTitle: String(b.title).trim(),
  });
  await broadcastNotificationToClass({
    type: 'homework_new',
    title: `New Homework: ${String(b.title).trim()}`,
    body: `${subj?.name || 'Subject'} assignment due ${b.deadline_date} at ${b.deadline_time}.`,
    linkPage: 'homework',
    linkRefId: id,
    sendExternal: true,
  });

  res.status(201).json({
    id,
    homework: {
      id,
      subject_id: String(b.subject_id),
      subject_name: subj?.name || 'Subject',
      board: subj?.board || 'IGCSE',
      title: String(b.title).trim(),
      description: String(b.description || '').trim(),
      instructions: String(b.instructions || '').trim(),
      attachment_name: String(b.attachment_name || ''),
      attachment_url: String(b.attachment_url || ''),
      date_published: datePublished,
      deadline_date: String(b.deadline_date),
      deadline_time: String(b.deadline_time),
      created_at: now,
      updated_at: now,
    },
  });
});

app.patch('/api/homework/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const b = req.body ?? {};
  const existing = db.prepare('SELECT * FROM homework WHERE id = ?').get(req.params.id) as
    | Record<string, string>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Homework not found.' });
    return;
  }
  const nextTitle = String(b.title ?? existing.title).trim();
  const nextUpdatedAt = new Date().toISOString();
  db.prepare(`
    UPDATE homework SET
      subject_id = ?, title = ?, description = ?, instructions = ?,
      attachment_name = ?, attachment_url = ?, deadline_date = ?, deadline_time = ?, updated_at = ?
    WHERE id = ?
  `).run(
    b.subject_id ?? existing.subject_id,
    nextTitle,
    b.description ?? existing.description,
    b.instructions ?? existing.instructions,
    b.attachment_name ?? existing.attachment_name,
    b.attachment_url ?? existing.attachment_url,
    b.deadline_date ?? existing.deadline_date,
    b.deadline_time ?? existing.deadline_time,
    nextUpdatedAt,
    req.params.id
  );
  const updated = db
    .prepare('SELECT h.*, s.name as subject_name, s.board FROM homework h LEFT JOIN subjects s ON s.id = h.subject_id WHERE h.id = ?')
    .get(req.params.id);
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'update',
    entityType: 'homework',
    entityId: req.params.id,
    entityTitle: nextTitle,
  });
  res.json({ ok: true, homework: updated });
});

app.delete('/api/homework/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const existing = db.prepare('SELECT id, title FROM homework WHERE id = ?').get(req.params.id) as
    | { id: string; title: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Homework not found.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare('UPDATE homework SET is_deleted = 1, deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ?').run(
    now,
    req.user!.id,
    now,
    req.params.id
  );
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'soft_delete',
    entityType: 'homework',
    entityId: req.params.id,
    entityTitle: existing.title,
  });
  res.json({ ok: true });
});

// ==================== EXAMS, ANNOUNCEMENTS, TIMETABLE, CALENDAR ====================
app.get('/api/exams', requireAuth, (_req, res) => {
  const exams = db.prepare(`
    SELECT e.*, s.name as subject_name, s.board
    FROM exams e
    JOIN subjects s ON s.id = e.subject_id
    WHERE COALESCE(e.is_deleted, 0) = 0 AND COALESCE(s.is_deleted, 0) = 0
    ORDER BY e.exam_date ASC, e.start_time ASC
  `).all();
  res.json({ exams });
});

app.post('/api/exams', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const b = req.body ?? {};
  if (!b.subject_id || !b.title || !b.exam_date || !b.start_time) {
    res.status(400).json({ error: 'Subject, title, date, and start time are required.' });
    return;
  }
  const id = `ex-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO exams (
      id, subject_id, title, exam_type, exam_date, start_time,
      duration_minutes, room, syllabus_topics, board_paper_code, created_by, is_deleted, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `).run(
    id,
    String(b.subject_id),
    String(b.title).trim(),
    String(b.exam_type || 'Unit Test'),
    String(b.exam_date),
    String(b.start_time),
    Number(b.duration_minutes || 60),
    String(b.room || 'TBA'),
    String(b.syllabus_topics || ''),
    String(b.board_paper_code || ''),
    req.user!.id,
    now,
    now
  );
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'create',
    entityType: 'exam',
    entityId: id,
    entityTitle: String(b.title).trim(),
  });

  await broadcastNotificationToClass({
    type: 'exam',
    title: `Exam Scheduled: ${String(b.title).trim()}`,
    body: `Scheduled for ${b.exam_date} at ${b.start_time} (${b.room || 'TBA'}).`,
    linkPage: 'exams',
    linkRefId: id,
    sendExternal: true,
  });

  res.status(201).json({ id });
});

app.patch('/api/exams/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const existing = db.prepare('SELECT * FROM exams WHERE id = ?').get(req.params.id) as
    | Record<string, string | number>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Exam not found.' });
    return;
  }
  const b = req.body ?? {};
  const nextTitle = b.title !== undefined ? String(b.title).trim() : String(existing.title);
  db.prepare(`
    UPDATE exams SET
      subject_id = ?, title = ?, exam_type = ?, exam_date = ?, start_time = ?,
      duration_minutes = ?, room = ?, syllabus_topics = ?, board_paper_code = ?, updated_at = ?
    WHERE id = ?
  `).run(
    b.subject_id ?? existing.subject_id,
    nextTitle,
    b.exam_type !== undefined ? String(b.exam_type) : existing.exam_type,
    b.exam_date !== undefined ? String(b.exam_date) : existing.exam_date,
    b.start_time !== undefined ? String(b.start_time) : existing.start_time,
    Number.isFinite(Number(b.duration_minutes)) ? Number(b.duration_minutes) : existing.duration_minutes,
    b.room !== undefined ? String(b.room) : existing.room,
    b.syllabus_topics !== undefined ? String(b.syllabus_topics) : existing.syllabus_topics,
    b.board_paper_code !== undefined ? String(b.board_paper_code) : existing.board_paper_code,
    new Date().toISOString(),
    req.params.id
  );
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'update',
    entityType: 'exam',
    entityId: req.params.id,
    entityTitle: nextTitle,
  });
  res.json({ ok: true });
});

app.delete('/api/exams/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const existing = db.prepare('SELECT id, title FROM exams WHERE id = ?').get(req.params.id) as
    | { id: string; title: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Exam not found.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare('UPDATE exams SET is_deleted = 1, deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ?').run(
    now,
    req.user!.id,
    now,
    req.params.id
  );
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'soft_delete',
    entityType: 'exam',
    entityId: req.params.id,
    entityTitle: existing.title,
  });
  res.json({ ok: true });
});

app.get('/api/announcements', requireAuth, (_req, res) => {
  const announcements = db.prepare(`
    SELECT * FROM announcements
    WHERE COALESCE(is_deleted, 0) = 0
    ORDER BY pinned DESC, created_at DESC
  `).all();
  res.json({ announcements });
});

app.post('/api/announcements', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const b = req.body ?? {};
  if (!b.title || !b.content) {
    res.status(400).json({ error: 'Title and content are required.' });
    return;
  }
  const id = `ann-${crypto.randomUUID()}`;
  const validCats = ['important', 'homework', 'exam', 'timetable', 'event', 'birthday', 'study_group'];
  const category = validCats.includes(b.category) ? b.category : 'important';
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO announcements (id, title, content, category, pinned, author_id, author_name, is_deleted, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `).run(
    id,
    String(b.title).trim(),
    String(b.content).trim(),
    category,
    b.pinned ? 1 : 0,
    req.user!.id,
    req.user!.full_name,
    now,
    now
  );
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'create',
    entityType: 'announcement',
    entityId: id,
    entityTitle: String(b.title).trim(),
  });

  await broadcastNotificationToClass({
    excludeUserId: req.user!.id,
    type: 'announcement',
    title: `Announcement: ${String(b.title).trim()}`,
    body: String(b.content).trim().slice(0, 140),
    linkPage: 'announcements',
    linkRefId: id,
    sendExternal: category === 'important' || category === 'exam',
  });

  res.status(201).json({ id });
});

app.patch('/api/announcements/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const existing = db.prepare('SELECT * FROM announcements WHERE id = ?').get(req.params.id) as
    | Record<string, string | number>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Announcement not found.' });
    return;
  }
  const b = req.body ?? {};
  const validCats = ['important', 'homework', 'exam', 'timetable', 'event', 'birthday', 'study_group'];
  const nextCat = validCats.includes(b.category) ? b.category : existing.category;
  const nextTitle = b.title !== undefined ? String(b.title).trim() : String(existing.title);
  db.prepare(`
    UPDATE announcements SET title = ?, content = ?, category = ?, pinned = ?, updated_at = ?
    WHERE id = ?
  `).run(
    nextTitle,
    b.content !== undefined ? String(b.content).trim() : existing.content,
    nextCat,
    typeof b.pinned === 'boolean' ? (b.pinned ? 1 : 0) : existing.pinned,
    new Date().toISOString(),
    req.params.id
  );
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'update',
    entityType: 'announcement',
    entityId: req.params.id,
    entityTitle: nextTitle,
  });
  res.json({ ok: true });
});

app.delete('/api/announcements/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const existing = db.prepare('SELECT id, title FROM announcements WHERE id = ?').get(req.params.id) as
    | { id: string; title: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Announcement not found.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare('UPDATE announcements SET is_deleted = 1, deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ?').run(
    now,
    req.user!.id,
    now,
    req.params.id
  );
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'soft_delete',
    entityType: 'announcement',
    entityId: req.params.id,
    entityTitle: existing.title,
  });
  res.json({ ok: true });
});

app.get('/api/timetable', requireAuth, (_req, res) => {
  const slots = db.prepare(`
    SELECT t.*, s.name as subject_name, s.board, s.accent_color
    FROM timetable_slots t
    LEFT JOIN subjects s ON s.id = t.subject_id
    WHERE COALESCE(t.is_deleted, 0) = 0
    ORDER BY
      CASE t.day_of_week
        WHEN 'Sunday' THEN 1
        WHEN 'Monday' THEN 2
        WHEN 'Tuesday' THEN 3
        WHEN 'Wednesday' THEN 4
        WHEN 'Thursday' THEN 5
        ELSE 6
      END,
      t.period_number ASC
  `).all();
  res.json({ slots });
});

app.post('/api/timetable', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const b = req.body ?? {};
  if (!b.day_of_week || !b.start_time || !b.end_time || !b.label) {
    res.status(400).json({ error: 'Day, start/end time, and label are required.' });
    return;
  }
  const id = `tt-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO timetable_slots (
      id, day_of_week, period_number, start_time, end_time,
      subject_id, label, room, teacher_name, slot_type, is_deleted, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    id,
    String(b.day_of_week),
    Number(b.period_number || 1),
    String(b.start_time),
    String(b.end_time),
    b.subject_id || null,
    String(b.label).trim(),
    String(b.room || ''),
    String(b.teacher_name || ''),
    ['lesson', 'lab', 'break', 'revision'].includes(b.slot_type) ? b.slot_type : 'lesson',
    now
  );
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'create',
    entityType: 'timetable_slot',
    entityId: id,
    entityTitle: `${String(b.day_of_week)} P${Number(b.period_number || 1)}: ${String(b.label).trim()}`,
  });
  res.status(201).json({ id });
});

app.patch('/api/timetable/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const existing = db.prepare('SELECT * FROM timetable_slots WHERE id = ?').get(req.params.id) as
    | Record<string, string | number | null>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Timetable slot not found.' });
    return;
  }
  const b = req.body ?? {};
  const nextLabel = b.label !== undefined ? String(b.label).trim() : String(existing.label);
  db.prepare(`
    UPDATE timetable_slots SET
      day_of_week = ?, period_number = ?, start_time = ?, end_time = ?,
      subject_id = ?, label = ?, room = ?, teacher_name = ?, slot_type = ?, updated_at = ?
    WHERE id = ?
  `).run(
    b.day_of_week ?? existing.day_of_week,
    Number.isFinite(Number(b.period_number)) ? Number(b.period_number) : existing.period_number,
    b.start_time ?? existing.start_time,
    b.end_time ?? existing.end_time,
    b.subject_id !== undefined ? b.subject_id || null : existing.subject_id,
    nextLabel,
    b.room !== undefined ? String(b.room) : existing.room,
    b.teacher_name !== undefined ? String(b.teacher_name) : existing.teacher_name,
    ['lesson', 'lab', 'break', 'revision'].includes(b.slot_type) ? b.slot_type : existing.slot_type,
    new Date().toISOString(),
    req.params.id
  );
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'update',
    entityType: 'timetable_slot',
    entityId: req.params.id,
    entityTitle: nextLabel,
  });
  res.json({ ok: true });
});

app.delete('/api/timetable/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const existing = db.prepare('SELECT id, label FROM timetable_slots WHERE id = ?').get(req.params.id) as
    | { id: string; label: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Timetable slot not found.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare('UPDATE timetable_slots SET is_deleted = 1, deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ?').run(
    now,
    req.user!.id,
    now,
    req.params.id
  );
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'soft_delete',
    entityType: 'timetable_slot',
    entityId: req.params.id,
    entityTitle: existing.label,
  });
  res.json({ ok: true });
});

app.get('/api/calendar-events', requireAuth, (_req, res) => {
  const events = db
    .prepare('SELECT * FROM calendar_events WHERE COALESCE(is_deleted, 0) = 0 ORDER BY event_date ASC')
    .all();
  res.json({ events });
});

app.post('/api/calendar-events', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const b = req.body ?? {};
  if (!b.title || !b.event_date) {
    res.status(400).json({ error: 'Title and date are required.' });
    return;
  }
  const id = `evt-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO calendar_events (id, title, description, event_date, event_time, category, location, created_by, is_deleted, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `).run(
    id,
    String(b.title).trim(),
    String(b.description || ''),
    String(b.event_date),
    String(b.event_time || ''),
    ['school_event', 'class_activity', 'important_date'].includes(b.category) ? b.category : 'school_event',
    String(b.location || ''),
    req.user!.id,
    now,
    now
  );
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'create',
    entityType: 'calendar_event',
    entityId: id,
    entityTitle: String(b.title).trim(),
  });
  res.status(201).json({ id });
});

app.patch('/api/calendar-events/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const existing = db.prepare('SELECT * FROM calendar_events WHERE id = ?').get(req.params.id) as
    | Record<string, string>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Calendar event not found.' });
    return;
  }
  const b = req.body ?? {};
  const nextTitle = b.title !== undefined ? String(b.title).trim() : existing.title;
  db.prepare(`
    UPDATE calendar_events SET
      title = ?, description = ?, event_date = ?, event_time = ?, category = ?, location = ?, updated_at = ?
    WHERE id = ?
  `).run(
    nextTitle,
    b.description !== undefined ? String(b.description) : existing.description,
    b.event_date !== undefined ? String(b.event_date) : existing.event_date,
    b.event_time !== undefined ? String(b.event_time) : existing.event_time,
    ['school_event', 'class_activity', 'important_date'].includes(b.category) ? b.category : existing.category,
    b.location !== undefined ? String(b.location) : existing.location,
    new Date().toISOString(),
    req.params.id
  );
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'update',
    entityType: 'calendar_event',
    entityId: req.params.id,
    entityTitle: nextTitle,
  });
  res.json({ ok: true });
});

app.delete('/api/calendar-events/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const existing = db.prepare('SELECT id, title FROM calendar_events WHERE id = ?').get(req.params.id) as
    | { id: string; title: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Calendar event not found.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare('UPDATE calendar_events SET is_deleted = 1, deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ?').run(
    now,
    req.user!.id,
    now,
    req.params.id
  );
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'soft_delete',
    entityType: 'calendar_event',
    entityId: req.params.id,
    entityTitle: existing.title,
  });
  res.json({ ok: true });
});

// ==================== COMMUNITY STATUS, DIRECT MESSAGES & MODERATION ====================
app.get('/api/community/status', requireAuth, (req: AuthedRequest, res) => {
  const access = getUserCommunityAccess(req.user!.id);
  const settings = getCommunitySettings();
  const warnings = db
    .prepare(
      'SELECT id, issued_by_name, issued_by_role, reason, moderation_case_id, created_at FROM user_warnings WHERE user_id = ? ORDER BY created_at DESC LIMIT 20'
    )
    .all(req.user!.id);
  res.json({ access, settings, warnings });
});

app.get('/api/messages/threads', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const { monthDay } = getCairoMonthDay();
  const access = getUserCommunityAccess(userId);
  const settings = getCommunitySettings();

  const threads = db
    .prepare(`
      SELECT c.*,
        CASE WHEN c.user_a_id = ? THEN c.user_b_id ELSE c.user_a_id END as peer_id,
        u.firebase_uid as peer_firebase_uid,
        u.full_name as peer_name,
        u.avatar_url as peer_avatar,
        u.student_number as peer_student_number,
        u.role as peer_role,
        (SELECT dm.content FROM direct_messages dm WHERE dm.conversation_id = c.id AND dm.is_deleted = 0 ORDER BY dm.created_at DESC LIMIT 1) as last_message,
        (SELECT dm.created_at FROM direct_messages dm WHERE dm.conversation_id = c.id AND dm.is_deleted = 0 ORDER BY dm.created_at DESC LIMIT 1) as last_message_time,
        (SELECT COUNT(*) FROM direct_messages dm WHERE dm.conversation_id = c.id AND dm.is_deleted = 0) as message_count
      FROM direct_conversations c
      JOIN users u ON u.id = CASE WHEN c.user_a_id = ? THEN c.user_b_id ELSE c.user_a_id END
      WHERE (c.user_a_id = ? OR c.user_b_id = ?)
        AND COALESCE(u.is_deleted, 0) = 0
        AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE b.blocker_id = ? AND b.blocked_id = u.id)
      ORDER BY c.last_message_at DESC
    `)
    .all(userId, userId, userId, userId, userId);

  const classmates = (db.prepare('SELECT * FROM users WHERE id != ? AND COALESCE(is_deleted, 0) = 0 ORDER BY full_name ASC').all(userId) as unknown as AuthUser[]).map(
    (r) => sanitizePublicStudent(r, monthDay)
  );

  res.json({ threads, classmates, access, settings });
});

app.get('/api/messages/with/:peerId', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const peerId = req.params.peerId;
  if (peerId === userId) {
    res.status(400).json({ error: 'Cannot open a direct message thread with yourself.' });
    return;
  }
  const peer = db.prepare('SELECT * FROM users WHERE id = ? AND COALESCE(is_deleted, 0) = 0').get(peerId) as unknown as AuthUser | undefined;
  if (!peer) {
    res.status(404).json({ error: 'Classmate not found.' });
    return;
  }
  const conv = getDeterministicConversationId(userId, peerId);
  const messages = db
    .prepare(`
      SELECT dm.*, u.full_name as sender_name, u.avatar_url as sender_avatar
      FROM direct_messages dm
      JOIN users u ON u.id = dm.sender_id
      WHERE dm.conversation_id = ? AND dm.is_deleted = 0
      ORDER BY dm.created_at ASC
      LIMIT 300
    `)
    .all(conv.id);

  const { monthDay } = getCairoMonthDay();
  const isBlockedByMe = Boolean(
    db.prepare('SELECT 1 FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?').get(userId, peerId)
  );
  res.json({
    conversationId: conv.id,
    peer: sanitizePublicStudent(peer, monthDay),
    isBlockedByMe,
    messages,
  });
});

app.post('/api/messages/with/:peerId', requireAuth, async (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const peerId = req.params.peerId;
  if (peerId === userId) {
    res.status(400).json({ error: 'Cannot send direct messages to yourself.' });
    return;
  }

  const settings = getCommunitySettings();
  if (!settings.community_direct_messaging_enabled && !isVerifiedSuperAdminUser(req.user)) {
    res.status(403).json({ error: 'Direct messaging is currently disabled by the Super Administrator.' });
    return;
  }

  const access = getUserCommunityAccess(userId);
  if (!access.canSendMessages) {
    res.status(403).json({
      error: access.messaging_blocked
        ? 'Your direct messaging privileges have been restricted by moderation.'
        : `Your community access is ${access.community_status}. ${access.community_restriction_reason || ''}`.trim(),
    });
    return;
  }

  const peer = db.prepare('SELECT id, full_name FROM users WHERE id = ?').get(peerId) as
    | { id: string; full_name: string }
    | undefined;
  if (!peer) {
    res.status(404).json({ error: 'Recipient not found.' });
    return;
  }

  const blockedEither = db
    .prepare('SELECT 1 FROM user_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)')
    .get(userId, peerId, peerId, userId);
  if (blockedEither) {
    res.status(403).json({ error: 'Direct messaging unavailable because one participant has blocked the other.' });
    return;
  }

  const { content, attachmentName, attachmentUrl } = req.body ?? {};
  const cleanContent = String(content || '').trim().slice(0, 2000);
  const safeAttUrl = isSafeStoredFileUrl(attachmentUrl) ? attachmentUrl.trim() : '';
  const safeAttName = safeAttUrl ? String(attachmentName || 'Attachment').slice(0, 200) : '';

  if (!cleanContent && !safeAttUrl) {
    res.status(400).json({ error: 'Message text or an attachment is required.' });
    return;
  }

  const now = new Date().toISOString();
  const conv = getDeterministicConversationId(userId, peerId);
  db.prepare(`
    INSERT INTO direct_conversations (id, user_a_id, user_b_id, created_at, last_message_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET last_message_at = excluded.last_message_at
  `).run(conv.id, conv.userA, conv.userB, now, now);

  const msgId = `dmmsg-${crypto.randomUUID()}`;
  db.prepare(`
    INSERT INTO direct_messages (
      id, conversation_id, sender_id, recipient_id, content, attachment_name, attachment_url, is_deleted, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(msgId, conv.id, userId, peerId, cleanContent || `[Shared file: ${safeAttName}]`, safeAttName, safeAttUrl, now);

  const record = {
    id: msgId,
    conversation_id: conv.id,
    sender_id: userId,
    recipient_id: peerId,
    sender_name: req.user!.full_name,
    sender_avatar: req.user!.avatar_url,
    content: cleanContent || `[Shared file: ${safeAttName}]`,
    attachment_name: safeAttName,
    attachment_url: safeAttUrl,
    is_deleted: 0,
    created_at: now,
  };

  pushToUserWs(peerId, { event: 'dm:message', conversationId: conv.id, message: record });
  pushToUserWs(userId, { event: 'dm:message', conversationId: conv.id, message: record });

  void dispatchNotificationToUser({
    userId: peerId,
    type: 'study_group',
    title: `Direct message from ${req.user!.full_name}`,
    body: cleanContent.slice(0, 120) || `Sent attachment: ${safeAttName}`,
    linkPage: 'messages',
    linkRefId: userId,
  });

  res.status(201).json({ message: record });
});

app.delete('/api/messages/:msgId', requireAuth, (req: AuthedRequest, res) => {
  const msg = db.prepare('SELECT id, sender_id, conversation_id FROM direct_messages WHERE id = ?').get(req.params.msgId) as
    | { id: string; sender_id: string; conversation_id: string }
    | undefined;
  if (!msg) {
    res.status(404).json({ error: 'Direct message not found.' });
    return;
  }
  const isSuper = isVerifiedSuperAdminUser(req.user);
  if (msg.sender_id !== req.user!.id && !isSuper) {
    res.status(403).json({
      error: 'Regular Admins cannot directly browse or delete non-reported private messages. Use the Moderation Center for reported cases.',
    });
    return;
  }
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE direct_messages SET is_deleted = 1, deleted_at = ?, deleted_by = ?, deleted_reason = ? WHERE id = ?
  `).run(now, req.user!.id, isSuper ? 'Removed by Super Administrator' : 'Deleted by sender', msg.id);

  if (isSuper && msg.sender_id !== req.user!.id) {
    logModerationAudit({
      actor: req.user!,
      actionPerformed: 'delete_direct_message',
      targetType: 'direct_message',
      targetId: msg.id,
      affectedUserId: msg.sender_id,
      reason: String(req.body?.reason || 'Removed inappropriate direct message'),
    });
  }
  res.json({ ok: true });
});

// ==================== STUDY GROUPS & MODERATION ====================
app.get('/api/study-groups', requireAuth, (req: AuthedRequest, res) => {
  const isSuper = isVerifiedSuperAdminUser(req.user);
  const groups = db.prepare(`
    SELECT g.*, s.name as subject_name, u.full_name as creator_name,
      (SELECT COUNT(*) FROM study_group_members m WHERE m.group_id = g.id) as member_count,
      (SELECT COUNT(*) FROM study_group_messages msg WHERE msg.group_id = g.id AND msg.is_deleted = 0) as message_count,
      EXISTS(SELECT 1 FROM study_group_members m2 WHERE m2.group_id = g.id AND m2.user_id = ?) as is_member
    FROM study_groups g
    LEFT JOIN subjects s ON s.id = g.subject_id
    JOIN users u ON u.id = g.created_by
    WHERE COALESCE(g.is_deleted, 0) = 0
      ${isSuper ? '' : 'AND COALESCE(g.is_archived, 0) = 0'}
    ORDER BY COALESCE(g.is_archived, 0) ASC, g.created_at DESC
  `).all(req.user!.id);
  res.json({ groups });
});

app.post('/api/study-groups', requireAuth, (req: AuthedRequest, res) => {
  const settings = getCommunitySettings();
  const isSuper = isVerifiedSuperAdminUser(req.user);
  if (!settings.community_group_creation_enabled && !isSuper) {
    res.status(403).json({ error: 'Creating new study groups is currently disabled by the Super Administrator.' });
    return;
  }
  const access = getUserCommunityAccess(req.user!.id);
  if (!access.canAccessCommunity) {
    res.status(403).json({ error: `Community access is ${access.community_status}. ${access.community_restriction_reason}`.trim() });
    return;
  }
  const { name, description, subjectId } = req.body ?? {};
  if (!name || !String(name).trim()) {
    res.status(400).json({ error: 'Study group name is required.' });
    return;
  }
  const id = `grp-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO study_groups (id, name, description, subject_id, created_by, is_deleted, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 0, ?, ?)
  `).run(id, String(name).trim().slice(0, 80), String(description || '').trim().slice(0, 300), subjectId || null, req.user!.id, now, now);

  db.prepare(`
    INSERT INTO study_group_members (group_id, user_id, role, joined_at)
    VALUES (?, ?, 'owner', ?)
  `).run(id, req.user!.id, now);

  res.status(201).json({ id });
});

app.post('/api/study-groups/:id/join', requireAuth, async (req: AuthedRequest, res) => {
  const access = getUserCommunityAccess(req.user!.id);
  if (!access.canAccessCommunity) {
    res.status(403).json({ error: `Community access is ${access.community_status}.` });
    return;
  }
  const group = db.prepare('SELECT id, name, is_archived FROM study_groups WHERE id = ? AND COALESCE(is_deleted, 0) = 0').get(req.params.id) as
    | { id: string; name: string; is_archived?: number }
    | undefined;
  if (!group || group.is_archived) {
    res.status(404).json({ error: group?.is_archived ? 'This study group has been archived.' : 'Study group not found.' });
    return;
  }
  db.prepare(`
    INSERT OR IGNORE INTO study_group_members (group_id, user_id, role, joined_at)
    VALUES (?, ?, 'member', ?)
  `).run(req.params.id, req.user!.id, new Date().toISOString());

  await awardPoints({
    userId: req.user!.id,
    actionKey: `group_join:${group.id}`,
    points: 15,
    reason: `Joined study group: ${group.name}`,
    category: 'community',
  });

  res.json({ ok: true });
});

app.post('/api/study-groups/:id/leave', requireAuth, (req: AuthedRequest, res) => {
  db.prepare('DELETE FROM study_group_members WHERE group_id = ? AND user_id = ?').run(
    req.params.id,
    req.user!.id
  );
  res.json({ ok: true });
});

app.post('/api/study-groups/:id/invite', requireAuth, async (req: AuthedRequest, res) => {
  const access = getUserCommunityAccess(req.user!.id);
  if (!access.canAccessCommunity) {
    res.status(403).json({ error: `Community access is ${access.community_status}.` });
    return;
  }
  const { studentId } = req.body ?? {};
  const group = db.prepare('SELECT id, name, is_archived FROM study_groups WHERE id = ?').get(req.params.id) as
    | { id: string; name: string; is_archived?: number }
    | undefined;
  const isMember = db.prepare('SELECT 1 FROM study_group_members WHERE group_id = ? AND user_id = ?').get(
    req.params.id,
    req.user!.id
  );
  if (!group || group.is_archived || (!isMember && !isVerifiedSuperAdminUser(req.user))) {
    res.status(403).json({ error: 'Only active group members can invite classmates.' });
    return;
  }
  const target = db.prepare('SELECT id FROM users WHERE id = ?').get(studentId);
  if (!target) {
    res.status(404).json({ error: 'Classmate not found.' });
    return;
  }
  db.prepare(`
    INSERT OR IGNORE INTO study_group_members (group_id, user_id, role, joined_at)
    VALUES (?, ?, 'member', ?)
  `).run(group.id, studentId, new Date().toISOString());

  await dispatchNotificationToUser({
    userId: studentId,
    type: 'study_group',
    title: `Added to study group: ${group.name}`,
    body: `${req.user!.full_name} invited you to collaborate in ${group.name}.`,
    linkPage: 'study-groups',
    linkRefId: group.id,
  });

  res.json({ ok: true });
});

app.get('/api/study-groups/:id/details', requireAuth, (req: AuthedRequest, res) => {
  const groupId = req.params.id;
  const isSuper = isVerifiedSuperAdminUser(req.user);
  const group = db.prepare(`
    SELECT g.*, s.name as subject_name
    FROM study_groups g
    LEFT JOIN subjects s ON s.id = g.subject_id
    WHERE g.id = ? AND COALESCE(g.is_deleted, 0) = 0
  `).get(groupId) as { id: string; is_archived?: number } | undefined;
  if (!group || (group.is_archived && !isSuper)) {
    res.status(404).json({ error: 'Study group not found.' });
    return;
  }
  const isMember = db.prepare('SELECT 1 FROM study_group_members WHERE group_id = ? AND user_id = ?').get(
    groupId,
    req.user!.id
  );
  const hasGroupModerationCase =
    isAdminRoleUser(req.user) &&
    Boolean(
      db.prepare(`
        SELECT 1 FROM moderation_reports r
        WHERE (r.target_type = 'group' AND r.target_id = ?) OR r.group_id = ?
        LIMIT 1
      `).get(groupId, groupId)
    );

  if (!isMember && !isSuper && !hasGroupModerationCase) {
    res.status(403).json({
      error: isAdminRoleUser(req.user)
        ? 'Regular Administrators can inspect groups they belong to or groups with active moderation reports.'
        : 'Join this study group to view messages and files.',
    });
    return;
  }

  const members = db.prepare(`
    SELECT u.id, u.full_name, u.class_name, u.student_number, u.avatar_url, u.role as account_role, m.role as group_role, m.joined_at
    FROM study_group_members m
    JOIN users u ON u.id = m.user_id
    WHERE m.group_id = ?
    ORDER BY m.joined_at ASC
  `).all(groupId);

  const messages = db.prepare(`
    SELECT msg.*, u.full_name as sender_name, u.avatar_url as sender_avatar
    FROM study_group_messages msg
    JOIN users u ON u.id = msg.sender_id
    WHERE msg.group_id = ?
      AND COALESCE(msg.is_deleted, 0) = 0
      AND msg.sender_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = ?)
    ORDER BY msg.created_at ASC
    LIMIT 200
  `).all(groupId, req.user!.id);

  const files = db.prepare(`
    SELECT f.*, u.full_name as uploader_name
    FROM study_group_files f
    JOIN users u ON u.id = f.uploader_id
    WHERE f.group_id = ? AND COALESCE(f.is_deleted, 0) = 0
    ORDER BY f.created_at DESC
  `).all(groupId);

  res.json({ group, members, messages, files });
});

app.post('/api/study-groups/:id/messages', requireAuth, (req: AuthedRequest, res) => {
  const groupId = req.params.id;
  const access = getUserCommunityAccess(req.user!.id);
  if (!access.canSendMessages) {
    res.status(403).json({
      error: access.messaging_blocked
        ? 'Your messaging privileges are currently restricted.'
        : `Community posting disabled (${access.community_status}).`,
    });
    return;
  }
  const group = db.prepare('SELECT id, is_archived FROM study_groups WHERE id = ?').get(groupId) as
    | { id: string; is_archived?: number }
    | undefined;
  if (!group || group.is_archived) {
    res.status(403).json({ error: 'Cannot post to an archived or missing group.' });
    return;
  }
  const isMember = db.prepare('SELECT 1 FROM study_group_members WHERE group_id = ? AND user_id = ?').get(
    groupId,
    req.user!.id
  );
  if (!isMember) {
    res.status(403).json({ error: 'Join this group before posting messages.' });
    return;
  }
  const { content, attachmentName, attachmentUrl, isAnnouncement } = req.body ?? {};
  if (!content || !String(content).trim()) {
    res.status(400).json({ error: 'Message content cannot be empty.' });
    return;
  }
  const id = `msg-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO study_group_messages (
      id, group_id, sender_id, content, attachment_name, attachment_url, is_announcement, is_deleted, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    id,
    groupId,
    req.user!.id,
    String(content).trim().slice(0, 2000),
    String(attachmentName || ''),
    String(attachmentUrl || ''),
    isAnnouncement ? 1 : 0,
    now
  );

  const msgRecord = {
    id,
    group_id: groupId,
    sender_id: req.user!.id,
    sender_name: req.user!.full_name,
    sender_avatar: req.user!.avatar_url,
    content: String(content).trim().slice(0, 2000),
    attachment_name: String(attachmentName || ''),
    attachment_url: String(attachmentUrl || ''),
    is_announcement: isAnnouncement ? 1 : 0,
    created_at: now,
  };

  broadcastToGroupWs(groupId, { event: 'group:message', groupId, message: msgRecord }, req.user!.id);
  res.status(201).json({ message: msgRecord });
});

app.delete('/api/study-groups/messages/:msgId', requireAuth, (req: AuthedRequest, res) => {
  const msg = db.prepare('SELECT id, group_id, sender_id FROM study_group_messages WHERE id = ?').get(req.params.msgId) as
    | { id: string; group_id: string; sender_id: string }
    | undefined;
  if (!msg) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }
  const isSuper = isVerifiedSuperAdminUser(req.user);
  const isReported = Boolean(
    db.prepare("SELECT 1 FROM moderation_reports WHERE target_type = 'message' AND target_id = ?").get(msg.id)
  );
  const regularAdminAuthorized = req.user!.role === 'admin' && isReported;
  if (msg.sender_id !== req.user!.id && !isSuper && !regularAdminAuthorized) {
    res.status(403).json({
      error:
        req.user!.role === 'admin'
          ? 'Regular Administrators may only remove reported messages or use the Moderation Center.'
          : 'Not authorized to delete this message.',
    });
    return;
  }
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE study_group_messages
    SET is_deleted = 1, deleted_at = ?, deleted_by = ?, deleted_reason = ?
    WHERE id = ?
  `).run(now, req.user!.id, msg.sender_id === req.user!.id ? 'Deleted by author' : 'Removed by moderation', msg.id);

  if (msg.sender_id !== req.user!.id && isAdminRoleUser(req.user)) {
    logModerationAudit({
      actor: req.user!,
      actionPerformed: 'remove_group_message',
      targetType: 'message',
      targetId: msg.id,
      affectedUserId: msg.sender_id,
      reason: 'Inappropriate group message removed',
    });
  }
  res.json({ ok: true });
});

app.patch('/api/study-groups/:id', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
  const existing = db.prepare('SELECT * FROM study_groups WHERE id = ?').get(req.params.id) as
    | { id: string; name: string; description: string; subject_id: string | null }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Study group not found.' });
    return;
  }
  const b = req.body ?? {};
  db.prepare('UPDATE study_groups SET name = ?, description = ?, subject_id = ? WHERE id = ?').run(
    typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 80) : existing.name,
    typeof b.description === 'string' ? b.description.trim().slice(0, 300) : existing.description,
    b.subjectId !== undefined ? b.subjectId || null : existing.subject_id,
    req.params.id
  );
  logModerationAudit({
    actor: req.user!,
    actionPerformed: 'edit_study_group',
    targetType: 'group',
    targetId: existing.id,
    reason: 'Study group details updated by Super Administrator',
  });
  res.json({ ok: true });
});

app.delete('/api/study-groups/:id', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
  const existing = db.prepare('SELECT id, name, created_by FROM study_groups WHERE id = ?').get(req.params.id) as
    | { id: string; name: string; created_by: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Study group not found.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare('UPDATE study_groups SET is_deleted = 1, deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ?').run(
    now,
    req.user!.id,
    now,
    req.params.id
  );
  logModerationAudit({
    actor: req.user!,
    actionPerformed: 'delete_study_group',
    targetType: 'group',
    targetId: existing.id,
    affectedUserId: existing.created_by,
    reason: `Soft-deleted study group "${existing.name}"`,
  });
  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: 'super_admin',
    actionType: 'soft_delete',
    entityType: 'study_group',
    entityId: existing.id,
    entityTitle: existing.name,
  });
  res.json({ ok: true });
});

app.post('/api/study-groups/:id/files', requireAuth, async (req: AuthedRequest, res) => {
  const groupId = req.params.id;
  const settings = getCommunitySettings();
  const isSuper = isVerifiedSuperAdminUser(req.user);
  if (!settings.community_file_sharing_enabled && !isSuper) {
    res.status(403).json({ error: 'Community file sharing is currently disabled by the Super Administrator.' });
    return;
  }
  const access = getUserCommunityAccess(req.user!.id);
  if (!access.canAccessCommunity) {
    res.status(403).json({ error: `Community access is ${access.community_status}.` });
    return;
  }
  const group = db.prepare('SELECT id, is_archived FROM study_groups WHERE id = ?').get(groupId) as
    | { id: string; is_archived?: number }
    | undefined;
  if (!group || group.is_archived) {
    res.status(403).json({ error: 'Cannot share files into an archived or missing group.' });
    return;
  }
  const isMember = db.prepare('SELECT 1 FROM study_group_members WHERE group_id = ? AND user_id = ?').get(
    groupId,
    req.user!.id
  );
  if (!isMember) {
    res.status(403).json({ error: 'Join this group before sharing files.' });
    return;
  }
  const { title, fileName, fileUrl, fileType, fileSize } = req.body ?? {};
  if (!title || !fileName || !fileUrl) {
    res.status(400).json({ error: 'File title, name, and URL are required.' });
    return;
  }
  const id = `gfile-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO study_group_files (
      id, group_id, uploader_id, title, file_name, file_url, file_type, file_size, is_deleted, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    id,
    groupId,
    req.user!.id,
    String(title).trim(),
    String(fileName),
    String(fileUrl),
    String(fileType || 'application/octet-stream'),
    Number(fileSize || 0),
    now
  );
  const fileRecord = {
    id,
    group_id: groupId,
    uploader_id: req.user!.id,
    uploader_name: req.user!.full_name,
    title: String(title).trim(),
    file_name: String(fileName),
    file_url: String(fileUrl),
    file_type: String(fileType || 'application/octet-stream'),
    file_size: Number(fileSize || 0),
    created_at: now,
  };
  await awardPoints({
    userId: req.user!.id,
    actionKey: `group_file:${id}`,
    points: 20,
    reason: `Shared study resource: ${String(title).trim()}`,
    category: 'community',
  });
  broadcastToGroupWs(groupId, { event: 'group:file', groupId, file: fileRecord });
  res.status(201).json({ file: fileRecord });
});

app.delete('/api/study-groups/files/:fileId', requireAuth, (req: AuthedRequest, res) => {
  const f = db.prepare('SELECT id, group_id, uploader_id, title FROM study_group_files WHERE id = ?').get(req.params.fileId) as
    | { id: string; group_id: string; uploader_id: string; title: string }
    | undefined;
  if (!f) {
    res.status(404).json({ error: 'File not found.' });
    return;
  }
  const isSuper = isVerifiedSuperAdminUser(req.user);
  const isReported = Boolean(
    db.prepare("SELECT 1 FROM moderation_reports WHERE target_type = 'file' AND target_id = ?").get(f.id)
  );
  const regularAdminAuthorized = req.user!.role === 'admin' && isReported;
  if (f.uploader_id !== req.user!.id && !isSuper && !regularAdminAuthorized) {
    res.status(403).json({
      error:
        req.user!.role === 'admin'
          ? 'Regular Administrators may only remove reported inappropriate files or act via the Moderation Center.'
          : 'Not authorized to remove this file.',
    });
    return;
  }
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE study_group_files
    SET is_deleted = 1, deleted_at = ?, deleted_by = ?, deleted_reason = ?
    WHERE id = ?
  `).run(now, req.user!.id, f.uploader_id === req.user!.id ? 'Deleted by uploader' : 'Removed inappropriate file', f.id);

  if (f.uploader_id !== req.user!.id && isAdminRoleUser(req.user)) {
    logModerationAudit({
      actor: req.user!,
      actionPerformed: 'remove_uploaded_file',
      targetType: 'file',
      targetId: f.id,
      affectedUserId: f.uploader_id,
      reason: `Removed file "${f.title}"`,
    });
  }
  res.json({ ok: true });
});

// ==================== STUDY GROUP SESSIONS, TIMER, WHITEBOARD & SUPER ADMIN MODERATOR ====================
function computeLiveTimer(groupId: string) {
  let row = db.prepare('SELECT * FROM study_group_timers WHERE group_id = ?').get(groupId) as
    | {
        group_id: string;
        mode: 'focus' | 'break' | 'custom';
        label: string;
        duration_seconds: number;
        remaining_seconds: number;
        status: 'running' | 'paused';
        started_at: string | null;
        updated_by: string;
        updated_by_name: string;
        updated_at: string;
      }
    | undefined;

  if (!row) {
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO study_group_timers (
        group_id, mode, label, duration_seconds, remaining_seconds, status, started_at, updated_by, updated_by_name, updated_at
      ) VALUES (?, 'focus', 'IGCSE Focus Sprint', 1500, 1500, 'paused', NULL, 'system', 'Class Workspace', ?)
    `).run(groupId, now);
    row = db.prepare('SELECT * FROM study_group_timers WHERE group_id = ?').get(groupId) as NonNullable<typeof row>;
  }

  let effectiveRemaining = Number(row.remaining_seconds || 0);
  if (row.status === 'running' && row.started_at) {
    const elapsedSec = Math.max(0, Math.floor((Date.now() - Date.parse(row.started_at)) / 1000));
    effectiveRemaining = Math.max(0, effectiveRemaining - elapsedSec);
    if (effectiveRemaining === 0) {
      const now = new Date().toISOString();
      db.prepare(`
        UPDATE study_group_timers
        SET remaining_seconds = 0, status = 'paused', started_at = NULL, updated_at = ?
        WHERE group_id = ?
      `).run(now, groupId);
      row.remaining_seconds = 0;
      row.status = 'paused';
      row.started_at = null;
      row.updated_at = now;
    }
  }

  return {
    ...row,
    effective_remaining_seconds: effectiveRemaining,
  };
}

function listGroupSessions(groupId: string) {
  return db.prepare(`
    SELECT s.*, u.full_name as host_name,
      f.title as pinned_file_title, f.file_name as pinned_file_name,
      f.file_url as pinned_file_url, f.file_type as pinned_file_type
    FROM study_sessions s
    JOIN users u ON u.id = s.host_id
    LEFT JOIN study_group_files f ON f.id = s.pinned_file_id AND COALESCE(f.is_deleted, 0) = 0
    WHERE s.group_id = ?
    ORDER BY CASE s.status WHEN 'active' THEN 0 WHEN 'scheduled' THEN 1 ELSE 2 END, s.created_at DESC
    LIMIT 30
  `).all(groupId);
}

function listModeratorLogs(groupId: string) {
  const logs = db.prepare(`
    SELECT *
    FROM super_admin_group_moderator_logs
    WHERE group_id = ?
    ORDER BY entered_at DESC
    LIMIT 100
  `).all(groupId) as Array<{
    id: string;
    group_id: string;
    group_name: string;
    super_admin_id: string;
    super_admin_uid: string;
    super_admin_name: string;
    entered_at: string;
    exited_at: string | null;
    duration_seconds: number | null;
    status: 'active' | 'exited';
    reason: string;
    created_at: string;
  }>;
  const activeModerators = logs.filter((l) => l.status === 'active');
  return { logs, activeModerators };
}

function canReadStudyWorkspace(groupId: string, user: AuthUser): { ok: boolean; status?: number; error?: string } {
  const isSuper = isVerifiedSuperAdminUser(user);
  const group = db.prepare('SELECT id, is_archived FROM study_groups WHERE id = ?').get(groupId) as
    | { id: string; is_archived?: number }
    | undefined;
  if (!group || (group.is_archived && !isSuper)) {
    return { ok: false, status: 404, error: 'Study group not found.' };
  }
  const isMember = Boolean(
    db.prepare('SELECT 1 FROM study_group_members WHERE group_id = ? AND user_id = ?').get(groupId, user.id)
  );
  const hasGroupModerationCase =
    isAdminRoleUser(user) &&
    Boolean(
      db.prepare("SELECT 1 FROM moderation_reports WHERE (target_type = 'group' AND target_id = ?) OR group_id = ? LIMIT 1").get(
        groupId,
        groupId
      )
    );
  if (!isMember && !isSuper && !hasGroupModerationCase) {
    return { ok: false, status: 403, error: 'Join this study group to access collaborative study sessions.' };
  }
  return { ok: true };
}

app.get('/api/study-groups/:id/workspace', requireAuth, (req: AuthedRequest, res) => {
  const groupId = req.params.id;
  const access = canReadStudyWorkspace(groupId, req.user!);
  if (!access.ok) {
    res.status(access.status || 403).json({ error: access.error });
    return;
  }

  const sessions = listGroupSessions(groupId);
  const timer = computeLiveTimer(groupId);
  const strokeRows = db
    .prepare('SELECT * FROM study_group_whiteboard_strokes WHERE group_id = ? ORDER BY created_at ASC LIMIT 500')
    .all(groupId) as Array<{
    id: string;
    group_id: string;
    author_id: string;
    author_name: string;
    tool: string;
    color: string;
    size: number;
    points_json: string;
    text_content: string;
    created_at: string;
  }>;
  const strokes = strokeRows.map((s) => {
    let points: Array<{ x: number; y: number }> = [];
    try {
      const parsed = JSON.parse(s.points_json);
      if (Array.isArray(parsed)) points = parsed;
    } catch {
      points = [];
    }
    return {
      id: s.id,
      group_id: s.group_id,
      author_id: s.author_id,
      author_name: s.author_name,
      tool: s.tool,
      color: s.color,
      size: s.size,
      points,
      text_content: s.text_content,
      created_at: s.created_at,
    };
  });

  const { logs, activeModerators } = listModeratorLogs(groupId);
  const isActiveModerator = isVerifiedSuperAdminUser(req.user) && activeModerators.some((m) => m.super_admin_id === req.user!.id);

  res.json({
    sessions,
    timer,
    strokes,
    activeCallPeers: getActiveCallPeers(groupId),
    activeModerators,
    moderatorLogs: logs,
    isActiveModerator,
  });
});

app.post('/api/study-groups/:id/sessions', requireAuth, async (req: AuthedRequest, res) => {
  const groupId = req.params.id;
  if (!canUserCollaborateInGroup(groupId, req.user!)) {
    res.status(403).json({
      error: isVerifiedSuperAdminUser(req.user)
        ? 'Join this group as Moderator (or as a member) to start or schedule a study session.'
        : 'Join this active study group first to start a study session.',
    });
    return;
  }

  const communityAccess = getUserCommunityAccess(req.user!.id);
  if (!communityAccess.canAccessCommunity && !isVerifiedSuperAdminUser(req.user)) {
    res.status(403).json({ error: `Community access is ${communityAccess.community_status}.` });
    return;
  }

  const { title, topic, mode, scheduledFor, pinnedFileId } = req.body ?? {};
  const cleanTitle = String(title || '').trim().slice(0, 120);
  if (!cleanTitle) {
    res.status(400).json({ error: 'Study session title is required.' });
    return;
  }

  let validPinnedFileId: string | null = null;
  if (typeof pinnedFileId === 'string' && pinnedFileId.trim()) {
    const fileRow = db
      .prepare('SELECT id FROM study_group_files WHERE id = ? AND group_id = ? AND COALESCE(is_deleted, 0) = 0')
      .get(pinnedFileId.trim(), groupId) as { id: string } | undefined;
    if (fileRow) validPinnedFileId = fileRow.id;
  }

  const status = mode === 'scheduled' ? 'scheduled' : 'active';
  const now = new Date().toISOString();
  const id = `sess-${crypto.randomUUID()}`;
  const cleanScheduled =
    status === 'scheduled' && typeof scheduledFor === 'string' && scheduledFor.trim()
      ? scheduledFor.trim().slice(0, 40)
      : null;

  db.prepare(`
    INSERT INTO study_sessions (
      id, group_id, title, topic, host_id, status, scheduled_for, started_at, ended_at, pinned_file_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
  `).run(
    id,
    groupId,
    cleanTitle,
    String(topic || '').trim().slice(0, 200),
    req.user!.id,
    status,
    cleanScheduled,
    cleanScheduled || now,
    validPinnedFileId,
    now
  );

  const sessions = listGroupSessions(groupId);
  const createdSession = sessions.find((s: { id?: string }) => s.id === id);
  broadcastToGroupWs(groupId, { event: 'group:session', groupId, session: createdSession, sessions });

  const groupRow = db.prepare('SELECT name FROM study_groups WHERE id = ?').get(groupId) as { name: string } | undefined;
  const members = db.prepare('SELECT user_id FROM study_group_members WHERE group_id = ?').all(groupId) as Array<{
    user_id: string;
  }>;
  for (const m of members) {
    if (m.user_id === req.user!.id) continue;
    void dispatchNotificationToUser({
      userId: m.user_id,
      type: 'study_group',
      title:
        status === 'active'
          ? `Live Study Session Started: ${groupRow?.name || 'Study Group'}`
          : `Study Session Scheduled: ${groupRow?.name || 'Study Group'}`,
      body: `${req.user!.full_name} ${status === 'active' ? 'started' : 'scheduled'} "${cleanTitle}".`,
      linkPage: 'study-groups',
      linkRefId: groupId,
    });
  }

  res.status(201).json({ session: createdSession, sessions });
});

app.patch('/api/study-groups/:id/sessions/:sessionId', requireAuth, (req: AuthedRequest, res) => {
  const { id: groupId, sessionId } = req.params;
  if (!canUserCollaborateInGroup(groupId, req.user!)) {
    res.status(403).json({ error: 'Not authorized to manage sessions in this group.' });
    return;
  }
  const existing = db.prepare('SELECT * FROM study_sessions WHERE id = ? AND group_id = ?').get(sessionId, groupId) as
    | { id: string; status: string; host_id: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Study session not found.' });
    return;
  }

  const { action, pinnedFileId } = req.body ?? {};
  const now = new Date().toISOString();

  if (action === 'start') {
    db.prepare(`
      UPDATE study_sessions SET status = 'active', started_at = ?, ended_at = NULL WHERE id = ?
    `).run(now, sessionId);
  } else if (action === 'end') {
    db.prepare(`
      UPDATE study_sessions SET status = 'ended', ended_at = ? WHERE id = ?
    `).run(now, sessionId);
  }

  if (pinnedFileId !== undefined) {
    let validFileId: string | null = null;
    if (typeof pinnedFileId === 'string' && pinnedFileId.trim()) {
      const fileRow = db
        .prepare('SELECT id FROM study_group_files WHERE id = ? AND group_id = ? AND COALESCE(is_deleted, 0) = 0')
        .get(pinnedFileId.trim(), groupId) as { id: string } | undefined;
      if (fileRow) validFileId = fileRow.id;
    }
    db.prepare('UPDATE study_sessions SET pinned_file_id = ? WHERE id = ?').run(validFileId, sessionId);
  }

  const sessions = listGroupSessions(groupId);
  const updated = sessions.find((s: { id?: string }) => s.id === sessionId);
  broadcastToGroupWs(groupId, { event: 'group:session', groupId, session: updated, sessions });
  res.json({ session: updated, sessions });
});

app.post('/api/study-groups/:id/timer', requireAuth, (req: AuthedRequest, res) => {
  const groupId = req.params.id;
  if (!canUserCollaborateInGroup(groupId, req.user!)) {
    res.status(403).json({ error: 'Join this group (or moderate as Super Admin) to control the shared timer.' });
    return;
  }
  const current = computeLiveTimer(groupId);
  const { action, mode, label, durationSeconds } = req.body ?? {};
  const now = new Date().toISOString();

  const cleanMode: 'focus' | 'break' | 'custom' =
    mode === 'break' || mode === 'custom' || mode === 'focus' ? mode : current.mode;
  const cleanLabel =
    typeof label === 'string' && label.trim() ? label.trim().slice(0, 80) : current.label;
  const requestedDuration =
    typeof durationSeconds === 'number' && Number.isFinite(durationSeconds)
      ? Math.max(60, Math.min(7200, Math.round(durationSeconds)))
      : current.duration_seconds;

  if (action === 'set') {
    db.prepare(`
      UPDATE study_group_timers
      SET mode = ?, label = ?, duration_seconds = ?, remaining_seconds = ?, status = 'paused', started_at = NULL,
          updated_by = ?, updated_by_name = ?, updated_at = ?
      WHERE group_id = ?
    `).run(cleanMode, cleanLabel, requestedDuration, requestedDuration, req.user!.id, req.user!.full_name, now, groupId);
  } else if (action === 'start') {
    const startingRemaining =
      current.effective_remaining_seconds > 0 ? current.effective_remaining_seconds : current.duration_seconds;
    db.prepare(`
      UPDATE study_group_timers
      SET remaining_seconds = ?, status = 'running', started_at = ?, updated_by = ?, updated_by_name = ?, updated_at = ?
      WHERE group_id = ?
    `).run(startingRemaining, now, req.user!.id, req.user!.full_name, now, groupId);
  } else if (action === 'pause') {
    db.prepare(`
      UPDATE study_group_timers
      SET remaining_seconds = ?, status = 'paused', started_at = NULL, updated_by = ?, updated_by_name = ?, updated_at = ?
      WHERE group_id = ?
    `).run(current.effective_remaining_seconds, req.user!.id, req.user!.full_name, now, groupId);
  } else if (action === 'reset') {
    db.prepare(`
      UPDATE study_group_timers
      SET remaining_seconds = duration_seconds, status = 'paused', started_at = NULL, updated_by = ?, updated_by_name = ?, updated_at = ?
      WHERE group_id = ?
    `).run(req.user!.id, req.user!.full_name, now, groupId);
  } else {
    res.status(400).json({ error: 'Timer action must be set, start, pause, or reset.' });
    return;
  }

  const timer = computeLiveTimer(groupId);
  broadcastToGroupWs(groupId, { event: 'group:timer', groupId, timer });
  res.json({ timer });
});

app.post('/api/study-groups/:id/whiteboard/strokes', requireAuth, (req: AuthedRequest, res) => {
  const groupId = req.params.id;
  if (!canUserCollaborateInGroup(groupId, req.user!)) {
    res.status(403).json({ error: 'Join this group (or moderate as Super Admin) to draw on the shared whiteboard.' });
    return;
  }

  const { id: clientId, tool, color, size, points, textContent } = req.body ?? {};
  const allowedTools = ['pen', 'highlighter', 'line', 'rect', 'circle', 'text', 'eraser'];
  if (!allowedTools.includes(String(tool))) {
    res.status(400).json({ error: 'Invalid whiteboard tool.' });
    return;
  }
  if (!Array.isArray(points) || points.length === 0 || points.length > 2500) {
    res.status(400).json({ error: 'Whiteboard stroke points must be a valid array.' });
    return;
  }
  const normalizedPoints = points
    .map((pt: unknown) => {
      const p = pt as { x?: unknown; y?: unknown };
      if (typeof p?.x !== 'number' || typeof p?.y !== 'number') return null;
      return {
        x: Math.max(0, Math.min(1, Number(p.x.toFixed(4)))),
        y: Math.max(0, Math.min(1, Number(p.y.toFixed(4)))),
      };
    })
    .filter(Boolean) as Array<{ x: number; y: number }>;

  if (normalizedPoints.length === 0) {
    res.status(400).json({ error: 'Stroke contains no valid coordinates.' });
    return;
  }

  const cleanColor = /^#[0-9a-fA-F]{3,8}$/.test(String(color || '')) ? String(color) : '#0B1B3A';
  const cleanSize = Math.max(1, Math.min(40, Math.round(Number(size || 3))));
  const cleanText = String(textContent || '').trim().slice(0, 240);
  const strokeId =
    typeof clientId === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(clientId) ? clientId : `wb-${crypto.randomUUID()}`;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT OR IGNORE INTO study_group_whiteboard_strokes (
      id, group_id, author_id, author_name, tool, color, size, points_json, text_content, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    strokeId,
    groupId,
    req.user!.id,
    req.user!.full_name,
    String(tool),
    cleanColor,
    cleanSize,
    JSON.stringify(normalizedPoints),
    cleanText,
    now
  );

  const stroke = {
    id: strokeId,
    group_id: groupId,
    author_id: req.user!.id,
    author_name: req.user!.full_name,
    tool: String(tool),
    color: cleanColor,
    size: cleanSize,
    points: normalizedPoints,
    text_content: cleanText,
    created_at: now,
  };

  broadcastToGroupWs(groupId, { event: 'group:whiteboard:stroke', groupId, stroke });
  res.status(201).json({ stroke });
});

app.delete('/api/study-groups/:id/whiteboard/strokes/:strokeId', requireAuth, (req: AuthedRequest, res) => {
  const { id: groupId, strokeId } = req.params;
  if (!canUserCollaborateInGroup(groupId, req.user!)) {
    res.status(403).json({ error: 'Not authorized to modify this whiteboard.' });
    return;
  }
  const stroke = db
    .prepare('SELECT id, author_id FROM study_group_whiteboard_strokes WHERE id = ? AND group_id = ?')
    .get(strokeId, groupId) as { id: string; author_id: string } | undefined;
  if (!stroke) {
    res.status(404).json({ error: 'Stroke not found.' });
    return;
  }
  if (stroke.author_id !== req.user!.id && !isVerifiedSuperAdminUser(req.user)) {
    res.status(403).json({ error: 'You can only undo your own whiteboard strokes.' });
    return;
  }
  db.prepare('DELETE FROM study_group_whiteboard_strokes WHERE id = ? AND group_id = ?').run(strokeId, groupId);
  broadcastToGroupWs(groupId, { event: 'group:whiteboard:undo', groupId, strokeId });
  res.json({ ok: true });
});

app.delete('/api/study-groups/:id/whiteboard', requireAuth, (req: AuthedRequest, res) => {
  const groupId = req.params.id;
  if (!canUserCollaborateInGroup(groupId, req.user!)) {
    res.status(403).json({ error: 'Not authorized to clear this whiteboard.' });
    return;
  }
  db.prepare('DELETE FROM study_group_whiteboard_strokes WHERE group_id = ?').run(groupId);
  broadcastToGroupWs(groupId, {
    event: 'group:whiteboard:clear',
    groupId,
    clearedBy: req.user!.full_name,
  });
  res.json({ ok: true });
});

// Exclusive Verified Super Admin Moderator Join / Exit & Audit Logs
app.post('/api/study-groups/:id/moderator/join', requireAuth, requireSuperAdmin, async (req: AuthedRequest, res) => {
  const groupId = req.params.id;
  const group = db.prepare('SELECT id, name FROM study_groups WHERE id = ?').get(groupId) as
    | { id: string; name: string }
    | undefined;
  if (!group) {
    res.status(404).json({ error: 'Study group not found.' });
    return;
  }

  const existingActive = db
    .prepare("SELECT * FROM super_admin_group_moderator_logs WHERE group_id = ? AND super_admin_id = ? AND status = 'active' LIMIT 1")
    .get(groupId, req.user!.id) as { id: string; entered_at: string } | undefined;

  const now = new Date().toISOString();
  let activeLogId = existingActive?.id || '';
  let enteredAt = existingActive?.entered_at || now;

  if (!existingActive) {
    activeLogId = `samod-${crypto.randomUUID()}`;
    enteredAt = now;
    db.prepare(`
      INSERT INTO super_admin_group_moderator_logs (
        id, group_id, group_name, super_admin_id, super_admin_uid, super_admin_name,
        entered_at, exited_at, duration_seconds, status, reason, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'active', ?, ?)
    `).run(
      activeLogId,
      group.id,
      group.name,
      req.user!.id,
      req.user!.firebase_uid || '',
      req.user!.full_name,
      enteredAt,
      String(req.body?.reason || 'Verified Super Admin moderation & study support').trim().slice(0, 240),
      now
    );

    logModerationAudit({
      actor: req.user!,
      actionPerformed: 'super_admin_enter_group_moderator',
      targetType: 'group',
      targetId: group.id,
      reason: `Super Admin joined study group "${group.name}" as moderator at ${enteredAt}`,
      metadata: { logId: activeLogId, enteredAt, groupName: group.name },
    });

    // Notify ALL group members with persistent notification + real-time WebSocket notice
    const members = db.prepare('SELECT user_id FROM study_group_members WHERE group_id = ?').all(groupId) as Array<{
      user_id: string;
    }>;
    for (const m of members) {
      if (m.user_id === req.user!.id) continue;
      await dispatchNotificationToUser({
        userId: m.user_id,
        type: 'study_group',
        title: `Moderator Joined: ${group.name}`,
        body: `Super Admin ${req.user!.full_name} joined "${group.name}" as a moderator.`,
        linkPage: 'study-groups',
        linkRefId: group.id,
      });
    }

    broadcastToGroupWs(group.id, {
      event: 'group:moderator_joined',
      groupId: group.id,
      moderator: {
        logId: activeLogId,
        id: req.user!.id,
        name: req.user!.full_name,
        enteredAt,
      },
    });
  }

  const { logs, activeModerators } = listModeratorLogs(group.id);
  res.json({
    ok: true,
    logId: activeLogId,
    enteredAt,
    activeModerators,
    moderatorLogs: logs,
  });
});

app.post('/api/study-groups/:id/moderator/leave', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
  const groupId = req.params.id;
  const group = db.prepare('SELECT id, name FROM study_groups WHERE id = ?').get(groupId) as
    | { id: string; name: string }
    | undefined;
  if (!group) {
    res.status(404).json({ error: 'Study group not found.' });
    return;
  }

  const activeRows = db
    .prepare("SELECT id, entered_at FROM super_admin_group_moderator_logs WHERE group_id = ? AND super_admin_id = ? AND status = 'active'")
    .all(groupId, req.user!.id) as Array<{ id: string; entered_at: string }>;

  const now = new Date().toISOString();
  const nowMs = Date.now();
  let totalDuration = 0;

  for (const row of activeRows) {
    const durationSec = Math.max(0, Math.floor((nowMs - Date.parse(row.entered_at)) / 1000));
    totalDuration = durationSec;
    db.prepare(`
      UPDATE super_admin_group_moderator_logs
      SET exited_at = ?, duration_seconds = ?, status = 'exited'
      WHERE id = ?
    `).run(now, durationSec, row.id);

    logModerationAudit({
      actor: req.user!,
      actionPerformed: 'super_admin_exit_group_moderator',
      targetType: 'group',
      targetId: group.id,
      reason: `Super Admin exited study group "${group.name}" moderation (${durationSec}s)`,
      metadata: { logId: row.id, enteredAt: row.entered_at, exitedAt: now, durationSeconds: durationSec },
    });
  }

  if (activeRows.length > 0) {
    broadcastToGroupWs(group.id, {
      event: 'group:moderator_left',
      groupId: group.id,
      moderatorId: req.user!.id,
      moderatorName: req.user!.full_name,
      exitedAt: now,
      durationSeconds: totalDuration,
    });
  }

  const { logs, activeModerators } = listModeratorLogs(group.id);
  res.json({ ok: true, exitedAt: now, activeModerators, moderatorLogs: logs });
});

app.get('/api/study-groups/:id/moderator/logs', requireAuth, (req: AuthedRequest, res) => {
  const groupId = req.params.id;
  const access = canReadStudyWorkspace(groupId, req.user!);
  if (!access.ok) {
    res.status(access.status || 403).json({ error: access.error });
    return;
  }
  const { logs, activeModerators } = listModeratorLogs(groupId);
  res.json({ activeModerators, moderatorLogs: logs });
});

app.post('/api/moderation/report', requireAuth, (req: AuthedRequest, res) => {
  const { targetType, targetId, reason, details } = req.body ?? {};
  if (!['message', 'direct_message', 'file', 'user', 'group', 'community_message', 'community_poll'].includes(targetType) || !targetId || !reason) {
    res.status(400).json({ error: 'Target type, target ID, and reason are required.' });
    return;
  }

  let reportedUserId: string | null = null;
  let groupId: string | null = null;
  let conversationId: string | null = null;
  let contentSnapshot = '';
  let attachmentSnapshot = '';

  if (targetType === 'community_message') {
    const cm = db
      .prepare('SELECT id, group_id, sender_id, content, attachment_json, voice_json FROM class_community_messages WHERE id = ?')
      .get(String(targetId)) as
      | { id: string; group_id: string; sender_id: string; content: string; attachment_json: string | null; voice_json: string | null }
      | undefined;
    if (!cm) {
      res.status(404).json({ error: 'Reported community message not found.' });
      return;
    }
    reportedUserId = cm.sender_id;
    groupId = cm.group_id;
    contentSnapshot = cm.content || 'Class Community attachment/voice message';
    if (cm.attachment_json) {
      try {
        attachmentSnapshot = String(JSON.parse(cm.attachment_json)?.fileUrl || '');
      } catch {
        attachmentSnapshot = '';
      }
    } else if (cm.voice_json) {
      try {
        attachmentSnapshot = String(JSON.parse(cm.voice_json)?.fileUrl || '');
      } catch {
        attachmentSnapshot = '';
      }
    }
  } else if (targetType === 'community_poll') {
    const cp = db
      .prepare('SELECT id, group_id, message_id, created_by, question FROM class_community_polls WHERE id = ?')
      .get(String(targetId)) as
      | { id: string; group_id: string; message_id: string; created_by: string; question: string }
      | undefined;
    if (!cp) {
      res.status(404).json({ error: 'Reported community poll not found.' });
      return;
    }
    reportedUserId = cp.created_by;
    groupId = cp.group_id;
    contentSnapshot = `Poll: ${cp.question}`;
  } else if (targetType === 'message') {
    const m = db
      .prepare('SELECT id, group_id, sender_id, content, attachment_url FROM study_group_messages WHERE id = ?')
      .get(String(targetId)) as
      | { id: string; group_id: string; sender_id: string; content: string; attachment_url: string }
      | undefined;
    if (!m) {
      res.status(404).json({ error: 'Reported message not found.' });
      return;
    }
    reportedUserId = m.sender_id;
    groupId = m.group_id;
    contentSnapshot = m.content;
    attachmentSnapshot = m.attachment_url;
  } else if (targetType === 'direct_message') {
    const dm = db
      .prepare('SELECT id, conversation_id, sender_id, recipient_id, content, attachment_url FROM direct_messages WHERE id = ?')
      .get(String(targetId)) as
      | { id: string; conversation_id: string; sender_id: string; recipient_id: string; content: string; attachment_url: string }
      | undefined;
    if (!dm || (dm.sender_id !== req.user!.id && dm.recipient_id !== req.user!.id)) {
      res.status(404).json({ error: 'Reported direct message not found in your conversations.' });
      return;
    }
    reportedUserId = dm.sender_id;
    conversationId = dm.conversation_id;
    contentSnapshot = dm.content;
    attachmentSnapshot = dm.attachment_url;
  } else if (targetType === 'file') {
    const f = db
      .prepare('SELECT id, group_id, uploader_id, title, file_name, file_url FROM study_group_files WHERE id = ?')
      .get(String(targetId)) as
      | { id: string; group_id: string; uploader_id: string; title: string; file_name: string; file_url: string }
      | undefined;
    if (!f) {
      res.status(404).json({ error: 'Reported file not found.' });
      return;
    }
    reportedUserId = f.uploader_id;
    groupId = f.group_id;
    contentSnapshot = `${f.title} (${f.file_name})`;
    attachmentSnapshot = f.file_url;
  } else if (targetType === 'group') {
    const g = db.prepare('SELECT id, name, description, created_by FROM study_groups WHERE id = ?').get(String(targetId)) as
      | { id: string; name: string; description: string; created_by: string }
      | undefined;
    if (!g) {
      res.status(404).json({ error: 'Reported group not found.' });
      return;
    }
    groupId = g.id;
    reportedUserId = g.created_by;
    contentSnapshot = `${g.name}${g.description ? ` — ${g.description}` : ''}`;
  } else if (targetType === 'user') {
    const u = db.prepare('SELECT id, full_name FROM users WHERE id = ?').get(String(targetId)) as
      | { id: string; full_name: string }
      | undefined;
    if (!u) {
      res.status(404).json({ error: 'Reported user not found.' });
      return;
    }
    reportedUserId = u.id;
    contentSnapshot = u.full_name;
  }

  const id = `rep-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO moderation_reports (
      id, reporter_id, target_type, target_id, reported_user_id, group_id, conversation_id,
      content_snapshot, attachment_url_snapshot, reason, details, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)
  `).run(
    id,
    req.user!.id,
    targetType,
    String(targetId),
    reportedUserId,
    groupId,
    conversationId,
    contentSnapshot.slice(0, 1000),
    attachmentSnapshot,
    String(reason).trim().slice(0, 250),
    String(details || '').trim().slice(0, 1000),
    now
  );
  res.status(201).json({ id });
});

// ==================== UNIFIED COMMUNITY MODERATION CENTER ====================
app.get('/api/moderation/center', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const isSuper = isVerifiedSuperAdminUser(req.user);
  const settings = getCommunitySettings();

  const reports = db
    .prepare(`
      SELECT r.*,
        rep.full_name as reporter_name,
        ru.full_name as reported_user_name,
        ru.student_number as reported_user_student_number,
        ru.role as reported_user_role,
        ru.community_status as reported_user_community_status,
        ru.messaging_blocked as reported_user_messaging_blocked,
        ru.moderation_warnings as reported_user_warnings,
        g.name as group_name,
        g.is_archived as group_is_archived
      FROM moderation_reports r
      JOIN users rep ON rep.id = r.reporter_id
      LEFT JOIN users ru ON ru.id = r.reported_user_id
      LEFT JOIN study_groups g ON g.id = COALESCE(r.group_id, CASE WHEN r.target_type = 'group' THEN r.target_id ELSE NULL END)
      ORDER BY
        CASE r.status WHEN 'escalated' THEN 0 WHEN 'open' THEN 1 WHEN 'under_review' THEN 2 ELSE 3 END,
        r.created_at DESC
      LIMIT 200
    `)
    .all();

  const warnings = db
    .prepare(`
      SELECT w.*, u.full_name as student_name, u.student_number as student_number
      FROM user_warnings w
      JOIN users u ON u.id = w.user_id
      ORDER BY w.created_at DESC
      LIMIT 100
    `)
    .all();

  // Regular Admins see moderation report/group/warning logs, NEVER private DM inspection trails
  const auditLogs = isSuper
    ? db.prepare('SELECT * FROM moderation_audit_log ORDER BY created_at DESC LIMIT 250').all()
    : db
        .prepare(
          "SELECT * FROM moderation_audit_log WHERE action_performed NOT LIKE 'inspect_%' ORDER BY created_at DESC LIMIT 120"
        )
        .all();

  res.json({
    reports,
    warnings,
    auditLogs,
    communitySettings: settings,
    permissions: {
      isSuperAdmin: isSuper,
      canRestrictCommunity: isSuper || settings.community_regular_admin_can_restrict,
      canManageGroupMembers: isSuper || settings.community_regular_admin_can_manage_groups,
      canInspectAllMessages: isSuper,
      canRestoreContent: isSuper,
      canDeleteStudentAccounts: isSuper,
      canEditSecuritySettings: isSuper,
    },
  });
});

app.post('/api/moderation/reports/:id/action', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const reportId = req.params.id;
  const isSuper = isVerifiedSuperAdminUser(req.user);
  const settings = getCommunitySettings();
  const { action, notes, restrictHours } = req.body ?? {};

  const validActions = [
    'approve',
    'remove_content',
    'warn_student',
    'restrict_messaging',
    'escalate',
    'dismiss',
    'restore_content',
  ];
  if (!validActions.includes(action)) {
    res.status(400).json({ error: 'Unsupported moderation action.' });
    return;
  }

  const report = db.prepare('SELECT * FROM moderation_reports WHERE id = ?').get(reportId) as
    | {
        id: string;
        target_type: string;
        target_id: string;
        reported_user_id: string | null;
        group_id: string | null;
        conversation_id: string | null;
        reason: string;
        status: string;
      }
    | undefined;
  if (!report) {
    res.status(404).json({ error: 'Moderation report not found.' });
    return;
  }

  const cleanNotes = String(notes || '').trim().slice(0, 500);
  const actorRole: 'super_admin' | 'admin' = isSuper ? 'super_admin' : 'admin';
  const now = new Date().toISOString();

  let targetUser = report.reported_user_id
    ? (db
        .prepare('SELECT id, full_name, role FROM users WHERE id = ?')
        .get(report.reported_user_id) as { id: string; full_name: string; role: string } | undefined)
    : undefined;

  if (targetUser?.role === 'super_admin' && !isSuper && ['remove_content', 'warn_student', 'restrict_messaging'].includes(action)) {
    res.status(403).json({ error: 'Regular Administrators cannot sanction or restrict the Primary Super Administrator.' });
    return;
  }

  if (action === 'restore_content') {
    if (!isSuper) {
      res.status(403).json({ error: 'Only the Primary Super Administrator can restore removed content.' });
      return;
    }
    if (report.target_type === 'community_message') {
      db.prepare("UPDATE class_community_messages SET is_deleted = 0, deleted_at = NULL, deleted_by = NULL, deleted_reason = '', updated_at = ? WHERE id = ?").run(now, report.target_id);
      const restored = getSingleCommunityMessage(report.target_id, req.user!.id, getOnlineCommunityUserIds());
      if (restored) {
        broadcastCommunityWs({ event: 'community:message-updated', groupId: restored.groupId, message: restored });
      }
    } else if (report.target_type === 'community_poll') {
      const cp = db.prepare('SELECT message_id, group_id FROM class_community_polls WHERE id = ?').get(report.target_id) as { message_id: string; group_id: string } | undefined;
      if (cp) {
        db.prepare("UPDATE class_community_messages SET is_deleted = 0, deleted_at = NULL, deleted_by = NULL, deleted_reason = '', updated_at = ? WHERE id = ?").run(now, cp.message_id);
        const restored = getSingleCommunityMessage(cp.message_id, req.user!.id, getOnlineCommunityUserIds());
        if (restored) {
          broadcastCommunityWs({ event: 'community:message-updated', groupId: restored.groupId || cp.group_id, message: restored });
        }
      }
    } else if (report.target_type === 'message') {
      db.prepare("UPDATE study_group_messages SET is_deleted = 0, deleted_at = NULL, deleted_by = NULL, deleted_reason = '' WHERE id = ?").run(report.target_id);
    } else if (report.target_type === 'file') {
      db.prepare("UPDATE study_group_files SET is_deleted = 0, deleted_at = NULL, deleted_by = NULL, deleted_reason = '' WHERE id = ?").run(report.target_id);
    } else if (report.target_type === 'direct_message') {
      db.prepare("UPDATE direct_messages SET is_deleted = 0, deleted_at = NULL, deleted_by = NULL, deleted_reason = '' WHERE id = ?").run(report.target_id);
    } else if (report.target_type === 'group') {
      db.prepare("UPDATE study_groups SET is_archived = 0, archived_at = NULL, archived_by = NULL, archived_reason = '' WHERE id = ?").run(report.target_id);
    }
    db.prepare(`
      UPDATE moderation_reports
      SET status = 'resolved', reviewed_by = ?, reviewed_by_name = ?, reviewed_by_role = ?, resolution_action = 'restored', resolution_notes = ?, reviewed_at = ?
      WHERE id = ?
    `).run(req.user!.id, req.user!.full_name, actorRole, cleanNotes || 'Content restored by Super Administrator', now, report.id);

    logModerationAudit({
      actor: req.user!,
      actionPerformed: 'restore_reported_content',
      targetType: report.target_type,
      targetId: report.target_id,
      affectedUserId: targetUser?.id || null,
      affectedUserName: targetUser?.full_name || null,
      reason: cleanNotes || 'Restored reported content after review',
      moderationCaseId: report.id,
    });
    res.json({ ok: true });
    return;
  }

  if (action === 'approve' || action === 'dismiss') {
    const nextStatus = action === 'dismiss' ? 'dismissed' : 'resolved';
    db.prepare(`
      UPDATE moderation_reports
      SET status = ?, reviewed_by = ?, reviewed_by_name = ?, reviewed_by_role = ?, resolution_action = ?, resolution_notes = ?, reviewed_at = ?
      WHERE id = ?
    `).run(nextStatus, req.user!.id, req.user!.full_name, actorRole, action === 'dismiss' ? 'dismissed' : 'approved', cleanNotes, now, report.id);

    logModerationAudit({
      actor: req.user!,
      actionPerformed: action === 'dismiss' ? 'dismiss_report' : 'approve_reported_content',
      targetType: report.target_type,
      targetId: report.target_id,
      affectedUserId: targetUser?.id || null,
      affectedUserName: targetUser?.full_name || null,
      reason: cleanNotes || (action === 'dismiss' ? 'Report dismissed' : 'Content approved after moderation review'),
      moderationCaseId: report.id,
    });
    res.json({ ok: true });
    return;
  }

  if (action === 'escalate') {
    db.prepare(`
      UPDATE moderation_reports
      SET status = 'escalated', escalated_to_super_admin = 1, escalated_by = ?, escalated_at = ?,
          reviewed_by = ?, reviewed_by_name = ?, reviewed_by_role = ?, resolution_action = 'escalated', resolution_notes = ?, reviewed_at = ?
      WHERE id = ?
    `).run(req.user!.id, now, req.user!.id, req.user!.full_name, actorRole, cleanNotes, now, report.id);

    logModerationAudit({
      actor: req.user!,
      actionPerformed: 'escalate_to_super_admin',
      targetType: report.target_type,
      targetId: report.target_id,
      affectedUserId: targetUser?.id || null,
      affectedUserName: targetUser?.full_name || null,
      reason: cleanNotes || report.reason,
      moderationCaseId: report.id,
    });

    await notifySuperAdminsOfEscalation({
      reportId: report.id,
      escalatedByName: req.user!.full_name,
      reason: cleanNotes || report.reason,
      targetType: report.target_type,
    });

    res.json({ ok: true });
    return;
  }

  if (action === 'remove_content') {
    const removalReason = cleanNotes || `Removed due to report: ${report.reason}`;
    if (report.target_type === 'community_message') {
      const msgRow = db.prepare('SELECT group_id FROM class_community_messages WHERE id = ?').get(report.target_id) as { group_id: string } | undefined;
      db.prepare('UPDATE class_community_messages SET is_deleted = 1, is_pinned = 0, deleted_at = ?, deleted_by = ?, deleted_reason = ?, updated_at = ? WHERE id = ?').run(
        now,
        req.user!.id,
        removalReason,
        now,
        report.target_id
      );
      broadcastCommunityWs({
        event: 'community:message-deleted',
        groupId: msgRow?.group_id || MAIN_COMMUNITY_GROUP_ID,
        messageId: report.target_id,
        deletedReason: removalReason,
      });
    } else if (report.target_type === 'community_poll') {
      const cp = db.prepare('SELECT message_id, group_id FROM class_community_polls WHERE id = ?').get(report.target_id) as { message_id: string; group_id: string } | undefined;
      if (cp) {
        db.prepare('UPDATE class_community_messages SET is_deleted = 1, is_pinned = 0, deleted_at = ?, deleted_by = ?, deleted_reason = ?, updated_at = ? WHERE id = ?').run(
          now,
          req.user!.id,
          removalReason,
          now,
          cp.message_id
        );
        broadcastCommunityWs({
          event: 'community:message-deleted',
          groupId: cp.group_id || MAIN_COMMUNITY_GROUP_ID,
          messageId: cp.message_id,
          deletedReason: removalReason,
        });
      }
    } else if (report.target_type === 'message') {
      db.prepare('UPDATE study_group_messages SET is_deleted = 1, deleted_at = ?, deleted_by = ?, deleted_reason = ? WHERE id = ?').run(
        now,
        req.user!.id,
        removalReason,
        report.target_id
      );
    } else if (report.target_type === 'file') {
      db.prepare('UPDATE study_group_files SET is_deleted = 1, deleted_at = ?, deleted_by = ?, deleted_reason = ? WHERE id = ?').run(
        now,
        req.user!.id,
        removalReason,
        report.target_id
      );
    } else if (report.target_type === 'direct_message') {
      db.prepare('UPDATE direct_messages SET is_deleted = 1, deleted_at = ?, deleted_by = ?, deleted_reason = ? WHERE id = ?').run(
        now,
        req.user!.id,
        removalReason,
        report.target_id
      );
    } else if (report.target_type === 'group') {
      if (!isSuper) {
        res.status(403).json({
          error: 'Regular Administrators cannot archive or delete entire study groups. Escalate this group report to the Super Administrator.',
        });
        return;
      }
      db.prepare('UPDATE study_groups SET is_archived = 1, archived_at = ?, archived_by = ?, archived_reason = ? WHERE id = ?').run(
        now,
        req.user!.id,
        removalReason,
        report.target_id
      );
    }

    db.prepare(`
      UPDATE moderation_reports
      SET status = 'resolved', reviewed_by = ?, reviewed_by_name = ?, reviewed_by_role = ?, resolution_action = 'removed', resolution_notes = ?, reviewed_at = ?
      WHERE id = ?
    `).run(req.user!.id, req.user!.full_name, actorRole, removalReason, now, report.id);

    logModerationAudit({
      actor: req.user!,
      actionPerformed: `remove_reported_${report.target_type}`,
      targetType: report.target_type,
      targetId: report.target_id,
      affectedUserId: targetUser?.id || null,
      affectedUserName: targetUser?.full_name || null,
      reason: removalReason,
      moderationCaseId: report.id,
    });

    if (targetUser && targetUser.id !== req.user!.id) {
      void dispatchNotificationToUser({
        userId: targetUser.id,
        type: 'system',
        title: 'Community Content Removed by Moderation',
        body: `Content you posted (${report.target_type.replace('_', ' ')}) was removed after review. Reason: ${removalReason}`,
        linkPage: 'study-groups',
      });
    }
    res.json({ ok: true });
    return;
  }

  if (action === 'warn_student') {
    if (!targetUser) {
      res.status(400).json({ error: 'No target user is linked to this report.' });
      return;
    }
    const warnReason = cleanNotes || `Safety warning regarding report: ${report.reason}`;
    const warnId = `warn-${crypto.randomUUID()}`;
    db.prepare(`
      INSERT INTO user_warnings (id, user_id, issued_by_id, issued_by_name, issued_by_role, reason, moderation_case_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(warnId, targetUser.id, req.user!.id, req.user!.full_name, actorRole, warnReason, report.id, now);
    db.prepare('UPDATE users SET moderation_warnings = COALESCE(moderation_warnings, 0) + 1, updated_at = ? WHERE id = ?').run(
      now,
      targetUser.id
    );
    db.prepare(`
      UPDATE moderation_reports
      SET status = 'resolved', reviewed_by = ?, reviewed_by_name = ?, reviewed_by_role = ?, resolution_action = 'warned', resolution_notes = ?, reviewed_at = ?
      WHERE id = ?
    `).run(req.user!.id, req.user!.full_name, actorRole, warnReason, now, report.id);

    logModerationAudit({
      actor: req.user!,
      actionPerformed: 'warn_student',
      targetType: 'user',
      targetId: targetUser.id,
      affectedUserId: targetUser.id,
      affectedUserName: targetUser.full_name,
      reason: warnReason,
      moderationCaseId: report.id,
    });

    await dispatchNotificationToUser({
      userId: targetUser.id,
      type: 'system',
      title: 'Official Community Safety Warning',
      body: `Administrator ${req.user!.full_name} issued a community conduct warning: ${warnReason}`,
      linkPage: 'study-groups',
    });
    res.json({ ok: true });
    return;
  }

  if (action === 'restrict_messaging') {
    if (!isSuper && !settings.community_regular_admin_can_restrict) {
      res.status(403).json({
        error: 'Temporary restriction by Regular Administrators is disabled by the Super Administrator. Escalate this case instead.',
      });
      return;
    }
    if (!targetUser) {
      res.status(400).json({ error: 'No target user is linked to this report.' });
      return;
    }
    const hoursRaw = Number(restrictHours || 24);
    const maxHours = isSuper ? 24 * 365 : 24 * 7; // Regular Admin capped at temporary 7-day restriction
    const safeHours = Math.max(1, Math.min(maxHours, Number.isFinite(hoursRaw) ? Math.floor(hoursRaw) : 24));
    const untilIso = new Date(Date.now() + safeHours * 3600_000).toISOString();
    const restReason = cleanNotes || `Temporary ${safeHours}h community & messaging restriction (${report.reason})`;

    db.prepare(`
      UPDATE users
      SET community_status = 'restricted',
          community_restricted_until = ?,
          community_restriction_reason = ?,
          messaging_blocked = 1,
          updated_at = ?
      WHERE id = ?
    `).run(untilIso, restReason, now, targetUser.id);

    db.prepare(`
      UPDATE moderation_reports
      SET status = 'resolved', reviewed_by = ?, reviewed_by_name = ?, reviewed_by_role = ?, resolution_action = 'restricted', resolution_notes = ?, reviewed_at = ?
      WHERE id = ?
    `).run(req.user!.id, req.user!.full_name, actorRole, restReason, now, report.id);

    logModerationAudit({
      actor: req.user!,
      actionPerformed: 'restrict_messaging_and_community',
      targetType: 'user',
      targetId: targetUser.id,
      affectedUserId: targetUser.id,
      affectedUserName: targetUser.full_name,
      reason: restReason,
      moderationCaseId: report.id,
      metadata: { hours: safeHours, untilIso },
    });

    await dispatchNotificationToUser({
      userId: targetUser.id,
      type: 'system',
      title: 'Messaging & Community Access Temporarily Restricted',
      body: `Your messaging and community access is restricted for ${safeHours} hours. Reason: ${restReason}`,
      linkPage: 'messages',
    });
    res.json({ ok: true });
  }
});

app.post('/api/moderation/groups/:groupId/members/remove', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const isSuper = isVerifiedSuperAdminUser(req.user);
  const settings = getCommunitySettings();
  if (!isSuper && !settings.community_regular_admin_can_manage_groups) {
    res.status(403).json({ error: 'Group membership moderation by Regular Administrators is disabled by the Super Administrator.' });
    return;
  }
  const { userId, reason } = req.body ?? {};
  const targetUser = db.prepare('SELECT id, full_name, role FROM users WHERE id = ?').get(String(userId || '')) as
    | { id: string; full_name: string; role: string }
    | undefined;
  if (!targetUser) {
    res.status(404).json({ error: 'Member not found.' });
    return;
  }
  if (targetUser.role === 'super_admin') {
    res.status(403).json({ error: 'Cannot remove the Super Administrator from a study group.' });
    return;
  }
  const group = db.prepare('SELECT id, name FROM study_groups WHERE id = ?').get(req.params.groupId) as
    | { id: string; name: string }
    | undefined;
  if (!group) {
    res.status(404).json({ error: 'Study group not found.' });
    return;
  }
  if (!isSuper) {
    const hasReport = Boolean(
      db.prepare("SELECT 1 FROM moderation_reports WHERE (target_type = 'group' AND target_id = ?) OR group_id = ?").get(
        group.id,
        group.id
      )
    );
    if (!hasReport) {
      res.status(403).json({
        error: 'Regular Administrators may only adjust membership for study groups with an active moderation report.',
      });
      return;
    }
  }
  db.prepare('DELETE FROM study_group_members WHERE group_id = ? AND user_id = ?').run(group.id, targetUser.id);
  logModerationAudit({
    actor: req.user!,
    actionPerformed: 'remove_group_member',
    targetType: 'group',
    targetId: group.id,
    affectedUserId: targetUser.id,
    affectedUserName: targetUser.full_name,
    reason: String(reason || `Removed ${targetUser.full_name} from study group "${group.name}"`),
  });
  res.json({ ok: true });
});

// ==================== SUPER ADMIN EXCLUSIVE COMMUNITY CONTROL ====================
app.get('/api/super-admin/community/overview', requireAuth, requireSuperAdmin, (_req, res) => {
  const settings = getCommunitySettings();
  const students = db
    .prepare(`
      SELECT id, full_name, email, student_number, role, avatar_url, community_status,
        community_restricted_until, community_restriction_reason, messaging_blocked, moderation_warnings
      FROM users
      ORDER BY CASE role WHEN 'super_admin' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, full_name ASC
    `)
    .all();

  const groups = db
    .prepare(`
      SELECT g.*, s.name as subject_name, u.full_name as creator_name,
        (SELECT COUNT(*) FROM study_group_members m WHERE m.group_id = g.id) as member_count,
        (SELECT COUNT(*) FROM study_group_messages msg WHERE msg.group_id = g.id AND COALESCE(msg.is_deleted, 0) = 0) as message_count,
        (SELECT COUNT(*) FROM study_group_messages msg WHERE msg.group_id = g.id AND COALESCE(msg.is_deleted, 0) = 1) as deleted_message_count
      FROM study_groups g
      LEFT JOIN subjects s ON s.id = g.subject_id
      JOIN users u ON u.id = g.created_by
      ORDER BY COALESCE(g.is_archived, 0) ASC, g.created_at DESC
    `)
    .all();

  const deletedGroupMessages = db
    .prepare(`
      SELECT msg.*, g.name as group_name, u.full_name as sender_name
      FROM study_group_messages msg
      JOIN study_groups g ON g.id = msg.group_id
      JOIN users u ON u.id = msg.sender_id
      WHERE COALESCE(msg.is_deleted, 0) = 1
      ORDER BY msg.deleted_at DESC
      LIMIT 100
    `)
    .all();

  const deletedGroupFiles = db
    .prepare(`
      SELECT f.*, g.name as group_name, u.full_name as uploader_name
      FROM study_group_files f
      JOIN study_groups g ON g.id = f.group_id
      JOIN users u ON u.id = f.uploader_id
      WHERE COALESCE(f.is_deleted, 0) = 1
      ORDER BY f.deleted_at DESC
      LIMIT 100
    `)
    .all();

  const deletedDirectMessages = db
    .prepare(`
      SELECT dm.*, s.full_name as sender_name, r.full_name as recipient_name
      FROM direct_messages dm
      JOIN users s ON s.id = dm.sender_id
      JOIN users r ON r.id = dm.recipient_id
      WHERE COALESCE(dm.is_deleted, 0) = 1
      ORDER BY dm.deleted_at DESC
      LIMIT 100
    `)
    .all();

  const auditLogs = db
    .prepare('SELECT * FROM moderation_audit_log ORDER BY created_at DESC LIMIT 300')
    .all();

  const adminActivitySummary = db
    .prepare(`
      SELECT admin_id, admin_uid, admin_name, admin_role,
        COUNT(*) as action_count,
        MAX(created_at) as last_action_at
      FROM moderation_audit_log
      GROUP BY admin_id, admin_uid, admin_name, admin_role
      ORDER BY action_count DESC
    `)
    .all();

  res.json({
    settings,
    students,
    groups,
    deletedItems: {
      groupMessages: deletedGroupMessages,
      groupFiles: deletedGroupFiles,
      directMessages: deletedDirectMessages,
    },
    auditLogs,
    adminActivitySummary,
  });
});

app.get('/api/super-admin/community/direct-messages', requireAuth, requireSuperAdmin, (_req, res) => {
  const threads = db
    .prepare(`
      SELECT c.*,
        ua.full_name as user_a_name, ua.student_number as user_a_number, ua.avatar_url as user_a_avatar,
        ub.full_name as user_b_name, ub.student_number as user_b_number, ub.avatar_url as user_b_avatar,
        (SELECT COUNT(*) FROM direct_messages dm WHERE dm.conversation_id = c.id) as total_messages,
        (SELECT COUNT(*) FROM direct_messages dm WHERE dm.conversation_id = c.id AND COALESCE(dm.is_deleted, 0) = 1) as deleted_messages
      FROM direct_conversations c
      JOIN users ua ON ua.id = c.user_a_id
      JOIN users ub ON ub.id = c.user_b_id
      ORDER BY c.last_message_at DESC
    `)
    .all();
  res.json({ threads });
});

app.get('/api/super-admin/community/direct-messages/:conversationId', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
  const convId = req.params.conversationId;
  const reason = String(req.query.reason || '').trim();
  if (reason.length < 4) {
    res.status(400).json({
      error: 'A legitimate safety/moderation inspection reason (min 4 characters) is required and recorded in the audit log.',
    });
    return;
  }
  const conv = db
    .prepare(`
      SELECT c.*, ua.full_name as user_a_name, ub.full_name as user_b_name
      FROM direct_conversations c
      JOIN users ua ON ua.id = c.user_a_id
      JOIN users ub ON ub.id = c.user_b_id
      WHERE c.id = ?
    `)
    .get(convId) as
    | { id: string; user_a_id: string; user_b_id: string; user_a_name: string; user_b_name: string }
    | undefined;
  if (!conv) {
    res.status(404).json({ error: 'Direct message conversation not found.' });
    return;
  }

  const messages = db
    .prepare(`
      SELECT dm.*, s.full_name as sender_name, s.avatar_url as sender_avatar
      FROM direct_messages dm
      JOIN users s ON s.id = dm.sender_id
      WHERE dm.conversation_id = ?
      ORDER BY dm.created_at ASC
      LIMIT 500
    `)
    .all(convId);

  logModerationAudit({
    actor: req.user!,
    actionPerformed: 'inspect_direct_messages',
    targetType: 'direct_conversation',
    targetId: convId,
    affectedUserId: `${conv.user_a_id},${conv.user_b_id}`,
    affectedUserName: `${conv.user_a_name} & ${conv.user_b_name}`,
    reason,
  });

  res.json({ conversation: conv, messages });
});

app.get('/api/super-admin/community/groups/:groupId/inspection', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
  const groupId = req.params.groupId;
  const group = db
    .prepare('SELECT g.*, u.full_name as creator_name FROM study_groups g JOIN users u ON u.id = g.created_by WHERE g.id = ?')
    .get(groupId) as { id: string; name: string } | undefined;
  if (!group) {
    res.status(404).json({ error: 'Study group not found.' });
    return;
  }
  const members = db
    .prepare(`
      SELECT u.id, u.full_name, u.student_number, u.role as account_role, m.role as group_role, m.joined_at
      FROM study_group_members m
      JOIN users u ON u.id = m.user_id
      WHERE m.group_id = ?
    `)
    .all(groupId);
  const messages = db
    .prepare(`
      SELECT msg.*, u.full_name as sender_name
      FROM study_group_messages msg
      JOIN users u ON u.id = msg.sender_id
      WHERE msg.group_id = ?
      ORDER BY msg.created_at ASC
      LIMIT 500
    `)
    .all(groupId);
  const files = db
    .prepare(`
      SELECT f.*, u.full_name as uploader_name
      FROM study_group_files f
      JOIN users u ON u.id = f.uploader_id
      WHERE f.group_id = ?
      ORDER BY f.created_at DESC
    `)
    .all(groupId);

  logModerationAudit({
    actor: req.user!,
    actionPerformed: 'inspect_group_conversation',
    targetType: 'group',
    targetId: groupId,
    reason: String(req.query.reason || `Safety inspection of group "${group.name}"`),
  });

  res.json({ group, members, messages, files });
});

app.post('/api/super-admin/community/users/:userId/status', requireAuth, requireSuperAdmin, async (req: AuthedRequest, res) => {
  const targetId = req.params.userId;
  const { communityStatus, messagingBlocked, restrictHours, reason } = req.body ?? {};
  const target = db.prepare('SELECT id, full_name, role FROM users WHERE id = ?').get(targetId) as
    | { id: string; full_name: string; role: string }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'Student account not found.' });
    return;
  }
  if (target.role === 'super_admin') {
    res.status(403).json({ error: 'Cannot suspend or block the Primary Super Administrator.' });
    return;
  }

  const nextStatus = ['active', 'restricted', 'suspended'].includes(communityStatus) ? communityStatus : 'active';
  const nextMsgBlocked = messagingBlocked === true || nextStatus === 'suspended' ? 1 : 0;
  const cleanReason = String(reason || '').trim().slice(0, 400);
  if (nextStatus !== 'active' || nextMsgBlocked === 1) {
    if (cleanReason.length < 3) {
      res.status(400).json({ error: 'Please provide a reason for suspending or restricting this account.' });
      return;
    }
  }
  const untilIso =
    nextStatus === 'restricted' && Number(restrictHours) > 0
      ? new Date(Date.now() + Math.floor(Number(restrictHours)) * 3600_000).toISOString()
      : null;

  const now = new Date().toISOString();
  db.prepare(`
    UPDATE users
    SET community_status = ?,
        community_restricted_until = ?,
        community_restriction_reason = ?,
        messaging_blocked = ?,
        updated_at = ?
    WHERE id = ?
  `).run(nextStatus, untilIso, nextStatus === 'active' && !nextMsgBlocked ? '' : cleanReason, nextMsgBlocked, now, targetId);

  logModerationAudit({
    actor: req.user!,
    actionPerformed:
      nextStatus === 'active' && !nextMsgBlocked
        ? 'restore_community_access'
        : `set_community_${nextStatus}`,
    targetType: 'user',
    targetId,
    affectedUserId: targetId,
    affectedUserName: target.full_name,
    reason: cleanReason || 'Restored full community & messaging access',
    metadata: { nextStatus, messagingBlocked: Boolean(nextMsgBlocked), untilIso },
  });

  await dispatchNotificationToUser({
    userId: targetId,
    type: 'system',
    title:
      nextStatus === 'active' && !nextMsgBlocked
        ? 'Community Access Restored'
        : 'Community & Messaging Status Updated',
    body:
      nextStatus === 'active' && !nextMsgBlocked
        ? 'Your community and direct messaging access has been restored by the Super Administrator.'
        : `Account status: ${nextStatus.toUpperCase()}${nextMsgBlocked ? ' (Messaging Blocked)' : ''}. Reason: ${cleanReason}`,
    linkPage: 'study-groups',
  });

  res.json({ ok: true });
});

app.post('/api/super-admin/community/groups/:groupId/archive', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
  const group = db.prepare('SELECT id, name, created_by FROM study_groups WHERE id = ?').get(req.params.groupId) as
    | { id: string; name: string; created_by: string }
    | undefined;
  if (!group) {
    res.status(404).json({ error: 'Study group not found.' });
    return;
  }
  const cleanReason = String(req.body?.reason || 'Archived by Super Administrator').trim().slice(0, 400);
  db.prepare(`
    UPDATE study_groups
    SET is_archived = 1, archived_at = ?, archived_by = ?, archived_reason = ?
    WHERE id = ?
  `).run(new Date().toISOString(), req.user!.id, cleanReason, group.id);

  logModerationAudit({
    actor: req.user!,
    actionPerformed: 'archive_study_group',
    targetType: 'group',
    targetId: group.id,
    affectedUserId: group.created_by,
    reason: cleanReason,
  });
  res.json({ ok: true });
});

app.post('/api/super-admin/community/groups/:groupId/restore', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
  const group = db.prepare('SELECT id, name, created_by FROM study_groups WHERE id = ?').get(req.params.groupId) as
    | { id: string; name: string; created_by: string }
    | undefined;
  if (!group) {
    res.status(404).json({ error: 'Study group not found.' });
    return;
  }
  db.prepare("UPDATE study_groups SET is_archived = 0, archived_at = NULL, archived_by = NULL, archived_reason = '' WHERE id = ?").run(
    group.id
  );
  logModerationAudit({
    actor: req.user!,
    actionPerformed: 'restore_study_group',
    targetType: 'group',
    targetId: group.id,
    affectedUserId: group.created_by,
    reason: String(req.body?.reason || `Restored archived group "${group.name}"`),
  });
  res.json({ ok: true });
});

app.post('/api/super-admin/community/restore', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
  const { targetType, targetId, reason } = req.body ?? {};
  const cleanReason = String(reason || 'Content restored by Super Administrator after review').trim().slice(0, 400);
  if (!targetType || !targetId) {
    res.status(400).json({ error: 'targetType and targetId are required.' });
    return;
  }

  let affectedUserId: string | null = null;
  if (targetType === 'group_message') {
    const m = db.prepare('SELECT id, sender_id FROM study_group_messages WHERE id = ?').get(targetId) as
      | { id: string; sender_id: string }
      | undefined;
    if (!m) {
      res.status(404).json({ error: 'Group message not found.' });
      return;
    }
    affectedUserId = m.sender_id;
    db.prepare("UPDATE study_group_messages SET is_deleted = 0, deleted_at = NULL, deleted_by = NULL, deleted_reason = '' WHERE id = ?").run(targetId);
  } else if (targetType === 'group_file') {
    const f = db.prepare('SELECT id, uploader_id FROM study_group_files WHERE id = ?').get(targetId) as
      | { id: string; uploader_id: string }
      | undefined;
    if (!f) {
      res.status(404).json({ error: 'Group file not found.' });
      return;
    }
    affectedUserId = f.uploader_id;
    db.prepare("UPDATE study_group_files SET is_deleted = 0, deleted_at = NULL, deleted_by = NULL, deleted_reason = '' WHERE id = ?").run(targetId);
  } else if (targetType === 'direct_message') {
    const dm = db.prepare('SELECT id, sender_id FROM direct_messages WHERE id = ?').get(targetId) as
      | { id: string; sender_id: string }
      | undefined;
    if (!dm) {
      res.status(404).json({ error: 'Direct message not found.' });
      return;
    }
    affectedUserId = dm.sender_id;
    db.prepare("UPDATE direct_messages SET is_deleted = 0, deleted_at = NULL, deleted_by = NULL, deleted_reason = '' WHERE id = ?").run(targetId);
  } else if (targetType === 'study_group') {
    const g = db.prepare('SELECT id, created_by FROM study_groups WHERE id = ?').get(targetId) as
      | { id: string; created_by: string }
      | undefined;
    if (!g) {
      res.status(404).json({ error: 'Study group not found.' });
      return;
    }
    affectedUserId = g.created_by;
    db.prepare("UPDATE study_groups SET is_archived = 0, archived_at = NULL, archived_by = NULL, archived_reason = '' WHERE id = ?").run(targetId);
  } else {
    res.status(400).json({ error: 'Invalid restore targetType.' });
    return;
  }

  logModerationAudit({
    actor: req.user!,
    actionPerformed: `restore_${targetType}`,
    targetType,
    targetId,
    affectedUserId,
    reason: cleanReason,
  });

  res.json({ ok: true });
});

app.patch('/api/super-admin/community/settings', requireAuth, requireSuperAdmin, (req: AuthedRequest, res) => {
  const b = req.body ?? {};
  const now = new Date().toISOString();
  const upsert = db.prepare(`
    INSERT INTO class_settings (key, value, updated_by, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
  `);

  if (typeof b.community_privacy_notice === 'string' && b.community_privacy_notice.trim()) {
    upsert.run('community_privacy_notice', b.community_privacy_notice.trim().slice(0, 600), req.user!.id, now);
  }
  const boolKeys = [
    'community_direct_messaging_enabled',
    'community_group_creation_enabled',
    'community_file_sharing_enabled',
    'community_regular_admin_can_restrict',
    'community_regular_admin_can_manage_groups',
  ] as const;
  for (const k of boolKeys) {
    if (typeof b[k] === 'boolean') {
      upsert.run(k, b[k] ? 'true' : 'false', req.user!.id, now);
    }
  }

  logModerationAudit({
    actor: req.user!,
    actionPerformed: 'update_community_settings',
    targetType: 'settings',
    targetId: 'community_settings',
    reason: 'Updated platform-wide community settings & privacy disclosure',
  });

  res.json({ settings: getCommunitySettings() });
});

app.get('/api/blocks', requireAuth, (req: AuthedRequest, res) => {
  const blocked = db.prepare(`
    SELECT b.blocked_id, b.created_at, u.full_name, u.student_number
    FROM user_blocks b
    JOIN users u ON u.id = b.blocked_id
    WHERE b.blocker_id = ?
  `).all(req.user!.id);
  res.json({ blocked });
});

app.post('/api/blocks/:targetUserId', requireAuth, (req: AuthedRequest, res) => {
  if (req.params.targetUserId === req.user!.id) {
    res.status(400).json({ error: 'Cannot block yourself.' });
    return;
  }
  db.prepare('INSERT OR IGNORE INTO user_blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)').run(
    req.user!.id,
    req.params.targetUserId,
    new Date().toISOString()
  );
  res.json({ ok: true });
});

app.delete('/api/blocks/:targetUserId', requireAuth, (req: AuthedRequest, res) => {
  db.prepare('DELETE FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?').run(
    req.user!.id,
    req.params.targetUserId
  );
  res.json({ ok: true });
});

// ==================== NOTIFICATIONS ====================
app.get('/api/notifications', requireAuth, (req: AuthedRequest, res) => {
  const notifications = db.prepare(`
    SELECT * FROM notifications
    WHERE user_id = ?
    ORDER BY created_at DESC
    LIMIT 60
  `).all(req.user!.id);
  res.json({ notifications });
});

app.patch('/api/notifications/:id/read', requireAuth, (req: AuthedRequest, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(
    req.params.id,
    req.user!.id
  );
  res.json({ ok: true });
});

app.post('/api/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user!.id);
  res.json({ ok: true });
});

app.post('/api/notifications/run-scheduler', requireAuth, requireAdmin, async (_req, res) => {
  await runScheduledChecks();
  res.json({ ok: true });
});

app.post('/api/admin/notifications/broadcast', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const title = String(req.body?.title || '').trim();
  const body = String(req.body?.body || '').trim();
  const linkPage = String(req.body?.linkPage || 'announcements');
  if (!title || !body) {
    res.status(400).json({ error: 'Notification title and message are required.' });
    return;
  }
  await broadcastNotificationToClass({
    excludeUserId: req.user!.id,
    type: 'system',
    title: title.slice(0, 120),
    body: body.slice(0, 400),
    linkPage,
    sendExternal: Boolean(req.body?.sendExternal),
  });
  res.status(201).json({ ok: true });
});

app.post('/api/admin/birthdays/celebrate', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const targetId = String(req.body?.studentId || '').trim();
  const customMessage = String(req.body?.message || '').trim();
  const student = db.prepare('SELECT id, full_name FROM users WHERE id = ?').get(targetId) as
    | { id: string; full_name: string }
    | undefined;
  if (!student) {
    res.status(404).json({ error: 'Student not found.' });
    return;
  }
  const title = `Happy Birthday, ${student.full_name}!`;
  const content =
    customMessage ||
    `YEAR 10 – CLASS 10 D wishes ${student.full_name} a wonderful birthday and a successful May/June 2027 IGCSE year!`;
  const annId = `ann-${crypto.randomUUID()}`;
  db.prepare(`
    INSERT INTO announcements (id, title, content, category, pinned, author_id, author_name, created_at)
    VALUES (?, ?, ?, 'birthday', 0, ?, ?, ?)
  `).run(annId, title, content, req.user!.id, req.user!.full_name, new Date().toISOString());

  await broadcastNotificationToClass({
    type: 'birthday',
    title,
    body: content.slice(0, 140),
    linkPage: 'birthdays',
    linkRefId: student.id,
  });
  res.status(201).json({ id: annId });
});

app.delete('/api/admin/birthday-wishes/:id', requireAuth, requireAdmin, (req, res) => {
  db.prepare('DELETE FROM birthday_wishes WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ==================== GEMINI AI STUDY ASSISTANT ====================
app.get('/api/ai/conversations', requireAuth, (req: AuthedRequest, res) => {
  const conversations = db.prepare(`
    SELECT id, subject_id, title, messages_json, created_at, updated_at
    FROM ai_conversations
    WHERE user_id = ? AND COALESCE(is_deleted, 0) = 0
    ORDER BY updated_at DESC
    LIMIT 20
  `).all(req.user!.id);
  res.json({ conversations });
});

app.delete('/api/ai/conversations/:id', requireAuth, (req: AuthedRequest, res) => {
  const now = new Date().toISOString();
  db.prepare(
    'UPDATE ai_conversations SET is_deleted = 1, deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ? AND user_id = ?'
  ).run(now, req.user!.id, now, req.params.id, req.user!.id);
  res.json({ ok: true });
});

app.post('/api/ai/ask', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const {
      conversationId,
      question,
      subjectId,
      mode,
      selectedLessonIds,
      adHocFileText,
      adHocFileName,
    } = req.body ?? {};

    if (!question || !String(question).trim()) {
      res.status(400).json({ error: 'Please enter a study question or prompt.' });
      return;
    }

    const validModes: AiStudyMode[] = [
      'ask',
      'simple_explanation',
      'step_by_step',
      'summary',
      'revision_notes',
      'practice_questions',
      'exam_explanation',
    ];
    const safeMode: AiStudyMode = validModes.includes(mode) ? mode : 'ask';

    let existingMessages: Array<{ role: 'user' | 'assistant'; content: string; sources?: unknown[] }> = [];
    let convId = conversationId ? String(conversationId) : '';
    if (convId) {
      const convRow = db.prepare(
        'SELECT messages_json FROM ai_conversations WHERE id = ? AND user_id = ? AND COALESCE(is_deleted, 0) = 0'
      ).get(convId, req.user!.id) as { messages_json: string } | undefined;
      if (convRow) {
        try {
          existingMessages = JSON.parse(convRow.messages_json);
        } catch {
          existingMessages = [];
        }
      } else {
        convId = '';
      }
    }

    const result = await runStudyAssistantQuery({
      question: String(question).trim(),
      subjectId: String(subjectId || 'all'),
      mode: safeMode,
      selectedLessonIds: Array.isArray(selectedLessonIds) ? selectedLessonIds.map(String) : [],
      adHocFileText: typeof adHocFileText === 'string' ? adHocFileText : undefined,
      adHocFileName: typeof adHocFileName === 'string' ? adHocFileName : undefined,
      history: existingMessages.map((m) => ({ role: m.role, content: m.content })),
    });

    const updatedMessages = [
      ...existingMessages,
      { role: 'user' as const, content: String(question).trim() },
      { role: 'assistant' as const, content: result.answer, sources: result.sourcesProvided },
    ].slice(-24);

    const now = new Date().toISOString();
    if (!convId) {
      convId = `ai-${crypto.randomUUID()}`;
      db.prepare(`
        INSERT INTO ai_conversations (id, user_id, subject_id, title, messages_json, is_deleted, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 0, ?, ?)
      `).run(
        convId,
        req.user!.id,
        String(subjectId || 'all'),
        String(question).trim().slice(0, 65),
        JSON.stringify(updatedMessages),
        now,
        now
      );
    } else {
      db.prepare(`
        UPDATE ai_conversations SET messages_json = ?, subject_id = ?, updated_at = ?
        WHERE id = ? AND user_id = ?
      `).run(JSON.stringify(updatedMessages), String(subjectId || 'all'), now, convId, req.user!.id);
    }

    await awardPoints({
      userId: req.user!.id,
      actionKey: `ai_session:${convId}`,
      points: 10,
      reason: 'Gemini AI study session',
      category: 'study',
    });

    res.json({
      conversationId: convId,
      answer: result.answer,
      sourcesProvided: result.sourcesProvided,
      messages: updatedMessages,
    });
  } catch (err) {
    console.error('AI assistant error:', err);
    const msg = err instanceof Error ? err.message : 'AI request failed.';
    res.status(500).json({ error: msg });
  }
});

// ==================== DASHBOARD AGGREGATE ====================
app.get('/api/dashboard', requireAuth, (req: AuthedRequest, res) => {
  const { monthDay, isoDate, dayName } = getCairoMonthDay();
  const userId = req.user!.id;

  const todaySlotDay = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'].includes(dayName)
    ? dayName
    : 'Sunday';

  const todayTimetable = db.prepare(`
    SELECT t.*, s.name as subject_name, s.board, s.accent_color
    FROM timetable_slots t
    LEFT JOIN subjects s ON s.id = t.subject_id
    WHERE t.day_of_week = ? AND COALESCE(t.is_deleted, 0) = 0
    ORDER BY t.period_number ASC
  `).all(todaySlotDay);

  const homework = db.prepare(`
    SELECT h.*, s.name as subject_name, s.board, c.completed_at
    FROM homework h
    JOIN subjects s ON s.id = h.subject_id
    LEFT JOIN homework_completions c ON c.homework_id = h.id AND c.user_id = ?
    WHERE COALESCE(h.is_deleted, 0) = 0 AND COALESCE(s.is_deleted, 0) = 0
    ORDER BY h.deadline_date ASC, h.deadline_time ASC
  `).all(userId) as Array<Record<string, string | null>>;

  const nowMs = Date.now();
  const homeworkWithStatus = homework.map((h) => {
    const deadlineMs = new Date(`${h.deadline_date}T${h.deadline_time || '23:59'}:00`).getTime();
    let status: 'Completed' | 'Overdue' | 'Due Today' | 'Upcoming' = 'Upcoming';
    if (h.completed_at) status = 'Completed';
    else if (deadlineMs < nowMs) status = 'Overdue';
    else if (h.deadline_date === isoDate) status = 'Due Today';
    return { ...h, completed: Boolean(h.completed_at), status };
  });

  const upcomingExams = db.prepare(`
    SELECT e.*, s.name as subject_name, s.board
    FROM exams e
    JOIN subjects s ON s.id = e.subject_id
    WHERE e.exam_date >= ? AND COALESCE(e.is_deleted, 0) = 0 AND COALESCE(s.is_deleted, 0) = 0
    ORDER BY e.exam_date ASC
    LIMIT 5
  `).all(isoDate);

  const announcements = db.prepare(`
    SELECT * FROM announcements WHERE COALESCE(is_deleted, 0) = 0 ORDER BY pinned DESC, created_at DESC LIMIT 4
  `).all();

  const subjects = db.prepare('SELECT * FROM subjects WHERE COALESCE(is_deleted, 0) = 0 ORDER BY sort_order ASC').all();

  const recentLessons = db.prepare(`
    SELECT l.id, l.subject_id, l.title, l.topic, l.unit, l.material_type, l.updated_at, s.name as subject_name, s.board
    FROM lessons l
    JOIN subjects s ON s.id = l.subject_id
    WHERE COALESCE(l.is_deleted, 0) = 0 AND COALESCE(s.is_deleted, 0) = 0
    ORDER BY l.updated_at DESC
    LIMIT 5
  `).all();

  const groupActivity = db.prepare(`
    SELECT msg.id, msg.content, msg.created_at, msg.group_id, g.name as group_name, u.full_name as sender_name
    FROM study_group_messages msg
    JOIN study_groups g ON g.id = msg.group_id
    JOIN study_group_members gm ON gm.group_id = g.id AND gm.user_id = ?
    JOIN users u ON u.id = msg.sender_id
    WHERE COALESCE(msg.is_deleted, 0) = 0
      AND COALESCE(g.is_deleted, 0) = 0
      AND msg.sender_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = ?)
    ORDER BY msg.created_at DESC
    LIMIT 5
  `).all(userId, userId);

  const allUsers = db.prepare('SELECT * FROM users WHERE COALESCE(is_deleted, 0) = 0').all() as unknown as AuthUser[];
  const birthdayStudents = allUsers
    .map((u) => sanitizePublicStudent(u, monthDay))
    .filter((s) => s.birthday_month_day !== null);

  const todayBirthdays = birthdayStudents.filter((s) => s.is_birthday_today);
  const upcomingBirthdays = birthdayStudents
    .filter((s) => !s.is_birthday_today && s.birthday_month_day)
    .sort((a, b) => {
      const da = a.birthday_month_day!;
      const dbStr = b.birthday_month_day!;
      const aAdj = da >= monthDay ? `0-${da}` : `1-${da}`;
      const bAdj = dbStr >= monthDay ? `0-${dbStr}` : `1-${dbStr}`;
      return aAdj.localeCompare(bAdj);
    })
    .slice(0, 4);

  const rankedUsers = [...allUsers].sort((a, b) => Number(b.points || 0) - Number(a.points || 0) || a.full_name.localeCompare(b.full_name));
  const myRankIdx = rankedUsers.findIndex((u) => u.id === userId);
  const myPoints = Number(rankedUsers[myRankIdx]?.points || 0);
  const myBadgesCount = (db.prepare('SELECT COUNT(*) as c FROM student_badges WHERE user_id = ?').get(userId) as { c: number }).c;
  const availableQuizCount = (db.prepare("SELECT COUNT(*) as c FROM quizzes WHERE status = 'published' AND COALESCE(is_deleted, 0) = 0").get() as { c: number }).c;
  const leaderboardPreview = rankedUsers.slice(0, 3).map((u, idx) => ({
    rank: idx + 1,
    id: u.id,
    full_name: u.full_name,
    student_number: u.student_number,
    avatar_url: u.avatar_url,
    points: Number(u.points || 0),
  }));

  res.json({
    cairoDate: isoDate,
    cairoDayName: dayName,
    timetableDayShown: todaySlotDay,
    todayTimetable,
    homework: homeworkWithStatus,
    upcomingExams,
    announcements,
    subjects,
    recentLessons,
    groupActivity,
    todayBirthdays,
    upcomingBirthdays,
    finalExamConfig: getClassSettingsPayload(),
    myPoints,
    myRank: myRankIdx >= 0 ? myRankIdx + 1 : 1,
    myBadgesCount,
    availableQuizCount,
    leaderboardPreview,
  });
});

// ==================== ADMIN RECOVERY, AUDIT LOG & FIREBASE SYNC ====================
app.get('/api/admin/deleted-records', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const isSuper = isVerifiedSuperAdminUser(req.user);
  const deletedUsers = isSuper
    ? db
        .prepare(
          'SELECT id, full_name, email, student_number, role, deleted_at, deleted_by FROM users WHERE COALESCE(is_deleted, 0) = 1 ORDER BY deleted_at DESC LIMIT 100'
        )
        .all()
    : [];
  const deletedSubjects = db
    .prepare('SELECT id, name, board, deleted_at, deleted_by FROM subjects WHERE COALESCE(is_deleted, 0) = 1 ORDER BY deleted_at DESC LIMIT 100')
    .all();
  const deletedLessons = db
    .prepare('SELECT id, subject_id, title, topic, deleted_at, deleted_by FROM lessons WHERE COALESCE(is_deleted, 0) = 1 ORDER BY deleted_at DESC LIMIT 100')
    .all();
  const deletedHomework = db
    .prepare('SELECT id, subject_id, title, deadline_date, deleted_at, deleted_by FROM homework WHERE COALESCE(is_deleted, 0) = 1 ORDER BY deleted_at DESC LIMIT 100')
    .all();
  const deletedQuizzes = db
    .prepare('SELECT id, subject_id, title, topic, deleted_at, deleted_by FROM quizzes WHERE COALESCE(is_deleted, 0) = 1 ORDER BY deleted_at DESC LIMIT 100')
    .all();
  const deletedExams = db
    .prepare('SELECT id, subject_id, title, exam_date, deleted_at, deleted_by FROM exams WHERE COALESCE(is_deleted, 0) = 1 ORDER BY deleted_at DESC LIMIT 100')
    .all();
  const deletedAnnouncements = db
    .prepare('SELECT id, title, category, deleted_at, deleted_by FROM announcements WHERE COALESCE(is_deleted, 0) = 1 ORDER BY deleted_at DESC LIMIT 100')
    .all();
  const deletedTimetable = db
    .prepare('SELECT id, day_of_week, period_number, label as custom_label, deleted_at, deleted_by FROM timetable_slots WHERE COALESCE(is_deleted, 0) = 1 ORDER BY deleted_at DESC LIMIT 100')
    .all();
  const deletedCalendar = db
    .prepare('SELECT id, title, event_date, deleted_at, deleted_by FROM calendar_events WHERE COALESCE(is_deleted, 0) = 1 ORDER BY deleted_at DESC LIMIT 100')
    .all();
  const deletedStudyGroups = db
    .prepare('SELECT id, name, deleted_at, deleted_by FROM study_groups WHERE COALESCE(is_deleted, 0) = 1 ORDER BY deleted_at DESC LIMIT 100')
    .all();
  const deletedFiles = db
    .prepare('SELECT id, file_name, storage_path, deleted_at, deleted_by FROM uploaded_files WHERE COALESCE(is_deleted, 0) = 1 ORDER BY deleted_at DESC LIMIT 100')
    .all();
  const deletedBadges = db
    .prepare('SELECT id, name, rarity, deleted_at, deleted_by FROM custom_badges WHERE COALESCE(is_deleted, 0) = 1 ORDER BY deleted_at DESC LIMIT 100')
    .all();
  const auditLogs = db
    .prepare('SELECT * FROM admin_audit_logs ORDER BY created_at DESC LIMIT 120')
    .all();

  res.json({
    deleted: {
      users: deletedUsers,
      subjects: deletedSubjects,
      lessons: deletedLessons,
      homework: deletedHomework,
      quizzes: deletedQuizzes,
      exams: deletedExams,
      announcements: deletedAnnouncements,
      timetable_slots: deletedTimetable,
      calendar_events: deletedCalendar,
      study_groups: deletedStudyGroups,
      uploaded_files: deletedFiles,
      custom_badges: deletedBadges,
    },
    auditLogs,
  });
});

app.post('/api/admin/deleted-records/restore', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
  const { entityType, entityId } = req.body ?? {};
  const cleanType = String(entityType || '').trim();
  const cleanId = String(entityId || '').trim();
  if (!cleanType || !cleanId) {
    res.status(400).json({ error: 'Entity type and ID are required.' });
    return;
  }

  if (cleanType === 'user' && !isVerifiedSuperAdminUser(req.user)) {
    res.status(403).json({ error: 'Only the Super Administrator can restore deactivated accounts.' });
    return;
  }

  const tableMap: Record<string, { table: string; labelCol: string }> = {
    user: { table: 'users', labelCol: 'full_name' },
    subject: { table: 'subjects', labelCol: 'name' },
    lesson: { table: 'lessons', labelCol: 'title' },
    homework: { table: 'homework', labelCol: 'title' },
    quiz: { table: 'quizzes', labelCol: 'title' },
    exam: { table: 'exams', labelCol: 'title' },
    announcement: { table: 'announcements', labelCol: 'title' },
    timetable_slot: { table: 'timetable_slots', labelCol: 'label' },
    calendar_event: { table: 'calendar_events', labelCol: 'title' },
    study_group: { table: 'study_groups', labelCol: 'name' },
    uploaded_file: { table: 'uploaded_files', labelCol: 'file_name' },
    custom_badge: { table: 'custom_badges', labelCol: 'name' },
  };

  const target = tableMap[cleanType];
  if (!target) {
    res.status(400).json({ error: 'Unsupported entity type for recovery.' });
    return;
  }

  const row = db
    .prepare(`SELECT id, ${target.labelCol} as title FROM ${target.table} WHERE id = ?`)
    .get(cleanId) as { id: string; title?: string } | undefined;
  if (!row) {
    res.status(404).json({ error: 'Record not found.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(`UPDATE ${target.table} SET is_deleted = 0, deleted_at = NULL, deleted_by = NULL, updated_at = ? WHERE id = ?`).run(
    now,
    cleanId
  );

  logAdminAudit({
    adminId: req.user!.id,
    adminUid: req.user!.firebase_uid,
    adminName: req.user!.full_name,
    adminRole: isVerifiedSuperAdminUser(req.user) ? 'super_admin' : 'admin',
    actionType: 'restore',
    entityType: cleanType,
    entityId: cleanId,
    entityTitle: String(row.title || cleanId),
    details: { message: 'Restored soft-deleted record from archive' },
  });

  res.json({ ok: true, restoredId: cleanId });
});

app.get('/api/firebase-sync/snapshot', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const isAdmin = isAdminRoleUser(req.user);
  const isSuper = isVerifiedSuperAdminUser(req.user);

  const classSettings = db.prepare('SELECT key, value, updated_by, updated_at FROM class_settings').all();
  const subjects = db.prepare('SELECT * FROM subjects ORDER BY sort_order ASC').all();
  const lessons = db.prepare('SELECT * FROM lessons ORDER BY updated_at DESC').all();
  const homework = db.prepare('SELECT * FROM homework ORDER BY deadline_date ASC').all();

  const quizzesRaw = db.prepare('SELECT * FROM quizzes ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
  const quizzes = quizzesRaw.map((q) => {
    const questions = db
      .prepare('SELECT * FROM quiz_questions WHERE quiz_id = ? ORDER BY sort_order ASC')
      .all(String(q.id));
    return { ...q, questions };
  });

  const exams = db.prepare('SELECT * FROM exams ORDER BY exam_date ASC').all();
  const announcements = db.prepare('SELECT * FROM announcements ORDER BY created_at DESC').all();
  const timetableSlots = db.prepare('SELECT * FROM timetable_slots ORDER BY period_number ASC').all();
  const calendarEvents = db.prepare('SELECT * FROM calendar_events ORDER BY event_date ASC').all();
  const uploadedFiles = db.prepare('SELECT * FROM uploaded_files ORDER BY created_at DESC').all();
  const customBadges = db.prepare('SELECT * FROM custom_badges ORDER BY created_at DESC').all();

  const studyGroups = db.prepare('SELECT * FROM study_groups ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
  const studyGroupMembers = db.prepare('SELECT * FROM study_group_members').all();
  const studyGroupMessages = db
    .prepare(
      `SELECT m.* FROM study_group_messages m
       ${isSuper ? '' : 'JOIN study_group_members gm ON gm.group_id = m.group_id AND gm.user_id = ?'}
       ORDER BY m.created_at DESC LIMIT 500`
    )
    .all(...(isSuper ? [] : [userId]));
  const studyGroupFiles = db
    .prepare(
      `SELECT f.* FROM study_group_files f
       ${isSuper ? '' : 'JOIN study_group_members gm ON gm.group_id = f.group_id AND gm.user_id = ?'}
       ORDER BY f.created_at DESC LIMIT 300`
    )
    .all(...(isSuper ? [] : [userId]));
  const studyGroupSessions = db
    .prepare(
      `SELECT s.* FROM study_sessions s
       ${isSuper ? '' : 'JOIN study_group_members gm ON gm.group_id = s.group_id AND gm.user_id = ?'}
       ORDER BY s.started_at DESC LIMIT 200`
    )
    .all(...(isSuper ? [] : [userId]));
  const studyGroupTimers = db
    .prepare(
      `SELECT t.* FROM study_group_timers t
       ${isSuper ? '' : 'JOIN study_group_members gm ON gm.group_id = t.group_id AND gm.user_id = ?'}`
    )
    .all(...(isSuper ? [] : [userId]));
  const studyGroupWhiteboardStrokes = db
    .prepare(
      `SELECT w.* FROM study_group_whiteboard_strokes w
       ${isSuper ? '' : 'JOIN study_group_members gm ON gm.group_id = w.group_id AND gm.user_id = ?'}
       ORDER BY w.created_at ASC LIMIT 800`
    )
    .all(...(isSuper ? [] : [userId]));

  // Class Community & Girls Group snapshot (strictly enforce Girls Group isolation!)
  const hasGirlsAccess =
    isSuper ||
    Boolean(
      db
        .prepare('SELECT 1 FROM class_community_group_members WHERE group_id = ? AND user_id = ?')
        .get(GIRLS_COMMUNITY_GROUP_ID, userId)
    );
  const visibleGroupIds = hasGirlsAccess
    ? [MAIN_COMMUNITY_GROUP_ID, GIRLS_COMMUNITY_GROUP_ID]
    : [MAIN_COMMUNITY_GROUP_ID];
  const groupPlaceholders = visibleGroupIds.map(() => '?').join(', ');

  const communityGroups = db
    .prepare(`SELECT * FROM class_community_groups WHERE id IN (${groupPlaceholders})`)
    .all(...visibleGroupIds);
  const communityModerators = db
    .prepare(
      `SELECT m.*, u.firebase_uid as user_firebase_uid, u.full_name as user_full_name
       FROM class_community_moderators m
       JOIN users u ON u.id = m.user_id
       WHERE m.group_id IN (${groupPlaceholders})`
    )
    .all(...visibleGroupIds);
  const communityGroupMembers = hasGirlsAccess
    ? db
        .prepare(
          `SELECT gm.*, u.firebase_uid as user_firebase_uid, u.full_name as user_full_name, u.student_number as user_student_number
           FROM class_community_group_members gm
           JOIN users u ON u.id = gm.user_id
           WHERE gm.group_id = ?`
        )
        .all(GIRLS_COMMUNITY_GROUP_ID)
    : [];
  const communityMemberStatuses = isAdmin
    ? db
        .prepare(
          `SELECT ms.*, u.firebase_uid as user_firebase_uid
           FROM class_community_member_status ms
           JOIN users u ON u.id = ms.user_id
           WHERE ms.group_id IN (${groupPlaceholders})`
        )
        .all(...visibleGroupIds)
    : [];
  const communityMessages = db
    .prepare(
      `SELECT cm.*, u.firebase_uid as sender_firebase_uid, u.full_name as sender_name, u.avatar_url as sender_avatar, u.role as sender_role
       FROM class_community_messages cm
       JOIN users u ON u.id = cm.sender_id
       WHERE cm.group_id IN (${groupPlaceholders})
       ORDER BY cm.created_at DESC LIMIT 400`
    )
    .all(...visibleGroupIds);
  const communityPollsRaw = db
    .prepare(`SELECT * FROM class_community_polls WHERE group_id IN (${groupPlaceholders}) ORDER BY created_at DESC LIMIT 100`)
    .all(...visibleGroupIds) as Array<Record<string, unknown>>;
  const communityPolls = communityPollsRaw.map((p) => {
    const options = db
      .prepare('SELECT * FROM class_community_poll_options WHERE poll_id = ? ORDER BY sort_order ASC')
      .all(String(p.id));
    return { ...p, options };
  });
  const myCommunityPrefs =
    db.prepare('SELECT * FROM class_community_notification_prefs WHERE user_id = ?').get(userId) || null;

  const mySubmissions = db.prepare('SELECT * FROM homework_completions WHERE user_id = ?').all(userId);
  const myQuizAttempts = db.prepare('SELECT * FROM quiz_attempts WHERE user_id = ? ORDER BY started_at DESC').all(userId);
  const myAiConversations = db.prepare('SELECT * FROM ai_conversations WHERE user_id = ? ORDER BY updated_at DESC').all(userId);
  const myRewardsLedger = db.prepare('SELECT * FROM points_ledger WHERE user_id = ? ORDER BY created_at DESC LIMIT 200').all(userId);
  const myStudentBadges = db.prepare('SELECT * FROM student_badges WHERE user_id = ? ORDER BY unlocked_at DESC').all(userId);
  const myUserBlocks = db.prepare('SELECT * FROM user_blocks WHERE blocker_id = ?').all(userId);
  const birthdayWishes = db
    .prepare('SELECT * FROM birthday_wishes WHERE recipient_id = ? OR sender_id = ? ORDER BY created_at DESC LIMIT 200')
    .all(userId, userId);

  const allUsers = isAdmin
    ? (db.prepare('SELECT * FROM users').all() as Array<Record<string, unknown>>).map((u) => ({
        id: u.id,
        firebase_uid: u.firebase_uid,
        full_name: u.full_name,
        email: u.email,
        class_name: u.class_name,
        student_number: u.student_number,
        avatar_url: u.avatar_url,
        about_me: u.about_me,
        role: u.role,
        points: u.points,
        birthday_visibility: u.birthday_visibility,
        date_of_birth: isSuper ? u.date_of_birth : undefined,
        phone: isSuper ? u.phone : undefined,
        community_status: u.community_status,
        messaging_blocked: u.messaging_blocked,
        is_deleted: u.is_deleted,
        deleted_at: u.deleted_at,
        created_at: u.created_at,
        updated_at: u.updated_at,
      }))
    : [];

  const allSubmissions = isAdmin ? db.prepare('SELECT * FROM homework_completions').all() : mySubmissions;
  const allQuizAttempts = isAdmin ? db.prepare('SELECT * FROM quiz_attempts ORDER BY started_at DESC LIMIT 1000').all() : myQuizAttempts;
  const adminAuditLogs = isAdmin ? db.prepare('SELECT * FROM admin_audit_logs ORDER BY created_at DESC LIMIT 300').all() : [];
  const allRewardsLedger = isSuper ? db.prepare('SELECT * FROM points_ledger ORDER BY created_at DESC LIMIT 1000').all() : myRewardsLedger;
  const allStudentBadges = isSuper ? db.prepare('SELECT * FROM student_badges ORDER BY unlocked_at DESC LIMIT 1000').all() : myStudentBadges;

  res.json({
    generatedAt: new Date().toISOString(),
    classSettings,
    subjects,
    lessons,
    homework,
    quizzes,
    exams,
    announcements,
    timetableSlots,
    calendarEvents,
    uploadedFiles,
    customBadges,
    studyGroups,
    studyGroupMembers,
    studyGroupMessages,
    studyGroupFiles,
    studyGroupSessions,
    studyGroupTimers,
    studyGroupWhiteboardStrokes,
    classCommunity: {
      groups: communityGroups,
      moderators: communityModerators,
      groupMembers: communityGroupMembers,
      memberStatuses: communityMemberStatuses,
      messages: communityMessages,
      polls: communityPolls,
      myNotificationPrefs: myCommunityPrefs,
    },
    birthdayWishes,
    userBlocks: myUserBlocks,
    mySubmissions,
    myQuizAttempts,
    myAiConversations,
    myRewardsLedger,
    myStudentBadges,
    allUsers,
    allSubmissions,
    allQuizAttempts,
    adminAuditLogs,
    allRewardsLedger,
    allStudentBadges,
  });
});

app.post('/api/firebase-sync/hydrate', requireAuth, async (req: AuthedRequest, res) => {
  let payload = (req.body ?? {}) as Record<string, unknown>;
  const isAdmin = isAdminRoleUser(req.user);
  const isSuper = isVerifiedSuperAdminUser(req.user);
  const now = new Date().toISOString();
  let restoredCounts = {
    subjects: 0,
    lessons: 0,
    homework: 0,
    quizzes: 0,
    exams: 0,
    announcements: 0,
    timetableSlots: 0,
    calendarEvents: 0,
    uploadedFiles: 0,
    studyGroups: 0,
    submissions: 0,
    quizAttempts: 0,
    aiConversations: 0,
    users: 0,
    community: 0,
  };

  // Security: Only verified Admins may submit curriculum data in req.body.
  // If a student triggers initial cold-start bootstrap, fetch authoritative records server-side from Firestore.
  const cloudBootstrapRow = db
    .prepare("SELECT value FROM class_settings WHERE key = 'cloud_bootstrap_done'")
    .get() as { value?: string } | undefined;
  const needsColdStartServerHydration = cloudBootstrapRow?.value !== 'true';
  let serverHydratedCurriculum = false;

  if (!isAdmin && needsColdStartServerHydration) {
    const headerFbToken = typeof req.headers['x-firebase-id-token'] === 'string' ? req.headers['x-firebase-id-token'].trim() : '';
    const bearerRaw =
      typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ')
        ? req.headers.authorization.slice('Bearer '.length).trim()
        : '';
    const fbToken = headerFbToken || (bearerRaw.split('.').length === 3 ? bearerRaw : '');
    let verifiedTokenForRest: string | undefined;
    if (fbToken) {
      try {
        const decoded = await verifyFirebaseIdToken(fbToken, false);
        if (decoded.uid && decoded.uid === req.user!.firebase_uid) {
          verifiedTokenForRest = fbToken;
        }
      } catch {
        verifiedTokenForRest = undefined;
      }
    }

    const [
      fsSubjects,
      fsLessons,
      fsHomework,
      fsQuizzes,
      fsExams,
      fsAnnouncements,
      fsSlots,
      fsCalendar,
      fsStudyGroups,
      fsClassSettings,
    ] = await Promise.all([
      fetchFirestoreCollectionForColdStart('subjects', verifiedTokenForRest),
      fetchFirestoreCollectionForColdStart('lessons', verifiedTokenForRest),
      fetchFirestoreCollectionForColdStart('homework', verifiedTokenForRest),
      fetchFirestoreCollectionForColdStart('quizzes', verifiedTokenForRest),
      fetchFirestoreCollectionForColdStart('exams', verifiedTokenForRest),
      fetchFirestoreCollectionForColdStart('announcements', verifiedTokenForRest),
      fetchFirestoreCollectionForColdStart('timetableSlots', verifiedTokenForRest),
      fetchFirestoreCollectionForColdStart('calendarEvents', verifiedTokenForRest),
      fetchFirestoreCollectionForColdStart('studyGroups', verifiedTokenForRest),
      fetchFirestoreDocForColdStart('config/class_settings', verifiedTokenForRest),
    ]);

    if (
      fsSubjects.length > 0 ||
      fsLessons.length > 0 ||
      fsHomework.length > 0 ||
      fsQuizzes.length > 0 ||
      fsExams.length > 0 ||
      fsAnnouncements.length > 0 ||
      fsSlots.length > 0 ||
      fsCalendar.length > 0 ||
      fsStudyGroups.length > 0 ||
      fsClassSettings
    ) {
      serverHydratedCurriculum = true;
      payload = {
        ...payload,
        subjects: fsSubjects,
        lessons: fsLessons,
        homework: fsHomework,
        quizzes: fsQuizzes,
        exams: fsExams,
        announcements: fsAnnouncements,
        timetableSlots: fsSlots,
        calendarEvents: fsCalendar,
        studyGroups: fsStudyGroups,
        classSettings: fsClassSettings
          ? {
              final_exam_target_iso: fsClassSettings.finalExamTargetIso,
              final_exam_label: fsClassSettings.finalExamLabel,
              final_exam_zero_message: fsClassSettings.finalExamZeroMessage,
              class_year_group: fsClassSettings.classYearGroup,
              class_programme: fsClassSettings.classProgramme,
              class_session: fsClassSettings.classSession,
              class_country: fsClassSettings.classCountry,
            }
          : payload.classSettings,
      };
    }
  }

  const shouldOverwriteRow = (table: string, id: string, incomingUpdatedAt?: string | null): boolean => {
    const existing = db.prepare(`SELECT updated_at FROM ${table} WHERE id = ?`).get(id) as
      | { updated_at?: string | null }
      | undefined;
    if (!existing) return true;
    if (!incomingUpdatedAt) return false;
    const incMs = new Date(incomingUpdatedAt).getTime();
    const exMs = existing.updated_at ? new Date(existing.updated_at).getTime() : 0;
    if (Number.isNaN(incMs)) return false;
    return incMs >= exMs;
  };

  db.exec('BEGIN IMMEDIATE');
  try {
    // User-owned personal data (allowed for any authenticated user for their own userId)
    if (Array.isArray(payload.mySubmissions)) {
      for (const raw of payload.mySubmissions as Array<Record<string, unknown>>) {
        const hwId = String(raw.homework_id || raw.homeworkId || '').trim();
        const targetUid = String(raw.user_id || raw.userId || req.user!.id).trim();
        if (!hwId || (targetUid !== req.user!.id && !isAdmin)) continue;
        db.prepare(`
          INSERT INTO homework_completions (homework_id, user_id, completed_at, notes)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(homework_id, user_id) DO UPDATE SET
            completed_at = excluded.completed_at,
            notes = CASE WHEN length(excluded.notes) > 0 THEN excluded.notes ELSE homework_completions.notes END
        `).run(hwId, targetUid, String(raw.completed_at || raw.completedAt || now), String(raw.notes || ''));
        restoredCounts.submissions++;
      }
    }

    if (Array.isArray(payload.myAiConversations)) {
      for (const raw of payload.myAiConversations as Array<Record<string, unknown>>) {
        const id = String(raw.id || '').trim();
        const targetUid = String(raw.user_id || raw.userId || req.user!.id).trim();
        if (!id || (targetUid !== req.user!.id && !isSuper)) continue;
        if (!shouldOverwriteRow('ai_conversations', id, String(raw.updated_at || raw.updatedAt || ''))) continue;
        const msgs =
          typeof raw.messages_json === 'string'
            ? raw.messages_json
            : JSON.stringify(Array.isArray(raw.messages) ? raw.messages : []);
        db.prepare(`
          INSERT INTO ai_conversations (id, user_id, subject_id, title, messages_json, is_deleted, deleted_at, deleted_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            subject_id = excluded.subject_id,
            title = excluded.title,
            messages_json = excluded.messages_json,
            is_deleted = excluded.is_deleted,
            deleted_at = excluded.deleted_at,
            deleted_by = excluded.deleted_by,
            updated_at = excluded.updated_at
        `).run(
          id,
          targetUid,
          String(raw.subject_id || raw.subjectId || 'all'),
          String(raw.title || 'Study Session').slice(0, 120),
          msgs,
          Number(raw.is_deleted || 0) ? 1 : 0,
          raw.deleted_at ? String(raw.deleted_at) : null,
          raw.deleted_by ? String(raw.deleted_by) : null,
          String(raw.created_at || raw.createdAt || now),
          String(raw.updated_at || raw.updatedAt || now)
        );
        restoredCounts.aiConversations++;
      }
    }

    if (Array.isArray(payload.myQuizAttempts)) {
      for (const raw of payload.myQuizAttempts as Array<Record<string, unknown>>) {
        const id = String(raw.id || '').trim();
        const quizId = String(raw.quiz_id || raw.quizId || '').trim();
        const targetUid = String(raw.user_id || raw.userId || req.user!.id).trim();
        if (!id || !quizId || (targetUid !== req.user!.id && !isAdmin)) continue;
        db.prepare(`
          INSERT OR IGNORE INTO quiz_attempts (
            id, quiz_id, user_id, started_at, submitted_at, status,
            answers_json, score, max_score, percentage, points_awarded
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          id,
          quizId,
          targetUid,
          String(raw.started_at || raw.startedAt || now),
          raw.submitted_at || raw.submittedAt ? String(raw.submitted_at || raw.submittedAt) : null,
          String(raw.status || 'completed'),
          typeof raw.answers_json === 'string' ? raw.answers_json : JSON.stringify(raw.answers || {}),
          Number(raw.score || 0),
          Number(raw.max_score || raw.maxScore || 0),
          Number(raw.percentage || 0),
          Number(raw.points_awarded || raw.pointsAwarded || 0)
        );
        restoredCounts.quizAttempts++;
      }
    }

    if (Array.isArray(payload.myUserBlocks)) {
      for (const raw of payload.myUserBlocks as Array<Record<string, unknown>>) {
        const blockedId = String(raw.blocked_id || raw.blockedId || '').trim();
        if (!blockedId || blockedId === req.user!.id) continue;
        db.prepare(
          'INSERT OR IGNORE INTO user_blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)'
        ).run(req.user!.id, blockedId, String(raw.created_at || raw.createdAt || now));
      }
    }

    if (payload.myCommunityPrefs && typeof payload.myCommunityPrefs === 'object') {
      const p = payload.myCommunityPrefs as Record<string, unknown>;
      db.prepare(`
        INSERT INTO class_community_notification_prefs (
          user_id, mute_all, notify_messages, notify_mentions, notify_replies, notify_polls, notify_files, notify_pins, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
          mute_all = excluded.mute_all,
          notify_messages = excluded.notify_messages,
          notify_mentions = excluded.notify_mentions,
          notify_replies = excluded.notify_replies,
          notify_polls = excluded.notify_polls,
          notify_files = excluded.notify_files,
          notify_pins = excluded.notify_pins,
          updated_at = excluded.updated_at
      `).run(
        req.user!.id,
        p.muteAll || p.mute_all ? 1 : 0,
        p.notifyMessages === false || p.notify_messages === 0 ? 0 : 1,
        p.notifyMentions === false || p.notify_mentions === 0 ? 0 : 1,
        p.notifyReplies === false || p.notify_replies === 0 ? 0 : 1,
        p.notifyPolls === false || p.notify_polls === 0 ? 0 : 1,
        p.notifyFiles === false || p.notify_files === 0 ? 0 : 1,
        p.notifyPins === false || p.notify_pins === 0 ? 0 : 1,
        now
      );
    }

    // Class-wide academic collections: only admins/super_admin OR server-fetched Firestore cold start
    const existingHomeworkCount = (db.prepare('SELECT COUNT(*) as c FROM homework').get() as { c: number }).c;
    const allowCurriculumHydrate = isAdmin || serverHydratedCurriculum;

    if (allowCurriculumHydrate && Array.isArray(payload.subjects)) {
      for (const raw of payload.subjects as Array<Record<string, unknown>>) {
        const id = String(raw.id || '').trim();
        if (!id) continue;
        if (!shouldOverwriteRow('subjects', id, String(raw.updated_at || raw.updatedAt || ''))) continue;
        db.prepare(`
          INSERT INTO subjects (id, name, board, code, description, accent_color, sort_order, is_deleted, deleted_at, deleted_by, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            board = excluded.board,
            code = excluded.code,
            description = excluded.description,
            accent_color = excluded.accent_color,
            sort_order = excluded.sort_order,
            is_deleted = excluded.is_deleted,
            deleted_at = excluded.deleted_at,
            deleted_by = excluded.deleted_by,
            updated_at = excluded.updated_at
        `).run(
          id,
          String(raw.name || 'Subject').slice(0, 120),
          String(raw.board || 'Cambridge IGCSE').slice(0, 80),
          String(raw.code || '').slice(0, 40),
          String(raw.description || '').slice(0, 500),
          String(raw.accent_color || raw.accentColor || '#1e40af'),
          Number(raw.sort_order || raw.sortOrder || 99),
          Number(raw.is_deleted || 0) ? 1 : 0,
          raw.deleted_at ? String(raw.deleted_at) : null,
          raw.deleted_by ? String(raw.deleted_by) : null,
          String(raw.updated_at || raw.updatedAt || now)
        );
        restoredCounts.subjects++;
      }
    }

    if (allowCurriculumHydrate && Array.isArray(payload.lessons)) {
      for (const raw of payload.lessons as Array<Record<string, unknown>>) {
        const id = String(raw.id || '').trim();
        const subjectId = String(raw.subject_id || raw.subjectId || '').trim();
        if (!id || !subjectId) continue;
        if (!shouldOverwriteRow('lessons', id, String(raw.updated_at || raw.updatedAt || ''))) continue;
        const allowedTypes = ['lesson', 'worksheet', 'past_paper', 'revision_guide', 'pdf'];
        const rawType = String(raw.material_type || raw.materialType || 'lesson');
        const safeMaterialType = allowedTypes.includes(rawType) ? rawType : 'lesson';
        db.prepare(`
          INSERT INTO lessons (
            id, subject_id, unit, topic, chapter, title, material_type,
            summary, written_explanation, step_by_step, worked_examples,
            definitions, revision_notes, exam_questions,
            attachment_name, attachment_url, attachment_mime, extracted_text,
            created_by, is_deleted, deleted_at, deleted_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            subject_id = excluded.subject_id,
            unit = excluded.unit,
            topic = excluded.topic,
            chapter = excluded.chapter,
            title = excluded.title,
            material_type = excluded.material_type,
            summary = excluded.summary,
            written_explanation = excluded.written_explanation,
            step_by_step = excluded.step_by_step,
            worked_examples = excluded.worked_examples,
            definitions = excluded.definitions,
            revision_notes = excluded.revision_notes,
            exam_questions = excluded.exam_questions,
            attachment_name = excluded.attachment_name,
            attachment_url = excluded.attachment_url,
            attachment_mime = excluded.attachment_mime,
            extracted_text = excluded.extracted_text,
            is_deleted = excluded.is_deleted,
            deleted_at = excluded.deleted_at,
            deleted_by = excluded.deleted_by,
            updated_at = excluded.updated_at
        `).run(
          id,
          subjectId,
          String(raw.unit || 'General Unit'),
          String(raw.topic || 'General Topic'),
          String(raw.chapter || 'Chapter 1'),
          String(raw.title || 'Lesson'),
          safeMaterialType,
          String(raw.summary || ''),
          String(raw.written_explanation || raw.writtenExplanation || raw.content_markdown || ''),
          String(raw.step_by_step || raw.stepByStep || ''),
          String(raw.worked_examples || raw.workedExamples || ''),
          String(raw.definitions || ''),
          String(raw.revision_notes || raw.revisionNotes || ''),
          String(raw.exam_questions || raw.examQuestions || ''),
          String(raw.attachment_name || raw.attachmentName || ''),
          String(raw.attachment_url || raw.attachmentUrl || ''),
          String(raw.attachment_mime || raw.attachmentMime || ''),
          String(raw.extracted_text || raw.extractedText || ''),
          String(raw.created_by || raw.createdBy || req.user!.id),
          Number(raw.is_deleted || 0) ? 1 : 0,
          raw.deleted_at ? String(raw.deleted_at) : null,
          raw.deleted_by ? String(raw.deleted_by) : null,
          String(raw.created_at || raw.createdAt || now),
          String(raw.updated_at || raw.updatedAt || now)
        );
        restoredCounts.lessons++;
      }
    }

    if (allowCurriculumHydrate && Array.isArray(payload.homework)) {
      for (const raw of payload.homework as Array<Record<string, unknown>>) {
        const id = String(raw.id || '').trim();
        const subjectId = String(raw.subject_id || raw.subjectId || '').trim();
        if (!id || !subjectId) continue;
        if (!shouldOverwriteRow('homework', id, String(raw.updated_at || raw.updatedAt || ''))) continue;
        db.prepare(`
          INSERT INTO homework (
            id, subject_id, title, description, instructions,
            attachment_name, attachment_url, date_published,
            deadline_date, deadline_time, created_by,
            is_deleted, deleted_at, deleted_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            subject_id = excluded.subject_id,
            title = excluded.title,
            description = excluded.description,
            instructions = excluded.instructions,
            attachment_name = excluded.attachment_name,
            attachment_url = excluded.attachment_url,
            deadline_date = excluded.deadline_date,
            deadline_time = excluded.deadline_time,
            is_deleted = excluded.is_deleted,
            deleted_at = excluded.deleted_at,
            deleted_by = excluded.deleted_by,
            updated_at = excluded.updated_at
        `).run(
          id,
          subjectId,
          String(raw.title || 'Homework'),
          String(raw.description || ''),
          String(raw.instructions || ''),
          String(raw.attachment_name || raw.attachmentName || ''),
          String(raw.attachment_url || raw.attachmentUrl || ''),
          String(raw.date_published || raw.datePublished || now.slice(0, 10)),
          String(raw.deadline_date || raw.deadlineDate || now.slice(0, 10)),
          String(raw.deadline_time || raw.deadlineTime || '23:59'),
          String(raw.created_by || raw.createdBy || req.user!.id),
          Number(raw.is_deleted || 0) ? 1 : 0,
          raw.deleted_at ? String(raw.deleted_at) : null,
          raw.deleted_by ? String(raw.deleted_by) : null,
          String(raw.created_at || raw.createdAt || now),
          String(raw.updated_at || raw.updatedAt || now)
        );
        restoredCounts.homework++;
      }
    }

    if (allowCurriculumHydrate && Array.isArray(payload.quizzes)) {
      for (const raw of payload.quizzes as Array<Record<string, unknown>>) {
        const id = String(raw.id || '').trim();
        const subjectId = String(raw.subject_id || raw.subjectId || '').trim();
        if (!id || !subjectId) continue;
        if (!shouldOverwriteRow('quizzes', id, String(raw.updated_at || raw.updatedAt || ''))) continue;
        db.prepare(`
          INSERT INTO quizzes (
            id, subject_id, topic, title, description, duration_minutes,
            status, scheduled_at, points_reward, created_by,
            is_deleted, deleted_at, deleted_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            subject_id = excluded.subject_id,
            topic = excluded.topic,
            title = excluded.title,
            description = excluded.description,
            duration_minutes = excluded.duration_minutes,
            status = excluded.status,
            scheduled_at = excluded.scheduled_at,
            points_reward = excluded.points_reward,
            is_deleted = excluded.is_deleted,
            deleted_at = excluded.deleted_at,
            deleted_by = excluded.deleted_by,
            updated_at = excluded.updated_at
        `).run(
          id,
          subjectId,
          String(raw.topic || 'Revision'),
          String(raw.title || 'Quiz'),
          String(raw.description || ''),
          Number(raw.duration_minutes || raw.durationMinutes || 10),
          String(raw.status || 'published'),
          String(raw.scheduled_at || raw.scheduledAt || ''),
          Number(raw.points_reward || raw.pointsReward || 40),
          String(raw.created_by || raw.createdBy || req.user!.id),
          Number(raw.is_deleted || 0) ? 1 : 0,
          raw.deleted_at ? String(raw.deleted_at) : null,
          raw.deleted_by ? String(raw.deleted_by) : null,
          String(raw.created_at || raw.createdAt || now),
          String(raw.updated_at || raw.updatedAt || now)
        );
        if (Array.isArray(raw.questions) && raw.questions.length > 0) {
          db.prepare('DELETE FROM quiz_questions WHERE quiz_id = ?').run(id);
          const insQ = db.prepare(`
            INSERT INTO quiz_questions (id, quiz_id, sort_order, question_type, prompt, options_json, correct_answer, explanation, marks)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);
          (raw.questions as Array<Record<string, unknown>>).forEach((q, idx) => {
            insQ.run(
              String(q.id || `qq-${crypto.randomUUID()}`),
              id,
              Number(q.sort_order || q.sortOrder || idx + 1),
              String(q.question_type || q.questionType || 'mcq'),
              String(q.prompt || ''),
              typeof q.options_json === 'string' ? q.options_json : JSON.stringify(q.options || []),
              String(q.correct_answer || q.correctAnswer || ''),
              String(q.explanation || ''),
              Number(q.marks || 1)
            );
          });
        }
        restoredCounts.quizzes++;
      }
    }

    if (allowCurriculumHydrate && Array.isArray(payload.exams)) {
      for (const raw of payload.exams as Array<Record<string, unknown>>) {
        const id = String(raw.id || '').trim();
        const subjectId = String(raw.subject_id || raw.subjectId || '').trim();
        if (!id || !subjectId) continue;
        if (!shouldOverwriteRow('exams', id, String(raw.updated_at || raw.updatedAt || ''))) continue;
        db.prepare(`
          INSERT INTO exams (
            id, subject_id, title, exam_type, exam_date, start_time,
            duration_minutes, room, syllabus_topics, board_paper_code,
            created_by, is_deleted, deleted_at, deleted_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            subject_id = excluded.subject_id,
            title = excluded.title,
            exam_type = excluded.exam_type,
            exam_date = excluded.exam_date,
            start_time = excluded.start_time,
            duration_minutes = excluded.duration_minutes,
            room = excluded.room,
            syllabus_topics = excluded.syllabus_topics,
            board_paper_code = excluded.board_paper_code,
            is_deleted = excluded.is_deleted,
            deleted_at = excluded.deleted_at,
            deleted_by = excluded.deleted_by,
            updated_at = excluded.updated_at
        `).run(
          id,
          subjectId,
          String(raw.title || 'Exam'),
          String(raw.exam_type || raw.examType || 'Mock'),
          String(raw.exam_date || raw.examDate || now.slice(0, 10)),
          String(raw.start_time || raw.startTime || raw.exam_time || raw.examTime || '09:00'),
          Math.max(5, Math.floor(Number(raw.duration_minutes || raw.durationMinutes || 90))),
          String(raw.room || 'Exam Hall'),
          String(raw.syllabus_topics || raw.syllabusTopics || ''),
          String(raw.board_paper_code || raw.boardPaperCode || raw.board_code || raw.boardCode || ''),
          String(raw.created_by || raw.createdBy || req.user!.id),
          Number(raw.is_deleted || 0) ? 1 : 0,
          raw.deleted_at ? String(raw.deleted_at) : null,
          raw.deleted_by ? String(raw.deleted_by) : null,
          String(raw.created_at || raw.createdAt || now),
          String(raw.updated_at || raw.updatedAt || now)
        );
        restoredCounts.exams++;
      }
    }

    if (allowCurriculumHydrate && Array.isArray(payload.announcements)) {
      for (const raw of payload.announcements as Array<Record<string, unknown>>) {
        const id = String(raw.id || '').trim();
        if (!id) continue;
        if (!shouldOverwriteRow('announcements', id, String(raw.updated_at || raw.updatedAt || ''))) continue;
        const validCats = ['important', 'homework', 'exam', 'timetable', 'event', 'birthday', 'study_group'];
        const rawCat = String(raw.category || 'important');
        const safeCat = validCats.includes(rawCat) ? rawCat : 'important';
        db.prepare(`
          INSERT INTO announcements (id, title, content, category, pinned, author_id, author_name, is_deleted, deleted_at, deleted_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            content = excluded.content,
            category = excluded.category,
            pinned = excluded.pinned,
            is_deleted = excluded.is_deleted,
            deleted_at = excluded.deleted_at,
            deleted_by = excluded.deleted_by,
            updated_at = excluded.updated_at
        `).run(
          id,
          String(raw.title || 'Announcement'),
          String(raw.content || ''),
          safeCat,
          Number(raw.pinned || 0) ? 1 : 0,
          String(raw.author_id || raw.authorId || req.user!.id),
          String(raw.author_name || raw.authorName || 'Administrator'),
          Number(raw.is_deleted || 0) ? 1 : 0,
          raw.deleted_at ? String(raw.deleted_at) : null,
          raw.deleted_by ? String(raw.deleted_by) : null,
          String(raw.created_at || raw.createdAt || now),
          String(raw.updated_at || raw.updatedAt || now)
        );
        restoredCounts.announcements++;
      }
    }

    if (allowCurriculumHydrate && Array.isArray(payload.timetableSlots)) {
      for (const raw of payload.timetableSlots as Array<Record<string, unknown>>) {
        const id = String(raw.id || '').trim();
        if (!id) continue;
        if (!shouldOverwriteRow('timetable_slots', id, String(raw.updated_at || raw.updatedAt || ''))) continue;
        const validDays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'];
        const rawDay = String(raw.day_of_week || raw.dayOfWeek || 'Sunday');
        const safeDay = validDays.includes(rawDay) ? rawDay : 'Sunday';
        const validTypes = ['lesson', 'lab', 'break', 'revision'];
        const rawType = String(raw.slot_type || raw.slotType || 'lesson');
        const safeType = validTypes.includes(rawType) ? rawType : 'lesson';
        db.prepare(`
          INSERT INTO timetable_slots (id, day_of_week, period_number, start_time, end_time, subject_id, label, room, teacher_name, slot_type, is_deleted, deleted_at, deleted_by, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            day_of_week = excluded.day_of_week,
            period_number = excluded.period_number,
            start_time = excluded.start_time,
            end_time = excluded.end_time,
            subject_id = excluded.subject_id,
            label = excluded.label,
            room = excluded.room,
            teacher_name = excluded.teacher_name,
            slot_type = excluded.slot_type,
            is_deleted = excluded.is_deleted,
            deleted_at = excluded.deleted_at,
            deleted_by = excluded.deleted_by,
            updated_at = excluded.updated_at
        `).run(
          id,
          safeDay,
          Number(raw.period_number || raw.periodNumber || 1),
          String(raw.start_time || raw.startTime || '08:00'),
          String(raw.end_time || raw.endTime || '08:45'),
          raw.subject_id || raw.subjectId ? String(raw.subject_id || raw.subjectId) : null,
          String(raw.label || raw.custom_label || raw.customLabel || 'Lesson'),
          String(raw.room || ''),
          String(raw.teacher_name || raw.teacherName || ''),
          safeType,
          Number(raw.is_deleted || 0) ? 1 : 0,
          raw.deleted_at ? String(raw.deleted_at) : null,
          raw.deleted_by ? String(raw.deleted_by) : null,
          String(raw.updated_at || raw.updatedAt || now)
        );
        restoredCounts.timetableSlots++;
      }
    }

    if (allowCurriculumHydrate && Array.isArray(payload.calendarEvents)) {
      for (const raw of payload.calendarEvents as Array<Record<string, unknown>>) {
        const id = String(raw.id || '').trim();
        if (!id) continue;
        if (!shouldOverwriteRow('calendar_events', id, String(raw.updated_at || raw.updatedAt || ''))) continue;
        const validCats = ['school_event', 'class_activity', 'important_date'];
        const rawCat = String(raw.category || raw.event_type || raw.eventType || 'school_event');
        const safeCat = validCats.includes(rawCat) ? rawCat : 'school_event';
        db.prepare(`
          INSERT INTO calendar_events (id, title, description, event_date, event_time, category, location, created_by, created_at, is_deleted, deleted_at, deleted_by, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            description = excluded.description,
            event_date = excluded.event_date,
            event_time = excluded.event_time,
            category = excluded.category,
            location = excluded.location,
            is_deleted = excluded.is_deleted,
            deleted_at = excluded.deleted_at,
            deleted_by = excluded.deleted_by,
            updated_at = excluded.updated_at
        `).run(
          id,
          String(raw.title || 'Event'),
          String(raw.description || ''),
          String(raw.event_date || raw.eventDate || now.slice(0, 10)),
          String(raw.event_time || raw.eventTime || ''),
          safeCat,
          String(raw.location || ''),
          String(raw.created_by || raw.createdBy || req.user!.id),
          String(raw.created_at || raw.createdAt || now),
          Number(raw.is_deleted || 0) ? 1 : 0,
          raw.deleted_at ? String(raw.deleted_at) : null,
          raw.deleted_by ? String(raw.deleted_by) : null,
          String(raw.updated_at || raw.updatedAt || now)
        );
        restoredCounts.calendarEvents++;
      }
    }

    if (Array.isArray(payload.uploadedFiles)) {
      for (const raw of payload.uploadedFiles as Array<Record<string, unknown>>) {
        const id = String(raw.id || '').trim();
        if (!id) continue;
        if (!isAdmin && String(raw.uploaded_by || raw.uploadedBy || '') !== req.user!.id && existingHomeworkCount > 0) continue;
        if (!shouldOverwriteRow('uploaded_files', id, String(raw.updated_at || raw.updatedAt || ''))) continue;
        db.prepare(`
          INSERT INTO uploaded_files (id, file_name, mime_type, size_bytes, storage_path, download_url, storage_provider, extracted_text, uploaded_by, is_deleted, deleted_at, deleted_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            file_name = excluded.file_name,
            download_url = excluded.download_url,
            storage_provider = excluded.storage_provider,
            is_deleted = excluded.is_deleted,
            deleted_at = excluded.deleted_at,
            deleted_by = excluded.deleted_by,
            updated_at = excluded.updated_at
        `).run(
          id,
          String(raw.file_name || raw.fileName || 'file'),
          String(raw.mime_type || raw.mimeType || 'application/octet-stream'),
          Number(raw.size_bytes || raw.sizeBytes || 0),
          String(raw.storage_path || raw.storagePath || ''),
          String(raw.download_url || raw.downloadUrl || ''),
          String(raw.storage_provider || raw.storageProvider || 'firebase_storage'),
          String(raw.extracted_text || raw.extractedText || ''),
          String(raw.uploaded_by || raw.uploadedBy || req.user!.id),
          Number(raw.is_deleted || 0) ? 1 : 0,
          raw.deleted_at ? String(raw.deleted_at) : null,
          raw.deleted_by ? String(raw.deleted_by) : null,
          String(raw.created_at || raw.createdAt || now),
          String(raw.updated_at || raw.updatedAt || now)
        );
        restoredCounts.uploadedFiles++;
      }
    }

    if (allowCurriculumHydrate && Array.isArray(payload.studyGroups)) {
      for (const raw of payload.studyGroups as Array<Record<string, unknown>>) {
        const id = String(raw.id || '').trim();
        if (!id) continue;
        if (!shouldOverwriteRow('study_groups', id, String(raw.updated_at || raw.updatedAt || ''))) continue;
        db.prepare(`
          INSERT INTO study_groups (id, name, description, subject_id, created_by, is_archived, is_deleted, deleted_at, deleted_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            description = excluded.description,
            subject_id = excluded.subject_id,
            is_archived = excluded.is_archived,
            is_deleted = excluded.is_deleted,
            deleted_at = excluded.deleted_at,
            deleted_by = excluded.deleted_by,
            updated_at = excluded.updated_at
        `).run(
          id,
          String(raw.name || 'Study Group'),
          String(raw.description || ''),
          raw.subject_id || raw.subjectId ? String(raw.subject_id || raw.subjectId) : null,
          String(raw.created_by || raw.createdBy || req.user!.id),
          Number(raw.is_archived || raw.isArchived || 0) ? 1 : 0,
          Number(raw.is_deleted || 0) ? 1 : 0,
          raw.deleted_at ? String(raw.deleted_at) : null,
          raw.deleted_by ? String(raw.deleted_by) : null,
          String(raw.created_at || raw.createdAt || now),
          String(raw.updated_at || raw.updatedAt || now)
        );
        restoredCounts.studyGroups++;
      }
    }

    if (isSuper && Array.isArray(payload.allUsers)) {
      for (const raw of payload.allUsers as Array<Record<string, unknown>>) {
        const id = String(raw.id || '').trim();
        const email = String(raw.email || '').trim().toLowerCase();
        const fbUid = raw.firebase_uid || raw.firebaseUid ? String(raw.firebase_uid || raw.firebaseUid).trim() : null;
        if (!id || !email) continue;
        const existingById = db.prepare('SELECT id, role FROM users WHERE id = ?').get(id) as
          | { id: string; role: string }
          | undefined;
        const existingByEmail = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: string } | undefined;
        if (!existingById && !existingByEmail) {
          const safeRole =
            email === PRIMARY_SUPER_ADMIN_EMAIL && fbUid === getPinnedSuperAdminUid()
              ? 'super_admin'
              : raw.role === 'admin'
              ? 'admin'
              : 'student';
          db.prepare(`
            INSERT INTO users (
              id, full_name, email, firebase_uid, date_of_birth, age, phone,
              class_name, student_number, avatar_url, about_me, role, points,
              birthday_visibility, community_status, messaging_blocked,
              is_deleted, deleted_at, deleted_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            id,
            String(raw.full_name || raw.fullName || 'Student').slice(0, 100),
            email,
            fbUid,
            String(raw.date_of_birth || raw.dateOfBirth || '2011-01-01').slice(0, 10),
            15,
            String(raw.phone || '+201000000000').slice(0, 24),
            String(raw.class_name || raw.className || 'YEAR 10 – CLASS 10 D').slice(0, 60),
            raw.student_number || raw.studentNumber ? String(raw.student_number || raw.studentNumber).slice(0, 40) : null,
            String(raw.avatar_url || raw.avatarUrl || '/src/assets/images/avatar_student_male_1796548481406.jpg'),
            String(raw.about_me || raw.aboutMe || '').slice(0, 500),
            safeRole,
            Math.max(0, Math.floor(Number(raw.points || 0))),
            String(raw.birthday_visibility || raw.birthdayVisibility || 'month_day_only'),
            String(raw.community_status || raw.communityStatus || 'active'),
            Number(raw.messaging_blocked || raw.messagingBlocked || 0) ? 1 : 0,
            Number(raw.is_deleted || 0) ? 1 : 0,
            raw.deleted_at ? String(raw.deleted_at) : null,
            raw.deleted_by ? String(raw.deleted_by) : null,
            String(raw.created_at || raw.createdAt || now),
            String(raw.updated_at || raw.updatedAt || now)
          );
          restoredCounts.users++;
        } else if (existingById && existingById.role !== 'super_admin') {
          db.prepare(`
            UPDATE users SET
              student_number = COALESCE(student_number, ?),
              points = MAX(points, ?),
              is_deleted = CASE WHEN is_deleted = 0 THEN ? ELSE is_deleted END,
              updated_at = ?
            WHERE id = ?
          `).run(
            raw.student_number || raw.studentNumber ? String(raw.student_number || raw.studentNumber).slice(0, 40) : null,
            Math.max(0, Math.floor(Number(raw.points || 0))),
            Number(raw.is_deleted || 0) ? 1 : 0,
            now,
            existingById.id
          );
        }
      }
    }

    if (allowCurriculumHydrate && Array.isArray(payload.studyGroupMembers)) {
      for (const raw of payload.studyGroupMembers as Array<Record<string, unknown>>) {
        const gid = String(raw.group_id || raw.groupId || '').trim();
        const uid = String(raw.user_id || raw.userId || '').trim();
        if (!gid || !uid) continue;
        db.prepare(`
          INSERT OR IGNORE INTO study_group_members (group_id, user_id, role, joined_at)
          VALUES (?, ?, ?, ?)
        `).run(gid, uid, String(raw.role || 'member'), String(raw.joined_at || raw.joinedAt || now));
      }
    }

    if (allowCurriculumHydrate && Array.isArray(payload.studyGroupMessages)) {
      for (const raw of payload.studyGroupMessages as Array<Record<string, unknown>>) {
        const id = String(raw.id || '').trim();
        const gid = String(raw.group_id || raw.groupId || '').trim();
        const sid = String(raw.sender_id || raw.senderId || '').trim();
        if (!id || !gid || !sid) continue;
        db.prepare(`
          INSERT OR IGNORE INTO study_group_messages (
            id, group_id, sender_id, content, attachment_name, attachment_url,
            is_announcement, is_deleted, deleted_at, deleted_by, deleted_reason, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          id,
          gid,
          sid,
          String(raw.content || ''),
          String(raw.attachment_name || raw.attachmentName || ''),
          String(raw.attachment_url || raw.attachmentUrl || ''),
          Number(raw.is_announcement || raw.isAnnouncement || 0) ? 1 : 0,
          Number(raw.is_deleted || 0) ? 1 : 0,
          raw.deleted_at ? String(raw.deleted_at) : null,
          raw.deleted_by ? String(raw.deleted_by) : null,
          String(raw.deleted_reason || ''),
          String(raw.created_at || raw.createdAt || now)
        );
      }
    }

    if (allowCurriculumHydrate && Array.isArray(payload.studyGroupFiles)) {
      for (const raw of payload.studyGroupFiles as Array<Record<string, unknown>>) {
        const id = String(raw.id || '').trim();
        const gid = String(raw.group_id || raw.groupId || '').trim();
        const uid = String(raw.uploader_id || raw.uploaderId || '').trim();
        if (!id || !gid || !uid) continue;
        db.prepare(`
          INSERT OR IGNORE INTO study_group_files (
            id, group_id, uploader_id, title, file_name, file_url, file_type,
            file_size, is_deleted, deleted_at, deleted_by, deleted_reason, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          id,
          gid,
          uid,
          String(raw.title || 'Shared File'),
          String(raw.file_name || raw.fileName || 'file'),
          String(raw.file_url || raw.fileUrl || ''),
          String(raw.file_type || raw.fileType || 'application/octet-stream'),
          Number(raw.file_size || raw.fileSize || 0),
          Number(raw.is_deleted || 0) ? 1 : 0,
          raw.deleted_at ? String(raw.deleted_at) : null,
          raw.deleted_by ? String(raw.deleted_by) : null,
          String(raw.deleted_reason || ''),
          String(raw.created_at || raw.createdAt || now)
        );
      }
    }

    if ((isSuper || serverHydratedCurriculum) && payload.classSettings && typeof payload.classSettings === 'object') {
      const cs = payload.classSettings as Record<string, unknown>;
      const upsertSetting = db.prepare(`
        INSERT INTO class_settings (key, value, updated_by, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
      `);
      for (const [k, v] of Object.entries(cs)) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          upsertSetting.run(k, String(v), req.user!.id, now);
        }
      }
    }

    if (isAdmin && Array.isArray(payload.customBadges)) {
      for (const raw of payload.customBadges as Array<Record<string, unknown>>) {
        const id = String(raw.id || '').trim();
        if (!id) continue;
        const rarity = ['common', 'rare', 'epic', 'legendary'].includes(String(raw.rarity)) ? String(raw.rarity) : 'common';
        db.prepare(`
          INSERT INTO custom_badges (id, name, description, icon, category, rarity, created_by, is_deleted, updated_at, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            description = excluded.description,
            icon = excluded.icon,
            category = excluded.category,
            rarity = excluded.rarity,
            is_deleted = excluded.is_deleted,
            updated_at = excluded.updated_at
        `).run(
          id,
          String(raw.name || 'Badge').slice(0, 100),
          String(raw.description || '').slice(0, 400),
          String(raw.icon || 'award').slice(0, 60),
          String(raw.category || 'achievement').slice(0, 40),
          rarity,
          String(raw.created_by || req.user!.id),
          Number(raw.is_deleted || 0) ? 1 : 0,
          now,
          String(raw.created_at || now)
        );
      }
    }

    if (isAdmin && payload.classCommunity && typeof payload.classCommunity === 'object') {
      const cc = payload.classCommunity as Record<string, unknown>;
      if (Array.isArray(cc.groups)) {
        for (const raw of cc.groups as Array<Record<string, unknown>>) {
          const gid = String(raw.id || '').trim();
          if (gid !== MAIN_COMMUNITY_GROUP_ID && gid !== GIRLS_COMMUNITY_GROUP_ID) continue;
          if (gid === GIRLS_COMMUNITY_GROUP_ID && !isSuper) continue;
          db.prepare(`
            UPDATE class_community_groups
            SET name = ?, description = ?, avatar_url = ?,
                allow_student_posts = ?, allow_file_sharing = ?, allow_voice_notes = ?,
                allow_polls = ?, allow_reactions = ?, require_student_number_to_post = ?, updated_at = ?
            WHERE id = ?
          `).run(
            String(raw.name || gid).slice(0, 120),
            String(raw.description || '').slice(0, 600),
            String(raw.avatar_url || raw.avatarUrl || '').slice(0, 600),
            raw.allowStudentPosts === false || raw.allow_student_posts === 0 ? 0 : 1,
            raw.allowFileSharing === false || raw.allow_file_sharing === 0 ? 0 : 1,
            raw.allowVoiceNotes === false || raw.allow_voice_notes === 0 ? 0 : 1,
            raw.allowPolls === false || raw.allow_polls === 0 ? 0 : 1,
            raw.allowReactions === false || raw.allow_reactions === 0 ? 0 : 1,
            raw.requireStudentNumberToPost || raw.require_student_number_to_post ? 1 : 0,
            now,
            gid
          );
          restoredCounts.community++;
        }
      }
      if (isSuper && Array.isArray(cc.groupMembers)) {
        for (const raw of cc.groupMembers as Array<Record<string, unknown>>) {
          const internalId = String(raw.internalUserId || raw.user_id || '').trim();
          if (!internalId) continue;
          const existsUser = db.prepare('SELECT id FROM users WHERE id = ? OR firebase_uid = ?').get(internalId, String(raw.userId || '')) as { id: string } | undefined;
          if (!existsUser) continue;
          db.prepare(
            'INSERT OR IGNORE INTO class_community_group_members (group_id, user_id, added_by, added_by_name, added_at) VALUES (?, ?, ?, ?, ?)'
          ).run(GIRLS_COMMUNITY_GROUP_ID, existsUser.id, req.user!.id, req.user!.full_name, now);
          restoredCounts.community++;
        }
      }
    }

    db.prepare(`
      INSERT INTO class_settings (key, value, updated_by, updated_at)
      VALUES ('cloud_bootstrap_done', 'true', ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = 'true', updated_by = excluded.updated_by, updated_at = excluded.updated_at
    `).run(req.user!.id, now);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  }

  const fallbackFiles = db
    .prepare(
      `SELECT id, storage_path FROM uploaded_files
       WHERE storage_provider = 'firestore_fallback' AND COALESCE(is_deleted, 0) = 0
       ORDER BY created_at DESC LIMIT 30`
    )
    .all() as Array<{ id: string; storage_path: string }>;
  const missingBlobFileIds = fallbackFiles
    .filter((f) => {
      const safe = path.basename(f.storage_path || '');
      if (!safe) return false;
      const resolved = path.resolve(UPLOADS_DIR, safe);
      return resolved.startsWith(UPLOADS_DIR + path.sep) && !fs.existsSync(resolved);
    })
    .map((f) => f.id);

  res.json({ ok: true, restoredCounts, missingBlobFileIds });
});

registerClassCommunityRoutes(app, {
  getOnlineUserIds: getOnlineCommunityUserIds,
  broadcastCommunityWs,
  pushToUserWs,
});

// ==================== VITE / STATIC SERVING ====================
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path === '/ws') {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  startBackendScheduler();

  const port = Number(process.env.PORT || 3000);
  server.listen(port, '0.0.0.0', () => {
    console.log(`YEAR 10 – CLASS 10 D | Saint Fatima International School server running on http://0.0.0.0:${port}`);
  });
}

void startServer();
