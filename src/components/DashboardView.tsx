import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Award,
  BookOpen,
  Cake,
  Calendar,
  CheckCircle2,
  Clock,
  FileText,
  HelpCircle,
  Megaphone,
  Settings2,
  Sparkles,
  Trophy,
  User,
  Users,
} from 'lucide-react';
import { apiRequest, formatCountdown, formatMonthDay } from '../lib/api';
import { saveClassSettingsToFirestore, saveHomeworkSubmissionToFirestore } from '../lib/cloudPersistence';
import { formatRoleLabel, formatStudentNumberText, isAdminRole } from '../lib/phone';
import type { DashboardPayload, FinalExamConfig, GlobalThemeMode, NavPage, UserProfile } from '../types';
import { SeasonalSectionCornerAccents, SeasonalSectionDivider } from './FestiveDecorations';
import { SchoolCrest } from './SchoolLogo';
import { StudentNumberManager } from './StudentNumberManager';

interface DashboardViewProps {
  user: UserProfile;
  globalTheme?: GlobalThemeMode;
  onNavigate: (page: NavPage, contextId?: string) => void;
  refreshKey?: number;
}

function toDatetimeLocalValue(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getExamCountdownParts(targetIso: string, nowMs: number) {
  if (!targetIso) return { configured: false, reachedZero: false, days: 0, hours: 0, minutes: 0, seconds: 0 };
  const targetMs = new Date(targetIso).getTime();
  if (Number.isNaN(targetMs)) return { configured: false, reachedZero: false, days: 0, hours: 0, minutes: 0, seconds: 0 };
  const diff = targetMs - nowMs;
  if (diff <= 0) {
    return { configured: true, reachedZero: true, days: 0, hours: 0, minutes: 0, seconds: 0 };
  }
  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  return { configured: true, reachedZero: false, days, hours, minutes, seconds };
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  user,
  globalTheme = 'classic',
  onNavigate,
  refreshKey = 0,
}) => {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Admin Final Exam Countdown configuration state
  const [editingExamDate, setEditingExamDate] = useState(false);
  const [examDateLocal, setExamDateLocal] = useState('');
  const [examLabel, setExamLabel] = useState('');
  const [examZeroMsg, setExamZeroMsg] = useState('');
  const [savingExamDate, setSavingExamDate] = useState(false);

  async function loadDashboard() {
    try {
      const res = await apiRequest<DashboardPayload>('/api/dashboard');
      setData(res);
      setExamDateLocal(toDatetimeLocalValue(res.finalExamConfig?.final_exam_target_iso || ''));
      setExamLabel(res.finalExamConfig?.final_exam_label || 'Final IGCSE May/June 2027 Examinations');
      setExamZeroMsg(
        res.finalExamConfig?.final_exam_zero_message ||
          'The May/June 2027 IGCSE Examination session has officially begun! Stay calm and give your best, Year 10!'
      );
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadDashboard();
  }, [refreshKey]);

  // Live 1-second tick for Final Exam Countdown and Homework timers
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  async function toggleHomeworkComplete(hwId: string, e: React.MouseEvent) {
    e.stopPropagation();
    try {
      const res = await apiRequest<{ completed: boolean }>(`/api/homework/${hwId}/toggle-complete`, {
        method: 'POST',
      });
      await saveHomeworkSubmissionToFirestore(hwId, Boolean(res.completed));
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update homework completion status.');
    }
  }

  async function saveFinalExamCountdown(e: React.FormEvent) {
    e.preventDefault();
    setSavingExamDate(true);
    try {
      const isoPayload = examDateLocal ? new Date(examDateLocal).toISOString() : '';
      const updated = await apiRequest<FinalExamConfig>('/api/class-settings', {
        method: 'PATCH',
        body: JSON.stringify({
          final_exam_target_iso: isoPayload,
          final_exam_label: examLabel,
          final_exam_zero_message: examZeroMsg,
        }),
      });
      await saveClassSettingsToFirestore(updated);
      setData((prev) => (prev ? { ...prev, finalExamConfig: updated } : prev));
      setEditingExamDate(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update exam date');
    } finally {
      setSavingExamDate(false);
    }
  }

  async function clearFinalExamDate() {
    setSavingExamDate(true);
    try {
      const updated = await apiRequest<FinalExamConfig>('/api/class-settings', {
        method: 'PATCH',
        body: JSON.stringify({ final_exam_target_iso: '' }),
      });
      await saveClassSettingsToFirestore(updated);
      setData((prev) => (prev ? { ...prev, finalExamConfig: updated } : prev));
      setExamDateLocal('');
      setEditingExamDate(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not clear exam date');
    } finally {
      setSavingExamDate(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-64 rounded-2xl bg-[var(--bg-secondary)]" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="h-44 rounded-2xl bg-[var(--bg-secondary)]" />
          <div className="h-44 rounded-2xl bg-[var(--bg-secondary)]" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-6 rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
        {error || 'Dashboard could not be loaded.'}
      </div>
    );
  }

  const totalHw = data.homework.length;
  const completedHw = data.homework.filter((h) => h.completed).length;
  const progressPct = totalHw > 0 ? Math.round((completedHw / totalHw) * 100) : 0;
  const activeHomework = data.homework.filter((h) => !h.completed).slice(0, 4);
  const examCountdown = getExamCountdownParts(data.finalExamConfig?.final_exam_target_iso || '', nowMs);

  return (
    <div className="space-y-6">
      {/* Birthday Celebration Banner when today is a classmate's birthday */}
      {data.todayBirthdays.length > 0 && (
        <div
          onClick={() => onNavigate('birthdays')}
          className="cursor-pointer rounded-2xl bg-[var(--hero-from)] border border-[#D4AF37]/45 text-white p-5 flex flex-wrap items-center justify-between gap-4 hover:opacity-95 transition-all"
        >
          <div className="flex items-center gap-4">
            <div className="w-11 h-11 rounded-xl bg-[#D4AF37]/20 border border-[#D4AF37]/40 flex items-center justify-center shrink-0">
              <Cake className="w-6 h-6 text-[#F3D37A]" />
            </div>
            <div>
              <p className="text-xs font-semibold text-[#F3D37A]">Birthday Celebration Today</p>
              <h2 className="font-display text-lg font-semibold text-white">
                Happy Birthday to {data.todayBirthdays.map((b) => b.full_name).join(', ')}!
              </h2>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold bg-[#D4AF37] text-[#101C32] px-3.5 py-2 rounded-lg whitespace-nowrap">
            Send Birthday Wishes <ArrowRight className="w-3.5 h-3.5" />
          </span>
        </div>
      )}

      {/* UNIFIED SCHOOL LIBRARY HERO + FINAL IGCSE EXAM COUNTDOWN */}
      <section className="relative rounded-2xl bg-[var(--hero-to)] border border-[#D4AF37]/35 text-white overflow-hidden shadow-lg">
        <img
          src="/src/assets/images/sfis_library_hero_1796550061816.jpg"
          alt="Saint Fatima International School modern library"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover object-center"
        />
        <div
          className="absolute inset-0 opacity-90"
          style={{
            backgroundImage: 'linear-gradient(105deg, var(--hero-from), var(--hero-via), var(--hero-to))',
          }}
        />
        <SeasonalSectionCornerAccents activeTheme={globalTheme} />

        <div className="relative z-10 p-6 sm:p-8 space-y-6">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 xl:gap-8 items-center">
            {/* Left Zone: School Branding + Personalized Welcome */}
            <div className="xl:col-span-7 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-4">
                  <SchoolCrest size="lg" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                      <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white leading-none">
                        YEAR 10
                      </h1>
                      <span className="font-display text-base sm:text-lg font-semibold text-[#F3D37A] tracking-wide">
                        CLASS 10 D
                      </span>
                    </div>
                    <div className="text-xs font-semibold tracking-[0.14em] text-white/95 mt-1.5">
                      SAINT FATIMA INTERNATIONAL SCHOOL
                    </div>
                    <div className="text-[11px] font-medium tracking-[0.12em] text-[#E5C158] mt-0.5">
                      IGCSE MAY/JUNE 2027 · EGYPT
                    </div>
                  </div>
                </div>

                <div className="text-xs text-slate-300 tabular-nums text-left sm:text-right">
                  <div className="font-semibold text-white">
                    {data.cairoDayName} · {data.cairoDate}
                  </div>
                  <div className="text-[11px] text-[#F3D37A]/90">Cairo Time · 2026/2027 Session</div>
                </div>
              </div>

              <div className="h-px bg-gradient-to-r from-[#D4AF37]/50 via-white/15 to-transparent" />

              {/* Personalized Welcome Row */}
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div
                  onClick={() => onNavigate('profile')}
                  className="flex items-center gap-3.5 min-w-0 cursor-pointer group"
                >
                  <img
                    src={user.avatar_url || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
                    alt={user.full_name}
                    referrerPolicy="no-referrer"
                    className="w-14 h-14 rounded-xl object-cover border-2 border-[#D4AF37]/60 shrink-0"
                  />
                  <div className="min-w-0">
                    <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white truncate group-hover:text-[#F3D37A] transition-colors">
                      Welcome back, {user.full_name}
                    </h2>
                    <p className="text-xs text-slate-300 mt-0.5 tabular-nums truncate">
                      {formatStudentNumberText(user.student_number)} ·{' '}
                      {isAdminRole(user.role) ? formatRoleLabel(user.role) : 'Class 10 D Student'}
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => onNavigate('quizzes')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#D4AF37] hover:bg-[#E5C158] text-[#07132B] text-xs font-semibold whitespace-nowrap transition-colors"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  <span>Pop Quizzes ({data.availableQuizCount})</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('ai-assistant')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-medium whitespace-nowrap transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Gemini AI Tutor</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('profile')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/18 text-white border border-white/20 text-xs font-medium whitespace-nowrap transition-colors"
                >
                  <User className="w-3.5 h-3.5" />
                  <span>My Profile</span>
                </button>
              </div>
            </div>

            {/* Right Zone: Final IGCSE Exam Countdown Card */}
            <div className="xl:col-span-5">
              <div className="rounded-xl bg-[#07132B]/82 backdrop-blur-md border border-[#D4AF37]/40 p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-semibold tracking-[0.12em] text-[#F3D37A]">
                      FINAL IGCSE EXAM COUNTDOWN
                    </p>
                    <h3 className="font-display text-base sm:text-lg font-bold text-white mt-0.5 leading-snug">
                      {data.finalExamConfig?.final_exam_label || 'Final IGCSE May/June 2027 Examinations'}
                    </h3>
                  </div>
                  {isAdminRole(user.role) && (
                    <button
                      type="button"
                      onClick={() => setEditingExamDate((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D4AF37]/45 hover:bg-white/10 text-[11px] font-medium text-[#F3D37A] whitespace-nowrap shrink-0"
                    >
                      <Settings2 className="w-3.5 h-3.5" />
                      <span>{editingExamDate ? 'Close' : 'Configure Target Date'}</span>
                    </button>
                  )}
                </div>

                {!examCountdown.configured ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-4 gap-1.5 sm:gap-2 text-center">
                      {['Days', 'Hours', 'Minutes', 'Seconds'].map((unit) => (
                        <div
                          key={unit}
                          className="py-2.5 sm:py-3 px-1 sm:px-1.5 rounded-xl bg-[#0B1B3A]/90 border border-[#D4AF37]/25"
                        >
                          <div className="font-mono text-lg sm:text-2xl font-bold tabular-nums text-[#F3D37A]/80">
                            --
                          </div>
                          <div className="text-[9px] sm:text-[10px] text-slate-300 mt-0.5 truncate">{unit}</div>
                        </div>
                      ))}
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      Examination countdown date not yet configured. Your Class Administrator will enter the official May/June 2027 IGCSE start date once published.
                    </p>
                  </div>
                ) : examCountdown.reachedZero ? (
                  <div className="rounded-xl border border-red-400/50 bg-red-950/50 p-4 text-center space-y-1.5">
                    <div className="font-display text-base font-bold text-red-100">
                      {data.finalExamConfig.final_exam_zero_message}
                    </div>
                    <p className="text-xs text-red-200/80 tabular-nums">
                      Target reached: {new Date(data.finalExamConfig.final_exam_target_iso).toLocaleString()}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-4 gap-1.5 sm:gap-2 text-center">
                      {[
                        { label: 'Days', value: examCountdown.days },
                        { label: 'Hours', value: examCountdown.hours },
                        { label: 'Minutes', value: examCountdown.minutes },
                        { label: 'Seconds', value: examCountdown.seconds },
                      ].map((block) => (
                        <div
                          key={block.label}
                          className="rounded-xl bg-[#0B1B3A]/95 border border-[#D4AF37]/35 py-2.5 sm:py-3 px-1 sm:px-1.5"
                        >
                          <div className="font-mono text-lg sm:text-2xl md:text-3xl font-bold tracking-tight text-white tabular-nums">
                            {String(block.value).padStart(2, '0')}
                          </div>
                          <div className="text-[9px] sm:text-[10px] font-semibold tracking-wider text-[#F3D37A] mt-0.5 truncate">
                            {block.label}
                          </div>
                        </div>
                      ))}
                    </div>
                    <p className="text-[11px] text-slate-300 tabular-nums">
                      Target Start: {new Date(data.finalExamConfig.final_exam_target_iso).toLocaleString()}
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {editingExamDate && isAdminRole(user.role) && (
            <form
              onSubmit={saveFinalExamCountdown}
              className="rounded-xl border border-[#D4AF37]/40 bg-[#07132B]/90 backdrop-blur-md p-4 sm:p-5 space-y-3"
            >
              <div className="text-xs font-semibold text-[#F3D37A]">
                Class Administrator — Set Official May/June 2027 IGCSE Exam Start Date & Time
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-300 mb-1">
                    Target Examination Date & Time
                  </label>
                  <input
                    type="datetime-local"
                    value={examDateLocal}
                    onChange={(e) => setExamDateLocal(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-white/20 bg-[#0B1B3A] text-white tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-300 mb-1">Countdown Heading</label>
                  <input
                    type="text"
                    value={examLabel}
                    onChange={(e) => setExamLabel(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-white/20 bg-[#0B1B3A] text-white"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-slate-300 mb-1">
                  Message Displayed When Countdown Reaches Zero
                </label>
                <input
                  type="text"
                  value={examZeroMsg}
                  onChange={(e) => setExamZeroMsg(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-white/20 bg-[#0B1B3A] text-white"
                />
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                {data.finalExamConfig?.final_exam_target_iso && (
                  <button
                    type="button"
                    disabled={savingExamDate}
                    onClick={clearFinalExamDate}
                    className="px-3 py-1.5 rounded-lg border border-white/20 text-xs text-slate-200 hover:bg-white/10"
                  >
                    Clear Target Date
                  </button>
                )}
                <button
                  type="submit"
                  disabled={savingExamDate}
                  className="px-4 py-1.5 rounded-lg bg-[#D4AF37] hover:bg-[#E5C158] text-[#07132B] text-xs font-semibold"
                >
                  {savingExamDate ? 'Saving...' : 'Save Exam Countdown'}
                </button>
              </div>
            </form>
          )}
        </div>
      </section>

      {/* Admin Dashboard: Student Number Management */}
      {isAdminRole(user.role) && <StudentNumberManager onUpdated={() => void loadDashboard()} />}

      <SeasonalSectionDivider
        activeTheme={globalTheme}
        label={
          globalTheme === 'ramadan'
            ? 'Ramadan Mubarak · Study Hub'
            : globalTheme === 'christmas'
              ? 'Season’s Greetings · Study Hub'
              : globalTheme === 'birthday'
                ? 'Birthday Celebration · Study Hub'
                : undefined
        }
      />

      {/* Key Metrics Strip: Homework Progress + Points & Class Rank + Available Pop Quizzes */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div
          onClick={() => onNavigate('homework')}
          className="cursor-pointer rounded-2xl sfis-seasonal-surface border p-6 flex flex-col justify-between hover:border-[var(--accent-primary)] transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              Homework Progress
            </span>
            <CheckCircle2 className="w-4 h-4 text-[var(--text-link)]" />
          </div>
          <div className="my-3">
            <div className="flex items-baseline justify-between">
              <span className="font-display text-3xl font-bold tabular-nums text-[var(--text-heading)]">{progressPct}%</span>
              <span className="text-xs text-[var(--text-secondary)] tabular-nums">
                {completedHw} / {totalHw} done
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-[var(--bg-secondary)] mt-3 overflow-hidden">
              <div
                className="h-full bg-[var(--accent-primary)] rounded-full transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
          <p className="text-xs text-[var(--text-link)] font-medium">
            Open homework tracker →
          </p>
        </div>

        <div
          onClick={() => onNavigate('leaderboard')}
          className="cursor-pointer rounded-2xl sfis-seasonal-surface border p-6 flex flex-col justify-between hover:border-[var(--accent-primary)] transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              Points & Class Rank
            </span>
            <Trophy className="w-4 h-4 text-[var(--text-link)]" />
          </div>
          <div className="my-3">
            <div className="flex items-baseline justify-between">
              <span className="font-display text-3xl font-bold tabular-nums text-[var(--text-heading)]">{data.myPoints}</span>
              <span className="text-xs font-mono font-semibold text-[var(--text-link)] tabular-nums">
                Rank #{data.myRank}
              </span>
            </div>
            <p className="text-xs text-[var(--text-secondary)] mt-2 tabular-nums">
              {data.myBadgesCount} achievement {data.myBadgesCount === 1 ? 'badge' : 'badges'} unlocked
            </p>
          </div>
          <p className="text-xs text-[var(--text-link)] font-medium">
            Leaderboard & Badges →
          </p>
        </div>

        <div
          onClick={() => onNavigate('quizzes')}
          className="cursor-pointer rounded-2xl sfis-seasonal-surface border p-6 flex flex-col justify-between hover:border-[var(--accent-primary)] transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              Pop Quizzes Ready
            </span>
            <HelpCircle className="w-4 h-4 text-[var(--accent-secondary)] dark:text-[#F4D77B]" />
          </div>
          <div className="my-3">
            <div className="flex items-baseline justify-between">
              <span className="font-display text-3xl font-bold tabular-nums text-[var(--text-heading)]">
                {data.availableQuizCount}
              </span>
              <span className="text-xs font-medium text-[var(--text-secondary)]">
                Active Assessments
              </span>
            </div>
            <p className="text-xs text-[var(--text-secondary)] mt-2">
              Timed MCQ, true/false & short-answer practice
            </p>
          </div>
          <p className="text-xs text-[var(--text-link)] font-medium">
            Start a Pop Quiz →
          </p>
        </div>
      </div>

      {/* 8. Quick Access to All 7 Subjects */}
      <div className="rounded-2xl sfis-seasonal-surface border p-5">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="font-display text-base font-semibold text-[var(--text-section)]">Subjects & Examination Boards</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Click any subject to open lessons, worksheets, and past papers
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('subjects')}
            className="text-xs font-medium text-[var(--text-link)] hover:underline whitespace-nowrap"
          >
            Full Library →
          </button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
          {data.subjects.map((subj) => (
            <button
              key={subj.id}
              type="button"
              onClick={() => onNavigate('subjects', subj.id)}
              className="text-left p-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] hover:border-[var(--accent-primary)] transition-colors"
            >
              <div
                className="w-2.5 h-2.5 rounded-sm mb-2.5"
                style={{ backgroundColor: subj.accent_color }}
              />
              <div className="font-display text-sm font-semibold text-[var(--text-main)] truncate">{subj.name}</div>
              <div className="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">
                {subj.board} · {subj.code}
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Main Widget Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* 3 & 4. Upcoming Homework & Live Countdown Timers */}
        <div
          onClick={() => onNavigate('homework')}
          className="lg:col-span-7 cursor-pointer rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] p-6 hover:border-[var(--accent-primary)] transition-colors"
        >
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2.5">
              <Clock className="w-4 h-4 text-red-600 dark:text-red-400" />
              <h2 className="font-display text-base font-semibold text-[var(--text-section)]">
                Upcoming Homework & Live Countdowns
              </h2>
            </div>
            <span className="text-xs font-medium text-[var(--text-link)]">Open Homework →</span>
          </div>

          {activeHomework.length === 0 ? (
            <div className="py-8 text-center text-sm text-[var(--text-secondary)]">
              All published homework assignments are completed!
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-color)]">
              {activeHomework.map((hw) => {
                const cd = formatCountdown(hw.deadline_date, hw.deadline_time, nowMs);
                return (
                  <div key={hw.id} className="py-3.5 first:pt-0 last:pb-0 flex items-center justify-between gap-4">
                    <div className="flex items-start gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={(e) => toggleHomeworkComplete(hw.id, e)}
                        title="Mark as completed (+20 pts)"
                        className="mt-0.5 w-5 h-5 rounded-md border border-[var(--border-color)] hover:border-[var(--accent-primary)] flex items-center justify-center shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[var(--text-main)] truncate">{hw.title}</div>
                        <div className="text-xs text-[var(--text-secondary)] mt-0.5">
                          {hw.subject_name} · Due {hw.deadline_date} at {hw.deadline_time}
                        </div>
                      </div>
                    </div>
                    <div
                      className={`text-right shrink-0 font-mono text-xs font-semibold tabular-nums ${
                        cd.overdue || cd.urgent
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-[var(--text-link)]'
                      }`}
                    >
                      {cd.label}
                      <div className="text-[11px] font-sans font-normal text-[var(--text-secondary)]">
                        {hw.status}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 2. Today's Timetable */}
        <div
          onClick={() => onNavigate('timetable')}
          className="lg:col-span-5 cursor-pointer rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] p-6 hover:border-[var(--accent-primary)] transition-colors"
        >
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2.5">
              <Calendar className="w-4 h-4 text-[var(--text-link)]" />
              <h2 className="font-display text-base font-semibold text-[var(--text-section)]">
                {data.timetableDayShown} Timetable
              </h2>
            </div>
            <span className="text-xs font-medium text-[var(--text-link)]">Weekly Grid →</span>
          </div>

          <div className="space-y-2.5">
            {data.todayTimetable.map((slot) => (
              <div
                key={slot.id}
                className="flex items-center justify-between gap-3 py-2 border-b border-[var(--border-color)] last:border-0"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[var(--text-main)] truncate">{slot.label}</div>
                  <div className="text-xs text-[var(--text-secondary)] truncate">
                    {slot.room}{slot.teacher_name ? ` · ${slot.teacher_name}` : ''}
                  </div>
                </div>
                <span className="font-mono text-xs text-[var(--text-main)] tabular-nums shrink-0">
                  {slot.start_time}–{slot.end_time}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* 5. Upcoming Exams & Tests */}
        <div
          onClick={() => onNavigate('exams')}
          className="lg:col-span-6 cursor-pointer rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] p-6 hover:border-[var(--accent-primary)] transition-colors"
        >
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2.5">
              <Award className="w-4 h-4 text-red-600 dark:text-red-400" />
              <h2 className="font-display text-base font-semibold text-[var(--text-section)]">Upcoming Exams & Tests</h2>
            </div>
            <span className="text-xs font-medium text-[var(--text-link)]">Exam Schedule →</span>
          </div>
          <div className="space-y-3">
            {data.upcomingExams.map((ex) => (
              <div
                key={ex.id}
                className="flex items-start justify-between gap-3 py-2 border-b border-[var(--border-color)] last:border-0"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[var(--text-main)] truncate">{ex.title}</div>
                  <div className="text-xs text-[var(--text-secondary)] mt-0.5">
                    {ex.subject_name} ({ex.board_paper_code || ex.board}) · {ex.room}
                  </div>
                </div>
                <div className="text-right shrink-0 text-xs font-mono tabular-nums">
                  <div className="font-semibold text-red-600 dark:text-red-400">{ex.exam_date}</div>
                  <div className="text-[var(--text-secondary)]">{ex.start_time} · {ex.duration_minutes}m</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* 6. Latest Class Announcements */}
        <div
          onClick={() => onNavigate('announcements')}
          className="lg:col-span-6 cursor-pointer rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] p-6 hover:border-[var(--accent-primary)] transition-colors"
        >
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2.5">
              <Megaphone className="w-4 h-4 text-[var(--text-link)]" />
              <h2 className="font-display text-base font-semibold text-[var(--text-section)]">Latest Class Announcements</h2>
            </div>
            <span className="text-xs font-medium text-[var(--text-link)]">All Notices →</span>
          </div>
          <div className="space-y-3">
            {data.announcements.map((a) => (
              <div key={a.id} className="py-2 border-b border-[var(--border-color)] last:border-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-[var(--text-main)] truncate">{a.title}</span>
                  <span className="text-[11px] text-[var(--text-secondary)] capitalize shrink-0">
                    {a.category.replace('_', ' ')}
                  </span>
                </div>
                <p className="text-xs text-[var(--text-secondary)] line-clamp-2 mt-1">{a.content}</p>
              </div>
            ))}
          </div>
        </div>

        {/* 9. Recently Uploaded Lesson Materials */}
        <div
          onClick={() => onNavigate('subjects')}
          className="lg:col-span-5 cursor-pointer rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] p-6 hover:border-[var(--accent-primary)] transition-colors"
        >
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2.5">
              <FileText className="w-4 h-4 text-[var(--text-link)]" />
              <h2 className="font-display text-base font-semibold text-[var(--text-section)]">Recent Lesson Materials</h2>
            </div>
            <span className="text-xs font-medium text-[var(--text-link)]">Browse →</span>
          </div>
          <div className="space-y-3">
            {data.recentLessons.map((les) => (
              <div key={les.id} className="py-2 border-b border-[var(--border-color)] last:border-0">
                <div className="text-sm font-medium text-[var(--text-main)] truncate">{les.title}</div>
                <div className="text-xs text-[var(--text-secondary)] mt-0.5 truncate">
                  {les.subject_name} · {les.unit} · {les.topic}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* 10. Study Group Activity */}
        <div
          onClick={() => onNavigate('study-groups')}
          className="lg:col-span-4 cursor-pointer rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] p-6 hover:border-[var(--accent-primary)] transition-colors"
        >
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2.5">
              <Users className="w-4 h-4 text-purple-600 dark:text-purple-400" />
              <h2 className="font-display text-base font-semibold text-[var(--text-section)]">Study Group Activity</h2>
            </div>
            <span className="text-xs font-medium text-[var(--text-link)]">Open Chat →</span>
          </div>
          {data.groupActivity.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)] py-4">
              Join or create a study group to collaborate and share revision PDFs with classmates.
            </p>
          ) : (
            <div className="space-y-3">
              {data.groupActivity.map((act) => (
                <div key={act.id} className="py-2 border-b border-[var(--border-color)] last:border-0">
                  <div className="text-xs font-medium text-[var(--text-main)]">
                    {act.sender_name} · <span className="text-[var(--text-secondary)]">{act.group_name}</span>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] truncate mt-0.5">{act.content}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 7. Upcoming Birthdays */}
        <div
          onClick={() => onNavigate('birthdays')}
          className="lg:col-span-3 cursor-pointer rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] p-6 hover:border-[var(--accent-primary)] transition-colors"
        >
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2.5">
              <Cake className="w-4 h-4 text-[var(--text-link)]" />
              <h2 className="font-display text-base font-semibold text-[var(--text-section)]">Upcoming Birthdays</h2>
            </div>
            <BookOpen className="w-4 h-4 text-[var(--text-secondary)]" />
          </div>
          {data.upcomingBirthdays.length === 0 && data.todayBirthdays.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">
              No visible classmate birthdays upcoming.
            </p>
          ) : (
            <div className="space-y-3">
              {[...data.todayBirthdays, ...data.upcomingBirthdays].slice(0, 4).map((b) => (
                <div key={b.id} className="flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <img
                      src={b.avatar_url || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
                      alt={b.full_name}
                      referrerPolicy="no-referrer"
                      className="w-8 h-8 rounded-lg object-cover shrink-0"
                    />
                    <span className="text-xs font-medium text-[var(--text-main)] truncate">{b.full_name}</span>
                  </div>
                  <span className="text-[11px] text-[var(--text-secondary)] whitespace-nowrap tabular-nums">
                    {b.is_birthday_today ? 'Today' : formatMonthDay(b.birthday_month_day)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
