import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Crown,
  Eye,
  FileText,
  Lock,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { logAdminAuditToFirestore, saveStudyGroupToFirestore } from '../lib/cloudPersistence';
import { syncCommunitySettingsToFirestore } from '../lib/firebase';
import { formatRoleLabel, formatStudentNumberLabel, isSuperAdminRole } from '../lib/phone';
import type {
  CommunitySettings,
  DirectMessageItem,
  GroupFile,
  GroupMember,
  GroupMessage,
  SuperAdminCommunityOverview,
  UserProfile,
} from '../types';

interface SuperAdminCommunityManagerProps {
  user: UserProfile;
  onSync?: () => void;
}

type SubTab = 'accounts' | 'direct-messages' | 'groups' | 'restore' | 'settings' | 'audit';

interface DmThreadOverview {
  id: string;
  user_a_id: string;
  user_b_id: string;
  user_a_name: string;
  user_a_number: string | null;
  user_b_name: string;
  user_b_number: string | null;
  total_messages: number;
  deleted_messages: number;
  last_message_at: string;
}

export const SuperAdminCommunityManager: React.FC<SuperAdminCommunityManagerProps> = ({
  user,
  onSync,
}) => {
  if (!isSuperAdminRole(user.role)) {
    return (
      <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-red-200 dark:border-red-900 p-8 text-center space-y-2">
        <ShieldAlert className="w-8 h-8 text-red-600 mx-auto" />
        <h2 className="font-display text-base font-bold">Super Administrator Clearance Required</h2>
        <p className="text-xs text-slate-500 dark:text-zinc-400">
          Only the verified Primary Super Administrator can access complete community oversight, private safety inspections, and platform community settings.
        </p>
      </div>
    );
  }

  const [subTab, setSubTab] = useState<SubTab>('accounts');
  const [overview, setOverview] = useState<SuperAdminCommunityOverview | null>(null);
  const [dmThreads, setDmThreads] = useState<DmThreadOverview[]>([]);
  const [loading, setLoading] = useState(true);

  const [studentSearch, setStudentSearch] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [statusReason, setStatusReason] = useState('');
  const [restrictHours, setRestrictHours] = useState(24);

  // DM inspection state
  const [dmInspectReason, setDmInspectReason] = useState('Safety and harassment report verification');
  const [inspectedConv, setInspectedConv] = useState<{
    conversation: { id: string; user_a_name: string; user_b_name: string };
    messages: DirectMessageItem[];
  } | null>(null);

  // Group inspection state
  const [inspectedGroup, setInspectedGroup] = useState<{
    group: { id: string; name: string; creator_name: string; is_archived?: number };
    members: GroupMember[];
    messages: GroupMessage[];
    files: GroupFile[];
  } | null>(null);
  const [groupActionReason, setGroupActionReason] = useState('');

  // Settings form
  const [settingsForm, setSettingsForm] = useState<CommunitySettings>({
    community_privacy_notice: '',
    community_direct_messaging_enabled: true,
    community_group_creation_enabled: true,
    community_file_sharing_enabled: true,
    community_regular_admin_can_restrict: true,
    community_regular_admin_can_manage_groups: true,
  });

  const [auditSearch, setAuditSearch] = useState('');
  const [confirmModal, setConfirmModal] = useState<{
    title: string;
    description: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function loadAll() {
    setLoading(true);
    try {
      const [ov, dms] = await Promise.all([
        apiRequest<SuperAdminCommunityOverview>('/api/super-admin/community/overview'),
        apiRequest<{ threads: DmThreadOverview[] }>('/api/super-admin/community/direct-messages'),
      ]);
      setOverview(ov);
      setSettingsForm(ov.settings);
      setDmThreads(dms.threads);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Community Management overview.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function updateStudentCommunityStatus(
    userId: string,
    communityStatus: 'active' | 'restricted' | 'suspended',
    messagingBlocked: boolean,
    reason: string
  ) {
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/super-admin/community/users/${userId}/status`, {
        method: 'POST',
        body: JSON.stringify({
          communityStatus,
          messagingBlocked,
          restrictHours,
          reason,
        }),
      });
      setStatusReason('');
      setSelectedStudentId('');
      setNotice(`Updated community status to "${communityStatus}".`);
      await loadAll();
      onSync?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update user community status.');
    }
  }

  async function inspectDirectThread(conversationId: string) {
    setError('');
    if (dmInspectReason.trim().length < 4) {
      setError('Enter a clear safety/moderation inspection reason (at least 4 characters).');
      return;
    }
    try {
      const res = await apiRequest<{
        conversation: { id: string; user_a_name: string; user_b_name: string };
        messages: DirectMessageItem[];
      }>(
        `/api/super-admin/community/direct-messages/${conversationId}?reason=${encodeURIComponent(
          dmInspectReason.trim()
        )}`
      );
      setInspectedConv(res);
      setNotice('Safety inspection recorded in permanent audit log.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not inspect direct message thread.');
    }
  }

  async function deleteDmBySuperAdmin(msgId: string) {
    try {
      await apiRequest(`/api/messages/${msgId}`, {
        method: 'DELETE',
        body: JSON.stringify({ reason: dmInspectReason || 'Removed during Super Admin safety inspection' }),
      });
      if (inspectedConv) await inspectDirectThread(inspectedConv.conversation.id);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove direct message.');
    }
  }

  async function inspectStudyGroup(groupId: string) {
    setError('');
    try {
      const res = await apiRequest<{
        group: { id: string; name: string; creator_name: string; is_archived?: number };
        members: GroupMember[];
        messages: GroupMessage[];
        files: GroupFile[];
      }>(`/api/super-admin/community/groups/${groupId}/inspection?reason=Super+Admin+community+review`);
      setInspectedGroup(res);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not inspect study group.');
    }
  }

  async function archiveOrRestoreGroup(groupId: string, archive: boolean) {
    setError('');
    setNotice('');
    try {
      const targetGroup = (overview?.groups || []).find((g) => g.id === groupId);
      await apiRequest(`/api/super-admin/community/groups/${groupId}/${archive ? 'archive' : 'restore'}`, {
        method: 'POST',
        body: JSON.stringify({
          reason: groupActionReason.trim() || (archive ? 'Archived by Super Administrator' : 'Restored by Super Administrator'),
        }),
      });
      await Promise.all([
        saveStudyGroupToFirestore({
          id: groupId,
          name: targetGroup?.name || inspectedGroup?.group.name || 'Study Group',
          is_archived: archive ? 1 : 0,
        }),
        logAdminAuditToFirestore({
          adminRole: 'super_admin',
          actionType: archive ? 'archive_group' : 'restore_group',
          entityType: 'study_group',
          entityId: groupId,
          summary: `${archive ? 'Archived' : 'Restored'} study group ${targetGroup?.name || groupId}`,
        }),
      ]);
      setGroupActionReason('');
      setNotice(archive ? 'Study group archived.' : 'Study group restored.');
      await loadAll();
      if (inspectedGroup?.group.id === groupId) await inspectStudyGroup(groupId);
      onSync?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update study group archive state.');
    }
  }

  async function deleteGroupPermanently(groupId: string) {
    setError('');
    setNotice('');
    try {
      const targetGroup = (overview?.groups || []).find((g) => g.id === groupId);
      await apiRequest(`/api/study-groups/${groupId}`, { method: 'DELETE' });
      await Promise.all([
        saveStudyGroupToFirestore({
          id: groupId,
          name: targetGroup?.name || inspectedGroup?.group.name || 'Study Group',
        }, true),
        logAdminAuditToFirestore({
          adminRole: 'super_admin',
          actionType: 'soft_delete',
          entityType: 'study_group',
          entityId: groupId,
          summary: `Archived study group ${targetGroup?.name || groupId}`,
        }),
      ]);
      if (inspectedGroup?.group.id === groupId) setInspectedGroup(null);
      setNotice('Study group archived and logged in Recovery Vault.');
      await loadAll();
      onSync?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete study group.');
    }
  }

  async function removeGroupMember(groupId: string, userId: string, name: string) {
    try {
      await apiRequest(`/api/moderation/groups/${groupId}/members/remove`, {
        method: 'POST',
        body: JSON.stringify({ userId, reason: `Removed ${name} by Super Administrator` }),
      });
      setNotice(`Removed ${name} from group.`);
      await inspectStudyGroup(groupId);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove member.');
    }
  }

  async function restoreContentItem(
    targetType: 'group_message' | 'group_file' | 'direct_message' | 'study_group',
    targetId: string
  ) {
    setError('');
    setNotice('');
    try {
      await apiRequest('/api/super-admin/community/restore', {
        method: 'POST',
        body: JSON.stringify({
          targetType,
          targetId,
          reason: 'Content restored by Super Administrator after review',
        }),
      });
      if (targetType === 'study_group') {
        await saveStudyGroupToFirestore({ id: targetId, is_archived: 0 }, false);
      }
      await logAdminAuditToFirestore({
        adminRole: 'super_admin',
        actionType: 'restore',
        entityType: targetType,
        entityId: targetId,
        summary: `Restored ${targetType} (${targetId})`,
      });
      setNotice('Content restored successfully and recorded in audit log.');
      await loadAll();
      if (inspectedConv) await inspectDirectThread(inspectedConv.conversation.id);
      onSync?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Restore failed.');
    }
  }

  async function saveCommunitySettings(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<{ settings: CommunitySettings }>('/api/super-admin/community/settings', {
        method: 'PATCH',
        body: JSON.stringify(settingsForm),
      });
      await syncCommunitySettingsToFirestore(res.settings);
      setSettingsForm(res.settings);
      setNotice('Community governance settings and privacy notice updated permanently.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save community settings.');
    }
  }

  const filteredStudents = (overview?.students || []).filter((s) =>
    !studentSearch.trim()
      ? true
      : s.full_name.toLowerCase().includes(studentSearch.toLowerCase()) ||
        s.email.toLowerCase().includes(studentSearch.toLowerCase()) ||
        (s.student_number || '').toLowerCase().includes(studentSearch.toLowerCase())
  );

  const filteredAudit = (overview?.auditLogs || []).filter((l) =>
    !auditSearch.trim()
      ? true
      : l.admin_name.toLowerCase().includes(auditSearch.toLowerCase()) ||
        l.action_performed.toLowerCase().includes(auditSearch.toLowerCase()) ||
        (l.affected_user_name || '').toLowerCase().includes(auditSearch.toLowerCase()) ||
        l.reason.toLowerCase().includes(auditSearch.toLowerCase())
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="rounded-2xl bg-gradient-to-r from-[#0B1B3A] to-[#132954] text-white border border-[#D4AF37]/40 p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-[11px] font-semibold tracking-wider text-[#F3D37A]">
            <Crown className="w-4 h-4" />
            <span>SUPER ADMIN — COMPLETE COMMUNITY CONTROL</span>
          </div>
          <h2 className="font-display text-xl font-bold">Community Management &amp; Safety Oversight</h2>
          <p className="text-xs text-slate-300">
            Manage community access, inspect reported or safety-flagged chats, archive/restore groups, configure policies, and audit all admin actions.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-[#D4AF37]/40 text-xs font-semibold text-[#F3D37A]"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh All</span>
        </button>
      </div>

      {/* Confirmation Modal */}
      {confirmModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-6 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-red-600 shrink-0" />
              <div>
                <h3 className="font-display text-base font-bold">{confirmModal.title}</h3>
                <p className="text-xs text-slate-600 dark:text-zinc-400 mt-1">{confirmModal.description}</p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const fn = confirmModal.onConfirm;
                  setConfirmModal(null);
                  await fn();
                }}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
              >
                Confirm Action
              </button>
            </div>
          </div>
        </div>
      )}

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

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-1.5 p-1.5 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800">
        {[
          { id: 'accounts' as SubTab, label: 'Accounts & Suspensions', icon: Users },
          { id: 'direct-messages' as SubTab, label: 'Direct Messages Inspector', icon: MessageSquare },
          { id: 'groups' as SubTab, label: 'All Study Groups', icon: Archive },
          { id: 'restore' as SubTab, label: 'Restore Content', icon: RotateCcw },
          { id: 'settings' as SubTab, label: 'Community Settings', icon: Settings },
          { id: 'audit' as SubTab, label: 'Admin Actions & Audit Log', icon: ShieldCheck },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition-colors ${
                active
                  ? 'bg-[#0B1B3A] text-[#F3D37A] border border-[#D4AF37]/40'
                  : 'text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* SUBTAB 1: ACCOUNTS & COMMUNITY RESTRICTIONS */}
      {subTab === 'accounts' && (
        <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-bold">Student Community &amp; Messaging Access</h3>
              <p className="text-xs text-slate-500">
                Suspend community access, block direct/group messaging, or restore accounts.
              </p>
            </div>
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={studentSearch}
                onChange={(e) => setStudentSearch(e.target.value)}
                placeholder="Search student name, email, or number..."
                className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-zinc-800">
            {filteredStudents.map((s) => (
              <div key={s.id} className="py-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <img
                      src={s.avatar_url || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
                      alt={s.full_name}
                      referrerPolicy="no-referrer"
                      className="w-9 h-9 rounded-xl object-cover shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate">{s.full_name}</div>
                      <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                        {formatRoleLabel(s.role)} · {formatStudentNumberLabel(s.student_number)} · {s.moderation_warnings} warnings
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-2.5 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                        s.community_status === 'suspended'
                          ? 'bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300'
                          : s.community_status === 'restricted' || s.messaging_blocked === 1
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                          : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                      }`}
                    >
                      {s.community_status}
                      {s.messaging_blocked === 1 ? ' · msg blocked' : ''}
                    </span>

                    {s.role !== 'super_admin' && (
                      <button
                        type="button"
                        onClick={() => setSelectedStudentId(selectedStudentId === s.id ? '' : s.id)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs font-medium"
                      >
                        Manage Access
                      </button>
                    )}
                  </div>
                </div>

                {selectedStudentId === s.id && (
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <input
                        type="text"
                        value={statusReason}
                        onChange={(e) => setStatusReason(e.target.value)}
                        placeholder="Reason for restriction / suspension (required for limits)..."
                        className="sm:col-span-2 px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                      />
                      <select
                        value={restrictHours}
                        onChange={(e) => setRestrictHours(Number(e.target.value))}
                        className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                      >
                        <option value={24}>Temporary: 24 hours</option>
                        <option value={72}>Temporary: 3 days</option>
                        <option value={168}>Temporary: 7 days</option>
                        <option value={720}>Temporary: 30 days</option>
                      </select>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmModal({
                            title: `Suspend Community Access for ${s.full_name}?`,
                            description: 'This suspends study group participation and direct messaging until restored.',
                            onConfirm: () => updateStudentCommunityStatus(s.id, 'suspended', true, statusReason),
                          })
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold"
                      >
                        <Lock className="w-3.5 h-3.5" />
                        <span>Suspend Community</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmModal({
                            title: `Block Messaging for ${s.full_name}?`,
                            description: 'Blocks sending group and direct messages while keeping other learning features accessible.',
                            onConfirm: () => updateStudentCommunityStatus(s.id, 'restricted', true, statusReason),
                          })
                        }
                        className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold"
                      >
                        Block Messaging ({restrictHours}h)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void updateStudentCommunityStatus(
                            s.id,
                            'active',
                            false,
                            statusReason || 'Full community access restored'
                          )
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                        <span>Restore Full Access</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SUBTAB 2: DIRECT MESSAGES SAFETY INSPECTOR */}
      {subTab === 'direct-messages' && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 p-4 text-xs text-amber-800 dark:text-amber-200 space-y-2">
            <div className="font-semibold">Legitimate Safety Moderation &amp; Logged Inspection Policy</div>
            <p>
              Opening any 1-to-1 conversation records an immutable <code>inspect_direct_messages</code> audit entry with your verified Super Admin UID and inspection reason.
            </p>
            <input
              type="text"
              value={dmInspectReason}
              onChange={(e) => setDmInspectReason(e.target.value)}
              placeholder="Required safety/moderation reason before opening a direct message thread..."
              className="w-full px-3 py-2 rounded-xl border border-amber-300 dark:border-amber-800 bg-white dark:bg-zinc-950 text-slate-900 dark:text-white"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl divide-y divide-slate-100 dark:divide-zinc-800 max-h-[520px] overflow-y-auto">
              {dmThreads.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">No direct message conversations exist yet.</div>
              ) : (
                dmThreads.map((t) => (
                  <div key={t.id} className="p-4 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate">
                        {t.user_a_name} ↔ {t.user_b_name}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {t.total_messages} messages ({t.deleted_messages} deleted)
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void inspectDirectThread(t.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0B1B3A] text-[#F3D37A] text-xs font-semibold shrink-0"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Inspect</span>
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="lg:col-span-7 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-5">
              {inspectedConv ? (
                <div className="space-y-3">
                  <div className="border-b border-slate-100 dark:border-zinc-800 pb-3">
                    <h3 className="font-display text-sm font-bold">
                      {inspectedConv.conversation.user_a_name} &amp; {inspectedConv.conversation.user_b_name}
                    </h3>
                    <p className="text-[11px] text-slate-500">Showing active and soft-deleted messages</p>
                  </div>
                  <div className="space-y-2.5 max-h-[420px] overflow-y-auto">
                    {inspectedConv.messages.map((m) => (
                      <div
                        key={m.id}
                        className={`p-3 rounded-xl border text-xs ${
                          m.is_deleted
                            ? 'bg-red-50/70 dark:bg-red-950/20 border-red-200 dark:border-red-900'
                            : 'bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-800'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="font-semibold">
                            {m.sender_name}{' '}
                            {m.is_deleted === 1 && <span className="text-red-600">(Deleted: {m.deleted_reason})</span>}
                          </span>
                          <div className="flex items-center gap-2">
                            {m.is_deleted === 1 ? (
                              <button
                                type="button"
                                onClick={() => void restoreContentItem('direct_message', m.id)}
                                className="text-blue-600 font-semibold hover:underline"
                              >
                                Restore
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void deleteDmBySuperAdmin(m.id)}
                                className="text-red-600 font-semibold hover:underline"
                              >
                                Remove
                              </button>
                            )}
                          </div>
                        </div>
                        <p className="whitespace-pre-wrap">{m.content}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="py-16 text-center text-xs text-slate-500">
                  Select a direct-message conversation on the left to inspect it for safety moderation.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 3: ALL STUDY GROUPS & ARCHIVE CONTROL */}
      {subTab === 'groups' && (
        <div className="space-y-4">
          <input
            type="text"
            value={groupActionReason}
            onChange={(e) => setGroupActionReason(e.target.value)}
            placeholder="Optional reason for archiving/restoring a study group..."
            className="w-full px-3.5 py-2.5 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
          />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl divide-y divide-slate-100 dark:divide-zinc-800">
              {(overview?.groups || []).map((g) => (
                <div key={g.id} className="p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-bold truncate flex items-center gap-2">
                        <span>{g.name}</span>
                        {g.is_archived === 1 && (
                          <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px]">Archived</span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        By {g.creator_name} · {g.member_count} members · {g.message_count} active / {g.deleted_message_count || 0} deleted
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => void inspectStudyGroup(g.id)}
                      className="px-2.5 py-1 rounded-lg bg-[#0B1B3A] text-[#F3D37A] text-xs font-semibold"
                    >
                      Inspect Chat &amp; Members
                    </button>
                    {g.is_archived === 1 ? (
                      <button
                        type="button"
                        onClick={() => void archiveOrRestoreGroup(g.id, false)}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                      >
                        Restore Group
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void archiveOrRestoreGroup(g.id, true)}
                        className="px-2.5 py-1 rounded-lg border border-amber-300 text-amber-700 text-xs font-semibold"
                      >
                        Archive
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmModal({
                          title: `Permanently Delete "${g.name}"?`,
                          description: 'This permanently deletes the study group and its nested messages/files.',
                          onConfirm: () => deleteGroupPermanently(g.id),
                        })
                      }
                      className="px-2.5 py-1 rounded-lg border border-red-200 text-red-600 text-xs font-semibold"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="lg:col-span-7 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 space-y-4">
              {inspectedGroup ? (
                <>
                  <div>
                    <h3 className="font-display text-base font-bold">{inspectedGroup.group.name}</h3>
                    <p className="text-xs text-slate-500">Created by {inspectedGroup.group.creator_name}</p>
                  </div>
                  <div className="space-y-2">
                    <div className="text-xs font-semibold">Members ({inspectedGroup.members.length})</div>
                    <div className="flex flex-wrap gap-2">
                      {inspectedGroup.members.map((m) => (
                        <div
                          key={m.id}
                          className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-zinc-800 text-xs"
                        >
                          <span>{m.full_name}</span>
                          {m.account_role !== 'super_admin' && (
                            <button
                              type="button"
                              onClick={() => void removeGroupMember(inspectedGroup.group.id, m.id, m.full_name)}
                              className="text-red-600 font-bold"
                              title="Remove member"
                            >
                              ×
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    <div className="text-xs font-semibold">Messages ({inspectedGroup.messages.length})</div>
                    {inspectedGroup.messages.map((msg) => (
                      <div key={msg.id} className="p-2.5 rounded-lg bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-xs">
                        <span className="font-semibold">{msg.sender_name}: </span>
                        <span>{msg.content}</span>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="py-16 text-center text-xs text-slate-500">
                  Select a study group to inspect its complete message feed, uploaded files, and membership.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 4: RESTORABLE CONTENT VAULT */}
      {subTab === 'restore' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 space-y-3">
            <h3 className="font-display text-sm font-bold flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-blue-600" />
              <span>Deleted Group Messages ({overview?.deletedItems.groupMessages.length || 0})</span>
            </h3>
            <div className="space-y-2.5 max-h-96 overflow-y-auto">
              {(overview?.deletedItems.groupMessages || []).map((m) => (
                <div key={m.id} className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-xs space-y-1.5">
                  <div className="font-semibold">{m.sender_name} in {m.group_name}</div>
                  <p className="line-clamp-2 text-slate-600 dark:text-zinc-400">{m.content}</p>
                  <button
                    type="button"
                    onClick={() => void restoreContentItem('group_message', m.id)}
                    className="inline-flex items-center gap-1 text-blue-600 font-semibold hover:underline"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Restore Message</span>
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 space-y-3">
            <h3 className="font-display text-sm font-bold flex items-center gap-2">
              <FileText className="w-4 h-4 text-emerald-600" />
              <span>Deleted Group Files ({overview?.deletedItems.groupFiles.length || 0})</span>
            </h3>
            <div className="space-y-2.5 max-h-96 overflow-y-auto">
              {(overview?.deletedItems.groupFiles || []).map((f) => (
                <div key={f.id} className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-xs space-y-1.5">
                  <div className="font-semibold">{f.title} ({f.file_name})</div>
                  <div className="text-slate-500">{f.uploader_name} in {f.group_name}</div>
                  <button
                    type="button"
                    onClick={() => void restoreContentItem('group_file', f.id)}
                    className="inline-flex items-center gap-1 text-blue-600 font-semibold hover:underline"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Restore File</span>
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 space-y-3">
            <h3 className="font-display text-sm font-bold flex items-center gap-2">
              <Trash2 className="w-4 h-4 text-amber-600" />
              <span>Deleted Direct Messages ({overview?.deletedItems.directMessages.length || 0})</span>
            </h3>
            <div className="space-y-2.5 max-h-96 overflow-y-auto">
              {(overview?.deletedItems.directMessages || []).map((dm) => (
                <div key={dm.id} className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-xs space-y-1.5">
                  <div className="font-semibold">{dm.sender_name} → {dm.recipient_name}</div>
                  <p className="line-clamp-2 text-slate-600 dark:text-zinc-400">{dm.content}</p>
                  <button
                    type="button"
                    onClick={() => void restoreContentItem('direct_message', dm.id)}
                    className="inline-flex items-center gap-1 text-blue-600 font-semibold hover:underline"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Restore Message</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 5: COMMUNITY SETTINGS & PRIVACY NOTICE */}
      {subTab === 'settings' && (
        <form
          onSubmit={saveCommunitySettings}
          className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-6 space-y-5"
        >
          <div>
            <h3 className="font-display text-base font-bold">Community Feature Controls &amp; Privacy Notice</h3>
            <p className="text-xs text-slate-500">
              Configure class-wide community features, delegated Regular Admin capabilities, and the privacy disclosure shown to all students.
            </p>
          </div>

          <div className="space-y-3">
            {[
              {
                key: 'community_direct_messaging_enabled' as const,
                label: 'Enable Student Direct Messaging',
                desc: 'Allows students to exchange 1-to-1 private study messages.',
              },
              {
                key: 'community_group_creation_enabled' as const,
                label: 'Allow Students to Create Study Groups',
                desc: 'Allows students to open new peer revision groups.',
              },
              {
                key: 'community_file_sharing_enabled' as const,
                label: 'Allow Community File & Notes Uploads',
                desc: 'Allows PDF and worksheet sharing inside study groups and direct messages.',
              },
              {
                key: 'community_regular_admin_can_restrict' as const,
                label: 'Allow Regular Admins to Temporarily Restrict Messaging',
                desc: 'Lets delegated Regular Admins impose temporary (max 7-day) messaging limits on reported users.',
              },
              {
                key: 'community_regular_admin_can_manage_groups' as const,
                label: 'Allow Regular Admins to Manage Reported Group Membership',
                desc: 'Lets delegated Regular Admins remove disruptive members from reported study groups.',
              },
            ].map((item) => (
              <label
                key={item.key}
                className="flex items-start justify-between gap-4 p-3.5 rounded-xl border border-slate-200 dark:border-zinc-800 cursor-pointer hover:bg-slate-50 dark:hover:bg-zinc-950"
              >
                <div>
                  <div className="text-xs font-semibold">{item.label}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{item.desc}</div>
                </div>
                <input
                  type="checkbox"
                  checked={settingsForm[item.key]}
                  onChange={(e) => setSettingsForm((prev) => ({ ...prev, [item.key]: e.target.checked }))}
                  className="mt-1 h-4 w-4 accent-[#0B1B3A]"
                />
              </label>
            ))}
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5">Community Privacy Disclosure Notice</label>
            <textarea
              rows={3}
              required
              value={settingsForm.community_privacy_notice}
              onChange={(e) =>
                setSettingsForm((prev) => ({ ...prev, community_privacy_notice: e.target.value }))
              }
              className="w-full px-3.5 py-2.5 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              className="px-5 py-2.5 rounded-xl bg-[#0B1B3A] text-[#F3D37A] border border-[#D4AF37]/40 text-xs font-semibold"
            >
              Save Community Settings
            </button>
          </div>
        </form>
      )}

      {/* SUBTAB 6: ADMIN ACTIONS REVIEW & PERMANENT AUDIT LOG */}
      {subTab === 'audit' && (
        <div className="space-y-5">
          {/* Admin Activity Summary */}
          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 space-y-3">
            <h3 className="font-display text-sm font-bold">Administrator Action Accountability Summary</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {(overview?.adminActivitySummary || []).map((a) => (
                <div
                  key={`${a.admin_id}-${a.admin_role}`}
                  className="p-3.5 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold">{a.admin_name}</span>
                    <span className="px-2 py-0.5 rounded bg-[#0B1B3A] text-[#F3D37A] text-[10px]">
                      {a.admin_role}
                    </span>
                  </div>
                  <div className="text-slate-500 tabular-nums">{a.action_count} logged moderation actions</div>
                  <div className="text-[10px] text-slate-400">
                    Last: {new Date(a.last_action_at).toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Complete Immutable Audit Log */}
          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-bold">Permanent Moderation Audit Log</h3>
                <p className="text-[11px] text-slate-500">
                  Protected by SQLite database triggers &amp; Firestore append-only rules — entries cannot be edited or deleted.
                </p>
              </div>
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Filter by admin, action, student, or reason..."
                className="w-full sm:w-72 px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs whitespace-nowrap">
                <thead className="text-slate-500 border-b border-slate-200 dark:border-zinc-800">
                  <tr>
                    <th className="py-2 pr-3">Timestamp</th>
                    <th className="py-2 pr-3">Administrator</th>
                    <th className="py-2 pr-3">Action Performed</th>
                    <th className="py-2 pr-3">Target</th>
                    <th className="py-2 pr-3">Affected User</th>
                    <th className="py-2 pr-3">Case ID</th>
                    <th className="py-2">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                  {filteredAudit.map((log) => (
                    <tr key={log.id}>
                      <td className="py-2 pr-3 tabular-nums text-[11px] text-slate-500">
                        {new Date(log.created_at).toLocaleString()}
                      </td>
                      <td className="py-2 pr-3">
                        <div className="font-semibold">{log.admin_name}</div>
                        <div className="text-[10px] text-slate-400">
                          {log.admin_role} {log.admin_uid ? `· ${log.admin_uid.slice(0, 8)}…` : ''}
                        </div>
                      </td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-[#9A7418] dark:text-[#F3D37A]">
                        {log.action_performed}
                      </td>
                      <td className="py-2 pr-3 text-[11px]">
                        {log.target_type} ({log.target_id.slice(0, 12)})
                      </td>
                      <td className="py-2 pr-3">{log.affected_user_name || '—'}</td>
                      <td className="py-2 pr-3 font-mono text-[10px] text-slate-400">
                        {log.moderation_case_id ? log.moderation_case_id.slice(0, 10) : '—'}
                      </td>
                      <td className="py-2 max-w-xs truncate" title={log.reason}>
                        {log.reason}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
