import React, { useEffect, useState } from 'react';
import {
  ArrowUpDown,
  Award,
  Bell,
  BookOpen,
  Cake,
  Calendar,
  CheckCircle2,
  Clock,
  Crown,
  Database,
  Edit3,
  FileText,
  GraduationCap,
  Hash,
  HelpCircle,
  History,
  KeyRound,
  LogOut,
  Megaphone,
  Paperclip,
  Pin,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Trophy,
  Upload,
  Users,
} from 'lucide-react';
import { apiRequest, uploadFile } from '../lib/api';
import {
  logAdminAuditToFirestore,
  saveAnnouncementToFirestore,
  saveCalendarEventToFirestore,
  saveClassSettingsToFirestore,
  saveExamToFirestore,
  saveHomeworkToFirestore,
  saveLessonToFirestore,
  saveModerationCaseToFirestore,
  saveQuizToFirestore,
  saveStudyGroupToFirestore,
  saveSubjectToFirestore,
  saveSystemBackupToFirestore,
  saveTimetableSlotToFirestore,
  saveUploadedFileToFirestore,
  syncSnapshotToFirestore,
} from '../lib/cloudPersistence';
import { syncAdminRegistryInFirestore } from '../lib/firebase';
import {
  EGYPT_COUNTRY_CODE,
  formatRoleLabel,
  formatStudentNumberLabel,
  getPhoneInputDisplayValue,
  isAdminRole,
  isSuperAdminRole,
  validateAndNormalizeEgyptianPhone,
} from '../lib/phone';
import type {
  AnnouncementItem,
  CalendarEventItem,
  ExamItem,
  FinalExamConfig,
  GlobalThemeConfig,
  HomeworkItem,
  LessonMaterial,
  NavPage,
  QuizSummary,
  StudyGroup,
  Subject,
  TimetableSlot,
  UserProfile,
} from '../types';
import ConfirmActionModal from './ConfirmActionModal';
import { EgyptianPhoneInput } from './EgyptianPhoneInput';
import { CommunityModerationCenter } from './CommunityModerationCenter';
import { StudentNumberManager } from './StudentNumberManager';
import { StudentRewardsManager } from './StudentRewardsManager';
import { SuperAdminCommunityManager } from './SuperAdminCommunityManager';
import { SuperAdminThemeControlCenter } from './SuperAdminThemeControlCenter';

interface AdminControlPanelViewProps {
  user: UserProfile;
  onNavigate: (page: NavPage, contextId?: string) => void;
  onUserUpdated: (u: UserProfile) => void;
  globalTheme: GlobalThemeConfig;
  onGlobalThemeUpdated: (next: GlobalThemeConfig) => void;
  onLogout?: () => void;
}

type AdminTab =
  | 'overview'
  | 'students'
  | 'student-numbers'
  | 'roles'
  | 'homework'
  | 'subjects'
  | 'uploads'
  | 'timetable'
  | 'exams'
  | 'quizzes'
  | 'leaderboard'
  | 'announcements'
  | 'moderation'
  | 'community-control'
  | 'birthdays-settings'
  | 'recovery';

interface UploadedFileRow {
  id?: string;
  filename: string;
  originalName?: string;
  url: string;
  size: number;
  modifiedAt: string;
}

type RestoreEntityType =
  | 'user'
  | 'subject'
  | 'lesson'
  | 'homework'
  | 'quiz'
  | 'exam'
  | 'announcement'
  | 'timetable_slot'
  | 'calendar_event'
  | 'study_group'
  | 'uploaded_file'
  | 'custom_badge';

interface DeletedRecordsPayload {
  users: Array<{ id: string; full_name: string; email: string; student_number: string | null; role: string; deleted_at: string; deleted_by: string }>;
  subjects: Array<{ id: string; name: string; board: string; deleted_at: string; deleted_by: string }>;
  lessons: Array<{ id: string; subject_id: string; title: string; topic: string; deleted_at: string; deleted_by: string }>;
  homework: Array<{ id: string; subject_id: string; title: string; deadline_date: string; deleted_at: string; deleted_by: string }>;
  quizzes: Array<{ id: string; subject_id: string; title: string; topic: string; deleted_at: string; deleted_by: string }>;
  exams: Array<{ id: string; subject_id: string; title: string; exam_date: string; deleted_at: string; deleted_by: string }>;
  announcements: Array<{ id: string; title: string; category: string; deleted_at: string; deleted_by: string }>;
  timetable_slots: Array<{ id: string; day_of_week: string; period_number: number; custom_label: string; deleted_at: string; deleted_by: string }>;
  calendar_events: Array<{ id: string; title: string; event_date: string; deleted_at: string; deleted_by: string }>;
  study_groups: Array<{ id: string; name: string; deleted_at: string; deleted_by: string }>;
  uploaded_files: Array<{ id: string; file_name: string; storage_path: string; deleted_at: string; deleted_by: string }>;
  custom_badges: Array<{ id: string; name: string; rarity: string; deleted_at: string; deleted_by: string }>;
}

interface AdminAuditLogRow {
  id: string;
  admin_name: string;
  admin_role: string;
  action_type: string;
  entity_type: string;
  entity_id: string;
  entity_title: string;
  details: string;
  created_at: string;
}

interface ModerationReportRow {
  id: string;
  reporter_name: string;
  target_type: string;
  target_id: string;
  reason: string;
  details: string;
  status: 'open' | 'escalated' | 'resolved' | 'dismissed';
  created_at: string;
}

const TABS: Array<{ id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Overview', icon: ShieldCheck },
  { id: 'students', label: 'Students & Profiles', icon: Users },
  { id: 'student-numbers', label: 'Student Numbers', icon: Hash },
  { id: 'roles', label: 'Admin Roles', icon: Crown },
  { id: 'homework', label: 'Homework', icon: Clock },
  { id: 'subjects', label: 'Subjects & Lessons', icon: BookOpen },
  { id: 'uploads', label: 'PDFs & Files', icon: FileText },
  { id: 'timetable', label: 'Timetable & Events', icon: Calendar },
  { id: 'exams', label: 'Exams & Countdown', icon: Award },
  { id: 'quizzes', label: 'Pop Quizzes', icon: HelpCircle },
  { id: 'leaderboard', label: 'Student Rewards', icon: Trophy },
  { id: 'announcements', label: 'Announcements', icon: Megaphone },
  { id: 'moderation', label: 'Moderation Center', icon: ShieldAlert },
  { id: 'community-control', label: 'Community Management', icon: Crown },
  { id: 'birthdays-settings', label: 'Birthdays & Settings', icon: Settings },
  { id: 'recovery', label: 'Recovery & Backups', icon: Database },
];

