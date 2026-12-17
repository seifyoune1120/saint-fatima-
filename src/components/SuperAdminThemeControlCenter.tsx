import React, { useEffect, useState } from 'react';
import {
  Cake,
  CheckCircle2,
  Crown,
  Moon,
  Palette,
  Sparkles,
  TreePine,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  applyGlobalThemeToDocument,
  getLocalCalendarDateString,
  getLocalCalendarYear,
  saveGlobalThemeConfigToFirestore,
} from '../lib/globalTheme';
import { isSuperAdminRole } from '../lib/phone';
import type {
  BirthdayCelebrationStatus,
  GlobalThemeConfig,
  GlobalThemeMode,
  UserProfile,
} from '../types';
import { BirthdayCelebrationModal } from './BirthdayCelebrationModal';

interface SuperAdminThemeControlCenterProps {
  user: UserProfile;
  globalTheme: GlobalThemeConfig;
  onGlobalThemeUpdated: (next: GlobalThemeConfig) => void;
}

interface BirthdaySystemSummary {
  localDate: string;
  totalStudents: number;
  studentsWithSavedDob: number;
  todayCelebrants: Array<{
    id: string;
    full_name: string;
    celebrated_this_year: boolean;
  }>;
}

export const SuperAdminThemeControlCenter: React.FC<SuperAdminThemeControlCenterProps> = ({
  user,
  globalTheme,
  onGlobalThemeUpdated,
}) => {
  // Strictly hidden from Regular Admins and Students
  if (!isSuperAdminRole(user.role)) {
    return null;
  }

  const [savingTheme, setSavingTheme] = useState<GlobalThemeMode | 'birthday' | null>(null);
  const [birthdayPanelOpen, setBirthdayPanelOpen] = useState(false);
  const [bdayEnabled, setBdayEnabled] = useState(globalTheme.birthday_system_enabled);
  const [bdayHeadline, setBdayHeadline] = useState(globalTheme.birthday_celebration_headline);
  const [bdayMessage, setBdayMessage] = useState(globalTheme.birthday_celebration_message);
  const [summary, setSummary] = useState<BirthdaySystemSummary | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setBdayEnabled(globalTheme.birthday_system_enabled);
    setBdayHeadline(globalTheme.birthday_celebration_headline);
    setBdayMessage(globalTheme.birthday_celebration_message);
  }, [globalTheme]);

  async function loadBirthdaySummary() {
    try {
      const localDate = getLocalCalendarDateString();
      const res = await apiRequest<BirthdaySystemSummary>(
        `/api/super-admin/birthday-system/summary?localDate=${encodeURIComponent(localDate)}`
      );
      setSummary(res);
    } catch {
      // ignore non-critical summary fetch error
    }
  }

  useEffect(() => {
    if (birthdayPanelOpen) {
      void loadBirthdaySummary();
    }
  }, [birthdayPanelOpen]);

  async function activateTheme(mode: GlobalThemeMode) {
    setError('');
    setFeedback('');
    setSavingTheme(mode);
    try {
      const updated = await apiRequest<GlobalThemeConfig>('/api/super-admin/global-theme', {
        method: 'PATCH',
        body: JSON.stringify({ active_theme: mode }),
      });
      await saveGlobalThemeConfigToFirestore(updated);
      applyGlobalThemeToDocument(updated.active_theme);
      onGlobalThemeUpdated(updated);
      const label =
        mode === 'classic'
          ? 'Classic Mode'
          : mode === 'christmas'
            ? 'Christmas Mode'
            : mode === 'ramadan'
              ? 'Ramadan Mode'
              : 'Birthday Mode';
      setFeedback(`Global website theme switched to ${label} for all students and login pages.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update Global Theme.');
    } finally {
      setSavingTheme(null);
    }
  }

  async function saveBirthdayConfig(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setFeedback('');
    setSavingTheme('birthday');
    try {
      const updated = await apiRequest<GlobalThemeConfig>('/api/super-admin/global-theme', {
        method: 'PATCH',
        body: JSON.stringify({
          birthday_system_enabled: bdayEnabled,
          birthday_celebration_headline: bdayHeadline.trim(),
          birthday_celebration_message: bdayMessage.trim(),
        }),
      });
      await saveGlobalThemeConfigToFirestore(updated);
      onGlobalThemeUpdated(updated);
      setFeedback(
        `Birthday Celebration System saved (${updated.birthday_system_enabled ? 'Automatic Celebration ON' : 'Paused'}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update Birthday Celebration System.');
    } finally {
      setSavingTheme(null);
    }
  }

  const previewCelebration: BirthdayCelebrationStatus = {
    shouldCelebrate: true,
    matchesToday: true,
    alreadyCelebratedThisYear: false,
    birthdaySystemEnabled: bdayEnabled,
    celebrationYear: getLocalCalendarYear(),
    localDate: getLocalCalendarDateString(),
    recipientName: user.full_name,
    ageTurning: null,
    headline: bdayHeadline || 'Happy Birthday from Class 10 D!',
    customMessage:
      bdayMessage ||
      'Wishing you an unforgettable birthday filled with joy, confidence, and a brilliant IGCSE year ahead!',
  };

  return (
    <section
      aria-label="Global Theme Control Center"
      className="bg-[var(--bg-card)] border border-[#D4AF37]/45 rounded-2xl p-6 space-y-5 shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-widest text-[var(--text-link)]">
            <Crown className="w-3.5 h-3.5 text-[#D4AF37]" />
            <span>Super Admin Exclusive · Global Control</span>
          </div>
          <h2 className="font-display text-lg font-bold text-[var(--text-heading)]">
            Global Theme Control Center
          </h2>
          <p className="text-xs text-[var(--text-secondary)] max-w-2xl">
            Switch the active visual theme across every page—including Login and Registration—or manage the automatic Birthday Celebration System for Class 10 D.
          </p>
        </div>

        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-main)]">
          <Sparkles className="w-3.5 h-3.5 text-[#D4AF37]" />
          <span>
            Active:{' '}
            {globalTheme.active_theme === 'classic'
              ? 'Classic Mode'
              : globalTheme.active_theme === 'christmas'
                ? 'Christmas Mode'
                : globalTheme.active_theme === 'birthday'
                  ? 'Birthday Mode'
                  : 'Ramadan Mode'}
          </span>
        </span>
      </div>

      {feedback && (
        <div className="p-3 rounded-xl bg-emerald-500/12 border border-emerald-500/35 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-xl bg-red-500/12 border border-red-500/35 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* EXACTLY FOUR CONTROL BUTTONS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {/* 1. Classic Mode */}
        <button
          type="button"
          onClick={() => void activateTheme('classic')}
          disabled={savingTheme !== null}
          className={`text-left p-4 rounded-2xl border transition-all flex flex-col justify-between gap-3 ${
            globalTheme.active_theme === 'classic'
              ? 'border-[#D4AF37] bg-[var(--bg-secondary)] ring-2 ring-[#D4AF37]/35 shadow-sm'
              : 'border-[var(--border-color)] bg-[var(--bg-main)]/55 hover:border-[#D4AF37]/60'
          }`}
        >
          <div className="flex items-center justify-between gap-2 w-full">
            <span className="w-10 h-10 rounded-xl bg-[#1F3123] text-[#F4D77B] flex items-center justify-center shrink-0">
              <Palette className="w-5 h-5" />
            </span>
            {globalTheme.active_theme === 'classic' && (
              <span className="px-2 py-0.5 rounded-md bg-[#1F3123] text-[#F4D77B] text-[10px] font-bold">
                ACTIVE
              </span>
            )}
          </div>
          <div>
            <div className="font-display text-sm font-bold text-[var(--text-main)]">
              {savingTheme === 'classic' ? 'Applying Classic...' : 'Classic Mode'}
            </div>
            <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-snug">
              Soft Sage Light Mode &amp; Gold / Forest Green / Dark Navy Dark Mode.
            </p>
          </div>
          <div className="flex items-center gap-1.5" aria-hidden="true">
            <span className="w-4 h-4 rounded-full bg-[#DCE5DC] border border-black/15" />
            <span className="w-4 h-4 rounded-full bg-[#1F3123] border border-white/20" />
            <span className="w-4 h-4 rounded-full bg-[#4169A1]" />
            <span className="w-4 h-4 rounded-full bg-[#D4AF37]" />
          </div>
        </button>

        {/* 2. Christmas Mode */}
        <button
          type="button"
          onClick={() => void activateTheme('christmas')}
          disabled={savingTheme !== null}
          className={`text-left p-4 rounded-2xl border transition-all flex flex-col justify-between gap-3 ${
            globalTheme.active_theme === 'christmas'
              ? 'border-[#C81E3A] bg-[var(--bg-secondary)] ring-2 ring-[#C81E3A]/35 shadow-sm'
              : 'border-[var(--border-color)] bg-[var(--bg-main)]/55 hover:border-[#C81E3A]/60'
          }`}
        >
          <div className="flex items-center justify-between gap-2 w-full">
            <span className="w-10 h-10 rounded-xl bg-[#9F1239] text-[#FEF3C7] flex items-center justify-center shrink-0">
              <TreePine className="w-5 h-5" />
            </span>
            {globalTheme.active_theme === 'christmas' && (
              <span className="px-2 py-0.5 rounded-md bg-[#9F1239] text-[#FEF3C7] text-[10px] font-bold">
                ACTIVE
              </span>
            )}
          </div>
          <div>
            <div className="font-display text-sm font-bold text-[var(--text-main)]">
              {savingTheme === 'christmas' ? 'Applying Christmas...' : 'Christmas Mode'}
            </div>
            <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-snug">
              Santa, Christmas trees, snowflakes, fairy lights &amp; festive Light/Dark colors.
            </p>
          </div>
          <div className="flex items-center gap-1.5" aria-hidden="true">
            <span className="w-4 h-4 rounded-full bg-[#F3F8F4] border border-black/15" />
            <span className="w-4 h-4 rounded-full bg-[#14532D]" />
            <span className="w-4 h-4 rounded-full bg-[#B91C1C]" />
            <span className="w-4 h-4 rounded-full bg-[#FBBF24]" />
          </div>
        </button>

        {/* 3. Ramadan Mode */}
        <button
          type="button"
          onClick={() => void activateTheme('ramadan')}
          disabled={savingTheme !== null}
          className={`text-left p-4 rounded-2xl border transition-all flex flex-col justify-between gap-3 ${
            globalTheme.active_theme === 'ramadan'
              ? 'border-[#0F4C46] dark:border-[#D4AF37] bg-[var(--bg-secondary)] ring-2 ring-[#D4AF37]/35 shadow-sm'
              : 'border-[var(--border-color)] bg-[var(--bg-main)]/55 hover:border-[#0F4C46]/60'
          }`}
        >
          <div className="flex items-center justify-between gap-2 w-full">
            <span className="w-10 h-10 rounded-xl bg-[#0F4C46] text-[#F7DA7A] flex items-center justify-center shrink-0">
              <Moon className="w-5 h-5" />
            </span>
            {globalTheme.active_theme === 'ramadan' && (
              <span className="px-2 py-0.5 rounded-md bg-[#0F4C46] text-[#F7DA7A] text-[10px] font-bold">
                ACTIVE
              </span>
            )}
          </div>
          <div>
            <div className="font-display text-sm font-bold text-[var(--text-main)]">
              {savingTheme === 'ramadan' ? 'Applying Ramadan...' : 'Ramadan Mode'}
            </div>
            <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-snug">
              Glowing lanterns, crescent moons, stars &amp; royal emerald/indigo themes.
            </p>
          </div>
          <div className="flex items-center gap-1.5" aria-hidden="true">
            <span className="w-4 h-4 rounded-full bg-[#F6F1E5] border border-black/15" />
            <span className="w-4 h-4 rounded-full bg-[#0F4C46]" />
            <span className="w-4 h-4 rounded-full bg-[#13203E]" />
            <span className="w-4 h-4 rounded-full bg-[#D4AF37]" />
          </div>
        </button>

        {/* 4. Birthday Mode */}
        <button
          type="button"
          onClick={() => void activateTheme('birthday')}
          disabled={savingTheme !== null}
          className={`text-left p-4 rounded-2xl border transition-all flex flex-col justify-between gap-3 ${
            globalTheme.active_theme === 'birthday'
              ? 'border-pink-500 bg-[var(--bg-secondary)] ring-2 ring-pink-500/35 shadow-sm'
              : 'border-[var(--border-color)] bg-[var(--bg-main)]/55 hover:border-pink-500/60'
          }`}
        >
          <div className="flex items-center justify-between gap-2 w-full">
            <span className="w-10 h-10 rounded-xl bg-pink-600 text-white flex items-center justify-center shrink-0">
              <Cake className="w-5 h-5" />
            </span>
            {globalTheme.active_theme === 'birthday' && (
              <span className="px-2 py-0.5 rounded-md bg-pink-600 text-white text-[10px] font-bold">
                ACTIVE
              </span>
            )}
          </div>
          <div>
            <div className="font-display text-sm font-bold text-[var(--text-main)]">
              {savingTheme === 'birthday' ? 'Applying Birthday...' : 'Birthday Mode'}
            </div>
            <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-snug">
              Balloons, birthday cakes, confetti, gifts &amp; celebration vibes for 10 D.
            </p>
          </div>
          <div className="flex items-center gap-1.5" aria-hidden="true">
            <span className="w-4 h-4 rounded-full bg-[#FFF8F2] border border-black/15" />
            <span className="w-4 h-4 rounded-full bg-[#EC4899]" />
            <span className="w-4 h-4 rounded-full bg-[#8B5CF6]" />
            <span className="w-4 h-4 rounded-full bg-[#F59E0B]" />
          </div>
        </button>
      </div>

      {/* Birthday Celebration System Bar */}
      <div className="rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)]/50 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-pink-500/15 text-pink-600 dark:text-pink-300 flex items-center justify-center">
            <Cake className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs font-bold text-[var(--text-main)] flex items-center gap-2">
              <span>Automatic Student Birthday Celebration</span>
              <span
                className={`px-2 py-0.2 rounded-md text-[9px] font-bold ${
                  globalTheme.birthday_system_enabled ? 'bg-emerald-600 text-white' : 'bg-slate-500 text-white'
                }`}
              >
                {globalTheme.birthday_system_enabled ? 'AUTO POPUP ACTIVE' : 'PAUSED'}
              </span>
            </div>
            <p className="text-[11px] text-[var(--text-secondary)]">
              Automatically pops up once per year on each student&apos;s birthday upon login, independent of active global theme.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setBirthdayPanelOpen((prev) => !prev)}
          className="px-3 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] hover:bg-[var(--bg-main)] text-xs font-semibold text-[var(--text-link)] transition-colors"
        >
          {birthdayPanelOpen ? 'Hide Settings ▲' : 'Configure & Preview ▼'}
        </button>
      </div>

      {/* Expanded Birthday Celebration System Configuration (Opened by Button #4) */}
      {birthdayPanelOpen && (
        <form
          onSubmit={saveBirthdayConfig}
          className="rounded-2xl border border-[var(--border-color)] bg-[var(--bg-main)]/75 p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-sm font-bold text-[var(--text-section)]">
                Automatic Birthday Celebration Configuration
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                Checks each user&apos;s saved registration Date of Birth against their local calendar date, shows once per birthday per year, and protects private birth dates from classmates.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={bdayEnabled}
                onChange={(e) => setBdayEnabled(e.target.checked)}
                className="w-4 h-4 accent-[#D4AF37]"
              />
              <span>Automatic Celebrations Enabled</span>
            </label>
          </div>

          {summary && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)]">
                <div className="text-[11px] text-[var(--text-secondary)]">Registered DOBs Saved</div>
                <div className="font-display text-base font-bold text-[var(--text-heading)]">
                  {summary.studentsWithSavedDob} / {summary.totalStudents}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)]">
                <div className="text-[11px] text-[var(--text-secondary)]">Local Date Checked</div>
                <div className="font-mono text-sm font-semibold text-[var(--text-main)]">
                  {summary.localDate}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-color)]">
                <div className="text-[11px] text-[var(--text-secondary)]">Celebrating Today</div>
                <div className="font-display text-base font-bold text-[var(--text-heading)]">
                  {summary.todayCelebrants.length === 0
                    ? 'None today'
                    : summary.todayCelebrants.map((c) => c.full_name).join(', ')}
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                Celebration Banner Headline
              </label>
              <input
                type="text"
                maxLength={160}
                value={bdayHeadline}
                onChange={(e) => setBdayHeadline(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-[var(--text-secondary)]">
                Birthday Greeting Message
              </label>
              <input
                type="text"
                maxLength={400}
                value={bdayMessage}
                onChange={(e) => setBdayMessage(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={savingTheme === 'birthday'}
              className="px-4 py-2 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold transition-colors disabled:opacity-60"
            >
              {savingTheme === 'birthday' ? 'Saving...' : 'Save Birthday System Settings'}
            </button>
            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              className="px-4 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] text-[var(--text-main)] text-xs font-semibold hover:opacity-90"
            >
              Preview Celebration Modal
            </button>
          </div>
        </form>
      )}

      <BirthdayCelebrationModal
        open={previewOpen}
        celebration={previewCelebration}
        isPreview
        onClose={() => setPreviewOpen(false)}
      />
    </section>
  );
};
