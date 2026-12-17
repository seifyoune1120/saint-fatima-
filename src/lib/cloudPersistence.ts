import {
  collection,
  CollectionReference,
  deleteDoc,
  doc,
  DocumentData,
  getDoc,
  getDocs,
  getDocsFromServer,
  limit,
  onSnapshot,
  orderBy,
  Query,
  query,
  QuerySnapshot,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { apiRequest } from './api';
import { auth, db } from './firebase';
import type {
  AnnouncementItem,
  CalendarEventItem,
  ClassCommunityMessage,
  ClassCommunityNotificationPrefs,
  ClassCommunityPoll,
  ClassCommunitySettings,
  ExamItem,
  GroupFile,
  GroupMessage,
  HomeworkItem,
  LessonMaterial,
  StudyGroup,
  Subject,
  TimetableSlot,
  UserProfile,
} from '../types';

export type CloudSaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export interface CloudSaveState {
  status: CloudSaveStatus;
  lastSavedAt: string | null;
  lastError: string | null;
  pendingCount: number;
}

interface QueuedCloudOp {
  id: string;
  label: string;
  run: () => Promise<void>;
  attempts: number;
}

let state: CloudSaveState = {
  status: 'idle',
  lastSavedAt: null,
  lastError: null,
  pendingCount: 0,
};

const listeners = new Set<(next: CloudSaveState) => void>();
const retryQueue: QueuedCloudOp[] = [];
let activeWriteCount = 0;

function emitState(partial: Partial<CloudSaveState>) {
  state = { ...state, ...partial, pendingCount: retryQueue.length };
  listeners.forEach((cb) => cb(state));
}

export function getCloudSaveState(): CloudSaveState {
  return state;
}

export function subscribeCloudSaveStatus(listener: (next: CloudSaveState) => void): () => void {
  listeners.add(listener);
  listener(state);
  return () => {
    listeners.delete(listener);
  };
}

export function toSafeFirestoreId(raw: string): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  return cleaned || `doc_${Date.now()}`;
}

function toTimestamp(isoOrNow?: string | null): Timestamp {
  if (isoOrNow) {
    const parsed = new Date(isoOrNow);
    if (!Number.isNaN(parsed.getTime())) {
      return Timestamp.fromDate(parsed);
    }
  }
  return Timestamp.now();
}

function timestampToIso(val: unknown): string {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof (val as { toDate?: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return '';
}

function isCloudSignedIn(): boolean {
  return Boolean(auth.currentUser && !auth.currentUser.isAnonymous);
}

/**
 * Wraps any Firebase write so the UI displays Saving -> Saved / Save Failed
 * and automatically retries transient failures with exponential backoff.
 */
export async function runWithCloudSave(label: string, fn: () => Promise<void>): Promise<void> {
  activeWriteCount++;
  emitState({ status: 'saving', lastError: null });
  try {
    await fn();
    activeWriteCount = Math.max(0, activeWriteCount - 1);
    if (activeWriteCount === 0 && retryQueue.length === 0) {
      emitState({
        status: 'saved',
        lastSavedAt: new Date().toISOString(),
        lastError: null,
      });
    }
  } catch (err) {
    activeWriteCount = Math.max(0, activeWriteCount - 1);
    const msg = err instanceof Error ? err.message : String(err || 'Cloud save failed');
    const op: QueuedCloudOp = {
      id: `${label}-${Date.now()}`,
      label,
      run: fn,
      attempts: 1,
    };
    const isPermissionError = msg.includes('PERMISSION_DENIED') || msg.includes('Missing or insufficient permissions');
    if (!isPermissionError && retryQueue.length < 30) {
      retryQueue.push(op);
      scheduleRetryLoop();
    }
    emitState({
      status: 'error',
      lastError: `${label}: ${msg.slice(0, 120)}`,
    });
  }
}

/**
 * Confirmed Firebase write: updates UI status indicator and rethrows on failure
 * so callers never display false "Saved" states when Firestore rejects a write.
 */
export async function runConfirmedCloudSave(label: string, fn: () => Promise<void>): Promise<void> {
  if (!isCloudSignedIn()) return;
  activeWriteCount++;
  emitState({ status: 'saving', lastError: null });
  try {
    await fn();
    activeWriteCount = Math.max(0, activeWriteCount - 1);
    if (activeWriteCount === 0 && retryQueue.length === 0) {
      emitState({
        status: 'saved',
        lastSavedAt: new Date().toISOString(),
        lastError: null,
      });
    }
  } catch (err) {
    activeWriteCount = Math.max(0, activeWriteCount - 1);
    const msg = err instanceof Error ? err.message : String(err || 'Cloud save failed');
    emitState({
      status: 'error',
      lastError: `${label}: ${msg.slice(0, 120)}`,
    });
    throw err;
  }
}

let retryTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleRetryLoop() {
  if (retryTimer || retryQueue.length === 0) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void retryPendingCloudWrites();
  }, 2500);
}

export async function retryPendingCloudWrites(): Promise<void> {
  if (retryQueue.length === 0) {
    emitState({ status: 'saved', lastError: null, lastSavedAt: new Date().toISOString() });
    return;
  }
  emitState({ status: 'saving', lastError: null });
  const batch = retryQueue.splice(0, retryQueue.length);
  for (const op of batch) {
    try {
      await op.run();
    } catch (err) {
      op.attempts += 1;
      if (op.attempts <= 3) {
        retryQueue.push(op);
      }
      const msg = err instanceof Error ? err.message : String(err || 'Retry failed');
      emitState({ status: 'error', lastError: `${op.label}: ${msg.slice(0, 120)}` });
    }
  }
  if (retryQueue.length === 0) {
    emitState({ status: 'saved', lastError: null, lastSavedAt: new Date().toISOString() });
  } else {
    scheduleRetryLoop();
  }
}

// ==================== RETURNING USER RECOVERY FROM FIRESTORE ====================

export async function fetchReturningUserProfileFromFirestore(): Promise<{
  fullName?: string;
  className?: string;
  avatarUrl?: string;
  aboutMe?: string;
  email?: string;
  phone?: string;
  dateOfBirth?: string;
  birthdayVisibility?: string;
  themePreference?: 'light' | 'dark';
  emailNotifications?: boolean;
  whatsappNotifications?: boolean;
  whatsappConsent?: boolean;
  birthdayCelebratedYear?: number;
  studentNumber?: string;
  points?: number;
} | null> {
  const current = auth.currentUser;
  if (!current || current.isAnonymous) return null;
  try {
    const pubSnap = await getDoc(doc(db, 'users', current.uid));
    if (!pubSnap.exists()) return null;
    const pub = pubSnap.data();
    const privSnap = await getDoc(doc(db, 'users', current.uid, 'private', 'info')).catch(() => null);
    const priv = privSnap && privSnap.exists() ? privSnap.data() : {};
    return {
      fullName: typeof pub.fullName === 'string' ? pub.fullName : undefined,
      className: typeof pub.className === 'string' ? pub.className : undefined,
      avatarUrl: typeof pub.avatarUrl === 'string' ? pub.avatarUrl : undefined,
      aboutMe: typeof pub.aboutMe === 'string' ? pub.aboutMe : undefined,
      studentNumber: typeof pub.studentNumber === 'string' ? pub.studentNumber : undefined,
      points: typeof pub.points === 'number' ? pub.points : undefined,
      email: typeof priv.email === 'string' ? priv.email : current.email || undefined,
      phone: typeof priv.phone === 'string' ? priv.phone : undefined,
      dateOfBirth: typeof priv.dateOfBirth === 'string' ? priv.dateOfBirth : undefined,
      birthdayVisibility: typeof priv.birthdayVisibility === 'string' ? priv.birthdayVisibility : undefined,
      themePreference: priv.themePreference === 'dark' ? 'dark' : priv.themePreference === 'light' ? 'light' : undefined,
      emailNotifications: typeof priv.emailNotifications === 'boolean' ? priv.emailNotifications : undefined,
      whatsappNotifications: typeof priv.whatsappNotifications === 'boolean' ? priv.whatsappNotifications : undefined,
      whatsappConsent: typeof priv.whatsappConsent === 'boolean' ? priv.whatsappConsent : undefined,
      birthdayCelebratedYear:
        typeof priv.birthdayCelebratedYear === 'number' ? priv.birthdayCelebratedYear : undefined,
    };
  } catch {
    return null;
  }
}

// ==================== ENTITY FIRESTORE WRITERS ====================

export async function saveSubjectToFirestore(subj: Partial<Subject> & { id: string }, isDeleted = false): Promise<void> {
  if (!isCloudSignedIn()) return;
  const id = toSafeFirestoreId(subj.id);
  await runConfirmedCloudSave('Save Subject', async () => {
    const ref = doc(db, 'subjects', id);
    const snap = await getDoc(ref);
    const payload = {
      id,
      name: String(subj.name || 'Subject').slice(0, 80),
      board: String(subj.board || 'Cambridge IGCSE').slice(0, 80),
      code: String(subj.code || '').slice(0, 30),
      accentColor: String(subj.accent_color || '#1e40af').slice(0, 20),
      description: String(subj.description || '').slice(0, 1000),
      sortOrder: Math.max(0, Math.min(500, Math.floor(Number(subj.sort_order ?? 10)))),
      isDeleted: Boolean(isDeleted),
      updatedAt: serverTimestamp(),
    };
    if (!snap.exists()) {
      await setDoc(ref, payload);
    } else {
      await updateDoc(ref, payload);
    }
  });
}

export async function saveLessonToFirestore(
  lesson: Partial<LessonMaterial> & { id: string; subject_id: string },
  isDeleted = false
): Promise<void> {
  if (!isCloudSignedIn()) return;
  const id = toSafeFirestoreId(lesson.id);
  const uid = auth.currentUser!.uid;
  await runConfirmedCloudSave('Save Lesson', async () => {
    const ref = doc(db, 'lessons', id);
    const snap = await getDoc(ref);
    const allowedTypes = ['lesson', 'worksheet', 'past_paper', 'revision_guide', 'pdf'];
    const rawType = String(lesson.material_type || 'lesson');
    const materialType = allowedTypes.includes(rawType) ? rawType : 'lesson';

    if (!snap.exists()) {
      await setDoc(ref, {
        id,
        subjectId: toSafeFirestoreId(lesson.subject_id),
        unit: String(lesson.unit || '').slice(0, 160),
        topic: String(lesson.topic || '').slice(0, 160),
        chapter: String(lesson.chapter || '').slice(0, 160),
        title: String(lesson.title || 'Lesson').slice(0, 200),
        materialType,
        summary: String(lesson.summary || '').slice(0, 5000),
        writtenExplanation: String(lesson.written_explanation || '').slice(0, 20000),
        stepByStep: String(lesson.step_by_step || '').slice(0, 20000),
        workedExamples: String(lesson.worked_examples || '').slice(0, 20000),
        definitions: String(lesson.definitions || '').slice(0, 20000),
        revisionNotes: String(lesson.revision_notes || '').slice(0, 20000),
        examQuestions: String(lesson.exam_questions || '').slice(0, 20000),
        attachmentName: String(lesson.attachment_name || '').slice(0, 255),
        attachmentUrl: String(lesson.attachment_url || '').slice(0, 1200),
        attachmentMime: String(lesson.attachment_mime || '').slice(0, 120),
        extractedText: String(lesson.extracted_text || '').slice(0, 50000),
        createdByUid: uid,
        isDeleted: Boolean(isDeleted),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        subjectId: toSafeFirestoreId(lesson.subject_id),
        unit: String(lesson.unit ?? snap.data().unit ?? '').slice(0, 160),
        topic: String(lesson.topic ?? snap.data().topic ?? '').slice(0, 160),
        chapter: String(lesson.chapter ?? snap.data().chapter ?? '').slice(0, 160),
        title: String(lesson.title ?? snap.data().title ?? 'Lesson').slice(0, 200),
        materialType,
        summary: String(lesson.summary ?? snap.data().summary ?? '').slice(0, 5000),
        writtenExplanation: String(lesson.written_explanation ?? snap.data().writtenExplanation ?? '').slice(0, 20000),
        stepByStep: String(lesson.step_by_step ?? snap.data().stepByStep ?? '').slice(0, 20000),
        workedExamples: String(lesson.worked_examples ?? snap.data().workedExamples ?? '').slice(0, 20000),
        definitions: String(lesson.definitions ?? snap.data().definitions ?? '').slice(0, 20000),
        revisionNotes: String(lesson.revision_notes ?? snap.data().revisionNotes ?? '').slice(0, 20000),
        examQuestions: String(lesson.exam_questions ?? snap.data().examQuestions ?? '').slice(0, 20000),
        attachmentName: String(lesson.attachment_name ?? snap.data().attachmentName ?? '').slice(0, 255),
        attachmentUrl: String(lesson.attachment_url ?? snap.data().attachmentUrl ?? '').slice(0, 1200),
        extractedText: String(lesson.extracted_text ?? snap.data().extractedText ?? '').slice(0, 50000),
        isDeleted: Boolean(isDeleted),
        updatedAt: serverTimestamp(),
      });
    }
  });
}

