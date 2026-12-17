export type NavPage =
  | 'dashboard'
  | 'profile'
  | 'homework'
  | 'subjects'
  | 'quizzes'
  | 'exams'
  | 'ai-assistant'
  | 'leaderboard'
  | 'study-groups'
  | 'class-community'
  | 'messages'
  | 'directory'
  | 'announcements'
  | 'timetable'
  | 'calendar'
  | 'birthdays'
  | 'settings'
  | 'admin-panel';

export type AccountRole = 'student' | 'admin' | 'super_admin';
export type CommunityStatus = 'active' | 'restricted' | 'suspended';
export type GlobalThemeMode = 'classic' | 'christmas' | 'ramadan' | 'birthday';

export interface GlobalThemeConfig {
  active_theme: GlobalThemeMode;
  birthday_system_enabled: boolean;
  birthday_celebration_headline: string;
  birthday_celebration_message: string;
  updated_at: string;
  updated_by?: string;
}

export interface BirthdayCelebrationStatus {
  shouldCelebrate: boolean;
  matchesToday: boolean;
  alreadyCelebratedThisYear: boolean;
  birthdaySystemEnabled: boolean;
  celebrationYear: number;
  localDate: string;
  recipientName: string;
  ageTurning: number | null;
  headline: string;
  customMessage: string;
}

export interface UserProfile {
  id: string;
  full_name: string;
  email: string;
  firebase_uid?: string | null;
  date_of_birth: string;
  age: number;
  phone: string;
  class_name: string;
  student_number: string | null;
  avatar_url: string;
  about_me: string;
  role: AccountRole;
  birthday_visibility: 'month_day_only' | 'full_day' | 'hidden';
  theme_preference: 'light' | 'dark';
  email_notifications: number;
  whatsapp_notifications: number;
  whatsapp_consent: number;
  birthday_celebrated_year?: number | null;
  points?: number;
  community_status?: CommunityStatus;
  community_restricted_until?: string | null;
  community_restriction_reason?: string;
  messaging_blocked?: number;
  moderation_warnings?: number;
  apple_linked?: boolean;
  google_linked?: boolean;
  has_password?: boolean;
  created_at: string;
  updated_at: string;
}

export interface PublicStudent {
  id: string;
  firebase_uid?: string | null;
  full_name: string;
  class_name: string;
  student_number: string | null;
  avatar_url: string;
  about_me: string;
  role: AccountRole;
  points?: number;
  badges?: string[];
  birthday_visibility: 'month_day_only' | 'full_day' | 'hidden';
  birthday_month_day: string | null;
  is_birthday_today: boolean;
}

export interface AdminStudentNumberRow {
  id: string;
  firebase_uid?: string | null;
  full_name: string;
  class_name: string;
  student_number: string | null;
  role: AccountRole;
  created_at: string;
  updated_at: string;
}

export interface AuthProviderStatus {
  googleSignInEnabled: boolean;
  emailPasswordEnabled: boolean;
  appleSignInEnabled: boolean;
  appleDirectOAuthEnabled?: boolean;
  appleDiagnostics?: {
    directServerOAuthConfigured: boolean;
    firebaseAppleCallbackUrl: string | null;
    directAppleCallbackUrl: string;
  };
  passkeysEnabled: boolean;
  enrolledPasskeyCount: number;
  localStudentEmailPasswordEnabled: boolean;
  projectId: string | null;
}

export interface ChannelStatus {
  smtpConfigured: boolean;
  whatsappConfigured: boolean;
  googleClientConfigured: boolean;
  firebaseConfigured?: boolean;
}

export interface BootstrapStatus extends ChannelStatus {
  hasUsers: boolean;
  hasAdmin: boolean;
  providers?: AuthProviderStatus;
}

export interface Subject {
  id: string;
  name: string;
  board: string;
  code: string;
  accent_color: string;
  description: string;
  sort_order: number;
  lessonCount?: number;
  hwCount?: number;
}

export interface LessonMaterial {
  id: string;
  subject_id: string;
  subject_name?: string;
  board?: string;
  unit: string;
  topic: string;
  chapter: string;
  title: string;
  material_type: 'lesson' | 'worksheet' | 'past_paper' | 'revision_guide' | 'pdf';
  summary: string;
  written_explanation: string;
  step_by_step: string;
  worked_examples: string;
  definitions: string;
  revision_notes: string;
  exam_questions: string;
  attachment_name: string;
  attachment_url: string;
  attachment_mime: string;
  extracted_text?: string;
  created_at: string;
  updated_at: string;
}

