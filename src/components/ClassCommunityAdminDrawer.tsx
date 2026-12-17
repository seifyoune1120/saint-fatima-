import React, { useEffect, useState } from 'react';
import {
  Bell,
  BellOff,
  Check,
  Crown,
  History,
  Info,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  Upload,
  UserCheck,
  UserMinus,
  Users,
  VolumeX,
  X,
} from 'lucide-react';
import { apiRequest, uploadCommunityFileWithProgress } from '../lib/api';
import {
  saveClassCommunityGroupToFirestore,
  saveClassCommunityMemberStatusToFirestore,
  saveClassCommunityModeratorToFirestore,
} from '../lib/cloudPersistence';
import { formatRoleLabel, formatStudentNumberLabel } from '../lib/phone';
import type {
  ClassCommunityMember,
  ClassCommunityNotificationPrefs,
  ClassCommunityPermissions,
  ClassCommunitySettings,
  ModerationAuditEntry,
} from '../types';

interface ClassCommunityAdminDrawerProps {
  open: boolean;
  initialTab?: 'info' | 'notifications' | 'settings' | 'logs';
  activeGroupId?: string;
  isGirlsGroup?: boolean;
  group: ClassCommunitySettings;
  members: ClassCommunityMember[];
  totalMembersCount: number;
  onlineUserIds: string[];
  permissions: ClassCommunityPermissions;
  notificationPrefs: ClassCommunityNotificationPrefs;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onUpdateNotificationPrefs: (next: ClassCommunityNotificationPrefs) => Promise<void>;
  onOpenGirlsMembershipModal?: () => void;
}