export async function saveHomeworkToFirestore(
  hw: Partial<HomeworkItem> & { id: string; subject_id?: string; title?: string },
  opts?: { isDeleted?: boolean }
): Promise<void> {
  if (!isCloudSignedIn()) return;
  const id = toSafeFirestoreId(hw.id);
  const uid = auth.currentUser!.uid;
  const isDeleted = Boolean(opts?.isDeleted);

  await runConfirmedCloudSave('Save Homework', async () => {
    const ref = doc(db, 'homework', id);
    const snap = await getDoc(ref);

    if (!snap.exists()) {
      await setDoc(ref, {
        id,
        subjectId: toSafeFirestoreId(hw.subject_id || 'sub_general'),
        subjectName: String(hw.subject_name || 'IGCSE Subject').slice(0, 80),
        board: String(hw.board || 'Cambridge IGCSE').slice(0, 80),
        title: String(hw.title || 'Homework').slice(0, 240),
        description: String(hw.description || '').slice(0, 5000),
        instructions: String(hw.instructions || '').slice(0, 5000),
        attachmentName: String(hw.attachment_name || '').slice(0, 255),
        attachmentUrl: String(hw.attachment_url || '').slice(0, 1200),
        datePublished: String(hw.date_published || new Date().toISOString().slice(0, 10)).slice(0, 30),
        deadlineDate: String(hw.deadline_date || new Date().toISOString().slice(0, 10)).slice(0, 20),
        deadlineTime: String(hw.deadline_time || '23:59').slice(0, 20),
        className: 'YEAR 10 – CLASS 10 D',
        createdByUid: uid,
        isDeleted,
        deletedAt: isDeleted ? new Date().toISOString() : '',
        deletedByUid: isDeleted ? uid : '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existing = snap.data();
      await updateDoc(ref, {
        subjectId: hw.subject_id ? toSafeFirestoreId(hw.subject_id) : existing.subjectId,
        subjectName: String(hw.subject_name ?? existing.subjectName ?? 'Subject').slice(0, 80),
        board: String(hw.board ?? existing.board ?? 'IGCSE').slice(0, 80),
        title: String(hw.title ?? existing.title ?? 'Homework').slice(0, 240),
        description: String(hw.description ?? existing.description ?? '').slice(0, 5000),
        instructions: String(hw.instructions ?? existing.instructions ?? '').slice(0, 5000),
        attachmentName: String(hw.attachment_name ?? existing.attachmentName ?? '').slice(0, 255),
        attachmentUrl: String(hw.attachment_url ?? existing.attachmentUrl ?? '').slice(0, 1200),
        datePublished: String(hw.date_published ?? existing.datePublished ?? '').slice(0, 30),
        deadlineDate: String(hw.deadline_date ?? existing.deadlineDate ?? '').slice(0, 20),
        deadlineTime: String(hw.deadline_time ?? existing.deadlineTime ?? '23:59').slice(0, 20),
        className: String(existing.className || 'YEAR 10 – CLASS 10 D').slice(0, 80),
        isDeleted,
        deletedAt: isDeleted ? new Date().toISOString() : '',
        deletedByUid: isDeleted ? uid : '',
        updatedAt: serverTimestamp(),
      });
    }
  });
}

export async function saveHomeworkSubmissionToFirestore(
  homeworkId: string,
  completed: boolean,
  notes = ''
): Promise<void> {
  if (!isCloudSignedIn()) return;
  const hwId = toSafeFirestoreId(homeworkId);
  const uid = auth.currentUser!.uid;
  await runConfirmedCloudSave('Save Homework Completion', async () => {
    const hwRef = doc(db, 'homework', hwId);
    const hwSnap = await getDoc(hwRef);
    if (!hwSnap.exists()) return;
    const subRef = doc(db, 'homework', hwId, 'submissions', uid);
    const existing = await getDoc(subRef);
    const payload = {
      homeworkId: hwId,
      userId: uid,
      completed: Boolean(completed),
      completedAt: completed ? new Date().toISOString() : '',
      notes: String(notes || '').slice(0, 2000),
      updatedAt: serverTimestamp(),
    };
    if (!existing.exists()) {
      await setDoc(subRef, payload);
    } else {
      await updateDoc(subRef, {
        completed: payload.completed,
        completedAt: payload.completedAt,
        notes: payload.notes,
        updatedAt: serverTimestamp(),
      });
    }
  });
}

export async function saveQuizToFirestore(
  quiz: {
    id: string;
    subject_id: string;
    topic?: string;
    title?: string;
    description?: string;
    duration_minutes?: number;
    status?: string;
    scheduled_at?: string;
    points_reward?: number;
    questions?: Array<object>;
  },
  isDeleted = false
): Promise<void> {
  if (!isCloudSignedIn()) return;
  const id = toSafeFirestoreId(quiz.id);
  const uid = auth.currentUser!.uid;
  await runConfirmedCloudSave('Save Pop Quiz', async () => {
    const ref = doc(db, 'quizzes', id);
    const snap = await getDoc(ref);
    const status = ['draft', 'published', 'scheduled'].includes(String(quiz.status))
      ? String(quiz.status)
      : 'published';
    const questions = Array.isArray(quiz.questions) ? quiz.questions.slice(0, 100) : [];
    if (!snap.exists()) {
      await setDoc(ref, {
        id,
        subjectId: toSafeFirestoreId(quiz.subject_id),
        topic: String(quiz.topic || 'Revision').slice(0, 200),
        title: String(quiz.title || 'Pop Quiz').slice(0, 200),
        description: String(quiz.description || '').slice(0, 2000),
        durationMinutes: Math.max(1, Math.min(300, Math.floor(Number(quiz.duration_minutes || 10)))),
        status,
        scheduledAt: String(quiz.scheduled_at || '').slice(0, 40),
        pointsReward: Math.max(0, Math.min(5000, Math.floor(Number(quiz.points_reward || 40)))),
        questions,
        createdByUid: uid,
        isDeleted: Boolean(isDeleted),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existing = snap.data();
      await updateDoc(ref, {
        subjectId: quiz.subject_id ? toSafeFirestoreId(quiz.subject_id) : existing.subjectId,
        topic: String(quiz.topic ?? existing.topic ?? '').slice(0, 200),
        title: String(quiz.title ?? existing.title ?? 'Quiz').slice(0, 200),
        description: String(quiz.description ?? existing.description ?? '').slice(0, 2000),
        durationMinutes: Math.max(1, Math.min(300, Math.floor(Number(quiz.duration_minutes ?? existing.durationMinutes ?? 10)))),
        status,
        scheduledAt: String(quiz.scheduled_at ?? existing.scheduledAt ?? '').slice(0, 40),
        pointsReward: Math.max(0, Math.min(5000, Math.floor(Number(quiz.points_reward ?? existing.pointsReward ?? 40)))),
        questions: questions.length > 0 ? questions : existing.questions || [],
        isDeleted: Boolean(isDeleted),
        updatedAt: serverTimestamp(),
      });
    }
  });
}

export async function saveQuizAttemptToFirestore(attempt: {
  id: string;
  quizId: string;
  score: number;
  maxScore: number;
  percentage: number;
  pointsAwarded: number;
  status: 'in_progress' | 'completed';
  startedAt: string;
  submittedAt: string;
}): Promise<void> {
  if (!isCloudSignedIn()) return;
  const id = toSafeFirestoreId(attempt.id);
  const uid = auth.currentUser!.uid;
  await runConfirmedCloudSave('Save Quiz Attempt', async () => {
    const ref = doc(db, 'quizAttempts', id);
    const snap = await getDoc(ref);
    const payload = {
      id,
      quizId: toSafeFirestoreId(attempt.quizId),
      userId: uid,
      score: Math.max(0, Math.floor(Number(attempt.score || 0))),
      maxScore: Math.max(0, Math.floor(Number(attempt.maxScore || 0))),
      percentage: Math.max(0, Math.min(100, Math.floor(Number(attempt.percentage || 0)))),
      pointsAwarded: Math.max(0, Math.min(5000, Math.floor(Number(attempt.pointsAwarded || 0)))),
      status: attempt.status,
      startedAt: String(attempt.startedAt || new Date().toISOString()).slice(0, 40),
      submittedAt: String(attempt.submittedAt || '').slice(0, 40),
      updatedAt: serverTimestamp(),
    };
    if (!snap.exists()) {
      await setDoc(ref, payload);
    } else {
      await updateDoc(ref, {
        score: payload.score,
        maxScore: payload.maxScore,
        percentage: payload.percentage,
        pointsAwarded: payload.pointsAwarded,
        status: payload.status,
        submittedAt: payload.submittedAt,
        updatedAt: serverTimestamp(),
      });
    }
  });
}

export async function saveExamToFirestore(
  exam: Partial<ExamItem> & { id: string; subject_id?: string },
  isDeleted = false
): Promise<void> {
  if (!isCloudSignedIn()) return;
  const id = toSafeFirestoreId(exam.id);
  const uid = auth.currentUser!.uid;
  await runConfirmedCloudSave('Save Exam', async () => {
    const ref = doc(db, 'exams', id);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id,
        subjectId: toSafeFirestoreId(exam.subject_id || 'sub_general'),
        title: String(exam.title || 'Exam').slice(0, 200),
        examType: String(exam.exam_type || 'Mock').slice(0, 80),
        examDate: String(exam.exam_date || new Date().toISOString().slice(0, 10)).slice(0, 20),
        startTime: String(exam.start_time || '09:00').slice(0, 20),
        durationMinutes: Math.max(5, Math.min(600, Math.floor(Number(exam.duration_minutes || 90)))),
        room: String(exam.room || 'Exam Hall').slice(0, 120),
        syllabusTopics: String(exam.syllabus_topics || '').slice(0, 2000),
        boardPaperCode: String(exam.board_paper_code || '').slice(0, 60),
        createdByUid: uid,
        isDeleted: Boolean(isDeleted),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existing = snap.data();
      await updateDoc(ref, {
        subjectId: exam.subject_id ? toSafeFirestoreId(exam.subject_id) : existing.subjectId,
        title: String(exam.title ?? existing.title ?? 'Exam').slice(0, 200),
        examType: String(exam.exam_type ?? existing.examType ?? 'Mock').slice(0, 80),
        examDate: String(exam.exam_date ?? existing.examDate ?? '').slice(0, 20),
        startTime: String(exam.start_time ?? existing.startTime ?? '09:00').slice(0, 20),
        durationMinutes: Math.max(5, Math.min(600, Math.floor(Number(exam.duration_minutes ?? existing.durationMinutes ?? 90)))),
        room: String(exam.room ?? existing.room ?? '').slice(0, 120),
        syllabusTopics: String(exam.syllabus_topics ?? existing.syllabusTopics ?? '').slice(0, 2000),
        boardPaperCode: String(exam.board_paper_code ?? existing.boardPaperCode ?? '').slice(0, 60),
        isDeleted: Boolean(isDeleted),
        updatedAt: serverTimestamp(),
      });
    }
  });
}

export async function saveAnnouncementToFirestore(
  ann: Partial<AnnouncementItem> & { id: string },
  isDeleted = false
): Promise<void> {
  if (!isCloudSignedIn()) return;
  const id = toSafeFirestoreId(ann.id);
  const uid = auth.currentUser!.uid;
  const validCategories = ['important', 'homework', 'exam', 'timetable', 'event', 'birthday', 'study_group'];
  const cat = validCategories.includes(String(ann.category)) ? String(ann.category) : 'important';

  await runConfirmedCloudSave('Save Announcement', async () => {
    const ref = doc(db, 'announcements', id);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id,
        title: String(ann.title || 'Announcement').slice(0, 200),
        content: String(ann.content || 'Update').slice(0, 5000),
        category: cat,
        pinned: Boolean(ann.pinned),
        authorName: String(ann.author_name || 'Administrator').slice(0, 120),
        authorUid: uid,
        isDeleted: Boolean(isDeleted),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existing = snap.data();
      await updateDoc(ref, {
        title: String(ann.title ?? existing.title ?? 'Announcement').slice(0, 200),
        content: String(ann.content ?? existing.content ?? 'Update').slice(0, 5000),
        category: ann.category ? cat : existing.category,
        pinned: ann.pinned !== undefined ? Boolean(ann.pinned) : Boolean(existing.pinned),
        isDeleted: Boolean(isDeleted),
        updatedAt: serverTimestamp(),
      });
    }
  });
}

export async function saveTimetableSlotToFirestore(
  slot: Partial<TimetableSlot> & { id: string },
  isDeleted = false
): Promise<void> {
  if (!isCloudSignedIn()) return;
  const id = toSafeFirestoreId(slot.id);
  const validDays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'];
  const validTypes = ['lesson', 'lab', 'break', 'revision'];
  const dayOfWeek = validDays.includes(String(slot.day_of_week)) ? String(slot.day_of_week) : 'Sunday';
  const slotType = validTypes.includes(String(slot.slot_type)) ? String(slot.slot_type) : 'lesson';

  await runConfirmedCloudSave('Save Timetable Slot', async () => {
    const ref = doc(db, 'timetableSlots', id);
    const snap = await getDoc(ref);
    const payload = {
      id,
      dayOfWeek: snap.exists() && !slot.day_of_week ? snap.data().dayOfWeek : dayOfWeek,
      periodNumber: Math.max(1, Math.min(20, Math.floor(Number(slot.period_number ?? snap.data()?.periodNumber ?? 1)))),
      startTime: String(slot.start_time ?? snap.data()?.startTime ?? '08:00').slice(0, 20),
      endTime: String(slot.end_time ?? snap.data()?.endTime ?? '08:45').slice(0, 20),
      subjectId: String(slot.subject_id ?? snap.data()?.subjectId ?? '').slice(0, 128),
      label: String(slot.label ?? snap.data()?.label ?? '').slice(0, 120),
      room: String(slot.room ?? snap.data()?.room ?? '').slice(0, 80),
      teacherName: String(slot.teacher_name ?? snap.data()?.teacherName ?? '').slice(0, 120),
      slotType: snap.exists() && !slot.slot_type ? snap.data().slotType : slotType,
      isDeleted: Boolean(isDeleted),
      updatedAt: serverTimestamp(),
    };
    if (!snap.exists()) {
      await setDoc(ref, payload);
    } else {
      await updateDoc(ref, payload);
    }
  });
}

export async function saveCalendarEventToFirestore(
  ev: Partial<CalendarEventItem> & { id: string },
  isDeleted = false
): Promise<void> {
  if (!isCloudSignedIn()) return;
  const id = toSafeFirestoreId(ev.id);
  const uid = auth.currentUser!.uid;
  const validCats = ['school_event', 'class_activity', 'important_date'];
  const category = validCats.includes(String(ev.category)) ? String(ev.category) : 'school_event';

  await runConfirmedCloudSave('Save Calendar Event', async () => {
    const ref = doc(db, 'calendarEvents', id);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id,
        title: String(ev.title || 'Event').slice(0, 200),
        description: String(ev.description || '').slice(0, 3000),
        eventDate: String(ev.event_date || new Date().toISOString().slice(0, 10)).slice(0, 20),
        eventTime: String(ev.event_time || '').slice(0, 20),
        category,
        location: String(ev.location || '').slice(0, 160),
        createdByUid: uid,
        isDeleted: Boolean(isDeleted),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existing = snap.data();
      await updateDoc(ref, {
        title: String(ev.title ?? existing.title ?? 'Event').slice(0, 200),
        description: String(ev.description ?? existing.description ?? '').slice(0, 3000),
        eventDate: String(ev.event_date ?? existing.eventDate ?? '').slice(0, 20),
        eventTime: String(ev.event_time ?? existing.eventTime ?? '').slice(0, 20),
        category: ev.category ? category : existing.category,
        location: String(ev.location ?? existing.location ?? '').slice(0, 160),
        isDeleted: Boolean(isDeleted),
        updatedAt: serverTimestamp(),
      });
    }
  });
}

export async function saveStudyGroupToFirestore(
  group: Partial<StudyGroup> & { id: string },
  isDeleted = false
): Promise<void> {
  if (!isCloudSignedIn()) return;
  const id = toSafeFirestoreId(group.id);
  const uid = auth.currentUser!.uid;
  await runConfirmedCloudSave('Save Study Group', async () => {
    const ref = doc(db, 'studyGroups', id);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id,
        name: String(group.name || 'Study Group').slice(0, 160),
        description: String(group.description || '').slice(0, 1500),
        subjectId: group.subject_id ? toSafeFirestoreId(group.subject_id) : '',
        createdByUid: uid,
        creatorName: String(group.creator_name || auth.currentUser?.displayName || 'Class Member').slice(0, 120),
        isArchived: Boolean(group.is_archived),
        isDeleted: Boolean(isDeleted),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existing = snap.data();
      await updateDoc(ref, {
        name: String(group.name ?? existing.name ?? 'Study Group').slice(0, 160),
        description: String(group.description ?? existing.description ?? '').slice(0, 1500),
        subjectId: group.subject_id !== undefined ? (group.subject_id ? toSafeFirestoreId(group.subject_id) : '') : existing.subjectId,
        isArchived: group.is_archived !== undefined ? Boolean(group.is_archived) : Boolean(existing.isArchived),
        isDeleted: Boolean(isDeleted),
        updatedAt: serverTimestamp(),
      });
    }
  });
}