export interface HomeworkItem {
  id: string;
  subject_id: string;
  subject_name: string;
  board: string;
  title: string;
  description: string;
  instructions: string;
  attachment_name: string;
  attachment_url: string;
  date_published: string;
  deadline_date: string;
  deadline_time: string;
  completed: boolean;
  completed_at: string | null;
  status: 'Completed' | 'Overdue' | 'Due Today' | 'Upcoming';
}

export interface ExamItem {
  id: string;
  subject_id: string;
  subject_name: string;
  board: string;
  title: string;
  exam_type: string;
  exam_date: string;
  start_time: string;
  duration_minutes: number;
  room: string;
  syllabus_topics: string;
  board_paper_code: string;
}

export interface AnnouncementItem {
  id: string;
  title: string;
  content: string;
  category: 'important' | 'homework' | 'exam' | 'timetable' | 'event' | 'birthday' | 'study_group';
  pinned: number;
  author_name: string;
  created_at: string;
}

export interface TimetableSlot {
  id: string;
  day_of_week: 'Sunday' | 'Monday' | 'Tuesday' | 'Wednesday' | 'Thursday';
  period_number: number;
  start_time: string;
  end_time: string;
  subject_id: string | null;
  subject_name?: string | null;
  board?: string | null;
  label: string;
  room: string;
  teacher_name: string;
  slot_type: 'lesson' | 'lab' | 'break' | 'revision';
}

export interface CalendarEventItem {
  id: string;
  title: string;
  description: string;
  event_date: string;
  event_time: string;
  category: 'school_event' | 'class_activity' | 'important_date';
  location: string;
}

export interface StudyGroup {
  id: string;
  name: string;
  description: string;
  subject_id: string | null;
  subject_name?: string | null;
  created_by: string;
  creator_name: string;
  member_count: number;
  message_count: number;
  is_member: number;
  is_archived?: number;
  archived_at?: string | null;
  archived_reason?: string;
  deleted_message_count?: number;
  created_at: string;
}

export interface GroupMember {
  id: string;
  full_name: string;
  class_name: string;
  student_number: string | null;
  avatar_url: string;
  account_role: AccountRole;
  group_role: 'owner' | 'member';
  joined_at: string;
}

export interface GroupMessage {
  id: string;
  group_id: string;
  sender_id: string;
  sender_name: string;
  sender_avatar: string;
  content: string;
  attachment_name: string;
  attachment_url: string;
  is_announcement: number;
  created_at: string;
}

export interface GroupFile {
  id: string;
  group_id: string;
  uploader_id: string;
  uploader_name: string;
  title: string;
  file_name: string;
  file_url: string;
  file_type: string;
  file_size: number;
  created_at: string;
}

export interface StudySessionItem {
  id: string;
  group_id: string;
  title: string;
  topic: string;
  host_id: string;
  host_name: string;
  status: 'scheduled' | 'active' | 'ended';
  scheduled_for: string | null;
  started_at: string;
  ended_at: string | null;
  pinned_file_id: string | null;
  pinned_file_title?: string | null;
  pinned_file_name?: string | null;
  pinned_file_url?: string | null;
  pinned_file_type?: string | null;
  created_at: string;
}

export interface StudyTimerState {
  group_id: string;
  mode: 'focus' | 'break' | 'custom';
  label: string;
  duration_seconds: number;
  remaining_seconds: number;
  effective_remaining_seconds: number;
  status: 'running' | 'paused';
  started_at: string | null;
  updated_by: string;
  updated_by_name: string;
  updated_at: string;
}

export interface WhiteboardPoint {
  x: number;
  y: number;
}

export type WhiteboardTool = 'pen' | 'highlighter' | 'line' | 'rect' | 'circle' | 'text' | 'eraser';

export interface WhiteboardStroke {
  id: string;
  group_id: string;
  author_id: string;
  author_name: string;
  tool: WhiteboardTool;
  color: string;
  size: number;
  points: WhiteboardPoint[];
  text_content: string;
  created_at: string;
}

export interface CallParticipant {
  userId: string;
  fullName: string;
  avatarUrl: string;
  role: AccountRole;
  audioMuted: boolean;
  videoOff: boolean;
  screenSharing?: boolean;
  joinedAt: string;
}

