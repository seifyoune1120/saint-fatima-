import React, { useEffect, useState } from 'react';
import { Award, BookOpen, Calendar, Clock, Download, Plus, Trash2 } from 'lucide-react';
import { apiRequest, formatCountdown } from '../lib/api';
import { logAdminAuditToFirestore, saveExamToFirestore } from '../lib/cloudPersistence';
import { isAdminRole, isSuperAdminRole } from '../lib/phone';
import ConfirmActionModal from './ConfirmActionModal';
import { SeasonalSectionDivider } from './FestiveDecorations';
import type { ExamItem, GlobalThemeMode, LessonMaterial, Subject, UserProfile } from '../types';

interface ExamsViewProps {
  user: UserProfile;
  globalTheme?: GlobalThemeMode;
}

export const ExamsView: React.FC<ExamsViewProps> = ({ user, globalTheme = 'classic' }) => {
  const [exams, setExams] = useState<ExamItem[]>([]);
  const [pastPapers, setPastPapers] = useState<LessonMaterial[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [tab, setTab] = useState<'schedule' | 'past-papers'>('schedule');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [showAdd, setShowAdd] = useState(false);
  const [error, setError] = useState('');
  const [confirmDeleteExam, setConfirmDeleteExam] = useState<ExamItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Admin add exam form
  const [subjectId, setSubjectId] = useState('chemistry');
  const [title, setTitle] = useState('');
  const [examType, setExamType] = useState('Mock');
  const [examDate, setExamDate] = useState('');
  const [startTime, setStartTime] = useState('09:00');
  const [duration, setDuration] = useState(75);
  const [room, setRoom] = useState('');
  const [code, setCode] = useState('');
  const [topics, setTopics] = useState('');

  async function loadAll() {
    try {
      const [exRes, ppRes, subjRes] = await Promise.all([
        apiRequest<{ exams: ExamItem[] }>('/api/exams'),
        apiRequest<{ lessons: LessonMaterial[] }>('/api/lessons?materialType=past_paper'),
        apiRequest<{ subjects: Subject[] }>('/api/subjects'),
      ]);
      setExams(exRes.exams);
      setPastPapers(ppRes.lessons);
      setSubjects(subjRes.subjects);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load exams');
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  async function handleAddExam(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const payload = {
        subject_id: subjectId,
        title,
        exam_type: examType,
        exam_date: examDate,
        start_time: startTime,
        duration_minutes: duration,
        room,
        board_paper_code: code,
        syllabus_topics: topics,
      };
      const res = await apiRequest<{ id: string }>('/api/exams', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      await saveExamToFirestore({ id: res.id, ...payload });
      await logAdminAuditToFirestore({
        adminRole: isSuperAdminRole(user.role) ? 'super_admin' : 'admin',
        actionType: 'create',
        entityType: 'exam',
        entityId: res.id,
        summary: `Scheduled exam: ${title}`,
      });
      setShowAdd(false);
      setTitle('');
      setRoom('');
      setCode('');
      setTopics('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add exam');
    }
  }

  async function confirmDeleteExamAction() {
    if (!confirmDeleteExam) return;
    setDeleting(true);
    try {
      const target = confirmDeleteExam;
      await apiRequest(`/api/exams/${target.id}`, { method: 'DELETE' });
      await saveExamToFirestore({ id: target.id, subject_id: target.subject_id, title: target.title }, true);
      await logAdminAuditToFirestore({
        adminRole: isSuperAdminRole(user.role) ? 'super_admin' : 'admin',
        actionType: 'soft_delete',
        entityType: 'exam',
        entityId: target.id,
        summary: `Archived exam: ${target.title}`,
      });
      setConfirmDeleteExam(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to archive exam');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text-heading)]">Exams & Past Papers</h1>
          <p className="text-xs text-[var(--text-secondary)] mt-1">
            May/June 2027 mock schedule, unit tests, board paper codes, and practice papers
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-[var(--bg-secondary)] rounded-lg">
            <button
              type="button"
              onClick={() => setTab('schedule')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md ${
                tab === 'schedule' ? 'bg-[var(--bg-card)] text-[var(--text-heading)] shadow-sm' : 'text-[var(--text-secondary)]'
              }`}
            >
              Exam Schedule ({exams.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('past-papers')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md ${
                tab === 'past-papers' ? 'bg-[var(--bg-card)] text-[var(--text-heading)] shadow-sm' : 'text-[var(--text-secondary)]'
              }`}
            >
              Past Papers ({pastPapers.length})
            </button>
          </div>
          {isAdminRole(user.role) && tab === 'schedule' && (
            <button
              type="button"
              onClick={() => setShowAdd((v) => !v)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold whitespace-nowrap transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>{showAdd ? 'Cancel' : 'Schedule Exam'}</span>
            </button>
          )}
        </div>
      </div>

      <SeasonalSectionDivider activeTheme={globalTheme} label="IGCSE 2027 Examination Prep" />

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {showAdd && isAdminRole(user.role) && (
        <form
          onSubmit={handleAddExam}
          className="rounded-2xl sfis-seasonal-surface border p-6 space-y-4"
        >
          <h2 className="font-display text-base font-semibold text-[var(--text-section)]">Add Exam / Test to Class Schedule</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-xs font-medium mb-1">Subject</label>
              <select
                value={subjectId}
                onChange={(e) => setSubjectId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.board})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Exam Type</label>
              <select
                value={examType}
                onChange={(e) => setExamType(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
              >
                <option value="Mock">Mock</option>
                <option value="Unit Test">Unit Test</option>
                <option value="Practical">Practical</option>
                <option value="Final IGCSE">Final IGCSE</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Title *</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-5 gap-3.5">
            <div>
              <label className="block text-xs font-medium mb-1">Exam Date *</label>
              <input
                type="date"
                required
                value={examDate}
                onChange={(e) => setExamDate(e.target.value)}
                className="w-full px-3 py-2 text-sm tabular-nums rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Start Time *</label>
              <input
                type="time"
                required
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="w-full px-3 py-2 text-sm tabular-nums rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Duration (min)</label>
              <input
                type="number"
                min={15}
                value={duration}
                onChange={(e) => setDuration(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm tabular-nums rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Room / Hall</label>
              <input
                type="text"
                value={room}
                onChange={(e) => setRoom(e.target.value)}
                placeholder="Hall B2"
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Paper Code</label>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="0620/42"
                className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Syllabus Topics Covered</label>
            <input
              type="text"
              value={topics}
              onChange={(e) => setTopics(e.target.value)}
              placeholder="e.g., Units 1–4: Stoichiometry & Chemical Energetics"
              className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              className="px-5 py-2 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold"
            >
              Publish Exam & Notify Class
            </button>
          </div>
        </form>
      )}

      {tab === 'schedule' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {exams.map((ex) => {
            const cd = formatCountdown(ex.exam_date, ex.start_time, nowMs);
            return (
              <div
                key={ex.id}
                className="rounded-2xl sfis-seasonal-surface border p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs text-[var(--text-secondary)]">
                      {ex.subject_name} ({ex.board}) · {ex.exam_type}
                      {ex.board_paper_code ? ` · ${ex.board_paper_code}` : ''}
                    </div>
                    <h3 className="font-display text-base font-semibold text-[var(--text-heading)] mt-1">{ex.title}</h3>
                  </div>
                  {isAdminRole(user.role) && (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteExam(ex)}
                      className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                      title="Archive exam"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {ex.syllabus_topics && (
                  <p className="text-xs text-[var(--text-secondary)]">{ex.syllabus_topics}</p>
                )}

                <div className="pt-3 border-t border-[var(--border-color)] flex flex-wrap items-center justify-between gap-3 text-xs tabular-nums">
                  <div className="flex items-center gap-3 text-[var(--text-main)]">
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5 text-[var(--text-link)]" />
                      {ex.exam_date}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-[var(--text-link)]" />
                      {ex.start_time} ({ex.duration_minutes}m)
                    </span>
                    <span>{ex.room}</span>
                  </div>
                  <span className="font-mono font-semibold text-red-600 dark:text-red-400">
                    {cd.overdue ? 'Completed' : cd.label}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      ) : pastPapers.length === 0 ? (
        <div className="rounded-2xl sfis-seasonal-surface border p-10 text-center space-y-2">
          <Award className="w-8 h-8 text-[var(--text-secondary)] mx-auto" />
          <p className="text-sm font-medium">No standalone Past Paper PDFs uploaded yet</p>
          <p className="text-xs text-[var(--text-secondary)]">
            Student Administrators can upload Past Papers in Subjects & Lessons (type: Past Paper), and every lesson already includes practice exam questions.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {pastPapers.map((p) => (
            <div
              key={p.id}
              className="rounded-2xl sfis-seasonal-surface border p-5 flex items-center justify-between gap-4"
            >
              <div className="min-w-0">
                <div className="text-xs text-[var(--text-secondary)]">
                  {p.subject_name} ({p.board}) · {p.unit}
                </div>
                <div className="font-display text-sm font-semibold text-[var(--text-heading)] mt-1 truncate">{p.title}</div>
              </div>
              {p.attachment_url ? (
                <a
                  href={p.attachment_url}
                  download={p.attachment_name}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>PDF</span>
                </a>
              ) : (
                <BookOpen className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
              )}
            </div>
          ))}
        </div>
      )}

      <ConfirmActionModal
        open={Boolean(confirmDeleteExam)}
        title="Archive Exam Schedule Entry?"
        description={`"${confirmDeleteExam?.title || ''}" will be archived safely and can be restored from Admin Recovery.`}
        confirmLabel="Archive Exam"
        loading={deleting}
        onConfirm={confirmDeleteExamAction}
        onCancel={() => !deleting && setConfirmDeleteExam(null)}
      />
    </div>
  );
};
