import React, { useEffect, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Fingerprint,
  KeyRound,
  Link2,
  LogOut,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiRequest, uploadFile } from '../lib/api';
import {
  saveClassSettingsToFirestore,
  saveModerationCaseToFirestore,
  saveUserBlockToFirestore,
} from '../lib/cloudPersistence';
import {
  formatFirebaseAuthClientError,
  linkAppleToCurrentFirebaseUser,
  signInWithDirectApplePopup,
  syncAdminRegistryInFirestore,
  syncSignedInProfileToFirestore,
} from '../lib/firebase';
import {
  deleteEnrolledPasskey,
  isWebAuthnSupported,
  listEnrolledPasskeys,
  registerPasskeyWithServer,
  type EnrolledPasskey,
} from '../lib/webauthn';
import {
  EGYPT_COUNTRY_CODE,
  formatRoleLabel,
  formatStudentNumberLabel,
  getPhoneInputDisplayValue,
  isAdminRole,
  isSuperAdminRole,
  validateAndNormalizeEgyptianPhone,
} from '../lib/phone';
import type { ChannelStatus, FinalExamConfig, GlobalThemeMode, NavPage, PublicStudent, UserProfile } from '../types';
import { EgyptianPhoneInput } from './EgyptianPhoneInput';
import { SeasonalSectionDivider } from './FestiveDecorations';
import { StudentNumberManager } from './StudentNumberManager';