export async function saveStudyGroupMessageToFirestore(
  msg: Partial<GroupMessage> & { id: string; group_id: string },
  isDeleted = false
): Promise<void> {
  if (!isCloudSignedIn()) return;
  const groupId = toSafeFirestoreId(msg.group_id);
  const id = toSafeFirestoreId(msg.id);
  const uid = auth.currentUser!.uid;
  await runConfirmedCloudSave('Save Group Message', async () => {
    const groupRef = doc(db, 'studyGroups', groupId);
    const groupSnap = await getDoc(groupRef);
    if (!groupSnap.exists()) return;
    const ref = doc(db, 'studyGroups', groupId, 'messages', id);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id,
        groupId,
        senderUid: uid,
        senderName: String(msg.sender_name || 'Student').slice(0, 120),
        content: String(msg.content || '').slice(0, 5000),
        attachmentName: String(msg.attachment_name || '').slice(0, 255),
        attachmentUrl: String(msg.attachment_url || '').slice(0, 1200),
        isDeleted: Boolean(isDeleted),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        content: String(msg.content ?? snap.data().content ?? '').slice(0, 5000),
        isDeleted: Boolean(isDeleted),
        updatedAt: serverTimestamp(),
      });
    }
  });
}

export async function saveStudyGroupFileToFirestore(
  file: Partial<GroupFile> & { id: string; group_id: string },
  isDeleted = false
): Promise<void> {
  if (!isCloudSignedIn()) return;
  const groupId = toSafeFirestoreId(file.group_id);
  const id = toSafeFirestoreId(file.id);
  const uid = auth.currentUser!.uid;
  await runConfirmedCloudSave('Save Group File', async () => {
    const groupSnap = await getDoc(doc(db, 'studyGroups', groupId));
    if (!groupSnap.exists()) return;
    const ref = doc(db, 'studyGroups', groupId, 'files', id);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id,
        groupId,
        uploaderUid: uid,
        uploaderName: String(file.uploader_name || 'Student').slice(0, 120),
        title: String(file.title || 'Shared Resource').slice(0, 200),
        fileName: String(file.file_name || 'file').slice(0, 255),
        fileUrl: String(file.file_url || '').slice(0, 1200),
        fileType: String(file.file_type || 'application/octet-stream').slice(0, 120),
        fileSize: Math.max(0, Math.min(100000000, Math.floor(Number(file.file_size || 0)))),
        isDeleted: Boolean(isDeleted),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        title: String(file.title ?? snap.data().title ?? 'Shared Resource').slice(0, 200),
        isDeleted: Boolean(isDeleted),
        updatedAt: serverTimestamp(),
      });
    }
  });
}

export async function saveDirectMessageToFirestore(params: {
  conversationId: string;
  peerFirebaseUid?: string | null;
  messageId: string;
  content: string;
  attachmentName?: string;
  attachmentUrl?: string;
  isDeleted?: boolean;
}): Promise<void> {
  if (!isCloudSignedIn()) return;
  const uid = auth.currentUser!.uid;
  const peerUid = toSafeFirestoreId(params.peerFirebaseUid || params.conversationId);
  const convId = toSafeFirestoreId(params.conversationId);
  const msgId = toSafeFirestoreId(params.messageId);
  await runConfirmedCloudSave('Save Direct Message', async () => {
    const convRef = doc(db, 'directConversations', convId);
    await setDoc(convRef, {
      id: convId,
      participantUids: [uid, peerUid],
      lastMessage: String(params.content || '').slice(0, 500),
      updatedAt: serverTimestamp(),
    });
    const msgRef = doc(db, 'directConversations', convId, 'messages', msgId);
    const msgSnap = await getDoc(msgRef);
    if (!msgSnap.exists()) {
      await setDoc(msgRef, {
        id: msgId,
        conversationId: convId,
        senderUid: uid,
        recipientUid: peerUid,
        content: String(params.content || '').slice(0, 5000),
        attachmentName: String(params.attachmentName || '').slice(0, 255),
        attachmentUrl: String(params.attachmentUrl || '').slice(0, 1200),
        isDeleted: Boolean(params.isDeleted),
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(msgRef, {
        isDeleted: Boolean(params.isDeleted),
      });
    }
  });
}

export async function saveUploadedFileToFirestore(meta: {
  fileId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storagePath: string;
  downloadUrl: string;
  storageProvider: 'firebase_storage' | 'firestore_fallback' | 'server_uploads';
  isDeleted?: boolean;
}): Promise<void> {
  if (!isCloudSignedIn()) return;
  const id = toSafeFirestoreId(meta.fileId);
  const uid = auth.currentUser!.uid;
  await runConfirmedCloudSave('Save File Metadata', async () => {
    const ref = doc(db, 'uploadedFiles', id);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        fileId: id,
        fileName: String(meta.fileName || 'file').slice(0, 255),
        mimeType: String(meta.mimeType || 'application/octet-stream').slice(0, 120),
        sizeBytes: Math.max(0, Math.min(100000000, Math.floor(Number(meta.sizeBytes || 0)))),
        storagePath: String(meta.storagePath || '').slice(0, 500),
        downloadUrl: String(meta.downloadUrl || '').slice(0, 1200),
        storageProvider: meta.storageProvider,
        uploadedByUid: uid,
        isDeleted: Boolean(meta.isDeleted),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        fileName: String(meta.fileName ?? snap.data().fileName ?? 'file').slice(0, 255),
        downloadUrl: String(meta.downloadUrl ?? snap.data().downloadUrl ?? '').slice(0, 1200),
        isDeleted: Boolean(meta.isDeleted),
        updatedAt: serverTimestamp(),
      });
    }
  });
}

