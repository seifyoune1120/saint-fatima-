import crypto from 'node:crypto';
import { db } from './db.ts';
import { dispatchNotificationToUser, emitRewardEventToUser } from './notifications.ts';

export type BadgeRarity = 'common' | 'rare' | 'epic' | 'legendary';
export type BadgeCategory =
  | 'milestone'
  | 'homework'
  | 'quiz'
  | 'study'
  | 'community'
  | 'excellence'
  | 'leadership';

export interface BadgeDefinition {
  id: string;
  name: string;
  description: string;
  icon: string;
  category: BadgeCategory;
  rarity: BadgeRarity;
  targetCount: number;
  isCustom?: boolean;
  createdAt?: string;
}

export const BADGE_CATALOG: BadgeDefinition[] = [
  {
    id: 'cohort_pioneer',
    name: 'Class 10 D Pioneer',
    description: 'Joined YEAR 10 – CLASS 10 D at Saint Fatima International School (IGCSE May/June 2027, Egypt).',
    icon: 'Compass',
    category: 'milestone',
    rarity: 'common',
    targetCount: 1,
  },
  {
    id: 'hw_starter',
    name: 'Task Finisher',
    description: 'Completed your first homework assignment on time.',
    icon: 'CheckCircle2',
    category: 'homework',
    rarity: 'common',
    targetCount: 1,
  },
  {
    id: 'hw_scholar',
    name: 'Homework Streak',
    description: 'Completed 3 or more class homework assignments.',
    icon: 'BookOpen',
    category: 'homework',
    rarity: 'rare',
    targetCount: 3,
  },
  {
    id: 'quiz_challenger',
    name: 'Quiz Challenger',
    description: 'Completed your first timed Pop Quiz.',
    icon: 'Zap',
    category: 'quiz',
    rarity: 'common',
    targetCount: 1,
  },
  {
    id: 'quiz_ace',
    name: 'Quiz Ace (90%+)',
    description: 'Scored 90% or higher on a Pop Quiz.',
    icon: 'Star',
    category: 'quiz',
    rarity: 'epic',
    targetCount: 1,
  },
  {
    id: 'quiz_master',
    name: 'Quiz Regular',
    description: 'Completed 3 or more Pop Quizzes across subjects.',
    icon: 'Target',
    category: 'quiz',
    rarity: 'rare',
    targetCount: 3,
  },
  {
    id: 'ai_explorer',
    name: 'AI Study Explorer',
    description: 'Completed 2 or more AI Study Assistant sessions.',
    icon: 'Sparkles',
    category: 'study',
    rarity: 'rare',
    targetCount: 2,
  },
  {
    id: 'study_partner',
    name: 'Study Partner',
    description: 'Joined a study group and participated in peer revision.',
    icon: 'Users',
    category: 'community',
    rarity: 'common',
    targetCount: 1,
  },
  {
    id: 'knowledge_sharer',
    name: 'Resource Contributor',
    description: 'Shared revision notes or a PDF in a study group.',
    icon: 'Share2',
    category: 'community',
    rarity: 'rare',
    targetCount: 1,
  },
  {
    id: 'honor_roll',
    name: 'Year 10 Honor Roll',
    description: 'Earned 150 or more total academic achievement points.',
    icon: 'Crown',
    category: 'milestone',
    rarity: 'legendary',
    targetCount: 150,
  },
];

export function getAllBadgesCatalog(): BadgeDefinition[] {
  const customRows = db
    .prepare(
      `SELECT id, name, description, icon, category, rarity, target_count, created_at
       FROM custom_badges
       WHERE COALESCE(is_deleted, 0) = 0
       ORDER BY created_at DESC`
    )
    .all() as Array<{
    id: string;
    name: string;
    description: string;
    icon: string;
    category: BadgeCategory;
    rarity: BadgeRarity;
    target_count: number;
    created_at: string;
  }>;

  const customBadges: BadgeDefinition[] = customRows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    icon: row.icon || 'Award',
    category: (row.category || 'excellence') as BadgeCategory,
    rarity: (row.rarity || 'rare') as BadgeRarity,
    targetCount: Number(row.target_count || 1),
    isCustom: true,
    createdAt: row.created_at,
  }));

  return [...BADGE_CATALOG, ...customBadges];
}

