import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  Clock,
  Edit3,
  HelpCircle,
  Play,
  Plus,
  Trash2,
  Trophy,
  XCircle,
} from 'lucide-react';
import { apiRequest, formatShortDate } from '../lib/api';
import {
  logAdminAuditToFirestore,
  saveQuizAttemptToFirestore,
  saveQuizToFirestore,
} from '../lib/cloudPersistence';
import { formatStudentNumberLabel, isAdminRole, isSuperAdminRole } from '../lib/phone';
import ConfirmActionModal from './ConfirmActionModal';
import { SeasonalSectionDivider } from './FestiveDecorations';
import type {
  GlobalThemeMode,
  QuizAdminResultRow,
  QuizAttemptHistoryItem,
  QuizStartPayload,
  QuizSubmitResult,
  QuizSummary,
  Subject,
  UserProfile,
} from '../types';

interface QuizzesViewProps {
  user: UserProfile;
  globalTheme?: GlobalThemeMode;
  onUserPointsRefresh?: (points: number) => void;
}

interface QuestionDraft {
  question_type: 'mcq' | 'true_false' | 'short_answer';
  prompt: string;
  options: string[];
  correct_answer: string;
  explanation: string;
  marks: number;
}

function createBlankQuestion(type: QuestionDraft['question_type'] = 'mcq'): QuestionDraft {
  if (type === 'true_false') {
    return {
      question_type: 'true_false',
      prompt: '',
      options: ['True', 'False'],
      correct_answer: 'True',
      explanation: '',
      marks: 1,
    };
  }
  if (type === 'short_answer') {
    return {
      question_type: 'short_answer',
      prompt: '',
      options: [],
      correct_answer: '',
      explanation: '',
      marks: 1,
    };
  }
  return {
    question_type: 'mcq',
    prompt: '',
    options: ['', '', '', ''],
    correct_answer: '',
    explanation: '',
    marks: 1,
  };
}