export async function saveFileBlobFallbackToFirestore(params: {
  fileId: string;
  mimeType: string;
  base64Data: string;
}): Promise<void> {
  if (!isCloudSignedIn()) return;
  if (!params.base64Data || params.base64Data.length > 700000) return;
  const id = toSafeFirestoreId(params.fileId);
  const uid = auth.currentUser!.uid;
  await runConfirmedCloudSave('Backup File Blob', async () => {
    await setDoc(doc(db, 'fileBlobs', id), {
      fileId: id,
      mimeType: String(params.mimeType || 'application/octet-stream').slice(0, 120),
      base64Data: params.base64Data,
      uploadedByUid: uid,
      isDeleted: false,
      createdAt: serverTimestamp(),
    });
  });
}

export async function saveClassSettingsToFirestore(settings: {
  final_exam_target_iso?: string;
  final_exam_label?: string;
  final_exam_zero_message?: string;
  class_year_group?: string;
  class_programme?: string;
  class_session?: string;
  class_country?: string;
}): Promise<void> {
  if (!isCloudSignedIn()) return;
  const uid = auth.currentUser!.uid;
  await runConfirmedCloudSave('Save Class Settings', async () => {
    await setDoc(doc(db, 'config', 'class_settings'), {
      finalExamTargetIso: String(settings.final_exam_target_iso || '').slice(0, 40),
      finalExamLabel: String(settings.final_exam_label || 'IGCSE May/June 2027 Examinations').slice(0, 160),
      finalExamZeroMessage: String(settings.final_exam_zero_message || 'Exam session started!').slice(0, 300),
      classYearGroup: String(settings.class_year_group || 'YEAR 10 – CLASS 10 D').slice(0, 80),
      classProgramme: String(settings.class_programme || 'IGCSE').slice(0, 80),
      classSession: String(settings.class_session || 'May/June 2027').slice(0, 80),
      classCountry: String(settings.class_country || 'Egypt').slice(0, 80),
      updatedByUid: uid,
      updatedAt: serverTimestamp(),
    });
  });
}

export async function saveAiConversationToFirestore(
  conv: {
    id: string;
    subject_id?: string;
    title: string;
    messages: unknown[];
  },
  isDeleted = false
): Promise<void> {
  if (!isCloudSignedIn()) return;
  const uid = auth.currentUser!.uid;
  const id = toSafeFirestoreId(conv.id);
  const messagesJson = JSON.stringify(conv.messages || []).slice(0, 99000);
  await runConfirmedCloudSave('Save AI Conversation', async () => {
    const ref = doc(db, 'users', uid, 'aiConversations', id);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id,
        userId: uid,
        subjectId: String(conv.subject_id || 'all').slice(0, 128),
        title: String(conv.title || 'Study Session').slice(0, 200),
        messagesJson,
        isDeleted: Boolean(isDeleted),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        subjectId: String(conv.subject_id ?? snap.data().subjectId ?? 'all').slice(0, 128),
        title: String(conv.title ?? snap.data().title ?? 'Study Session').slice(0, 200),
        messagesJson,
        isDeleted: Boolean(isDeleted),
        updatedAt: serverTimestamp(),
      });
    }
  });
}