export function recalculateUserPoints(userId: string): number {
  const row = db
    .prepare('SELECT COALESCE(SUM(points), 0) as total FROM points_ledger WHERE user_id = ?')
    .get(userId) as { total: number };
  const total = Math.max(0, Number(row?.total || 0));
  db.prepare('UPDATE users SET points = ? WHERE id = ?').run(total, userId);
  return total;
}

export function getUserStatsForBadges(userId: string) {
  const hwDone = (
    db.prepare('SELECT COUNT(*) as c FROM homework_completions WHERE user_id = ?').get(userId) as { c: number }
  ).c;
  const quizCompleted = (
    db
      .prepare("SELECT COUNT(DISTINCT quiz_id) as c FROM quiz_attempts WHERE user_id = ? AND status = 'completed'")
      .get(userId) as { c: number }
  ).c;
  const quizAce = (
    db
      .prepare("SELECT COUNT(*) as c FROM quiz_attempts WHERE user_id = ? AND status = 'completed' AND percentage >= 90")
      .get(userId) as { c: number }
  ).c;
  const aiSessions = (
    db.prepare('SELECT COUNT(*) as c FROM ai_conversations WHERE user_id = ?').get(userId) as { c: number }
  ).c;
  const groupsJoined = (
    db.prepare('SELECT COUNT(*) as c FROM study_group_members WHERE user_id = ?').get(userId) as { c: number }
  ).c;
  const filesShared = (
    db.prepare('SELECT COUNT(*) as c FROM study_group_files WHERE uploader_id = ?').get(userId) as { c: number }
  ).c;
  const points =
    (db.prepare('SELECT points FROM users WHERE id = ?').get(userId) as { points: number } | undefined)?.points || 0;

  return {
    hwDone,
    quizCompleted,
    quizAce,
    aiSessions,
    groupsJoined,
    filesShared,
    points,
  };
}

export async function evaluateBadges(
  userId: string,
  options?: { suppressWsReward?: boolean }
): Promise<string[]> {
  const stats = getUserStatsForBadges(userId);
  const existingRows = db.prepare('SELECT badge_id FROM student_badges WHERE user_id = ?').all(userId) as Array<{
    badge_id: string;
  }>;
  const owned = new Set(existingRows.map((r) => r.badge_id));
  const newlyUnlocked: string[] = [];

  const checks: Array<{ id: string; met: boolean }> = [
    { id: 'cohort_pioneer', met: true },
    { id: 'hw_starter', met: stats.hwDone >= 1 },
    { id: 'hw_scholar', met: stats.hwDone >= 3 },
    { id: 'quiz_challenger', met: stats.quizCompleted >= 1 },
    { id: 'quiz_ace', met: stats.quizAce >= 1 },
    { id: 'quiz_master', met: stats.quizCompleted >= 3 },
    { id: 'ai_explorer', met: stats.aiSessions >= 2 },
    { id: 'study_partner', met: stats.groupsJoined >= 1 },
    { id: 'knowledge_sharer', met: stats.filesShared >= 1 },
    { id: 'honor_roll', met: stats.points >= 150 },
  ];

  const now = new Date().toISOString();
  const unlockedDefs: BadgeDefinition[] = [];
  for (const c of checks) {
    if (c.met && !owned.has(c.id)) {
      db.prepare(
        `INSERT OR IGNORE INTO student_badges
         (user_id, badge_id, unlocked_at, awarded_by_id, awarded_by_name, reason_message, is_manual)
         VALUES (?, ?, ?, NULL, 'System', ?, 0)`
      ).run(userId, c.id, now, BADGE_CATALOG.find((b) => b.id === c.id)?.description || '');
      newlyUnlocked.push(c.id);
      const badgeDef = BADGE_CATALOG.find((b) => b.id === c.id);
      if (badgeDef) {
        unlockedDefs.push(badgeDef);
        await dispatchNotificationToUser({
          userId,
          type: 'system',
          title: `Achievement Unlocked: ${badgeDef.name}`,
          body: badgeDef.description,
          linkPage: 'leaderboard',
          linkRefId: badgeDef.id,
        });
      }
    }
  }

  if (!options?.suppressWsReward && unlockedDefs.length > 0) {
    const userPts =
      (db.prepare('SELECT points FROM users WHERE id = ?').get(userId) as { points: number } | undefined)?.points || 0;
    emitRewardEventToUser(userId, {
      type: 'badge',
      pointsDelta: 0,
      newBalance: userPts,
      reason: unlockedDefs[0].description,
      adminName: 'Class 10 D Achievement Engine',
      badges: unlockedDefs.map((b) => ({
        id: b.id,
        name: b.name,
        description: b.description,
        icon: b.icon,
        category: b.category,
        rarity: b.rarity,
        personalMessage: b.description,
      })),
      createdAt: now,
    });
  }

  return newlyUnlocked;
}

