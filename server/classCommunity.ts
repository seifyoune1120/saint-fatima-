import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Response } from 'express';
import multer from 'multer';
import type { AuthUser, AuthedRequest } from './auth.ts';
import { isAdminRoleUser, isVerifiedSuperAdminUser, requireAuth, requireSuperAdmin } from './auth.ts';
import { db, UPLOADS_DIR, logAdminAudit } from './db.ts';
import { getUserCommunityAccess, logModerationAudit } from './moderation.ts';
import { dispatchNotificationToUser } from './notifications.ts';

export const MAIN_COMMUNITY_GROUP_ID = 'main_10d';
export const GIRLS_COMMUNITY_GROUP_ID = 'girls_10d';
export const COMMUNITY_UPLOADS_DIR = path.join(UPLOADS_DIR, 'community');

if (!fs.existsSync(COMMUNITY_UPLOADS_DIR)) {
  fs.mkdirSync(COMMUNITY_UPLOADS_DIR, { recursive: true });
}

const COMMUNITY_ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.doc',
  '.docx',
  '.ppt',
  '.pptx',
  '.xls',
  '.xlsx',
  '.txt',
  '.md',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.webm',
  '.ogg',
  '.m4a',
  '.mp4',
  '.wav',
  '.mp3',
]);

const COMMUNITY_VOICE_EXTENSIONS = new Set(['.webm', '.ogg', '.m4a', '.mp4', '.wav', '.mp3']);

const communityUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, COMMUNITY_UPLOADS_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const safeExt = COMMUNITY_ALLOWED_EXTENSIONS.has(ext) ? ext : '.bin';
      cb(null, `${crypto.randomUUID()}${safeExt}`);
    },
  }),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!COMMUNITY_ALLOWED_EXTENSIONS.has(ext)) {
      cb(
        new Error(
          'Unsupported file type. Allowed: PDF, Word, PowerPoint, Excel, TXT/MD, PNG/JPG/WEBP images, and voice recordings.'
        )
      );
      return;
    }
    cb(null, true);
  },
});

// Rate limit and notification throttle state in memory
const messageRateWindow = new Map<string, number[]>();
const lastMessageFingerprint = new Map<string, { text: string; at: number }>();
const lastGeneralNotifSent = new Map<string, number>();

export interface ClassCommunityDeps {
  getOnlineUserIds: () => string[];
  broadcastCommunityWs: (payload: unknown, excludeUserId?: string) => void;
  pushToUserWs: (userId: string, payload: unknown) => void;
}