export const AdminControlPanelView: React.FC<AdminControlPanelViewProps> = ({
  user,
  onNavigate,
  onUserUpdated,
  globalTheme,
  onGlobalThemeUpdated,
  onLogout,
}) => {
  if (!isAdminRole(user.role)) {
    return (
      <div className="bg-white dark:bg-zinc-900 border border-red-200 dark:border-red-900 rounded-2xl p-8 text-center space-y-2">
        <ShieldAlert className="w-8 h-8 text-red-600 mx-auto" />
        <h2 className="font-display text-lg font-bold">Access Restricted</h2>
        <p className="text-xs text-slate-500 dark:text-zinc-400">
          Administrative privileges are required to view the Admin Control Panel.
        </p>
      </div>
    );
  }

  const isSuperAdmin = isSuperAdminRole(user.role);
  const [tab, setTab] = useState<AdminTab>('overview');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Data stores
  const [students, setStudents] = useState<UserProfile[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [lessons, setLessons] = useState<LessonMaterial[]>([]);
  const [homework, setHomework] = useState<HomeworkItem[]>([]);
  const [exams, setExams] = useState<ExamItem[]>([]);
  const [quizzes, setQuizzes] = useState<QuizSummary[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [timetable, setTimetable] = useState<TimetableSlot[]>([]);
  const [events, setEvents] = useState<CalendarEventItem[]>([]);
  const [groups, setGroups] = useState<StudyGroup[]>([]);
  const [reports, setReports] = useState<ModerationReportRow[]>([]);
  const [uploads, setUploads] = useState<UploadedFileRow[]>([]);
  const [deletedData, setDeletedData] = useState<DeletedRecordsPayload | null>(null);
  const [adminAuditLogs, setAdminAuditLogs] = useState<AdminAuditLogRow[]>([]);
  const [backingUpCloud, setBackingUpCloud] = useState(false);
  const [confirmLoading, setConfirmLoading] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    variant: 'danger' | 'warning' | 'restore';
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [classSettings, setClassSettings] = useState<FinalExamConfig>({
    final_exam_target_iso: '',
    final_exam_label: 'Final IGCSE May/June 2027 Examinations',
    final_exam_zero_message: 'IGCSE May/June 2027 Examinations have commenced — Best wishes to Class 10 D!',
    class_year_group: 'Year 10',
    class_programme: 'IGCSE',
    class_session: 'May/June 2027',
    class_country: 'Egypt',
  });

  // Search & editing states
  const [studentQuery, setStudentQuery] = useState('');
  const [studentSortBy, setStudentSortBy] = useState<'name' | 'number' | 'age' | 'date' | 'role'>('name');
  const [studentSortOrder, setStudentSortOrder] = useState<'asc' | 'desc'>('asc');
  const [editingStudent, setEditingStudent] = useState<UserProfile | null>(null);
  const [editStuName, setEditStuName] = useState('');
  const [editStuClass, setEditStuClass] = useState('');
  const [editStuDob, setEditStuDob] = useState('');
  const [editStuCountry, setEditStuCountry] = useState(EGYPT_COUNTRY_CODE);
  const [editStuPhone, setEditStuPhone] = useState('');
  const [editStuAbout, setEditStuAbout] = useState('');
  const [editStuBdayVis, setEditStuBdayVis] = useState<UserProfile['birthday_visibility']>('month_day_only');
  const [resetPwStudentId, setResetPwStudentId] = useState('');
  const [resetPwValue, setResetPwValue] = useState('');
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [creatingAdmin, setCreatingAdmin] = useState(false);
  const [syncingClaims, setSyncingClaims] = useState(false);
  const [claimsStatusMsg, setClaimsStatusMsg] = useState('');

  // Homework form
  const [editingHwId, setEditingHwId] = useState<string | null>(null);
  const [hwSubject, setHwSubject] = useState('');
  const [hwTitle, setHwTitle] = useState('');
  const [hwDesc, setHwDesc] = useState('');
  const [hwInstr, setHwInstr] = useState('');
  const [hwDate, setHwDate] = useState('');
  const [hwTime, setHwTime] = useState('23:59');
  const [hwAttName, setHwAttName] = useState('');
  const [hwAttUrl, setHwAttUrl] = useState('');

  // Subject form
  const [editingSubjId, setEditingSubjId] = useState<string | null>(null);
  const [subjName, setSubjName] = useState('');
  const [subjBoard, setSubjBoard] = useState('');
  const [subjCode, setSubjCode] = useState('');
  const [subjColor, setSubjColor] = useState('#1D4ED8');
  const [subjDesc, setSubjDesc] = useState('');

  // Lesson/PDF form
  const [editingLessonId, setEditingLessonId] = useState<string | null>(null);
  const [lesSubj, setLesSubj] = useState('');
  const [lesTitle, setLesTitle] = useState('');
  const [lesUnit, setLesUnit] = useState('');
  const [lesChapter, setLesChapter] = useState('');
  const [lesTopic, setLesTopic] = useState('');
  const [lesType, setLesType] = useState<LessonMaterial['material_type']>('worksheet');
  const [lesSummary, setLesSummary] = useState('');
  const [lesAttName, setLesAttName] = useState('');
  const [lesAttUrl, setLesAttUrl] = useState('');
  const [lesAttMime, setLesAttMime] = useState('');
  const [lesExtractedText, setLesExtractedText] = useState('');

  // Timetable & Event forms
  const [editingSlotId, setEditingSlotId] = useState<string | null>(null);
  const [ttDay, setTtDay] = useState<TimetableSlot['day_of_week']>('Sunday');
  const [ttPeriod, setTtPeriod] = useState(1);
  const [ttStart, setTtStart] = useState('08:00');
  const [ttEnd, setTtEnd] = useState('08:50');
  const [ttSubj, setTtSubj] = useState('');
  const [ttLabel, setTtLabel] = useState('');
  const [ttRoom, setTtRoom] = useState('');
  const [ttTeacher, setTtTeacher] = useState('');
  const [ttType, setTtType] = useState<TimetableSlot['slot_type']>('lesson');

  const [editingEvtId, setEditingEvtId] = useState<string | null>(null);
  const [evtTitle, setEvtTitle] = useState('');
  const [evtDate, setEvtDate] = useState('');
  const [evtTime, setEvtTime] = useState('09:00');
  const [evtCat, setEvtCat] = useState<CalendarEventItem['category']>('school_event');
  const [evtLoc, setEvtLoc] = useState('');
  const [evtDesc, setEvtDesc] = useState('');

  // Exam & Countdown forms
  const [editingExamId, setEditingExamId] = useState<string | null>(null);
  const [exSubj, setExSubj] = useState('');
  const [exTitle, setExTitle] = useState('');
  const [exType, setExType] = useState('Mock Exam');
  const [exDate, setExDate] = useState('');
  const [exStart, setExStart] = useState('09:00');
  const [exDur, setExDur] = useState(90);
  const [exRoom, setExRoom] = useState('');
  const [exCode, setExCode] = useState('');
  const [exTopics, setExTopics] = useState('');
  const [countdownLocal, setCountdownLocal] = useState('');

  // Announcements form
  const [editingAnnId, setEditingAnnId] = useState<string | null>(null);
  const [annTitle, setAnnTitle] = useState('');
  const [annContent, setAnnContent] = useState('');
  const [annCat, setAnnCat] = useState<AnnouncementItem['category']>('important');
  const [annPinned, setAnnPinned] = useState(false);

  // Study groups edit
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [grpName, setGrpName] = useState('');
  const [grpDesc, setGrpDesc] = useState('');

  // Birthdays & Broadcast
  const [bdayStudentId, setBdayStudentId] = useState('');
  const [bdayMessage, setBdayMessage] = useState('');
  const [broadcastTitle, setBroadcastTitle] = useState('');
  const [broadcastBody, setBroadcastBody] = useState('');

  async function loadAllAdminData() {
    setLoading(true);
    try {
      const [
        stuRes,
        subjRes,
        lesRes,
        hwRes,
        exRes,
        qzRes,
        annRes,
        ttRes,
        evtRes,
        grpRes,
        repRes,
        uplRes,
        cfgRes,
        delRes,
      ] = await Promise.all([
        apiRequest<{ students: UserProfile[] }>('/api/admin/students'),
        apiRequest<{ subjects: Subject[] }>('/api/subjects'),
        apiRequest<{ lessons: LessonMaterial[] }>('/api/lessons'),
        apiRequest<{ homework: HomeworkItem[] }>('/api/homework'),
        apiRequest<{ exams: ExamItem[] }>('/api/exams'),
        apiRequest<{ quizzes: QuizSummary[] }>('/api/quizzes'),
        apiRequest<{ announcements: AnnouncementItem[] }>('/api/announcements'),
        apiRequest<{ slots: TimetableSlot[] }>('/api/timetable'),
        apiRequest<{ events: CalendarEventItem[] }>('/api/calendar-events'),
        apiRequest<{ groups: StudyGroup[] }>('/api/study-groups'),
        apiRequest<{ reports: ModerationReportRow[] }>('/api/admin/reports'),
        apiRequest<{ files: UploadedFileRow[] }>('/api/admin/uploads'),
        apiRequest<FinalExamConfig>('/api/class-settings'),
        apiRequest<{ deleted: DeletedRecordsPayload; auditLogs: AdminAuditLogRow[] }>('/api/admin/deleted-records').catch(() => null),
      ]);

      setStudents(stuRes.students);
      setSubjects(subjRes.subjects);
      setLessons(lesRes.lessons);
      setHomework(hwRes.homework);
      setExams(exRes.exams);
      setQuizzes(qzRes.quizzes);
      setAnnouncements(annRes.announcements);
      setTimetable(ttRes.slots);
      setEvents(evtRes.events);
      setGroups(grpRes.groups);
      setReports(repRes.reports);
      setUploads(uplRes.files);
      setClassSettings(cfgRes);
      if (delRes) {
        setDeletedData(delRes.deleted);
        setAdminAuditLogs(delRes.auditLogs || []);
      }

      if (cfgRes.final_exam_target_iso) {
        const d = new Date(cfgRes.final_exam_target_iso);
        if (!Number.isNaN(d.getTime())) {
          const pad = (n: number) => String(n).padStart(2, '0');
          setCountdownLocal(
            `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
          );
        }
      }

      const defaultSubj = subjRes.subjects[0]?.id || '';
      if (!hwSubject && defaultSubj) setHwSubject(defaultSubj);
      if (!lesSubj && defaultSubj) setLesSubj(defaultSubj);
      if (!exSubj && defaultSubj) setExSubj(defaultSubj);
      if (!bdayStudentId && stuRes.students[0]?.id) setBdayStudentId(stuRes.students[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load Admin Control Panel data.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAllAdminData();
  }, []);

  function clearFeedback() {
    setError('');
    setNotice('');
  }

  // ==================== STUDENT ACCOUNTS & ROLES ====================
  function openEditStudent(s: UserProfile) {
    setEditingStudent(s);
    setEditStuName(s.full_name);
    setEditStuClass(s.class_name);
    setEditStuDob(s.date_of_birth);
    setEditStuCountry(EGYPT_COUNTRY_CODE);
    setEditStuPhone(getPhoneInputDisplayValue(s.phone));
    setEditStuAbout(s.about_me || '');
    setEditStuBdayVis(s.birthday_visibility);
    clearFeedback();
  }

  async function saveEditedStudent(e: React.FormEvent) {
    e.preventDefault();
    if (!editingStudent) return;
    clearFeedback();
    const phoneRes = validateAndNormalizeEgyptianPhone(editStuPhone, editStuCountry);
    if (!phoneRes.valid) {
      setError(phoneRes.error || 'Invalid Egyptian mobile number.');
      return;
    }
    try {
      const res = await apiRequest<{ student: UserProfile }>(`/api/admin/students/${editingStudent.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          full_name: editStuName.trim(),
          class_name: editStuClass.trim(),
          date_of_birth: editStuDob,
          country_code: editStuCountry,
          phone: phoneRes.normalized,
          about_me: editStuAbout,
          birthday_visibility: editStuBdayVis,
        }),
      });
      if (res.student.id === user.id) {
        onUserUpdated(res.student);
      }
      setEditingStudent(null);
      setNotice(`Updated profile for ${res.student.full_name}.`);
      await loadAllAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update student account.');
    }
  }

  function requestDeleteStudentAccount(s: UserProfile) {
    setPendingConfirm({
      title: `Archive Account for ${s.full_name}?`,
      description: 'The account will be archived instead of permanently erased and can be restored from Recovery & Backups if needed.',
      confirmLabel: 'Archive Account',
      variant: 'danger',
      onConfirm: async () => {
        clearFeedback();
        try {
          await apiRequest(`/api/admin/students/${s.id}`, { method: 'DELETE' });
          void logAdminAuditToFirestore({
            adminRole: isSuperAdmin ? 'super_admin' : 'admin',
            actionType: 'soft_delete',
            entityType: 'user',
            entityId: s.id,
            summary: `Archived account: ${s.full_name} (${s.email})`,
          });
          setNotice(`Archived student account: ${s.full_name}.`);
          await loadAllAdminData();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not archive student account.');
        }
      },
    });
  }

  async function submitAdminPasswordReset(e: React.FormEvent) {
    e.preventDefault();
    if (!resetPwStudentId) return;
    clearFeedback();
    try {
      await apiRequest(`/api/admin/students/${resetPwStudentId}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ newPassword: resetPwValue }),
      });
      setResetPwStudentId('');
      setResetPwValue('');
      setNotice('Temporary password issued and existing sessions revoked.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset password.');
    }
  }

  async function handleRoleChange(target: UserProfile, nextRole: 'admin' | 'student') {
    clearFeedback();
    try {
      await apiRequest(`/api/admin/students/${target.id}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role: nextRole }),
      });
      if (target.firebase_uid) {
        await syncAdminRegistryInFirestore(target.firebase_uid, target.email, nextRole).catch(() => {});
      }
      setNotice(`${target.full_name} is now ${nextRole === 'admin' ? 'Class Administrator' : 'Regular Student'}.`);
      await loadAllAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Role update failed.');
    }
  }

  async function handleCreateRegularAdmin(e: React.FormEvent) {
    e.preventDefault();
    clearFeedback();
    setCreatingAdmin(true);
    try {
      const res = await apiRequest<{ admin: UserProfile; firebaseClaimsSynced: boolean }>('/api/super-admin/admins', {
        method: 'POST',
        body: JSON.stringify({
          fullName: newAdminName.trim(),
          email: newAdminEmail.trim().toLowerCase(),
          password: newAdminPassword,
        }),
      });
      setNewAdminName('');
      setNewAdminEmail('');
      setNewAdminPassword('');
      setNotice(
        `Created Regular Administrator ${res.admin.full_name}${res.firebaseClaimsSynced ? ' (Firebase custom claims synced).' : '.'}`
      );
      await loadAllAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create Regular Administrator.');
    } finally {
      setCreatingAdmin(false);
    }
  }

  async function handleSyncFirebaseClaims() {
    clearFeedback();
    setSyncingClaims(true);
    try {
      const res = await apiRequest<{
        configured: boolean;
        iamReady: boolean;
        hasCustomClaims: boolean;
        message: string;
      }>('/api/super-admin/firebase/sync-claims', { method: 'POST' });
      setClaimsStatusMsg(res.message);
      if (res.iamReady && res.hasCustomClaims) {
        setNotice(res.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not check Firebase Admin claims.');
    } finally {
      setSyncingClaims(false);
    }
  }

  // ==================== HOMEWORK ====================
  async function saveHomework(e: React.FormEvent) {
    e.preventDefault();
    clearFeedback();
    try {
      const payload = {
        subject_id: hwSubject,
        title: hwTitle.trim(),
        description: hwDesc.trim(),
        instructions: hwInstr.trim(),
        deadline_date: hwDate,
        deadline_time: hwTime,
        attachment_name: hwAttName,
        attachment_url: hwAttUrl,
      };
      const subj = subjects.find((s) => s.id === hwSubject);
      const actorRole = isSuperAdmin ? 'super_admin' : 'admin';
      if (editingHwId) {
        await apiRequest(`/api/homework/${editingHwId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        await Promise.all([
          saveHomeworkToFirestore({
            id: editingHwId,
            ...payload,
            subject_name: subj?.name || 'IGCSE Subject',
            board: subj?.board || 'Cambridge IGCSE',
          }),
          logAdminAuditToFirestore({
            adminRole: actorRole,
            actionType: 'update',
            entityType: 'homework',
            entityId: editingHwId,
            summary: `Updated homework "${payload.title}"`,
          }),
        ]);
        setNotice('Homework updated and synced to Firebase.');
      } else {
        const created = await apiRequest<{ id: string }>('/api/homework', { method: 'POST', body: JSON.stringify(payload) });
        await Promise.all([
          saveHomeworkToFirestore({
            id: created.id,
            ...payload,
            subject_name: subj?.name || 'IGCSE Subject',
            board: subj?.board || 'Cambridge IGCSE',
            date_published: new Date().toISOString().slice(0, 10),
          }),
          logAdminAuditToFirestore({
            adminRole: actorRole,
            actionType: 'create',
            entityType: 'homework',
            entityId: created.id,
            summary: `Published homework "${payload.title}"`,
          }),
        ]);
        setNotice('Homework published, synced to Firebase, and students notified.');
      }
      setEditingHwId(null);
      setHwTitle('');
      setHwDesc('');
      setHwInstr('');
      setHwAttName('');
      setHwAttUrl('');
      await loadAllAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save homework.');
    }
  }

  function requestDeleteHomework(h: HomeworkItem) {
    setPendingConfirm({
      title: `Archive Homework "${h.title}"?`,
      description: 'Archiving removes this assignment from the active homework list. It can be restored at any time from Recovery & Backups.',
      confirmLabel: 'Archive Homework',
      variant: 'danger',
      onConfirm: async () => {
        clearFeedback();
        try {
          await apiRequest(`/api/homework/${h.id}`, { method: 'DELETE' });
          await Promise.all([
            saveHomeworkToFirestore(h, { isDeleted: true }),
            logAdminAuditToFirestore({
              adminRole: isSuperAdmin ? 'super_admin' : 'admin',
              actionType: 'soft_delete',
              entityType: 'homework',
              entityId: h.id,
              summary: `Archived homework "${h.title}"`,
            }),
          ]);
          setNotice('Homework archived and backed up to Recovery Vault.');
          await loadAllAdminData();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not archive homework.');
        }
      },
    });
  }

  // ==================== SUBJECTS & LESSONS ====================
  async function saveSubject(e: React.FormEvent) {
    e.preventDefault();
    clearFeedback();
    try {
      const payload = {
        name: subjName.trim(),
        board: subjBoard.trim(),
        code: subjCode.trim(),
        accent_color: subjColor,
        description: subjDesc.trim(),
      };
      const actorRole = isSuperAdmin ? 'super_admin' : 'admin';
      if (editingSubjId) {
        await apiRequest(`/api/subjects/${editingSubjId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        await Promise.all([
          saveSubjectToFirestore({ id: editingSubjId, ...payload }),
          logAdminAuditToFirestore({
            adminRole: actorRole,
            actionType: 'update',
            entityType: 'subject',
            entityId: editingSubjId,
            summary: `Updated subject "${payload.name}"`,
          }),
        ]);
        setNotice('Subject updated and synced to Firebase.');
      } else {
        const created = await apiRequest<{ id: string }>('/api/subjects', { method: 'POST', body: JSON.stringify(payload) });
        await Promise.all([
          saveSubjectToFirestore({ id: created.id, ...payload }),
          logAdminAuditToFirestore({
            adminRole: actorRole,
            actionType: 'create',
            entityType: 'subject',
            entityId: created.id,
            summary: `Created subject "${payload.name}"`,
          }),
        ]);
        setNotice('Subject created and synced to Firebase.');
      }
      setEditingSubjId(null);
      setSubjName('');
      setSubjBoard('');
      setSubjCode('');
      setSubjDesc('');
      await loadAllAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save subject.');
    }
  }

  function requestDeleteSubject(s: Subject) {
    setPendingConfirm({
      title: `Archive Subject "${s.name}"?`,
      description: 'Archiving hides this subject from active views while preserving all records for recovery.',
      confirmLabel: 'Archive Subject',
      variant: 'danger',
      onConfirm: async () => {
        clearFeedback();
        try {
          await apiRequest(`/api/subjects/${s.id}`, { method: 'DELETE' });
          await Promise.all([
            saveSubjectToFirestore(s, true),
            logAdminAuditToFirestore({
              adminRole: isSuperAdmin ? 'super_admin' : 'admin',
              actionType: 'soft_delete',
              entityType: 'subject',
              entityId: s.id,
              summary: `Archived subject "${s.name}"`,
            }),
          ]);
          setNotice('Subject archived.');
          await loadAllAdminData();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not archive subject.');
        }
      },
    });
  }

  async function saveLesson(e: React.FormEvent) {
    e.preventDefault();
    clearFeedback();
    try {
      const payload = {
        subject_id: lesSubj,
        title: lesTitle.trim(),
        unit: lesUnit.trim() || 'Unit 1',
        chapter: lesChapter.trim() || 'Chapter 1',
        topic: lesTopic.trim() || 'Core Syllabus',
        material_type: lesType,
        summary: lesSummary.trim(),
        attachment_name: lesAttName,
        attachment_url: lesAttUrl,
        attachment_mime: lesAttMime,
        extracted_text: lesExtractedText,
      };
      const actorRole = isSuperAdmin ? 'super_admin' : 'admin';
      if (editingLessonId) {
        await apiRequest(`/api/lessons/${editingLessonId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        await Promise.all([
          saveLessonToFirestore({ id: editingLessonId, ...payload }),
          logAdminAuditToFirestore({
            adminRole: actorRole,
            actionType: 'update',
            entityType: 'lesson',
            entityId: editingLessonId,
            summary: `Updated lesson material "${payload.title}"`,
          }),
        ]);
        setNotice('Lesson / worksheet updated and synced to Firebase.');
      } else {
        const created = await apiRequest<{ id: string }>('/api/lessons', { method: 'POST', body: JSON.stringify(payload) });
        await Promise.all([
          saveLessonToFirestore({ id: created.id, ...payload }),
          logAdminAuditToFirestore({
            adminRole: actorRole,
            actionType: 'create',
            entityType: 'lesson',
            entityId: created.id,
            summary: `Published lesson material "${payload.title}"`,
          }),
        ]);
        setNotice('Lesson / worksheet published and synced to Firebase.');
      }
      setEditingLessonId(null);
      setLesTitle('');
      setLesUnit('');
      setLesChapter('');
      setLesTopic('');
      setLesSummary('');
      setLesAttName('');
      setLesAttUrl('');
      setLesAttMime('');
      setLesExtractedText('');
      await loadAllAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save lesson material.');
    }
  }

  function requestDeleteLesson(l: LessonMaterial) {
    setPendingConfirm({
      title: `Archive Material "${l.title}"?`,
      description: 'This lesson material will be moved to the Recovery Archive and can be restored anytime.',
      confirmLabel: 'Archive Material',
      variant: 'danger',
      onConfirm: async () => {
        clearFeedback();
        try {
          await apiRequest(`/api/lessons/${l.id}`, { method: 'DELETE' });
          await Promise.all([
            saveLessonToFirestore(l, true),
            logAdminAuditToFirestore({
              adminRole: isSuperAdmin ? 'super_admin' : 'admin',
              actionType: 'soft_delete',
              entityType: 'lesson',
              entityId: l.id,
              summary: `Archived lesson "${l.title}"`,
            }),
          ]);
          setNotice('Lesson material archived.');
          await loadAllAdminData();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not archive lesson material.');
        }
      },
    });
  }

  function requestDeleteUploadedFile(f: UploadedFileRow) {
    setPendingConfirm({
      title: `Archive Uploaded File "${f.originalName || f.filename}"?`,
      description: 'The file will be hidden from active listings and preserved in Recovery & Backups.',
      confirmLabel: 'Archive File',
      variant: 'danger',
      onConfirm: async () => {
        clearFeedback();
        try {
          await apiRequest(`/api/admin/uploads/${encodeURIComponent(f.filename)}`, { method: 'DELETE' });
          await Promise.all([
            saveUploadedFileToFirestore({
              fileId: f.id || f.filename,
              fileName: f.originalName || f.filename,
              mimeType: 'application/octet-stream',
              sizeBytes: f.size,
              storagePath: f.filename,
              downloadUrl: f.url,
              storageProvider: 'server_uploads',
              isDeleted: true,
            }),
            logAdminAuditToFirestore({
              adminRole: isSuperAdmin ? 'super_admin' : 'admin',
              actionType: 'soft_delete',
              entityType: 'uploaded_file',
              entityId: f.id || f.filename,
              summary: `Archived uploaded file ${f.originalName || f.filename}`,
            }),
          ]);
          setNotice(`Archived uploaded file ${f.originalName || f.filename}.`);
          await loadAllAdminData();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not archive uploaded file.');
        }
      },
    });
  }

  // ==================== TIMETABLE & EVENTS ====================
  async function saveTimetableSlot(e: React.FormEvent) {
    e.preventDefault();
    clearFeedback();
    try {
      const payload = {
        day_of_week: ttDay,
        period_number: ttPeriod,
        start_time: ttStart,
        end_time: ttEnd,
        subject_id: ttSubj || null,
        label: ttLabel.trim(),
        room: ttRoom.trim(),
        teacher_name: ttTeacher.trim(),
        slot_type: ttType,
      };
      const actorRole = isSuperAdmin ? 'super_admin' : 'admin';
      if (editingSlotId) {
        await apiRequest(`/api/timetable/${editingSlotId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        await Promise.all([
          saveTimetableSlotToFirestore({ id: editingSlotId, ...payload, subject_id: ttSubj || undefined }),
          logAdminAuditToFirestore({
            adminRole: actorRole,
            actionType: 'update',
            entityType: 'timetable_slot',
            entityId: editingSlotId,
            summary: `Updated timetable slot ${payload.day_of_week} P${payload.period_number}`,
          }),
        ]);
        setNotice('Timetable period updated and synced to Firebase.');
      } else {
        const created = await apiRequest<{ id: string }>('/api/timetable', { method: 'POST', body: JSON.stringify(payload) });
        await Promise.all([
          saveTimetableSlotToFirestore({ id: created.id, ...payload, subject_id: ttSubj || undefined }),
          logAdminAuditToFirestore({
            adminRole: actorRole,
            actionType: 'create',
            entityType: 'timetable_slot',
            entityId: created.id,
            summary: `Added timetable slot ${payload.day_of_week} P${payload.period_number}`,
          }),
        ]);
        setNotice('Timetable period added and synced to Firebase.');
      }
      setEditingSlotId(null);
      setTtLabel('');
      setTtRoom('');
      setTtTeacher('');
      await loadAllAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save timetable period.');
    }
  }

  function requestDeleteTimetableSlot(slot: TimetableSlot) {
    setPendingConfirm({
      title: `Archive Timetable Period (${slot.day_of_week} P${slot.period_number})?`,
      description: 'This period will be moved to Recovery & Backups and can be restored anytime.',
      confirmLabel: 'Archive Period',
      variant: 'danger',
      onConfirm: async () => {
        clearFeedback();
        try {
          await apiRequest(`/api/timetable/${slot.id}`, { method: 'DELETE' });
          await Promise.all([
            saveTimetableSlotToFirestore(slot, true),
            logAdminAuditToFirestore({
              adminRole: isSuperAdmin ? 'super_admin' : 'admin',
              actionType: 'soft_delete',
              entityType: 'timetable_slot',
              entityId: slot.id,
              summary: `Archived timetable slot ${slot.day_of_week} P${slot.period_number}`,
            }),
          ]);
          setNotice('Timetable slot archived.');
          await loadAllAdminData();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not archive timetable slot.');
        }
      },
    });
  }

  async function saveCalendarEvent(e: React.FormEvent) {
    e.preventDefault();
    clearFeedback();
    try {
      const payload = {
        title: evtTitle.trim(),
        event_date: evtDate,
        event_time: evtTime,
        category: evtCat,
        location: evtLoc.trim(),
        description: evtDesc.trim(),
      };
      const actorRole = isSuperAdmin ? 'super_admin' : 'admin';
      if (editingEvtId) {
        await apiRequest(`/api/calendar-events/${editingEvtId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        await Promise.all([
          saveCalendarEventToFirestore({ id: editingEvtId, ...payload }),
          logAdminAuditToFirestore({
            adminRole: actorRole,
            actionType: 'update',
            entityType: 'calendar_event',
            entityId: editingEvtId,
            summary: `Updated school event "${payload.title}"`,
          }),
        ]);
        setNotice('School event updated and synced to Firebase.');
      } else {
        const created = await apiRequest<{ id: string }>('/api/calendar-events', { method: 'POST', body: JSON.stringify(payload) });
        await Promise.all([
          saveCalendarEventToFirestore({ id: created.id, ...payload }),
          logAdminAuditToFirestore({
            adminRole: actorRole,
            actionType: 'create',
            entityType: 'calendar_event',
            entityId: created.id,
            summary: `Added school event "${payload.title}"`,
          }),
        ]);
        setNotice('School event added and synced to Firebase.');
      }
      setEditingEvtId(null);
      setEvtTitle('');
      setEvtDate('');
      setEvtLoc('');
      setEvtDesc('');
      await loadAllAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save calendar event.');
    }
  }

  function requestDeleteCalendarEvent(ev: CalendarEventItem) {
    setPendingConfirm({
      title: `Archive Event "${ev.title}"?`,
      description: 'Archiving removes this event from the calendar while preserving it in Recovery & Backups.',
      confirmLabel: 'Archive Event',
      variant: 'danger',
      onConfirm: async () => {
        clearFeedback();
        try {
          await apiRequest(`/api/calendar-events/${ev.id}`, { method: 'DELETE' });
          await Promise.all([
            saveCalendarEventToFirestore(ev, true),
            logAdminAuditToFirestore({
              adminRole: isSuperAdmin ? 'super_admin' : 'admin',
              actionType: 'soft_delete',
              entityType: 'calendar_event',
              entityId: ev.id,
              summary: `Archived calendar event "${ev.title}"`,
            }),
          ]);
          setNotice('Calendar event archived.');
          await loadAllAdminData();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not archive calendar event.');
        }
      },
    });
  }

  // ==================== EXAMS & COUNTDOWN ====================
  async function saveExam(e: React.FormEvent) {
    e.preventDefault();
    clearFeedback();
    try {
      const payload = {
        subject_id: exSubj,
        title: exTitle.trim(),
        exam_type: exType,
        exam_date: exDate,
        start_time: exStart,
        duration_minutes: exDur,
        room: exRoom.trim() || 'TBA',
        board_paper_code: exCode.trim(),
        syllabus_topics: exTopics.trim(),
      };
      const actorRole = isSuperAdmin ? 'super_admin' : 'admin';
      if (editingExamId) {
        await apiRequest(`/api/exams/${editingExamId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        await Promise.all([
          saveExamToFirestore({ id: editingExamId, ...payload }),
          logAdminAuditToFirestore({
            adminRole: actorRole,
            actionType: 'update',
            entityType: 'exam',
            entityId: editingExamId,
            summary: `Updated exam "${payload.title}"`,
          }),
        ]);
        setNotice('Exam updated and synced to Firebase.');
      } else {
        const created = await apiRequest<{ id: string }>('/api/exams', { method: 'POST', body: JSON.stringify(payload) });
        await Promise.all([
          saveExamToFirestore({ id: created.id, ...payload }),
          logAdminAuditToFirestore({
            adminRole: actorRole,
            actionType: 'create',
            entityType: 'exam',
            entityId: created.id,
            summary: `Scheduled exam "${payload.title}"`,
          }),
        ]);
        setNotice('Exam scheduled and synced to Firebase.');
      }
      setEditingExamId(null);
      setExTitle('');
      setExDate('');
      setExRoom('');
      setExCode('');
      setExTopics('');
      await loadAllAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save exam.');
    }
  }

  function requestDeleteExam(ex: ExamItem) {
    setPendingConfirm({
      title: `Archive Exam "${ex.title}"?`,
      description: 'Archiving removes this exam from the active schedule while keeping it recoverable.',
      confirmLabel: 'Archive Exam',
      variant: 'danger',
      onConfirm: async () => {
        clearFeedback();
        try {
          await apiRequest(`/api/exams/${ex.id}`, { method: 'DELETE' });
          await Promise.all([
            saveExamToFirestore(ex, true),
            logAdminAuditToFirestore({
              adminRole: isSuperAdmin ? 'super_admin' : 'admin',
              actionType: 'soft_delete',
              entityType: 'exam',
              entityId: ex.id,
              summary: `Archived exam "${ex.title}"`,
            }),
          ]);
          setNotice('Exam archived.');
          await loadAllAdminData();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not archive exam.');
        }
      },
    });
  }

  async function saveCountdownAndClassSettings(e: React.FormEvent) {
    e.preventDefault();
    clearFeedback();
    try {
      const isoVal = countdownLocal ? new Date(countdownLocal).toISOString() : '';
      const updated = await apiRequest<FinalExamConfig>('/api/class-settings', {
        method: 'PATCH',
        body: JSON.stringify({
          ...classSettings,
          final_exam_target_iso: isoVal,
        }),
      });
      await Promise.all([
        saveClassSettingsToFirestore(updated),
        logAdminAuditToFirestore({
          adminRole: isSuperAdmin ? 'super_admin' : 'admin',
          actionType: 'update',
          entityType: 'class_settings',
          entityId: 'class_settings',
          summary: 'Updated class settings & Final IGCSE countdown',
        }),
      ]);
      setClassSettings(updated);
      setNotice('Class settings & Final IGCSE countdown updated and synced to Firebase.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save settings.');
    }
  }

  // ==================== QUIZZES ====================
  async function updateQuizStatus(q: QuizSummary, nextStatus: 'draft' | 'published' | 'scheduled') {
    clearFeedback();
    try {
      await apiRequest(`/api/quizzes/${q.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await Promise.all([
        saveQuizToFirestore({
          id: q.id,
          subject_id: q.subject_id,
          topic: q.topic,
          title: q.title,
          description: q.description,
          duration_minutes: q.duration_minutes,
          status: nextStatus,
          scheduled_at: q.scheduled_at,
          points_reward: q.points_reward,
        }),
        logAdminAuditToFirestore({
          adminRole: isSuperAdmin ? 'super_admin' : 'admin',
          actionType: 'update',
          entityType: 'quiz',
          entityId: q.id,
          summary: `Set quiz "${q.title}" status to ${nextStatus}`,
        }),
      ]);
      setNotice(`Quiz "${q.title}" marked as ${nextStatus} and synced.`);
      await loadAllAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update quiz status.');
    }
  }

  function requestDeleteQuiz(q: QuizSummary) {
    setPendingConfirm({
      title: `Archive Pop Quiz "${q.title}"?`,
      description: 'Archiving removes this quiz from active listings. Past attempts remain preserved and the quiz can be restored.',
      confirmLabel: 'Archive Quiz',
      variant: 'danger',
      onConfirm: async () => {
        clearFeedback();
        try {
          await apiRequest(`/api/quizzes/${q.id}`, { method: 'DELETE' });
          await Promise.all([
            saveQuizToFirestore({ id: q.id, subject_id: q.subject_id, title: q.title }, true),
            logAdminAuditToFirestore({
              adminRole: isSuperAdmin ? 'super_admin' : 'admin',
              actionType: 'soft_delete',
              entityType: 'quiz',
              entityId: q.id,
              summary: `Archived pop quiz "${q.title}"`,
            }),
          ]);
          setNotice('Pop Quiz archived.');
          await loadAllAdminData();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not archive Pop Quiz.');
        }
      },
    });
  }

  // ==================== ANNOUNCEMENTS ====================
  async function saveAnnouncement(e: React.FormEvent) {
    e.preventDefault();
    clearFeedback();
    try {
      const payload = {
        title: annTitle.trim(),
        content: annContent.trim(),
        category: annCat,
        pinned: annPinned,
      };
      const actorRole = isSuperAdmin ? 'super_admin' : 'admin';
      if (editingAnnId) {
        await apiRequest(`/api/announcements/${editingAnnId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        await Promise.all([
          saveAnnouncementToFirestore({
            id: editingAnnId,
            ...payload,
            pinned: payload.pinned ? 1 : 0,
            author_name: user.full_name,
          }),
          logAdminAuditToFirestore({
            adminRole: actorRole,
            actionType: 'update',
            entityType: 'announcement',
            entityId: editingAnnId,
            summary: `Updated announcement "${payload.title}"`,
          }),
        ]);
        setNotice('Announcement updated and synced to Firebase.');
      } else {
        const created = await apiRequest<{ id: string }>('/api/announcements', { method: 'POST', body: JSON.stringify(payload) });
        await Promise.all([
          saveAnnouncementToFirestore({
            id: created.id,
            ...payload,
            pinned: payload.pinned ? 1 : 0,
            author_name: user.full_name,
          }),
          logAdminAuditToFirestore({
            adminRole: actorRole,
            actionType: 'create',
            entityType: 'announcement',
            entityId: created.id,
            summary: `Published announcement "${payload.title}"`,
          }),
        ]);
        setNotice('Class announcement posted and synced to Firebase.');
      }
      setEditingAnnId(null);
      setAnnTitle('');
      setAnnContent('');
      setAnnPinned(false);
      await loadAllAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save announcement.');
    }
  }

  function requestDeleteAnnouncement(a: AnnouncementItem) {
    setPendingConfirm({
      title: `Archive Announcement "${a.title}"?`,
      description: 'Archiving removes this announcement from the board and stores it in Recovery & Backups.',
      confirmLabel: 'Archive Announcement',
      variant: 'danger',
      onConfirm: async () => {
        clearFeedback();
        try {
          await apiRequest(`/api/announcements/${a.id}`, { method: 'DELETE' });
          await Promise.all([
            saveAnnouncementToFirestore(a, true),
            logAdminAuditToFirestore({
              adminRole: isSuperAdmin ? 'super_admin' : 'admin',
              actionType: 'soft_delete',
              entityType: 'announcement',
              entityId: a.id,
              summary: `Archived announcement "${a.title}"`,
            }),
          ]);
          setNotice('Announcement archived.');
          await loadAllAdminData();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not archive announcement.');
        }
      },
    });
  }

  // ==================== STUDY GROUPS & MODERATION ====================
  async function saveStudyGroupEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingGroupId) return;
    clearFeedback();
    try {
      await apiRequest(`/api/study-groups/${editingGroupId}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: grpName.trim(), description: grpDesc.trim() }),
      });
      await Promise.all([
        saveStudyGroupToFirestore({
          id: editingGroupId,
          name: grpName.trim(),
          description: grpDesc.trim(),
        }),
        logAdminAuditToFirestore({
          adminRole: isSuperAdmin ? 'super_admin' : 'admin',
          actionType: 'update',
          entityType: 'study_group',
          entityId: editingGroupId,
          summary: `Updated study group "${grpName.trim()}"`,
        }),
      ]);
      setEditingGroupId(null);
      setGrpName('');
      setGrpDesc('');
      setNotice('Study group updated and synced to Firebase.');
      await loadAllAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update study group.');
    }
  }

  function requestDeleteStudyGroup(g: StudyGroup) {
    setPendingConfirm({
      title: `Archive Study Group "${g.name}"?`,
      description: 'Archiving hides the study group from active members while preserving chat, files, and membership for recovery.',
      confirmLabel: 'Archive Group',
      variant: 'danger',
      onConfirm: async () => {
        clearFeedback();
        try {
          await apiRequest(`/api/study-groups/${g.id}`, { method: 'DELETE' });
          await Promise.all([
            saveStudyGroupToFirestore(g, true),
            logAdminAuditToFirestore({
              adminRole: isSuperAdmin ? 'super_admin' : 'admin',
              actionType: 'soft_delete',
              entityType: 'study_group',
              entityId: g.id,
              summary: `Archived study group "${g.name}"`,
            }),
          ]);
          setNotice('Study group archived.');
          await loadAllAdminData();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not archive study group.');
        }
      },
    });
  }

  function requestRestoreRecord(entityType: RestoreEntityType, entityId: string, label: string) {
    setPendingConfirm({
      title: `Restore "${label}"?`,
      description: 'This will restore the record immediately so students and administrators can see and use it again.',
      confirmLabel: 'Restore Record',
      variant: 'restore',
      onConfirm: async () => {
        clearFeedback();
        try {
          await apiRequest('/api/admin/deleted-records/restore', {
            method: 'POST',
            body: JSON.stringify({ entityType, entityId }),
          });
          const restoreOps: Promise<void>[] = [];
          if (entityType === 'homework') restoreOps.push(saveHomeworkToFirestore({ id: entityId }, { isDeleted: false }));
          if (entityType === 'subject') restoreOps.push(saveSubjectToFirestore({ id: entityId }, false));
          if (entityType === 'lesson') restoreOps.push(saveLessonToFirestore({ id: entityId, subject_id: 'sub_general' }, false));
          if (entityType === 'quiz') restoreOps.push(saveQuizToFirestore({ id: entityId, subject_id: 'sub_general' }, false));
          if (entityType === 'exam') restoreOps.push(saveExamToFirestore({ id: entityId }, false));
          if (entityType === 'announcement') restoreOps.push(saveAnnouncementToFirestore({ id: entityId }, false));
          if (entityType === 'timetable_slot') restoreOps.push(saveTimetableSlotToFirestore({ id: entityId }, false));
          if (entityType === 'calendar_event') restoreOps.push(saveCalendarEventToFirestore({ id: entityId }, false));
          if (entityType === 'study_group') restoreOps.push(saveStudyGroupToFirestore({ id: entityId }, false));
          restoreOps.push(
            logAdminAuditToFirestore({
              adminRole: isSuperAdmin ? 'super_admin' : 'admin',
              actionType: 'restore',
              entityType,
              entityId,
              summary: `Restored ${entityType}: ${label}`,
            })
          );
          await Promise.all(restoreOps);
          setNotice(`Restored "${label}" successfully.`);
          await loadAllAdminData();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not restore archived record.');
        }
      },
    });
  }

  async function handleFullCloudBackup() {
    clearFeedback();
    setBackingUpCloud(true);
    try {
      const res = await syncSnapshotToFirestore(user, false);
      if (isSuperAdmin) {
        await saveSystemBackupToFirestore({
          id: `backup-${Date.now()}`,
          summary: `Verified & backed up ${res.syncedItems} records permanently to Firebase Firestore`,
          itemCounts: { syncedItems: res.syncedItems },
        });
      }
      setNotice(`Verified & backed up ${res.syncedItems} records permanently to Firebase Firestore.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Firebase backup encountered an error.');
    } finally {
      setBackingUpCloud(false);
    }
  }

  async function resolveModerationReport(id: string, status: 'resolved' | 'dismissed') {
    clearFeedback();
    try {
      await apiRequest(`/api/admin/reports/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await Promise.all([
        saveModerationCaseToFirestore({
          id,
          targetType: 'message',
          targetId: id,
          reason: `Report marked ${status}`,
          status,
          resolutionAction: status,
        }),
        logAdminAuditToFirestore({
          adminRole: isSuperAdmin ? 'super_admin' : 'admin',
          actionType: status,
          entityType: 'moderation_report',
          entityId: id,
          summary: `Marked moderation report ${id} as ${status}`,
        }),
      ]);
      setNotice(`Report marked ${status}.`);
      await loadAllAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update moderation report.');
    }
  }

  // ==================== BIRTHDAYS & BROADCAST ====================
  async function sendBirthdayCelebration(e: React.FormEvent) {
    e.preventDefault();
    clearFeedback();
    try {
      await apiRequest('/api/admin/birthdays/celebrate', {
        method: 'POST',
        body: JSON.stringify({ studentId: bdayStudentId, message: bdayMessage.trim() }),
      });
      setBdayMessage('');
      setNotice('Official birthday celebration posted to Class 10 D.');
      await loadAllAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not post birthday celebration.');
    }
  }

  async function sendClassBroadcast(e: React.FormEvent) {
    e.preventDefault();
    clearFeedback();
    try {
      await apiRequest('/api/admin/notifications/broadcast', {
        method: 'POST',
        body: JSON.stringify({ title: broadcastTitle.trim(), body: broadcastBody.trim(), sendExternal: true }),
      });
      setBroadcastTitle('');
      setBroadcastBody('');
      setNotice('Notification broadcast sent to all Class 10 D students.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send broadcast.');
    }
  }

  const filteredStudents = students
    .filter((s) => {
      const q = studentQuery.trim().toLowerCase();
      if (!q) return true;
      return (
        s.full_name.toLowerCase().includes(q) ||
        s.email.toLowerCase().includes(q) ||
        (s.student_number || 'pending student number').toLowerCase().includes(q) ||
        s.class_name.toLowerCase().includes(q) ||
        (s.phone || '').includes(q)
      );
    })
    .sort((a, b) => {
      let cmp = 0;
      if (studentSortBy === 'name') {
        cmp = a.full_name.localeCompare(b.full_name);
      } else if (studentSortBy === 'number') {
        cmp = (a.student_number || '').localeCompare(b.student_number || '');
      } else if (studentSortBy === 'age') {
        cmp = (a.age || 0) - (b.age || 0);
      } else if (studentSortBy === 'date') {
        cmp = new Date(a.created_at || '').getTime() - new Date(b.created_at || '').getTime();
      } else if (studentSortBy === 'role') {
        cmp = (a.role || '').localeCompare(b.role || '');
      }
      return studentSortOrder === 'asc' ? cmp : -cmp;
    });

  const pendingNumberCount = students.filter((s) => !s.student_number).length;
  const openReportCount = reports.filter((r) => r.status === 'open' || r.status === 'escalated').length;
  const visibleTabs = TABS.filter((t) => t.id !== 'community-control' || isSuperAdmin);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="rounded-2xl bg-[#0B1B3A] text-white border border-[#D4AF37]/40 p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-[11px] font-semibold tracking-[0.14em] text-[#F3D37A]">
            {isSuperAdmin ? <Crown className="w-4 h-4" /> : <ShieldCheck className="w-4 h-4" />}
            <span>
              {isSuperAdmin ? 'PRIMARY SUPER ADMINISTRATOR CONTROL PANEL' : 'CLASS ADMINISTRATOR CONTROL PANEL'}
            </span>
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight">
            Admin Dashboard — YEAR 10 · CLASS 10 D
          </h1>
          <p className="text-xs text-slate-300">
            Authenticated as <span className="font-semibold text-white">{user.full_name}</span> ({formatRoleLabel(user.role)})
            {user.firebase_uid ? ` · Verified Firebase UID: ${user.firebase_uid.slice(0, 10)}…` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-xs font-semibold text-white transition-colors"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>Student Hub View</span>
          </button>
          <button
            type="button"
            onClick={() => void loadAllAdminData()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-[#D4AF37]/40 text-xs font-semibold text-[#F3D37A] transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Data</span>
          </button>
          {onLogout && (
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-xs font-semibold text-rose-200 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Log Out</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-nowrap sm:flex-wrap overflow-x-auto no-scrollbar gap-1.5 p-1.5 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl">
        {visibleTabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id);
                clearFeedback();
              }}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium whitespace-nowrap transition-colors min-h-[38px] ${
                active
                  ? 'bg-[#0B1B3A] text-[#F3D37A] border border-[#D4AF37]/40 shadow-sm'
                  : 'text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{t.label}</span>
              {t.id === 'student-numbers' && pendingNumberCount > 0 && (
                <span className="ml-0.5 px-1.5 py-0.2 rounded-md bg-amber-500 text-white text-[10px] font-bold">
                  {pendingNumberCount}
                </span>
              )}
              {t.id === 'moderation' && openReportCount > 0 && (
                <span className="ml-0.5 px-1.5 py-0.2 rounded-md bg-red-600 text-white text-[10px] font-bold">
                  {openReportCount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB: OVERVIEW */}
      {tab === 'overview' && (
        <div className="space-y-6">
          {isSuperAdmin && (
            <SuperAdminThemeControlCenter
              user={user}
              globalTheme={globalTheme}
              onGlobalThemeUpdated={onGlobalThemeUpdated}
            />
          )}

          <div className="grid grid-cols-1 xs:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            {[
              { label: 'Class Students', value: students.length, sub: `${pendingNumberCount} pending numbers`, target: 'students' as AdminTab },
              { label: 'Homework Tasks', value: homework.length, sub: `${subjects.length} IGCSE subjects`, target: 'homework' as AdminTab },
              { label: 'Pop Quizzes & Exams', value: quizzes.length + exams.length, sub: `${quizzes.length} quizzes · ${exams.length} exams`, target: 'quizzes' as AdminTab },
              { label: 'Open Moderation', value: openReportCount, sub: `${groups.length} study groups`, target: 'moderation' as AdminTab },
            ].map((card) => (
              <button
                key={card.label}
                type="button"
                onClick={() => setTab(card.target)}
                className="text-left bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 hover:border-[#D4AF37] rounded-2xl p-5 transition-colors"
              >
                <div className="text-xs text-slate-500 dark:text-zinc-400">{card.label}</div>
                <div className="font-display text-2xl font-bold mt-1 tabular-nums">{card.value}</div>
                <div className="text-[11px] text-slate-500 dark:text-zinc-400 mt-1">{card.sub}</div>
              </button>
            ))}
          </div>

          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-6 space-y-4">
            <h2 className="font-display text-base font-bold">Administrative Control Shortcuts</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {visibleTabs.filter((t) => t.id !== 'overview').map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id)}
                    className="flex items-center justify-between p-3.5 rounded-xl border border-slate-200 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-800/50 text-left"
                  >
                    <span className="flex items-center gap-2.5 text-xs font-semibold">
                      <Icon className="w-4 h-4 text-[#9A7418] dark:text-[#F3D37A]" />
                      <span>{t.label}</span>
                    </span>
                    <span className="text-[11px] text-slate-400">Manage →</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB: STUDENTS & PROFILES */}
      {tab === 'students' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-4 sm:p-6 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold">Student Accounts & Profiles ({filteredStudents.length})</h2>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                  Searchable, sortable student database. Manage profile information, credentials, and access roles.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 sm:w-60 min-w-[200px]">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={studentQuery}
                    onChange={(e) => setStudentQuery(e.target.value)}
                    placeholder="Search name, email, number, phone..."
                    className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                  />
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <select
                    value={studentSortBy}
                    onChange={(e) => setStudentSortBy(e.target.value as any)}
                    className="px-2.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                    aria-label="Sort students by"
                  >
                    <option value="name">Sort: Full Name</option>
                    <option value="number">Sort: Student Number</option>
                    <option value="age">Sort: Age</option>
                    <option value="date">Sort: Registered Date</option>
                    <option value="role">Sort: Role</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => setStudentSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
                    className="p-2 rounded-xl border border-slate-200 dark:border-zinc-700 hover:bg-slate-50 dark:hover:bg-zinc-800 touch-hitbox flex items-center justify-center"
                    title={`Order: ${studentSortOrder === 'asc' ? 'Ascending' : 'Descending'}`}
                  >
                    <ArrowUpDown className="w-4 h-4 text-slate-600 dark:text-zinc-300" />
                  </button>
                </div>
              </div>
            </div>

            {editingStudent && (
              <form
                onSubmit={saveEditedStudent}
                className="p-4 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-blue-200 dark:border-blue-900 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold">Editing Student: {editingStudent.full_name}</span>
                  <button
                    type="button"
                    onClick={() => setEditingStudent(null)}
                    className="text-xs text-slate-500 hover:underline"
                  >
                    Cancel
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    required
                    value={editStuName}
                    onChange={(e) => setEditStuName(e.target.value)}
                    placeholder="Full name"
                    className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                  />
                  <input
                    required
                    value={editStuClass}
                    onChange={(e) => setEditStuClass(e.target.value)}
                    placeholder="Class name"
                    className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                  />
                  <input
                    type="date"
                    required
                    value={editStuDob}
                    onChange={(e) => setEditStuDob(e.target.value)}
                    className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                  />
                </div>
                <EgyptianPhoneInput
                  id="admin-edit-student-phone"
                  label="Egyptian Mobile Number"
                  countryCode={editStuCountry}
                  onCountryCodeChange={setEditStuCountry}
                  value={editStuPhone}
                  onChange={setEditStuPhone}
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <select
                    value={editStuBdayVis}
                    onChange={(e) => setEditStuBdayVis(e.target.value as UserProfile['birthday_visibility'])}
                    className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                  >
                    <option value="month_day_only">Birthday Privacy: Month & Day only</option>
                    <option value="full_day">Birthday Privacy: Full Day</option>
                    <option value="hidden">Birthday Privacy: Hidden</option>
                  </select>
                  <input
                    value={editStuAbout}
                    onChange={(e) => setEditStuAbout(e.target.value)}
                    placeholder="About student"
                    className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                  />
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#0B1B3A] text-[#F3D37A] text-xs font-semibold"
                >
                  Save Student Changes
                </button>
              </form>
            )}

            {/* Desktop / Tablet Landscape Table View */}
            <div className="hidden md:block">
              <div className="table-responsive-container rounded-xl border border-slate-200 dark:border-zinc-800 overflow-x-auto">
                <table className="w-full text-left text-xs whitespace-nowrap">
                  <thead className="bg-slate-50 dark:bg-zinc-950 text-slate-500 dark:text-zinc-400 border-b border-slate-200 dark:border-zinc-800">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Student</th>
                      <th className="px-4 py-3 font-semibold">Student #</th>
                      <th className="px-4 py-3 font-semibold">Contact (Email & Phone)</th>
                      <th className="px-4 py-3 font-semibold">Class & Age</th>
                      <th className="px-4 py-3 font-semibold">Role & Status</th>
                      <th className="px-4 py-3 font-semibold">Registered</th>
                      <th className="px-4 py-3 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-zinc-800 bg-white dark:bg-zinc-900">
                    {filteredStudents.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-slate-500 dark:text-zinc-400">
                          No students matching your search query.
                        </td>
                      </tr>
                    ) : (
                      filteredStudents.map((s) => (
                        <tr key={s.id} className="hover:bg-slate-50/60 dark:hover:bg-zinc-800/40 transition-colors">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-3">
                              <img
                                src={s.avatar_url || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
                                alt={s.full_name}
                                referrerPolicy="no-referrer"
                                className="w-8 h-8 rounded-lg object-cover border border-slate-200 dark:border-zinc-700 shrink-0"
                              />
                              <div>
                                <div className="font-semibold text-slate-900 dark:text-white">{s.full_name}</div>
                                <div className="text-[10px] text-slate-400 font-mono">
                                  {s.firebase_uid ? `UID: ${s.firebase_uid.slice(0, 10)}…` : 'ID: ' + s.id.slice(0, 8)}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <span className="font-mono text-xs font-semibold text-[#9A7418] dark:text-[#F3D37A]">
                              {formatStudentNumberLabel(s.student_number)}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <div className="text-slate-800 dark:text-zinc-200 font-medium">{s.email}</div>
                            <div className="text-[11px] text-slate-500 dark:text-zinc-400 tabular-nums">{s.phone}</div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-medium text-slate-800 dark:text-zinc-200">{s.class_name}</div>
                            <div className="text-[11px] text-slate-500 dark:text-zinc-400">
                              Age {s.age} · {s.date_of_birth}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`text-[10px] font-semibold px-2 py-0.5 rounded-md ${
                                  s.role === 'super_admin'
                                    ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                                    : s.role === 'admin'
                                    ? 'bg-purple-100 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300'
                                    : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300'
                                }`}
                              >
                                {formatRoleLabel(s.role)}
                              </span>
                              <span className="text-[10px] font-medium px-1.5 py-0.2 rounded-sm bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                                Active
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-slate-500 dark:text-zinc-400 text-[11px] tabular-nums">
                            {s.created_at ? new Date(s.created_at).toLocaleDateString() : 'Active'}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => openEditStudent(s)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs hover:bg-slate-100 dark:hover:bg-zinc-800"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                <span>Edit</span>
                              </button>
                              {isSuperAdmin && s.role !== 'super_admin' && s.id !== user.id && (
                                <button
                                  type="button"
                                  onClick={() => requestDeleteStudentAccount(s)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-xs hover:bg-red-50 dark:hover:bg-red-950/30"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Archive</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Mobile Responsive Cards View */}
            <div className="md:hidden space-y-3">
              {filteredStudents.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 dark:text-zinc-400 bg-slate-50 dark:bg-zinc-950 rounded-xl">
                  No students found matching your search query.
                </div>
              ) : (
                filteredStudents.map((s) => (
                  <div
                    key={s.id}
                    className="p-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/60 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={s.avatar_url || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
                          alt={s.full_name}
                          referrerPolicy="no-referrer"
                          className="w-10 h-10 rounded-xl object-cover border border-slate-200 dark:border-zinc-700 shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="font-semibold text-sm truncate">{s.full_name}</div>
                          <div className="text-[11px] font-mono text-[#9A7418] dark:text-[#F3D37A]">
                            {formatStudentNumberLabel(s.student_number)}
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-md ${
                            s.role === 'super_admin'
                              ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                              : s.role === 'admin'
                              ? 'bg-purple-100 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300'
                              : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300'
                          }`}
                        >
                          {formatRoleLabel(s.role)}
                        </span>
                        <span className="text-[9px] font-medium px-1.5 py-0.2 rounded-sm bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300">
                          Active
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs pt-1 border-t border-slate-200/60 dark:border-zinc-800">
                      <div>
                        <span className="text-slate-400 block text-[10px]">Email</span>
                        <span className="font-medium text-slate-800 dark:text-zinc-200 truncate block">{s.email}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">Mobile Phone</span>
                        <span className="font-medium text-slate-800 dark:text-zinc-200 tabular-nums block">{s.phone}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">Class & Age</span>
                        <span className="font-medium text-slate-800 dark:text-zinc-200 block">{s.class_name} · Age {s.age}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">Date of Birth</span>
                        <span className="font-medium text-slate-800 dark:text-zinc-200 tabular-nums block">{s.date_of_birth}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-2 border-t border-slate-200/60 dark:border-zinc-800">
                      <button
                        type="button"
                        onClick={() => openEditStudent(s)}
                        className="flex-1 py-2 px-3 rounded-lg border border-slate-300 dark:border-zinc-700 text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-white dark:hover:bg-zinc-900 touch-hitbox"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Edit Profile</span>
                      </button>
                      {isSuperAdmin && s.role !== 'super_admin' && s.id !== user.id && (
                        <button
                          type="button"
                          onClick={() => requestDeleteStudentAccount(s)}
                          className="py-2 px-3 rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-red-50 dark:hover:bg-red-950/30 touch-hitbox"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Archive</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Admin Password Recovery (Super Admin Exclusive) */}
          {isSuperAdmin ? (
            <form
              onSubmit={submitAdminPasswordReset}
              className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-6 space-y-3"
            >
              <h3 className="font-display text-sm font-bold flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-blue-600" />
                <span>Student Password Recovery (Super Admin Only)</span>
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <select
                  required
                  value={resetPwStudentId}
                  onChange={(e) => setResetPwStudentId(e.target.value)}
                  className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                >
                  <option value="">Select student account...</option>
                  {students
                    .filter((s) => s.role !== 'super_admin')
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.full_name} ({formatStudentNumberLabel(s.student_number)})
                      </option>
                    ))}
                </select>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={resetPwValue}
                  onChange={(e) => setResetPwValue(e.target.value)}
                  placeholder="Temporary password (8+ chars)"
                  className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                >
                  Issue Temporary Password
                </button>
              </div>
            </form>
          ) : (
            <div className="bg-slate-50 dark:bg-zinc-900/60 border border-slate-200 dark:border-zinc-800 rounded-2xl p-4 text-xs text-slate-600 dark:text-zinc-400">
              <span className="font-semibold text-slate-800 dark:text-zinc-200">Super Admin Protection:</span> Deleting student accounts and resetting student passwords are restricted exclusively to the Primary Super Administrator.
            </div>
          )}
        </div>
      )}

      {/* TAB: STUDENT NUMBERS */}
      {tab === 'student-numbers' && (
        <StudentNumberManager onUpdated={() => void loadAllAdminData()} />
      )}

      {/* TAB: ADMIN ROLES (SUPER ADMIN EXCLUSIVE) */}
      {tab === 'roles' && (
        <div className="space-y-6">
          {isSuperAdmin && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <form
                onSubmit={handleCreateRegularAdmin}
                className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-6 space-y-3"
              >
                <h2 className="font-display text-base font-bold flex items-center gap-2">
                  <Crown className="w-4 h-4 text-[#9A7418] dark:text-[#F3D37A]" />
                  <span>Create Regular Administrator</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                  Only the Super Admin can create, promote, or remove Regular Admins. Regular Admins receive limited moderation permissions and can never modify the Super Admin.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    required
                    value={newAdminName}
                    onChange={(e) => setNewAdminName(e.target.value)}
                    placeholder="Administrator full name"
                    className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                  />
                  <input
                    type="email"
                    required
                    value={newAdminEmail}
                    onChange={(e) => setNewAdminEmail(e.target.value)}
                    placeholder="admin@saintfatima.edu.eg"
                    className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                  />
                </div>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newAdminPassword}
                  onChange={(e) => setNewAdminPassword(e.target.value)}
                  placeholder="Initial password (8+ characters)"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
                <button
                  type="submit"
                  disabled={creatingAdmin}
                  className="px-4 py-2 rounded-xl bg-[#0B1B3A] hover:bg-[#132954] disabled:opacity-60 text-[#F3D37A] border border-[#D4AF37]/40 text-xs font-semibold"
                >
                  {creatingAdmin ? 'Creating Admin...' : 'Create Regular Admin Account'}
                </button>
              </form>

              <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-6 space-y-3 flex flex-col justify-between">
                <div className="space-y-2">
                  <h2 className="font-display text-base font-bold flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span>Firebase Admin SDK & Custom Claims</span>
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-zinc-400">
                    Synchronize and verify backend Firebase custom claims (`role: super_admin`, `super_admin: true`) for your verified Firebase account and enforce Firestore Security Rules.
                  </p>
                  {claimsStatusMsg && (
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-xs text-slate-700 dark:text-zinc-300">
                      {claimsStatusMsg}
                    </div>
                  )}
                </div>
                <div>
                  <button
                    type="button"
                    onClick={() => void handleSyncFirebaseClaims()}
                    disabled={syncingClaims}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncingClaims ? 'animate-spin' : ''}`} />
                    <span>{syncingClaims ? 'Verifying Claims...' : 'Verify & Sync Firebase Custom Claims'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold flex items-center gap-2">
                  <Crown className="w-4 h-4 text-[#9A7418] dark:text-[#F3D37A]" />
                  <span>Administrator Role Delegation</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                  Only the verified Primary Super Administrator (seifyounes775@gmail.com) can assign or revoke Class Administrator privileges.
                </p>
              </div>
              {!isSuperAdmin && (
                <span className="text-xs font-semibold px-3 py-1 rounded-lg bg-amber-100 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300">
                  View Only (Super Admin Required)
                </span>
              )}
            </div>

            <div className="divide-y divide-slate-100 dark:divide-zinc-800">
              {students.map((s) => (
                <div key={s.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold">{s.full_name}</div>
                    <div className="text-xs text-slate-500 dark:text-zinc-400">
                      {s.email} · {formatStudentNumberLabel(s.student_number)} · {formatRoleLabel(s.role)}
                    </div>
                  </div>
                  {s.role === 'super_admin' ? (
                    <span className="px-3 py-1.5 rounded-lg bg-[#0B1B3A] text-[#F3D37A] border border-[#D4AF37]/40 text-xs font-semibold">
                      Primary Super Admin (Protected)
                    </span>
                  ) : isSuperAdmin ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleRoleChange(s, s.role === 'admin' ? 'student' : 'admin')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                          s.role === 'admin'
                            ? 'bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 hover:bg-red-100'
                            : 'bg-purple-600 hover:bg-purple-700 text-white'
                        }`}
                      >
                        {s.role === 'admin' ? 'Revoke Admin Role' : 'Grant Admin Role'}
                      </button>
                      {s.role === 'admin' && (
                        <button
                          type="button"
                          onClick={() => requestDeleteStudentAccount(s)}
                          className="px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/30"
                        >
                          Archive Admin
                        </button>
                      )}
                    </div>
                  ) : (
                    <span className="text-xs text-slate-400">{formatRoleLabel(s.role)}</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB: HOMEWORK */}
      {tab === 'homework' && (
        <div className="space-y-6">
          <form
            onSubmit={saveHomework}
            className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold">
                {editingHwId ? 'Edit Homework Assignment' : 'Add New Homework Assignment'}
              </h2>
              {editingHwId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingHwId(null);
                    setHwTitle('');
                    setHwDesc('');
                    setHwInstr('');
                  }}
                  className="text-xs text-slate-500 hover:underline"
                >
                  Cancel Edit
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <select
                required
                value={hwSubject}
                onChange={(e) => setHwSubject(e.target.value)}
                className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.board})
                  </option>
                ))}
              </select>
              <input
                type="date"
                required
                value={hwDate}
                onChange={(e) => setHwDate(e.target.value)}
                className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
              <input
                type="time"
                required
                value={hwTime}
                onChange={(e) => setHwTime(e.target.value)}
                className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
            <input
              required
              value={hwTitle}
              onChange={(e) => setHwTitle(e.target.value)}
              placeholder="Homework title"
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
            />
            <textarea
              rows={2}
              value={hwDesc}
              onChange={(e) => setHwDesc(e.target.value)}
              placeholder="Description & requirements"
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
            />
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs cursor-pointer hover:bg-slate-50 dark:hover:bg-zinc-800">
                <Paperclip className="w-3.5 h-3.5" />
                <span>{hwAttName ? `Attached: ${hwAttName}` : 'Attach Worksheet / PDF'}</span>
                <input
                  type="file"
                  accept=".pdf,.doc,.docx,.png,.jpg,.jpeg"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const res = await uploadFile(file);
                    setHwAttName(res.fileName);
                    setHwAttUrl(res.fileUrl);
                  }}
                />
              </label>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0B1B3A] text-[#F3D37A] text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{editingHwId ? 'Save Changes' : 'Publish Homework'}</span>
              </button>
            </div>
          </form>

          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl divide-y divide-slate-100 dark:divide-zinc-800">
            {homework.map((h) => (
              <div key={h.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold">{h.title}</div>
                  <div className="text-xs text-slate-500 dark:text-zinc-400">
                    {h.subject_name} · Due {h.deadline_date} at {h.deadline_time}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingHwId(h.id);
                      setHwSubject(h.subject_id);
                      setHwTitle(h.title);
                      setHwDesc(h.description);
                      setHwInstr(h.instructions);
                      setHwDate(h.deadline_date);
                      setHwTime(h.deadline_time);
                      setHwAttName(h.attachment_name);
                      setHwAttUrl(h.attachment_url);
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => requestDeleteHomework(h)}
                    className="px-2.5 py-1.5 rounded-lg border border-red-200 dark:border-red-900 text-red-600 text-xs"
                  >
                    Archive
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB: SUBJECTS & LESSONS */}
      {tab === 'subjects' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="space-y-4">
            <form
              onSubmit={saveSubject}
              className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 space-y-3"
            >
              <h2 className="font-display text-sm font-bold">
                {editingSubjId ? 'Edit Subject' : 'Add Subject'}
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  required
                  value={subjName}
                  onChange={(e) => setSubjName(e.target.value)}
                  placeholder="Subject name"
                  className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
                <input
                  required
                  value={subjBoard}
                  onChange={(e) => setSubjBoard(e.target.value)}
                  placeholder="Board (e.g. Cambridge)"
                  className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
                <input
                  required
                  value={subjCode}
                  onChange={(e) => setSubjCode(e.target.value)}
                  placeholder="Code (e.g. 0620)"
                  className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
              </div>
              <div className="flex items-center gap-3">
                <input
                  type="color"
                  value={subjColor}
                  onChange={(e) => setSubjColor(e.target.value)}
                  className="h-9 w-12 rounded-lg border border-slate-200 dark:border-zinc-700"
                />
                <input
                  value={subjDesc}
                  onChange={(e) => setSubjDesc(e.target.value)}
                  placeholder="Subject description"
                  className="flex-1 px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#0B1B3A] text-[#F3D37A] text-xs font-semibold"
                >
                  {editingSubjId ? 'Save Subject' : 'Add Subject'}
                </button>
                {editingSubjId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingSubjId(null);
                      setSubjName('');
                      setSubjBoard('');
                      setSubjCode('');
                      setSubjDesc('');
                    }}
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>

            <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl divide-y divide-slate-100 dark:divide-zinc-800">
              {subjects.map((s) => (
                <div key={s.id} className="p-3.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold">{s.name}</div>
                    <div className="text-xs text-slate-500">
                      {s.board} · {s.code} · {s.lessonCount || 0} lessons
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingSubjId(s.id);
                        setSubjName(s.name);
                        setSubjBoard(s.board);
                        setSubjCode(s.code);
                        setSubjColor(s.accent_color);
                        setSubjDesc(s.description);
                      }}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => requestDeleteSubject(s)}
                      className="px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-900 text-red-600 text-xs"
                    >
                      Archive
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-4">
            <form
              onSubmit={saveLesson}
              className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 space-y-3"
            >
              <h2 className="font-display text-sm font-bold">
                {editingLessonId ? 'Edit Lesson / Material' : 'Add Lesson / Material'}
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <select
                  required
                  value={lesSubj}
                  onChange={(e) => setLesSubj(e.target.value)}
                  className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                >
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <select
                  value={lesType}
                  onChange={(e) => setLesType(e.target.value as LessonMaterial['material_type'])}
                  className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                >
                  <option value="lesson">Structured Lesson</option>
                  <option value="worksheet">Worksheet</option>
                  <option value="pdf">PDF Document</option>
                  <option value="past_paper">Past Paper</option>
                  <option value="revision_guide">Revision Guide</option>
                </select>
              </div>
              <input
                required
                value={lesTitle}
                onChange={(e) => setLesTitle(e.target.value)}
                placeholder="Material title"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
              <div className="grid grid-cols-3 gap-2">
                <input
                  required
                  value={lesUnit}
                  onChange={(e) => setLesUnit(e.target.value)}
                  placeholder="Unit"
                  className="px-2.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
                <input
                  required
                  value={lesChapter}
                  onChange={(e) => setLesChapter(e.target.value)}
                  placeholder="Chapter"
                  className="px-2.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
                <input
                  required
                  value={lesTopic}
                  onChange={(e) => setLesTopic(e.target.value)}
                  placeholder="Topic"
                  className="px-2.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
              </div>
              <textarea
                rows={2}
                value={lesSummary}
                onChange={(e) => setLesSummary(e.target.value)}
                placeholder="Summary / notes"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{lesAttName || 'Upload PDF / Worksheet'}</span>
                  <input
                    type="file"
                    accept=".pdf,.doc,.docx,.png,.jpg,.jpeg,.txt"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const res = await uploadFile(file);
                      setLesAttName(res.fileName);
                      setLesAttUrl(res.fileUrl);
                      setLesAttMime(res.mimeType);
                      setLesExtractedText(res.extractedText);
                    }}
                  />
                </label>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#0B1B3A] text-[#F3D37A] text-xs font-semibold"
                >
                  {editingLessonId ? 'Save Material' : 'Publish Material'}
                </button>
              </div>
            </form>

            <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl divide-y divide-slate-100 dark:divide-zinc-800 max-h-96 overflow-y-auto">
              {lessons.map((l) => (
                <div key={l.id} className="p-3.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{l.title}</div>
                    <div className="text-xs text-slate-500 truncate">
                      {l.subject_name} · {l.material_type} · {l.unit}
                    </div>
                  </div>
                  <div className="flex gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingLessonId(l.id);
                        setLesSubj(l.subject_id);
                        setLesTitle(l.title);
                        setLesUnit(l.unit);
                        setLesChapter(l.chapter);
                        setLesTopic(l.topic);
                        setLesType(l.material_type);
                        setLesSummary(l.summary);
                        setLesAttName(l.attachment_name);
                        setLesAttUrl(l.attachment_url);
                        setLesAttMime(l.attachment_mime);
                      }}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => requestDeleteLesson(l)}
                      className="px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-900 text-red-600 text-xs"
                    >
                      Archive
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB: PDF UPLOADS & WORKSHEETS */}
      {tab === 'uploads' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-bold">Uploaded PDFs, Worksheets & Assets ({uploads.length})</h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Upload new PDF worksheets directly or inspect and remove server-stored files.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#0B1B3A] text-[#F3D37A] text-xs font-semibold cursor-pointer">
              <Upload className="w-4 h-4" />
              <span>Upload New File</span>
              <input
                type="file"
                accept=".pdf,.doc,.docx,.png,.jpg,.jpeg,.txt"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  await uploadFile(file);
                  setNotice(`Uploaded ${file.name}.`);
                  await loadAllAdminData();
                }}
              />
            </label>
          </div>

          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl divide-y divide-slate-100 dark:divide-zinc-800">
            {uploads.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">No files uploaded yet.</div>
            ) : (
              uploads.map((f) => (
                <div key={f.filename} className="p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">{f.filename}</div>
                    <div className="text-xs text-slate-500 tabular-nums">
                      {(f.size / 1024).toFixed(1)} KB · {new Date(f.modifiedAt).toLocaleString()}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <a
                      href={f.url}
                      target="_blank"
                      rel="noreferrer"
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs font-medium"
                    >
                      View
                    </a>
                    <button
                      type="button"
                      onClick={() => requestDeleteUploadedFile(f)}
                      className="px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900 text-red-600 text-xs font-medium"
                    >
                      Archive
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB: TIMETABLE & EVENTS */}
      {tab === 'timetable' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="space-y-4">
            <form
              onSubmit={saveTimetableSlot}
              className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 space-y-3"
            >
              <h2 className="font-display text-sm font-bold">
                {editingSlotId ? 'Edit Timetable Period' : 'Add Timetable Period'}
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <select
                  value={ttDay}
                  onChange={(e) => setTtDay(e.target.value as TimetableSlot['day_of_week'])}
                  className="px-2.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                >
                  {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'].map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={ttPeriod}
                  onChange={(e) => setTtPeriod(Number(e.target.value))}
                  className="px-2.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
                <input
                  type="time"
                  value={ttStart}
                  onChange={(e) => setTtStart(e.target.value)}
                  className="px-2.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
                <input
                  type="time"
                  value={ttEnd}
                  onChange={(e) => setTtEnd(e.target.value)}
                  className="px-2.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  required
                  value={ttLabel}
                  onChange={(e) => setTtLabel(e.target.value)}
                  placeholder="Lesson label"
                  className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
                <select
                  value={ttSubj}
                  onChange={(e) => setTtSubj(e.target.value)}
                  className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                >
                  <option value="">Optional Subject Link</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <input
                  value={ttRoom}
                  onChange={(e) => setTtRoom(e.target.value)}
                  placeholder="Room"
                  className="px-2.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
                <input
                  value={ttTeacher}
                  onChange={(e) => setTtTeacher(e.target.value)}
                  placeholder="Teacher"
                  className="px-2.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
                <select
                  value={ttType}
                  onChange={(e) => setTtType(e.target.value as TimetableSlot['slot_type'])}
                  className="px-2.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                >
                  <option value="lesson">Lesson</option>
                  <option value="lab">Lab</option>
                  <option value="revision">Revision</option>
                  <option value="break">Break</option>
                </select>
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#0B1B3A] text-[#F3D37A] text-xs font-semibold"
              >
                {editingSlotId ? 'Save Period' : 'Add Period'}
              </button>
            </form>

            <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl divide-y divide-slate-100 dark:divide-zinc-800 max-h-96 overflow-y-auto">
              {timetable.map((slot) => (
                <div key={slot.id} className="p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">
                      {slot.day_of_week} P{slot.period_number} · {slot.label}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {slot.start_time}–{slot.end_time} · {slot.room} · {slot.teacher_name}
                    </div>
                  </div>
                  <div className="flex gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingSlotId(slot.id);
                        setTtDay(slot.day_of_week);
                        setTtPeriod(slot.period_number);
                        setTtStart(slot.start_time);
                        setTtEnd(slot.end_time);
                        setTtSubj(slot.subject_id || '');
                        setTtLabel(slot.label);
                        setTtRoom(slot.room);
                        setTtTeacher(slot.teacher_name);
                        setTtType(slot.slot_type);
                      }}
                      className="px-2 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => requestDeleteTimetableSlot(slot)}
                      className="px-2 py-1 rounded-lg border border-red-200 dark:border-red-900 text-red-600 text-xs"
                    >
                      Archive
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-4">
            <form
              onSubmit={saveCalendarEvent}
              className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 space-y-3"
            >
              <h2 className="font-display text-sm font-bold">
                {editingEvtId ? 'Edit School Event' : 'Add School Event'}
              </h2>
              <input
                required
                value={evtTitle}
                onChange={(e) => setEvtTitle(e.target.value)}
                placeholder="Event title"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="date"
                  required
                  value={evtDate}
                  onChange={(e) => setEvtDate(e.target.value)}
                  className="px-2.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
                <input
                  type="time"
                  value={evtTime}
                  onChange={(e) => setEvtTime(e.target.value)}
                  className="px-2.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
                <select
                  value={evtCat}
                  onChange={(e) => setEvtCat(e.target.value as CalendarEventItem['category'])}
                  className="px-2.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                >
                  <option value="school_event">School Event</option>
                  <option value="class_activity">Class Activity</option>
                  <option value="important_date">Important Date</option>
                </select>
              </div>
              <input
                value={evtLoc}
                onChange={(e) => setEvtLoc(e.target.value)}
                placeholder="Location"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
              <textarea
                rows={2}
                value={evtDesc}
                onChange={(e) => setEvtDesc(e.target.value)}
                placeholder="Description"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#0B1B3A] text-[#F3D37A] text-xs font-semibold"
              >
                {editingEvtId ? 'Save Event' : 'Add Event'}
              </button>
            </form>

            <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl divide-y divide-slate-100 dark:divide-zinc-800">
              {events.map((ev) => (
                <div key={ev.id} className="p-3.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{ev.title}</div>
                    <div className="text-xs text-slate-500">
                      {ev.event_date} {ev.event_time} · {ev.location}
                    </div>
                  </div>
                  <div className="flex gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingEvtId(ev.id);
                        setEvtTitle(ev.title);
                        setEvtDate(ev.event_date);
                        setEvtTime(ev.event_time);
                        setEvtCat(ev.category);
                        setEvtLoc(ev.location);
                        setEvtDesc(ev.description);
                      }}
                      className="px-2 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => requestDeleteCalendarEvent(ev)}
                      className="px-2 py-1 rounded-lg border border-red-200 dark:border-red-900 text-red-600 text-xs"
                    >
                      Archive
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB: EXAMS & COUNTDOWN */}
      {tab === 'exams' && (
        <div className="space-y-6">
          {isSuperAdmin ? (
            <form
              onSubmit={saveCountdownAndClassSettings}
              className="bg-white dark:bg-zinc-900 border border-[#D4AF37]/40 rounded-2xl p-6 space-y-4"
            >
              <h2 className="font-display text-base font-bold">
                Final IGCSE May/June 2027 Examination Countdown
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Target Start Date & Time</label>
                  <input
                    type="datetime-local"
                    value={countdownLocal}
                    onChange={(e) => setCountdownLocal(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Countdown Heading</label>
                  <input
                    value={classSettings.final_exam_label}
                    onChange={(e) => setClassSettings({ ...classSettings, final_exam_label: e.target.value })}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Zero-Countdown Message</label>
                <input
                  value={classSettings.final_exam_zero_message}
                  onChange={(e) => setClassSettings({ ...classSettings, final_exam_zero_message: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#0B1B3A] text-[#F3D37A] text-xs font-semibold"
              >
                Save Countdown Target
              </button>
            </form>
          ) : (
            <div className="bg-slate-50 dark:bg-zinc-900/60 border border-slate-200 dark:border-zinc-800 rounded-2xl p-4 text-xs text-slate-600 dark:text-zinc-400">
              <span className="font-semibold text-slate-800 dark:text-zinc-200">Countdown Settings:</span> Platform-wide countdown configuration is restricted to the Primary Super Administrator. You can schedule mock and unit exams below.
            </div>
          )}

          <form
            onSubmit={saveExam}
            className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-6 space-y-3"
          >
            <h3 className="font-display text-sm font-bold">
              {editingExamId ? 'Edit Scheduled Exam' : 'Schedule Mock / Unit Exam'}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <select
                required
                value={exSubj}
                onChange={(e) => setExSubj(e.target.value)}
                className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <input
                required
                value={exTitle}
                onChange={(e) => setExTitle(e.target.value)}
                placeholder="Exam title"
                className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
              <input
                value={exType}
                onChange={(e) => setExType(e.target.value)}
                placeholder="Type (Mock / Unit Test)"
                className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <input
                type="date"
                required
                value={exDate}
                onChange={(e) => setExDate(e.target.value)}
                className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
              <input
                type="time"
                required
                value={exStart}
                onChange={(e) => setExStart(e.target.value)}
                className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
              <input
                type="number"
                min={15}
                value={exDur}
                onChange={(e) => setExDur(Number(e.target.value))}
                placeholder="Minutes"
                className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
              <input
                value={exRoom}
                onChange={(e) => setExRoom(e.target.value)}
                placeholder="Room"
                className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                value={exCode}
                onChange={(e) => setExCode(e.target.value)}
                placeholder="Paper code (e.g. 0620/41)"
                className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
              <input
                value={exTopics}
                onChange={(e) => setExTopics(e.target.value)}
                placeholder="Syllabus topics covered"
                className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-[#0B1B3A] text-[#F3D37A] text-xs font-semibold"
            >
              {editingExamId ? 'Save Exam' : 'Schedule Exam'}
            </button>
          </form>

          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl divide-y divide-slate-100 dark:divide-zinc-800">
            {exams.map((ex) => (
              <div key={ex.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold">{ex.title}</div>
                  <div className="text-xs text-slate-500">
                    {ex.subject_name} · {ex.exam_date} at {ex.start_time} · {ex.duration_minutes} mins · {ex.room}
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingExamId(ex.id);
                      setExSubj(ex.subject_id);
                      setExTitle(ex.title);
                      setExType(ex.exam_type);
                      setExDate(ex.exam_date);
                      setExStart(ex.start_time);
                      setExDur(ex.duration_minutes);
                      setExRoom(ex.room);
                      setExCode(ex.board_paper_code);
                      setExTopics(ex.syllabus_topics);
                    }}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => requestDeleteExam(ex)}
                    className="px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-900 text-red-600 text-xs"
                  >
                    Archive
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB: POP QUIZZES */}
      {tab === 'quizzes' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-bold">Pop Quizzes & Question Bank ({quizzes.length})</h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Publish, unpublish, delete quizzes, or open the full Pop Quiz Question Builder.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('quizzes')}
              className="px-4 py-2 rounded-xl bg-[#0B1B3A] text-[#F3D37A] text-xs font-semibold"
            >
              Open Quiz Question Builder →
            </button>
          </div>

          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl divide-y divide-slate-100 dark:divide-zinc-800">
            {quizzes.map((q) => (
              <div key={q.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold">{q.title}</div>
                  <div className="text-xs text-slate-500">
                    {q.subject_name} · {q.topic} · {q.questionCount} questions · {q.duration_minutes} mins · Status: {q.status}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={q.status}
                    onChange={(e) => void updateQuizStatus(q, e.target.value as 'draft' | 'published' | 'scheduled')}
                    className="px-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                  >
                    <option value="published">Published</option>
                    <option value="scheduled">Scheduled</option>
                    <option value="draft">Draft</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => onNavigate('quizzes')}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs"
                  >
                    Edit Questions
                  </button>
                  <button
                    type="button"
                    onClick={() => requestDeleteQuiz(q)}
                    className="px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-900 text-red-600 text-xs"
                  >
                    Archive
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB: STUDENT REWARDS MANAGEMENT */}
      {tab === 'leaderboard' && (
        <StudentRewardsManager currentUser={user} onSyncStudents={loadAllAdminData} />
      )}

      {/* TAB: ANNOUNCEMENTS */}
      {tab === 'announcements' && (
        <div className="space-y-6">
          <form
            onSubmit={saveAnnouncement}
            className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-6 space-y-3"
          >
            <h2 className="font-display text-base font-bold">
              {editingAnnId ? 'Edit Class Announcement' : 'Post Class Announcement'}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                required
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                placeholder="Announcement headline"
                className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
              <select
                value={annCat}
                onChange={(e) => setAnnCat(e.target.value as AnnouncementItem['category'])}
                className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              >
                <option value="important">Important Notice</option>
                <option value="exam">Exam Update</option>
                <option value="homework">Homework Update</option>
                <option value="timetable">Timetable Change</option>
                <option value="event">School Event</option>
                <option value="birthday">Birthday Celebration</option>
              </select>
            </div>
            <textarea
              required
              rows={3}
              value={annContent}
              onChange={(e) => setAnnContent(e.target.value)}
              placeholder="Announcement details..."
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={annPinned}
                  onChange={(e) => setAnnPinned(e.target.checked)}
                />
                <Pin className="w-3.5 h-3.5 text-red-600" />
                <span>Pin to top of announcements</span>
              </label>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#0B1B3A] text-[#F3D37A] text-xs font-semibold"
              >
                {editingAnnId ? 'Save Announcement' : 'Publish Announcement'}
              </button>
            </div>
          </form>

          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl divide-y divide-slate-100 dark:divide-zinc-800">
            {announcements.map((a) => (
              <div key={a.id} className="p-4 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold">{a.title}</span>
                    {a.pinned === 1 && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-red-100 dark:bg-red-950/40 text-red-700 dark:text-red-300">
                        Pinned
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-zinc-400 mt-1">{a.content}</p>
                </div>
                <div className="flex gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingAnnId(a.id);
                      setAnnTitle(a.title);
                      setAnnContent(a.content);
                      setAnnCat(a.category);
                      setAnnPinned(a.pinned === 1);
                    }}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => requestDeleteAnnouncement(a)}
                    className="px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-900 text-red-600 text-xs"
                  >
                    Archive
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB: COMMUNITY MODERATION CENTER */}
      {tab === 'moderation' && (
        <div className="space-y-6">
          <CommunityModerationCenter user={user} onSync={() => void loadAllAdminData()} />

          {isSuperAdmin && (
            <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-sm font-bold">Quick Study Group Metadata ({groups.length})</h2>
                  <p className="text-[11px] text-slate-500">
                    Use the Community Management tab for full group inspection, archiving, and restoration.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setTab('community-control')}
                  className="px-3 py-1.5 rounded-lg bg-[#0B1B3A] text-[#F3D37A] text-xs font-semibold"
                >
                  Open Community Management →
                </button>
              </div>
              {editingGroupId && (
                <form onSubmit={saveStudyGroupEdit} className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-950 space-y-2">
                  <input
                    required
                    value={grpName}
                    onChange={(e) => setGrpName(e.target.value)}
                    placeholder="Group name"
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-zinc-700"
                  />
                  <input
                    value={grpDesc}
                    onChange={(e) => setGrpDesc(e.target.value)}
                    placeholder="Description"
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-zinc-700"
                  />
                  <div className="flex gap-2">
                    <button type="submit" className="px-3 py-1 rounded-lg bg-[#0B1B3A] text-[#F3D37A] text-xs font-semibold">
                      Save
                    </button>
                    <button type="button" onClick={() => setEditingGroupId(null)} className="px-3 py-1 text-xs">
                      Cancel
                    </button>
                  </div>
                </form>
              )}
              <div className="divide-y divide-slate-100 dark:divide-zinc-800">
                {groups.map((g) => (
                  <div key={g.id} className="py-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate">{g.name}</div>
                      <div className="text-xs text-slate-500">
                        {g.member_count} members · {g.message_count} messages
                      </div>
                    </div>
                    <div className="flex gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingGroupId(g.id);
                          setGrpName(g.name);
                          setGrpDesc(g.description);
                        }}
                        className="px-2 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => requestDeleteStudyGroup(g)}
                        className="px-2 py-1 rounded-lg border border-red-200 dark:border-red-900 text-red-600 text-xs"
                      >
                        Archive
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB: SUPER ADMIN COMMUNITY MANAGEMENT */}
      {tab === 'community-control' && isSuperAdmin && (
        <SuperAdminCommunityManager user={user} onSync={() => void loadAllAdminData()} />
      )}

      {/* TAB: BIRTHDAYS, SETTINGS & NOTIFICATIONS */}
      {tab === 'birthdays-settings' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <form
              onSubmit={sendBirthdayCelebration}
              className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-6 space-y-3"
            >
              <h2 className="font-display text-sm font-bold flex items-center gap-2">
                <Cake className="w-4 h-4 text-pink-600" />
                <span>Birthday Celebrations</span>
              </h2>
              <select
                required
                value={bdayStudentId}
                onChange={(e) => setBdayStudentId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              >
                {students.map((s) => (
                  <option key={s.id} value={s.id}>{s.full_name}</option>
                ))}
              </select>
              <textarea
                rows={2}
                value={bdayMessage}
                onChange={(e) => setBdayMessage(e.target.value)}
                placeholder="Optional custom birthday celebration message..."
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-pink-600 hover:bg-pink-700 text-white text-xs font-semibold"
              >
                Post Official Birthday Celebration
              </button>
            </form>

            <form
              onSubmit={sendClassBroadcast}
              className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-6 space-y-3"
            >
              <h2 className="font-display text-sm font-bold flex items-center gap-2">
                <Bell className="w-4 h-4 text-blue-600" />
                <span>Broadcast Notification to Class 10 D</span>
              </h2>
              <input
                required
                value={broadcastTitle}
                onChange={(e) => setBroadcastTitle(e.target.value)}
                placeholder="Alert title"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
              <textarea
                required
                rows={2}
                value={broadcastBody}
                onChange={(e) => setBroadcastBody(e.target.value)}
                placeholder="Notification message for all classmates..."
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send Class Alert</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await apiRequest('/api/notifications/run-scheduler', { method: 'POST' });
                    setNotice('Executed deadline & birthday reminder scheduler.');
                  }}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-medium"
                >
                  Run Reminder Scheduler
                </button>
              </div>
            </form>
          </div>

          {isSuperAdmin ? (
            <form
              onSubmit={saveCountdownAndClassSettings}
              className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-6 space-y-3"
            >
              <h2 className="font-display text-sm font-bold">Website Cohort &amp; Examination Settings (Super Admin Only)</h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <input
                  value={classSettings.class_year_group}
                  onChange={(e) => setClassSettings({ ...classSettings, class_year_group: e.target.value })}
                  placeholder="Year Group"
                  className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
                <input
                  value={classSettings.class_programme}
                  onChange={(e) => setClassSettings({ ...classSettings, class_programme: e.target.value })}
                  placeholder="Programme"
                  className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
                <input
                  value={classSettings.class_session}
                  onChange={(e) => setClassSettings({ ...classSettings, class_session: e.target.value })}
                  placeholder="Session"
                  className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
                <input
                  value={classSettings.class_country}
                  onChange={(e) => setClassSettings({ ...classSettings, class_country: e.target.value })}
                  placeholder="Country"
                  className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#0B1B3A] text-[#F3D37A] text-xs font-semibold"
              >
                Save Website Settings
              </button>
            </form>
          ) : (
            <div className="bg-slate-50 dark:bg-zinc-900/60 border border-slate-200 dark:border-zinc-800 rounded-2xl p-4 text-xs text-slate-600 dark:text-zinc-400">
              <span className="font-semibold text-slate-800 dark:text-zinc-200">Website Configuration:</span> Modifying cohort metadata and global website settings is restricted to the Primary Super Administrator.
            </div>
          )}
        </div>
      )}

      {/* TAB: RECOVERY & FIREBASE BACKUPS */}
      {tab === 'recovery' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-zinc-900 border border-[#D4AF37]/40 rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="font-display text-base font-bold flex items-center gap-2">
                <Database className="w-4 h-4 text-[#9A7418] dark:text-[#F3D37A]" />
                <span>Permanent Firebase Backup &amp; Recovery Archive</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                All deletions are archived rather than permanently erased. Restore any archived item below or verify a full sync snapshot to Firebase Firestore.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleFullCloudBackup()}
              disabled={backingUpCloud}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0B1B3A] hover:bg-[#132954] disabled:opacity-60 text-[#F3D37A] border border-[#D4AF37]/40 text-xs font-semibold"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${backingUpCloud ? 'animate-spin' : ''}`} />
              <span>{backingUpCloud ? 'Backing Up to Firebase...' : 'Verify & Backup All Data to Firebase'}</span>
            </button>
          </div>

          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-sm font-bold flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-emerald-600" />
                <span>Archived Records (One-Click Restore)</span>
              </h3>
              <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                {deletedData
                  ? Object.values(deletedData).reduce((sum, arr) => sum + (Array.isArray(arr) ? arr.length : 0), 0)
                  : 0}{' '}
                archived items
              </span>
            </div>

            {!deletedData ||
            Object.values(deletedData).every((arr) => !Array.isArray(arr) || arr.length === 0) ? (
              <div className="py-8 text-center text-xs text-slate-500 dark:text-zinc-400">
                No archived items right now. All accounts, homework, lessons, files, and schedules are active.
              </div>
            ) : (
              <div className="space-y-3">
                {[
                  ...(deletedData.homework || []).map((x) => ({
                    type: 'homework' as RestoreEntityType,
                    category: 'Homework',
                    id: x.id,
                    title: x.title,
                    meta: `Due ${x.deadline_date}`,
                    deletedAt: x.deleted_at,
                  })),
                  ...(deletedData.subjects || []).map((x) => ({
                    type: 'subject' as RestoreEntityType,
                    category: 'Subject',
                    id: x.id,
                    title: x.name,
                    meta: x.board,
                    deletedAt: x.deleted_at,
                  })),
                  ...(deletedData.lessons || []).map((x) => ({
                    type: 'lesson' as RestoreEntityType,
                    category: 'Lesson Material',
                    id: x.id,
                    title: x.title,
                    meta: x.topic,
                    deletedAt: x.deleted_at,
                  })),
                  ...(deletedData.uploaded_files || []).map((x) => ({
                    type: 'uploaded_file' as RestoreEntityType,
                    category: 'Uploaded File',
                    id: x.id,
                    title: x.file_name,
                    meta: x.storage_path,
                    deletedAt: x.deleted_at,
                  })),
                  ...(deletedData.quizzes || []).map((x) => ({
                    type: 'quiz' as RestoreEntityType,
                    category: 'Pop Quiz',
                    id: x.id,
                    title: x.title,
                    meta: x.topic,
                    deletedAt: x.deleted_at,
                  })),
                  ...(deletedData.exams || []).map((x) => ({
                    type: 'exam' as RestoreEntityType,
                    category: 'Exam',
                    id: x.id,
                    title: x.title,
                    meta: x.exam_date,
                    deletedAt: x.deleted_at,
                  })),
                  ...(deletedData.announcements || []).map((x) => ({
                    type: 'announcement' as RestoreEntityType,
                    category: 'Announcement',
                    id: x.id,
                    title: x.title,
                    meta: x.category,
                    deletedAt: x.deleted_at,
                  })),
                  ...(deletedData.timetable_slots || []).map((x) => ({
                    type: 'timetable_slot' as RestoreEntityType,
                    category: 'Timetable Slot',
                    id: x.id,
                    title: `${x.day_of_week} P${x.period_number}`,
                    meta: x.custom_label || 'Period',
                    deletedAt: x.deleted_at,
                  })),
                  ...(deletedData.calendar_events || []).map((x) => ({
                    type: 'calendar_event' as RestoreEntityType,
                    category: 'Calendar Event',
                    id: x.id,
                    title: x.title,
                    meta: x.event_date,
                    deletedAt: x.deleted_at,
                  })),
                  ...(deletedData.study_groups || []).map((x) => ({
                    type: 'study_group' as RestoreEntityType,
                    category: 'Study Group',
                    id: x.id,
                    title: x.name,
                    meta: 'Study Group',
                    deletedAt: x.deleted_at,
                  })),
                  ...(deletedData.custom_badges || []).map((x) => ({
                    type: 'custom_badge' as RestoreEntityType,
                    category: 'Custom Badge',
                    id: x.id,
                    title: x.name,
                    meta: x.rarity,
                    deletedAt: x.deleted_at,
                  })),
                  ...(isSuperAdmin
                    ? (deletedData.users || []).map((x) => ({
                        type: 'user' as RestoreEntityType,
                        category: 'Account',
                        id: x.id,
                        title: x.full_name,
                        meta: `${x.email}${x.student_number ? ` · #${x.student_number}` : ''}`,
                        deletedAt: x.deleted_at,
                      }))
                    : []),
                ].map((item) => (
                  <div
                    key={`${item.type}-${item.id}`}
                    className="p-3.5 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-slate-200 dark:bg-zinc-800 text-[10px] font-semibold">
                          {item.category}
                        </span>
                        <span className="text-xs font-semibold truncate">{item.title}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {item.meta} · Archived {item.deletedAt ? new Date(item.deletedAt).toLocaleString() : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => requestRestoreRecord(item.type, item.id, `${item.category}: ${item.title}`)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Restore</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold flex items-center gap-2">
                  <History className="w-4 h-4 text-[#9A7418] dark:text-[#F3D37A]" />
                  <span>Permanent Data &amp; Administrator Action Audit Log</span>
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Append-only history recording creations, edits, archives, and restorations across all website data.
                </p>
              </div>
            </div>
            {adminAuditLogs.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500 dark:text-zinc-400">
                No administrative mutations logged yet.
              </div>
            ) : (
              <div className="overflow-x-auto max-h-96 overflow-y-auto">
                <table className="w-full text-left text-xs whitespace-nowrap">
                  <thead className="sticky top-0 bg-white dark:bg-zinc-900 text-slate-500 border-b border-slate-200 dark:border-zinc-800">
                    <tr>
                      <th className="py-2 pr-3">Timestamp</th>
                      <th className="py-2 pr-3">Administrator</th>
                      <th className="py-2 pr-3">Action</th>
                      <th className="py-2 pr-3">Entity</th>
                      <th className="py-2">Record</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                    {adminAuditLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-2 pr-3 text-[11px] text-slate-500 tabular-nums">
                          {new Date(log.created_at).toLocaleString()}
                        </td>
                        <td className="py-2 pr-3 font-medium">
                          {log.admin_name}{' '}
                          <span className="text-[10px] text-slate-400">({log.admin_role})</span>
                        </td>
                        <td className="py-2 pr-3 font-mono text-[11px]">{log.action_type}</td>
                        <td className="py-2 pr-3 text-[11px]">{log.entity_type}</td>
                        <td className="py-2 text-[11px] max-w-xs truncate" title={log.entity_title || log.details}>
                          {log.entity_title || log.entity_id}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmActionModal
        open={Boolean(pendingConfirm)}
        title={pendingConfirm?.title || ''}
        description={pendingConfirm?.description || ''}
        confirmLabel={pendingConfirm?.confirmLabel || 'Confirm'}
        variant={pendingConfirm?.variant || 'danger'}
        loading={confirmLoading}
        onCancel={() => {
          if (!confirmLoading) setPendingConfirm(null);
        }}
        onConfirm={async () => {
          if (!pendingConfirm) return;
          setConfirmLoading(true);
          try {
            await pendingConfirm.onConfirm();
          } finally {
            setConfirmLoading(false);
            setPendingConfirm(null);
          }
        }}
      />
    </div>
  );
};