export const ClassCommunityAdminDrawer: React.FC<ClassCommunityAdminDrawerProps> = ({
  open,
  initialTab = 'info',
  activeGroupId,
  isGirlsGroup,
  group,
  members,
  totalMembersCount,
  onlineUserIds,
  permissions,
  notificationPrefs,
  onClose,
  onRefresh,
  onUpdateNotificationPrefs,
  onOpenGirlsMembershipModal,
}) => {
  const groupId = activeGroupId || group.id || 'main_10d';
  const [tab, setTab] = useState<'info' | 'notifications' | 'settings' | 'logs'>(initialTab);
  const [memberSearch, setMemberSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Super Admin settings form
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description);
  const [avatarUrl, setAvatarUrl] = useState(group.avatar_url);
  const [allowStudentPosts, setAllowStudentPosts] = useState(group.allow_student_posts);
  const [allowFileSharing, setAllowFileSharing] = useState(group.allow_file_sharing);
  const [allowVoiceNotes, setAllowVoiceNotes] = useState(group.allow_voice_notes);
  const [allowPolls, setAllowPolls] = useState(group.allow_polls);
  const [allowReactions, setAllowReactions] = useState(group.allow_reactions);
  const [requireStudentNumber, setRequireStudentNumber] = useState(group.require_student_number_to_post);
  const [savingSettings, setSavingSettings] = useState(false);

  const [auditLogs, setAuditLogs] = useState<ModerationAuditEntry[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, open]);

  useEffect(() => {
    setName(group.name);
    setDescription(group.description);
    setAvatarUrl(group.avatar_url);
    setAllowStudentPosts(group.allow_student_posts);
    setAllowFileSharing(group.allow_file_sharing);
    setAllowVoiceNotes(group.allow_voice_notes);
    setAllowPolls(group.allow_polls);
    setAllowReactions(group.allow_reactions);
    setRequireStudentNumber(group.require_student_number_to_post);
  }, [group]);

  useEffect(() => {
    if (open && tab === 'logs' && permissions.canModerateMessages) {
      setLoadingLogs(true);
      void apiRequest<{ logs: ModerationAuditEntry[] }>(
        `/api/class-community/audit-logs?groupId=${encodeURIComponent(groupId)}`
      )
        .then((res) => setAuditLogs(res.logs || []))
        .catch(() => {})
        .finally(() => setLoadingLogs(false));
    }
  }, [open, tab, permissions.canModerateMessages, groupId]);

  if (!open) return null;

  const onlineSet = new Set(onlineUserIds);
  const filteredMembers = members.filter((m) => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      m.full_name.toLowerCase().includes(q) ||
      (m.student_number || '').toLowerCase().includes(q) ||
      m.role.toLowerCase().includes(q)
    );
  });

  async function toggleModerator(member: ClassCommunityMember) {
    setBusyId(member.id);
    setError('');
    setNotice('');
    try {
      const nextIsMod = !member.is_moderator;
      if (member.is_moderator) {
        await apiRequest(
          `/api/class-community/moderators/${member.id}?groupId=${encodeURIComponent(groupId)}`,
          { method: 'DELETE' }
        );
      } else {
        await apiRequest('/api/class-community/moderators', {
          method: 'POST',
          body: JSON.stringify({ userId: member.id, groupId }),
        });
      }
      await saveClassCommunityModeratorToFirestore({
        groupId,
        targetDocId: member.firebase_uid || member.id,
        internalUserId: member.id,
        isModerator: nextIsMod,
        fullName: member.full_name,
      });
      setNotice(
        nextIsMod
          ? `Assigned ${member.full_name} as Class Community Moderator.`
          : `Removed moderator role from ${member.full_name}.`
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update moderator status.');
    } finally {
      setBusyId(null);
    }
  }

  async function setMemberStatus(member: ClassCommunityMember, status: 'active' | 'muted' | 'removed') {
    setBusyId(member.id);
    setError('');
    setNotice('');
    const reason =
      status === 'active'
        ? 'Reinstated to Class Community'
        : status === 'muted'
          ? 'Muted in Class Community by moderation'
          : 'Removed from Class Community by administration';
    try {
      await apiRequest(`/api/class-community/members/${member.id}/status`, {
        method: 'POST',
        body: JSON.stringify({
          groupId,
          status,
          reason,
        }),
      });
      await saveClassCommunityMemberStatusToFirestore({
        groupId,
        targetDocId: member.firebase_uid || member.id,
        internalUserId: member.id,
        status,
        reason,
      });
      setNotice(`Updated ${member.full_name} status to ${status}.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update member status.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<{ group: ClassCommunitySettings }>('/api/class-community/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          groupId,
          name,
          description,
          avatar_url: avatarUrl,
          allow_student_posts: allowStudentPosts,
          allow_file_sharing: allowFileSharing,
          allow_voice_notes: allowVoiceNotes,
          allow_polls: allowPolls,
          allow_reactions: allowReactions,
          require_student_number_to_post: requireStudentNumber,
        }),
      });
      await saveClassCommunityGroupToFirestore({
        ...(res.group || {
          name,
          description,
          avatar_url: avatarUrl,
          allow_student_posts: allowStudentPosts,
          allow_file_sharing: allowFileSharing,
          allow_voice_notes: allowVoiceNotes,
          allow_polls: allowPolls,
          allow_reactions: allowReactions,
          require_student_number_to_post: requireStudentNumber,
        }),
        id: groupId,
        is_private: Boolean(isGirlsGroup || groupId === 'girls_10d'),
      });
      setNotice('Class Community group settings saved.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save group settings.');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleAvatarUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      const uploaded = await uploadCommunityFileWithProgress(file, file.name, 'file', undefined, groupId);
      setAvatarUrl(uploaded.fileUrl);
      setNotice('Group image uploaded. Save group settings to apply.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload group avatar.');
    }
  }

  async function togglePref(key: keyof ClassCommunityNotificationPrefs) {
    const next = { ...notificationPrefs, [key]: !notificationPrefs[key] };
    await onUpdateNotificationPrefs(next);
  }

  return (
    <div className="fixed inset-0 z-[70] bg-black/55 backdrop-blur-xs flex justify-end">
      <div className="w-full max-w-md bg-[var(--bg-card)] border-l border-[var(--border-color)] h-full flex flex-col shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--border-color)] flex items-center justify-between">
          <div>
            <h3 className="font-display text-base font-semibold text-[var(--text-heading)]">
              Group Info & Controls
            </h3>
            <p className="text-[11px] text-[var(--text-secondary)]">
              {group.name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="p-2 rounded-xl hover:bg-[var(--bg-secondary)] text-[var(--text-secondary)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-4 pt-3 pb-2 border-b border-[var(--border-color)] flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setTab('info')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
              tab === 'info'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                : 'bg-[var(--bg-secondary)]/70 text-[var(--text-secondary)] hover:text-[var(--text-main)]'
            }`}
          >
            <Info className="w-3.5 h-3.5" />
            <span>Members ({totalMembersCount})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('notifications')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
              tab === 'notifications'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                : 'bg-[var(--bg-secondary)]/70 text-[var(--text-secondary)] hover:text-[var(--text-main)]'
            }`}
          >
            <Bell className="w-3.5 h-3.5" />
            <span>Alerts</span>
          </button>
          {permissions.canEditSettings && (
            <button
              type="button"
              onClick={() => setTab('settings')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                tab === 'settings'
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                  : 'bg-[var(--bg-secondary)]/70 text-[var(--text-secondary)] hover:text-[var(--text-main)]'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              <span>Group Settings</span>
            </button>
          )}
          {permissions.canModerateMessages && (
            <button
              type="button"
              onClick={() => setTab('logs')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                tab === 'logs'
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                  : 'bg-[var(--bg-secondary)]/70 text-[var(--text-secondary)] hover:text-[var(--text-main)]'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>Audit Log</span>
            </button>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-400">
              {error}
            </div>
          )}
          {notice && (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300">
              {notice}
            </div>
          )}

          {tab === 'info' && (
            <div className="space-y-4">
              <div className="rounded-2xl bg-[var(--bg-secondary)]/55 border border-[var(--border-color)] p-4 flex flex-col items-center text-center">
                <img
                  src={group.avatar_url}
                  alt={group.name}
                  className="w-20 h-20 rounded-2xl object-cover border-2 border-[var(--accent-primary)]/40 shadow-md mb-3"
                />
                <h4 className="font-display text-base font-bold text-[var(--text-heading)]">{group.name}</h4>
                <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                  {group.description}
                </p>
                <div className="flex items-center gap-3 mt-3 text-[11px] font-semibold">
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border-color)] text-[var(--text-main)]">
                    <Users className="w-3.5 h-3.5 text-[var(--text-link)]" />
                    <span>{totalMembersCount} members</span>
                  </span>
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                    <span>{onlineUserIds.length} online</span>
                  </span>
                </div>
                {(isGirlsGroup || groupId === 'girls_10d') && permissions.isSuperAdmin && onOpenGirlsMembershipModal && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenGirlsMembershipModal();
                    }}
                    className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#0B1B3A] text-[#F3D37A] border border-[#D4AF37]/40 text-xs font-semibold hover:bg-[#14264E] transition-colors"
                  >
                    <Crown className="w-3.5 h-3.5" />
                    <span>Manage Permitted Girls Group Members</span>
                  </button>
                )}
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                  placeholder="Search classmates or student number..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-[var(--bg-input)] border border-[var(--border-color)] text-xs text-[var(--text-main)]"
                />
              </div>

              <div className="space-y-2">
                {filteredMembers.map((m) => {
                  const online = onlineSet.has(m.id);
                  const canManageThisUser =
                    permissions.canManageMembers &&
                    m.role !== 'super_admin' &&
                    (permissions.isSuperAdmin || m.role !== 'admin');

                  return (
                    <div
                      key={m.id}
                      className="p-3 rounded-xl bg-[var(--bg-main)]/75 border border-[var(--border-color)] flex items-center justify-between gap-2.5"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="relative shrink-0">
                          <img
                            src={m.avatar_url || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
                            alt={m.full_name}
                            className="w-9 h-9 rounded-full object-cover border border-[var(--border-color)]"
                          />
                          {online && (
                            <span
                              title="Online"
                              className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-500 border-2 border-[var(--bg-card)]"
                            />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="text-xs font-semibold text-[var(--text-main)] truncate">
                              {m.full_name}
                            </p>
                            {m.role === 'super_admin' && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
                                <Crown className="w-2.5 h-2.5" />
                                <span>Super Admin</span>
                              </span>
                            )}
                            {m.role === 'admin' && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-700 dark:text-blue-300 text-[10px] font-bold">
                                <Shield className="w-2.5 h-2.5" />
                                <span>Admin</span>
                              </span>
                            )}
                            {m.is_moderator && m.role !== 'super_admin' && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                                <ShieldCheck className="w-2.5 h-2.5" />
                                <span>Moderator</span>
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[var(--text-secondary)] truncate">
                            {formatStudentNumberLabel(m.student_number)} • {formatRoleLabel(m.role)}
                            {m.membership_status !== 'active' && (
                              <span className="ml-1 text-rose-500 font-semibold uppercase">
                                ({m.membership_status})
                              </span>
                            )}
                          </p>
                        </div>
                      </div>

                      {canManageThisUser && (
                        <div className="flex items-center gap-1 shrink-0">
                          {permissions.canManageModerators && (
                            <button
                              type="button"
                              disabled={busyId === m.id}
                              onClick={() => void toggleModerator(m)}
                              title={m.is_moderator ? 'Revoke moderator' : 'Make moderator'}
                              className={`p-1.5 rounded-lg border text-xs transition-colors ${
                                m.is_moderator
                                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                                  : 'border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-main)]'
                              }`}
                            >
                              <ShieldCheck className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busyId === m.id}
                            onClick={() =>
                              void setMemberStatus(m, m.membership_status === 'muted' ? 'active' : 'muted')
                            }
                            title={m.membership_status === 'muted' ? 'Unmute member' : 'Mute member'}
                            className={`p-1.5 rounded-lg border text-xs transition-colors ${
                              m.membership_status === 'muted'
                                ? 'border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                                : 'border-[var(--border-color)] text-[var(--text-secondary)] hover:text-amber-600'
                            }`}
                          >
                            <VolumeX className="w-3.5 h-3.5" />
                          </button>
                          {(permissions.isSuperAdmin || permissions.isAdmin) && (
                            <button
                              type="button"
                              disabled={busyId === m.id}
                              onClick={() =>
                                void setMemberStatus(m, m.membership_status === 'removed' ? 'active' : 'removed')
                              }
                              title={m.membership_status === 'removed' ? 'Reinstate member' : 'Remove from group'}
                              className={`p-1.5 rounded-lg border text-xs transition-colors ${
                                m.membership_status === 'removed'
                                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-600'
                                  : 'border-[var(--border-color)] text-[var(--text-secondary)] hover:text-rose-600'
                              }`}
                            >
                              {m.membership_status === 'removed' ? (
                                <UserCheck className="w-3.5 h-3.5" />
                              ) : (
                                <UserMinus className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'notifications' && (
            <div className="space-y-3">
              <p className="text-xs text-[var(--text-secondary)]">
                Customize how you receive Class Community notifications inside your Notification Center.
              </p>

              {(
                [
                  {
                    key: 'muteAll',
                    title: 'Mute all Class Community notifications',
                    desc: 'Silence new messages, polls, files, and mentions for this group.',
                    icon: <BellOff className="w-4 h-4 text-rose-500" />,
                  },
                  {
                    key: 'notifyMentions',
                    title: '@Mentions',
                    desc: 'Always alert me when a classmate mentions me.',
                  },
                  {
                    key: 'notifyReplies',
                    title: 'Replies to my messages',
                    desc: 'Notify when someone quotes or replies to my message.',
                  },
                  {
                    key: 'notifyPolls',
                    title: 'New polls',
                    desc: 'Notify when a new class poll is posted.',
                  },
                  {
                    key: 'notifyPins',
                    title: 'Pinned & Important messages',
                    desc: 'Notify when an admin or moderator pins a message.',
                  },
                  {
                    key: 'notifyFiles',
                    title: 'Shared study files',
                    desc: 'Notify when PDFs, slides, or notes are shared.',
                  },
                  {
                    key: 'notifyMessages',
                    title: 'General group messages',
                    desc: 'Throttled summary alerts for active group conversations.',
                  },
                ] as Array<{
                  key: keyof ClassCommunityNotificationPrefs;
                  title: string;
                  desc: string;
                  icon?: React.ReactNode;
                }>
              ).map((item) => {
                const enabled = notificationPrefs[item.key];
                const disabledSub = item.key !== 'muteAll' && notificationPrefs.muteAll;
                return (
                  <button
                    key={item.key}
                    type="button"
                    disabled={disabledSub}
                    onClick={() => void togglePref(item.key)}
                    className={`w-full text-left p-3.5 rounded-xl border border-[var(--border-color)] flex items-center justify-between gap-3 transition-colors ${
                      disabledSub
                        ? 'opacity-50 cursor-not-allowed bg-[var(--bg-main)]/40'
                        : 'bg-[var(--bg-main)]/75 hover:bg-[var(--bg-secondary)]/50'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[var(--text-main)] flex items-center gap-1.5">
                        {item.icon}
                        <span>{item.title}</span>
                      </p>
                      <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">{item.desc}</p>
                    </div>
                    <span
                      className={`w-10 h-5.5 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
                        enabled ? 'bg-[var(--btn-primary-bg)] justify-end' : 'bg-[var(--border-color)] justify-start'
                      }`}
                    >
                      <span className="w-4.5 h-4.5 rounded-full bg-white shadow flex items-center justify-center">
                        {enabled && <Check className="w-2.5 h-2.5 text-[var(--btn-primary-bg)]" />}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {tab === 'settings' && permissions.canEditSettings && (
            <form onSubmit={handleSaveSettings} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-main)] mb-1">
                  Group Name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={120}
                  className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-input)] border border-[var(--border-color)] text-xs text-[var(--text-main)]"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-main)] mb-1">
                  Group Description
                </label>
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  maxLength={600}
                  rows={3}
                  className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-input)] border border-[var(--border-color)] text-xs text-[var(--text-main)]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-main)] mb-1">
                  Group Profile Image
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={avatarUrl}
                    onChange={(e) => setAvatarUrl(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-xl bg-[var(--bg-input)] border border-[var(--border-color)] text-xs text-[var(--text-main)]"
                  />
                  <label className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-secondary)] text-xs font-semibold text-[var(--text-main)] cursor-pointer hover:opacity-90">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload</span>
                    <input
                      type="file"
                      accept=".png,.jpg,.jpeg,.webp"
                      onChange={handleAvatarUpload}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <p className="text-xs font-semibold text-[var(--text-main)]">Group Permissions</p>
                {[
                  { label: 'Allow students to send messages', val: allowStudentPosts, set: setAllowStudentPosts },
                  { label: 'Allow file sharing (PDF, Word, PPT, Excel, Images)', val: allowFileSharing, set: setAllowFileSharing },
                  { label: 'Allow voice messages', val: allowVoiceNotes, set: setAllowVoiceNotes },
                  { label: 'Allow students to create polls', val: allowPolls, set: setAllowPolls },
                  { label: 'Allow emoji reactions', val: allowReactions, set: setAllowReactions },
                  { label: 'Require assigned Student Number to post', val: requireStudentNumber, set: setRequireStudentNumber },
                ].map((item, idx) => (
                  <label
                    key={idx}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[var(--bg-main)]/75 border border-[var(--border-color)] text-xs text-[var(--text-main)] cursor-pointer"
                  >
                    <span>{item.label}</span>
                    <input
                      type="checkbox"
                      checked={item.val}
                      onChange={(e) => item.set(e.target.checked)}
                    />
                  </label>
                ))}
              </div>

              <button
                type="submit"
                disabled={savingSettings}
                className="w-full py-2.5 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold disabled:opacity-60"
              >
                {savingSettings ? 'Saving Group Settings...' : 'Save Group Settings'}
              </button>
            </form>
          )}

          {tab === 'logs' && permissions.canModerateMessages && (
            <div className="space-y-2.5">
              {loadingLogs ? (
                <p className="text-xs text-[var(--text-secondary)]">Loading audit trail...</p>
              ) : auditLogs.length === 0 ? (
                <p className="text-xs text-[var(--text-secondary)]">No Class Community moderation actions recorded yet.</p>
              ) : (
                auditLogs.map((log) => (
                  <div
                    key={log.id}
                    className="p-3 rounded-xl bg-[var(--bg-main)]/75 border border-[var(--border-color)] text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--text-main)]">
                        {log.action_performed.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[10px] text-[var(--text-secondary)]">
                        {new Date(log.created_at).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      By <span className="font-medium text-[var(--text-main)]">{log.admin_name}</span>
                      {log.affected_user_name ? ` → ${log.affected_user_name}` : ''}
                    </p>
                    <p className="text-[11px] text-[var(--text-secondary)] italic">{log.reason}</p>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
