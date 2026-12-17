import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Award,
  Cake,
  History,
  Megaphone,
  Pin,
  Plus,
  Search,
  Send,
  Shield,
  Sparkles,
  Trash2,
  Trophy,
  Upload,
} from 'lucide-react';
import { apiRequest, formatMonthDay, formatShortDate, uploadFile } from '../lib/api';
import {
  logAdminAuditToFirestore,
  saveAnnouncementToFirestore,
  saveBirthdayWishToFirestore,
} from '../lib/cloudPersistence';
import { syncSignedInProfileToFirestore } from '../lib/firebase';
import {
  EGYPT_COUNTRY_CODE,
  formatRoleLabel,
  formatStudentNumberLabel,
  formatStudentNumberText,
  getPhoneInputDisplayValue,
  isAdminRole,
  validateAndNormalizeEgyptianPhone,
} from '../lib/phone';
import type {
  AnnouncementItem,
  BadgeItem,
  BirthdayWish,
  GlobalThemeMode,
  PointsLedgerItem,
  PublicStudent,
  StudentUnlockedBadge,
  UserProfile,
} from '../types';
import { getRarityStyle, renderBadgeIcon } from './BadgeVisuals';
import ConfirmActionModal from './ConfirmActionModal';
import { EgyptianPhoneInput } from './EgyptianPhoneInput';
import { SeasonalSectionDivider } from './FestiveDecorations';

