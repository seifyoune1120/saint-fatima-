import crypto from 'node:crypto';
import type { AuthUser } from './auth.ts';
import { isVerifiedSuperAdminUser } from './auth.ts';
import { db } from './db.ts';
import { dispatchNotificationToUser } from './notifications.ts';

export interface CommunitySettingsPayload {
  community_privacy_notice: string;
  community_direct_messaging_enabled: boolean;
  community_group_creation_enabled: boolean;
  community_file_sharing_enabled: boolean;
  community_regular_admin_can_restrict: boolean;
  community_regular_admin_can_manage_groups: boolean;
}

export function getCommunitySettings(): CommunitySettingsPayload {
  const rows = db
    .prepare("SELECT key, value FROM class_settings WHERE key LIKE 'community_%'")
    .all() as Array<{ key: string; value: string }>;
  const map: Record<string, string> = {};
  for (const r of rows) {
    map[r.key] = r.value;
  }
  return {
    community_privacy_notice:
      map.community_privacy_notice ||
      'Community Safety Notice: Messages, study groups, and uploaded files on this platform may be reviewed by authorized school administrators strictly when required for student safety, policy compliance, and moderation.',
    community_direct_messaging_enabled: map.community_direct_messaging_enabled !== 'false',
    community_group_creation_enabled: map.community_group_creation_enabled !== 'false',
    community_file_sharing_enabled: map.community_file_sharing_enabled !== 'false',
    community_regular_admin_can_restrict: map.community_regular_admin_can_restrict !== 'false',
    community_regular_admin_can_manage_groups: map.community_regular_admin_can_manage_groups !== 'false',
  };
}

export function getDeterministicConversationId(userOneId: string, userTwoId: string): {
  id: string;
  userA: string;
  userB: string;
} {
  const [userA, userB] = [userOneId, userTwoId].sort((a, b) => a.localeCompare(b));
  return {
    id: `dm:${userA}__${userB}`,
    userA,
    userB,
  };
}

export function logModerationAudit(params: {
  actor: Pick<AuthUser, 'id' | 'firebase_uid' | 'full_name' | 'email' | 'role'>;
  actionPerformed: string;
  targetType: string;
  targetId: string;
  affectedUserId?: string | null;
  affectedUserName?: string | null;
  reason: string;
  moderationCaseId?: string | null;
  metadata?: Record<string, unknown>;
}): string {
  const isSuper = isVerifiedSuperAdminUser(params.actor);
  const role: 'super_admin' | 'admin' = isSuper ? 'super_admin' : 'admin';
  const id = `maud-${crypto.randomUUID()}`;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO moderation_audit_log (
      id, admin_id, admin_uid, admin_name, admin_role,
      action_performed, target_type, target_id,
      affected_user_id, affected_user_name, reason,
      moderation_case_id, metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    params.actor.id,
    params.actor.firebase_uid || params.actor.id,
    params.actor.full_name,
    role,
    params.actionPerformed,
    params.targetType,
    params.targetId,
    params.affectedUserId || null,
    params.affectedUserName || null,
    String(params.reason || 'Administrative moderation action').trim().slice(0, 500),
    params.moderationCaseId || null,
    JSON.stringify(params.metadata || {}),
    now
  );

  return id;
}

export function getUserCommunityAccess(userId: string): {
  community_status: 'active' | 'restricted' | 'suspended';
  community_restricted_until: string | null;
  community_restriction_reason: string;
  messaging_blocked: boolean;
  canAccessCommunity: boolean;
  canSendMessages: boolean;
} {
  const row = db
    .prepare(
      'SELECT id, role, community_status, community_restricted_until, community_restriction_reason, messaging_blocked FROM users WHERE id = ?'
    )
    .get(userId) as
    | {
        id: string;
        role: string;
        community_status?: string;
        community_restricted_until?: string | null;
        community_restriction_reason?: string;
        messaging_blocked?: number;
      }
    | undefined;

  if (!row || row.role === 'super_admin') {
    return {
      community_status: 'active',
      community_restricted_until: null,
      community_restriction_reason: '',
      messaging_blocked: false,
      canAccessCommunity: true,
      canSendMessages: true,
    };
  }

  let status: 'active' | 'restricted' | 'suspended' =
    row.community_status === 'suspended' || row.community_status === 'restricted'
      ? row.community_status
      : 'active';
  let restrictedUntil = row.community_restricted_until || null;
  let reason = row.community_restriction_reason || '';

  if (status === 'restricted' && restrictedUntil) {
    const exp = new Date(restrictedUntil).getTime();
    if (!Number.isNaN(exp) && exp <= Date.now()) {
      status = 'active';
      restrictedUntil = null;
      reason = '';
      db.prepare(
        "UPDATE users SET community_status = 'active', community_restricted_until = NULL, community_restriction_reason = '' WHERE id = ?"
      ).run(row.id);
    }
  }

  const msgBlocked = Boolean(row.messaging_blocked);
  const canAccessCommunity = status === 'active';
  const canSendMessages = status === 'active' && !msgBlocked;

  return {
    community_status: status,
    community_restricted_until: restrictedUntil,
    community_restriction_reason: reason,
    messaging_blocked: msgBlocked,
    canAccessCommunity,
    canSendMessages,
  };
}

export async function notifySuperAdminsOfEscalation(params: {
  reportId: string;
  escalatedByName: string;
  reason: string;
  targetType: string;
}) {
  const superAdmins = db
    .prepare("SELECT id FROM users WHERE role = 'super_admin'")
    .all() as Array<{ id: string }>;
  for (const sa of superAdmins) {
    await dispatchNotificationToUser({
      userId: sa.id,
      type: 'system',
      title: `Moderation Case Escalated (${params.targetType})`,
      body: `${params.escalatedByName} escalated report ${params.reportId.slice(0, 10)}: ${params.reason}`,
      linkPage: 'admin-panel',
      linkRefId: params.reportId,
    });
  }
}