export interface SuperAdminModeratorLog {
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
}

export interface NotificationItem {
  id: string;
  user_id: string;
  type: string;
  title: string;
  body: string;
  link_page: NavPage;
  link_ref_id: string;
  is_read: number;
  channel_email_status: string;
  channel_whatsapp_status: string;
  created_at: string;
}

export interface BirthdayWish {
  id: string;
  message: string;
  created_at: string;
  sender_id: string;
  sender_name: string;
  sender_avatar: string;
}

export interface AiSourceRef {
  id: string;
  title: string;
  subject: string;
  attachmentName?: string;
}

export interface AiMessage {
  role: 'user' | 'assistant';
  content: string;
  sources?: AiSourceRef[];
}

export interface AiConversation {
  id: string;
  subject_id: string;
  title: string;
  messages_json: string;
  created_at: string;
  updated_at: string;
}

export interface FinalExamConfig {
  final_exam_target_iso: string;
  final_exam_label: string;
  final_exam_zero_message: string;
  class_year_group: string;
  class_programme: string;
  class_session: string;
  class_country: string;
}

export interface QuizSummary {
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
  questionCount: number;
  totalMarks: number;
  myAttemptCount: number;
  myBestPercentage: number | null;
  myBestScore: number | null;
  myLastAttemptAt: string | null;
  isOpenNow: boolean;
  created_at: string;
}

export interface QuizQuestionPublic {
  id: string;
  sort_order: number;
  question_type: 'mcq' | 'true_false' | 'short_answer';
  prompt: string;
  options: string[];
  marks: number;
}

export interface QuizQuestionAdmin extends QuizQuestionPublic {
  correct_answer: string;
  explanation: string;
}

export interface QuizStartPayload {
  attemptId: string;
  startedAt: string;
  durationMinutes: number;
  quiz: QuizSummary;
  questions: QuizQuestionPublic[];
}

export interface QuizGradingItem {
  questionId: string;
  sortOrder: number;
  questionType: 'mcq' | 'true_false' | 'short_answer';
  prompt: string;
  userAnswer: string;
  correctAnswer: string;
  explanation: string;
  marks: number;
  earnedMarks: number;
  isCorrect: boolean;
}

export interface QuizSubmitResult {
  attemptId: string;
  submittedAt: string;
  score: number;
  maxScore: number;
  percentage: number;
  timedOut: boolean;
  pointsAwardedThisAttempt: number;
  duplicateRewardPrevented: boolean;
  totalPoints: number;
  newBadges: string[];
  grading: QuizGradingItem[];
}

export interface QuizAttemptHistoryItem {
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
}

export interface QuizAdminResultRow {
  id: string;
  user_id: string;
  full_name: string;
  student_number: string | null;
  class_name: string;
  score: number;
  max_score: number;
  percentage: number;
  points_awarded: number;
  started_at: string;
  submitted_at: string;
}

export type BadgeRarity = 'common' | 'rare' | 'epic' | 'legendary';
export type BadgeCategory =
  | 'milestone'
  | 'homework'
  | 'quiz'
  | 'study'
  | 'community'
  | 'excellence'
  | 'leadership';