export async function awardPoints(params: {
  userId: string;
  actionKey: string;
  points: number;
  reason: string;
  category: 'homework' | 'quiz' | 'study' | 'community' | 'bonus';
}): Promise<{ awarded: boolean; totalPoints: number; newBadges: string[] }> {
  const existing = db
    .prepare('SELECT id FROM points_ledger WHERE user_id = ? AND action_key = ?')
    .get(params.userId, params.actionKey);
  if (existing) {
    const total = recalculateUserPoints(params.userId);
    const newBadges = await evaluateBadges(params.userId);
    return { awarded: false, totalPoints: total, newBadges };
  }

  const now = new Date().toISOString();
  let previousPoints = 0;
  let totalPoints = 0;

  db.exec('BEGIN IMMEDIATE;');
  try {
    const again = db
      .prepare('SELECT id FROM points_ledger WHERE user_id = ? AND action_key = ?')
      .get(params.userId, params.actionKey);
    if (again) {
      db.exec('ROLLBACK;');
      const total = recalculateUserPoints(params.userId);
      const newBadges = await evaluateBadges(params.userId);
      return { awarded: false, totalPoints: total, newBadges };
    }

    const row = db.prepare('SELECT points FROM users WHERE id = ?').get(params.userId) as { points: number } | undefined;
    previousPoints = Math.max(0, Number(row?.points || 0));
    totalPoints = Math.max(0, previousPoints + params.points);

    db.prepare(
      `INSERT INTO points_ledger (
        id, user_id, action_key, points, reason, category,
        previous_points, new_points, admin_id, admin_name, tx_type, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 'System', 'auto', ?)`
    ).run(
      `pts-${crypto.randomUUID()}`,
      params.userId,
      params.actionKey,
      params.points,
      params.reason,
      params.category,
      previousPoints,
      totalPoints,
      now
    );

    totalPoints = recalculateUserPoints(params.userId);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const newBadges = await evaluateBadges(params.userId);
  return { awarded: true, totalPoints, newBadges };
}

export function revokePoints(userId: string, actionKey: string): number {
  db.prepare('DELETE FROM points_ledger WHERE user_id = ? AND action_key = ?').run(userId, actionKey);
  return recalculateUserPoints(userId);
}

export async function applyManualPointsAdjustment(params: {
  targetUserId: string;
  mode: 'add' | 'deduct' | 'set';
  amount: number;
  reason: string;
  adminUser: { id: string; full_name: string };
  idempotencyKey?: string;
}): Promise<{
  duplicatePrevented: boolean;
  previousPoints: number;
  pointsDelta: number;
  newPoints: number;
  newBadges: string[];
  targetFirebaseUid: string | null;
  ledgerId: string | null;
}> {
  const cleanReason = String(params.reason || '').trim().slice(0, 240);
  if (cleanReason.length < 3) {
    throw new Error('Please provide a clear reason (at least 3 characters) for every points adjustment.');
  }

  const amount = Number(params.amount);
  if (!Number.isInteger(amount)) {
    throw new Error('Points amount must be a whole integer.');
  }
  if ((params.mode === 'add' || params.mode === 'deduct') && (amount <= 0 || amount > 10000)) {
    throw new Error('Points adjustment must be between 1 and 10,000.');
  }
  if (params.mode === 'set' && (amount < 0 || amount > 100000)) {
    throw new Error('Custom points balance must be between 0 and 100,000.');
  }

  const idemKey = params.idempotencyKey ? `pts:${params.idempotencyKey.trim().slice(0, 80)}` : '';
  const now = new Date().toISOString();

  let targetName = '';
  let targetStudentNumber: string | null = null;
  let targetFirebaseUid: string | null = null;
  const ledgerId = `pts-${crypto.randomUUID()}`;
  let previousPoints = 0;
  let newPoints = 0;
  let delta = 0;

  db.exec('BEGIN IMMEDIATE;');
  try {
    if (idemKey) {
      const dup = db
        .prepare('SELECT previous_points, points_delta, new_points FROM reward_audit_log WHERE idempotency_key = ?')
        .get(idemKey) as { previous_points: number; points_delta: number; new_points: number } | undefined;
      if (dup) {
        db.exec('ROLLBACK;');
        return {
          duplicatePrevented: true,
          previousPoints: Number(dup.previous_points || 0),
          pointsDelta: Number(dup.points_delta || 0),
          newPoints: Number(dup.new_points || 0),
          newBadges: [],
          targetFirebaseUid: null,
          ledgerId: null,
        };
      }
    }

    const target = db
      .prepare('SELECT id, full_name, firebase_uid, student_number, points FROM users WHERE id = ?')
      .get(params.targetUserId) as
      | { id: string; full_name: string; firebase_uid: string | null; student_number: string | null; points: number }
      | undefined;

    if (!target) {
      db.exec('ROLLBACK;');
      throw new Error('Student not found.');
    }

    targetName = target.full_name;
    targetStudentNumber = target.student_number;
    targetFirebaseUid = target.firebase_uid || null;
    previousPoints = Math.max(0, Number(target.points || 0));

    if (params.mode === 'add') {
      newPoints = previousPoints + amount;
    } else if (params.mode === 'deduct') {
      if (previousPoints === 0) {
        db.exec('ROLLBACK;');
        throw new Error('Student already has 0 points and cannot be deducted further.');
      }
      newPoints = Math.max(0, previousPoints - amount);
    } else {
      newPoints = Math.max(0, amount);
    }

    delta = newPoints - previousPoints;
    if (delta === 0) {
      db.exec('ROLLBACK;');
      throw new Error('Student already has that exact points balance.');
    }

    const txType =
      params.mode === 'add' ? 'manual_add' : params.mode === 'deduct' ? 'manual_deduct' : 'manual_set';
    const auditType =
      params.mode === 'add' ? 'points_add' : params.mode === 'deduct' ? 'points_deduct' : 'points_set';
    const actionKey = idemKey || `manual:${crypto.randomUUID()}`;
    const ledgerPrefix =
      params.mode === 'add'
        ? 'Super Admin Award'
        : params.mode === 'deduct'
          ? 'Super Admin Deduction'
          : 'Super Admin Custom Balance';

    db.prepare(
      `INSERT INTO points_ledger (
        id, user_id, action_key, points, reason, category,
        previous_points, new_points, admin_id, admin_name, tx_type, created_at
      ) VALUES (?, ?, ?, ?, ?, 'bonus', ?, ?, ?, ?, ?, ?)`
    ).run(
      ledgerId,
      params.targetUserId,
      actionKey,
      delta,
      `${ledgerPrefix}: ${cleanReason}`,
      previousPoints,
      newPoints,
      params.adminUser.id,
      params.adminUser.full_name,
      txType,
      now
    );

    db.prepare('UPDATE users SET points = ?, updated_at = ? WHERE id = ?').run(newPoints, now, params.targetUserId);

    db.prepare(
      `INSERT INTO reward_audit_log (
        id, idempotency_key, target_user_id, target_user_name, target_student_number,
        action_type, previous_points, points_delta, new_points,
        reason, admin_id, admin_name, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `audit-${crypto.randomUUID()}`,
      idemKey || null,
      params.targetUserId,
      targetName,
      targetStudentNumber,
      auditType,
      previousPoints,
      delta,
      newPoints,
      cleanReason,
      params.adminUser.id,
      params.adminUser.full_name,
      now
    );

    db.exec('COMMIT;');
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // already rolled back
    }
    throw err;
  }

  const newBadgeIds = await evaluateBadges(params.targetUserId, { suppressWsReward: true });
  const catalog = getAllBadgesCatalog();
  const unlockedBadgesPayload = newBadgeIds
    .map((id) => catalog.find((b) => b.id === id))
    .filter((b): b is BadgeDefinition => Boolean(b))
    .map((b) => ({
      id: b.id,
      name: b.name,
      description: b.description,
      icon: b.icon,
      category: b.category,
      rarity: b.rarity,
      personalMessage: b.description,
    }));

  const sign = delta > 0 ? `+${delta}` : `${delta}`;
  await dispatchNotificationToUser({
    userId: params.targetUserId,
    type: 'system',
    title: delta > 0 ? `Awarded ${sign} Achievement Points!` : `Points Balance Updated (${sign} pts)`,
    body: `${params.adminUser.full_name}: ${cleanReason} (New balance: ${newPoints} pts)`,
    linkPage: 'leaderboard',
  });

  emitRewardEventToUser(params.targetUserId, {
    type: unlockedBadgesPayload.length > 0 && delta > 0 ? 'both' : delta > 0 ? 'points' : 'sync',
    pointsDelta: delta,
    previousBalance: previousPoints,
    newBalance: newPoints,
    reason: cleanReason,
    adminName: params.adminUser.full_name,
    badges: unlockedBadgesPayload,
    createdAt: now,
  });

  return {
    duplicatePrevented: false,
    previousPoints,
    pointsDelta: delta,
    newPoints,
    newBadges: newBadgeIds,
    targetFirebaseUid,
    ledgerId,
  };
}

export async function awardManualBadges(params: {
  targetUserId: string;
  badgeIds: string[];
  personalMessage: string;
  adminUser: { id: string; full_name: string };
  idempotencyKey?: string;
}): Promise<{
  duplicatePrevented: boolean;
  awardedBadges: BadgeDefinition[];
  targetFirebaseUid: string | null;
}> {
  const uniqueIds = Array.from(new Set((params.badgeIds || []).map((id) => String(id).trim()).filter(Boolean)));
  if (uniqueIds.length === 0) {
    throw new Error('Select at least one badge to award.');
  }

  const catalog = getAllBadgesCatalog();
  const badgesToAward = uniqueIds
    .map((id) => catalog.find((b) => b.id === id))
    .filter((b): b is BadgeDefinition => Boolean(b));

  if (badgesToAward.length !== uniqueIds.length) {
    throw new Error('One or more selected badges do not exist.');
  }

  const cleanMessage =
    String(params.personalMessage || '').trim().slice(0, 260) ||
    'Awarded by Super Administrator for outstanding Year 10 – Class 10 D achievement.';
  const idemBase = params.idempotencyKey ? `bdg:${params.idempotencyKey.trim().slice(0, 70)}` : '';
  const now = new Date().toISOString();

  let targetName = '';
  let targetStudentNumber: string | null = null;
  let targetFirebaseUid: string | null = null;
  let currentPoints = 0;

  db.exec('BEGIN IMMEDIATE;');
  try {
    if (idemBase) {
      const dup = db
        .prepare('SELECT id FROM reward_audit_log WHERE idempotency_key = ?')
        .get(`${idemBase}:0`);
      if (dup) {
        db.exec('ROLLBACK;');
        return { duplicatePrevented: true, awardedBadges: [], targetFirebaseUid: null };
      }
    }

    const target = db
      .prepare('SELECT id, full_name, firebase_uid, student_number, points FROM users WHERE id = ?')
      .get(params.targetUserId) as
      | { id: string; full_name: string; firebase_uid: string | null; student_number: string | null; points: number }
      | undefined;

    if (!target) {
      db.exec('ROLLBACK;');
      throw new Error('Student not found.');
    }

    targetName = target.full_name;
    targetStudentNumber = target.student_number;
    targetFirebaseUid = target.firebase_uid || null;
    currentPoints = Math.max(0, Number(target.points || 0));

    badgesToAward.forEach((badge, idx) => {
      db.prepare(
        `INSERT INTO student_badges (
          user_id, badge_id, unlocked_at, awarded_by_id, awarded_by_name, reason_message, is_manual
        ) VALUES (?, ?, ?, ?, ?, ?, 1)
        ON CONFLICT(user_id, badge_id) DO UPDATE SET
          awarded_by_id = excluded.awarded_by_id,
          awarded_by_name = excluded.awarded_by_name,
          reason_message = excluded.reason_message,
          is_manual = 1,
          unlocked_at = excluded.unlocked_at`
      ).run(
        params.targetUserId,
        badge.id,
        now,
        params.adminUser.id,
        params.adminUser.full_name,
        cleanMessage
      );

      db.prepare(
        `INSERT INTO reward_audit_log (
          id, idempotency_key, target_user_id, target_user_name, target_student_number,
          action_type, previous_points, points_delta, new_points,
          badge_id, badge_name, badge_rarity, reason, admin_id, admin_name, created_at
        ) VALUES (?, ?, ?, ?, ?, 'badge_award', ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `audit-${crypto.randomUUID()}`,
        idemBase ? `${idemBase}:${idx}` : null,
        params.targetUserId,
        targetName,
        targetStudentNumber,
        currentPoints,
        currentPoints,
        badge.id,
        badge.name,
        badge.rarity,
        cleanMessage,
        params.adminUser.id,
        params.adminUser.full_name,
        now
      );
    });

    db.exec('COMMIT;');
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // already rolled back
    }
    throw err;
  }

  const badgeNames = badgesToAward.map((b) => b.name).join(', ');
  await dispatchNotificationToUser({
    userId: params.targetUserId,
    type: 'system',
    title:
      badgesToAward.length === 1
        ? `Badge Awarded: ${badgesToAward[0].name}`
        : `${badgesToAward.length} Badges Awarded!`,
    body: `${params.adminUser.full_name} awarded ${badgeNames}: ${cleanMessage}`,
    linkPage: 'leaderboard',
    linkRefId: badgesToAward[0].id,
  });

  emitRewardEventToUser(params.targetUserId, {
    type: 'badge',
    pointsDelta: 0,
    previousBalance: currentPoints,
    newBalance: currentPoints,
    reason: cleanMessage,
    adminName: params.adminUser.full_name,
    badges: badgesToAward.map((b) => ({
      id: b.id,
      name: b.name,
      description: b.description,
      icon: b.icon,
      category: b.category,
      rarity: b.rarity,
      personalMessage: cleanMessage,
    })),
    createdAt: now,
  });

  return { duplicatePrevented: false, awardedBadges: badgesToAward, targetFirebaseUid };
}