export const DirectoryView: React.FC<{ currentUser: UserProfile; globalTheme?: GlobalThemeMode }> = ({
  currentUser,
  globalTheme = 'classic',
}) => {
  const [students, setStudents] = useState<PublicStudent[]>([]);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailStudent, setDetailStudent] = useState<PublicStudent | null>(null);
  const [wishes, setWishes] = useState<BirthdayWish[]>([]);
  const [wishText, setWishText] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  async function loadStudents() {
    try {
      const res = await apiRequest<{ students: PublicStudent[] }>(
        `/api/students?q=${encodeURIComponent(search)}`
      );
      setStudents(res.students);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load student directory.');
    }
  }

  useEffect(() => {
    void loadStudents();
  }, [search]);

  async function openStudent(id: string) {
    try {
      setSelectedId(id);
      const res = await apiRequest<{ student: PublicStudent; wishes: BirthdayWish[] }>(`/api/students/${id}`);
      setDetailStudent(res.student);
      setWishes(res.wishes);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load student profile.');
    }
  }

  async function sendWish(e: React.FormEvent) {
    e.preventDefault();
    if (!detailStudent || !wishText.trim()) return;
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<{ ok: boolean; id: string; wishYear?: number; recipientUid?: string | null }>(
        `/api/students/${detailStudent.id}/birthday-wish`,
        {
          method: 'POST',
          body: JSON.stringify({ message: wishText }),
        }
      );
      await saveBirthdayWishToFirestore({
        id: res.id,
        recipientId: detailStudent.id,
        recipientUid: res.recipientUid ?? detailStudent.firebase_uid ?? null,
        message: wishText.trim(),
        wishYear: res.wishYear,
      });
      setWishText('');
      setNotice(`Birthday wish sent to ${detailStudent.full_name} and saved permanently!`);
      await openStudent(detailStudent.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send birthday wish.');
    }
  }

  if (selectedId && detailStudent) {
    return (
      <div className="space-y-6">
        <button
          type="button"
          onClick={() => setSelectedId(null)}
          className="inline-flex items-center gap-2 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Student Directory</span>
        </button>

        <div className="rounded-2xl sfis-seasonal-surface border p-6 space-y-5">
          <div className="flex flex-wrap items-center gap-5">
            <img
              src={detailStudent.avatar_url || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
              alt={detailStudent.full_name}
              referrerPolicy="no-referrer"
              className="w-20 h-20 rounded-2xl object-cover border border-[var(--border-color)]"
            />
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="font-display text-2xl font-bold text-[var(--text-heading)]">{detailStudent.full_name}</h1>
                {detailStudent.is_birthday_today && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-link)]">
                    <Cake className="w-4 h-4" />
                    Birthday Today
                  </span>
                )}
              </div>
              <p className="text-xs text-[var(--text-secondary)] mt-1 tabular-nums">
                {detailStudent.class_name} · {formatStudentNumberText(detailStudent.student_number)} ·{' '}
                {isAdminRole(detailStudent.role) ? formatRoleLabel(detailStudent.role) : 'Year 10 Student'}
              </p>
              <p className="text-xs font-medium text-[var(--text-link)] mt-1 tabular-nums">
                {detailStudent.points ?? 0} Achievement Points · {(detailStudent.badges || []).length} Badges
              </p>
              {detailStudent.birthday_month_day && (
                <p className="text-xs text-[var(--text-secondary)] mt-1">
                  Birthday: {formatMonthDay(detailStudent.birthday_month_day)} (birth year protected)
                </p>
              )}
            </div>
          </div>

          <div className="pt-4 border-t border-[var(--border-color)]">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)] mb-1.5">
              About Me
            </h2>
            <p className="text-sm text-[var(--text-main)] leading-relaxed">
              {detailStudent.about_me || 'No personal description added yet.'}
            </p>
          </div>

          <p className="text-[11px] text-[var(--text-secondary)]">
            Privacy Protection: Personal phone numbers, email addresses, and birth years are never shared publicly.
          </p>
        </div>

        {detailStudent.birthday_visibility !== 'hidden' && (
          <div className="rounded-2xl sfis-seasonal-surface border p-6 space-y-4">
            <h2 className="font-display text-base font-semibold text-[var(--text-section)]">Class Birthday Wishes</h2>
            {error && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}
            {notice && (
              <div className="p-3 rounded-xl bg-[var(--bg-secondary)] text-xs text-[var(--text-main)]">
                {notice}
              </div>
            )}
            {detailStudent.id !== currentUser.id && (
              <form onSubmit={sendWish} className="flex items-center gap-2.5">
                <input
                  type="text"
                  value={wishText}
                  onChange={(e) => setWishText(e.target.value)}
                  placeholder={`Write a birthday wish for ${detailStudent.full_name}...`}
                  className="flex-1 px-4 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send Wish</span>
                </button>
              </form>
            )}
            <div className="space-y-2.5">
              {wishes.length === 0 ? (
                <p className="text-xs text-[var(--text-secondary)]">No birthday wishes yet this year.</p>
              ) : (
                wishes.map((w) => (
                  <div key={w.id} className="p-3 rounded-xl bg-[var(--bg-input)] border border-[var(--border-color)]">
                    <div className="text-xs font-semibold">{w.sender_name}</div>
                    <p className="text-sm mt-1">{w.message}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text-heading)]">Student Directory</h1>
          <p className="text-xs text-[var(--text-secondary)] mt-1">
            Authenticated classmates only · Private contact information and full birth dates are hidden
          </p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, number, or bio..."
            className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] text-[var(--text-main)]"
          />
        </div>
      </div>

      <SeasonalSectionDivider activeTheme={globalTheme} label="Class 10 D Roster" />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {students.map((st) => (
          <button
            key={st.id}
            type="button"
            onClick={() => openStudent(st.id)}
            className="text-left rounded-2xl sfis-seasonal-surface border p-5 hover:border-[var(--accent-primary)] transition-colors space-y-3"
          >
            <div className="flex items-center gap-3.5">
              <img
                src={st.avatar_url || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
                alt={st.full_name}
                referrerPolicy="no-referrer"
                className="w-12 h-12 rounded-xl object-cover shrink-0 border border-[var(--border-color)]"
              />
              <div className="min-w-0">
                <div className="font-display text-sm font-semibold text-[var(--text-heading)] truncate flex items-center gap-1.5">
                  <span>{st.full_name}</span>
                  {st.is_birthday_today && <Cake className="w-3.5 h-3.5 text-[var(--text-link)] shrink-0" />}
                </div>
                <div className="text-xs text-[var(--text-secondary)] tabular-nums truncate">
                  {st.class_name} · {formatStudentNumberLabel(st.student_number)}
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 text-xs">
              <p className="text-[var(--text-secondary)] line-clamp-1">
                {st.about_me || 'Year 10 IGCSE May/June 2027 classmate.'}
              </p>
              <span className="font-mono font-semibold text-[var(--text-link)] tabular-nums shrink-0">
                {st.points ?? 0} pts
              </span>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
};

function computeLiveAge(dob: string): number | null {
  const clean = String(dob || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
  const [y, m, d] = clean.split('-').map(Number);
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
    return null;
  }
  const now = new Date();
  let age = now.getFullYear() - y;
  const curM = now.getMonth() + 1;
  const curD = now.getDate();
  if (curM < m || (curM === m && curD < d)) age--;
  return age >= 0 ? age : null;
}

export const MyProfileView: React.FC<{
  user: UserProfile;
  globalTheme?: GlobalThemeMode;
  onUserUpdated: (user: UserProfile) => void;
  refreshKey?: number;
}> = ({ user, globalTheme = 'classic', onUserUpdated, refreshKey = 0 }) => {
  const [fullName, setFullName] = useState(user.full_name);
  const [dob, setDob] = useState(user.date_of_birth);
  const [countryCode, setCountryCode] = useState(EGYPT_COUNTRY_CODE);
  const [phone, setPhone] = useState(() => getPhoneInputDisplayValue(user.phone));
  const [className, setClassName] = useState(user.class_name);
  const [aboutMe, setAboutMe] = useState(user.about_me);
  const [avatarUrl, setAvatarUrl] = useState(user.avatar_url);
  const [bdayVis, setBdayVis] = useState<UserProfile['birthday_visibility']>(user.birthday_visibility);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const [activity, setActivity] = useState<{
    points: number;
    rank: number;
    badgeCatalog: BadgeItem[];
    unlockedBadges: StudentUnlockedBadge[];
    ledger: PointsLedgerItem[];
  } | null>(null);

  useEffect(() => {
    apiRequest<{
      points: number;
      rank: number;
      badgeCatalog: BadgeItem[];
      unlockedBadges: StudentUnlockedBadge[];
      ledger: PointsLedgerItem[];
    }>('/api/profile/activity')
      .then((res) => setActivity(res))
      .catch(() => {});
  }, [refreshKey, user.points]);

  const liveAge = computeLiveAge(dob) ?? user.age;

  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrMsg('');
    try {
      const res = await uploadFile(file);
      setAvatarUrl(res.fileUrl);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Profile picture upload failed.');
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setMsg('');
    setErrMsg('');

    const phoneRes = validateAndNormalizeEgyptianPhone(phone, countryCode);
    if (!phoneRes.valid) {
      setErrMsg(phoneRes.error || 'Please enter a valid Egyptian mobile number.');
      return;
    }

    setSaving(true);
    try {
      const res = await apiRequest<{ user: UserProfile }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          full_name: fullName,
          date_of_birth: dob,
          country_code: countryCode,
          phone: phoneRes.normalized,
          class_name: className,
          about_me: aboutMe,
          avatar_url: avatarUrl,
          birthday_visibility: bdayVis,
        }),
      });
      await syncSignedInProfileToFirestore(res.user);
      onUserUpdated(res.user);
      setPhone(getPhoneInputDisplayValue(res.user.phone));
      setMsg('Profile updated and saved permanently.');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Could not update profile.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text-heading)]">My Profile</h1>
        <p className="text-xs text-[var(--text-secondary)] mt-1">
          Only you can view your private email, phone number, and full birth date. Student numbers are read-only and assigned by Class Administration.
        </p>
      </div>

      <SeasonalSectionDivider activeTheme={globalTheme} label="Student Identity" />

      <form
        onSubmit={handleSave}
        className="rounded-2xl sfis-seasonal-surface border p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center gap-4">
          <img
            src={avatarUrl || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
            alt={user.full_name}
            referrerPolicy="no-referrer"
            className="w-16 h-16 rounded-2xl object-cover border border-[var(--border-color)]"
          />
          <div>
            <div className="font-display text-base font-semibold text-[var(--text-heading)]">{user.full_name}</div>
            <div className="text-xs text-[var(--text-secondary)] tabular-nums">
              {formatStudentNumberText(user.student_number)} · Age {liveAge} ·{' '}
              {isAdminRole(user.role) ? formatRoleLabel(user.role) : 'Year 10 Student'} ·{' '}
              <span className="font-semibold text-[var(--text-link)]">{user.points ?? 0} pts</span>
            </div>
            <label className="inline-flex items-center gap-1.5 mt-2 text-xs font-medium text-[var(--text-link)] cursor-pointer hover:underline">
              <Upload className="w-3.5 h-3.5" />
              <span>Change Profile Picture</span>
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handlePhotoUpload} className="hidden" />
            </label>
          </div>
        </div>

        {errMsg && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {errMsg}
          </div>
        )}
        {msg && (
          <div className="p-3 rounded-xl bg-[var(--bg-secondary)] text-xs text-[var(--text-main)]">
            {msg}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium mb-1">Full Name</label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Enter your full name"
              className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Class Name</label>
            <input
              type="text"
              required
              value={className}
              onChange={(e) => setClassName(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Student Number (Read-only)</label>
            <input
              type="text"
              disabled
              readOnly
              value={user.student_number || 'Pending Student Number'}
              className={`w-full px-3 py-2 text-sm font-mono tabular-nums rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)]/70 ${
                user.student_number
                  ? 'text-[var(--text-heading)] font-semibold'
                  : 'text-amber-700 dark:text-amber-400 font-medium'
              }`}
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Private Email</label>
            <input
              type="email"
              disabled
              value={user.email}
              className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)]/70 text-[var(--text-secondary)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Protected Date of Birth</label>
            <input
              type="date"
              required
              value={dob}
              onChange={(e) => setDob(e.target.value)}
              className="w-full px-3 py-2 text-sm tabular-nums rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Calculated Age (Updates on Birthday)</label>
            <div className="px-3 py-2 text-sm font-mono tabular-nums rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)]/70 text-[var(--text-main)]">
              {liveAge} years
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Birthday & Age Privacy Setting</label>
            <select
              value={bdayVis}
              onChange={(e) => setBdayVis(e.target.value as UserProfile['birthday_visibility'])}
              className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
            >
              <option value="month_day_only">Show Month & Day to Classmates (Age & Year Hidden)</option>
              <option value="full_day">Show Birthday Celebration Banner (Age & Year Hidden)</option>
              <option value="hidden">Keep My Birthday & Age Completely Private</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Role (Read-only)</label>
            <div className="flex items-center gap-2 px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)]/70">
              <Shield className="w-4 h-4 text-[var(--text-link)]" />
              <span>{formatRoleLabel(user.role)}</span>
            </div>
          </div>
        </div>

        <EgyptianPhoneInput
          id="profile-phone"
          label="Private Egyptian Mobile Number"
          countryCode={countryCode}
          onCountryCodeChange={setCountryCode}
          value={phone}
          onChange={setPhone}
          required
        />

        <div>
          <label className="block text-xs font-medium mb-1">About Me</label>
          <textarea
            rows={3}
            value={aboutMe}
            onChange={(e) => setAboutMe(e.target.value)}
            className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
          />
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] border border-[var(--accent-primary)]/40 text-xs font-semibold transition-colors"
          >
            {saving ? 'Saving...' : 'Save Profile'}
          </button>
        </div>
      </form>

      {/* Read-only Student Badges & Points Activity History */}
      {activity && (
        <div className="rounded-2xl sfis-seasonal-surface border p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Trophy className="w-5 h-5 text-[var(--accent-primary)]" />
              <div>
                <h2 className="font-display text-base font-bold text-[var(--text-section)]">My Badges & Achievement History</h2>
                <p className="text-[11px] text-[var(--text-secondary)]">
                  Class Rank #{activity.rank} · {activity.points} total points · {activity.unlockedBadges.length} unlocked badges
                </p>
              </div>
            </div>
            <span className="text-[10px] px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] text-[var(--text-secondary)] font-medium">
              Verified Read-Only Record
            </span>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-zinc-300">
              <Award className="w-4 h-4 text-[#9A7418] dark:text-[#F3D37A]" />
              <span>Unlocked Badges</span>
            </div>
            {activity.unlockedBadges.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                No badges unlocked yet. Complete homework, Pop Quizzes, or earn special awards from the Super Administrator!
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {activity.unlockedBadges.map((ub) => {
                  const def = activity.badgeCatalog.find((b) => b.id === ub.badge_id);
                  const rarityStyle = getRarityStyle(def?.rarity);
                  return (
                    <div key={ub.badge_id} className={`rounded-xl border p-3.5 space-y-2 ${rarityStyle.cardClass}`}>
                      <div className="flex items-start gap-2.5">
                        <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${rarityStyle.iconBgClass}`}>
                          {renderBadgeIcon(def?.icon, 'w-4 h-4')}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-display text-xs font-bold">{def?.name || ub.badge_id}</span>
                            <span className={`px-1.5 py-0.2 rounded text-[10px] font-semibold ${rarityStyle.badgeClass}`}>
                              {rarityStyle.label}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-zinc-400 mt-0.5">
                            Unlocked {formatShortDate(ub.unlocked_at)}
                            {ub.awarded_by_name && ub.awarded_by_name !== 'System' ? ` · By ${ub.awarded_by_name}` : ''}
                          </div>
                        </div>
                      </div>
                      {ub.reason_message && (
                        <div className="rounded-lg bg-[#0B1B3A]/5 dark:bg-[#0B1B3A]/60 border border-[#D4AF37]/30 px-2.5 py-1.5 text-[11px] text-slate-700 dark:text-[#F3D37A] flex items-start gap-1.5">
                          <Sparkles className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#D4AF37]" />
                          <span>"{ub.reason_message}"</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-zinc-800 space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-zinc-300">
              <History className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>Points Activity History</span>
            </div>
            {activity.ledger.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                No points history entries yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-zinc-800 max-h-72 overflow-y-auto pr-1">
                {activity.ledger.map((tx) => {
                  const isPos = tx.points >= 0;
                  return (
                    <div key={tx.id} className="py-2.5 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-medium">{tx.reason}</div>
                        <div className="text-[11px] text-slate-500 dark:text-zinc-400 flex flex-wrap items-center gap-1.5 mt-0.5">
                          <span className="capitalize">{tx.category}</span>
                          <span>·</span>
                          <span>{formatShortDate(tx.created_at)}</span>
                          {tx.admin_name && tx.admin_name !== 'System' && (
                            <>
                              <span>·</span>
                              <span className="text-[#9A7418] dark:text-[#F3D37A] font-medium">
                                By {tx.admin_name}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <span
                          className={`font-mono text-xs font-bold tabular-nums ${
                            isPos ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {isPos ? `+${tx.points}` : tx.points}
                        </span>
                        {typeof tx.new_points === 'number' && (
                          <div className="text-[10px] font-mono text-slate-400 tabular-nums">
                            {typeof tx.previous_points === 'number' ? `${tx.previous_points} → ${tx.new_points}` : `Bal: ${tx.new_points}`}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export const AnnouncementsView: React.FC<{ user: UserProfile; globalTheme?: GlobalThemeMode }> = ({
  user,
  globalTheme = 'classic',
}) => {
  const [items, setItems] = useState<AnnouncementItem[]>([]);
  const [filter, setFilter] = useState('all');
  const [showAdd, setShowAdd] = useState(false);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [category, setCategory] = useState<AnnouncementItem['category']>('important');
  const [pinned, setPinned] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  async function loadAnnouncements() {
    try {
      const res = await apiRequest<{ announcements: AnnouncementItem[] }>('/api/announcements');
      setItems(res.announcements);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load announcements.');
    }
  }

  useEffect(() => {
    void loadAnnouncements();
  }, []);

  async function handlePublish(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const res = await apiRequest<{ id: string }>('/api/announcements', {
        method: 'POST',
        body: JSON.stringify({ title, content, category, pinned }),
      });
      await saveAnnouncementToFirestore({
        id: res.id,
        title,
        content,
        category,
        pinned: pinned ? 1 : 0,
        author_name: user.full_name,
      });
      await logAdminAuditToFirestore({
        adminRole: user.role === 'super_admin' ? 'super_admin' : 'admin',
        actionType: 'create',
        entityType: 'announcement',
        entityId: res.id,
        summary: `Published announcement: ${title}`,
      });
      setTitle('');
      setContent('');
      setPinned(false);
      setShowAdd(false);
      await loadAnnouncements();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not publish announcement.');
    }
  }

  async function confirmDelete() {
    if (!pendingDeleteId) return;
    setDeleting(true);
    setError('');
    try {
      const targetId = pendingDeleteId;
      await apiRequest(`/api/announcements/${targetId}`, { method: 'DELETE' });
      await saveAnnouncementToFirestore({ id: targetId }, true);
      await logAdminAuditToFirestore({
        adminRole: user.role === 'super_admin' ? 'super_admin' : 'admin',
        actionType: 'soft_delete',
        entityType: 'announcement',
        entityId: targetId,
        summary: `Archived announcement ${targetId}`,
      });
      setPendingDeleteId(null);
      await loadAnnouncements();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not archive announcement.');
    } finally {
      setDeleting(false);
    }
  }

  const filtered = filter === 'all' ? items : items.filter((a) => a.category === filter);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text-heading)]">Class Announcements</h1>
          <p className="text-xs text-[var(--text-secondary)] mt-1">
            Official class notices, exam briefings, timetable changes, and birthday celebrations
          </p>
        </div>
        {isAdminRole(user.role) && (
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>{showAdd ? 'Cancel' : 'Publish Announcement'}</span>
          </button>
        )}
      </div>

      <SeasonalSectionDivider activeTheme={globalTheme} label="Official Notice Board" />

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {showAdd && isAdminRole(user.role) && (
        <form
          onSubmit={handlePublish}
          className="rounded-2xl sfis-seasonal-surface border p-6 space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium mb-1">Announcement Title *</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as AnnouncementItem['category'])}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
              >
                <option value="important">Important Class</option>
                <option value="homework">Homework</option>
                <option value="exam">Exam</option>
                <option value="timetable">Timetable Change</option>
                <option value="event">Class Event</option>
                <option value="birthday">Birthday</option>
                <option value="study_group">Study Group</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Message *</label>
            <textarea
              rows={3}
              required
              value={content}
              onChange={(e) => setContent(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
            />
          </div>
          <div className="flex items-center justify-between">
            <label className="inline-flex items-center gap-2 text-xs">
              <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
              <span>Pin to top</span>
            </label>
            <button type="submit" className="px-5 py-2 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold">
              Publish & Notify Class
            </button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {['all', 'important', 'homework', 'exam', 'timetable', 'event', 'birthday', 'study_group'].map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setFilter(c)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium capitalize ${
              filter === c
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] font-semibold'
                : 'sfis-seasonal-surface border text-[var(--text-secondary)]'
            }`}
          >
            {c.replace('_', ' ')}
          </button>
        ))}
      </div>

      <div className="space-y-3.5">
        {filtered.map((a) => (
          <div
            key={a.id}
            className="rounded-2xl sfis-seasonal-surface border p-5 space-y-2"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                  <Megaphone className="w-3.5 h-3.5 text-[var(--text-link)]" />
                  <span className="capitalize">{a.category.replace('_', ' ')}</span>
                  <span>·</span>
                  <span>{a.author_name}</span>
                  <span>·</span>
                  <span className="tabular-nums">{formatShortDate(a.created_at)}</span>
                  {a.pinned === 1 && (
                    <span className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 font-medium">
                      <Pin className="w-3 h-3" /> Pinned
                    </span>
                  )}
                </div>
                <h3 className="font-display text-base font-semibold text-[var(--text-heading)] mt-1">{a.title}</h3>
              </div>
              {isAdminRole(user.role) && (
                <button
                  type="button"
                  onClick={() => setPendingDeleteId(a.id)}
                  className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
            <p className="text-sm text-[var(--text-main)] leading-relaxed whitespace-pre-line">
              {a.content}
            </p>
          </div>
        ))}
      </div>

      <ConfirmActionModal
        open={Boolean(pendingDeleteId)}
        title="Archive Announcement?"
        description="This announcement will be archived and can be restored anytime from the Admin Control Panel."
        confirmLabel="Archive Announcement"
        variant="danger"
        loading={deleting}
        onCancel={() => setPendingDeleteId(null)}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
};