function formatTimerSeconds(totalSec: number): string {
  const s = Math.max(0, totalSec);
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const QuizzesView: React.FC<QuizzesViewProps> = ({
  user,
  globalTheme = 'classic',
  onUserPointsRefresh,
}) => {
  const [tab, setTab] = useState<'available' | 'history' | 'builder'>('available');
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [quizzes, setQuizzes] = useState<QuizSummary[]>([]);
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [topicFilter, setTopicFilter] = useState('all');

  const [history, setHistory] = useState<QuizAttemptHistoryItem[]>([]);
  const [historySummary, setHistorySummary] = useState({
    totalAttempts: 0,
    uniqueQuizzesCompleted: 0,
    averagePercentage: 0,
    bestPercentage: 0,
  });

  // Active timed quiz attempt state
  const [activeSession, setActiveSession] = useState<QuizStartPayload | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [submitting, setSubmitting] = useState(false);
  const [submitResult, setSubmitResult] = useState<QuizSubmitResult | null>(null);
  const autoSubmittedRef = useRef(false);

  // Admin results modal/panel
  const [resultsData, setResultsData] = useState<{
    quiz: QuizSummary;
    results: QuizAdminResultRow[];
  } | null>(null);

  // Admin builder state
  const [editingQuizId, setEditingQuizId] = useState<string | null>(null);
  const [qSubjectId, setQSubjectId] = useState('chemistry');
  const [qTopic, setQTopic] = useState('');
  const [qTitle, setQTitle] = useState('');
  const [qDesc, setQDesc] = useState('');
  const [qDuration, setQDuration] = useState(10);
  const [qReward, setQReward] = useState(40);
  const [qStatus, setQStatus] = useState<'published' | 'scheduled' | 'draft'>('published');
  const [qScheduledAt, setQScheduledAt] = useState('');
  const [qQuestions, setQQuestions] = useState<QuestionDraft[]>([createBlankQuestion('mcq')]);

  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmDeleteQuiz, setConfirmDeleteQuiz] = useState<QuizSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function loadAll() {
    try {
      const [subRes, quizRes, histRes] = await Promise.all([
        apiRequest<{ subjects: Subject[] }>('/api/subjects'),
        apiRequest<{ quizzes: QuizSummary[] }>('/api/quizzes'),
        apiRequest<{ attempts: QuizAttemptHistoryItem[]; summary: typeof historySummary }>('/api/quizzes/history/me'),
      ]);
      setSubjects(subRes.subjects);
      setQuizzes(quizRes.quizzes);
      setHistory(histRes.attempts);
      setHistorySummary(histRes.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load quizzes');
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  // 1-second timer tick during active quiz session
  useEffect(() => {
    if (!activeSession) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [activeSession]);

  const remainingSeconds = useMemo(() => {
    if (!activeSession) return 0;
    const endMs =
      new Date(activeSession.startedAt).getTime() + activeSession.durationMinutes * 60_000;
    return Math.max(0, Math.floor((endMs - nowMs) / 1000));
  }, [activeSession, nowMs]);

  useEffect(() => {
    if (activeSession && remainingSeconds === 0 && !submitting && !autoSubmittedRef.current) {
      autoSubmittedRef.current = true;
      void handleSubmitAttempt();
    }
  }, [activeSession, remainingSeconds, submitting]);

  const availableTopics = useMemo(() => {
    const relevant =
      subjectFilter === 'all' ? quizzes : quizzes.filter((q) => q.subject_id === subjectFilter);
    return Array.from(new Set(relevant.map((q) => q.topic))).sort();
  }, [quizzes, subjectFilter]);

  const filteredQuizzes = useMemo(() => {
    return quizzes.filter((q) => {
      if (subjectFilter !== 'all' && q.subject_id !== subjectFilter) return false;
      if (topicFilter !== 'all' && q.topic !== topicFilter) return false;
      return true;
    });
  }, [quizzes, subjectFilter, topicFilter]);

  async function startQuiz(quizId: string) {
    setError('');
    setNotice('');
    setSubmitResult(null);
    autoSubmittedRef.current = false;
    try {
      const payload = await apiRequest<QuizStartPayload>(`/api/quizzes/${quizId}/start`, {
        method: 'POST',
      });
      setActiveSession(payload);
      setAnswers({});
      setNowMs(Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start Pop Quiz');
    }
  }

  async function handleSubmitAttempt(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (!activeSession || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const res = await apiRequest<QuizSubmitResult>(
        `/api/quizzes/${activeSession.quiz.id}/submit`,
        {
          method: 'POST',
          body: JSON.stringify({
            attemptId: activeSession.attemptId,
            answers,
          }),
        }
      );
      const currentSession = activeSession;
      await saveQuizAttemptToFirestore({
        id: res.attemptId,
        quizId: currentSession.quiz.id,
        score: res.score,
        maxScore: res.maxScore,
        percentage: res.percentage,
        pointsAwarded: res.pointsAwardedThisAttempt,
        status: 'completed',
        startedAt: currentSession.startedAt,
        submittedAt: res.submittedAt,
      });
      setSubmitResult(res);
      setActiveSession(null);
      if (onUserPointsRefresh) onUserPointsRefresh(res.totalPoints);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Submission failed');
    } finally {
      setSubmitting(false);
    }
  }

  function resetBuilder() {
    setEditingQuizId(null);
    setQSubjectId('chemistry');
    setQTopic('');
    setQTitle('');
    setQDesc('');
    setQDuration(10);
    setQReward(40);
    setQStatus('published');
    setQScheduledAt('');
    setQQuestions([createBlankQuestion('mcq')]);
  }

  async function openEditQuiz(quizId: string) {
    setError('');
    try {
      const data = await apiRequest<{
        quiz: QuizSummary;
        questions: Array<QuestionDraft>;
      }>(`/api/quizzes/${quizId}/manage`);
      setEditingQuizId(quizId);
      setQSubjectId(data.quiz.subject_id);
      setQTopic(data.quiz.topic);
      setQTitle(data.quiz.title);
      setQDesc(data.quiz.description || '');
      setQDuration(data.quiz.duration_minutes);
      setQReward(data.quiz.points_reward);
      setQStatus(data.quiz.status);
      setQScheduledAt(data.quiz.scheduled_at ? data.quiz.scheduled_at.slice(0, 16) : '');
      setQQuestions(
        data.questions.map((q) => ({
          question_type: q.question_type,
          prompt: q.prompt,
          options: q.question_type === 'mcq' ? (q.options.length ? q.options : ['', '', '', '']) : q.options,
          correct_answer: q.correct_answer,
          explanation: q.explanation || '',
          marks: q.marks || 1,
        }))
      );
      setTab('builder');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load quiz details');
    }
  }

  async function saveQuiz(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    for (let i = 0; i < qQuestions.length; i++) {
      const q = qQuestions[i];
      if (!q.prompt.trim() || !q.correct_answer.trim()) {
        setError(`Question ${i + 1} needs both a prompt and a correct answer.`);
        return;
      }
      if (q.question_type === 'mcq') {
        const cleanOpts = q.options.map((o) => o.trim()).filter(Boolean);
        if (cleanOpts.length < 2) {
          setError(`MCQ Question ${i + 1} needs at least 2 answer options.`);
          return;
        }
        if (!cleanOpts.includes(q.correct_answer.trim())) {
          setError(`MCQ Question ${i + 1} correct answer must match one of the options.`);
          return;
        }
      }
    }

    const payload = {
      subject_id: qSubjectId,
      topic: qTopic,
      title: qTitle,
      description: qDesc,
      duration_minutes: qDuration,
      points_reward: qReward,
      status: qStatus,
      scheduled_at: qStatus === 'scheduled' && qScheduledAt ? new Date(qScheduledAt).toISOString() : '',
      questions: qQuestions,
    };

    try {
      const adminRole = isSuperAdminRole(user.role) ? 'super_admin' : 'admin';
      if (editingQuizId) {
        await apiRequest(`/api/quizzes/${editingQuizId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        await saveQuizToFirestore({ id: editingQuizId, ...payload });
        await logAdminAuditToFirestore({
          adminRole,
          actionType: 'update',
          entityType: 'quiz',
          entityId: editingQuizId,
          summary: `Updated Pop Quiz: ${qTitle}`,
        });
        setNotice('Pop Quiz updated and saved to Firebase.');
      } else {
        const res = await apiRequest<{ id: string }>('/api/quizzes', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        await saveQuizToFirestore({ id: res.id, ...payload });
        await logAdminAuditToFirestore({
          adminRole,
          actionType: 'create',
          entityType: 'quiz',
          entityId: res.id,
          summary: `Published Pop Quiz: ${qTitle}`,
        });
        setNotice('Pop Quiz created and saved to Firebase.');
      }
      resetBuilder();
      setTab('available');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save quiz');
    }
  }

  async function confirmDeleteQuizAction() {
    if (!confirmDeleteQuiz) return;
    setDeleting(true);
    try {
      const target = confirmDeleteQuiz;
      await apiRequest(`/api/quizzes/${target.id}`, { method: 'DELETE' });
      await saveQuizToFirestore({ id: target.id, subject_id: target.subject_id, title: target.title }, true);
      await logAdminAuditToFirestore({
        adminRole: isSuperAdminRole(user.role) ? 'super_admin' : 'admin',
        actionType: 'soft_delete',
        entityType: 'quiz',
        entityId: target.id,
        summary: `Archived Pop Quiz: ${target.title}`,
      });
      setConfirmDeleteQuiz(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to archive quiz');
    } finally {
      setDeleting(false);
    }
  }

  async function viewStudentResults(quizId: string) {
    setError('');
    try {
      const res = await apiRequest<{ quiz: QuizSummary; results: QuizAdminResultRow[] }>(
        `/api/quizzes/${quizId}/results`
      );
      setResultsData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load quiz results');
    }
  }

  // ==================== TIMED QUIZ RUNNER ====================
  if (activeSession) {
    const urgent = remainingSeconds <= 60;
    return (
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5 flex flex-wrap items-center justify-between gap-4 sticky top-20 z-20 shadow-sm">
          <div>
            <div className="text-xs text-slate-500 dark:text-zinc-400">
              {activeSession.quiz.subject_name} · {activeSession.quiz.topic}
            </div>
            <h1 className="font-display text-lg font-bold">{activeSession.quiz.title}</h1>
          </div>
          <div
            className={`px-4 py-2 rounded-xl font-mono text-base font-bold tabular-nums border ${
              urgent
                ? 'bg-red-50 dark:bg-red-950/40 border-red-300 dark:border-red-800 text-red-600 dark:text-red-400'
                : 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300'
            }`}
          >
            Time Left: {formatTimerSeconds(remainingSeconds)}
          </div>
        </div>

        {error && (
          <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmitAttempt} className="space-y-4">
          {activeSession.questions.map((q, idx) => (
            <div
              key={q.id}
              className="sfis-seasonal-surface rounded-2xl border p-6 space-y-3"
            >
              <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                <span className="font-semibold text-[var(--text-link)]">
                  Question {idx + 1} of {activeSession.questions.length}
                </span>
                <span className="tabular-nums">
                  {q.question_type === 'mcq'
                    ? 'Multiple Choice'
                    : q.question_type === 'true_false'
                      ? 'True / False'
                      : 'Short Answer'}{' '}
                  · {q.marks} {q.marks === 1 ? 'mark' : 'marks'}
                </span>
              </div>

              <p className="text-sm font-medium leading-relaxed text-[var(--text-main)]">{q.prompt}</p>

              {(q.question_type === 'mcq' || q.question_type === 'true_false') && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                  {q.options.map((opt) => {
                    const selected = answers[q.id] === opt;
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: opt }))}
                        className={`text-left px-4 py-3 rounded-xl border text-xs font-medium transition-colors ${
                          selected
                            ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/12 text-[var(--text-link)]'
                            : 'border-[var(--border-color)] hover:bg-[var(--bg-secondary)]'
                        }`}
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>
              )}

              {q.question_type === 'short_answer' && (
                <input
                  type="text"
                  value={answers[q.id] || ''}
                  onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                  placeholder="Type your exact answer..."
                  className="w-full px-4 py-2.5 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]"
                />
              )}
            </div>
          ))}

          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={() => setActiveSession(null)}
              className="px-4 py-2.5 rounded-xl border border-[var(--border-color)] text-xs font-medium"
            >
              Exit Quiz
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-6 py-2.5 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold"
            >
              {submitting ? 'Grading Answers...' : 'Submit Answers'}
            </button>
          </div>
        </form>
      </div>
    );
  }

  // ==================== IMMEDIATE GRADED RESULTS VIEW ====================
  if (submitResult) {
    return (
      <div className="max-w-3xl mx-auto space-y-6">
        <button
          type="button"
          onClick={() => setSubmitResult(null)}
          className="inline-flex items-center gap-2 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Pop Quizzes</span>
        </button>

        <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Immediate Backend Grading Complete
                {submitResult.timedOut ? ' · Timer Expired (Auto-submitted)' : ''}
              </p>
              <h1 className="font-display text-2xl font-bold mt-1 tabular-nums">
                Score: {submitResult.score} / {submitResult.maxScore} ({submitResult.percentage}%)
              </h1>
            </div>
            <div className="text-right">
              <div className="font-display text-lg font-bold text-blue-600 dark:text-blue-400 tabular-nums">
                {submitResult.pointsAwardedThisAttempt > 0
                  ? `+${submitResult.pointsAwardedThisAttempt} Points Earned`
                  : 'Retake Practice (No Duplicate Points)'}
              </div>
              <div className="text-xs text-slate-500 dark:text-zinc-400 tabular-nums">
                Total Class Points: {submitResult.totalPoints}
              </div>
            </div>
          </div>

          {submitResult.newBadges.length > 0 && (
            <div className="p-3.5 rounded-xl bg-purple-50 dark:bg-purple-950/30 border border-purple-200 dark:border-purple-800 flex items-center gap-2.5 text-xs text-purple-800 dark:text-purple-200">
              <Trophy className="w-4 h-4 shrink-0" />
              <span>
                New Achievement Badge unlocked! Check the Leaderboard & Badges page to view your trophy.
              </span>
            </div>
          )}
        </div>

        <div className="space-y-3.5">
          {submitResult.grading.map((g) => (
            <div
              key={g.questionId}
              className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="text-sm font-medium">{g.sortOrder}. {g.prompt}</div>
                <span
                  className={`inline-flex items-center gap-1 text-xs font-semibold shrink-0 tabular-nums ${
                    g.isCorrect ? 'text-blue-600 dark:text-blue-400' : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {g.isCorrect ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                  <span>{g.earnedMarks}/{g.marks}</span>
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800">
                  <span className="text-slate-500 dark:text-zinc-400">Your Answer: </span>
                  <span className="font-medium">{g.userAnswer || '(No answer)'}</span>
                </div>
                <div className="p-2.5 rounded-lg bg-blue-50/70 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-900">
                  <span className="text-slate-500 dark:text-zinc-400">Correct Answer: </span>
                  <span className="font-semibold text-blue-700 dark:text-blue-300">{g.correctAnswer}</span>
                </div>
              </div>
              {g.explanation && (
                <p className="text-xs text-slate-600 dark:text-zinc-400 leading-relaxed">
                  Explanation: {g.explanation}
                </p>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Pop Quizzes System</h1>
          <p className="text-xs text-[var(--text-secondary)] mt-1">
            Year 10 IGCSE timed topic checks with instant backend grading, explanations, and leaderboard points
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('available')}
            className={`px-3.5 py-2 rounded-xl text-xs font-medium whitespace-nowrap ${
              tab === 'available'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                : 'sfis-seasonal-surface border text-[var(--text-main)]'
            }`}
          >
            Available Quizzes ({quizzes.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('history')}
            className={`px-3.5 py-2 rounded-xl text-xs font-medium whitespace-nowrap ${
              tab === 'history'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                : 'sfis-seasonal-surface border text-[var(--text-main)]'
            }`}
          >
            My Quiz History ({historySummary.totalAttempts})
          </button>
          {isAdminRole(user.role) && (
            <button
              type="button"
              onClick={() => {
                resetBuilder();
                setTab('builder');
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium whitespace-nowrap ${
                tab === 'builder'
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                  : 'bg-slate-900 dark:bg-white text-white dark:text-zinc-900'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{editingQuizId ? 'Edit Quiz' : 'Create Quiz'}</span>
            </button>
          )}
        </div>
      </div>

      <SeasonalSectionDivider activeTheme={globalTheme} label="Year 10 Pop Quizzes" />

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 text-xs text-blue-700 dark:text-blue-300">
          {notice}
        </div>
      )}

      {/* Admin Results Inspector Panel */}
      {resultsData && isAdminRole(user.role) && (
        <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-semibold">
                Student Results: {resultsData.quiz.title}
              </h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                {resultsData.results.length} completed submission(s)
              </p>
            </div>
            <button
              type="button"
              onClick={() => setResultsData(null)}
              className="text-xs text-blue-600 hover:underline"
            >
              Close Results
            </button>
          </div>
          {resultsData.results.length === 0 ? (
            <p className="text-xs text-slate-500">No students have submitted this quiz yet.</p>
          ) : (
            <div className="table-responsive-container rounded-xl border border-slate-200 dark:border-zinc-800 overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse whitespace-nowrap">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-zinc-800 text-slate-500 dark:text-zinc-400">
                    <th className="py-2 pr-3 font-medium">Student</th>
                    <th className="py-2 pr-3 font-medium">Student No.</th>
                    <th className="py-2 pr-3 font-medium">Score</th>
                    <th className="py-2 pr-3 font-medium">Accuracy</th>
                    <th className="py-2 pr-3 font-medium">Points</th>
                    <th className="py-2 font-medium">Submitted</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-zinc-800 tabular-nums">
                  {resultsData.results.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2.5 pr-3 font-medium">{r.full_name}</td>
                      <td className="py-2.5 pr-3 font-mono">{formatStudentNumberLabel(r.student_number)}</td>
                      <td className="py-2.5 pr-3">{r.score} / {r.max_score}</td>
                      <td className="py-2.5 pr-3 font-semibold text-blue-600 dark:text-blue-400">{r.percentage}%</td>
                      <td className="py-2.5 pr-3">+{r.points_awarded} pts</td>
                      <td className="py-2.5 text-slate-500">{formatShortDate(r.submitted_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 1: AVAILABLE QUIZZES */}
      {tab === 'available' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={subjectFilter}
              onChange={(e) => {
                setSubjectFilter(e.target.value);
                setTopicFilter('all');
              }}
              className="px-3.5 py-2 text-xs rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)]"
            >
              <option value="all">All Subjects</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.board} {s.code})
                </option>
              ))}
            </select>

            <select
              value={topicFilter}
              onChange={(e) => setTopicFilter(e.target.value)}
              className="px-3.5 py-2 text-xs rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)]"
            >
              <option value="all">All Topics</option>
              {availableTopics.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          {filteredQuizzes.length === 0 ? (
            <div className="sfis-seasonal-surface p-8 rounded-2xl border text-center text-xs text-[var(--text-secondary)]">
              No Pop Quizzes match the selected filters.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredQuizzes.map((q) => (
                <div
                  key={q.id}
                  className="sfis-seasonal-surface rounded-2xl border p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                      <span className="font-medium text-[var(--text-link)]">
                        {q.subject_name} · {q.topic}
                      </span>
                      <span className="capitalize">
                        {q.status === 'scheduled' && q.scheduled_at
                          ? `Scheduled: ${formatShortDate(q.scheduled_at)}`
                          : q.status}
                      </span>
                    </div>
                    <h2 className="font-display text-base font-semibold">{q.title}</h2>
                    {q.description && (
                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                        {q.description}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-[var(--text-secondary)] tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <HelpCircle className="w-3.5 h-3.5" />
                        {q.questionCount} questions ({q.totalMarks} marks)
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" />
                        {q.duration_minutes} min
                      </span>
                      <span className="inline-flex items-center gap-1 text-[var(--text-link)] font-medium">
                        <Trophy className="w-3.5 h-3.5" />
                        Up to +{q.points_reward} pts
                      </span>
                    </div>
                    {q.myBestPercentage !== null && (
                      <div className="text-xs text-[var(--text-main)] tabular-nums pt-1">
                        Personal Best: <span className="font-semibold">{q.myBestPercentage}%</span> · Attempts:{' '}
                        {q.myAttemptCount} (Points claimed on first completion)
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--border-color)]">
                    <button
                      type="button"
                      disabled={!q.isOpenNow && !isAdminRole(user.role)}
                      onClick={() => startQuiz(q.id)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-50 text-[var(--btn-primary-text)] text-xs font-medium"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>
                        {q.myAttemptCount > 0 ? 'Retake Practice Quiz' : 'Start Timed Quiz'}
                      </span>
                    </button>

                    {isAdminRole(user.role) && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => viewStudentResults(q.id)}
                          title="View student results"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--border-color)] text-xs hover:bg-[var(--bg-secondary)]"
                        >
                          <BarChart3 className="w-3.5 h-3.5" />
                          <span>Results</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditQuiz(q.id)}
                          title="Edit quiz"
                          className="p-1.5 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-secondary)]"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteQuiz(q)}
                          title="Archive quiz"
                          className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: PERSONAL QUIZ HISTORY & PROGRESS */}
      {tab === 'history' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {[
              { label: 'Total Attempts', value: historySummary.totalAttempts },
              { label: 'Unique Quizzes Done', value: historySummary.uniqueQuizzesCompleted },
              { label: 'Average Score', value: `${historySummary.averagePercentage}%` },
              { label: 'Highest Score', value: `${historySummary.bestPercentage}%` },
            ].map((stat) => (
              <div
                key={stat.label}
                className="sfis-seasonal-surface rounded-2xl border p-5"
              >
                <div className="text-xs text-[var(--text-secondary)]">{stat.label}</div>
                <div className="font-display text-2xl font-bold mt-1 tabular-nums text-[var(--text-heading)]">{stat.value}</div>
              </div>
            ))}
          </div>

          <div className="sfis-seasonal-surface rounded-2xl border p-6">
            <h2 className="font-display text-base font-semibold mb-4">Attempt Log</h2>
            {history.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)]">
                You have not completed any Pop Quizzes yet. Start a timed quiz from Available Quizzes!
              </p>
            ) : (
              <div className="divide-y divide-[var(--border-color)]">
                {history.map((h) => (
                  <div key={h.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-medium">{h.quiz_title}</div>
                      <div className="text-xs text-[var(--text-secondary)] mt-0.5">
                        {h.subject_name} · {h.topic} · {formatShortDate(h.submitted_at)}
                      </div>
                    </div>
                    <div className="text-right tabular-nums">
                      <div className="text-sm font-semibold text-[var(--text-link)]">
                        {h.score} / {h.max_score} ({h.percentage}%)
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        {h.points_awarded > 0 ? `+${h.points_awarded} pts awarded` : 'Practice retake'}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: ADMIN QUIZ BUILDER */}
      {tab === 'builder' && isAdminRole(user.role) && (
        <form
          onSubmit={saveQuiz}
          className="sfis-seasonal-surface rounded-2xl border p-6 space-y-6"
        >
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-zinc-800 pb-4">
            <h2 className="font-display text-lg font-semibold">
              {editingQuizId ? 'Edit Pop Quiz' : 'Create New Pop Quiz'}
            </h2>
            <button
              type="button"
              onClick={() => {
                resetBuilder();
                setTab('available');
              }}
              className="text-xs text-slate-500 hover:underline"
            >
              Cancel
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Subject *</label>
              <select
                value={qSubjectId}
                onChange={(e) => setQSubjectId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.board})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Topic *</label>
              <input
                type="text"
                required
                value={qTopic}
                onChange={(e) => setQTopic(e.target.value)}
                placeholder="e.g., Stoichiometry & Empirical Formula"
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Quiz Title *</label>
              <input
                type="text"
                required
                value={qTitle}
                onChange={(e) => setQTitle(e.target.value)}
                placeholder="e.g., Unit 3 Quick Check"
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Duration (Minutes)</label>
              <input
                type="number"
                min={1}
                max={180}
                value={qDuration}
                onChange={(e) => setQDuration(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm tabular-nums rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Leaderboard Points Reward</label>
              <input
                type="number"
                min={5}
                max={200}
                value={qReward}
                onChange={(e) => setQReward(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm tabular-nums rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Publish Status</label>
              <select
                value={qStatus}
                onChange={(e) => setQStatus(e.target.value as typeof qStatus)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              >
                <option value="published">Published (Open Now)</option>
                <option value="scheduled">Scheduled (Future Start)</option>
                <option value="draft">Draft (Admin Only)</option>
              </select>
            </div>
          </div>

          {qStatus === 'scheduled' && (
            <div>
              <label className="block text-xs font-medium mb-1">Scheduled Start Date & Time</label>
              <input
                type="datetime-local"
                required
                value={qScheduledAt}
                onChange={(e) => setQScheduledAt(e.target.value)}
                className="px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium mb-1">Instructions / Description</label>
            <textarea
              rows={2}
              value={qDesc}
              onChange={(e) => setQDesc(e.target.value)}
              placeholder="Brief instructions for Year 10 students..."
              className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
            />
          </div>

          {/* Questions Builder */}
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold">
                Questions ({qQuestions.length})
              </h3>
              <div className="flex flex-wrap gap-2">
                {(['mcq', 'true_false', 'short_answer'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setQQuestions((prev) => [...prev, createBlankQuestion(t)])}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-zinc-800"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>
                      {t === 'mcq' ? 'Add MCQ' : t === 'true_false' ? 'Add True/False' : 'Add Short Answer'}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {qQuestions.map((q, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/60 p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                    Question {idx + 1} ·{' '}
                    {q.question_type === 'mcq'
                      ? 'Multiple Choice'
                      : q.question_type === 'true_false'
                        ? 'True / False'
                        : 'Short Answer'}
                  </span>
                  <div className="flex items-center gap-2">
                    <label className="text-[11px] text-slate-500">Marks:</label>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={q.marks}
                      onChange={(e) =>
                        setQQuestions((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, marks: Number(e.target.value) } : item))
                        )
                      }
                      className="w-14 px-2 py-1 text-xs rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 tabular-nums"
                    />
                    {qQuestions.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setQQuestions((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-1 text-red-600 hover:bg-red-50 rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <input
                  type="text"
                  required
                  value={q.prompt}
                  onChange={(e) =>
                    setQQuestions((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, prompt: e.target.value } : item))
                    )
                  }
                  placeholder="Question prompt..."
                  className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                />

                {q.question_type === 'mcq' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {q.options.map((opt, optIdx) => (
                      <div key={optIdx} className="flex items-center gap-2">
                        <input
                          type="radio"
                          name={`correct-${idx}`}
                          checked={opt.trim() !== '' && q.correct_answer === opt}
                          onChange={() =>
                            setQQuestions((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, correct_answer: opt } : item))
                            )
                          }
                          title="Mark as correct option"
                        />
                        <input
                          type="text"
                          value={opt}
                          onChange={(e) => {
                            const val = e.target.value;
                            setQQuestions((prev) =>
                              prev.map((item, i) => {
                                if (i !== idx) return item;
                                const nextOpts = item.options.map((o, j) => (j === optIdx ? val : o));
                                const nextCorrect = item.correct_answer === opt ? val : item.correct_answer;
                                return { ...item, options: nextOpts, correct_answer: nextCorrect };
                              })
                            );
                          }}
                          placeholder={`Option ${optIdx + 1}`}
                          className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                        />
                      </div>
                    ))}
                  </div>
                )}

                {q.question_type === 'true_false' && (
                  <div className="flex items-center gap-4 text-xs">
                    <span className="font-medium">Correct Answer:</span>
                    {['True', 'False'].map((tf) => (
                      <label key={tf} className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name={`tf-${idx}`}
                          checked={q.correct_answer === tf}
                          onChange={() =>
                            setQQuestions((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, correct_answer: tf } : item))
                            )
                          }
                        />
                        <span>{tf}</span>
                      </label>
                    ))}
                  </div>
                )}

                {q.question_type === 'short_answer' && (
                  <input
                    type="text"
                    required
                    value={q.correct_answer}
                    onChange={(e) =>
                      setQQuestions((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, correct_answer: e.target.value } : item))
                      )
                    }
                    placeholder="Accepted exact answer (separate variants with | e.g. 0.2|0.20)"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                  />
                )}

                <input
                  type="text"
                  value={q.explanation}
                  onChange={(e) =>
                    setQQuestions((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, explanation: e.target.value } : item))
                    )
                  }
                  placeholder="Explanation shown after submission (optional)"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                />
              </div>
            ))}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              className="px-6 py-2.5 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold"
            >
              {editingQuizId ? 'Update Pop Quiz' : 'Save & Publish Pop Quiz'}
            </button>
          </div>
        </form>
      )}

      <ConfirmActionModal
        open={Boolean(confirmDeleteQuiz)}
        title="Archive Pop Quiz?"
        description={`"${confirmDeleteQuiz?.title || ''}" and student attempt history will be archived safely and can be restored from Admin Recovery.`}
        confirmLabel="Archive Quiz"
        loading={deleting}
        onConfirm={confirmDeleteQuizAction}
        onCancel={() => !deleting && setConfirmDeleteQuiz(null)}
      />
    </div>
  );
};