function getFileCategory(ext: string): 'image' | 'pdf' | 'word' | 'powerpoint' | 'excel' | 'document' {
  if (['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) return 'image';
  if (ext === '.pdf') return 'pdf';
  if (['.doc', '.docx'].includes(ext)) return 'word';
  if (['.ppt', '.pptx'].includes(ext)) return 'powerpoint';
  if (['.xls', '.xlsx'].includes(ext)) return 'excel';
  return 'document';
}

function extractSafeLinkPreview(text: string): { url: string; domain: string; title: string } | null {
  const match = text.match(/https?:\/\/[^\s<>"')]+/i);
  if (!match) return null;
  try {
    const parsed = new URL(match[0]);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const domain = parsed.hostname.replace(/^www\./i, '');
    return {
      url: parsed.toString().slice(0, 1000),
      domain: domain.slice(0, 120),
      title: parsed.pathname && parsed.pathname !== '/' ? `${domain}${parsed.pathname.slice(0, 60)}` : domain,
    };
  } catch {
    return null;
  }
}

function isApprovedClass10DUser(user: Pick<AuthUser, 'class_name' | 'role' | 'email' | 'firebase_uid'>): boolean {
  if (isAdminRoleUser(user)) return true;
  const normalized = String(user.class_name || '').trim().toUpperCase();
  return normalized.includes('10 D') || normalized.includes('10D') || normalized.includes('YEAR 10');
}

export function isCommunityModerator(userId: string, groupId = MAIN_COMMUNITY_GROUP_ID): boolean {
  const safeGroupId = groupId === GIRLS_COMMUNITY_GROUP_ID ? GIRLS_COMMUNITY_GROUP_ID : MAIN_COMMUNITY_GROUP_ID;
  return Boolean(
    db
      .prepare('SELECT 1 FROM class_community_moderators WHERE group_id = ? AND user_id = ? LIMIT 1')
      .get(safeGroupId, userId)
  );
}

function getResolvedGroupId(req: AuthedRequest): string {
  const raw = String(req.query.groupId || req.body?.groupId || req.headers['x-community-group-id'] || '').trim();
  if (raw === GIRLS_COMMUNITY_GROUP_ID) return GIRLS_COMMUNITY_GROUP_ID;
  return MAIN_COMMUNITY_GROUP_ID;
}

export function canUserAccessGroup(user: AuthUser, groupId: string): boolean {
  if (isVerifiedSuperAdminUser(user)) return true;
  const safeGroupId = groupId === GIRLS_COMMUNITY_GROUP_ID ? GIRLS_COMMUNITY_GROUP_ID : MAIN_COMMUNITY_GROUP_ID;
  const access = getUserCommunityAccess(user.id);
  if (!access.canAccessCommunity) return false;
  const statusRow = db
    .prepare('SELECT status FROM class_community_member_status WHERE group_id = ? AND user_id = ?')
    .get(safeGroupId, user.id) as { status: 'active' | 'muted' | 'removed' } | undefined;
  if (statusRow?.status === 'removed') return false;

  if (safeGroupId === GIRLS_COMMUNITY_GROUP_ID) {
    const member = db
      .prepare('SELECT 1 FROM class_community_group_members WHERE group_id = ? AND user_id = ? LIMIT 1')
      .get(GIRLS_COMMUNITY_GROUP_ID, user.id);
    return Boolean(member);
  }
  return isApprovedClass10DUser(user);
}

export function getCommunityGroupRow(groupId = MAIN_COMMUNITY_GROUP_ID) {
  const safeGroupId = groupId === GIRLS_COMMUNITY_GROUP_ID ? GIRLS_COMMUNITY_GROUP_ID : MAIN_COMMUNITY_GROUP_ID;
  const row = db
    .prepare('SELECT * FROM class_community_groups WHERE id = ?')
    .get(safeGroupId) as
    | {
        id: string;
        name: string;
        description: string;
        avatar_url: string;
        allow_student_posts: number;
        allow_file_sharing: number;
        allow_voice_notes: number;
        allow_polls: number;
        allow_reactions: number;
        require_student_number_to_post: number;
        updated_by: string | null;
        updated_by_name: string;
        updated_at: string;
      }
    | undefined;

  if (!row) {
    const now = new Date().toISOString();
    const isGirls = safeGroupId === GIRLS_COMMUNITY_GROUP_ID;
    return {
      id: safeGroupId,
      name: isGirls ? 'GIRLS GROUP' : 'YEAR 10 – CLASS 10 D',
      description: isGirls
        ? 'Saint Fatima International School • Private Girls Group for Class 10 D. Exclusive access controlled by Super Admin.'
        : 'Saint Fatima International School • IGCSE May/June 2027 (Egypt). Official Class 10 D group chat for academic collaboration, shared revision files, voice notes, and class polls.',
      avatar_url: isGirls
        ? '/assets/aistudio/WhatsApp_Image_2026-12-15_at_7.12.23_PM__1__5dd3f8be.jpeg'
        : '/src/assets/images/avatar_student_male_1796548481406.jpg',
      allow_student_posts: true,
      allow_file_sharing: true,
      allow_voice_notes: true,
      allow_polls: true,
      allow_reactions: true,
      require_student_number_to_post: false,
      updated_by: null,
      updated_by_name: 'System',
      updated_at: now,
    };
  }

  return {
    id: row.id,
    name: row.name,
    description: row.description,
    avatar_url: row.avatar_url,
    allow_student_posts: row.allow_student_posts === 1,
    allow_file_sharing: row.allow_file_sharing === 1,
    allow_voice_notes: row.allow_voice_notes === 1,
    allow_polls: row.allow_polls === 1,
    allow_reactions: row.allow_reactions === 1,
    require_student_number_to_post: row.require_student_number_to_post === 1,
    updated_by: row.updated_by,
    updated_by_name: row.updated_by_name || 'System',
    updated_at: row.updated_at,
  };
}

export function getUserClassCommunityPermissions(user: AuthUser, groupId = MAIN_COMMUNITY_GROUP_ID) {
  const isSuper = isVerifiedSuperAdminUser(user);
  const isAdmin = isAdminRoleUser(user);
  const safeGroupId = groupId === GIRLS_COMMUNITY_GROUP_ID ? GIRLS_COMMUNITY_GROUP_ID : MAIN_COMMUNITY_GROUP_ID;
  const moderator = isCommunityModerator(user.id, safeGroupId);
  const group = getCommunityGroupRow(safeGroupId);
  const access = getUserCommunityAccess(user.id);
  const memberStatusRow = db
    .prepare('SELECT status, reason FROM class_community_member_status WHERE group_id = ? AND user_id = ?')
    .get(safeGroupId, user.id) as { status: 'active' | 'muted' | 'removed'; reason: string } | undefined;

  const membershipStatus: 'active' | 'muted' | 'removed' = isSuper
    ? 'active'
    : memberStatusRow?.status || 'active';

  const groupAccessAllowed = canUserAccessGroup(user, safeGroupId);
  const approvedClassMember = isApprovedClass10DUser(user);
  const canAccess = isSuper || (groupAccessAllowed && approvedClassMember && access.canAccessCommunity && membershipStatus !== 'removed');

  const missingStudentNumberLock =
    group.require_student_number_to_post &&
    !isAdmin &&
    !moderator &&
    (!user.student_number || !user.student_number.trim());

  const studentPostingAllowed = group.allow_student_posts || isAdmin || moderator;
  const canPost =
    canAccess &&
    (isSuper ||
      (access.canSendMessages &&
        membershipStatus === 'active' &&
        studentPostingAllowed &&
        !missingStudentNumberLock));

  let restrictionReason = '';
  if (!groupAccessAllowed && !isSuper) {
    restrictionReason = safeGroupId === GIRLS_COMMUNITY_GROUP_ID
      ? 'Access to GIRLS GROUP is private and restricted to approved members.'
      : 'Class Community is exclusively for approved YEAR 10 – CLASS 10 D students and staff.';
  } else if (!approvedClassMember && !isSuper && safeGroupId === MAIN_COMMUNITY_GROUP_ID) {
    restrictionReason = 'Class Community is exclusively for approved YEAR 10 – CLASS 10 D students and staff.';
  } else if (membershipStatus === 'removed') {
    restrictionReason = memberStatusRow?.reason || 'You were removed from this group by an administrator.';
  } else if (!access.canAccessCommunity) {
    restrictionReason = access.community_restriction_reason || `Your community access is ${access.community_status}.`;
  } else if (membershipStatus === 'muted') {
    restrictionReason = memberStatusRow?.reason || 'You have been muted in this group.';
  } else if (!access.canSendMessages) {
    restrictionReason = access.community_restriction_reason || 'Posting messages is currently disabled for your account.';
  } else if (!studentPostingAllowed) {
    restrictionReason = 'Only administrators and group moderators can send messages right now.';
  } else if (missingStudentNumberLock) {
    restrictionReason = 'An assigned Student Number is required to post in Class Community.';
  }

  return {
    isSuperAdmin: isSuper,
    isAdmin,
    isModerator: moderator,
    canAccess,
    canPost,
    canShareFiles: canPost && (isAdmin || group.allow_file_sharing),
    canSendVoice: canPost && (isAdmin || group.allow_voice_notes),
    canCreatePolls: canPost && (isAdmin || group.allow_polls),
    canReact: canAccess && membershipStatus !== 'removed' && (isAdmin || group.allow_reactions),
    canModerateMessages: isSuper || (canAccess && (isAdmin || moderator)),
    canPinMessages: isSuper || (canAccess && (isAdmin || moderator)),
    canEditSettings: isSuper,
    canManageModerators: isSuper,
    canManageMembers: isSuper || (canAccess && (isAdmin || moderator)),
    membershipStatus,
    accessStatus: access.community_status,
    restrictionReason,
  };
}

function getNotificationPrefsForUser(userId: string) {
  const row = db
    .prepare('SELECT * FROM class_community_notification_prefs WHERE user_id = ?')
    .get(userId) as
    | {
        mute_all: number;
        notify_messages: number;
        notify_mentions: number;
        notify_replies: number;
        notify_polls: number;
        notify_files: number;
        notify_pins: number;
      }
    | undefined;

  if (!row) {
    return {
      muteAll: false,
      notifyMessages: true,
      notifyMentions: true,
      notifyReplies: true,
      notifyPolls: true,
      notifyFiles: true,
      notifyPins: true,
    };
  }
  return {
    muteAll: row.mute_all === 1,
    notifyMessages: row.notify_messages === 1,
    notifyMentions: row.notify_mentions === 1,
    notifyReplies: row.notify_replies === 1,
    notifyPolls: row.notify_polls === 1,
    notifyFiles: row.notify_files === 1,
    notifyPins: row.notify_pins === 1,
  };
}

function formatPollRecord(pollId: string, viewerUserId: string) {
  const poll = db
    .prepare(`
      SELECT p.*, u.full_name as creator_name
      FROM class_community_polls p
      JOIN users u ON u.id = p.created_by
      WHERE p.id = ?
    `)
    .get(pollId) as
    | {
        id: string;
        group_id: string;
        message_id: string;
        created_by: string;
        creator_name: string;
        question: string;
        description: string;
        allow_multiple: number;
        is_anonymous: number;
        allow_vote_change: number;
        closes_at: string | null;
        is_closed: number;
        created_at: string;
      }
    | undefined;

  if (!poll) return null;

  const isExpired = Boolean(poll.closes_at && new Date(poll.closes_at).getTime() <= Date.now());
  const isClosed = poll.is_closed === 1 || isExpired;

  const optionRows = db
    .prepare('SELECT id, option_text, sort_order FROM class_community_poll_options WHERE poll_id = ? ORDER BY sort_order ASC')
    .all(poll.id) as Array<{ id: string; option_text: string; sort_order: number }>;

  const voteRows = db
    .prepare(`
      SELECT v.option_id, v.user_id, u.full_name, u.avatar_url
      FROM class_community_poll_votes v
      JOIN users u ON u.id = v.user_id
      WHERE v.poll_id = ?
      ORDER BY v.created_at ASC
    `)
    .all(poll.id) as Array<{ option_id: string; user_id: string; full_name: string; avatar_url: string }>;

  const votesByOption = new Map<string, Array<{ user_id: string; full_name: string; avatar_url: string }>>();
  const uniqueVoters = new Set<string>();
  for (const v of voteRows) {
    uniqueVoters.add(v.user_id);
    const list = votesByOption.get(v.option_id) || [];
    list.push({ user_id: v.user_id, full_name: v.full_name, avatar_url: v.avatar_url });
    votesByOption.set(v.option_id, list);
  }

  const options = optionRows.map((opt) => {
    const votersList = votesByOption.get(opt.id) || [];
    return {
      id: opt.id,
      optionText: opt.option_text,
      sortOrder: opt.sort_order,
      voteCount: votersList.length,
      votedByMe: votersList.some((v) => v.user_id === viewerUserId),
      voters:
        poll.is_anonymous === 1
          ? []
          : votersList.map((v) => ({
              id: v.user_id,
              fullName: v.full_name,
              avatarUrl: v.avatar_url,
            })),
    };
  });

  return {
    id: poll.id,
    groupId: poll.group_id,
    messageId: poll.message_id,
    question: poll.question,
    description: poll.description,
    allowMultiple: poll.allow_multiple === 1,
    isAnonymous: poll.is_anonymous === 1,
    allowVoteChange: poll.allow_vote_change === 1,
    closesAt: poll.closes_at,
    isClosed,
    createdById: poll.created_by,
    createdByName: poll.creator_name,
    createdAt: poll.created_at,
    totalVotes: voteRows.length,
    uniqueVoterCount: uniqueVoters.size,
    options,
  };
}

export function hydrateCommunityMessages(
  rows: Array<Record<string, unknown>>,
  viewerUserId: string,
  onlineUserIds: string[]
) {
  if (rows.length === 0) return [];
  const messageIds = rows.map((r) => String(r.id));
  const placeholders = messageIds.map(() => '?').join(',');

  const rowGroupIds = Array.from(
    new Set(rows.map((r) => (r.group_id === GIRLS_COMMUNITY_GROUP_ID ? GIRLS_COMMUNITY_GROUP_ID : MAIN_COMMUNITY_GROUP_ID)))
  );
  const gPlaceholders = rowGroupIds.map(() => '?').join(',');

  // Moderators map per group
  const modRows = db
    .prepare(`SELECT group_id, user_id FROM class_community_moderators WHERE group_id IN (${gPlaceholders})`)
    .all(...rowGroupIds) as Array<{ group_id: string; user_id: string }>;
  const modByGroup = new Map<string, Set<string>>();
  for (const m of modRows) {
    let set = modByGroup.get(m.group_id);
    if (!set) {
      set = new Set();
      modByGroup.set(m.group_id, set);
    }
    set.add(m.user_id);
  }

  // Reactions
  const reactionRows = db
    .prepare(`
      SELECT r.message_id, r.user_id, r.emoji, u.full_name
      FROM class_community_reactions r
      JOIN users u ON u.id = r.user_id
      WHERE r.message_id IN (${placeholders})
      ORDER BY r.created_at ASC
    `)
    .all(...messageIds) as Array<{ message_id: string; user_id: string; emoji: string; full_name: string }>;

  const reactionsByMessage = new Map<string, Map<string, Array<{ userId: string; fullName: string }>>>();
  for (const r of reactionRows) {
    let emojiMap = reactionsByMessage.get(r.message_id);
    if (!emojiMap) {
      emojiMap = new Map();
      reactionsByMessage.set(r.message_id, emojiMap);
    }
    const list = emojiMap.get(r.emoji) || [];
    list.push({ userId: r.user_id, fullName: r.full_name });
    emojiMap.set(r.emoji, list);
  }

  // Reply previews
  const replyIds = Array.from(
    new Set(rows.map((r) => (r.reply_to_id ? String(r.reply_to_id) : '')).filter(Boolean))
  );
  const replyMap = new Map<
    string,
    {
      id: string;
      senderId: string;
      senderName: string;
      messageType: string;
      contentPreview: string;
      isDeleted: boolean;
    }
  >();
  if (replyIds.length > 0) {
    const rPlaceholders = replyIds.map(() => '?').join(',');
    const replyRows = db
      .prepare(`
        SELECT m.id, m.sender_id, u.full_name as sender_name, m.message_type, m.content, m.attachment_json, m.is_deleted
        FROM class_community_messages m
        JOIN users u ON u.id = m.sender_id
        WHERE m.id IN (${rPlaceholders})
      `)
      .all(...replyIds) as Array<{
      id: string;
      sender_id: string;
      sender_name: string;
      message_type: string;
      content: string;
      attachment_json: string | null;
      is_deleted: number;
    }>;
    for (const rp of replyRows) {
      let preview = rp.content || '';
      if (rp.is_deleted === 1) {
        preview = 'Message deleted';
      } else if (rp.message_type === 'voice') {
        preview = 'Voice message';
      } else if (rp.message_type === 'file') {
        try {
          const att = rp.attachment_json ? JSON.parse(rp.attachment_json) : null;
          preview = att?.fileName ? `File: ${att.fileName}` : 'Shared file';
        } catch {
          preview = 'Shared file';
        }
      } else if (rp.message_type === 'poll') {
        preview = preview || 'Class Poll';
      }
      replyMap.set(rp.id, {
        id: rp.id,
        senderId: rp.sender_id,
        senderName: rp.sender_name,
        messageType: rp.message_type,
        contentPreview: preview.slice(0, 140),
        isDeleted: rp.is_deleted === 1,
      });
    }
  }

  // Polls linked to messages
  const pollMessageIds = rows.filter((r) => r.message_type === 'poll').map((r) => String(r.id));
  const pollByMessageId = new Map<string, ReturnType<typeof formatPollRecord>>();
  if (pollMessageIds.length > 0) {
    const pPlaceholders = pollMessageIds.map(() => '?').join(',');
    const pollRows = db
      .prepare(`SELECT id, message_id FROM class_community_polls WHERE message_id IN (${pPlaceholders})`)
      .all(...pollMessageIds) as Array<{ id: string; message_id: string }>;
    for (const pr of pollRows) {
      pollByMessageId.set(pr.message_id, formatPollRecord(pr.id, viewerUserId));
    }
  }

  // Read states of other members per group for delivery/read ticks
  const readRows = db
    .prepare(`SELECT group_id, user_id, last_read_at FROM class_community_read_state WHERE group_id IN (${gPlaceholders})`)
    .all(...rowGroupIds) as Array<{ group_id: string; user_id: string; last_read_at: string }>;
  const readRowsByGroup = new Map<string, Array<{ user_id: string; last_read_at: string }>>();
  for (const rr of readRows) {
    const arr = readRowsByGroup.get(rr.group_id) || [];
    arr.push({ user_id: rr.user_id, last_read_at: rr.last_read_at });
    readRowsByGroup.set(rr.group_id, arr);
  }

  const hasOtherOnline = onlineUserIds.some((id) => id !== viewerUserId);

  return rows.map((row) => {
    const id = String(row.id);
    const senderId = String(row.sender_id);
    const isDeleted = Number(row.is_deleted || 0) === 1;
    const createdAt = String(row.created_at);

    let mentions: Array<{ id: string; fullName: string }> = [];
    try {
      mentions = row.mentions_json ? JSON.parse(String(row.mentions_json)) : [];
    } catch {
      mentions = [];
    }

    let attachment = null;
    if (!isDeleted && row.attachment_json) {
      try {
        attachment = JSON.parse(String(row.attachment_json));
      } catch {
        attachment = null;
      }
    }

    let voiceNote = null;
    if (!isDeleted && row.voice_json) {
      try {
        voiceNote = JSON.parse(String(row.voice_json));
      } catch {
        voiceNote = null;
      }
    }

    let linkPreview = null;
    if (!isDeleted && row.link_preview_json) {
      try {
        linkPreview = JSON.parse(String(row.link_preview_json));
      } catch {
        linkPreview = null;
      }
    }

    const emojiMap = reactionsByMessage.get(id);
    const reactions = emojiMap
      ? Array.from(emojiMap.entries()).map(([emoji, usersList]) => ({
          emoji,
          count: usersList.length,
          userIds: usersList.map((u) => u.userId),
          userNames: usersList.map((u) => u.fullName),
          reactedByMe: usersList.some((u) => u.userId === viewerUserId),
        }))
      : [];

    const msgGroupId = row.group_id === GIRLS_COMMUNITY_GROUP_ID ? GIRLS_COMMUNITY_GROUP_ID : MAIN_COMMUNITY_GROUP_ID;
    const groupModSet = modByGroup.get(msgGroupId);
    const groupReadRows = readRowsByGroup.get(msgGroupId) || [];
    const readByOthers = groupReadRows.filter((rs) => rs.user_id !== senderId && rs.last_read_at >= createdAt).length;
    const deliveryStatus: 'sent' | 'delivered' | 'read' =
      readByOthers > 0 ? 'read' : hasOtherOnline || groupReadRows.length > 1 ? 'delivered' : 'sent';

    return {
      id,
      groupId: String(row.group_id),
      senderId,
      senderName: String(row.sender_name || 'Classmate'),
      senderAvatar: String(row.sender_avatar || ''),
      senderRole: String(row.sender_role || 'student') as AuthUser['role'],
      senderIsModerator: Boolean(groupModSet?.has(senderId)),
      messageType: String(row.message_type) as 'text' | 'file' | 'voice' | 'poll' | 'system',
      content: isDeleted ? '' : String(row.content || ''),
      replyToId: row.reply_to_id ? String(row.reply_to_id) : null,
      replyTo: row.reply_to_id ? replyMap.get(String(row.reply_to_id)) || null : null,
      forwardedFromId: row.forwarded_from_id ? String(row.forwarded_from_id) : null,
      forwardedFromSenderName: String(row.forwarded_from_sender_name || ''),
      mentions,
      attachment,
      voiceNote,
      poll: isDeleted ? null : pollByMessageId.get(id) || null,
      linkPreview,
      reactions: isDeleted ? [] : reactions,
      isImportant: Number(row.is_important || 0) === 1,
      isPinned: !isDeleted && Number(row.is_pinned || 0) === 1,
      pinnedByName: String(row.pinned_by_name || ''),
      pinnedAt: row.pinned_at ? String(row.pinned_at) : null,
      isEdited: Number(row.is_edited || 0) === 1,
      editedAt: row.edited_at ? String(row.edited_at) : null,
      isDeleted,
      deletedReason: String(row.deleted_reason || ''),
      deliveryStatus,
      readByCount: readByOthers,
      createdAt,
      updatedAt: String(row.updated_at || createdAt),
    };
  });
}

export function getSingleCommunityMessage(messageId: string, viewerUserId: string, onlineUserIds: string[]) {
  const row = db
    .prepare(`
      SELECT m.*, u.full_name as sender_name, u.avatar_url as sender_avatar, u.role as sender_role
      FROM class_community_messages m
      JOIN users u ON u.id = m.sender_id
      WHERE m.id = ?
    `)
    .get(messageId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return hydrateCommunityMessages([row], viewerUserId, onlineUserIds)[0] || null;
}

export function registerClassCommunityRoutes(app: Express, deps: ClassCommunityDeps) {
  function getAvailableGroupsForUser(user: AuthUser, onlineUserIds: string[]) {
    const list: Array<{
      id: string;
      name: string;
      description: string;
      avatar_url: string;
      is_private: boolean;
      member_count: number;
      unread_count: number;
    }> = [];

    // 1. Main Public Class Group (YEAR 10 - CLASS 10 D)
    const mainGroup = getCommunityGroupRow(MAIN_COMMUNITY_GROUP_ID);
    const mainRead = db
      .prepare('SELECT last_read_at FROM class_community_read_state WHERE group_id = ? AND user_id = ?')
      .get(MAIN_COMMUNITY_GROUP_ID, user.id) as { last_read_at: string } | undefined;
    const mainUnread = mainRead
      ? (db
          .prepare(
            'SELECT COUNT(*) as c FROM class_community_messages WHERE group_id = ? AND is_deleted = 0 AND sender_id != ? AND created_at > ?'
          )
          .get(MAIN_COMMUNITY_GROUP_ID, user.id, mainRead.last_read_at) as { c: number })
      : (db
          .prepare(
            'SELECT COUNT(*) as c FROM class_community_messages WHERE group_id = ? AND is_deleted = 0 AND sender_id != ?'
          )
          .get(MAIN_COMMUNITY_GROUP_ID, user.id) as { c: number });
    const mainCount = (db.prepare('SELECT COUNT(*) as c FROM users WHERE COALESCE(is_deleted, 0) = 0').get() as { c: number })?.c || 0;

    list.push({
      id: MAIN_COMMUNITY_GROUP_ID,
      name: mainGroup.name,
      description: mainGroup.description,
      avatar_url: mainGroup.avatar_url || '/assets/class10d_crest.svg',
      is_private: false,
      member_count: mainCount,
      unread_count: Number(mainUnread?.c || 0),
    });

    // 2. Private Girls Group (GIRLS GROUP)
    const isSuper = isVerifiedSuperAdminUser(user);
    const isGirlsMember = isSuper || Boolean(
      db.prepare('SELECT 1 FROM class_community_group_members WHERE group_id = ? AND user_id = ? LIMIT 1')
        .get(GIRLS_COMMUNITY_GROUP_ID, user.id)
    );

    if (isGirlsMember) {
      const girlsGroup = getCommunityGroupRow(GIRLS_COMMUNITY_GROUP_ID);
      const girlsRead = db
        .prepare('SELECT last_read_at FROM class_community_read_state WHERE group_id = ? AND user_id = ?')
        .get(GIRLS_COMMUNITY_GROUP_ID, user.id) as { last_read_at: string } | undefined;
      const girlsUnread = girlsRead
        ? (db
            .prepare(
              'SELECT COUNT(*) as c FROM class_community_messages WHERE group_id = ? AND is_deleted = 0 AND sender_id != ? AND created_at > ?'
            )
            .get(GIRLS_COMMUNITY_GROUP_ID, user.id, girlsRead.last_read_at) as { c: number })
        : (db
            .prepare(
              'SELECT COUNT(*) as c FROM class_community_messages WHERE group_id = ? AND is_deleted = 0 AND sender_id != ?'
            )
            .get(GIRLS_COMMUNITY_GROUP_ID, user.id) as { c: number });
      const girlsCount = (db.prepare('SELECT COUNT(*) as c FROM class_community_group_members WHERE group_id = ?').get(GIRLS_COMMUNITY_GROUP_ID) as { c: number })?.c || 0;
      const superAdminCount = (db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'super_admin' AND COALESCE(is_deleted, 0) = 0").get() as { c: number })?.c || 1;

      list.push({
        id: GIRLS_COMMUNITY_GROUP_ID,
        name: girlsGroup.name,
        description: girlsGroup.description,
        avatar_url: girlsGroup.avatar_url || '/assets/aistudio/WhatsApp_Image_2026-12-15_at_7.12.23_PM__1__5dd3f8be.jpeg',
        is_private: true,
        member_count: girlsCount + superAdminCount,
        unread_count: Number(girlsUnread?.c || 0),
      });
    }

    return list;
  }

  function getEligibleClassMembers(onlineUserIds: string[], groupId = MAIN_COMMUNITY_GROUP_ID, includeFirebaseUid = false) {
    const isGirls = groupId === GIRLS_COMMUNITY_GROUP_ID;
    const onlineSet = new Set(onlineUserIds);
    const modRows = db
      .prepare('SELECT user_id FROM class_community_moderators WHERE group_id = ?')
      .all(groupId) as Array<{ user_id: string }>;
    const modSet = new Set(modRows.map((m) => m.user_id));

    const statusRows = db
      .prepare('SELECT user_id, status FROM class_community_member_status WHERE group_id = ?')
      .all(groupId) as Array<{ user_id: string; status: 'active' | 'muted' | 'removed' }>;
    const statusMap = new Map(statusRows.map((s) => [s.user_id, s.status]));

    const girlsMemberIds = isGirls
      ? new Set(
          (
            db
              .prepare('SELECT user_id FROM class_community_group_members WHERE group_id = ?')
              .all(GIRLS_COMMUNITY_GROUP_ID) as Array<{ user_id: string }>
          ).map((r) => r.user_id)
        )
      : null;

    const users = db
      .prepare(`
        SELECT id, firebase_uid, full_name, avatar_url, student_number, class_name, role, community_status, messaging_blocked
        FROM users
        WHERE COALESCE(is_deleted, 0) = 0
        ORDER BY
          CASE role WHEN 'super_admin' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,
          full_name ASC
      `)
      .all() as Array<{
      id: string;
      firebase_uid: string | null;
      full_name: string;
      avatar_url: string;
      student_number: string | null;
      class_name: string;
      role: AuthUser['role'];
      community_status: string;
      messaging_blocked: number;
    }>;

    // Never expose student email, phone, or DOB in group members list
    return users
      .filter((u) => {
        if (isGirls) {
          return u.role === 'super_admin' || (girlsMemberIds?.has(u.id) ?? false);
        }
        const fakeUser = {
          class_name: u.class_name,
          role: u.role,
          email: '',
          firebase_uid: null,
        };
        return u.role === 'super_admin' || u.role === 'admin' || isApprovedClass10DUser(fakeUser);
      })
      .map((u) => ({
        id: u.id,
        ...(includeFirebaseUid ? { firebase_uid: u.firebase_uid || null } : {}),
        full_name: u.full_name,
        avatar_url: u.avatar_url,
        student_number: u.student_number,
        class_name: u.class_name,
        role: u.role,
        is_moderator: modSet.has(u.id),
        is_online: onlineSet.has(u.id),
        membership_status: (u.role === 'super_admin' ? 'active' : statusMap.get(u.id) || 'active') as
          | 'active'
          | 'muted'
          | 'removed',
        community_status: (u.community_status || 'active') as 'active' | 'restricted' | 'suspended',
        messaging_blocked: Number(u.messaging_blocked || 0) === 1,
      }));
  }

  // Available groups for authenticated user
  app.get('/api/class-community/groups', requireAuth, (req: AuthedRequest, res: Response) => {
    const onlineUserIds = deps.getOnlineUserIds();
    res.json({ groups: getAvailableGroupsForUser(req.user!, onlineUserIds) });
  });

  // Bootstrap Class Community state
  app.get('/api/class-community', requireAuth, (req: AuthedRequest, res: Response) => {
    const targetGroupId = getResolvedGroupId(req);
    const permissions = getUserClassCommunityPermissions(req.user!, targetGroupId);
    if (!permissions.canAccess) {
      res.status(403).json({
        error: permissions.restrictionReason || 'Access to this community group is restricted.',
        permissions,
        availableGroups: getAvailableGroupsForUser(req.user!, deps.getOnlineUserIds()),
        activeGroupId: targetGroupId,
      });
      return;
    }

    const group = getCommunityGroupRow(targetGroupId);
    const onlineUserIds = deps.getOnlineUserIds();
    const allMembers = getEligibleClassMembers(
      onlineUserIds,
      targetGroupId,
      permissions.isSuperAdmin || permissions.isAdmin
    );
    const activeMembers = allMembers.filter(
      (m) => m.membership_status !== 'removed' && m.community_status !== 'suspended'
    );

    const moderators = db
      .prepare(`
        SELECT m.user_id, u.full_name, u.avatar_url, u.student_number, u.role, m.assigned_by_name, m.assigned_at
        FROM class_community_moderators m
        JOIN users u ON u.id = m.user_id
        WHERE m.group_id = ? AND COALESCE(u.is_deleted, 0) = 0
        ORDER BY m.assigned_at ASC
      `)
      .all(targetGroupId);

    const pinnedRows = db
      .prepare(`
        SELECT m.*, u.full_name as sender_name, u.avatar_url as sender_avatar, u.role as sender_role
        FROM class_community_messages m
        JOIN users u ON u.id = m.sender_id
        WHERE m.group_id = ? AND m.is_pinned = 1 AND m.is_deleted = 0
        ORDER BY m.pinned_at DESC, m.created_at DESC
        LIMIT 10
      `)
      .all(targetGroupId) as Array<Record<string, unknown>>;

    const pinnedMessages = hydrateCommunityMessages(pinnedRows, req.user!.id, onlineUserIds);

    const readState = db
      .prepare('SELECT last_read_at, last_read_message_id FROM class_community_read_state WHERE group_id = ? AND user_id = ?')
      .get(targetGroupId, req.user!.id) as { last_read_at: string; last_read_message_id: string | null } | undefined;

    const unreadCountRow = readState
      ? (db
          .prepare(`
            SELECT COUNT(*) as c FROM class_community_messages
            WHERE group_id = ? AND is_deleted = 0 AND sender_id != ? AND created_at > ?
          `)
          .get(targetGroupId, req.user!.id, readState.last_read_at) as { c: number })
      : (db
          .prepare(`
            SELECT COUNT(*) as c FROM class_community_messages
            WHERE group_id = ? AND is_deleted = 0 AND sender_id != ?
          `)
          .get(targetGroupId, req.user!.id) as { c: number });

    res.json({
      group,
      members: permissions.canManageMembers ? allMembers : activeMembers,
      totalMembersCount: activeMembers.length,
      onlineUserIds: onlineUserIds.filter((id) => activeMembers.some((m) => m.id === id)),
      moderators,
      pinnedMessages,
      permissions,
      notificationPrefs: getNotificationPrefsForUser(req.user!.id),
      unreadCount: Number(unreadCountRow?.c || 0),
      lastReadMessageId: readState?.last_read_message_id || null,
      lastReadAt: readState?.last_read_at || null,
      availableGroups: getAvailableGroupsForUser(req.user!, onlineUserIds),
      activeGroupId: targetGroupId,
    });
  });

  // Paginated & Searchable message history
  app.get('/api/class-community/messages', requireAuth, (req: AuthedRequest, res: Response) => {
    const targetGroupId = getResolvedGroupId(req);
    const permissions = getUserClassCommunityPermissions(req.user!, targetGroupId);
    if (!permissions.canAccess) {
      res.status(403).json({ error: permissions.restrictionReason || 'Access denied.' });
      return;
    }

    const limit = Math.max(10, Math.min(100, Number(req.query.limit || 45)));
    const before = typeof req.query.before === 'string' ? req.query.before.trim() : '';
    const searchQ = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const onlineUserIds = deps.getOnlineUserIds();

    const params: Array<string | number> = [targetGroupId];
    let whereExtra = '';

    if (before) {
      whereExtra += ' AND m.created_at < ?';
      params.push(before);
    }

    if (searchQ) {
      const pattern = `%${searchQ}%`;
      whereExtra += `
        AND m.is_deleted = 0 AND (
          m.content LIKE ? OR
          u.full_name LIKE ? OR
          COALESCE(m.attachment_json, '') LIKE ? OR
          EXISTS (
            SELECT 1 FROM class_community_polls p
            WHERE p.message_id = m.id AND (p.question LIKE ? OR p.description LIKE ?)
          )
        )
      `;
      params.push(pattern, pattern, pattern, pattern, pattern);
    }

    params.push(limit + 1);

    const rawRows = db
      .prepare(`
        SELECT m.*, u.full_name as sender_name, u.avatar_url as sender_avatar, u.role as sender_role
        FROM class_community_messages m
        JOIN users u ON u.id = m.sender_id
        WHERE m.group_id = ? ${whereExtra}
        ORDER BY m.created_at DESC
        LIMIT ?
      `)
      .all(...params) as Array<Record<string, unknown>>;

    const hasMore = rawRows.length > limit;
    const sliced = hasMore ? rawRows.slice(0, limit) : rawRows;
    sliced.reverse(); // chronological order oldest -> newest

    const messages = hydrateCommunityMessages(sliced, req.user!.id, onlineUserIds);
    res.json({ messages, hasMore, groupId: targetGroupId });
  });

  // Upload Class Community file or voice note (strictly authenticated access)
  app.post(
    '/api/class-community/upload',
    requireAuth,
    (req: AuthedRequest, res: Response, next) => {
      const targetGroupId = getResolvedGroupId(req);
      const permissions = getUserClassCommunityPermissions(req.user!, targetGroupId);
      if (!permissions.canAccess || !permissions.canPost) {
        res.status(403).json({ error: permissions.restrictionReason || 'Posting is disabled for your account.' });
        return;
      }
      next();
    },
    communityUpload.single('file'),
    (req: AuthedRequest, res: Response) => {
      if (!req.file) {
        res.status(400).json({ error: 'No file uploaded.' });
        return;
      }

      const targetGroupId = getResolvedGroupId(req);
      const permissions = getUserClassCommunityPermissions(req.user!, targetGroupId);
      const ext = path.extname(req.file.originalname).toLowerCase();
      const isVoice = COMMUNITY_VOICE_EXTENSIONS.has(ext) && req.body?.kind === 'voice';

      if (isVoice && !permissions.canSendVoice) {
        fs.unlink(req.file.path, () => {});
        res.status(403).json({ error: 'Voice messages are currently restricted in this group.' });
        return;
      }
      if (!isVoice && !permissions.canShareFiles) {
        fs.unlink(req.file.path, () => {});
        res.status(403).json({ error: 'File sharing is currently disabled in this group.' });
        return;
      }

      const fileId = `cfile-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      const fileUrl = `/api/class-community/files/${fileId}`;

      db.prepare(`
        INSERT INTO uploaded_files (
          id, file_name, mime_type, size_bytes, storage_path, download_url,
          storage_provider, extracted_text, uploaded_by, is_deleted, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'server_uploads', '', ?, 0, ?, ?)
      `).run(
        fileId,
        req.file.originalname,
        req.file.mimetype || 'application/octet-stream',
        req.file.size,
        `community/${req.file.filename}`,
        fileUrl,
        req.user!.id,
        now,
        now
      );

      res.status(201).json({
        fileId,
        fileName: req.file.originalname,
        fileUrl,
        mimeType: req.file.mimetype || 'application/octet-stream',
        size: req.file.size,
        category: getFileCategory(ext),
        groupId: targetGroupId,
      });
    }
  );

  // Authenticated download & streaming endpoint for Class Community files & voice notes
  app.get('/api/class-community/files/:fileId', requireAuth, (req: AuthedRequest, res: Response) => {
    const row = db
      .prepare('SELECT id, file_name, mime_type, storage_path, download_url, is_deleted FROM uploaded_files WHERE id = ?')
      .get(req.params.fileId) as
      | {
          id: string;
          file_name: string;
          mime_type: string;
          storage_path: string;
          download_url: string;
          is_deleted: number;
        }
      | undefined;

    if (!row || row.is_deleted === 1) {
      res.status(404).json({ error: 'File not found or removed.' });
      return;
    }

    // Backend authorization: if this file belongs to a private group message or group avatar, ensure the user has access
    const msgOwner = db
      .prepare(
        'SELECT group_id FROM class_community_messages WHERE (attachment_json LIKE ? OR voice_json LIKE ?) AND is_deleted = 0 LIMIT 1'
      )
      .get(`%"fileId":"${req.params.fileId}"%`, `%"fileId":"${req.params.fileId}"%`) as
      | { group_id: string }
      | undefined;

    const groupAvatarOwner = !msgOwner
      ? (db
          .prepare('SELECT id as group_id FROM class_community_groups WHERE avatar_url LIKE ? LIMIT 1')
          .get(`%${req.params.fileId}%`) as { group_id: string } | undefined)
      : undefined;

    const fileGroupId = msgOwner?.group_id || groupAvatarOwner?.group_id || MAIN_COMMUNITY_GROUP_ID;
    const permissions = getUserClassCommunityPermissions(req.user!, fileGroupId);
    if (!permissions.canAccess) {
      res.status(403).json({ error: 'Access to this file is restricted to members of the private group.' });
      return;
    }

    const safeFile = path.basename(row.storage_path);
    const resolved = path.resolve(COMMUNITY_UPLOADS_DIR, safeFile);
    if (!resolved.startsWith(COMMUNITY_UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
      if (row.download_url && /^https:\/\//i.test(row.download_url)) {
        res.redirect(302, row.download_url);
        return;
      }
      res.status(404).json({ error: 'File missing on server storage.' });
      return;
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', row.mime_type || 'application/octet-stream');
    const forceDownload = req.query.download === '1';
    const cleanFilename = row.file_name.replace(/[\r\n"]/g, '_');
    res.setHeader('Content-Disposition', `${forceDownload ? 'attachment' : 'inline'}; filename="${cleanFilename}"`);
    res.sendFile(resolved);
  });

  // Send text / file / voice / reply / forward / important message
  app.post('/api/class-community/messages', requireAuth, async (req: AuthedRequest, res: Response) => {
    const userId = req.user!.id;
    const targetGroupId = getResolvedGroupId(req);
    const permissions = getUserClassCommunityPermissions(req.user!, targetGroupId);
    if (!permissions.canAccess || !permissions.canPost) {
      res.status(403).json({ error: permissions.restrictionReason || 'You cannot post in this group.' });
      return;
    }

    // Per-user sliding window rate limiter (15 msgs / 15s) & duplicate spam guard (3s)
    const nowMs = Date.now();
    const recent = (messageRateWindow.get(userId) || []).filter((ts) => nowMs - ts < 15_000);
    if (recent.length >= 15) {
      res.status(429).json({ error: 'You are sending messages too quickly. Please wait a few seconds.' });
      return;
    }
    recent.push(nowMs);
    messageRateWindow.set(userId, recent);

    const {
      messageType = 'text',
      content = '',
      replyToId = null,
      forwardedFromId = null,
      mentions = [],
      attachment = null,
      voiceNote = null,
      isImportant = false,
    } = req.body ?? {};

    if (!['text', 'file', 'voice'].includes(String(messageType))) {
      res.status(400).json({ error: 'Unsupported message type.' });
      return;
    }

    const cleanContent = String(content || '').trim().slice(0, 4000);

    if (messageType === 'text' && !cleanContent && !forwardedFromId) {
      res.status(400).json({ error: 'Message text cannot be empty.' });
      return;
    }

    if (messageType === 'text' && cleanContent) {
      const prevFp = lastMessageFingerprint.get(userId);
      if (prevFp && prevFp.text === cleanContent && nowMs - prevFp.at < 3000) {
        res.status(429).json({ error: 'Duplicate message blocked. Please wait before resending the same text.' });
        return;
      }
      lastMessageFingerprint.set(userId, { text: cleanContent, at: nowMs });
    }

    if (messageType === 'file') {
      if (!permissions.canShareFiles) {
        res.status(403).json({ error: 'File sharing is disabled in this group.' });
        return;
      }
      if (!attachment || !attachment.fileId || !attachment.fileUrl || !attachment.fileName) {
        res.status(400).json({ error: 'Valid file attachment metadata is required.' });
        return;
      }
    }

    if (messageType === 'voice') {
      if (!permissions.canSendVoice) {
        res.status(403).json({ error: 'Voice messages are disabled in this group.' });
        return;
      }
      if (!voiceNote || !voiceNote.fileId || !voiceNote.fileUrl) {
        res.status(400).json({ error: 'Valid voice note metadata is required.' });
        return;
      }
    }

    let validReplyToId: string | null = null;
    let replySenderId: string | null = null;
    if (replyToId && typeof replyToId === 'string') {
      const targetReply = db
        .prepare('SELECT id, sender_id FROM class_community_messages WHERE id = ? AND group_id = ?')
        .get(replyToId.trim(), targetGroupId) as { id: string; sender_id: string } | undefined;
      if (targetReply) {
        validReplyToId = targetReply.id;
        replySenderId = targetReply.sender_id;
      }
    }

    let validForwardedFromId: string | null = null;
    let forwardedSenderName = '';
    let finalContent = cleanContent;
    let finalAttachment = attachment;
    let finalVoiceNote = voiceNote;
    let finalMessageType = String(messageType) as 'text' | 'file' | 'voice';

    if (forwardedFromId && typeof forwardedFromId === 'string') {
      const orig = db
        .prepare(`
          SELECT m.*, u.full_name as sender_name
          FROM class_community_messages m
          JOIN users u ON u.id = m.sender_id
          WHERE m.id = ? AND m.is_deleted = 0
        `)
        .get(forwardedFromId.trim()) as
        | {
            id: string;
            group_id: string;
            sender_name: string;
            message_type: 'text' | 'file' | 'voice' | 'poll' | 'system';
            content: string;
            attachment_json: string | null;
            voice_json: string | null;
          }
        | undefined;
      if (!orig || !canUserAccessGroup(req.user!, orig.group_id)) {
        res.status(404).json({ error: 'Original message to forward was not found or is inaccessible.' });
        return;
      }
      validForwardedFromId = orig.id;
      forwardedSenderName = orig.sender_name;
      if (!finalContent) finalContent = orig.content;
      if (orig.message_type === 'file' && orig.attachment_json) {
        finalMessageType = 'file';
        finalAttachment = JSON.parse(orig.attachment_json);
      } else if (orig.message_type === 'voice' && orig.voice_json) {
        finalMessageType = 'voice';
        finalVoiceNote = JSON.parse(orig.voice_json);
      }
    }

    // Validate mentions against approved users
    const safeMentions: Array<{ id: string; fullName: string }> = [];
    if (Array.isArray(mentions) && mentions.length > 0) {
      const seen = new Set<string>();
      for (const rawId of mentions.slice(0, 25)) {
        const uid = typeof rawId === 'string' ? rawId : String((rawId as { id?: string })?.id || '');
        if (!uid || seen.has(uid)) continue;
        const mUser = db
          .prepare('SELECT id, full_name FROM users WHERE id = ? AND COALESCE(is_deleted, 0) = 0')
          .get(uid) as { id: string; full_name: string } | undefined;
        if (mUser) {
          seen.add(mUser.id);
          safeMentions.push({ id: mUser.id, fullName: mUser.full_name });
        }
      }
    }

    const sanitizedAttachment =
      finalMessageType === 'file' && finalAttachment
        ? {
            fileId: String(finalAttachment.fileId).slice(0, 128),
            fileName: String(finalAttachment.fileName).slice(0, 255),
            fileUrl: String(finalAttachment.fileUrl).slice(0, 1000),
            mimeType: String(finalAttachment.mimeType || 'application/octet-stream').slice(0, 120),
            size: Math.max(0, Math.min(20_000_000, Number(finalAttachment.size || 0))),
            category: String(finalAttachment.category || getFileCategory(path.extname(String(finalAttachment.fileName)).toLowerCase())),
          }
        : null;

    const sanitizedVoice =
      finalMessageType === 'voice' && finalVoiceNote
        ? {
            fileId: String(finalVoiceNote.fileId).slice(0, 128),
            fileName: String(finalVoiceNote.fileName || 'voice-note.webm').slice(0, 255),
            fileUrl: String(finalVoiceNote.fileUrl).slice(0, 1000),
            mimeType: String(finalVoiceNote.mimeType || 'audio/webm').slice(0, 120),
            size: Math.max(0, Math.min(20_000_000, Number(finalVoiceNote.size || 0))),
            durationSeconds: Math.max(1, Math.min(600, Math.round(Number(finalVoiceNote.durationSeconds || 1)))),
          }
        : null;

    const linkPreview = finalContent ? extractSafeLinkPreview(finalContent) : null;
    const markImportant = Boolean(isImportant) && (permissions.isSuperAdmin || permissions.isAdmin || permissions.isModerator);

    const msgId = `ccmsg-${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO class_community_messages (
        id, group_id, sender_id, message_type, content, reply_to_id,
        forwarded_from_id, forwarded_from_sender_name, mentions_json,
        attachment_json, voice_json, link_preview_json,
        is_important, is_pinned, is_edited, is_deleted, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?)
    `).run(
      msgId,
      targetGroupId,
      userId,
      finalMessageType,
      finalContent,
      validReplyToId,
      validForwardedFromId,
      forwardedSenderName,
      JSON.stringify(safeMentions),
      sanitizedAttachment ? JSON.stringify(sanitizedAttachment) : null,
      sanitizedVoice ? JSON.stringify(sanitizedVoice) : null,
      linkPreview ? JSON.stringify(linkPreview) : null,
      markImportant ? 1 : 0,
      now,
      now
    );

    // Update sender's own read cursor
    db.prepare(`
      INSERT INTO class_community_read_state (group_id, user_id, last_read_at, last_read_message_id, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(group_id, user_id) DO UPDATE SET
        last_read_at = excluded.last_read_at,
        last_read_message_id = excluded.last_read_message_id,
        updated_at = excluded.updated_at
    `).run(targetGroupId, userId, now, msgId, now);

    const onlineUserIds = deps.getOnlineUserIds();
    const message = getSingleCommunityMessage(msgId, userId, onlineUserIds);

    if (message) {
      deps.broadcastCommunityWs({
        event: 'community:message',
        groupId: targetGroupId,
        message,
      });

      // Async deduplicated notifications respecting user preferences
      void dispatchCommunityMessageNotifications({
        sender: req.user!,
        message,
        mentionIds: safeMentions.map((m) => m.id),
        replySenderId,
        groupId: targetGroupId,
      });
    }

    res.status(201).json({ message });
  });

  async function dispatchCommunityMessageNotifications(params: {
    sender: AuthUser;
    message: NonNullable<ReturnType<typeof getSingleCommunityMessage>>;
    mentionIds: string[];
    replySenderId: string | null;
    groupId?: string;
  }) {
    const targetGroupId = params.groupId === GIRLS_COMMUNITY_GROUP_ID ? GIRLS_COMMUNITY_GROUP_ID : MAIN_COMMUNITY_GROUP_ID;
    const groupInfo = getCommunityGroupRow(targetGroupId);
    const members = getEligibleClassMembers(deps.getOnlineUserIds(), targetGroupId).filter(
      (m) => m.id !== params.sender.id && m.membership_status !== 'removed' && m.community_status !== 'suspended'
    );
    const mentionSet = new Set(params.mentionIds);
    const nowMs = Date.now();

    for (const m of members) {
      const prefs = getNotificationPrefsForUser(m.id);
      if (prefs.muteAll) continue;

      if (mentionSet.has(m.id) && prefs.notifyMentions) {
        await dispatchNotificationToUser({
          userId: m.id,
          type: 'class_community_mention',
          title: `${params.sender.full_name} mentioned you in ${groupInfo.name}`,
          body: params.message.content.slice(0, 140) || `Check the latest message in ${groupInfo.name}.`,
          linkPage: 'class-community',
          linkRefId: params.message.id,
        });
        continue;
      }

      if (params.replySenderId && params.replySenderId === m.id && prefs.notifyReplies) {
        await dispatchNotificationToUser({
          userId: m.id,
          type: 'class_community_reply',
          title: `${params.sender.full_name} replied to your message`,
          body: params.message.content.slice(0, 140) || `New reply in ${groupInfo.name}.`,
          linkPage: 'class-community',
          linkRefId: params.message.id,
        });
        continue;
      }

      if (params.message.messageType === 'file' && prefs.notifyFiles) {
        await dispatchNotificationToUser({
          userId: m.id,
          type: 'class_community',
          title: `File shared in ${groupInfo.name} by ${params.sender.full_name}`,
          body: params.message.attachment?.fileName || 'A new study file was shared.',
          linkPage: 'class-community',
          linkRefId: params.message.id,
        });
        continue;
      }

      // Throttled general message or voice note notification (1 every 120s per user, or immediate if Important)
      if (prefs.notifyMessages) {
        const lastAt = lastGeneralNotifSent.get(m.id) || 0;
        if (params.message.isImportant || nowMs - lastAt > 120_000) {
          lastGeneralNotifSent.set(m.id, nowMs);
          await dispatchNotificationToUser({
            userId: m.id,
            type: 'class_community',
            title: params.message.isImportant
              ? `Important in ${groupInfo.name} (${params.sender.full_name})`
              : `New message in ${groupInfo.name}`,
            body:
              params.message.messageType === 'voice'
                ? `${params.sender.full_name} sent a voice message.`
                : `${params.sender.full_name}: ${params.message.content.slice(0, 110)}`,
            linkPage: 'class-community',
            linkRefId: params.message.id,
          });
        }
      }
    }
  }

  // Edit own message
  app.patch('/api/class-community/messages/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const msg = db
      .prepare('SELECT * FROM class_community_messages WHERE id = ?')
      .get(req.params.id) as
      | { id: string; group_id: string; sender_id: string; message_type: string; is_deleted: number }
      | undefined;

    if (!msg || msg.is_deleted === 1) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }

    const targetGroupId = msg.group_id === GIRLS_COMMUNITY_GROUP_ID ? GIRLS_COMMUNITY_GROUP_ID : MAIN_COMMUNITY_GROUP_ID;
    const permissions = getUserClassCommunityPermissions(req.user!, targetGroupId);
    if (!permissions.canAccess) {
      res.status(403).json({ error: permissions.restrictionReason || 'Access denied.' });
      return;
    }
    if (msg.sender_id !== req.user!.id) {
      res.status(403).json({ error: 'You can only edit your own messages.' });
      return;
    }
    if (msg.message_type === 'poll' || msg.message_type === 'system') {
      res.status(400).json({ error: 'Polls and system messages cannot be edited as text.' });
      return;
    }

    const cleanContent = String(req.body?.content || '').trim().slice(0, 4000);
    if (!cleanContent && msg.message_type === 'text') {
      res.status(400).json({ error: 'Edited message cannot be empty.' });
      return;
    }

    const linkPreview = cleanContent ? extractSafeLinkPreview(cleanContent) : null;
    const now = new Date().toISOString();

    db.prepare(`
      UPDATE class_community_messages
      SET content = ?, link_preview_json = ?, is_edited = 1, edited_at = ?, updated_at = ?
      WHERE id = ?
    `).run(cleanContent, linkPreview ? JSON.stringify(linkPreview) : null, now, now, msg.id);

    const updated = getSingleCommunityMessage(msg.id, req.user!.id, deps.getOnlineUserIds());
    if (updated) {
      deps.broadcastCommunityWs({
        event: 'community:message-updated',
        groupId: targetGroupId,
        message: updated,
      });
    }
    res.json({ message: updated });
  });

  // Delete own message or moderate delete (Super Admin, Admin, or Moderator)
  app.delete('/api/class-community/messages/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const msg = db
      .prepare('SELECT m.*, u.full_name as sender_name, u.role as sender_role FROM class_community_messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?')
      .get(req.params.id) as
      | { id: string; group_id: string; sender_id: string; sender_name: string; sender_role: string; content: string; is_deleted: number }
      | undefined;

    if (!msg) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }

    const targetGroupId = msg.group_id === GIRLS_COMMUNITY_GROUP_ID ? GIRLS_COMMUNITY_GROUP_ID : MAIN_COMMUNITY_GROUP_ID;
    const permissions = getUserClassCommunityPermissions(req.user!, targetGroupId);
    if (!permissions.canAccess) {
      res.status(403).json({ error: permissions.restrictionReason || 'Access denied.' });
      return;
    }

    const isOwner = msg.sender_id === req.user!.id;
    if (!isOwner && !permissions.canModerateMessages) {
      res.status(403).json({ error: 'Only the sender, an administrator, or a group moderator can delete this message.' });
      return;
    }

    if (msg.sender_role === 'super_admin' && !permissions.isSuperAdmin && !isOwner) {
      res.status(403).json({ error: 'Cannot moderate messages posted by the Primary Super Administrator.' });
      return;
    }

    const reason = String(req.body?.reason || '').trim().slice(0, 300);
    const now = new Date().toISOString();
    const deletedLabel = isOwner
      ? 'Deleted by sender'
      : reason || `Removed by ${req.user!.full_name}`;

    db.prepare(`
      UPDATE class_community_messages
      SET is_deleted = 1, is_pinned = 0, deleted_at = ?, deleted_by = ?, deleted_reason = ?, updated_at = ?
      WHERE id = ?
    `).run(now, req.user!.id, deletedLabel, now, msg.id);

    if (!isOwner && (permissions.isSuperAdmin || permissions.isAdmin)) {
      logModerationAudit({
        actor: req.user!,
        actionPerformed: 'delete_community_message',
        targetType: 'community_message',
        targetId: msg.id,
        affectedUserId: msg.sender_id,
        affectedUserName: msg.sender_name,
        reason: deletedLabel,
        metadata: { groupId: targetGroupId, preview: msg.content.slice(0, 120) },
      });
    }

    deps.broadcastCommunityWs({
      event: 'community:message-deleted',
      groupId: targetGroupId,
      messageId: msg.id,
      deletedReason: deletedLabel,
    });
    res.json({ ok: true, messageId: msg.id, deletedReason: deletedLabel });
  });

  // Toggle emoji reaction
  app.post('/api/class-community/messages/:id/react', requireAuth, (req: AuthedRequest, res: Response) => {
    const emoji = String(req.body?.emoji || '').trim();
    if (!emoji || emoji.length > 16 || /[<>]/.test(emoji)) {
      res.status(400).json({ error: 'Valid emoji reaction is required.' });
      return;
    }

    const msg = db
      .prepare('SELECT id, group_id, is_deleted FROM class_community_messages WHERE id = ?')
      .get(req.params.id) as { id: string; group_id: string; is_deleted: number } | undefined;

    if (!msg || msg.is_deleted === 1) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }

    const targetGroupId = msg.group_id === GIRLS_COMMUNITY_GROUP_ID ? GIRLS_COMMUNITY_GROUP_ID : MAIN_COMMUNITY_GROUP_ID;
    const permissions = getUserClassCommunityPermissions(req.user!, targetGroupId);
    if (!permissions.canAccess || !permissions.canReact) {
      res.status(403).json({ error: 'Reactions are currently disabled.' });
      return;
    }

    const existing = db
      .prepare('SELECT 1 FROM class_community_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?')
      .get(msg.id, req.user!.id, emoji);

    if (existing) {
      db.prepare('DELETE FROM class_community_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').run(
        msg.id,
        req.user!.id,
        emoji
      );
    } else {
      db.prepare(
        'INSERT INTO class_community_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)'
      ).run(msg.id, req.user!.id, emoji, new Date().toISOString());
    }

    const updated = getSingleCommunityMessage(msg.id, req.user!.id, deps.getOnlineUserIds());
    if (updated) {
      deps.broadcastCommunityWs({
        event: 'community:message-updated',
        groupId: targetGroupId,
        message: updated,
      });
    }
    res.json({ reactions: updated?.reactions || [] });
  });

  // Pin / Unpin message (Super Admin, Admin, or Moderator)
  app.post('/api/class-community/messages/:id/pin', requireAuth, async (req: AuthedRequest, res: Response) => {
    const msg = db
      .prepare('SELECT id, group_id, content, is_pinned, is_deleted FROM class_community_messages WHERE id = ?')
      .get(req.params.id) as
      | { id: string; group_id: string; content: string; is_pinned: number; is_deleted: number }
      | undefined;

    if (!msg || msg.is_deleted === 1) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }

    const targetGroupId = msg.group_id === GIRLS_COMMUNITY_GROUP_ID ? GIRLS_COMMUNITY_GROUP_ID : MAIN_COMMUNITY_GROUP_ID;
    const permissions = getUserClassCommunityPermissions(req.user!, targetGroupId);
    if (!permissions.canAccess || !permissions.canPinMessages) {
      res.status(403).json({ error: 'Only administrators and group moderators can pin messages.' });
      return;
    }

    const nextPin = msg.is_pinned === 1 ? 0 : 1;
    const now = new Date().toISOString();

    db.prepare(`
      UPDATE class_community_messages
      SET is_pinned = ?, pinned_by = ?, pinned_by_name = ?, pinned_at = ?, updated_at = ?
      WHERE id = ?
    `).run(nextPin, nextPin ? req.user!.id : null, nextPin ? req.user!.full_name : '', nextPin ? now : null, now, msg.id);

    const updated = getSingleCommunityMessage(msg.id, req.user!.id, deps.getOnlineUserIds());
    if (updated) {
      deps.broadcastCommunityWs({
        event: 'community:pin-updated',
        groupId: targetGroupId,
        message: updated,
      });

      if (nextPin === 1) {
        const groupInfo = getCommunityGroupRow(targetGroupId);
        const members = getEligibleClassMembers(deps.getOnlineUserIds(), targetGroupId).filter(
          (m) => m.id !== req.user!.id && m.membership_status !== 'removed'
        );
        for (const m of members) {
          const prefs = getNotificationPrefsForUser(m.id);
          if (!prefs.muteAll && prefs.notifyPins) {
            void dispatchNotificationToUser({
              userId: m.id,
              type: 'class_community_pin',
              title: `Message pinned in ${groupInfo.name}`,
              body: `${req.user!.full_name} pinned: ${msg.content.slice(0, 110) || 'a community message'}`,
              linkPage: 'class-community',
              linkRefId: msg.id,
            });
          }
        }
      }
    }
    res.json({ message: updated });
  });

  // Mark messages read
  app.post('/api/class-community/read', requireAuth, (req: AuthedRequest, res: Response) => {
    const targetGroupId = getResolvedGroupId(req);
    const permissions = getUserClassCommunityPermissions(req.user!, targetGroupId);
    if (!permissions.canAccess) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const lastReadMessageId = typeof req.body?.messageId === 'string' ? req.body.messageId.trim().slice(0, 128) : null;
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO class_community_read_state (group_id, user_id, last_read_at, last_read_message_id, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(group_id, user_id) DO UPDATE SET
        last_read_at = excluded.last_read_at,
        last_read_message_id = COALESCE(excluded.last_read_message_id, class_community_read_state.last_read_message_id),
        updated_at = excluded.updated_at
    `).run(targetGroupId, req.user!.id, now, lastReadMessageId, now);

    deps.broadcastCommunityWs(
      {
        event: 'community:read-receipt',
        groupId: targetGroupId,
        userId: req.user!.id,
        readAt: now,
      },
      req.user!.id
    );
    res.json({ ok: true, readAt: now, groupId: targetGroupId });
  });

  // Create Poll inside Class Community chat
  app.post('/api/class-community/polls', requireAuth, async (req: AuthedRequest, res: Response) => {
    const targetGroupId = getResolvedGroupId(req);
    const permissions = getUserClassCommunityPermissions(req.user!, targetGroupId);
    if (!permissions.canAccess || !permissions.canCreatePolls) {
      res.status(403).json({ error: permissions.restrictionReason || 'Creating polls is currently disabled.' });
      return;
    }

    const {
      question,
      description = '',
      options,
      allowMultiple = false,
      isAnonymous = false,
      allowVoteChange = true,
      closesAt = null,
      isImportant = false,
    } = req.body ?? {};

    const cleanQuestion = String(question || '').trim().slice(0, 300);
    const cleanDesc = String(description || '').trim().slice(0, 800);

    if (!cleanQuestion) {
      res.status(400).json({ error: 'Poll question is required.' });
      return;
    }

    const cleanOptions = Array.isArray(options)
      ? Array.from(new Set(options.map((o) => String(o || '').trim().slice(0, 160)).filter(Boolean)))
      : [];

    if (cleanOptions.length < 2 || cleanOptions.length > 12) {
      res.status(400).json({ error: 'Please provide between 2 and 12 distinct poll options.' });
      return;
    }

    let validClosesAt: string | null = null;
    if (closesAt) {
      const parsed = new Date(String(closesAt));
      if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
        res.status(400).json({ error: 'Poll closing date/time must be in the future.' });
        return;
      }
      validClosesAt = parsed.toISOString();
    }

    const msgId = `ccmsg-${crypto.randomUUID()}`;
    const pollId = `ccpoll-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const markImportant = Boolean(isImportant) && (permissions.isSuperAdmin || permissions.isAdmin || permissions.isModerator);

    db.exec('BEGIN TRANSACTION');
    try {
      db.prepare(`
        INSERT INTO class_community_messages (
          id, group_id, sender_id, message_type, content, is_important, created_at, updated_at
        ) VALUES (?, ?, ?, 'poll', ?, ?, ?, ?)
      `).run(msgId, targetGroupId, req.user!.id, cleanQuestion, markImportant ? 1 : 0, now, now);

      db.prepare(`
        INSERT INTO class_community_polls (
          id, group_id, message_id, created_by, question, description,
          allow_multiple, is_anonymous, allow_vote_change, closes_at, is_closed, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      `).run(
        pollId,
        targetGroupId,
        msgId,
        req.user!.id,
        cleanQuestion,
        cleanDesc,
        allowMultiple ? 1 : 0,
        isAnonymous ? 1 : 0,
        allowVoteChange ? 1 : 0,
        validClosesAt,
        now,
        now
      );

      const insertOpt = db.prepare(
        'INSERT INTO class_community_poll_options (id, poll_id, option_text, sort_order) VALUES (?, ?, ?, ?)'
      );
      cleanOptions.forEach((optText, idx) => {
        insertOpt.run(`opt-${crypto.randomUUID()}`, pollId, optText, idx + 1);
      });

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const message = getSingleCommunityMessage(msgId, req.user!.id, deps.getOnlineUserIds());
    if (message) {
      deps.broadcastCommunityWs({
        event: 'community:message',
        groupId: targetGroupId,
        message,
      });

      const groupInfo = getCommunityGroupRow(targetGroupId);
      const members = getEligibleClassMembers(deps.getOnlineUserIds(), targetGroupId).filter(
        (m) => m.id !== req.user!.id && m.membership_status !== 'removed'
      );
      for (const m of members) {
        const prefs = getNotificationPrefsForUser(m.id);
        if (!prefs.muteAll && prefs.notifyPolls) {
          void dispatchNotificationToUser({
            userId: m.id,
            type: 'class_community_poll',
            title: `New Poll in ${groupInfo.name}`,
            body: `${req.user!.full_name}: ${cleanQuestion}`,
            linkPage: 'class-community',
            linkRefId: msgId,
          });
        }
      }
    }

    res.status(201).json({ message });
  });

  // Vote on a Poll (with duplicate vote & concurrency safety)
  app.post('/api/class-community/polls/:pollId/vote', requireAuth, (req: AuthedRequest, res: Response) => {
    const poll = db
      .prepare('SELECT * FROM class_community_polls WHERE id = ?')
      .get(req.params.pollId) as
      | {
          id: string;
          group_id: string;
          message_id: string;
          allow_multiple: number;
          allow_vote_change: number;
          closes_at: string | null;
          is_closed: number;
        }
      | undefined;

    if (!poll) {
      res.status(404).json({ error: 'Poll not found.' });
      return;
    }

    const targetGroupId = poll.group_id === GIRLS_COMMUNITY_GROUP_ID ? GIRLS_COMMUNITY_GROUP_ID : MAIN_COMMUNITY_GROUP_ID;
    const permissions = getUserClassCommunityPermissions(req.user!, targetGroupId);
    if (!permissions.canAccess || permissions.membershipStatus !== 'active') {
      res.status(403).json({ error: permissions.restrictionReason || 'Voting is restricted for your account.' });
      return;
    }

    const isExpired = Boolean(poll.closes_at && new Date(poll.closes_at).getTime() <= Date.now());
    if (poll.is_closed === 1 || isExpired) {
      res.status(400).json({ error: 'This poll is closed and no longer accepts votes.' });
      return;
    }

    const rawOptionIds = Array.isArray(req.body?.optionIds)
      ? req.body.optionIds
      : req.body?.optionId
        ? [req.body.optionId]
        : [];
    const selectedIds: string[] = Array.from(
      new Set<string>(
        (rawOptionIds as unknown[]).map((x) => String(x || '').trim()).filter(Boolean)
      )
    );

    const validOptions = db
      .prepare('SELECT id FROM class_community_poll_options WHERE poll_id = ?')
      .all(poll.id) as Array<{ id: string }>;
    const validOptionSet = new Set(validOptions.map((o) => o.id));

    for (const id of selectedIds) {
      if (!validOptionSet.has(id)) {
        res.status(400).json({ error: 'Invalid poll option selected.' });
        return;
      }
    }

    if (poll.allow_multiple === 0 && selectedIds.length > 1) {
      res.status(400).json({ error: 'This poll allows selecting only one option.' });
      return;
    }

    const existingVotes = db
      .prepare('SELECT option_id FROM class_community_poll_votes WHERE poll_id = ? AND user_id = ?')
      .all(poll.id, req.user!.id) as Array<{ option_id: string }>;

    if (existingVotes.length > 0 && poll.allow_vote_change === 0) {
      res.status(403).json({ error: 'Vote changing is disabled for this poll.' });
      return;
    }

    if (selectedIds.length === 0 && poll.allow_vote_change === 0) {
      res.status(400).json({ error: 'Please select an option to vote.' });
      return;
    }

    const now = new Date().toISOString();
    db.exec('BEGIN TRANSACTION');
    try {
      db.prepare('DELETE FROM class_community_poll_votes WHERE poll_id = ? AND user_id = ?').run(poll.id, req.user!.id);
      const insertVote = db.prepare(
        'INSERT INTO class_community_poll_votes (poll_id, option_id, user_id, created_at) VALUES (?, ?, ?, ?)'
      );
      for (const optId of selectedIds) {
        insertVote.run(poll.id, optId, req.user!.id, now);
      }
      db.prepare('UPDATE class_community_polls SET updated_at = ? WHERE id = ?').run(now, poll.id);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const updatedMsg = getSingleCommunityMessage(poll.message_id, req.user!.id, deps.getOnlineUserIds());
    if (updatedMsg) {
      deps.broadcastCommunityWs({
        event: 'community:message-updated',
        groupId: targetGroupId,
        message: updatedMsg,
      });
    }
    res.json({ poll: updatedMsg?.poll || formatPollRecord(poll.id, req.user!.id) });
  });

  // Close or reopen poll
  app.patch('/api/class-community/polls/:pollId/close', requireAuth, (req: AuthedRequest, res: Response) => {
    const poll = db
      .prepare('SELECT id, group_id, message_id, created_by, is_closed FROM class_community_polls WHERE id = ?')
      .get(req.params.pollId) as
      | { id: string; group_id: string; message_id: string; created_by: string; is_closed: number }
      | undefined;

    if (!poll) {
      res.status(404).json({ error: 'Poll not found.' });
      return;
    }

    const targetGroupId = poll.group_id === GIRLS_COMMUNITY_GROUP_ID ? GIRLS_COMMUNITY_GROUP_ID : MAIN_COMMUNITY_GROUP_ID;
    const permissions = getUserClassCommunityPermissions(req.user!, targetGroupId);
    if (!permissions.canAccess) {
      res.status(403).json({ error: permissions.restrictionReason || 'Access denied.' });
      return;
    }

    const isCreator = poll.created_by === req.user!.id;
    if (!isCreator && !permissions.canModerateMessages) {
      res.status(403).json({ error: 'Only the poll creator, administrators, or moderators can close this poll.' });
      return;
    }

    const nextClosed = typeof req.body?.isClosed === 'boolean' ? (req.body.isClosed ? 1 : 0) : poll.is_closed === 1 ? 0 : 1;
    const now = new Date().toISOString();

    db.prepare('UPDATE class_community_polls SET is_closed = ?, closed_at = ?, closed_by = ?, updated_at = ? WHERE id = ?').run(
      nextClosed,
      nextClosed ? now : null,
      nextClosed ? req.user!.id : null,
      now,
      poll.id
    );

    const updatedMsg = getSingleCommunityMessage(poll.message_id, req.user!.id, deps.getOnlineUserIds());
    if (updatedMsg) {
      deps.broadcastCommunityWs({
        event: 'community:message-updated',
        groupId: targetGroupId,
        message: updatedMsg,
      });
    }
    res.json({ poll: updatedMsg?.poll });
  });

  // Update Group Settings (Super Admin ONLY)
  app.patch('/api/class-community/settings', requireAuth, (req: AuthedRequest, res: Response) => {
    if (!isVerifiedSuperAdminUser(req.user)) {
      res.status(403).json({ error: 'Only the Primary Super Administrator can edit Class Community group settings.' });
      return;
    }

    const targetGroupId = getResolvedGroupId(req);
    const current = getCommunityGroupRow(targetGroupId);
    const {
      name,
      description,
      avatar_url,
      allow_student_posts,
      allow_file_sharing,
      allow_voice_notes,
      allow_polls,
      allow_reactions,
      require_student_number_to_post,
    } = req.body ?? {};

    const cleanName = typeof name === 'string' && name.trim().length >= 2 ? name.trim().slice(0, 120) : current.name;
    const cleanDesc = typeof description === 'string' ? description.trim().slice(0, 600) : current.description;
    const cleanAvatar =
      typeof avatar_url === 'string' &&
      (avatar_url.startsWith('/assets/') ||
        avatar_url.startsWith('/api/files/') ||
        avatar_url.startsWith('/api/class-community/files/') ||
        /^https:\/\//i.test(avatar_url))
        ? avatar_url.trim().slice(0, 1000)
        : current.avatar_url;

    const now = new Date().toISOString();

    db.prepare(`
      UPDATE class_community_groups
      SET name = ?, description = ?, avatar_url = ?,
          allow_student_posts = ?, allow_file_sharing = ?, allow_voice_notes = ?,
          allow_polls = ?, allow_reactions = ?, require_student_number_to_post = ?,
          updated_by = ?, updated_by_name = ?, updated_at = ?
      WHERE id = ?
    `).run(
      cleanName,
      cleanDesc,
      cleanAvatar,
      typeof allow_student_posts === 'boolean' ? (allow_student_posts ? 1 : 0) : current.allow_student_posts ? 1 : 0,
      typeof allow_file_sharing === 'boolean' ? (allow_file_sharing ? 1 : 0) : current.allow_file_sharing ? 1 : 0,
      typeof allow_voice_notes === 'boolean' ? (allow_voice_notes ? 1 : 0) : current.allow_voice_notes ? 1 : 0,
      typeof allow_polls === 'boolean' ? (allow_polls ? 1 : 0) : current.allow_polls ? 1 : 0,
      typeof allow_reactions === 'boolean' ? (allow_reactions ? 1 : 0) : current.allow_reactions ? 1 : 0,
      typeof require_student_number_to_post === 'boolean'
        ? require_student_number_to_post
          ? 1
          : 0
        : current.require_student_number_to_post
          ? 1
          : 0,
      req.user!.id,
      req.user!.full_name,
      now,
      targetGroupId
    );

    logModerationAudit({
      actor: req.user!,
      actionPerformed: 'update_class_community_settings',
      targetType: 'class_community',
      targetId: targetGroupId,
      reason: 'Updated Class Community group details & permissions',
      metadata: { name: cleanName, groupId: targetGroupId },
    });

    const updated = getCommunityGroupRow(targetGroupId);
    deps.broadcastCommunityWs({
      event: 'community:settings-updated',
      groupId: targetGroupId,
      group: updated,
    });
    res.json({ group: updated });
  });

  // Assign / Remove Group Moderators (Super Admin ONLY)
  app.post('/api/class-community/moderators', requireAuth, (req: AuthedRequest, res: Response) => {
    if (!isVerifiedSuperAdminUser(req.user)) {
      res.status(403).json({ error: 'Only the Primary Super Administrator can assign group moderators.' });
      return;
    }
    const targetGroupId = getResolvedGroupId(req);
    const groupInfo = getCommunityGroupRow(targetGroupId);
    const targetUserId = String(req.body?.userId || '').trim();
    const target = db
      .prepare('SELECT id, full_name, role FROM users WHERE id = ? AND COALESCE(is_deleted, 0) = 0')
      .get(targetUserId) as { id: string; full_name: string; role: string } | undefined;

    if (!target) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }
    if (target.role === 'super_admin') {
      res.status(400).json({ error: 'Super Administrator already has full moderation control.' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(`
      INSERT OR REPLACE INTO class_community_moderators (group_id, user_id, assigned_by, assigned_by_name, assigned_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(targetGroupId, target.id, req.user!.id, req.user!.full_name, now);

    logModerationAudit({
      actor: req.user!,
      actionPerformed: 'assign_community_moderator',
      targetType: 'user',
      targetId: target.id,
      affectedUserId: target.id,
      affectedUserName: target.full_name,
      reason: `Assigned as ${groupInfo.name} Moderator`,
      metadata: { groupId: targetGroupId },
    });

    void dispatchNotificationToUser({
      userId: target.id,
      type: 'class_community',
      title: 'Class Community Moderator Role Assigned',
      body: `${req.user!.full_name} assigned you as a moderator for ${groupInfo.name}.`,
      linkPage: 'class-community',
    });

    deps.broadcastCommunityWs({ event: 'community:moderators-updated', groupId: targetGroupId });
    res.status(201).json({ ok: true });
  });

  app.delete('/api/class-community/moderators/:userId', requireAuth, (req: AuthedRequest, res: Response) => {
    if (!isVerifiedSuperAdminUser(req.user)) {
      res.status(403).json({ error: 'Only the Primary Super Administrator can remove group moderators.' });
      return;
    }
    const targetGroupId = getResolvedGroupId(req);
    const target = db.prepare('SELECT id, full_name FROM users WHERE id = ?').get(req.params.userId) as
      | { id: string; full_name: string }
      | undefined;

    db.prepare('DELETE FROM class_community_moderators WHERE group_id = ? AND user_id = ?').run(
      targetGroupId,
      req.params.userId
    );

    if (target) {
      logModerationAudit({
        actor: req.user!,
        actionPerformed: 'revoke_community_moderator',
        targetType: 'user',
        targetId: target.id,
        affectedUserId: target.id,
        affectedUserName: target.full_name,
        reason: 'Removed Class Community Moderator permissions',
        metadata: { groupId: targetGroupId },
      });
    }

    deps.broadcastCommunityWs({ event: 'community:moderators-updated', groupId: targetGroupId });
    res.json({ ok: true });
  });

  // Member status management (active | muted | removed)
  app.post('/api/class-community/members/:userId/status', requireAuth, (req: AuthedRequest, res: Response) => {
    const targetGroupId = getResolvedGroupId(req);
    const permissions = getUserClassCommunityPermissions(req.user!, targetGroupId);
    if (!permissions.canManageMembers) {
      res.status(403).json({ error: 'Moderation permissions required to manage Class Community members.' });
      return;
    }

    const { status, reason = '' } = req.body ?? {};
    if (!['active', 'muted', 'removed'].includes(String(status))) {
      res.status(400).json({ error: 'Status must be active, muted, or removed.' });
      return;
    }

    const target = db
      .prepare('SELECT id, full_name, role FROM users WHERE id = ? AND COALESCE(is_deleted, 0) = 0')
      .get(req.params.userId) as { id: string; full_name: string; role: string } | undefined;

    if (!target) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }
    if (target.role === 'super_admin') {
      res.status(403).json({ error: 'Cannot restrict or remove the Primary Super Administrator.' });
      return;
    }
    if (target.role === 'admin' && !permissions.isSuperAdmin) {
      res.status(403).json({ error: 'Only the Primary Super Administrator can restrict or remove another administrator.' });
      return;
    }
    if (status === 'removed' && !permissions.isSuperAdmin && !permissions.isAdmin) {
      res.status(403).json({ error: 'Only administrators can remove members from Class Community.' });
      return;
    }

    const cleanReason = String(reason || '').trim().slice(0, 300);
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO class_community_member_status (group_id, user_id, status, reason, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(group_id, user_id) DO UPDATE SET
        status = excluded.status,
        reason = excluded.reason,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
    `).run(targetGroupId, target.id, status, cleanReason, req.user!.id, now);

    if (permissions.isSuperAdmin || permissions.isAdmin) {
      logModerationAudit({
        actor: req.user!,
        actionPerformed: `community_member_${status}`,
        targetType: 'user',
        targetId: target.id,
        affectedUserId: target.id,
        affectedUserName: target.full_name,
        reason: cleanReason || `Class Community membership status changed to ${status}`,
        metadata: { groupId: targetGroupId },
      });
    }

    const groupInfo = getCommunityGroupRow(targetGroupId);
    void dispatchNotificationToUser({
      userId: target.id,
      type: 'class_community',
      title: `Class Community Access Update`,
      body:
        status === 'active'
          ? `Your full participation in ${groupInfo.name} has been restored.`
          : status === 'muted'
            ? `You were muted in ${groupInfo.name}. ${cleanReason}`
            : `You were removed from ${groupInfo.name}. ${cleanReason}`,
      linkPage: status === 'removed' ? 'dashboard' : 'class-community',
    });

    deps.broadcastCommunityWs({ event: 'community:members-updated', groupId: targetGroupId });
    res.json({ ok: true, status });
  });

  // Moderation Audit Logs for Class Community admins/moderators
  app.get('/api/class-community/audit-logs', requireAuth, (req: AuthedRequest, res: Response) => {
    const targetGroupId = getResolvedGroupId(req);
    const permissions = getUserClassCommunityPermissions(req.user!, targetGroupId);
    if (!permissions.canModerateMessages) {
      res.status(403).json({ error: 'Moderator or Administrator privileges required.' });
      return;
    }
    const logs = db
      .prepare(`
        SELECT * FROM moderation_audit_log
        WHERE target_type IN ('community_message', 'community_poll', 'class_community', 'user')
          AND action_performed NOT LIKE 'inspect_%'
        ORDER BY created_at DESC
        LIMIT 80
      `)
      .all();
    res.json({ logs });
  });

  // User Notification Preferences for Class Community
  app.get('/api/class-community/preferences', requireAuth, (req: AuthedRequest, res: Response) => {
    res.json({ preferences: getNotificationPrefsForUser(req.user!.id) });
  });

  app.patch('/api/class-community/preferences', requireAuth, (req: AuthedRequest, res: Response) => {
    const current = getNotificationPrefsForUser(req.user!.id);
    const body = req.body ?? {};
    const next = {
      muteAll: typeof body.muteAll === 'boolean' ? body.muteAll : current.muteAll,
      notifyMessages: typeof body.notifyMessages === 'boolean' ? body.notifyMessages : current.notifyMessages,
      notifyMentions: typeof body.notifyMentions === 'boolean' ? body.notifyMentions : current.notifyMentions,
      notifyReplies: typeof body.notifyReplies === 'boolean' ? body.notifyReplies : current.notifyReplies,
      notifyPolls: typeof body.notifyPolls === 'boolean' ? body.notifyPolls : current.notifyPolls,
      notifyFiles: typeof body.notifyFiles === 'boolean' ? body.notifyFiles : current.notifyFiles,
      notifyPins: typeof body.notifyPins === 'boolean' ? body.notifyPins : current.notifyPins,
    };
    const now = new Date().toISOString();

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
      next.muteAll ? 1 : 0,
      next.notifyMessages ? 1 : 0,
      next.notifyMentions ? 1 : 0,
      next.notifyReplies ? 1 : 0,
      next.notifyPolls ? 1 : 0,
      next.notifyFiles ? 1 : 0,
      next.notifyPins ? 1 : 0,
      now
    );

    res.json({ preferences: next });
  });

  // Super Admin: Get all students and whether they are in Girls Group
  app.get('/api/super-admin/community/girls-group/members', requireAuth, requireSuperAdmin, (_req: AuthedRequest, res: Response) => {
    const students = db.prepare(`
      SELECT id, firebase_uid, full_name, email, student_number, role, avatar_url, class_name
      FROM users WHERE COALESCE(is_deleted, 0) = 0 ORDER BY full_name ASC
    `).all() as Array<Record<string, unknown>>;

    const girlsMembers = new Set(
      (db.prepare('SELECT user_id FROM class_community_group_members WHERE group_id = ?').all(GIRLS_COMMUNITY_GROUP_ID) as Array<{ user_id: string }>).map((r) => r.user_id)
    );

    const result = students.map((s) => ({
      ...s,
      inGirlsGroup: girlsMembers.has(String(s.id)),
    }));

    res.json({ members: result });
  });

  // Super Admin: Add student to Girls Group
  app.post('/api/super-admin/community/girls-group/members/:userId/add', requireAuth, requireSuperAdmin, (req: AuthedRequest, res: Response) => {
    const userId = req.params.userId;
    const userRow = db.prepare('SELECT id, full_name FROM users WHERE id = ?').get(userId);
    if (!userRow) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(`
      INSERT OR IGNORE INTO class_community_group_members (group_id, user_id, added_by, added_at)
      VALUES (?, ?, ?, ?)
    `).run(GIRLS_COMMUNITY_GROUP_ID, userId, req.user!.id, now);

    logAdminAudit({
      adminId: req.user!.id,
      adminName: req.user!.full_name,
      adminRole: req.user!.role as any,
      actionType: 'add_girls_group_member',
      entityType: 'user',
      entityId: userId,
      entityTitle: (userRow as any).full_name,
      details: { groupId: GIRLS_COMMUNITY_GROUP_ID },
    });

    deps.broadcastCommunityWs({ event: 'community:members-updated', groupId: GIRLS_COMMUNITY_GROUP_ID });
    res.json({ ok: true });
  });

  // Super Admin: Remove student from Girls Group
  app.post('/api/super-admin/community/girls-group/members/:userId/remove', requireAuth, requireSuperAdmin, (req: AuthedRequest, res: Response) => {
    const userId = req.params.userId;
    const userRow = db.prepare('SELECT id, full_name FROM users WHERE id = ?').get(userId);
    if (!userRow) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    db.prepare('DELETE FROM class_community_group_members WHERE group_id = ? AND user_id = ?').run(GIRLS_COMMUNITY_GROUP_ID, userId);

    logAdminAudit({
      adminId: req.user!.id,
      adminName: req.user!.full_name,
      adminRole: req.user!.role as any,
      actionType: 'remove_girls_group_member',
      entityType: 'user',
      entityId: userId,
      entityTitle: (userRow as any).full_name,
      details: { groupId: GIRLS_COMMUNITY_GROUP_ID },
    });

    deps.broadcastCommunityWs({ event: 'community:members-updated', groupId: GIRLS_COMMUNITY_GROUP_ID });
    res.json({ ok: true });
  });
}
