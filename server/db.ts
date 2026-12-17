import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'igcse_hub.sqlite');
export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
`);

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT,
      google_sub TEXT,
      firebase_uid TEXT UNIQUE,
      date_of_birth TEXT NOT NULL,
      age INTEGER NOT NULL,
      phone TEXT NOT NULL,
      class_name TEXT NOT NULL,
      student_number TEXT UNIQUE,
      avatar_url TEXT NOT NULL DEFAULT '',
      about_me TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'admin', 'super_admin')),
      birthday_visibility TEXT NOT NULL DEFAULT 'month_day_only' CHECK (birthday_visibility IN ('month_day_only', 'full_day', 'hidden')),
      theme_preference TEXT NOT NULL DEFAULT 'light' CHECK (theme_preference IN ('light', 'dark')),
      email_notifications INTEGER NOT NULL DEFAULT 1,
      whatsapp_notifications INTEGER NOT NULL DEFAULT 0,
      whatsapp_consent INTEGER NOT NULL DEFAULT 0,
      points INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS class_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_by TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS points_ledger (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      action_key TEXT NOT NULL,
      points INTEGER NOT NULL,
      reason TEXT NOT NULL,
      category TEXT NOT NULL CHECK (category IN ('homework', 'quiz', 'study', 'community', 'bonus')),
      created_at TEXT NOT NULL,
      UNIQUE(user_id, action_key),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS student_badges (
      user_id TEXT NOT NULL,
      badge_id TEXT NOT NULL,
      unlocked_at TEXT NOT NULL,
      PRIMARY KEY (user_id, badge_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS subjects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      board TEXT NOT NULL,
      code TEXT NOT NULL,
      accent_color TEXT NOT NULL,
      description TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS lessons (
      id TEXT PRIMARY KEY,
      subject_id TEXT NOT NULL,
      unit TEXT NOT NULL,
      topic TEXT NOT NULL,
      chapter TEXT NOT NULL,
      title TEXT NOT NULL,
      material_type TEXT NOT NULL DEFAULT 'lesson' CHECK (material_type IN ('lesson', 'worksheet', 'past_paper', 'revision_guide', 'pdf')),
      summary TEXT NOT NULL DEFAULT '',
      written_explanation TEXT NOT NULL DEFAULT '',
      step_by_step TEXT NOT NULL DEFAULT '',
      worked_examples TEXT NOT NULL DEFAULT '',
      definitions TEXT NOT NULL DEFAULT '',
      revision_notes TEXT NOT NULL DEFAULT '',
      exam_questions TEXT NOT NULL DEFAULT '',
      attachment_name TEXT NOT NULL DEFAULT '',
      attachment_url TEXT NOT NULL DEFAULT '',
      attachment_mime TEXT NOT NULL DEFAULT '',
      extracted_text TEXT NOT NULL DEFAULT '',
      created_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS homework (
      id TEXT PRIMARY KEY,
      subject_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      instructions TEXT NOT NULL,
      attachment_name TEXT NOT NULL DEFAULT '',
      attachment_url TEXT NOT NULL DEFAULT '',
      date_published TEXT NOT NULL,
      deadline_date TEXT NOT NULL,
      deadline_time TEXT NOT NULL,
      created_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS homework_completions (
      homework_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      completed_at TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (homework_id, user_id),
      FOREIGN KEY (homework_id) REFERENCES homework(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS quizzes (
      id TEXT PRIMARY KEY,
      subject_id TEXT NOT NULL,
      topic TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      duration_minutes INTEGER NOT NULL DEFAULT 15,
      status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'scheduled')),
      scheduled_at TEXT NOT NULL DEFAULT '',
      points_reward INTEGER NOT NULL DEFAULT 40,
      created_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS quiz_questions (
      id TEXT PRIMARY KEY,
      quiz_id TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 1,
      question_type TEXT NOT NULL CHECK (question_type IN ('mcq', 'true_false', 'short_answer')),
      prompt TEXT NOT NULL,
      options_json TEXT NOT NULL DEFAULT '[]',
      correct_answer TEXT NOT NULL,
      explanation TEXT NOT NULL DEFAULT '',
      marks INTEGER NOT NULL DEFAULT 1,
      FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS quiz_attempts (
      id TEXT PRIMARY KEY,
      quiz_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      started_at TEXT NOT NULL,
      submitted_at TEXT,
      answers_json TEXT NOT NULL DEFAULT '{}',
      grading_json TEXT NOT NULL DEFAULT '[]',
      score INTEGER NOT NULL DEFAULT 0,
      max_score INTEGER NOT NULL DEFAULT 0,
      percentage INTEGER NOT NULL DEFAULT 0,
      points_awarded INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed')),
      FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS exams (
      id TEXT PRIMARY KEY,
      subject_id TEXT NOT NULL,
      title TEXT NOT NULL,
      exam_type TEXT NOT NULL,
      exam_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL,
      room TEXT NOT NULL,
      syllabus_topics TEXT NOT NULL,
      board_paper_code TEXT NOT NULL DEFAULT '',
      created_by TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS announcements (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      category TEXT NOT NULL CHECK (category IN ('important', 'homework', 'exam', 'timetable', 'event', 'birthday', 'study_group')),
      pinned INTEGER NOT NULL DEFAULT 0,
      author_id TEXT,
      author_name TEXT NOT NULL DEFAULT 'Class Administration',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS timetable_slots (
      id TEXT PRIMARY KEY,
      day_of_week TEXT NOT NULL CHECK (day_of_week IN ('Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday')),
      period_number INTEGER NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      subject_id TEXT,
      label TEXT NOT NULL,
      room TEXT NOT NULL DEFAULT '',
      teacher_name TEXT NOT NULL DEFAULT '',
      slot_type TEXT NOT NULL DEFAULT 'lesson' CHECK (slot_type IN ('lesson', 'lab', 'break', 'revision'))
    );

    CREATE TABLE IF NOT EXISTS calendar_events (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      event_date TEXT NOT NULL,
      event_time TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL CHECK (category IN ('school_event', 'class_activity', 'important_date')),
      location TEXT NOT NULL DEFAULT '',
      created_by TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS study_groups (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      subject_id TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS study_group_members (
      group_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
      joined_at TEXT NOT NULL,
      PRIMARY KEY (group_id, user_id),
      FOREIGN KEY (group_id) REFERENCES study_groups(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS study_group_messages (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      content TEXT NOT NULL,
      attachment_name TEXT NOT NULL DEFAULT '',
      attachment_url TEXT NOT NULL DEFAULT '',
      is_announcement INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (group_id) REFERENCES study_groups(id) ON DELETE CASCADE,
      FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS study_group_files (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL,
      uploader_id TEXT NOT NULL,
      title TEXT NOT NULL,
      file_name TEXT NOT NULL,
      file_url TEXT NOT NULL,
      file_type TEXT NOT NULL,
      file_size INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (group_id) REFERENCES study_groups(id) ON DELETE CASCADE,
      FOREIGN KEY (uploader_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS moderation_reports (
      id TEXT PRIMARY KEY,
      reporter_id TEXT NOT NULL,
      target_type TEXT NOT NULL CHECK (target_type IN ('message', 'file', 'user', 'group')),
      target_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
      reviewed_by TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_blocks (
      blocker_id TEXT NOT NULL,
      blocked_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (blocker_id, blocked_id),
      FOREIGN KEY (blocker_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS birthday_wishes (
      id TEXT PRIMARY KEY,
      recipient_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      message TEXT NOT NULL,
      wish_year INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (recipient_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      link_page TEXT NOT NULL DEFAULT 'dashboard',
      link_ref_id TEXT NOT NULL DEFAULT '',
      is_read INTEGER NOT NULL DEFAULT 0,
      channel_email_status TEXT NOT NULL DEFAULT 'none',
      channel_whatsapp_status TEXT NOT NULL DEFAULT 'none',
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS scheduler_runs (
      job_key TEXT PRIMARY KEY,
      ran_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_conversations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      subject_id TEXT NOT NULL DEFAULT 'all',
      title TEXT NOT NULL,
      messages_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS custom_badges (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      icon TEXT NOT NULL DEFAULT 'Award',
      category TEXT NOT NULL DEFAULT 'excellence',
      rarity TEXT NOT NULL DEFAULT 'rare' CHECK (rarity IN ('common', 'rare', 'epic', 'legendary')),
      target_count INTEGER NOT NULL DEFAULT 1,
      created_by_id TEXT,
      created_by_name TEXT NOT NULL DEFAULT 'Super Administrator',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reward_audit_log (
      id TEXT PRIMARY KEY,
      idempotency_key TEXT UNIQUE,
      target_user_id TEXT NOT NULL,
      target_user_name TEXT NOT NULL,
      target_student_number TEXT,
      action_type TEXT NOT NULL CHECK (action_type IN ('points_add', 'points_deduct', 'points_set', 'points_reset', 'badge_award', 'badge_remove', 'badge_create')),
      previous_points INTEGER,
      points_delta INTEGER,
      new_points INTEGER,
      badge_id TEXT,
      badge_name TEXT,
      badge_rarity TEXT,
      reason TEXT NOT NULL,
      admin_id TEXT NOT NULL,
      admin_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS webauthn_challenges (
      id TEXT PRIMARY KEY,
      challenge TEXT NOT NULL UNIQUE,
      user_id TEXT,
      flow TEXT NOT NULL CHECK (flow IN ('register', 'authenticate')),
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS webauthn_credentials (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      credential_id TEXT NOT NULL UNIQUE,
      public_key_pem TEXT NOT NULL,
      alg INTEGER NOT NULL,
      counter INTEGER NOT NULL DEFAULT 0,
      transports_json TEXT NOT NULL DEFAULT '[]',
      device_name TEXT NOT NULL DEFAULT 'Device Passkey',
      created_at TEXT NOT NULL,
      last_used_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  // Safe schema upgrades for existing databases
  const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string; notnull: number }>;
  if (!userCols.some((c) => c.name === 'points')) {
    db.exec('ALTER TABLE users ADD COLUMN points INTEGER NOT NULL DEFAULT 0;');
  }
  const hasFirebaseUid = userCols.some((c) => c.name === 'firebase_uid');
  const studentNumCol = userCols.find((c) => c.name === 'student_number');
  const usersTableSql =
    (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").get() as { sql?: string } | undefined)
      ?.sql || '';
  const needsUsersRebuild =
    (studentNumCol && studentNumCol.notnull === 1) ||
    !usersTableSql.includes("'super_admin'") ||
    !hasFirebaseUid;

  if (needsUsersRebuild) {
    const firebaseUidSelect = hasFirebaseUid ? 'firebase_uid' : 'NULL';
    db.exec(`
      PRAGMA foreign_keys = OFF;
      BEGIN TRANSACTION;
      CREATE TABLE users_new (
        id TEXT PRIMARY KEY,
        full_name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT,
        google_sub TEXT,
        firebase_uid TEXT UNIQUE,
        date_of_birth TEXT NOT NULL,
        age INTEGER NOT NULL,
        phone TEXT NOT NULL,
        class_name TEXT NOT NULL,
        student_number TEXT UNIQUE,
        avatar_url TEXT NOT NULL DEFAULT '',
        about_me TEXT NOT NULL DEFAULT '',
        role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'admin', 'super_admin')),
        birthday_visibility TEXT NOT NULL DEFAULT 'month_day_only' CHECK (birthday_visibility IN ('month_day_only', 'full_day', 'hidden')),
        theme_preference TEXT NOT NULL DEFAULT 'light' CHECK (theme_preference IN ('light', 'dark')),
        email_notifications INTEGER NOT NULL DEFAULT 1,
        whatsapp_notifications INTEGER NOT NULL DEFAULT 0,
        whatsapp_consent INTEGER NOT NULL DEFAULT 0,
        points INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO users_new (
        id, full_name, email, password_hash, google_sub, firebase_uid, date_of_birth, age, phone,
        class_name, student_number, avatar_url, about_me, role, birthday_visibility,
        theme_preference, email_notifications, whatsapp_notifications, whatsapp_consent,
        points, created_at, updated_at
      )
      SELECT
        id, full_name, email, password_hash, google_sub, ${firebaseUidSelect}, date_of_birth, age, phone,
        class_name,
        CASE WHEN TRIM(COALESCE(student_number, '')) = '' OR student_number = 'Pending Student Number' THEN NULL ELSE TRIM(student_number) END,
        avatar_url, about_me, role, birthday_visibility,
        theme_preference, email_notifications, whatsapp_notifications, whatsapp_consent,
        points, created_at, updated_at
      FROM users;
      DROP TABLE users;
      ALTER TABLE users_new RENAME TO users;
      COMMIT;
      PRAGMA foreign_keys = ON;
    `);
  }

  // Safe schema upgrades for points_ledger audit columns
  const ledgerCols = db.prepare('PRAGMA table_info(points_ledger)').all() as Array<{ name: string }>;
  if (!ledgerCols.some((c) => c.name === 'previous_points')) {
    db.exec('ALTER TABLE points_ledger ADD COLUMN previous_points INTEGER;');
  }
  if (!ledgerCols.some((c) => c.name === 'new_points')) {
    db.exec('ALTER TABLE points_ledger ADD COLUMN new_points INTEGER;');
  }
  if (!ledgerCols.some((c) => c.name === 'admin_id')) {
    db.exec('ALTER TABLE points_ledger ADD COLUMN admin_id TEXT;');
  }
  if (!ledgerCols.some((c) => c.name === 'admin_name')) {
    db.exec("ALTER TABLE points_ledger ADD COLUMN admin_name TEXT NOT NULL DEFAULT 'System';");
  }
  if (!ledgerCols.some((c) => c.name === 'tx_type')) {
    db.exec("ALTER TABLE points_ledger ADD COLUMN tx_type TEXT NOT NULL DEFAULT 'auto';");
  }

  // Safe schema upgrades for student_badges metadata
  const sbCols = db.prepare('PRAGMA table_info(student_badges)').all() as Array<{ name: string }>;
  if (!sbCols.some((c) => c.name === 'awarded_by_id')) {
    db.exec('ALTER TABLE student_badges ADD COLUMN awarded_by_id TEXT;');
  }
  if (!sbCols.some((c) => c.name === 'awarded_by_name')) {
    db.exec("ALTER TABLE student_badges ADD COLUMN awarded_by_name TEXT NOT NULL DEFAULT 'System';");
  }
  if (!sbCols.some((c) => c.name === 'reason_message')) {
    db.exec("ALTER TABLE student_badges ADD COLUMN reason_message TEXT NOT NULL DEFAULT '';");
  }
  if (!sbCols.some((c) => c.name === 'is_manual')) {
    db.exec('ALTER TABLE student_badges ADD COLUMN is_manual INTEGER NOT NULL DEFAULT 0;');
  }

  // Safe schema upgrades for user community moderation status
  const updatedUserCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  if (!updatedUserCols.some((c) => c.name === 'community_status')) {
    db.exec("ALTER TABLE users ADD COLUMN community_status TEXT NOT NULL DEFAULT 'active';");
  }
  if (!updatedUserCols.some((c) => c.name === 'community_restricted_until')) {
    db.exec('ALTER TABLE users ADD COLUMN community_restricted_until TEXT;');
  }
  if (!updatedUserCols.some((c) => c.name === 'community_restriction_reason')) {
    db.exec("ALTER TABLE users ADD COLUMN community_restriction_reason TEXT NOT NULL DEFAULT '';");
  }
  if (!updatedUserCols.some((c) => c.name === 'messaging_blocked')) {
    db.exec('ALTER TABLE users ADD COLUMN messaging_blocked INTEGER NOT NULL DEFAULT 0;');
  }
  if (!updatedUserCols.some((c) => c.name === 'moderation_warnings')) {
    db.exec('ALTER TABLE users ADD COLUMN moderation_warnings INTEGER NOT NULL DEFAULT 0;');
  }
  if (!updatedUserCols.some((c) => c.name === 'birthday_celebrated_year')) {
    db.exec('ALTER TABLE users ADD COLUMN birthday_celebrated_year INTEGER DEFAULT NULL;');
  }
  if (!updatedUserCols.some((c) => c.name === 'apple_sub')) {
    db.exec('ALTER TABLE users ADD COLUMN apple_sub TEXT;');
  }
  db.exec("UPDATE users SET apple_sub = NULL WHERE apple_sub = '';");
  db.exec("UPDATE users SET google_sub = NULL WHERE google_sub = '';");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_apple_sub ON users(apple_sub) WHERE apple_sub IS NOT NULL AND apple_sub != '';");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub) WHERE google_sub IS NOT NULL AND google_sub != '';");

  // Soft-delete & archive support for study groups, messages, and files (enables Super Admin restore)
  const sgCols = db.prepare('PRAGMA table_info(study_groups)').all() as Array<{ name: string }>;
  if (!sgCols.some((c) => c.name === 'is_archived')) {
    db.exec('ALTER TABLE study_groups ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0;');
  }
  if (!sgCols.some((c) => c.name === 'archived_at')) {
    db.exec('ALTER TABLE study_groups ADD COLUMN archived_at TEXT;');
  }
  if (!sgCols.some((c) => c.name === 'archived_by')) {
    db.exec('ALTER TABLE study_groups ADD COLUMN archived_by TEXT;');
  }
  if (!sgCols.some((c) => c.name === 'archived_reason')) {
    db.exec("ALTER TABLE study_groups ADD COLUMN archived_reason TEXT NOT NULL DEFAULT '';");
  }

  const sgmCols = db.prepare('PRAGMA table_info(study_group_messages)').all() as Array<{ name: string }>;
  if (!sgmCols.some((c) => c.name === 'is_deleted')) {
    db.exec('ALTER TABLE study_group_messages ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0;');
  }
  if (!sgmCols.some((c) => c.name === 'deleted_at')) {
    db.exec('ALTER TABLE study_group_messages ADD COLUMN deleted_at TEXT;');
  }
  if (!sgmCols.some((c) => c.name === 'deleted_by')) {
    db.exec('ALTER TABLE study_group_messages ADD COLUMN deleted_by TEXT;');
  }
  if (!sgmCols.some((c) => c.name === 'deleted_reason')) {
    db.exec("ALTER TABLE study_group_messages ADD COLUMN deleted_reason TEXT NOT NULL DEFAULT '';");
  }

  const sgfCols = db.prepare('PRAGMA table_info(study_group_files)').all() as Array<{ name: string }>;
  if (!sgfCols.some((c) => c.name === 'is_deleted')) {
    db.exec('ALTER TABLE study_group_files ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0;');
  }
  if (!sgfCols.some((c) => c.name === 'deleted_at')) {
    db.exec('ALTER TABLE study_group_files ADD COLUMN deleted_at TEXT;');
  }
  if (!sgfCols.some((c) => c.name === 'deleted_by')) {
    db.exec('ALTER TABLE study_group_files ADD COLUMN deleted_by TEXT;');
  }
  if (!sgfCols.some((c) => c.name === 'deleted_reason')) {
    db.exec("ALTER TABLE study_group_files ADD COLUMN deleted_reason TEXT NOT NULL DEFAULT '';");
  }

  // Direct messaging, moderation center, warnings & permanent audit log tables
  db.exec(`
    CREATE TABLE IF NOT EXISTS direct_conversations (
      id TEXT PRIMARY KEY,
      user_a_id TEXT NOT NULL,
      user_b_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_message_at TEXT NOT NULL,
      UNIQUE(user_a_id, user_b_id),
      FOREIGN KEY (user_a_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (user_b_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS direct_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      recipient_id TEXT NOT NULL,
      content TEXT NOT NULL,
      attachment_name TEXT NOT NULL DEFAULT '',
      attachment_url TEXT NOT NULL DEFAULT '',
      is_deleted INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      deleted_by TEXT,
      deleted_reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES direct_conversations(id) ON DELETE CASCADE,
      FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (recipient_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_warnings (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      issued_by_id TEXT NOT NULL,
      issued_by_name TEXT NOT NULL,
      issued_by_role TEXT NOT NULL,
      reason TEXT NOT NULL,
      moderation_case_id TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS moderation_audit_log (
      id TEXT PRIMARY KEY,
      admin_id TEXT NOT NULL,
      admin_uid TEXT,
      admin_name TEXT NOT NULL,
      admin_role TEXT NOT NULL CHECK (admin_role IN ('super_admin', 'admin')),
      action_performed TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      affected_user_id TEXT,
      affected_user_name TEXT,
      reason TEXT NOT NULL,
      moderation_case_id TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TRIGGER IF NOT EXISTS moderation_audit_log_no_update
    BEFORE UPDATE ON moderation_audit_log
    BEGIN
      SELECT RAISE(ABORT, 'Moderation audit log records are permanent and cannot be modified.');
    END;

    CREATE TRIGGER IF NOT EXISTS moderation_audit_log_no_delete
    BEFORE DELETE ON moderation_audit_log
    BEGIN
      SELECT RAISE(ABORT, 'Moderation audit log records are permanent and cannot be deleted.');
    END;

    CREATE TABLE IF NOT EXISTS study_sessions (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL,
      title TEXT NOT NULL,
      topic TEXT NOT NULL DEFAULT '',
      host_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('scheduled', 'active', 'ended')),
      scheduled_for TEXT,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      pinned_file_id TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (group_id) REFERENCES study_groups(id) ON DELETE CASCADE,
      FOREIGN KEY (host_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS study_group_timers (
      group_id TEXT PRIMARY KEY,
      mode TEXT NOT NULL DEFAULT 'focus' CHECK (mode IN ('focus', 'break', 'custom')),
      label TEXT NOT NULL DEFAULT 'IGCSE Focus Sprint',
      duration_seconds INTEGER NOT NULL DEFAULT 1500,
      remaining_seconds INTEGER NOT NULL DEFAULT 1500,
      status TEXT NOT NULL DEFAULT 'paused' CHECK (status IN ('running', 'paused')),
      started_at TEXT,
      updated_by TEXT NOT NULL,
      updated_by_name TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      FOREIGN KEY (group_id) REFERENCES study_groups(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS study_group_whiteboard_strokes (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL,
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      tool TEXT NOT NULL CHECK (tool IN ('pen', 'highlighter', 'line', 'rect', 'circle', 'text', 'eraser')),
      color TEXT NOT NULL,
      size INTEGER NOT NULL DEFAULT 3,
      points_json TEXT NOT NULL,
      text_content TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (group_id) REFERENCES study_groups(id) ON DELETE CASCADE,
      FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS super_admin_group_moderator_logs (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL,
      group_name TEXT NOT NULL,
      super_admin_id TEXT NOT NULL,
      super_admin_uid TEXT NOT NULL DEFAULT '',
      super_admin_name TEXT NOT NULL,
      entered_at TEXT NOT NULL,
      exited_at TEXT,
      duration_seconds INTEGER,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'exited')),
      reason TEXT NOT NULL DEFAULT 'Super Admin moderation presence',
      created_at TEXT NOT NULL,
      FOREIGN KEY (group_id) REFERENCES study_groups(id) ON DELETE CASCADE,
      FOREIGN KEY (super_admin_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_wb_strokes_group_created ON study_group_whiteboard_strokes(group_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_study_sessions_group_status ON study_sessions(group_id, status, created_at);
    CREATE INDEX IF NOT EXISTS idx_sa_mod_logs_group ON super_admin_group_moderator_logs(group_id, entered_at);
  `);

  // Safe rebuild of moderation_reports to support direct_message, community_message, community_poll & rich case metadata
  const modRepSql =
    (
      db
        .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'moderation_reports'")
        .get() as { sql?: string } | undefined
    )?.sql || '';
  if (!modRepSql.includes("'direct_message'") || !modRepSql.includes("'escalated'") || !modRepSql.includes("'community_message'")) {
    const existingModCols = new Set(
      (db.prepare('PRAGMA table_info(moderation_reports)').all() as Array<{ name: string }>).map((c) => c.name)
    );
    const hasRichCols = existingModCols.has('reported_user_id') && existingModCols.has('resolution_notes');
    db.exec(`
      PRAGMA foreign_keys = OFF;
      BEGIN TRANSACTION;
      CREATE TABLE moderation_reports_new (
        id TEXT PRIMARY KEY,
        reporter_id TEXT NOT NULL,
        target_type TEXT NOT NULL CHECK (target_type IN ('message', 'direct_message', 'file', 'user', 'group', 'community_message', 'community_poll')),
        target_id TEXT NOT NULL,
        reported_user_id TEXT,
        group_id TEXT,
        conversation_id TEXT,
        content_snapshot TEXT NOT NULL DEFAULT '',
        attachment_url_snapshot TEXT NOT NULL DEFAULT '',
        reason TEXT NOT NULL,
        details TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'under_review', 'escalated', 'resolved', 'dismissed')),
        escalated_to_super_admin INTEGER NOT NULL DEFAULT 0,
        escalated_by TEXT,
        escalated_at TEXT,
        reviewed_by TEXT,
        reviewed_by_name TEXT,
        reviewed_by_role TEXT,
        resolution_action TEXT,
        resolution_notes TEXT NOT NULL DEFAULT '',
        reviewed_at TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE
      );
      ${
        hasRichCols
          ? `INSERT INTO moderation_reports_new (
              id, reporter_id, target_type, target_id, reported_user_id, group_id, conversation_id,
              content_snapshot, attachment_url_snapshot, reason, details, status, escalated_to_super_admin,
              escalated_by, escalated_at, reviewed_by, reviewed_by_name, reviewed_by_role,
              resolution_action, resolution_notes, reviewed_at, created_at
            )
            SELECT
              id, reporter_id, target_type, target_id, reported_user_id, group_id, conversation_id,
              content_snapshot, attachment_url_snapshot, reason, details, status, escalated_to_super_admin,
              escalated_by, escalated_at, reviewed_by, reviewed_by_name, reviewed_by_role,
              resolution_action, resolution_notes, reviewed_at, created_at
            FROM moderation_reports;`
          : `INSERT INTO moderation_reports_new (
              id, reporter_id, target_type, target_id, reason, details, status, reviewed_by, created_at
            )
            SELECT id, reporter_id, target_type, target_id, reason, details, status, reviewed_by, created_at
            FROM moderation_reports;`
      }
      DROP TABLE moderation_reports;
      ALTER TABLE moderation_reports_new RENAME TO moderation_reports;
      COMMIT;
      PRAGMA foreign_keys = ON;
    `);
  }

  // Migrate any legacy Year 11 or old branding references in DB to Year 10 – Class 10 D
  db.exec(`
    UPDATE users SET class_name = 'YEAR 10 – CLASS 10 D'
    WHERE class_name LIKE '%Year 11%' OR class_name = 'Year 10 – IGCSE May/June 2027';
    UPDATE announcements SET
      title = REPLACE(REPLACE(title, 'Year 11', 'Year 10'), 'IGCSE Class Hub', 'Class 10 D · Saint Fatima International School'),
      content = REPLACE(REPLACE(content, 'Year 11', 'Year 10'), 'IGCSE Class Hub', 'Saint Fatima International School – Class 10 D')
    WHERE title LIKE '%Year 11%' OR content LIKE '%Year 11%' OR title LIKE '%IGCSE Class Hub%' OR content LIKE '%IGCSE Class Hub%';
    UPDATE calendar_events SET
      title = REPLACE(title, 'Year 11', 'Year 10'),
      description = REPLACE(description, 'Year 11', 'Year 10')
    WHERE title LIKE '%Year 11%' OR description LIKE '%Year 11%';
  `);

  // Permanent Uploaded Files registry + Append-Only Admin Audit Log
  db.exec(`
    CREATE TABLE IF NOT EXISTS uploaded_files (
      id TEXT PRIMARY KEY,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      storage_path TEXT NOT NULL DEFAULT '',
      download_url TEXT NOT NULL,
      storage_provider TEXT NOT NULL DEFAULT 'server_uploads',
      extracted_text TEXT NOT NULL DEFAULT '',
      uploaded_by TEXT NOT NULL DEFAULT '',
      is_deleted INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      deleted_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_audit_logs (
      id TEXT PRIMARY KEY,
      admin_id TEXT NOT NULL,
      admin_uid TEXT NOT NULL DEFAULT '',
      admin_name TEXT NOT NULL,
      admin_role TEXT NOT NULL CHECK (admin_role IN ('super_admin', 'admin')),
      action_type TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      entity_title TEXT NOT NULL DEFAULT '',
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TRIGGER IF NOT EXISTS admin_audit_logs_no_update
    BEFORE UPDATE ON admin_audit_logs
    BEGIN
      SELECT RAISE(ABORT, 'Admin audit log records are permanent and cannot be modified.');
    END;

    CREATE TRIGGER IF NOT EXISTS admin_audit_logs_no_delete
    BEFORE DELETE ON admin_audit_logs
    BEGIN
      SELECT RAISE(ABORT, 'Admin audit log records are permanent and cannot be deleted.');
    END;
  `);

  // Safe soft-delete & updated_at columns across all permanent domain tables
  const ensureColumn = (table: string, column: string, ddl: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl};`);
    }
  };

  for (const tbl of [
    'users',
    'subjects',
    'lessons',
    'homework',
    'quizzes',
    'exams',
    'announcements',
    'timetable_slots',
    'calendar_events',
    'study_groups',
    'custom_badges',
    'ai_conversations',
  ]) {
    ensureColumn(tbl, 'is_deleted', 'is_deleted INTEGER NOT NULL DEFAULT 0');
    ensureColumn(tbl, 'deleted_at', 'deleted_at TEXT');
    ensureColumn(tbl, 'deleted_by', 'deleted_by TEXT');
  }

  for (const tbl of ['subjects', 'exams', 'announcements', 'timetable_slots', 'calendar_events', 'study_groups', 'custom_badges']) {
    ensureColumn(tbl, 'updated_at', "updated_at TEXT NOT NULL DEFAULT ''");
  }

  // WhatsApp-style Class Community tables (Main Group: YEAR 10 – CLASS 10 D)
  db.exec(`
    CREATE TABLE IF NOT EXISTS class_community_groups (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      avatar_url TEXT NOT NULL,
      allow_student_posts INTEGER NOT NULL DEFAULT 1,
      allow_file_sharing INTEGER NOT NULL DEFAULT 1,
      allow_voice_notes INTEGER NOT NULL DEFAULT 1,
      allow_polls INTEGER NOT NULL DEFAULT 1,
      allow_reactions INTEGER NOT NULL DEFAULT 1,
      require_student_number_to_post INTEGER NOT NULL DEFAULT 0,
      updated_by TEXT,
      updated_by_name TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS class_community_moderators (
      group_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      assigned_by TEXT NOT NULL,
      assigned_by_name TEXT NOT NULL DEFAULT '',
      assigned_at TEXT NOT NULL,
      PRIMARY KEY (group_id, user_id),
      FOREIGN KEY (group_id) REFERENCES class_community_groups(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS class_community_member_status (
      group_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'muted', 'removed')),
      reason TEXT NOT NULL DEFAULT '',
      updated_by TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (group_id, user_id),
      FOREIGN KEY (group_id) REFERENCES class_community_groups(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS class_community_messages (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      message_type TEXT NOT NULL CHECK (message_type IN ('text', 'file', 'voice', 'poll', 'system')),
      content TEXT NOT NULL DEFAULT '',
      reply_to_id TEXT,
      forwarded_from_id TEXT,
      forwarded_from_sender_name TEXT NOT NULL DEFAULT '',
      mentions_json TEXT NOT NULL DEFAULT '[]',
      attachment_json TEXT,
      voice_json TEXT,
      link_preview_json TEXT,
      is_important INTEGER NOT NULL DEFAULT 0,
      is_pinned INTEGER NOT NULL DEFAULT 0,
      pinned_by TEXT,
      pinned_by_name TEXT NOT NULL DEFAULT '',
      pinned_at TEXT,
      is_edited INTEGER NOT NULL DEFAULT 0,
      edited_at TEXT,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      deleted_by TEXT,
      deleted_reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (group_id) REFERENCES class_community_groups(id) ON DELETE CASCADE,
      FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS class_community_reactions (
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      emoji TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (message_id, user_id, emoji),
      FOREIGN KEY (message_id) REFERENCES class_community_messages(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS class_community_read_state (
      group_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      last_read_at TEXT NOT NULL,
      last_read_message_id TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (group_id, user_id),
      FOREIGN KEY (group_id) REFERENCES class_community_groups(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS class_community_polls (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL,
      message_id TEXT NOT NULL UNIQUE,
      created_by TEXT NOT NULL,
      question TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      allow_multiple INTEGER NOT NULL DEFAULT 0,
      is_anonymous INTEGER NOT NULL DEFAULT 0,
      allow_vote_change INTEGER NOT NULL DEFAULT 1,
      closes_at TEXT,
      is_closed INTEGER NOT NULL DEFAULT 0,
      closed_at TEXT,
      closed_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (group_id) REFERENCES class_community_groups(id) ON DELETE CASCADE,
      FOREIGN KEY (message_id) REFERENCES class_community_messages(id) ON DELETE CASCADE,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS class_community_poll_options (
      id TEXT PRIMARY KEY,
      poll_id TEXT NOT NULL,
      option_text TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (poll_id) REFERENCES class_community_polls(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS class_community_poll_votes (
      poll_id TEXT NOT NULL,
      option_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (poll_id, option_id, user_id),
      FOREIGN KEY (poll_id) REFERENCES class_community_polls(id) ON DELETE CASCADE,
      FOREIGN KEY (option_id) REFERENCES class_community_poll_options(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS class_community_notification_prefs (
      user_id TEXT PRIMARY KEY,
      mute_all INTEGER NOT NULL DEFAULT 0,
      notify_messages INTEGER NOT NULL DEFAULT 1,
      notify_mentions INTEGER NOT NULL DEFAULT 1,
      notify_replies INTEGER NOT NULL DEFAULT 1,
      notify_polls INTEGER NOT NULL DEFAULT 1,
      notify_files INTEGER NOT NULL DEFAULT 1,
      notify_pins INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS class_community_group_members (
      group_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      added_by TEXT NOT NULL,
      added_at TEXT NOT NULL,
      PRIMARY KEY (group_id, user_id),
      FOREIGN KEY (group_id) REFERENCES class_community_groups(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_cc_messages_group_created ON class_community_messages(group_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_cc_messages_pinned ON class_community_messages(group_id, is_pinned, is_deleted);
    CREATE INDEX IF NOT EXISTS idx_cc_reactions_msg ON class_community_reactions(message_id);
    CREATE INDEX IF NOT EXISTS idx_cc_polls_group ON class_community_polls(group_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_cc_poll_votes_poll ON class_community_poll_votes(poll_id, user_id);
    CREATE INDEX IF NOT EXISTS idx_cc_group_members ON class_community_group_members(group_id, user_id);
  `);

  seedAcademicContent();
}

export function logAdminAudit(params: {
  adminId: string;
  adminUid?: string | null;
  adminName: string;
  adminRole: 'super_admin' | 'admin';
  actionType: string;
  entityType: string;
  entityId: string;
  entityTitle?: string;
  details?: Record<string, unknown>;
  id?: string;
  createdAt?: string;
}): string {
  const id = params.id || `aud-${crypto.randomUUID()}`;
  const createdAt = params.createdAt || new Date().toISOString();
  db.prepare(`
    INSERT OR IGNORE INTO admin_audit_logs (
      id, admin_id, admin_uid, admin_name, admin_role,
      action_type, entity_type, entity_id, entity_title, details_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    params.adminId,
    params.adminUid || '',
    params.adminName,
    params.adminRole,
    params.actionType,
    params.entityType,
    params.entityId,
    (params.entityTitle || '').slice(0, 240),
    JSON.stringify(params.details || {}),
    createdAt
  );
  return id;
}

function isoDateOffset(daysOffset: number): string {
  const d = new Date(Date.now() + daysOffset * 86400_000);
  return d.toISOString().slice(0, 10);
}

function seedAcademicContent() {
  const SEED_BASELINE_TS = '2025-01-01T00:00:00.000Z';

  // Initialize class_settings without inventing an official IGCSE exam date
  const upsertSetting = db.prepare(`
    INSERT OR IGNORE INTO class_settings (key, value, updated_at)
    VALUES (?, ?, ?)
  `);
  upsertSetting.run('final_exam_target_iso', '', SEED_BASELINE_TS);
  upsertSetting.run('final_exam_label', 'Final IGCSE May/June 2027 Examinations', SEED_BASELINE_TS);
  upsertSetting.run('final_exam_zero_message', 'The May/June 2027 IGCSE Examination session has officially begun! Stay calm and give your best, Year 10!', SEED_BASELINE_TS);
  upsertSetting.run('class_year_group', 'Year 10', SEED_BASELINE_TS);
  upsertSetting.run('class_programme', 'IGCSE', SEED_BASELINE_TS);
  upsertSetting.run('class_session', 'May/June 2027', SEED_BASELINE_TS);
  upsertSetting.run('class_country', 'Egypt', SEED_BASELINE_TS);
  upsertSetting.run(
    'community_privacy_notice',
    'Community Safety Notice: Messages, study groups, and uploaded files on this platform may be reviewed by authorized school administrators strictly when required for student safety, policy compliance, and moderation.',
    SEED_BASELINE_TS
  );
  upsertSetting.run('community_direct_messaging_enabled', 'true', SEED_BASELINE_TS);
  upsertSetting.run('community_group_creation_enabled', 'true', SEED_BASELINE_TS);
  upsertSetting.run('community_file_sharing_enabled', 'true', SEED_BASELINE_TS);
  upsertSetting.run('community_regular_admin_can_restrict', 'true', SEED_BASELINE_TS);
  upsertSetting.run('community_regular_admin_can_manage_groups', 'true', SEED_BASELINE_TS);
  upsertSetting.run('global_theme', 'classic', SEED_BASELINE_TS);
  upsertSetting.run('birthday_system_enabled', 'true', SEED_BASELINE_TS);
  upsertSetting.run('birthday_celebration_headline', 'Happy Birthday from Class 10 D!', SEED_BASELINE_TS);
  upsertSetting.run(
    'birthday_celebration_message',
    'Wishing you an unforgettable birthday filled with joy, confidence, and a brilliant IGCSE year ahead!',
    SEED_BASELINE_TS
  );

  // Seed main Class Community group (YEAR 10 – CLASS 10 D) with official school crest
  db.prepare(`
    INSERT OR IGNORE INTO class_community_groups (
      id, name, description, avatar_url,
      allow_student_posts, allow_file_sharing, allow_voice_notes, allow_polls, allow_reactions,
      require_student_number_to_post, updated_by, updated_by_name, updated_at
    ) VALUES (?, ?, ?, ?, 1, 1, 1, 1, 1, 0, NULL, 'System', ?)
  `).run(
    'main_10d',
    'YEAR 10 – CLASS 10 D',
    'Saint Fatima International School • IGCSE May/June 2027 (Egypt). Official Class 10 D group chat for academic collaboration, shared revision files, voice notes, and class polls.',
    '/assets/class10d_crest.svg',
    SEED_BASELINE_TS
  );

  // Seed private Girls Group (GIRLS GROUP) with original girls photograph
  db.prepare(`
    INSERT OR IGNORE INTO class_community_groups (
      id, name, description, avatar_url,
      allow_student_posts, allow_file_sharing, allow_voice_notes, allow_polls, allow_reactions,
      require_student_number_to_post, updated_by, updated_by_name, updated_at
    ) VALUES (?, ?, ?, ?, 1, 1, 1, 1, 1, 0, NULL, 'System', ?)
  `).run(
    'girls_10d',
    'GIRLS GROUP',
    'Saint Fatima International School • Private Girls Group for Class 10 D. Exclusive access controlled by Super Admin.',
    '/assets/aistudio/WhatsApp_Image_2026-12-15_at_7.12.23_PM__1__5dd3f8be.jpeg',
    SEED_BASELINE_TS
  );

  // Enforce correct avatar URLs on any pre-existing group rows
  db.prepare(`
    UPDATE class_community_groups
    SET avatar_url = '/assets/class10d_crest.svg'
    WHERE id = 'main_10d' AND (avatar_url = '' OR avatar_url LIKE '%5dd3f8be%' OR avatar_url LIKE '%avatar_student%')
  `).run();

  db.prepare(`
    UPDATE class_community_groups
    SET avatar_url = '/assets/aistudio/WhatsApp_Image_2026-12-15_at_7.12.23_PM__1__5dd3f8be.jpeg'
    WHERE id = 'girls_10d' AND (avatar_url = '' OR avatar_url NOT LIKE '%5dd3f8be%')
  `).run();

  const cloudDone = db
    .prepare("SELECT value FROM class_settings WHERE key = 'cloud_bootstrap_done'")
    .get() as { value?: string } | undefined;
  const skipInitialSeed = cloudDone?.value === 'true';

  const subjectCount = db.prepare('SELECT COUNT(*) as c FROM subjects').get() as { c: number };
  if (subjectCount.c === 0 && !skipInitialSeed) {
    const insertSubject = db.prepare(`
      INSERT INTO subjects (id, name, board, code, accent_color, description, sort_order, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const subjectsData: Array<[string, string, string, string, string, string, number]> = [
      ['english', 'English', 'Oxford', '9280', '#2563EB', 'Oxford International AQA GCSE English as a Second Language — Reading, Writing, Listening & Speaking mastery.', 1],
      ['mathematics', 'Mathematics', 'Pearson Edexcel', '4MA1', '#1D4ED8', 'Pearson Edexcel International GCSE Mathematics A (Higher Tier) — Algebra, Geometry, Calculus & Statistics.', 2],
      ['chemistry', 'Chemistry', 'Cambridge', '0620', '#0284C7', 'Cambridge IGCSE Chemistry (0620) — Atomic structure, Stoichiometry, Energetics, Organic Chemistry & Analysis.', 3],
      ['physics', 'Physics', 'Cambridge', '0625', '#4F46E5', 'Cambridge IGCSE Physics (0625) — Mechanics, Thermal Physics, Waves, Electricity, Magnetism & Nuclear Physics.', 4],
      ['ict', 'ICT', 'Cambridge', '0417', '#7C3AED', 'Cambridge IGCSE Information & Communication Technology (0417) — Theory, Databases, Web Authoring & Spreadsheets.', 5],
      ['arabic', 'Arabic', 'Egyptian Ministry', 'MOE-AR', '#0F766E', 'Egyptian Ministry of Education Arabic Language Curriculum — النحو والبلاغة والأدب والتعبير.', 6],
      ['history', 'History', 'Egyptian Ministry', 'MOE-HIS', '#B45309', 'Egyptian Ministry of Education History & National Studies — Modern Egyptian & Regional History.', 7],
    ];
    for (const row of subjectsData) {
      insertSubject.run(...row, SEED_BASELINE_TS);
    }
  }

  const lessonCount = db.prepare('SELECT COUNT(*) as c FROM lessons').get() as { c: number };
  if (lessonCount.c === 0 && !skipInitialSeed) {
    const insertLesson = db.prepare(`
      INSERT INTO lessons (
        id, subject_id, unit, topic, chapter, title, material_type,
        summary, written_explanation, step_by_step, worked_examples,
        definitions, revision_notes, exam_questions, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const lessons: Array<Record<string, string>> = [
      {
        id: 'les-chem-1',
        subject_id: 'chemistry',
        unit: 'Unit 3: Stoichiometry',
        topic: 'Mole Calculations & Empirical Formula',
        chapter: 'Chapter 4',
        title: 'Moles, Molar Mass & Reacting Masses (0620)',
        material_type: 'lesson',
        summary: 'Core stoichiometric relationships connecting mass, relative formula mass (Mr), moles, and gas volumes at r.t.p.',
        written_explanation: 'In Cambridge IGCSE Chemistry (0620), the mole is the standard unit for amount of substance. One mole of any substance contains 6.02 x 10^23 particles (Avogadro constant). For solids, moles = mass (g) / Mr. For gases at room temperature and pressure (r.t.p.), 1 mole occupies 24 dm^3. For solutions, moles = concentration (mol/dm^3) x volume (dm^3). Always balance the chemical equation before comparing mole ratios.',
        step_by_step: 'Step 1: Write and balance the chemical equation.\nStep 2: Calculate moles of the known substance using n = m / Mr or n = C x V.\nStep 3: Use the stoichiometric molar ratio from the balanced equation.\nStep 4: Convert moles of the target substance back to mass, volume, or concentration.\nStep 5: Round final numerical answer to 3 significant figures unless instructed otherwise.',
        worked_examples: 'Example: Calculate the mass of magnesium oxide formed when 4.8 g of magnesium burns completely in oxygen.\nEquation: 2Mg + O2 -> 2MgO\n1. Moles of Mg = 4.8 / 24 = 0.20 mol.\n2. Ratio Mg : MgO is 2 : 2 (1 : 1), so moles of MgO = 0.20 mol.\n3. Mr of MgO = 24 + 16 = 40.\n4. Mass of MgO = 0.20 x 40 = 8.0 g.',
        definitions: 'Mole: The amount of substance that contains 6.02 x 10^23 elementary entities.\nEmpirical Formula: The simplest whole-number ratio of atoms of each element in a compound.\nLimiting Reactant: The reactant that is completely consumed first and stops the reaction.',
        revision_notes: 'Always convert cm^3 to dm^3 by dividing by 1000 before using n = C x V or gas volume calculations (24 dm^3 = 24,000 cm^3).',
        exam_questions: 'Q1 (0620/42): 25.0 cm^3 of 0.120 mol/dm^3 HCl neutralizes 20.0 cm^3 of NaOH. Calculate the concentration of NaOH in mol/dm^3 and g/dm^3. (4 marks)',
      },
      {
        id: 'les-chem-2',
        subject_id: 'chemistry',
        unit: 'Unit 7: Organic Chemistry',
        topic: 'Alkanes, Alkenes & Cracking',
        chapter: 'Chapter 11',
        title: 'Homologous Series & Bromine Water Test',
        material_type: 'revision_guide',
        summary: 'Distinguishing saturated alkanes from unsaturated alkenes and catalytic cracking of long-chain hydrocarbons.',
        written_explanation: 'Alkanes (CnH2n+2) contain only single C-C covalent bonds and undergo substitution reactions with chlorine in UV light. Alkenes (CnH2n) contain at least one C=C double bond, making them unsaturated and reactive in addition reactions with bromine, hydrogen, and steam.',
        step_by_step: '1. Identify the functional group (C=C for alkenes).\n2. Add aqueous bromine (orange-brown).\n3. Observe: alkenes decolorize bromine water rapidly to colorless; alkanes remain orange-brown.',
        worked_examples: 'Cracking decane: C10H22 -> C8H18 + C2H4 (octane + ethene) using Al2O3/SiO2 catalyst at 600°C.',
        definitions: 'Homologous Series: A family of organic compounds with the same functional group, similar chemical properties, and a trend in physical properties.\nIsomers: Compounds with the same molecular formula but different structural formulae.',
        revision_notes: 'Remember addition polymerization of ethene forms poly(ethene) with no other product.',
        exam_questions: 'Explain why ethene decolorizes aqueous bromine while ethane does not. Draw the displayed formula of 1,2-dibromoethane. (3 marks)',
      },
      {
        id: 'les-math-1',
        subject_id: 'mathematics',
        unit: 'Unit 2: Algebra & Graphs',
        topic: 'Quadratic Equations & Completing the Square',
        chapter: 'Chapter 6',
        title: 'Solving Quadratics, Discriminant & Turning Points (4MA1)',
        material_type: 'lesson',
        summary: 'Master factorization, quadratic formula, completing the square, and sketching parabolas for Pearson Edexcel 4MA1 Higher.',
        written_explanation: 'A quadratic equation ax^2 + bx + c = 0 can be solved by factorization, completing the square a(x + p)^2 + q, or the quadratic formula x = (-b ± sqrt(b^2 - 4ac)) / (2a). Completing the square directly reveals the vertex (turning point) at (-p, q), which is frequently tested in Paper 1H and Paper 2H.',
        step_by_step: 'Step 1: Factor out the coefficient of x^2 from the x^2 and x terms if a != 1.\nStep 2: Halve the coefficient of x inside the bracket, square it, and subtract the square outside.\nStep 3: Simplify constant terms to reach a(x + p)^2 + q.\nStep 4: Read the minimum or maximum point (-p, q).',
        worked_examples: 'Express 2x^2 - 12x + 7 in the form a(x + b)^2 + c.\n1. 2(x^2 - 6x) + 7\n2. 2[(x - 3)^2 - 9] + 7\n3. 2(x - 3)^2 - 18 + 7 = 2(x - 3)^2 - 11.\nMinimum point is (3, -11).',
        definitions: 'Discriminant (b^2 - 4ac): Determines whether a quadratic has two distinct real roots (>0), one repeated root (=0), or no real roots (<0).\nVertex: The turning point of a parabola.',
        revision_notes: 'Edexcel 4MA1 gives the quadratic formula on the formula sheet, but completing the square is strictly required when asked to find turning points algebraically.',
        exam_questions: 'Write 3x^2 + 12x - 5 in the form p(x + q)^2 + r, hence solve 3x^2 + 12x - 5 = 0 giving answers to 3 significant figures. (5 marks)',
      },
      {
        id: 'les-math-2',
        subject_id: 'mathematics',
        unit: 'Unit 5: Differentiation',
        topic: 'Gradients, Tangents & Kinematics',
        chapter: 'Chapter 15',
        title: 'Differentiation & Stationary Points (4MA1 Higher)',
        material_type: 'worksheet',
        summary: 'Power rule differentiation, finding equations of tangents, and classifying maximum/minimum points in kinematics.',
        written_explanation: 'For y = ax^n, dy/dx = anx^(n-1). At stationary points, dy/dx = 0. In kinematics, velocity v = ds/dt and acceleration a = dv/dt.',
        step_by_step: '1. Rewrite terms in index form ax^n (e.g., 1/x^2 = x^-2).\n2. Differentiate term by term.\n3. Set dy/dx = 0 to locate stationary x-values.\n4. Substitute back into y to find coordinates.',
        worked_examples: 'Find the stationary point of y = x^3 - 12x + 4 for x > 0.\ndy/dx = 3x^2 - 12 = 0 => x^2 = 4 => x = 2.\ny = 8 - 24 + 4 = -12. Point: (2, -12).',
        definitions: 'Stationary Point: A point on a curve where the gradient dy/dx equals zero.',
        revision_notes: 'Check units carefully in displacement-time kinematics questions.',
        exam_questions: 'A particle moves such that s = t^3 - 6t^2 + 9t. Find the times when the particle is instantaneously at rest. (4 marks)',
      },
      {
        id: 'les-phys-1',
        subject_id: 'physics',
        unit: 'Unit 1: Motion, Forces & Energy',
        topic: 'Kinematics & Momentum',
        chapter: 'Chapter 2',
        title: 'Velocity-Time Graphs & Conservation of Momentum (0625)',
        material_type: 'lesson',
        summary: 'Analyzing acceleration from gradients, distance from area under v-t graphs, and impulse/momentum collisions.',
        written_explanation: 'On a velocity-time graph, the gradient equals acceleration (a = (v - u)/t) and the area beneath the graph equals total distance travelled. In closed systems with no external resultant force, total momentum before a collision equals total momentum after collision (m1u1 + m2u2 = m1v1 + m2v2).',
        step_by_step: 'Step 1: Define a positive direction (+ right, - left).\nStep 2: List masses and initial velocities with signs.\nStep 3: Equate total initial momentum to total final momentum.\nStep 4: Solve for unknown velocity and interpret the sign.',
        worked_examples: 'A 2.0 kg trolley moving at +3.0 m/s collides and sticks to a stationary 1.0 kg trolley.\nInitial p = 2.0 x 3.0 + 0 = 6.0 kg m/s.\nFinal p = (2.0 + 1.0)v = 3.0v.\nv = 6.0 / 3.0 = +2.0 m/s.',
        definitions: 'Impulse: Change in momentum, F x t = mv - mu (unit: N s or kg m/s).\nResultant Force: Rate of change of momentum.',
        revision_notes: 'Always state the direction for vector quantities such as velocity, momentum, and force.',
        exam_questions: 'Explain in terms of momentum and impulse how crumple zones reduce injury in a car collision. (3 marks)',
      },
      {
        id: 'les-eng-1',
        subject_id: 'english',
        unit: 'Module 1: Reading & Directed Writing',
        topic: 'Summary & Formal Article Writing',
        chapter: 'Unit 2',
        title: 'Oxford 9280 Writing Paper: Formal Register & Persuasive Structure',
        material_type: 'lesson',
        summary: 'Structuring high-band Oxford ESL 9280 articles, reports, and formal emails with cohesive devices.',
        written_explanation: 'The Oxford International GCSE ESL (9280) Writing paper assesses both Task Achievement and Language Control. High-scoring responses adapt tone to the target audience, integrate all bullet points from the prompt, and employ varied complex sentence structures without over-relying on memorized idioms.',
        step_by_step: '1. Identify Audience, Purpose, and Format (APF).\n2. Draft a 4-paragraph plan covering every bullet prompt.\n3. Use topic sentences and formal signposting ("Furthermore", "Conversely").\n4. Proofread subject-verb agreement and punctuation.',
        worked_examples: 'Opening hook for a school magazine article on sustainability: "While our city debates long-term energy policy, meaningful climate action begins inside our own classrooms."',
        definitions: 'Register: The level of formality and vocabulary choice suited to the audience.\nCohesion: Logical linking of ideas across sentences and paragraphs.',
        revision_notes: 'Keep word count strictly within the recommended range (150–200 words for extended tasks) to avoid repetition.',
        exam_questions: 'Write an article for your school newsletter evaluating whether digital textbooks should replace printed books in IGCSE classes.',
      },
      {
        id: 'les-ict-1',
        subject_id: 'ict',
        unit: 'Unit 2: Practical Data Management',
        topic: 'Relational Databases & SQL/Access Queries',
        chapter: 'Chapter 18',
        title: 'Primary Keys, Foreign Keys & Validation Rules (0417)',
        material_type: 'lesson',
        summary: 'Designing normalized relational tables and constructing compound query criteria in Cambridge ICT 0417.',
        written_explanation: 'In Cambridge ICT (0417), relational databases eliminate data redundancy by linking tables via primary and foreign keys. Validation checks (range, type, length, format, presence, check digit) ensure data reasonableness at entry, whereas verification (double entry, visual check) ensures accurate transcription.',
        step_by_step: '1. Import CSV files with correct data types (Currency, Date/Time, Boolean).\n2. Assign a unique Primary Key to each table.\n3. Create a one-to-many relationship from Primary Key to Foreign Key.\n4. Build calculated fields and criteria queries.',
        worked_examples: 'Criteria for students scoring >= 85 in May 2027 mocks: >=85 AND Between #01/05/2027# And #31/05/2027#.',
        definitions: 'Validation: Automated computer check that entered data is sensible and obeys rules.\nVerification: Checking that copied data matches the original source.',
        revision_notes: 'Never confuse validation with verification—this is a classic 2-mark question on Paper 1.',
        exam_questions: 'Describe two differences between validation and verification, giving one named example of each. (4 marks)',
      },
      {
        id: 'les-ar-1',
        subject_id: 'arabic',
        unit: 'الوحدة الأولى: النحو والبلاغة',
        topic: 'أساليب التوكيد والنداء والممنوع من الصرف',
        chapter: 'الدرس الأول',
        title: 'مراجعة النحو التطبيقي والبلاغة – المنهج المصري',
        material_type: 'lesson',
        summary: 'شرح قواعد المنادى والممنوع من الصرف والصور البيانية (التشبيه والاستعارة) للامتحان الوزاري.',
        written_explanation: 'يتناول الدرس أقسام المنادى المعرب (المضاف، والشبيه بالمضاف، والنكرة غير المقصودة) والمبني (العلم المفرد، والنكرة المقصودة)، مع تطبيقات على إعراب الممنوع من الصرف وعلامات جره بالفتحة أو الكسرة.',
        step_by_step: '١. حدد نوع المنادى بعد أداة النداء.\n٢. راجع حالة الإضافة أو التنوين للتمييز بين المضاف والشبيه بالمضاف.\n٣. استخرج الصور البلاغية وحدد سر جمالها (التشخيص، التجسيم، التوضيح).',
        worked_examples: 'مثال: "يا طالبَ العلمِ، اجتهد" -> طالبَ: منادى مضاف منصوب وعلامة نصبه الفتحة الظاهرة.',
        definitions: 'الممنوع من الصرف: اسم معرب لا يدخله التنوين ويجر بالفتحة نيابة عن الكسرة إذا خلا من (أل) والإضافة.',
        revision_notes: 'تأكد من ضبط أواخر الكلمات في سؤال الإعراب وذكر السبب بدقة.',
        exam_questions: 'أعرب ما تحته خط واستخرج من القطعة ممنوعاً من الصرف لعلتين وبين سبب المنع.',
      },
      {
        id: 'les-hist-1',
        subject_id: 'history',
        unit: 'الوحدة الثانية: تاريخ مصر الحديث',
        topic: 'بناء الدولة الحديثة والثورة العرابية',
        chapter: 'الفصل الثالث',
        title: 'مصر في القرن التاسع عشر والتحديات الوطنية – المنهج المصري',
        material_type: 'lesson',
        summary: 'تحليل أسباب التدخل الأجنبي، الحركة الوطنية، ودور التعليم والصحافة في الوعي المصري.',
        written_explanation: 'يركز هذا الدرس على تطور مؤسسات الدولة المصرية في القرن التاسع عشر، وأسباب الأزمة المالية والتدخل الأجنبي (المراقبة الثنائية ولجنة التحقيق)، ثم قيام الثورة العرابية ومطالب الأمة الدستورية.',
        step_by_step: '١. ربط الأسباب الاقتصادية بالتدخل السياسي.\n٢. تتبع التسلسل الزمني للأحداث من ١٨٧٥ إلى ١٨٨٢.\n٣. تحليل نتائج معركة التل الكبير وبداية الاحتلال البريطاني.',
        worked_examples: 'سؤال مقالي نموذجي: بم تفسر تأسيس مجلس شورى النواب ودوره في ترسيخ الحياة النيابية في مصر؟',
        definitions: 'الامتيازات الأجنبية: تسهيلات منحتها الدولة العثمانية لرعايا الدول الأوروبية، وأثرت لاحقاً على السيادة القضائية والمالية.',
        revision_notes: 'احفظ التواريخ المحورية وربط الشخصيات التاريخية بالمواقف الوطنية.',
        exam_questions: 'دلل تاريخياً على تأثير المراقبة الثنائية على الأوضاع الاقتصادية والسياسية في مصر.',
      },
    ];

    for (const l of lessons) {
      insertLesson.run(
        l.id, l.subject_id, l.unit, l.topic, l.chapter, l.title, l.material_type,
        l.summary, l.written_explanation, l.step_by_step, l.worked_examples,
        l.definitions, l.revision_notes, l.exam_questions, SEED_BASELINE_TS, SEED_BASELINE_TS
      );
    }
  }

  const hwCount = db.prepare('SELECT COUNT(*) as c FROM homework').get() as { c: number };
  if (hwCount.c === 0 && !skipInitialSeed) {
    const insertHw = db.prepare(`
      INSERT INTO homework (
        id, subject_id, title, description, instructions,
        date_published, deadline_date, deadline_time, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const hwItems = [
      ['hw-1', 'mathematics', 'Quadratic Equations & Turning Points Sheet 4', 'Complete Section A (Questions 1–8) from Pearson Edexcel Higher Practice Pack.', 'Show full algebraic working for completing the square and state exact coordinates of each vertex.', isoDateOffset(-2), isoDateOffset(0), '23:59'],
      ['hw-2', 'chemistry', 'Stoichiometry & Titration Worksheet', 'Cambridge 0620 Past Paper Questions on limiting reactants and solution concentrations.', 'Include balanced equations and give all answers to 3 significant figures.', isoDateOffset(-1), isoDateOffset(1), '20:00'],
      ['hw-3', 'physics', 'Momentum & Velocity-Time Graphs Problem Set', 'Solve structured questions on impulse, crumple zones, and area-under-curve calculations.', 'Draw clear force/velocity direction arrows for every collision problem.', isoDateOffset(-1), isoDateOffset(3), '18:00'],
      ['hw-4', 'english', 'Oxford 9280 Formal Article Draft', 'Write a 180-word article on balancing exam preparation with student wellbeing.', 'Follow the 4-paragraph formal magazine structure and proofread punctuation.', isoDateOffset(-3), isoDateOffset(5), '21:00'],
      ['hw-5', 'ict', 'Relational Database Normalization Task', 'Identify primary keys, foreign keys, and validation checks for the Library case study.', 'Submit table schemas and sample query criteria.', isoDateOffset(-5), isoDateOffset(-1), '16:00'],
    ];
    for (const h of hwItems) {
      insertHw.run(h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], SEED_BASELINE_TS, SEED_BASELINE_TS);
    }
  }

  const quizCount = db.prepare('SELECT COUNT(*) as c FROM quizzes').get() as { c: number };
  if (quizCount.c === 0 && !skipInitialSeed) {
    const insertQuiz = db.prepare(`
      INSERT INTO quizzes (
        id, subject_id, topic, title, description, duration_minutes,
        status, scheduled_at, points_reward, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertQ = db.prepare(`
      INSERT INTO quiz_questions (
        id, quiz_id, sort_order, question_type, prompt,
        options_json, correct_answer, explanation, marks
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertQuiz.run(
      'quiz-chem-1',
      'chemistry',
      'Mole Calculations & Gas Volumes',
      'Cambridge 0620 Stoichiometry Pop Quiz',
      'Quick timed check on molar mass, r.t.p. gas volumes, and empirical formula.',
      10,
      'published',
      '',
      40,
      SEED_BASELINE_TS,
      SEED_BASELINE_TS
    );
    insertQ.run(
      'qq-chem-1',
      'quiz-chem-1',
      1,
      'mcq',
      'What volume does 0.5 mol of carbon dioxide gas occupy at room temperature and pressure (r.t.p.)?',
      JSON.stringify(['6 dm^3', '12 dm^3', '24 dm^3', '48 dm^3']),
      '12 dm^3',
      'At r.t.p., 1 mole of any gas occupies 24 dm^3. Therefore 0.5 mol x 24 dm^3/mol = 12 dm^3.',
      1
    );
    insertQ.run(
      'qq-chem-2',
      'quiz-chem-1',
      2,
      'true_false',
      'True or False: The empirical formula of C4H10 is C2H5.',
      JSON.stringify(['True', 'False']),
      'True',
      'Dividing the subscripts of C4H10 by their greatest common divisor (2) gives the simplest whole-number ratio C2H5.',
      1
    );
    insertQ.run(
      'qq-chem-3',
      'quiz-chem-1',
      3,
      'short_answer',
      'Calculate the number of moles in 8.0 g of MgO (Mr = 40). Give your answer as a decimal.',
      JSON.stringify([]),
      '0.2',
      'Moles = mass / Mr = 8.0 / 40 = 0.2 mol.',
      1
    );

    insertQuiz.run(
      'quiz-math-1',
      'mathematics',
      'Quadratics & Completing the Square',
      'Edexcel 4MA1 Quadratics Pop Quiz',
      'Test your accuracy on discriminants, vertices, and solving quadratic equations.',
      12,
      'published',
      '',
      40,
      SEED_BASELINE_TS,
      SEED_BASELINE_TS
    );
    insertQ.run(
      'qq-math-1',
      'quiz-math-1',
      1,
      'mcq',
      'What is the turning point (vertex) of the curve y = (x - 4)^2 + 3?',
      JSON.stringify(['(-4, 3)', '(4, 3)', '(4, -3)', '(-4, -3)']),
      '(4, 3)',
      'In vertex form y = (x - h)^2 + k, the minimum occurs when x - 4 = 0, giving (4, 3).',
      1
    );
    insertQ.run(
      'qq-math-2',
      'quiz-math-1',
      2,
      'true_false',
      'True or False: If b^2 - 4ac < 0, the quadratic equation has two distinct real roots.',
      JSON.stringify(['True', 'False']),
      'False',
      'When the discriminant b^2 - 4ac is negative (< 0), the quadratic equation has no real roots.',
      1
    );
    insertQ.run(
      'qq-math-3',
      'quiz-math-1',
      3,
      'short_answer',
      'Evaluate the discriminant b^2 - 4ac for x^2 - 6x + 9 = 0.',
      JSON.stringify([]),
      '0',
      'a = 1, b = -6, c = 9. (-6)^2 - 4(1)(9) = 36 - 36 = 0.',
      1
    );
  }

  const examCount = db.prepare('SELECT COUNT(*) as c FROM exams').get() as { c: number };
  if (examCount.c === 0 && !skipInitialSeed) {
    const insertExam = db.prepare(`
      INSERT INTO exams (
        id, subject_id, title, exam_type, exam_date, start_time,
        duration_minutes, room, syllabus_topics, board_paper_code, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const exams = [
      ['ex-1', 'chemistry', 'Cambridge 0620 Paper 4 Mock — Stoichiometry & Organic', 'Mock', isoDateOffset(4), '09:00', 75, 'Hall B2', 'Units 3, 4 & 7: Moles, Electrolysis, Alkanes & Alkenes', '0620/42', SEED_BASELINE_TS, SEED_BASELINE_TS],
      ['ex-2', 'mathematics', 'Pearson Edexcel 4MA1 Higher Unit Test', 'Unit Test', isoDateOffset(7), '10:30', 90, 'Room 204', 'Quadratics, Surds, Indices & Differentiation Basics', '4MA1/1H', SEED_BASELINE_TS, SEED_BASELINE_TS],
      ['ex-3', 'physics', 'Cambridge 0625 Mechanics & Waves Assessment', 'Unit Test', isoDateOffset(11), '08:30', 60, 'Physics Lab 1', 'Kinematics, Momentum, Energy & Wave Properties', '0625/41', SEED_BASELINE_TS, SEED_BASELINE_TS],
      ['ex-4', 'english', 'Oxford 9280 Mock Reading & Writing Paper', 'Mock', isoDateOffset(16), '09:00', 120, 'Main Auditorium', 'Reading Comprehension, Summary & Extended Writing', '9280/W', SEED_BASELINE_TS, SEED_BASELINE_TS],
      ['ex-5', 'ict', 'Cambridge 0417 Practical Databases & Web Authoring', 'Practical', isoDateOffset(21), '11:00', 135, 'ICT Suite A', 'Paper 2 Databases & Paper 3 HTML/CSS Styling', '0417/02', SEED_BASELINE_TS, SEED_BASELINE_TS],
    ];
    for (const e of exams) {
      insertExam.run(...e);
    }
  }

  const annCount = db.prepare('SELECT COUNT(*) as c FROM announcements').get() as { c: number };
  if (annCount.c === 0 && !skipInitialSeed) {
    const insertAnn = db.prepare(`
      INSERT INTO announcements (id, title, content, category, pinned, author_name, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertAnn.run(
      'ann-1',
      'YEAR 10 – CLASS 10 D | Saint Fatima International School Briefing',
      'Welcome to Year 10 Class 10 D at Saint Fatima International School (IGCSE May/June 2027, Egypt). Verify your student number, check your weekly Sunday–Thursday timetable, complete timed Pop Quizzes, and climb the class leaderboard.',
      'important',
      1,
      'IGCSE Coordinator',
      SEED_BASELINE_TS,
      SEED_BASELINE_TS
    );
    insertAnn.run(
      'ann-2',
      'Chemistry Lab Coat & Safety Goggles Reminder',
      'All Year 10 students attending Thursday Period 3 Chemistry Practical in Lab 2 must bring lab coats and closed-toe shoes for the titration experiment.',
      'event',
      0,
      'Science Department',
      SEED_BASELINE_TS,
      SEED_BASELINE_TS
    );
    insertAnn.run(
      'ann-3',
      'Mathematics Paper 1H Revision Clinic',
      'Extra guided problem-solving session for Quadratics & Differentiation on Tuesday at 14:30 in Room 204.',
      'exam',
      0,
      'Mathematics Dept',
      SEED_BASELINE_TS,
      SEED_BASELINE_TS
    );
  }

  const ttCount = db.prepare('SELECT COUNT(*) as c FROM timetable_slots').get() as { c: number };
  if (ttCount.c === 0 && !skipInitialSeed) {
    const insertSlot = db.prepare(`
      INSERT INTO timetable_slots (
        id, day_of_week, period_number, start_time, end_time,
        subject_id, label, room, teacher_name, slot_type, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const slots: Array<[string, string, number, string, string, string | null, string, string, string, string]> = [
      ['tt-sun-1', 'Sunday', 1, '08:00', '08:50', 'mathematics', 'Mathematics (Edexcel 4MA1)', 'Room 204', 'Mr. Tarek Mansour', 'lesson'],
      ['tt-sun-2', 'Sunday', 2, '08:55', '09:45', 'chemistry', 'Chemistry (Cambridge 0620)', 'Sci Lab 2', 'Dr. Nadia El-Masry', 'lab'],
      ['tt-sun-3', 'Sunday', 3, '09:45', '10:15', null, 'Morning Break', 'Courtyard', '', 'break'],
      ['tt-sun-4', 'Sunday', 4, '10:15', '11:05', 'english', 'English (Oxford 9280)', 'Room 108', 'Ms. Sarah Kamel', 'lesson'],
      ['tt-sun-5', 'Sunday', 5, '11:10', '12:00', 'arabic', 'Arabic (Egyptian Ministry)', 'Room 102', 'Mr. Hassan Farid', 'lesson'],
      ['tt-sun-6', 'Sunday', 6, '12:10', '13:00', 'ict', 'ICT Theory (Cambridge 0417)', 'ICT Suite A', 'Eng. Omar Nabil', 'lesson'],
      ['tt-mon-1', 'Monday', 1, '08:00', '08:50', 'physics', 'Physics (Cambridge 0625)', 'Physics Lab 1', 'Mr. Karim Adel', 'lab'],
      ['tt-mon-2', 'Monday', 2, '08:55', '09:45', 'mathematics', 'Mathematics (Edexcel 4MA1)', 'Room 204', 'Mr. Tarek Mansour', 'lesson'],
      ['tt-mon-3', 'Monday', 3, '09:45', '10:15', null, 'Morning Break', 'Courtyard', '', 'break'],
      ['tt-mon-4', 'Monday', 4, '10:15', '11:05', 'history', 'History (Egyptian Ministry)', 'Room 105', 'Mrs. Mona Zaki', 'lesson'],
      ['tt-mon-5', 'Monday', 5, '11:10', '12:00', 'english', 'English Directed Writing', 'Room 108', 'Ms. Sarah Kamel', 'lesson'],
      ['tt-mon-6', 'Monday', 6, '12:10', '13:00', 'chemistry', 'Chemistry Revision Clinic', 'Room 201', 'Dr. Nadia El-Masry', 'revision'],
      ['tt-tue-1', 'Tuesday', 1, '08:00', '08:50', 'ict', 'ICT Practical (Cambridge 0417)', 'ICT Suite A', 'Eng. Omar Nabil', 'lab'],
      ['tt-tue-2', 'Tuesday', 2, '08:55', '09:45', 'physics', 'Physics (Cambridge 0625)', 'Room 202', 'Mr. Karim Adel', 'lesson'],
      ['tt-tue-3', 'Tuesday', 3, '09:45', '10:15', null, 'Morning Break', 'Courtyard', '', 'break'],
      ['tt-tue-4', 'Tuesday', 4, '10:15', '11:05', 'mathematics', 'Mathematics Past Papers', 'Room 204', 'Mr. Tarek Mansour', 'revision'],
      ['tt-tue-5', 'Tuesday', 5, '11:10', '12:00', 'arabic', 'Arabic Grammar & Rhetoric', 'Room 102', 'Mr. Hassan Farid', 'lesson'],
      ['tt-tue-6', 'Tuesday', 6, '12:10', '13:00', 'english', 'English Listening Lab', 'Language Lab', 'Ms. Sarah Kamel', 'lesson'],
      ['tt-wed-1', 'Wednesday', 1, '08:00', '08:50', 'chemistry', 'Chemistry (Cambridge 0620)', 'Room 201', 'Dr. Nadia El-Masry', 'lesson'],
      ['tt-wed-2', 'Wednesday', 2, '08:55', '09:45', 'history', 'History (Egyptian Ministry)', 'Room 105', 'Mrs. Mona Zaki', 'lesson'],
      ['tt-wed-3', 'Wednesday', 3, '09:45', '10:15', null, 'Morning Break', 'Courtyard', '', 'break'],
      ['tt-wed-4', 'Wednesday', 4, '10:15', '11:05', 'physics', 'Physics (Cambridge 0625)', 'Room 202', 'Mr. Karim Adel', 'lesson'],
      ['tt-wed-5', 'Wednesday', 5, '11:10', '12:00', 'mathematics', 'Mathematics (Edexcel 4MA1)', 'Room 204', 'Mr. Tarek Mansour', 'lesson'],
      ['tt-wed-6', 'Wednesday', 6, '12:10', '13:00', 'ict', 'ICT Web Authoring', 'ICT Suite A', 'Eng. Omar Nabil', 'lab'],
      ['tt-thu-1', 'Thursday', 1, '08:00', '08:50', 'english', 'English (Oxford 9280)', 'Room 108', 'Ms. Sarah Kamel', 'lesson'],
      ['tt-thu-2', 'Thursday', 2, '08:55', '09:45', 'arabic', 'Arabic Literature & Essay', 'Room 102', 'Mr. Hassan Farid', 'lesson'],
      ['tt-thu-3', 'Thursday', 3, '09:45', '10:15', null, 'Morning Break', 'Courtyard', '', 'break'],
      ['tt-thu-4', 'Thursday', 4, '10:15', '11:05', 'chemistry', 'Chemistry Practical Titration', 'Sci Lab 2', 'Dr. Nadia El-Masry', 'lab'],
      ['tt-thu-5', 'Thursday', 5, '11:10', '12:00', 'mathematics', 'Mathematics Mock Review', 'Room 204', 'Mr. Tarek Mansour', 'revision'],
      ['tt-thu-6', 'Thursday', 6, '12:10', '13:00', 'physics', 'Physics Practical Skills', 'Physics Lab 1', 'Mr. Karim Adel', 'lab'],
    ];
    for (const s of slots) {
      insertSlot.run(...s, SEED_BASELINE_TS);
    }
  }

  const evtCount = db.prepare('SELECT COUNT(*) as c FROM calendar_events').get() as { c: number };
  if (evtCount.c === 0 && !skipInitialSeed) {
    const insertEvt = db.prepare(`
      INSERT INTO calendar_events (id, title, description, event_date, event_time, category, location, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertEvt.run('evt-1', 'Year 10 IGCSE Parent-Student Mock Briefing', 'Reviewing May/June 2027 statement of entry codes and mock assessment milestones.', isoDateOffset(5), '13:30', 'important_date', 'Main Auditorium', SEED_BASELINE_TS, SEED_BASELINE_TS);
    insertEvt.run('evt-2', 'STEM Past Paper Marathon', 'Peer-led timed paper walkthrough for Cambridge Physics 0625 and Chemistry 0620.', isoDateOffset(9), '14:00', 'class_activity', 'Study Commons', SEED_BASELINE_TS, SEED_BASELINE_TS);
    insertEvt.run('evt-3', 'Cairo Science Museum Academic Trip', 'Applied physics and modern Egyptian history field study trip.', isoDateOffset(14), '08:30', 'school_event', 'Cairo', SEED_BASELINE_TS, SEED_BASELINE_TS);
  }
}

export function calculateAgeFromDob(dobStr: string): number {
  const clean = String(dobStr || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return -1;
  const [yStr, mStr, dStr] = clean.split('-');
  const birthYear = Number(yStr);
  const birthMonth = Number(mStr);
  const birthDay = Number(dStr);

  // Verify real calendar date (prevents e.g. 2010-02-30 rolling over)
  const check = new Date(Date.UTC(birthYear, birthMonth - 1, birthDay));
  if (
    check.getUTCFullYear() !== birthYear ||
    check.getUTCMonth() !== birthMonth - 1 ||
    check.getUTCDate() !== birthDay
  ) {
    return -1;
  }

  const { isoDate } = getCairoMonthDay();
  const [curYear, curMonth, curDay] = isoDate.split('-').map(Number);

  let age = curYear - birthYear;
  if (curMonth < birthMonth || (curMonth === birthMonth && curDay < birthDay)) {
    age--;
  }
  return age;
}

export function getCairoMonthDay(): { monthDay: string; isoDate: string; dayName: string; year: number } {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const isoDate = fmt.format(now);
  const dayName = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Cairo',
    weekday: 'long',
  }).format(now);
  return {
    monthDay: isoDate.slice(5),
    isoDate,
    dayName,
    year: Number(isoDate.slice(0, 4)),
  };
}