interface SettingsViewProps {
  user: UserProfile;
  channels: ChannelStatus;
  theme: 'light' | 'dark';
  globalTheme?: GlobalThemeMode;
  onToggleTheme: () => void;
  onUserUpdated: (u: UserProfile) => void;
  onNavigate?: (page: NavPage, contextId?: string) => void;
  onLogout: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  user,
  channels,
  theme,
  globalTheme = 'classic',
  onToggleTheme,
  onUserUpdated,
  onNavigate,
  onLogout,
}) => {
  const [fullName, setFullName] = useState(user.full_name);
  const [countryCode, setCountryCode] = useState(EGYPT_COUNTRY_CODE);
  const [phone, setPhone] = useState(() => getPhoneInputDisplayValue(user.phone));
  const [className, setClassName] = useState(user.class_name);
  const [aboutMe, setAboutMe] = useState(user.about_me);
  const [avatarUrl, setAvatarUrl] = useState(user.avatar_url);
  const [bdayVis, setBdayVis] = useState<UserProfile['birthday_visibility']>(user.birthday_visibility);
  const [emailNotifs, setEmailNotifs] = useState(user.email_notifications === 1);
  const [waNotifs, setWaNotifs] = useState(user.whatsapp_notifications === 1);
  const [waConsent, setWaConsent] = useState(user.whatsapp_consent === 1);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [blockedUsers, setBlockedUsers] = useState<Array<{ blocked_id: string; full_name: string }>>([]);

  // Admin state
  const [students, setStudents] = useState<PublicStudent[]>([]);
  const [reports, setReports] = useState<Array<{ id: string; reporter_name: string; target_type: string; reason: string; status: string }>>([]);
  const [resetTargetId, setResetTargetId] = useState('');
  const [tempPassword, setTempPassword] = useState('');
  const [examTargetLocal, setExamTargetLocal] = useState('');
  const [examLabel, setExamLabel] = useState('Final IGCSE May/June 2027 Examinations');
  const [examZeroMsg, setExamZeroMsg] = useState('');

  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [passkeys, setPasskeys] = useState<EnrolledPasskey[]>([]);
  const [passkeyDeviceName, setPasskeyDeviceName] = useState('');
  const [registeringPasskey, setRegisteringPasskey] = useState(false);
  const [linkedMethods, setLinkedMethods] = useState<{
    email: string;
    isPrivateRelay: boolean;
    hasPassword: boolean;
    firebaseLinked: boolean;
    googleLinked: boolean;
    appleLinked: boolean;
    passkeyCount: number;
  } | null>(null);
  const [linkingApple, setLinkingApple] = useState(false);

  async function loadExtras() {
    try {
      const [blk, pkList, lm] = await Promise.all([
        apiRequest<{ blocked: Array<{ blocked_id: string; full_name: string }> }>('/api/blocks'),
        listEnrolledPasskeys().catch(() => [] as EnrolledPasskey[]),
        apiRequest<typeof linkedMethods>('/api/auth/linked-methods').catch(() => null),
      ]);
      setBlockedUsers(blk.blocked);
      setPasskeys(pkList);
      if (lm) setLinkedMethods(lm);
      if (isAdminRole(user.role)) {
        const [stRes, repRes, cfgRes] = await Promise.all([
          apiRequest<{ students: PublicStudent[] }>('/api/students'),
          apiRequest<{ reports: typeof reports }>('/api/admin/reports'),
          apiRequest<FinalExamConfig>('/api/class-settings'),
        ]);
        setStudents(stRes.students);
        setReports(repRes.reports);
        if (cfgRes.final_exam_target_iso) {
          const d = new Date(cfgRes.final_exam_target_iso);
          if (!Number.isNaN(d.getTime())) {
            const pad = (n: number) => String(n).padStart(2, '0');
            setExamTargetLocal(
              `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
            );
          }
        }
        setExamLabel(cfgRes.final_exam_label);
        setExamZeroMsg(cfgRes.final_exam_zero_message);
      }
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    void loadExtras();
  }, [user.role]);

  async function handleAvatar(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      const res = await uploadFile(file);
      setAvatarUrl(res.fileUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Photo upload failed');
    }
  }

  async function savePreferences(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');

    const phoneRes = validateAndNormalizeEgyptianPhone(phone, countryCode);
    if (!phoneRes.valid) {
      setError(phoneRes.error || 'Please enter a valid Egyptian mobile number.');
      return;
    }

    try {
      const res = await apiRequest<{ user: UserProfile }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          full_name: fullName,
          country_code: countryCode,
          phone: phoneRes.normalized,
          class_name: className,
          about_me: aboutMe,
          avatar_url: avatarUrl,
          birthday_visibility: bdayVis,
          theme_preference: theme,
          email_notifications: emailNotifs,
          whatsapp_notifications: waNotifs,
          whatsapp_consent: waConsent,
        }),
      });
      await syncSignedInProfileToFirestore(res.user);
      onUserUpdated(res.user);
      setPhone(getPhoneInputDisplayValue(res.user.phone));
      setNotice('Preferences and profile saved permanently.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setNotice('Password changed securely.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password change failed');
    }
  }

  async function unblockUser(id: string) {
    setError('');
    try {
      await apiRequest(`/api/blocks/${id}`, { method: 'DELETE' });
      await saveUserBlockToFirestore({ blockedInternalId: id, blocked: false });
      setBlockedUsers((prev) => prev.filter((b) => b.blocked_id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not unblock user.');
    }
  }

  async function handleEnrollPasskey() {
    setError('');
    setNotice('');
    setRegisteringPasskey(true);
    try {
      const created = await registerPasskeyWithServer(passkeyDeviceName.trim() || undefined);
      setPasskeyDeviceName('');
      setNotice(`Passkey "${created.deviceName}" registered with cryptographic WebAuthn verification.`);
      const updated = await listEnrolledPasskeys();
      setPasskeys(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not register passkey.');
    } finally {
      setRegisteringPasskey(false);
    }
  }

  async function handleRemovePasskey(id: string) {
    setError('');
    setNotice('');
    try {
      await deleteEnrolledPasskey(id);
      setPasskeys((prev) => prev.filter((p) => p.id !== id));
      setNotice('Passkey removed from your account.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove passkey.');
    }
  }

  async function handleLinkAppleAccount() {
    setError('');
    setNotice('');
    setLinkingApple(true);
    try {
      let body: Record<string, string>;
      try {
        const { idToken } = await linkAppleToCurrentFirebaseUser();
        body = { idToken };
      } catch (fbErr) {
        const code = String((fbErr as { code?: unknown })?.code || '');
        if (code === 'auth/operation-not-allowed') {
          const { handoffToken } = await signInWithDirectApplePopup();
          body = { directAppleToken: handoffToken };
        } else {
          throw fbErr;
        }
      }
      const res = await apiRequest<{ ok: boolean; user: UserProfile }>('/api/auth/link-firebase-provider', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      onUserUpdated(res.user);
      setNotice('Apple Account linked cleanly to your Class 10 D profile.');
      await loadExtras();
    } catch (err) {
      setError(formatFirebaseAuthClientError(err, 'Could not link Apple Account.'));
    } finally {
      setLinkingApple(false);
    }
  }

  async function handleUnlinkAppleAccount() {
    setError('');
    setNotice('');
    setLinkingApple(true);
    try {
      const res = await apiRequest<{ ok: boolean; user: UserProfile }>('/api/auth/linked-methods/apple', {
        method: 'DELETE',
      });
      onUserUpdated(res.user);
      setNotice('Sign in with Apple unlinked from your account.');
      await loadExtras();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not unlink Apple Account.');
    } finally {
      setLinkingApple(false);
    }
  }

  async function toggleRole(studentId: string, nextRole: 'admin' | 'student') {
    setError('');
    try {
      const res = await apiRequest<{
        student: { firebase_uid?: string | null; email: string; full_name: string };
      }>(`/api/admin/students/${studentId}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role: nextRole }),
      });
      if (res.student?.firebase_uid) {
        await syncAdminRegistryInFirestore(res.student.firebase_uid, res.student.email, nextRole);
      }
      setNotice(`Role updated to ${nextRole === 'admin' ? 'Class Administrator' : 'Student'}.`);
      await loadExtras();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Role update failed');
    }
  }

  async function resolveReport(reportId: string, status: 'resolved' | 'dismissed') {
    setError('');
    try {
      const rep = reports.find((x) => x.id === reportId);
      await apiRequest(`/api/admin/reports/${reportId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await saveModerationCaseToFirestore({
        id: reportId,
        targetType: rep?.target_type || 'message',
        targetId: reportId,
        reason: rep?.reason || 'Administrator moderation review',
        status,
      });
      await loadExtras();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update moderation report.');
    }
  }

  async function handleAdminPasswordReset(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/admin/students/${resetTargetId}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ newPassword: tempPassword }),
      });
      setTempPassword('');
      setResetTargetId('');
      setNotice('Temporary password issued and previous sessions revoked.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset student password');
    }
  }

  async function runSchedulerNow() {
    setError('');
    try {
      await apiRequest('/api/notifications/run-scheduler', { method: 'POST' });
      setNotice('Backend reminder & birthday scheduler check executed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not run reminder scheduler.');
    }
  }

  async function saveFinalExamSettings(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const isoVal = examTargetLocal ? new Date(examTargetLocal).toISOString() : '';
      await apiRequest('/api/class-settings', {
        method: 'PATCH',
        body: JSON.stringify({
          final_exam_target_iso: isoVal,
          final_exam_label: examLabel,
          final_exam_zero_message: examZeroMsg,
        }),
      });
      await saveClassSettingsToFirestore({
        final_exam_target_iso: isoVal,
        final_exam_label: examLabel,
        final_exam_zero_message: examZeroMsg,
      });
      setNotice('Final IGCSE May/June 2027 countdown settings updated permanently.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update exam countdown');
    }
  }

  return (
    <div className="max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text-heading)]">Settings & Preferences</h1>
          <p className="text-xs text-[var(--text-secondary)] mt-1">
            Manage profile privacy, notifications, security, theme, and class administration
          </p>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-xs font-medium hover:bg-red-50 dark:hover:bg-red-950/30"
        >
          <LogOut className="w-4 h-4" />
          <span>Sign Out</span>
        </button>
      </div>

      <SeasonalSectionDivider activeTheme={globalTheme} label="Preferences & Security" />

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-main)]">
          {notice}
        </div>
      )}

      {/* Profile & Preferences Form */}
      <form
        onSubmit={savePreferences}
        className="rounded-2xl sfis-seasonal-surface border p-6 space-y-5"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-4">
          <div className="flex items-center gap-4">
            <img
              src={avatarUrl || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
              alt={user.full_name}
              referrerPolicy="no-referrer"
              className="w-14 h-14 rounded-2xl object-cover border border-[var(--border-color)]"
            />
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs font-medium cursor-pointer hover:bg-[var(--bg-secondary)]/60">
              <Upload className="w-3.5 h-3.5" />
              <span>Upload New Photo</span>
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleAvatar} className="hidden" />
            </label>
          </div>
          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-xs font-medium hover:bg-[var(--bg-secondary)]/60"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4 text-[var(--accent-primary)]" /> : <Moon className="w-4 h-4 text-[var(--text-heading)]" />}
            <span>{theme === 'dark' ? 'Switch to Light' : 'Switch to Dark'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium mb-1">Full Name</label>
            <input
              type="text"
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
              className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)]/70 text-[var(--text-secondary)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Birthday Visibility Preference</label>
            <select
              value={bdayVis}
              onChange={(e) => setBdayVis(e.target.value as UserProfile['birthday_visibility'])}
              className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
            >
              <option value="month_day_only">Show Month & Day to Classmates (Year Hidden)</option>
              <option value="full_day">Show Full Birthday Celebration Banner</option>
              <option value="hidden">Keep My Birthday Completely Private</option>
            </select>
          </div>
        </div>

        <EgyptianPhoneInput
          id="settings-phone"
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
            rows={2}
            value={aboutMe}
            onChange={(e) => setAboutMe(e.target.value)}
            className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
          />
        </div>

        <div className="pt-3 border-t border-[var(--border-color)] space-y-3">
          <div className="flex items-center gap-2 text-sm font-display font-semibold text-[var(--text-section)]">
            <Bell className="w-4 h-4 text-[var(--text-link)]" />
            <span>Notification Channels (24h Homework, Deadline Day, Exams & Birthdays)</span>
          </div>
          <label className="flex items-center gap-2.5 text-xs cursor-pointer">
            <input type="checkbox" checked={emailNotifs} onChange={(e) => setEmailNotifs(e.target.checked)} />
            <span>
              Optional Email notifications ({channels.smtpConfigured ? 'SMTP active' : 'Optional — in-app notifications active'})
            </span>
          </label>
          <label className="flex items-center gap-2.5 text-xs cursor-pointer">
            <input type="checkbox" checked={waNotifs} onChange={(e) => setWaNotifs(e.target.checked)} />
            <span>
              WhatsApp Business Cloud API reminders ({channels.whatsappConfigured ? 'API connected' : 'Requires Meta WhatsApp Business credentials'})
            </span>
          </label>
          {waNotifs && (
            <label className="flex items-center gap-2.5 pl-6 text-xs text-[var(--text-secondary)] cursor-pointer">
              <input type="checkbox" checked={waConsent} onChange={(e) => setWaConsent(e.target.checked)} />
              <span>I explicitly consent to receive IGCSE homework and exam reminders on my registered phone number via WhatsApp.</span>
            </label>
          )}
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            className="px-5 py-2 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold transition-colors"
          >
            Save Settings
          </button>
        </div>
      </form>

      {/* Account Security: Change Password */}
      <form
        onSubmit={handleChangePassword}
        className="rounded-2xl sfis-seasonal-surface border p-6 space-y-4"
      >
        <div className="flex items-center gap-2 font-display text-base font-semibold text-[var(--text-section)]">
          <KeyRound className="w-4 h-4 text-[var(--text-link)]" />
          <span>Account Security & Password</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <input
            type="password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="Current password"
            className="px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
          />
          <input
            type="password"
            required
            minLength={8}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="New password (8+ chars)"
            className="px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
          />
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold transition-colors"
          >
            Update Password
          </button>
        </div>
      </form>

      {/* Linked Sign-In Methods & Apple Account */}
      <div className="rounded-2xl sfis-seasonal-surface border p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-display text-base font-semibold text-[var(--text-heading)]">
            <Link2 className="w-4 h-4 text-[var(--accent-primary)]" />
            <span>Linked Sign-In Methods</span>
          </div>
          {linkedMethods?.isPrivateRelay && (
            <span className="text-[11px] font-medium px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-color)] text-[var(--text-secondary)]">
              Apple Private Email Relay Active
            </span>
          )}
        </div>
        <p className="text-xs text-[var(--text-secondary)]">
          Link your Apple Account to your existing Class 10 D profile so you can sign in seamlessly across Apple and non-Apple devices without creating a duplicate account.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-[var(--bg-main)]/70 border border-[var(--border-color)] flex items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-[var(--text-main)]">Email &amp; Password</div>
              <div className="text-[11px] text-[var(--text-secondary)] truncate max-w-[160px]">{user.email}</div>
            </div>
            <span className={`text-[11px] font-semibold ${linkedMethods?.hasPassword ? 'text-emerald-600 dark:text-emerald-400' : 'text-[var(--text-secondary)]'}`}>
              {linkedMethods?.hasPassword ? 'Active' : 'Not set'}
            </span>
          </div>

          <div className="p-3 rounded-xl bg-[var(--bg-main)]/70 border border-[var(--border-color)] flex items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-[var(--text-main)]">Google Account</div>
              <div className="text-[11px] text-[var(--text-secondary)]">OAuth Sign-In</div>
            </div>
            <span className={`text-[11px] font-semibold ${linkedMethods?.googleLinked || user.google_linked ? 'text-emerald-600 dark:text-emerald-400' : 'text-[var(--text-secondary)]'}`}>
              {linkedMethods?.googleLinked || user.google_linked ? 'Linked' : 'Not linked'}
            </span>
          </div>

          <div className="p-3 rounded-xl bg-[var(--bg-main)]/70 border border-[var(--border-color)] flex items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-[var(--text-main)]">Sign in with Apple</div>
              <div className="text-[11px] text-[var(--text-secondary)]">
                {linkedMethods?.appleLinked || user.apple_linked ? 'Connected' : 'Ready to link'}
              </div>
            </div>
            {linkedMethods?.appleLinked || user.apple_linked ? (
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <button
                  type="button"
                  disabled={linkingApple}
                  onClick={() => void handleUnlinkAppleAccount()}
                  className="text-[11px] font-medium text-red-600 dark:text-red-400 hover:underline disabled:opacity-50"
                >
                  Unlink
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={linkingApple}
                onClick={() => void handleLinkAppleAccount()}
                className="px-2.5 py-1 rounded-lg bg-black text-white dark:bg-white dark:text-black text-[11px] font-semibold hover:opacity-90 disabled:opacity-50"
              >
                {linkingApple ? 'Linking...' : 'Link Apple'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* WebAuthn Passkeys */}
      <div className="rounded-2xl sfis-seasonal-surface border p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-display text-base font-semibold text-[var(--text-section)]">
            <Fingerprint className="w-4 h-4 text-[var(--text-link)]" />
            <span>Passkeys (WebAuthn)</span>
          </div>
          <span className="text-[11px] text-[var(--text-secondary)]">
            Hardware-backed cryptographic sign-in — no biometric data is ever stored
          </span>
        </div>

        {isWebAuthnSupported() ? (
          <div className="flex flex-wrap gap-2.5">
            <input
              type="text"
              value={passkeyDeviceName}
              onChange={(e) => setPasskeyDeviceName(e.target.value)}
              placeholder="Device label (e.g. MacBook Touch ID, Windows Hello)"
              className="flex-1 min-w-[220px] px-3 py-2 text-xs rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
            />
            <button
              type="button"
              disabled={registeringPasskey}
              onClick={() => void handleEnrollPasskey()}
              className="px-4 py-2 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-60 text-[var(--btn-primary-text)] text-xs font-semibold transition-colors"
            >
              {registeringPasskey ? 'Registering...' : 'Register Passkey'}
            </button>
          </div>
        ) : (
          <p className="text-xs text-[var(--text-secondary)]">
            WebAuthn Passkeys are unavailable in this browser window or embedded iframe context.
          </p>
        )}

        {passkeys.length > 0 && (
          <div className="divide-y divide-[var(--border-color)] pt-2">
            {passkeys.map((pk) => (
              <div key={pk.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                <div>
                  <span className="font-medium">{pk.device_name}</span>
                  <span className="text-[var(--text-secondary)] ml-2">
                    Added {new Date(pk.created_at).toLocaleDateString()}
                    {pk.last_used_at ? ` · Last used ${new Date(pk.last_used_at).toLocaleDateString()}` : ''}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRemovePasskey(pk.id)}
                  className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 hover:underline"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Blocked Users */}
      {blockedUsers.length > 0 && (
        <div className="rounded-2xl sfis-seasonal-surface border p-6 space-y-3">
          <h2 className="font-display text-base font-semibold text-[var(--text-section)]">Blocked Classmates</h2>
          {blockedUsers.map((b) => (
            <div key={b.blocked_id} className="flex items-center justify-between text-xs py-2 border-b border-[var(--border-color)] last:border-0">
              <span>{b.full_name}</span>
              <button type="button" onClick={() => unblockUser(b.blocked_id)} className="text-[var(--text-link)] hover:underline">
                Unblock
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Admin Controls */}
      {isAdminRole(user.role) && (
        <div className="rounded-2xl sfis-seasonal-surface border p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-color)] pb-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-[var(--text-link)]" />
              <h2 className="font-display text-base font-semibold text-[var(--text-section)]">Student Administration & Moderation</h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate('admin-panel')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] border border-[var(--accent-primary)]/40 text-xs font-semibold transition-colors"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Open Full Admin Control Panel</span>
                </button>
              )}
              <button
                type="button"
                onClick={runSchedulerNow}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs font-medium hover:bg-[var(--bg-secondary)]/60"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Run Reminder Check Now</span>
              </button>
            </div>
          </div>

          {isSuperAdminRole(user.role) && (
            <div className="p-4 rounded-xl bg-[var(--bg-input)] border border-[var(--border-color)] space-y-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Class Details &amp; Final IGCSE Exam Countdown (Year 10 · IGCSE · May/June 2027 · Egypt)
              </div>
              <form onSubmit={saveFinalExamSettings} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                      Official May/June 2027 Exam Start Date &amp; Time
                    </label>
                    <input
                      type="datetime-local"
                      value={examTargetLocal}
                      onChange={(e) => setExamTargetLocal(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--text-secondary)] mb-1">Countdown Title</label>
                    <input
                      type="text"
                      value={examLabel}
                      onChange={(e) => setExamLabel(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                    Message When Countdown Reaches Zero
                  </label>
                  <input
                    type="text"
                    value={examZeroMsg}
                    onChange={(e) => setExamZeroMsg(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)]"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  {examTargetLocal && (
                    <button
                      type="button"
                      onClick={() => setExamTargetLocal('')}
                      className="px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs"
                    >
                      Clear Date
                    </button>
                  )}
                  <button
                    type="submit"
                    className="px-4 py-1.5 rounded-lg bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold"
                  >
                    Save Countdown
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Role Assignment — Exclusive to Primary Super Administrator */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Class Roles & Permissions
              </h3>
              {!isSuperAdminRole(user.role) && (
                <span className="text-[11px] text-amber-700 dark:text-amber-400">
                  Only the Primary Super Admin can grant or revoke administrator roles.
                </span>
              )}
            </div>
            <div className="divide-y divide-[var(--border-color)]">
              {students.map((s) => (
                <div key={s.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <span className="font-medium">{s.full_name}</span>
                    <span className="text-[var(--text-secondary)] ml-2 tabular-nums">
                      {formatStudentNumberLabel(s.student_number)}
                    </span>
                  </div>
                  {s.role === 'super_admin' ? (
                    <span className="px-3 py-1 rounded-lg font-semibold bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] border border-[var(--accent-primary)]/40">
                      Super Admin (Protected)
                    </span>
                  ) : isSuperAdminRole(user.role) ? (
                    <button
                      type="button"
                      onClick={() => toggleRole(s.id, s.role === 'admin' ? 'student' : 'admin')}
                      className={`px-3 py-1 rounded-lg font-medium ${
                        s.role === 'admin'
                          ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                          : 'border border-[var(--border-color)]'
                      }`}
                    >
                      {s.role === 'admin' ? 'Revoke Admin' : 'Promote to Admin'}
                    </button>
                  ) : (
                    <span className="text-[var(--text-secondary)]">{formatRoleLabel(s.role)}</span>
                  )}
                </div>
              ))}
            </div>
          </div>

          <StudentNumberManager onUpdated={() => void loadExtras()} />

          {/* Admin-assisted Password Recovery (Super Admin Exclusive) */}
          {isSuperAdminRole(user.role) && (
            <form onSubmit={handleAdminPasswordReset} className="space-y-3 pt-3 border-t border-[var(--border-color)]">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Super Admin Student Password Recovery
              </h3>
              <div className="flex flex-wrap gap-2.5">
                <select
                  value={resetTargetId}
                  onChange={(e) => setResetTargetId(e.target.value)}
                  required
                  className="flex-1 min-w-[200px] px-3 py-2 text-xs rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
                >
                  <option value="">Select student...</option>
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.full_name} ({formatStudentNumberLabel(s.student_number)})
                    </option>
                  ))}
                </select>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={tempPassword}
                  onChange={(e) => setTempPassword(e.target.value)}
                  placeholder="Temporary password (8+ chars)"
                  className="px-3 py-2 text-xs rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold"
                >
                  Set Password
                </button>
              </div>
            </form>
          )}

          {/* Moderation Reports */}
          <div className="space-y-2.5 pt-3 border-t border-[var(--border-color)]">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Moderation Reports ({reports.length})
            </h3>
            {reports.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)]">No moderation reports submitted.</p>
            ) : (
              reports.map((r) => (
                <div key={r.id} className="p-3 rounded-xl bg-[var(--bg-input)] border border-[var(--border-color)] flex items-center justify-between gap-3 text-xs">
                  <div>
                    <span className="font-semibold">{r.target_type}</span> · Reported by {r.reporter_name} · {r.reason} ({r.status})
                  </div>
                  {r.status === 'open' && (
                    <div className="flex gap-1.5">
                      <button type="button" onClick={() => resolveReport(r.id, 'resolved')} className="px-2.5 py-1 rounded bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]">Resolve</button>
                      <button type="button" onClick={() => resolveReport(r.id, 'dismissed')} className="px-2.5 py-1 rounded border border-[var(--border-color)]">Dismiss</button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