export async function logAdminAuditToFirestore(entry: {
  adminRole: 'super_admin' | 'admin';
  actionType: string;
  entityType: string;
  entityId: string;
  summary: string;
}): Promise<void> {
  if (!isCloudSignedIn()) return;
  const uid = auth.currentUser!.uid;
  const logId = toSafeFirestoreId(`audit_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  await runConfirmedCloudSave('Log Admin Audit', async () => {
    await setDoc(doc(db, 'adminAuditLogs', logId), {
      logId,
      adminUid: uid,
      adminRole: entry.adminRole,
      actionType: String(entry.actionType || 'update').slice(0, 80),
      entityType: String(entry.entityType || 'record').slice(0, 60),
      entityId: String(entry.entityId || 'unknown').slice(0, 128),
      summary: String(entry.summary || 'Admin action recorded').slice(0, 500),
      createdAt: serverTimestamp(),
    });
  });
}

export async function saveBadgeCatalogToFirestore(
  badge: {
    id: string;
    name: string;
    description: string;
    icon: string;
    category: string;
    rarity: 'common' | 'rare' | 'epic' | 'legendary';
  },
  isDeleted = false
): Promise<void> {
  if (!isCloudSignedIn()) return;
  const id = toSafeFirestoreId(badge.id);
  await runConfirmedCloudSave('Save Badge Catalog', async () => {
    await setDoc(doc(db, 'badgesCatalog', id), {
      id,
      name: String(badge.name || 'Badge').slice(0, 100),
      description: String(badge.description || '').slice(0, 400),
      icon: String(badge.icon || 'award').slice(0, 60),
      category: String(badge.category || 'achievement').slice(0, 40),
      rarity: badge.rarity || 'common',
      isDeleted: Boolean(isDeleted),
      updatedAt: serverTimestamp(),
    });
  });
}

// ==================== ADDITIONAL PERSISTENCE WRITERS ====================

export async function saveStudyGroupMemberToFirestore(params: {
  groupId: string;
  targetDocId?: string;
  internalUserId: string;
  joined: boolean;
  role?: 'owner' | 'member';
  fullName?: string;
}): Promise<void> {
  if (!isCloudSignedIn()) return;
  const gId = toSafeFirestoreId(params.groupId);
  const uid = auth.currentUser!.uid;
  const memberDocId = toSafeFirestoreId(params.targetDocId || uid);
  await runConfirmedCloudSave('Update Study Group Membership', async () => {
    const ref = doc(db, 'studyGroups', gId, 'members', memberDocId);
    if (params.joined) {
      await setDoc(ref, {
        groupId: gId,
        userId: memberDocId,
        internalUserId: toSafeFirestoreId(params.internalUserId),
        fullName: String(params.fullName || auth.currentUser?.displayName || 'Classmate').slice(0, 120),
        role: params.role === 'owner' ? 'owner' : 'member',
        joinedAt: serverTimestamp(),
      });
    } else {
      await deleteDoc(ref);
    }
  });
}

export async function saveStudyGroupSessionToFirestore(
  groupId: string,
  session: {
    id: string;
    title: string;
    topic?: string;
    status: 'scheduled' | 'active' | 'ended';
    started_at?: string;
    ended_at?: string | null;
    pinned_file_id?: string | null;
  }
): Promise<void> {
  if (!isCloudSignedIn()) return;
  const gId = toSafeFirestoreId(groupId);
  const sId = toSafeFirestoreId(session.id);
  const uid = auth.currentUser!.uid;
  await runConfirmedCloudSave('Save Study Session', async () => {
    const ref = doc(db, 'studyGroups', gId, 'sessions', sId);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: sId,
        groupId: gId,
        title: String(session.title || 'Live Study Session').slice(0, 200),
        topic: String(session.topic || '').slice(0, 300),
        hostUid: uid,
        status: session.status,
        startedAt: String(session.started_at || new Date().toISOString()).slice(0, 40),
        endedAt: String(session.ended_at || '').slice(0, 40),
        pinnedFileId: String(session.pinned_file_id || '').slice(0, 128),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        status: session.status,
        endedAt: String(session.ended_at || '').slice(0, 40),
        pinnedFileId: String(session.pinned_file_id || '').slice(0, 128),
        updatedAt: serverTimestamp(),
      });
    }
  });
}

export async function saveStudyGroupTimerToFirestore(
  groupId: string,
  timer: {
    mode: 'focus' | 'break' | 'custom';
    label: string;
    duration_seconds: number;
    remaining_seconds: number;
    status: 'running' | 'paused';
  }
): Promise<void> {
  if (!isCloudSignedIn()) return;
  const gId = toSafeFirestoreId(groupId);
  const uid = auth.currentUser!.uid;
  await runConfirmedCloudSave('Save Study Timer', async () => {
    await setDoc(doc(db, 'studyGroups', gId, 'workspace', 'timer'), {
      groupId: gId,
      mode: timer.mode,
      label: String(timer.label || 'Focus Timer').slice(0, 120),
      durationSeconds: Math.max(60, Math.min(14400, Math.floor(Number(timer.duration_seconds || 1500)))),
      remainingSeconds: Math.max(0, Math.min(14400, Math.floor(Number(timer.remaining_seconds || 1500)))),
      status: timer.status,
      updatedByUid: uid,
      updatedAt: serverTimestamp(),
    });
  });
}

export async function saveWhiteboardStrokeToFirestore(
  groupId: string,
  stroke: {
    id: string;
    author_name?: string;
    tool: string;
    color: string;
    size: number;
    points: Array<{ x: number; y: number }>;
    text_content?: string;
  },
  isDeleted = false
): Promise<void> {
  if (!isCloudSignedIn()) return;
  const gId = toSafeFirestoreId(groupId);
  const strokeId = toSafeFirestoreId(stroke.id);
  const uid = auth.currentUser!.uid;
  await runConfirmedCloudSave('Save Whiteboard Stroke', async () => {
    const ref = doc(db, 'studyGroups', gId, 'whiteboard', strokeId);
    if (isDeleted) {
      await deleteDoc(ref).catch(async () => {
        await updateDoc(ref, { isDeleted: true, updatedAt: serverTimestamp() });
      });
      return;
    }
    await setDoc(ref, {
      id: strokeId,
      groupId: gId,
      authorUid: uid,
      authorName: String(stroke.author_name || 'Student').slice(0, 120),
      tool: String(stroke.tool || 'pen').slice(0, 30),
      color: String(stroke.color || '#1e40af').slice(0, 24),
      size: Math.max(1, Math.min(64, Math.floor(Number(stroke.size || 3)))),
      pointsJson: JSON.stringify(Array.isArray(stroke.points) ? stroke.points.slice(0, 400) : []).slice(0, 25000),
      textContent: String(stroke.text_content || '').slice(0, 500),
      isDeleted: false,
      createdAt: serverTimestamp(),
    });
  });
}

export async function clearWhiteboardInFirestore(groupId: string, strokeIds: string[]): Promise<void> {
  if (!isCloudSignedIn() || !Array.isArray(strokeIds) || strokeIds.length === 0) return;
  const gId = toSafeFirestoreId(groupId);
  await runConfirmedCloudSave('Clear Whiteboard', async () => {
    await Promise.all(
      strokeIds.slice(0, 150).map((sId) =>
        deleteDoc(doc(db, 'studyGroups', gId, 'whiteboard', toSafeFirestoreId(sId))).catch(() => {})
      )
    );
  });
}

export async function saveBirthdayWishToFirestore(wish: {
  id: string;
  recipientId: string;
  recipientUid?: string | null;
  message: string;
  wishYear?: number;
}): Promise<void> {
  if (!isCloudSignedIn()) return;
  const id = toSafeFirestoreId(wish.id);
  const uid = auth.currentUser!.uid;
  await runConfirmedCloudSave('Send Birthday Wish', async () => {
    await setDoc(doc(db, 'birthdayWishes', id), {
      id,
      senderUid: uid,
      recipientInternalId: toSafeFirestoreId(wish.recipientId),
      recipientUid: wish.recipientUid ? toSafeFirestoreId(wish.recipientUid) : toSafeFirestoreId(wish.recipientId),
      message: String(wish.message || 'Happy Birthday!').slice(0, 500),
      wishYear: Math.floor(Number(wish.wishYear || new Date().getFullYear())),
      createdAt: serverTimestamp(),
    });
  });
}

export async function saveUserBlockToFirestore(params: {
  blockedInternalId: string;
  blockedFirebaseUid?: string | null;
  blocked: boolean;
}): Promise<void> {
  if (!isCloudSignedIn()) return;
  const uid = auth.currentUser!.uid;
  const blockedId = toSafeFirestoreId(params.blockedInternalId);
  const docId = toSafeFirestoreId(`${uid}_${blockedId}`);
  await runConfirmedCloudSave('Update Block List', async () => {
    const ref = doc(db, 'userBlocks', docId);
    if (params.blocked) {
      await setDoc(ref, {
        id: docId,
        blockerUid: uid,
        blockedInternalId: blockedId,
        blockedFirebaseUid: params.blockedFirebaseUid ? toSafeFirestoreId(params.blockedFirebaseUid) : '',
        createdAt: serverTimestamp(),
      });
    } else {
      await deleteDoc(ref);
    }
  });
}

export async function saveModerationCaseToFirestore(report: {
  id: string;
  targetType: string;
  targetId: string;
  reportedUserUid?: string;
  reason: string;
  status?: 'open' | 'under_review' | 'escalated' | 'resolved' | 'dismissed';
  escalatedToSuperAdmin?: boolean;
  resolutionAction?: string;
}): Promise<void> {
  if (!isCloudSignedIn()) return;
  const id = toSafeFirestoreId(report.id);
  const uid = auth.currentUser!.uid;
  const allowedTargetTypes = new Set([
    'message',
    'file',
    'user',
    'group',
    'direct_message',
    'community_message',
    'community_poll',
  ]);
  const safeTargetType = allowedTargetTypes.has(report.targetType) ? report.targetType : 'message';
  const cleanReason =
    String(report.reason || '').trim().length >= 2
      ? String(report.reason).trim().slice(0, 500)
      : 'Reported content';

  await runConfirmedCloudSave('Save Moderation Report', async () => {
    const ref = doc(db, 'moderationCases', id);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        caseId: id,
        targetType: safeTargetType,
        targetId: String(report.targetId || 'unknown').slice(0, 128),
        reporterUid: uid,
        reportedUserUid: String(report.reportedUserUid || '').slice(0, 128),
        reason: cleanReason,
        status: 'open',
        escalatedToSuperAdmin: false,
        reviewedByUid: '',
        resolutionAction: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        status: report.status || snap.data().status || 'resolved',
        escalatedToSuperAdmin:
          report.escalatedToSuperAdmin !== undefined
            ? Boolean(report.escalatedToSuperAdmin)
            : Boolean(snap.data().escalatedToSuperAdmin),
        reviewedByUid: uid,
        resolutionAction: String(
          report.resolutionAction || report.status || snap.data().resolutionAction || 'resolved'
        ).slice(0, 80),
        updatedAt: serverTimestamp(),
      });
    }
  });
}

export async function syncStudentNumberToFirestore(
  targetFirebaseUid: string | null | undefined,
  studentNumber: string | null
): Promise<void> {
  if (!isCloudSignedIn() || !targetFirebaseUid) return;
  await runConfirmedCloudSave('Sync Student Number', async () => {
    const ref = doc(db, 'users', targetFirebaseUid);
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    await updateDoc(ref, {
      studentNumber: String(studentNumber || '').trim().slice(0, 40),
      updatedAt: serverTimestamp(),
    });
  });
}

export async function syncStudentRewardsAdjustmentToFirestore(params: {
  targetFirebaseUid?: string | null;
  targetInternalId: string;
  newPoints?: number;
  ledgerEntry?: {
    id: string;
    points: number;
    reason: string;
    category?: string;
  };
  awardedBadges?: Array<{ id: string; name?: string; personalMessage?: string }>;
  awardedByName?: string;
  revokedBadgeId?: string;
}): Promise<void> {
  if (!isCloudSignedIn()) return;
  const actorUid = auth.currentUser!.uid;
  const targetUid = params.targetFirebaseUid ? toSafeFirestoreId(params.targetFirebaseUid) : '';
  const allowedLedgerCategories = new Set(['homework', 'quiz', 'study', 'community', 'bonus']);
  await runConfirmedCloudSave('Save Rewards Update', async () => {
    if (targetUid && typeof params.newPoints === 'number') {
      const uRef = doc(db, 'users', targetUid);
      const uSnap = await getDoc(uRef);
      if (uSnap.exists()) {
        await updateDoc(uRef, {
          points: Math.max(0, Math.min(1000000, Math.floor(params.newPoints))),
          updatedAt: serverTimestamp(),
        });
      }
    }
    if (params.ledgerEntry) {
      const ledgerId = toSafeFirestoreId(params.ledgerEntry.id);
      const rawCat = String(params.ledgerEntry.category || 'bonus');
      const category = allowedLedgerCategories.has(rawCat) ? rawCat : 'bonus';
      await setDoc(doc(db, 'rewardsLedger', ledgerId), {
        id: ledgerId,
        userId: targetUid || toSafeFirestoreId(params.targetInternalId),
        targetInternalId: toSafeFirestoreId(params.targetInternalId),
        points: Math.max(-100000, Math.min(100000, Math.floor(Number(params.ledgerEntry.points || 0)))),
        reason: String(params.ledgerEntry.reason || 'Points update').slice(0, 500),
        category,
        adminUid: actorUid,
        createdAt: serverTimestamp(),
      });
    }
    if (targetUid && Array.isArray(params.awardedBadges) && params.awardedBadges.length > 0) {
      const uSnap = await getDoc(doc(db, 'users', targetUid));
      if (uSnap.exists()) {
        for (const b of params.awardedBadges) {
          const bId = toSafeFirestoreId(b.id);
          await setDoc(doc(db, 'users', targetUid, 'badges', bId), {
            badgeId: bId,
            userId: targetUid,
            badgeName: String(b.name || bId).slice(0, 100),
            awardedByName: String(params.awardedByName || auth.currentUser?.displayName || 'Super Admin').slice(0, 120),
            reasonMessage: String(b.personalMessage || 'Awarded for achievement').slice(0, 400),
            awardedByUid: actorUid,
            unlockedAt: serverTimestamp(),
          });
        }
      }
    }
    if (targetUid && params.revokedBadgeId) {
      await deleteDoc(doc(db, 'users', targetUid, 'badges', toSafeFirestoreId(params.revokedBadgeId))).catch(() => {});
    }
  });
}

export async function saveSystemBackupToFirestore(backup: {
  id: string;
  summary: string;
  itemCounts: Record<string, number>;
}): Promise<void> {
  if (!isCloudSignedIn()) return;
  const uid = auth.currentUser!.uid;
  const id = toSafeFirestoreId(backup.id);
  await runConfirmedCloudSave('Save System Backup Snapshot', async () => {
    await setDoc(doc(db, 'systemBackups', id), {
      id,
      createdByUid: uid,
      summary: String(backup.summary || 'Platform Cloud Backup').slice(0, 500),
      itemCountsJson: JSON.stringify(backup.itemCounts || {}).slice(0, 4000),
      createdAt: serverTimestamp(),
    });
  });
}

// ==================== CLASS COMMUNITY & GIRLS GROUP WRITERS ====================

function encodeEmojiDocSuffix(emoji: string): string {
  return Array.from(String(emoji || '👍'))
    .map((ch) => ch.codePointAt(0)?.toString(16) || '0')
    .join('_');
}

export async function saveClassCommunityGroupToFirestore(
  group: Partial<ClassCommunitySettings> & { id: string; is_private?: boolean }
): Promise<void> {
  if (!isCloudSignedIn()) return;
  const groupId = toSafeFirestoreId(group.id);
  const uid = auth.currentUser!.uid;
  await runConfirmedCloudSave('Save Community Group Settings', async () => {
    const ref = doc(db, 'classCommunity', groupId);
    const payload = {
      id: groupId,
      name: String(group.name || (groupId === 'girls_10d' ? 'GIRLS GROUP' : 'YEAR 10 – CLASS 10 D')).slice(0, 120),
      description: String(group.description || '').slice(0, 600),
      avatarUrl: String(group.avatar_url || '').slice(0, 600),
      isPrivate: Boolean(group.is_private ?? groupId === 'girls_10d'),
      allowStudentPosts: Boolean(group.allow_student_posts ?? true),
      allowFileSharing: Boolean(group.allow_file_sharing ?? true),
      allowVoiceNotes: Boolean(group.allow_voice_notes ?? true),
      allowPolls: Boolean(group.allow_polls ?? true),
      allowReactions: Boolean(group.allow_reactions ?? true),
      requireStudentNumberToPost: Boolean(group.require_student_number_to_post ?? false),
      updatedByUid: uid,
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload, { merge: true });
  });
}

export async function saveGirlsGroupMembershipToFirestore(params: {
  targetDocId: string;
  internalUserId: string;
  inGirlsGroup: boolean;
  fullName?: string;
  studentNumber?: string | null;
}): Promise<void> {
  if (!isCloudSignedIn()) return;
  const memberId = toSafeFirestoreId(params.targetDocId);
  const uid = auth.currentUser!.uid;
  await runConfirmedCloudSave('Update Girls Group Access', async () => {
    const ref = doc(db, 'classCommunity', 'girls_10d', 'members', memberId);
    if (params.inGirlsGroup) {
      await setDoc(ref, {
        groupId: 'girls_10d',
        userId: memberId,
        internalUserId: toSafeFirestoreId(params.internalUserId),
        fullName: String(params.fullName || 'Student').slice(0, 120),
        studentNumber: String(params.studentNumber || '').slice(0, 40),
        addedByUid: uid,
        addedAt: serverTimestamp(),
      });
    } else {
      await deleteDoc(ref);
    }
  });
}

export async function saveClassCommunityModeratorToFirestore(params: {
  groupId: string;
  targetDocId: string;
  internalUserId: string;
  isModerator: boolean;
  fullName?: string;
}): Promise<void> {
  if (!isCloudSignedIn()) return;
  const gId = toSafeFirestoreId(params.groupId || 'main_10d');
  const mId = toSafeFirestoreId(params.targetDocId);
  const uid = auth.currentUser!.uid;
  await runConfirmedCloudSave('Update Community Moderator', async () => {
    const ref = doc(db, 'classCommunity', gId, 'moderators', mId);
    if (params.isModerator) {
      await setDoc(ref, {
        groupId: gId,
        userId: mId,
        internalUserId: toSafeFirestoreId(params.internalUserId),
        fullName: String(params.fullName || 'Moderator').slice(0, 120),
        assignedByUid: uid,
        assignedAt: serverTimestamp(),
      });
    } else {
      await deleteDoc(ref);
    }
  });
}

export async function saveClassCommunityMemberStatusToFirestore(params: {
  groupId: string;
  targetDocId: string;
  internalUserId: string;
  status: 'active' | 'muted' | 'removed';
  reason?: string;
}): Promise<void> {
  if (!isCloudSignedIn()) return;
  const gId = toSafeFirestoreId(params.groupId || 'main_10d');
  const mId = toSafeFirestoreId(params.targetDocId);
  const uid = auth.currentUser!.uid;
  await runConfirmedCloudSave('Update Member Community Status', async () => {
    await setDoc(doc(db, 'classCommunity', gId, 'memberStatuses', mId), {
      groupId: gId,
      userId: mId,
      internalUserId: toSafeFirestoreId(params.internalUserId),
      status: params.status,
      reason: String(params.reason || '').slice(0, 300),
      updatedByUid: uid,
      updatedAt: serverTimestamp(),
    });
  });
}

export async function saveClassCommunityMessageToFirestore(
  groupId: string,
  msg: ClassCommunityMessage
): Promise<void> {
  if (!isCloudSignedIn()) return;
  const gId = toSafeFirestoreId(groupId || msg.groupId || 'main_10d');
  const msgId = toSafeFirestoreId(msg.id);
  const uid = auth.currentUser!.uid;
  await runConfirmedCloudSave('Save Community Message', async () => {
    const ref = doc(db, 'classCommunity', gId, 'messages', msgId);
    const snap = await getDoc(ref);
    const voiceDur = Math.max(
      0,
      Math.min(600, Math.floor(Number(msg.voiceNote?.durationSeconds || 0)))
    );
    const mentions = Array.isArray(msg.mentions)
      ? msg.mentions.slice(0, 50).map((m) => String(m.id || ''))
      : [];

    if (!snap.exists()) {
      await setDoc(ref, {
        id: msgId,
        groupId: gId,
        senderUid: uid,
        senderId: toSafeFirestoreId(msg.senderId),
        senderName: String(msg.senderName || 'Classmate').slice(0, 120),
        senderAvatar: String(msg.senderAvatar || '').slice(0, 600),
        senderRole: msg.senderRole || 'student',
        messageType: msg.messageType || 'text',
        content: msg.isDeleted ? '' : String(msg.content || '').slice(0, 4000),
        replyToId: String(msg.replyToId || '').slice(0, 128),
        forwardedFromId: String(msg.forwardedFromId || '').slice(0, 128),
        mentions,
        attachmentFileId: String(msg.attachment?.fileId || '').slice(0, 128),
        attachmentUrl: String(msg.attachment?.fileUrl || '').slice(0, 1200),
        attachmentName: String(msg.attachment?.fileName || '').slice(0, 255),
        attachmentMime: String(msg.attachment?.mimeType || '').slice(0, 120),
        attachmentSize: Math.max(0, Math.floor(Number(msg.attachment?.size || 0))),
        attachmentCategory: String(msg.attachment?.category || 'document').slice(0, 40),
        voiceFileId: String(msg.voiceNote?.fileId || '').slice(0, 128),
        voiceUrl: String(msg.voiceNote?.fileUrl || '').slice(0, 1200),
        voiceName: String(msg.voiceNote?.fileName || '').slice(0, 255),
        voiceMime: String(msg.voiceNote?.mimeType || '').slice(0, 120),
        voiceSize: Math.max(0, Math.floor(Number(msg.voiceNote?.size || 0))),
        voiceDuration: voiceDur,
        isImportant: Boolean(msg.isImportant),
        isPinned: Boolean(msg.isPinned),
        isEdited: Boolean(msg.isEdited),
        isDeleted: Boolean(msg.isDeleted),
        deletedReason: String(msg.deletedReason || '').slice(0, 300),
        createdAt: toTimestamp(msg.createdAt),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        content: msg.isDeleted ? '' : String(msg.content ?? snap.data().content ?? '').slice(0, 4000),
        isPinned: Boolean(msg.isPinned),
        isEdited: Boolean(msg.isEdited),
        isDeleted: Boolean(msg.isDeleted),
        deletedReason: String(msg.deletedReason || '').slice(0, 300),
        updatedAt: serverTimestamp(),
      });
    }
  });
}

export async function saveClassCommunityReactionToFirestore(params: {
  groupId: string;
  messageId: string;
  emoji: string;
  reacted: boolean;
  userName?: string;
}): Promise<void> {
  if (!isCloudSignedIn()) return;
  const gId = toSafeFirestoreId(params.groupId || 'main_10d');
  const mId = toSafeFirestoreId(params.messageId);
  const uid = auth.currentUser!.uid;
  const reactionDocId = toSafeFirestoreId(`${uid}_${encodeEmojiDocSuffix(params.emoji)}`);
  await runConfirmedCloudSave('Save Emoji Reaction', async () => {
    const ref = doc(db, 'classCommunity', gId, 'messages', mId, 'reactions', reactionDocId);
    if (params.reacted) {
      await setDoc(ref, {
        messageId: mId,
        groupId: gId,
        userId: uid,
        userName: String(params.userName || auth.currentUser?.displayName || 'Classmate').slice(0, 120),
        emoji: String(params.emoji).slice(0, 16),
        updatedAt: serverTimestamp(),
      });
    } else {
      await deleteDoc(ref);
    }
  });
}

export async function saveClassCommunityPollToFirestore(
  groupId: string,
  poll: ClassCommunityPoll
): Promise<void> {
  if (!isCloudSignedIn()) return;
  const gId = toSafeFirestoreId(groupId || poll.groupId || 'main_10d');
  const pId = toSafeFirestoreId(poll.id);
  const uid = auth.currentUser!.uid;
  await runConfirmedCloudSave('Save Community Poll', async () => {
    const ref = doc(db, 'classCommunity', gId, 'polls', pId);
    const snap = await getDoc(ref);
    const optionsSummary = (poll.options || []).slice(0, 12).map((o) => ({
      id: String(o.id),
      optionText: String(o.optionText || '').slice(0, 160),
      sortOrder: Math.max(0, Math.floor(Number(o.sortOrder || 0))),
      voteCount: Math.max(0, Math.floor(Number(o.voteCount || 0))),
    }));
    if (!snap.exists()) {
      await setDoc(ref, {
        id: pId,
        groupId: gId,
        messageId: toSafeFirestoreId(poll.messageId),
        createdByUid: uid,
        createdByInternalId: toSafeFirestoreId(poll.createdById),
        createdByName: String(poll.createdByName || 'Classmate').slice(0, 120),
        question: String(poll.question || 'Poll').slice(0, 300),
        description: String(poll.description || '').slice(0, 800),
        allowMultiple: Boolean(poll.allowMultiple),
        isAnonymous: Boolean(poll.isAnonymous),
        allowVoteChange: Boolean(poll.allowVoteChange),
        closesAt: String(poll.closesAt || '').slice(0, 40),
        isClosed: Boolean(poll.isClosed),
        totalVotes: Math.max(0, Math.floor(Number(poll.totalVotes || 0))),
        optionsSummary,
        createdAt: toTimestamp(poll.createdAt),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        isClosed: Boolean(poll.isClosed),
        totalVotes: Math.max(0, Math.floor(Number(poll.totalVotes || 0))),
        optionsSummary,
        updatedAt: serverTimestamp(),
      });
    }
  });
}

export async function saveClassCommunityPollVoteToFirestore(params: {
  groupId: string;
  pollId: string;
  optionIds: string[];
  updatedPoll?: ClassCommunityPoll | null;
}): Promise<void> {
  if (!isCloudSignedIn()) return;
  const gId = toSafeFirestoreId(params.groupId || 'main_10d');
  const pId = toSafeFirestoreId(params.pollId);
  const uid = auth.currentUser!.uid;
  await runConfirmedCloudSave('Save Poll Vote', async () => {
    const voteRef = doc(db, 'classCommunity', gId, 'polls', pId, 'votes', uid);
    await setDoc(voteRef, {
      pollId: pId,
      userId: uid,
      optionIds: (params.optionIds || []).slice(0, 12).map((o) => String(o).slice(0, 128)),
      updatedAt: serverTimestamp(),
    });
    if (params.updatedPoll) {
      const pollRef = doc(db, 'classCommunity', gId, 'polls', pId);
      const pollSnap = await getDoc(pollRef);
      if (pollSnap.exists()) {
        const optionsSummary = (params.updatedPoll.options || []).slice(0, 12).map((o) => ({
          id: String(o.id),
          optionText: String(o.optionText || '').slice(0, 160),
          sortOrder: Math.max(0, Math.floor(Number(o.sortOrder || 0))),
          voteCount: Math.max(0, Math.floor(Number(o.voteCount || 0))),
        }));
        await updateDoc(pollRef, {
          totalVotes: Math.max(0, Math.floor(Number(params.updatedPoll.totalVotes || 0))),
          optionsSummary,
          updatedAt: serverTimestamp(),
        });
      }
    }
  });
}

export async function saveClassCommunityReadStateToFirestore(params: {
  groupId: string;
  lastReadMessageId: string;
  lastReadAt?: string;
}): Promise<void> {
  if (!isCloudSignedIn()) return;
  const gId = toSafeFirestoreId(params.groupId || 'main_10d');
  const uid = auth.currentUser!.uid;
  await setDoc(doc(db, 'classCommunity', gId, 'readState', uid), {
    groupId: gId,
    userId: uid,
    lastReadMessageId: String(params.lastReadMessageId || '').slice(0, 128),
    lastReadAt: String(params.lastReadAt || new Date().toISOString()).slice(0, 40),
    updatedAt: serverTimestamp(),
  }).catch(() => {});
}

export async function saveCommunityPrefsToFirestore(
  prefs: ClassCommunityNotificationPrefs
): Promise<void> {
  if (!isCloudSignedIn()) return;
  const uid = auth.currentUser!.uid;
  await runConfirmedCloudSave('Save Notification Preferences', async () => {
    await setDoc(doc(db, 'users', uid, 'communityPrefs', 'prefs'), {
      muteAll: Boolean(prefs.muteAll),
      notifyMessages: Boolean(prefs.notifyMessages),
      notifyMentions: Boolean(prefs.notifyMentions),
      notifyReplies: Boolean(prefs.notifyReplies),
      notifyPolls: Boolean(prefs.notifyPolls),
      notifyFiles: Boolean(prefs.notifyFiles),
      notifyPins: Boolean(prefs.notifyPins),
      updatedAt: serverTimestamp(),
    });
  });
}

// ==================== INITIAL BACKFILL & LIVE CLOUD HYDRATION ====================

async function safeGetDocs(
  qRef: Query<DocumentData> | CollectionReference<DocumentData>
): Promise<QuerySnapshot<DocumentData>> {
  try {
    return await getDocsFromServer(qRef);
  } catch {
    return await getDocs(qRef);
  }
}

export async function hydrateAppFromFirestore(user: UserProfile): Promise<void> {
  if (!isCloudSignedIn()) return;
  const uid = auth.currentUser!.uid;
  const isAdmin = user.role === 'admin' || user.role === 'super_admin';

  try {
    const [
      subjSnap,
      lessonSnap,
      hwSnap,
      quizSnap,
      examSnap,
      annSnap,
      slotSnap,
      calSnap,
      groupSnap,
      fileSnap,
      badgeSnap,
      aiSnap,
      myAttemptSnap,
      myBlocksSnap,
      myCommPrefsSnap,
      classCfgSnap,
      mainCommSnap,
      girlsMemberSnap,
    ] = await Promise.all([
      safeGetDocs(isAdmin ? collection(db, 'subjects') : query(collection(db, 'subjects'), where('isDeleted', '==', false))).catch(() => null),
      safeGetDocs(isAdmin ? collection(db, 'lessons') : query(collection(db, 'lessons'), where('isDeleted', '==', false))).catch(() => null),
      safeGetDocs(isAdmin ? collection(db, 'homework') : query(collection(db, 'homework'), where('isDeleted', '==', false))).catch(() => null),
      safeGetDocs(isAdmin ? collection(db, 'quizzes') : query(collection(db, 'quizzes'), where('isDeleted', '==', false))).catch(() => null),
      safeGetDocs(isAdmin ? collection(db, 'exams') : query(collection(db, 'exams'), where('isDeleted', '==', false))).catch(() => null),
      safeGetDocs(isAdmin ? collection(db, 'announcements') : query(collection(db, 'announcements'), where('isDeleted', '==', false))).catch(() => null),
      safeGetDocs(isAdmin ? collection(db, 'timetableSlots') : query(collection(db, 'timetableSlots'), where('isDeleted', '==', false))).catch(() => null),
      safeGetDocs(isAdmin ? collection(db, 'calendarEvents') : query(collection(db, 'calendarEvents'), where('isDeleted', '==', false))).catch(() => null),
      safeGetDocs(isAdmin ? collection(db, 'studyGroups') : query(collection(db, 'studyGroups'), where('isDeleted', '==', false))).catch(() => null),
      safeGetDocs(isAdmin ? collection(db, 'uploadedFiles') : query(collection(db, 'uploadedFiles'), where('isDeleted', '==', false))).catch(() => null),
      safeGetDocs(collection(db, 'badgesCatalog')).catch(() => null),
      safeGetDocs(query(collection(db, 'users', uid, 'aiConversations'), where('userId', '==', uid), where('isDeleted', '==', false))).catch(() => null),
      safeGetDocs(isAdmin ? collection(db, 'quizAttempts') : query(collection(db, 'quizAttempts'), where('userId', '==', uid))).catch(() => null),
      safeGetDocs(query(collection(db, 'userBlocks'), where('blockerUid', '==', uid))).catch(() => null),
      getDoc(doc(db, 'users', uid, 'communityPrefs', 'prefs')).catch(() => null),
      getDoc(doc(db, 'config', 'class_settings')).catch(() => null),
      getDoc(doc(db, 'classCommunity', 'main_10d')).catch(() => null),
      getDoc(doc(db, 'classCommunity', 'girls_10d', 'members', uid)).catch(() => null),
    ]);

    const subjects = subjSnap
      ? subjSnap.docs.map((d) => {
          const x = d.data();
          return {
            id: x.id || d.id,
            name: x.name,
            board: x.board,
            code: x.code,
            accent_color: x.accentColor,
            description: x.description,
            sort_order: x.sortOrder,
            is_deleted: x.isDeleted ? 1 : 0,
            updated_at: timestampToIso(x.updatedAt),
          };
        })
      : [];

    const lessons = lessonSnap
      ? lessonSnap.docs.map((d) => {
          const x = d.data();
          return {
            id: x.id || d.id,
            subject_id: x.subjectId,
            unit: x.unit,
            topic: x.topic,
            chapter: x.chapter,
            title: x.title,
            material_type: x.materialType,
            summary: x.summary,
            written_explanation: x.writtenExplanation,
            step_by_step: x.stepByStep,
            worked_examples: x.workedExamples,
            definitions: x.definitions,
            revision_notes: x.revisionNotes,
            exam_questions: x.examQuestions,
            attachment_name: x.attachmentName,
            attachment_url: x.attachmentUrl,
            attachment_mime: x.attachmentMime,
            extracted_text: x.extractedText,
            is_deleted: x.isDeleted ? 1 : 0,
            created_at: timestampToIso(x.createdAt),
            updated_at: timestampToIso(x.updatedAt),
          };
        })
      : [];

    const homework = hwSnap
      ? hwSnap.docs.map((d) => {
          const x = d.data();
          return {
            id: x.id || d.id,
            subject_id: x.subjectId,
            subject_name: x.subjectName,
            board: x.board,
            title: x.title,
            description: x.description,
            instructions: x.instructions,
            attachment_name: x.attachmentName,
            attachment_url: x.attachmentUrl,
            date_published: x.datePublished,
            deadline_date: x.deadlineDate,
            deadline_time: x.deadlineTime,
            is_deleted: x.isDeleted ? 1 : 0,
            deleted_at: x.deletedAt || null,
            created_at: timestampToIso(x.createdAt),
            updated_at: timestampToIso(x.updatedAt),
          };
        })
      : [];

    // Fetch per-student homework completions for all visible homework items (no truncation!)
    const mySubmissions: Array<Record<string, unknown>> = [];
    for (let i = 0; i < homework.length; i += 25) {
      const slice = homework.slice(i, i + 25);
      await Promise.all(
        slice.map(async (hw) => {
          try {
            const subSnap = await getDoc(doc(db, 'homework', toSafeFirestoreId(String(hw.id)), 'submissions', uid));
            if (subSnap.exists()) {
              const s = subSnap.data();
              if (s.completed) {
                mySubmissions.push({
                  homework_id: String(hw.id),
                  user_id: user.id,
                  completed_at: s.completedAt || timestampToIso(s.updatedAt),
                  notes: s.notes || '',
                });
              }
            }
          } catch {
            // ignore
          }
        })
      );
    }

    const quizzes = quizSnap
      ? quizSnap.docs.map((d) => {
          const x = d.data();
          return {
            id: x.id || d.id,
            subject_id: x.subjectId,
            topic: x.topic,
            title: x.title,
            description: x.description,
            duration_minutes: x.durationMinutes,
            status: x.status,
            scheduled_at: x.scheduledAt,
            points_reward: x.pointsReward,
            questions: Array.isArray(x.questions) ? x.questions : [],
            is_deleted: x.isDeleted ? 1 : 0,
            created_at: timestampToIso(x.createdAt),
            updated_at: timestampToIso(x.updatedAt),
          };
        })
      : [];

    const exams = examSnap
      ? examSnap.docs.map((d) => {
          const x = d.data();
          return {
            id: x.id || d.id,
            subject_id: x.subjectId,
            title: x.title,
            exam_type: x.examType || 'Mock',
            exam_date: x.examDate,
            start_time: x.startTime || '09:00',
            duration_minutes: x.durationMinutes || 90,
            room: x.room,
            syllabus_topics: x.syllabusTopics,
            board_paper_code: x.boardPaperCode,
            is_deleted: x.isDeleted ? 1 : 0,
            created_at: timestampToIso(x.createdAt),
            updated_at: timestampToIso(x.updatedAt),
          };
        })
      : [];

    const announcements = annSnap
      ? annSnap.docs.map((d) => {
          const x = d.data();
          return {
            id: x.id || d.id,
            title: x.title,
            content: x.content,
            category: x.category,
            pinned: x.pinned ? 1 : 0,
            author_name: x.authorName,
            is_deleted: x.isDeleted ? 1 : 0,
            created_at: timestampToIso(x.createdAt),
            updated_at: timestampToIso(x.updatedAt),
          };
        })
      : [];

    const timetableSlots = slotSnap
      ? slotSnap.docs.map((d) => {
          const x = d.data();
          return {
            id: x.id || d.id,
            day_of_week: x.dayOfWeek,
            period_number: x.periodNumber,
            start_time: x.startTime,
            end_time: x.endTime,
            subject_id: x.subjectId || null,
            label: x.label,
            room: x.room,
            teacher_name: x.teacherName,
            slot_type: x.slotType || 'lesson',
            is_deleted: x.isDeleted ? 1 : 0,
            updated_at: timestampToIso(x.updatedAt),
          };
        })
      : [];

    const calendarEvents = calSnap
      ? calSnap.docs.map((d) => {
          const x = d.data();
          return {
            id: x.id || d.id,
            title: x.title,
            event_date: x.eventDate,
            event_time: x.eventTime || '',
            category: x.category,
            location: x.location || '',
            description: x.description,
            is_deleted: x.isDeleted ? 1 : 0,
            updated_at: timestampToIso(x.updatedAt),
          };
        })
      : [];

    const studyGroups = groupSnap
      ? groupSnap.docs.map((d) => {
          const x = d.data();
          return {
            id: x.id || d.id,
            name: x.name,
            description: x.description,
            subject_id: x.subjectId || null,
            is_archived: x.isArchived ? 1 : 0,
            is_deleted: x.isDeleted ? 1 : 0,
            created_at: timestampToIso(x.createdAt),
            updated_at: timestampToIso(x.updatedAt),
          };
        })
      : [];

    const uploadedFiles = fileSnap
      ? fileSnap.docs.map((d) => {
          const x = d.data();
          return {
            id: x.fileId || d.id,
            file_name: x.fileName,
            mime_type: x.mimeType,
            size_bytes: x.sizeBytes,
            storage_path: x.storagePath,
            download_url: x.downloadUrl,
            storage_provider: x.storageProvider,
            is_deleted: x.isDeleted ? 1 : 0,
            created_at: timestampToIso(x.createdAt),
            updated_at: timestampToIso(x.updatedAt),
          };
        })
      : [];

    const customBadges = badgeSnap
      ? badgeSnap.docs.map((d) => {
          const x = d.data();
          return {
            id: x.id || d.id,
            name: x.name,
            description: x.description,
            icon: x.icon,
            category: x.category,
            rarity: x.rarity,
            is_deleted: x.isDeleted ? 1 : 0,
          };
        })
      : [];

    const myAiConversations = aiSnap
      ? aiSnap.docs.map((d) => {
          const x = d.data();
          return {
            id: x.id || d.id,
            user_id: user.id,
            subject_id: x.subjectId,
            title: x.title,
            messages_json: x.messagesJson,
            is_deleted: x.isDeleted ? 1 : 0,
            created_at: timestampToIso(x.createdAt),
            updated_at: timestampToIso(x.updatedAt),
          };
        })
      : [];

    const myQuizAttempts = myAttemptSnap
      ? myAttemptSnap.docs
          .filter((d) => d.data().userId === uid)
          .map((d) => {
            const x = d.data();
            return {
              id: x.id || d.id,
              quiz_id: x.quizId,
              user_id: user.id,
              score: x.score,
              max_score: x.maxScore,
              percentage: x.percentage,
              points_awarded: x.pointsAwarded,
              status: x.status,
              started_at: x.startedAt,
              submitted_at: x.submittedAt,
            };
          })
      : [];

    const myUserBlocks = myBlocksSnap
      ? myBlocksSnap.docs.map((d) => {
          const x = d.data();
          return {
            blocked_id: x.blockedInternalId,
            created_at: timestampToIso(x.createdAt),
          };
        })
      : [];

    const myCommunityPrefs =
      myCommPrefsSnap && myCommPrefsSnap.exists() ? myCommPrefsSnap.data() : undefined;

    const communityGroups: Array<Record<string, unknown>> = [];
    if (mainCommSnap && mainCommSnap.exists()) {
      communityGroups.push({ id: 'main_10d', ...mainCommSnap.data() });
    }
    const isSuperAdmin = user.role === 'super_admin';
    let girlsMembersList: Array<Record<string, unknown>> = [];
    if (isSuperAdmin || (girlsMemberSnap && girlsMemberSnap.exists())) {
      const girlsSnap = await getDoc(doc(db, 'classCommunity', 'girls_10d')).catch(() => null);
      if (girlsSnap && girlsSnap.exists()) {
        communityGroups.push({ id: 'girls_10d', ...girlsSnap.data() });
      }
      if (isSuperAdmin) {
        const gmSnap = await safeGetDocs(collection(db, 'classCommunity', 'girls_10d', 'members')).catch(() => null);
        if (gmSnap) {
          girlsMembersList = gmSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
        }
      }
    }

    const classSettings =
      classCfgSnap && classCfgSnap.exists()
        ? {
            final_exam_target_iso: classCfgSnap.data().finalExamTargetIso,
            final_exam_label: classCfgSnap.data().finalExamLabel,
            final_exam_zero_message: classCfgSnap.data().finalExamZeroMessage,
            class_year_group: classCfgSnap.data().classYearGroup,
            class_programme: classCfgSnap.data().classProgramme,
            class_session: classCfgSnap.data().classSession,
            class_country: classCfgSnap.data().classCountry,
          }
        : undefined;

    const hydrateRes = await apiRequest<{ ok: boolean; missingBlobFileIds?: string[] }>('/api/firebase-sync/hydrate', {
      method: 'POST',
      body: JSON.stringify({
        subjects,
        lessons,
        homework,
        quizzes,
        exams,
        announcements,
        timetableSlots,
        calendarEvents,
        studyGroups,
        uploadedFiles,
        customBadges,
        mySubmissions,
        myAiConversations,
        myQuizAttempts,
        myUserBlocks,
        myCommunityPrefs,
        classSettings,
        classCommunity:
          communityGroups.length > 0 || girlsMembersList.length > 0
            ? { groups: communityGroups, groupMembers: girlsMembersList }
            : undefined,
      }),
    });

    // Rehydrate any small firestore_fallback blobs whose local disk copy was lost on restart
    if (Array.isArray(hydrateRes.missingBlobFileIds) && hydrateRes.missingBlobFileIds.length > 0) {
      await Promise.all(
        hydrateRes.missingBlobFileIds.slice(0, 15).map(async (fId) => {
          try {
            const meta = uploadedFiles.find((f) => f.id === fId);
            if (!meta?.storage_path) return;
            const blobSnap = await getDoc(doc(db, 'fileBlobs', toSafeFirestoreId(fId)));
            if (!blobSnap.exists()) return;
            const base64Data = String(blobSnap.data().base64Data || '');
            if (!base64Data) return;
            await apiRequest('/api/files/restore-blob', {
              method: 'POST',
              body: JSON.stringify({
                fileId: fId,
                storagePath: meta.storage_path,
                base64Data,
              }),
            });
          } catch {
            // non-fatal
          }
        })
      );
    }

    // Backfill SQLite items to Firestore if any admin items are not yet in Firestore (never overwriting cloud!)
    if (isAdmin && (homework.length === 0 || subjects.length === 0)) {
      await syncSnapshotToFirestore(user, true);
    }
  } catch (err) {
    console.warn('Firestore hydration note:', err instanceof Error ? err.message : String(err));
  }
}

export function subscribeLiveAppSync(
  user: UserProfile,
  onRemoteChange: (domain: 'profile' | 'homework' | 'announcements' | 'settings' | 'community') => void
): () => void {
  if (!isCloudSignedIn()) return () => {};
  const uid = auth.currentUser!.uid;
  const unsubs: Array<() => void> = [];
  const skipFirst = new Set<string>();

  const notifyOnceAfterInit = (key: 'profile' | 'homework' | 'announcements' | 'settings' | 'community') => {
    if (!skipFirst.has(key)) {
      skipFirst.add(key);
      return;
    }
    onRemoteChange(key);
  };

  try {
    unsubs.push(
      onSnapshot(
        doc(db, 'users', uid),
        () => notifyOnceAfterInit('profile'),
        () => {}
      )
    );
    unsubs.push(
      onSnapshot(
        doc(db, 'config', 'class_settings'),
        () => notifyOnceAfterInit('settings'),
        () => {}
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'homework'), where('isDeleted', '==', false), limit(30)),
        () => notifyOnceAfterInit('homework'),
        () => {}
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'announcements'), where('isDeleted', '==', false), limit(20)),
        () => notifyOnceAfterInit('announcements'),
        () => {}
      )
    );
    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'classCommunity', 'main_10d', 'messages'),
          orderBy('createdAt', 'desc'),
          limit(15)
        ),
        () => notifyOnceAfterInit('community'),
        () => {}
      )
    );
  } catch {
    // non-fatal
  }

  return () => {
    for (const u of unsubs) {
      try {
        u();
      } catch {
        // ignore
      }
    }
  };
}

export async function syncSnapshotToFirestore(user: UserProfile, onlyMissing = false): Promise<{ syncedItems: number }> {
  if (!isCloudSignedIn()) return { syncedItems: 0 };
  const isAdmin = user.role === 'admin' || user.role === 'super_admin';
  let syncedItems = 0;

  await runWithCloudSave('Sync Data to Firebase', async () => {
    const snapshot = await apiRequest<{
      subjects: Subject[];
      lessons: LessonMaterial[];
      homework: HomeworkItem[];
      quizzes: Array<Record<string, unknown>>;
      exams: ExamItem[];
      announcements: AnnouncementItem[];
      timetableSlots: TimetableSlot[];
      calendarEvents: CalendarEventItem[];
      studyGroups: StudyGroup[];
      uploadedFiles: Array<Record<string, unknown>>;
      myAiConversations: Array<{ id: string; subject_id: string; title: string; messages_json: string; is_deleted?: number }>;
    }>('/api/firebase-sync/snapshot');

    const uid = auth.currentUser!.uid;

    const upsertIfNeeded = async (colName: string, docId: string, data: Record<string, unknown>) => {
      const ref = doc(db, colName, toSafeFirestoreId(docId));
      const snap = await getDoc(ref);
      if (onlyMissing && snap.exists()) return;
      if (!snap.exists()) {
        await setDoc(ref, data);
      } else {
        const updatePayload = { ...data };
        delete updatePayload.createdAt;
        delete updatePayload.createdByUid;
        await updateDoc(ref, updatePayload);
      }
      syncedItems++;
    };

    if (isAdmin) {
      for (const s of snapshot.subjects || []) {
        await upsertIfNeeded('subjects', s.id, {
          id: toSafeFirestoreId(s.id),
          name: String(s.name || 'Subject').slice(0, 80),
          board: String(s.board || 'Cambridge IGCSE').slice(0, 80),
          code: String(s.code || '').slice(0, 30),
          accentColor: String(s.accent_color || '#1e40af').slice(0, 20),
          description: String(s.description || '').slice(0, 1000),
          sortOrder: Math.max(0, Math.min(500, Math.floor(Number(s.sort_order ?? 10)))),
          isDeleted: Boolean((s as unknown as { is_deleted?: number }).is_deleted),
          updatedAt: serverTimestamp(),
        });
      }

      for (const l of snapshot.lessons || []) {
        const allowedTypes = ['lesson', 'worksheet', 'past_paper', 'revision_guide', 'pdf'];
        const materialType = allowedTypes.includes(String(l.material_type)) ? String(l.material_type) : 'lesson';
        await upsertIfNeeded('lessons', l.id, {
          id: toSafeFirestoreId(l.id),
          subjectId: toSafeFirestoreId(l.subject_id),
          unit: String(l.unit || '').slice(0, 160),
          topic: String(l.topic || '').slice(0, 160),
          chapter: String(l.chapter || '').slice(0, 160),
          title: String(l.title || 'Lesson').slice(0, 200),
          materialType,
          summary: String(l.summary || '').slice(0, 5000),
          writtenExplanation: String(l.written_explanation || '').slice(0, 20000),
          stepByStep: String(l.step_by_step || '').slice(0, 20000),
          workedExamples: String(l.worked_examples || '').slice(0, 20000),
          definitions: String(l.definitions || '').slice(0, 20000),
          revisionNotes: String(l.revision_notes || '').slice(0, 20000),
          examQuestions: String(l.exam_questions || '').slice(0, 20000),
          attachmentName: String(l.attachment_name || '').slice(0, 255),
          attachmentUrl: String(l.attachment_url || '').slice(0, 1200),
          attachmentMime: String(l.attachment_mime || '').slice(0, 120),
          extractedText: String(l.extracted_text || '').slice(0, 50000),
          createdByUid: uid,
          isDeleted: Boolean((l as unknown as { is_deleted?: number }).is_deleted),
          createdAt: toTimestamp(l.created_at),
          updatedAt: serverTimestamp(),
        });
      }

      for (const h of snapshot.homework || []) {
        const isDel = Boolean((h as unknown as { is_deleted?: number }).is_deleted);
        await upsertIfNeeded('homework', h.id, {
          id: toSafeFirestoreId(h.id),
          subjectId: toSafeFirestoreId(h.subject_id),
          subjectName: String(h.subject_name || 'IGCSE Subject').slice(0, 80),
          board: String(h.board || 'Cambridge IGCSE').slice(0, 80),
          title: String(h.title || 'Homework').slice(0, 240),
          description: String(h.description || '').slice(0, 5000),
          instructions: String(h.instructions || '').slice(0, 5000),
          attachmentName: String(h.attachment_name || '').slice(0, 255),
          attachmentUrl: String(h.attachment_url || '').slice(0, 1200),
          datePublished: String(h.date_published || new Date().toISOString().slice(0, 10)).slice(0, 30),
          deadlineDate: String(h.deadline_date || new Date().toISOString().slice(0, 10)).slice(0, 20),
          deadlineTime: String(h.deadline_time || '23:59').slice(0, 20),
          className: 'YEAR 10 – CLASS 10 D',
          createdByUid: uid,
          isDeleted: isDel,
          deletedAt: isDel ? String((h as unknown as { deleted_at?: string }).deleted_at || new Date().toISOString()) : '',
          deletedByUid: isDel ? uid : '',
          createdAt: toTimestamp((h as unknown as { created_at?: string }).created_at),
          updatedAt: serverTimestamp(),
        });
      }

      for (const q of snapshot.quizzes || []) {
        const status = ['draft', 'published', 'scheduled'].includes(String(q.status)) ? String(q.status) : 'published';
        await upsertIfNeeded('quizzes', String(q.id), {
          id: toSafeFirestoreId(String(q.id)),
          subjectId: toSafeFirestoreId(String(q.subject_id)),
          topic: String(q.topic || 'Revision').slice(0, 200),
          title: String(q.title || 'Pop Quiz').slice(0, 200),
          description: String(q.description || '').slice(0, 2000),
          durationMinutes: Math.max(1, Math.min(300, Math.floor(Number(q.duration_minutes || 10)))),
          status,
          scheduledAt: String(q.scheduled_at || '').slice(0, 40),
          pointsReward: Math.max(0, Math.min(5000, Math.floor(Number(q.points_reward || 40)))),
          questions: Array.isArray(q.questions) ? q.questions.slice(0, 100) : [],
          createdByUid: uid,
          isDeleted: Boolean(q.is_deleted),
          createdAt: toTimestamp(String(q.created_at || '')),
          updatedAt: serverTimestamp(),
        });
      }

      for (const e of snapshot.exams || []) {
        await upsertIfNeeded('exams', e.id, {
          id: toSafeFirestoreId(e.id),
          subjectId: toSafeFirestoreId(e.subject_id),
          title: String(e.title || 'Exam').slice(0, 200),
          examType: String(e.exam_type || 'Mock').slice(0, 80),
          examDate: String(e.exam_date || '').slice(0, 20),
          startTime: String(e.start_time || (e as unknown as { exam_time?: string }).exam_time || '09:00').slice(0, 20),
          durationMinutes: Math.max(5, Math.min(600, Math.floor(Number(e.duration_minutes || 90)))),
          room: String(e.room || 'Exam Hall').slice(0, 120),
          syllabusTopics: String(e.syllabus_topics || '').slice(0, 2000),
          boardPaperCode: String(e.board_paper_code || (e as unknown as { board_code?: string }).board_code || '').slice(0, 60),
          createdByUid: uid,
          isDeleted: Boolean((e as unknown as { is_deleted?: number }).is_deleted),
          createdAt: toTimestamp((e as unknown as { created_at?: string }).created_at),
          updatedAt: serverTimestamp(),
        });
      }

      for (const a of snapshot.announcements || []) {
        const validCategories = ['important', 'homework', 'exam', 'timetable', 'event', 'birthday', 'study_group'];
        const cat = validCategories.includes(String(a.category)) ? String(a.category) : 'important';
        await upsertIfNeeded('announcements', a.id, {
          id: toSafeFirestoreId(a.id),
          title: String(a.title || 'Announcement').slice(0, 200),
          content: String(a.content || 'Update').slice(0, 5000),
          category: cat,
          pinned: Boolean(a.pinned),
          authorName: String(a.author_name || 'Administrator').slice(0, 120),
          authorUid: uid,
          isDeleted: Boolean((a as unknown as { is_deleted?: number }).is_deleted),
          createdAt: toTimestamp(a.created_at),
          updatedAt: serverTimestamp(),
        });
      }

      for (const t of snapshot.timetableSlots || []) {
        const validDays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'];
        const validTypes = ['lesson', 'lab', 'break', 'revision'];
        await upsertIfNeeded('timetableSlots', t.id, {
          id: toSafeFirestoreId(t.id),
          dayOfWeek: validDays.includes(String(t.day_of_week)) ? String(t.day_of_week) : 'Sunday',
          periodNumber: Math.max(1, Math.min(20, Math.floor(Number(t.period_number || 1)))),
          startTime: String(t.start_time || '08:00').slice(0, 20),
          endTime: String(t.end_time || '08:45').slice(0, 20),
          subjectId: String(t.subject_id || '').slice(0, 128),
          label: String(t.label || (t as unknown as { custom_label?: string }).custom_label || '').slice(0, 120),
          room: String(t.room || '').slice(0, 80),
          teacherName: String(t.teacher_name || '').slice(0, 120),
          slotType: validTypes.includes(String(t.slot_type)) ? String(t.slot_type) : 'lesson',
          isDeleted: Boolean((t as unknown as { is_deleted?: number }).is_deleted),
          updatedAt: serverTimestamp(),
        });
      }

      for (const c of snapshot.calendarEvents || []) {
        const validCats = ['school_event', 'class_activity', 'important_date'];
        const rawCat = String(c.category || (c as unknown as { event_type?: string }).event_type || 'school_event');
        await upsertIfNeeded('calendarEvents', c.id, {
          id: toSafeFirestoreId(c.id),
          title: String(c.title || 'Event').slice(0, 200),
          description: String(c.description || '').slice(0, 3000),
          eventDate: String(c.event_date || '').slice(0, 20),
          eventTime: String(c.event_time || '').slice(0, 20),
          category: validCats.includes(rawCat) ? rawCat : 'school_event',
          location: String(c.location || '').slice(0, 160),
          createdByUid: uid,
          isDeleted: Boolean((c as unknown as { is_deleted?: number }).is_deleted),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    for (const c of snapshot.myAiConversations || []) {
      const ref = doc(db, 'users', uid, 'aiConversations', toSafeFirestoreId(c.id));
      const snap = await getDoc(ref);
      if (onlyMissing && snap.exists()) continue;
      if (!snap.exists()) {
        await setDoc(ref, {
          id: toSafeFirestoreId(c.id),
          userId: uid,
          subjectId: String(c.subject_id || 'all').slice(0, 128),
          title: String(c.title || 'Study Session').slice(0, 200),
          messagesJson: String(c.messages_json || '[]').slice(0, 99000),
          isDeleted: Boolean(c.is_deleted),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        syncedItems++;
      }
    }
  });

  return { syncedItems };
}