export interface BadgeItem {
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

export interface StudentUnlockedBadge {
  badge_id: string;
  unlocked_at: string;
  awarded_by_name?: string;
  reason_message?: string;
  is_manual?: number;
}

export interface LeaderboardEntry {
  rank: number;
  id: string;
  full_name: string;
  class_name: string;
  student_number: string | null;
  avatar_url: string;
  role: AccountRole;
  points: number;
  badges: string[];
  badgeCount: number;
  homeworkCompleted: number;
  quizzesCompleted: number;
}

export interface PointsLedgerItem {
  id: string;
  action_key: string;
  points: number;
  reason: string;
  category: 'homework' | 'quiz' | 'study' | 'community' | 'bonus';
  previous_points?: number | null;
  new_points?: number | null;
  admin_id?: string | null;
  admin_name?: string;
  tx_type?: 'auto' | 'manual_add' | 'manual_deduct' | 'manual_set' | 'reset';
  created_at: string;
}

export interface RewardAuditEntry {
  id: string;
  idempotency_key: string | null;
  target_user_id: string;
  target_user_name: string;
  target_student_number: string | null;
  action_type:
    | 'points_add'
    | 'points_deduct'
    | 'points_set'
    | 'points_reset'
    | 'badge_award'
    | 'badge_remove'
    | 'badge_create';
  previous_points: number | null;
  points_delta: number | null;
  new_points: number | null;
  badge_id: string | null;
  badge_name: string | null;
  badge_rarity: BadgeRarity | null;
  reason: string;
  admin_id: string;
  admin_name: string;
  created_at: string;
}

export interface RewardStudentSummary {
  id: string;
  full_name: string;
  email: string;
  firebase_uid: string | null;
  student_number: string | null;
  class_name: string;
  avatar_url: string;
  role: AccountRole;
  points: number;
  badges: StudentUnlockedBadge[];
}

export interface RewardCelebrationPayload {
  type: 'points' | 'badge' | 'both' | 'sync';
  pointsDelta: number;
  previousBalance?: number;
  newBalance: number;
  reason: string;
  adminName: string;
  badges: Array<{
    id: string;
    name: string;
    description: string;
    icon: string;
    category: BadgeCategory;
    rarity: BadgeRarity;
    personalMessage: string;
  }>;
  createdAt: string;
}

export interface LeaderboardPayload {
  leaderboard: LeaderboardEntry[];
  badgeCatalog: BadgeItem[];
  myProfileStats: {
    hwDone: number;
    quizCompleted: number;
    quizAce: number;
    aiSessions: number;
    groupsJoined: number;
    filesShared: number;
    points: number;
  };
  myLedger: PointsLedgerItem[];
  myUnlockedBadges: StudentUnlockedBadge[];
}

export interface DashboardPayload {
  cairoDate: string;
  cairoDayName: string;
  timetableDayShown: string;
  todayTimetable: TimetableSlot[];
  homework: HomeworkItem[];
  upcomingExams: ExamItem[];
  announcements: AnnouncementItem[];
  subjects: Subject[];
  recentLessons: LessonMaterial[];
  groupActivity: Array<{
    id: string;
    content: string;
    created_at: string;
    group_id: string;
    group_name: string;
    sender_name: string;
  }>;
  todayBirthdays: PublicStudent[];
  upcomingBirthdays: PublicStudent[];
  finalExamConfig: FinalExamConfig;
  myPoints: number;
  myRank: number;
  myBadgesCount: number;
  availableQuizCount: number;
  leaderboardPreview: Array<{
    rank: number;
    id: string;
    full_name: string;
    student_number: string | null;
    avatar_url: string;
    points: number;
  }>;
}

export interface CommunitySettings {
  community_privacy_notice: string;
  community_direct_messaging_enabled: boolean;
  community_group_creation_enabled: boolean;
  community_file_sharing_enabled: boolean;
  community_regular_admin_can_restrict: boolean;
  community_regular_admin_can_manage_groups: boolean;
}

export interface UserCommunityAccess {
  community_status: CommunityStatus;
  community_restricted_until: string | null;
  community_restriction_reason: string;
  messaging_blocked: boolean;
  moderation_warnings: number;
  canAccessCommunity: boolean;
  canSendMessages: boolean;
}

export interface UserWarningItem {
  id: string;
  user_id?: string;
  student_name?: string;
  student_number?: string | null;
  issued_by_name: string;
  issued_by_role: AccountRole;
  reason: string;
  moderation_case_id: string | null;
  created_at: string;
}

export interface DirectThreadSummary {
  id: string;
  user_a_id: string;
  user_b_id: string;
  peer_id: string;
  peer_firebase_uid?: string | null;
  peer_name: string;
  peer_avatar: string;
  peer_student_number: string | null;
  peer_role: AccountRole;
  last_message: string | null;
  last_message_time: string | null;
  last_message_at: string;
  message_count: number;
}

export interface DirectMessageItem {
  id: string;
  conversation_id: string;
  sender_id: string;
  recipient_id: string;
  sender_name: string;
  sender_avatar?: string;
  content: string;
  attachment_name: string;
  attachment_url: string;
  is_deleted: number;
  deleted_reason?: string;
  created_at: string;
}

export interface ModerationReportCase {
  id: string;
  reporter_id: string;
  reporter_name: string;
  target_type: 'message' | 'direct_message' | 'file' | 'user' | 'group' | 'community_message' | 'community_poll';
  target_id: string;
  reported_user_id: string | null;
  reported_user_name?: string | null;
  reported_user_student_number?: string | null;
  reported_user_role?: AccountRole | null;
  reported_user_community_status?: CommunityStatus | null;
  reported_user_messaging_blocked?: number | null;
  reported_user_warnings?: number | null;
  group_id?: string | null;
  group_name?: string | null;
  group_is_archived?: number | null;
  conversation_id?: string | null;
  content_snapshot?: string;
  attachment_url_snapshot?: string;
  reason: string;
  details: string;
  status: 'open' | 'under_review' | 'escalated' | 'resolved' | 'dismissed';
  escalated_to_super_admin?: number;
  reviewed_by?: string | null;
  reviewed_by_name?: string | null;
  reviewed_by_role?: string | null;
  resolution_action?: string | null;
  resolution_notes?: string | null;
  reviewed_at?: string | null;
  created_at: string;
}

export interface ModerationAuditEntry {
  id: string;
  admin_id: string;
  admin_uid: string | null;
  admin_name: string;
  admin_role: 'super_admin' | 'admin';
  action_performed: string;
  target_type: string;
  target_id: string;
  affected_user_id: string | null;
  affected_user_name: string | null;
  reason: string;
  moderation_case_id: string | null;
  metadata_json: string;
  created_at: string;
}

export interface ModerationCenterPayload {
  reports: ModerationReportCase[];
  warnings: UserWarningItem[];
  auditLogs: ModerationAuditEntry[];
  communitySettings: CommunitySettings;
  permissions: {
    isSuperAdmin: boolean;
    canRestrictCommunity: boolean;
    canManageGroupMembers: boolean;
    canInspectAllMessages: boolean;
    canRestoreContent: boolean;
    canDeleteStudentAccounts: boolean;
    canEditSecuritySettings: boolean;
  };
}

export interface SuperAdminCommunityOverview {
  settings: CommunitySettings;
  students: Array<{
    id: string;
    full_name: string;
    email: string;
    student_number: string | null;
    role: AccountRole;
    avatar_url: string;
    community_status: CommunityStatus;
    community_restricted_until: string | null;
    community_restriction_reason: string;
    messaging_blocked: number;
    moderation_warnings: number;
  }>;
  groups: StudyGroup[];
  deletedItems: {
    groupMessages: Array<{
      id: string;
      group_id: string;
      group_name: string;
      sender_name: string;
      content: string;
      deleted_reason: string;
      deleted_at: string;
    }>;
    groupFiles: Array<{
      id: string;
      group_id: string;
      group_name: string;
      uploader_name: string;
      title: string;
      file_name: string;
      deleted_reason: string;
      deleted_at: string;
    }>;
    directMessages: Array<{
      id: string;
      conversation_id: string;
      sender_name: string;
      recipient_name: string;
      content: string;
      deleted_reason: string;
      deleted_at: string;
    }>;
  };
  auditLogs: ModerationAuditEntry[];
  adminActivitySummary: Array<{
    admin_id: string;
    admin_uid: string | null;
    admin_name: string;
    admin_role: string;
    action_count: number;
    last_action_at: string;
  }>;
}

// ==================== CLASS COMMUNITY (WHATSAPP-STYLE MAIN GROUP) ====================

export type ClassCommunityMessageType = 'text' | 'file' | 'voice' | 'poll' | 'system';

export interface ClassCommunitySettings {
  id: string;
  name: string;
  description: string;
  avatar_url: string;
  allow_student_posts: boolean;
  allow_file_sharing: boolean;
  allow_voice_notes: boolean;
  allow_polls: boolean;
  allow_reactions: boolean;
  require_student_number_to_post: boolean;
  updated_at: string;
  updated_by?: string | null;
  updated_by_name?: string;
}

export interface ClassCommunityModerator {
  user_id: string;
  full_name: string;
  avatar_url: string;
  student_number: string | null;
  role: AccountRole;
  assigned_by_name: string;
  assigned_at: string;
}

export interface ClassCommunityMember {
  id: string;
  firebase_uid?: string | null;
  full_name: string;
  avatar_url: string;
  student_number: string | null;
  class_name: string;
  role: AccountRole;
  is_moderator: boolean;
  is_online: boolean;
  membership_status: 'active' | 'muted' | 'removed';
  community_status: CommunityStatus;
  messaging_blocked: boolean;
}

export interface ClassCommunityAttachment {
  fileId: string;
  fileName: string;
  fileUrl: string;
  mimeType: string;
  size: number;
  category: 'image' | 'pdf' | 'word' | 'powerpoint' | 'excel' | 'document';
}

export interface ClassCommunityVoiceNote {
  fileId: string;
  fileName: string;
  fileUrl: string;
  mimeType: string;
  size: number;
  durationSeconds: number;
}

export interface ClassCommunityReactionSummary {
  emoji: string;
  count: number;
  userIds: string[];
  userNames: string[];
  reactedByMe: boolean;
}

export interface ClassCommunityPollVoter {
  id: string;
  fullName: string;
  avatarUrl: string;
}

export interface ClassCommunityPollOption {
  id: string;
  optionText: string;
  sortOrder: number;
  voteCount: number;
  votedByMe: boolean;
  voters: ClassCommunityPollVoter[];
}

export interface ClassCommunityPoll {
  id: string;
  groupId: string;
  messageId: string;
  question: string;
  description: string;
  allowMultiple: boolean;
  isAnonymous: boolean;
  allowVoteChange: boolean;
  closesAt: string | null;
  isClosed: boolean;
  createdById: string;
  createdByName: string;
  createdAt: string;
  totalVotes: number;
  uniqueVoterCount: number;
  options: ClassCommunityPollOption[];
}

export interface ClassCommunityReplyPreview {
  id: string;
  senderId: string;
  senderName: string;
  messageType: ClassCommunityMessageType;
  contentPreview: string;
  isDeleted: boolean;
}

export interface ClassCommunityLinkPreview {
  url: string;
  domain: string;
  title: string;
}

export interface ClassCommunityMessage {
  id: string;
  groupId: string;
  senderId: string;
  senderName: string;
  senderAvatar: string;
  senderRole: AccountRole;
  senderIsModerator: boolean;
  messageType: ClassCommunityMessageType;
  content: string;
  replyToId: string | null;
  replyTo: ClassCommunityReplyPreview | null;
  forwardedFromId: string | null;
  forwardedFromSenderName: string;
  mentions: Array<{ id: string; fullName: string }>;
  attachment: ClassCommunityAttachment | null;
  voiceNote: ClassCommunityVoiceNote | null;
  poll: ClassCommunityPoll | null;
  linkPreview: ClassCommunityLinkPreview | null;
  reactions: ClassCommunityReactionSummary[];
  isImportant: boolean;
  isPinned: boolean;
  pinnedByName: string;
  pinnedAt: string | null;
  isEdited: boolean;
  editedAt: string | null;
  isDeleted: boolean;
  deletedReason: string;
  deliveryStatus: 'sent' | 'delivered' | 'read';
  readByCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ClassCommunityNotificationPrefs {
  muteAll: boolean;
  notifyMessages: boolean;
  notifyMentions: boolean;
  notifyReplies: boolean;
  notifyPolls: boolean;
  notifyFiles: boolean;
  notifyPins: boolean;
}

export interface ClassCommunityPermissions {
  isSuperAdmin: boolean;
  isAdmin: boolean;
  isModerator: boolean;
  canAccess: boolean;
  canPost: boolean;
  canShareFiles: boolean;
  canSendVoice: boolean;
  canCreatePolls: boolean;
  canReact: boolean;
  canModerateMessages: boolean;
  canPinMessages: boolean;
  canEditSettings: boolean;
  canManageModerators: boolean;
  canManageMembers: boolean;
  membershipStatus: 'active' | 'muted' | 'removed';
  accessStatus: CommunityStatus;
  restrictionReason: string;
}

export interface ClassCommunityGroupItem {
  id: string;
  name: string;
  description: string;
  avatar_url: string;
  is_private: boolean;
  member_count: number;
  unread_count: number;
}

export interface ClassCommunityBootstrapPayload {
  group: ClassCommunitySettings;
  members: ClassCommunityMember[];
  totalMembersCount: number;
  onlineUserIds: string[];
  moderators: ClassCommunityModerator[];
  pinnedMessages: ClassCommunityMessage[];
  permissions: ClassCommunityPermissions;
  notificationPrefs: ClassCommunityNotificationPrefs;
  unreadCount: number;
  lastReadMessageId: string | null;
  lastReadAt: string | null;
  availableGroups?: ClassCommunityGroupItem[];
  activeGroupId?: string;
}