export async function revokeStudentBadge(params: {
  targetUserId: string;
  badgeId: string;
  reason?: string;
  adminUser: { id: string; full_name: string };
}): Promise<{ targetFirebaseUid: string | null }> {
  const target = db
    .prepare('SELECT id, full_name, firebase_uid, student_number, points FROM users WHERE id = ?')
    .get(params.targetUserId) as
    | { id: string; full_name: string; firebase_uid: string | null; student_number: string | null; points: number }
    | undefined;
  if (!target) {
    throw new Error('Student not found.');
  }

  const existing = db
    .prepare('SELECT badge_id FROM student_badges WHERE user_id = ? AND badge_id = ?')
    .get(params.targetUserId, params.badgeId);
  if (!existing) {
    throw new Error('Student does not currently hold this badge.');
  }

  const catalog = getAllBadgesCatalog();
  const badge = catalog.find((b) => b.id === params.badgeId);
  const cleanReason = String(params.reason || '').trim().slice(0, 200) || 'Removed by Super Administrator';
  const now = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare('DELETE FROM student_badges WHERE user_id = ? AND badge_id = ?').run(
      params.targetUserId,
      params.badgeId
    );
    db.prepare(
      `INSERT INTO reward_audit_log (
        id, idempotency_key, target_user_id, target_user_name, target_student_number,
        action_type, previous_points, points_delta, new_points,
        badge_id, badge_name, badge_rarity, reason, admin_id, admin_name, created_at
      ) VALUES (?, NULL, ?, ?, ?, 'badge_remove', ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `audit-${crypto.randomUUID()}`,
      params.targetUserId,
      target.full_name,
      target.student_number,
      Number(target.points || 0),
      Number(target.points || 0),
      params.badgeId,
      badge?.name || params.badgeId,
      badge?.rarity || 'common',
      cleanReason,
      params.adminUser.id,
      params.adminUser.full_name,
      now
    );
    db.exec('COMMIT;');
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore
    }
    throw err;
  }

  emitRewardEventToUser(params.targetUserId, {
    type: 'sync',
    pointsDelta: 0,
    previousBalance: Number(target.points || 0),
    newBalance: Number(target.points || 0),
    reason: cleanReason,
    adminName: params.adminUser.full_name,
    badges: [],
    createdAt: now,
  });

  return { targetFirebaseUid: target.firebase_uid || null };
}

export async function resetStudentPointsPermanent(params: {
  targetUserId: string;
  reason?: string;
  adminUser: { id: string; full_name: string };
}): Promise<{ targetFirebaseUid: string | null; ledgerId: string | null; previousPoints: number }> {
  const target = db
    .prepare('SELECT id, full_name, firebase_uid, student_number, points FROM users WHERE id = ?')
    .get(params.targetUserId) as
    | { id: string; full_name: string; firebase_uid: string | null; student_number: string | null; points: number }
    | undefined;
  if (!target) {
    throw new Error('Student not found.');
  }

  const previousPoints = Math.max(0, Number(target.points || 0));
  const delta = -previousPoints;
  const cleanReason = String(params.reason || '').trim().slice(0, 200) || 'Points balance reset to 0 by Super Administrator';
  const now = new Date().toISOString();
  const ledgerId = delta !== 0 ? `pts-${crypto.randomUUID()}` : null;

  db.exec('BEGIN IMMEDIATE;');
  try {
    if (delta !== 0 && ledgerId) {
      db.prepare(
        `INSERT INTO points_ledger (
          id, user_id, action_key, points, reason, category,
          previous_points, new_points, admin_id, admin_name, tx_type, created_at
        ) VALUES (?, ?, ?, ?, ?, 'bonus', ?, 0, ?, ?, 'reset', ?)`
      ).run(
        ledgerId,
        params.targetUserId,
        `reset:${crypto.randomUUID()}`,
        delta,
        `Balance Reset: ${cleanReason}`,
        previousPoints,
        params.adminUser.id,
        params.adminUser.full_name,
        now
      );
    }

    db.prepare('UPDATE users SET points = 0, updated_at = ? WHERE id = ?').run(now, params.targetUserId);

    db.prepare(
      `INSERT INTO reward_audit_log (
        id, idempotency_key, target_user_id, target_user_name, target_student_number,
        action_type, previous_points, points_delta, new_points,
        reason, admin_id, admin_name, created_at
      ) VALUES (?, NULL, ?, ?, ?, 'points_reset', ?, ?, 0, ?, ?, ?, ?)`
    ).run(
      `audit-${crypto.randomUUID()}`,
      params.targetUserId,
      target.full_name,
      target.student_number,
      previousPoints,
      delta,
      cleanReason,
      params.adminUser.id,
      params.adminUser.full_name,
      now
    );

    db.exec('COMMIT;');
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore
    }
    throw err;
  }

  await dispatchNotificationToUser({
    userId: params.targetUserId,
    type: 'system',
    title: 'Achievement Points Balance Reset',
    body: `${params.adminUser.full_name}: ${cleanReason}`,
    linkPage: 'leaderboard',
  });

  emitRewardEventToUser(params.targetUserId, {
    type: 'sync',
    pointsDelta: delta,
    previousBalance: previousPoints,
    newBalance: 0,
    reason: cleanReason,
    adminName: params.adminUser.full_name,
    badges: [],
    createdAt: now,
  });

  return {
    targetFirebaseUid: target.firebase_uid || null,
    ledgerId,
    previousPoints,
  };
}
