import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Eye,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserMinus,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { saveModerationCaseToFirestore } from '../lib/cloudPersistence';
import { syncModerationAuditToFirestore } from '../lib/firebase';
import { formatRoleLabel, formatStudentNumberLabel } from '../lib/phone';
import type {
  GroupMember,
  ModerationCenterPayload,
  ModerationReportCase,
  UserProfile,
} from '../types';

interface CommunityModerationCenterProps {
  user: UserProfile;
  onSync?: () => void;
}

type PendingConfirm = {
  report: ModerationReportCase;
  action: 'remove_content' | 'restrict_messaging' | 'restore_content';
  title: string;
  description: string;
  notes: string;
  restrictHours: number;
};

export const CommunityModerationCenter: React.FC<CommunityModerationCenterProps> = ({
  user,
  onSync,
}) => {
  const [data, setData] = useState<ModerationCenterPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'escalated' | 'resolved' | 'dismissed'>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'message' | 'direct_message' | 'file' | 'group' | 'user' | 'community_message' | 'community_poll'>('all');
  const [notesByCase, setNotesByCase] = useState<Record<string, string>>({});
  const [hoursByCase, setHoursByCase] = useState<Record<string, number>>({});
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);

  const [inspectGroupId, setInspectGroupId] = useState<string | null>(null);
  const [inspectMembers, setInspectMembers] = useState<GroupMember[]>([]);
  const [inspectGroupName, setInspectGroupName] = useState('');

  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function loadCenter() {
    setLoading(true);
    try {
      const res = await apiRequest<ModerationCenterPayload>('/api/moderation/center');
      setData(res);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Community Moderation Center.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadCenter();
  }, []);

  async function executeAction(
    report: ModerationReportCase,
    action: 'approve' | 'remove_content' | 'warn_student' | 'restrict_messaging' | 'escalate' | 'dismiss' | 'restore_content',
    notesOverride?: string,
    hoursOverride?: number
  ) {
    setError('');
    setNotice('');
    const notes = (notesOverride ?? notesByCase[report.id] ?? '').trim();
    const restrictHours = hoursOverride ?? hoursByCase[report.id] ?? 24;
    try {
      await apiRequest(`/api/moderation/reports/${report.id}/action`, {
        method: 'POST',
        body: JSON.stringify({ action, notes, restrictHours }),
      });
      const nextStatus: 'open' | 'resolved' | 'dismissed' =
        action === 'dismiss'
          ? 'dismissed'
          : action === 'approve' || action === 'remove_content' || action === 'restore_content'
          ? 'resolved'
          : 'open';
      await Promise.all([
        syncModerationAuditToFirestore({
          logId: `case_${report.id}_${action}_${Date.now()}`,
          adminRole: data?.permissions.isSuperAdmin ? 'super_admin' : 'admin',
          actionType: action,
          targetType: report.target_type,
          targetId: report.target_id,
          affectedUserUid: report.reported_user_id || '',
          reason: notes || `Moderation action: ${action}`,
          moderationCaseId: report.id,
        }),
        saveModerationCaseToFirestore({
          id: report.id,
          targetType: report.target_type,
          targetId: report.target_id,
          reason: report.reason,
          status: nextStatus,
        }),
      ]);

      setNotice(`Moderation action "${action.replace('_', ' ')}" completed and permanently logged.`);
      setPendingConfirm(null);
      await loadCenter();
      onSync?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to execute moderation action.');
    }
  }

  async function openReportedGroupMembers(groupId: string, groupName: string) {
    setError('');
    try {
      const res = await apiRequest<{ members: GroupMember[] }>(`/api/study-groups/${groupId}/details`);
      setInspectGroupId(groupId);
      setInspectGroupName(groupName);
      setInspectMembers(res.members);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not inspect reported group members.');
    }
  }

  async function removeGroupMember(groupId: string, member: GroupMember) {
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/moderation/groups/${groupId}/members/remove`, {
        method: 'POST',
        body: JSON.stringify({
          userId: member.id,
          reason: `Removed from reported group "${inspectGroupName}" during moderation review`,
        }),
      });
      setNotice(`Removed ${member.full_name} from "${inspectGroupName}".`);
      await openReportedGroupMembers(groupId, inspectGroupName);
      await loadCenter();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove member from study group.');
    }
  }

  const reports = (data?.reports || []).filter((r) => {
    if (statusFilter !== 'all' && r.status !== statusFilter) return false;
    if (typeFilter !== 'all' && r.target_type !== typeFilter) return false;
    return true;
  });

  const permissions = data?.permissions;

  return (
    <div className="space-y-6">
      {/* Role Capability Banner */}
      <div className="rounded-2xl bg-[#0B1B3A] text-white border border-[#D4AF37]/40 p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-[11px] font-semibold tracking-wider text-[#F3D37A]">
            <ShieldCheck className="w-4 h-4" />
            <span>
              {permissions?.isSuperAdmin
                ? 'SUPER ADMIN MODERATION AUTHORITY (FULL ACCESS)'
                : 'REGULAR ADMIN MODERATION WORKSPACE (REPORT-SCOPED)'}
            </span>
          </div>
          <h2 className="font-display text-lg font-bold">Community Moderation Center</h2>
          <p className="text-xs text-slate-300">
            {permissions?.isSuperAdmin
              ? 'Full authority to review, remove, restore, warn, suspend, and audit all community reports.'
              : 'Review reported messages/files, warn students, apply temporary messaging limits, and escalate major cases to the Super Admin. Unrelated private DMs remain hidden.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadCenter()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-[#D4AF37]/40 text-xs font-semibold text-[#F3D37A]"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Queue</span>
        </button>
      </div>

      {/* Confirmation Dialog */}
      {pendingConfirm && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-6 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-red-600 shrink-0" />
              <div className="space-y-1">
                <h3 className="font-display text-base font-bold">{pendingConfirm.title}</h3>
                <p className="text-xs text-slate-600 dark:text-zinc-400">{pendingConfirm.description}</p>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-xs">
              <span className="font-semibold">Recorded Audit Note:</span>{' '}
              {pendingConfirm.notes || '(Default moderation case reason will be logged)'}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() =>
                  void executeAction(
                    pendingConfirm.report,
                    pendingConfirm.action,
                    pendingConfirm.notes,
                    pendingConfirm.restrictHours
                  )
                }
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
              >
                Confirm &amp; Log Action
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

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-4">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['all', 'open', 'escalated', 'resolved', 'dismissed'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize ${
                statusFilter === st
                  ? 'bg-[#0B1B3A] text-[#F3D37A]'
                  : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}
          className="px-3 py-1.5 rounded-lg text-xs border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
        >
          <option value="all">All Target Types</option>
          <option value="community_message">Class Community Messages</option>
          <option value="community_poll">Class Community Polls</option>
          <option value="message">Study Group Messages</option>
          <option value="direct_message">Direct Messages</option>
          <option value="file">Uploaded Files</option>
          <option value="group">Study Groups</option>
          <option value="user">Student Accounts</option>
        </select>
      </div>

      {/* Reported Group Member Inspector Drawer */}
      {inspectGroupId && (
        <div className="rounded-2xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-300 dark:border-amber-900 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-bold">
                Reported Study Group Members: {inspectGroupName}
              </h3>
              <p className="text-[11px] text-slate-600 dark:text-zinc-400">
                Authorized membership moderation for reported study groups.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setInspectGroupId(null)}
              className="text-xs font-semibold text-slate-600 hover:underline"
            >
              Close
            </button>
          </div>
          <div className="divide-y divide-amber-200/70 dark:divide-amber-900/50">
            {inspectMembers.map((m) => (
              <div key={m.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                <div>
                  <span className="font-semibold">{m.full_name}</span>{' '}
                  <span className="text-slate-500">
                    ({formatStudentNumberLabel(m.student_number)} · {formatRoleLabel(m.account_role)})
                  </span>
                </div>
                {permissions?.canManageGroupMembers && m.account_role !== 'super_admin' && m.id !== user.id && (
                  <button
                    type="button"
                    onClick={() => void removeGroupMember(inspectGroupId, m)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-900 text-red-600 font-medium"
                  >
                    <UserMinus className="w-3.5 h-3.5" />
                    <span>Remove Member</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Moderation Cases List */}
      <div className="space-y-4">
        {reports.length === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-10 text-center space-y-2">
            <ShieldAlert className="w-8 h-8 text-slate-400 mx-auto" />
            <p className="text-sm font-semibold">No moderation cases match your current filter</p>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              Reported messages, files, groups, and direct messages appear here for review.
            </p>
          </div>
        ) : (
          reports.map((r) => {
            const notesVal = notesByCase[r.id] || '';
            const hoursVal = hoursByCase[r.id] || 24;
            const statusTone =
              r.status === 'escalated'
                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                : r.status === 'open'
                ? 'bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300'
                : r.status === 'resolved'
                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                : 'bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-300';

            return (
              <div
                key={r.id}
                className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`px-2.5 py-0.5 rounded-md text-[10px] font-bold uppercase ${statusTone}`}>
                        {r.status}
                      </span>
                      <span className="px-2.5 py-0.5 rounded-md text-[10px] font-semibold bg-slate-100 dark:bg-zinc-800 uppercase">
                        {r.target_type.replace('_', ' ')}
                      </span>
                      <span className="text-[11px] text-slate-400 font-mono">Case {r.id.slice(0, 12)}</span>
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">{r.reason}</h3>
                    <div className="text-xs text-slate-500 dark:text-zinc-400">
                      Reported by <span className="font-semibold text-slate-700 dark:text-zinc-200">{r.reporter_name}</span>
                      {r.reported_user_name && (
                        <>
                          {' '}· Target User:{' '}
                          <span className="font-semibold text-slate-700 dark:text-zinc-200">
                            {r.reported_user_name}
                          </span>{' '}
                          ({r.reported_user_warnings || 0} warnings · {r.reported_user_community_status || 'active'})
                        </>
                      )}
                      {r.group_name && <> · Group: {r.group_name}</>}
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-400 tabular-nums">
                    {new Date(r.created_at).toLocaleString()}
                  </div>
                </div>

                {(r.content_snapshot || r.details) && (
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 space-y-1.5 text-xs">
                    {r.content_snapshot && (
                      <div>
                        <span className="font-semibold text-slate-600 dark:text-zinc-300">Reported Content:</span>{' '}
                        <span className="whitespace-pre-wrap">{r.content_snapshot}</span>
                      </div>
                    )}
                    {r.attachment_url_snapshot && (
                      <div>
                        <a
                          href={r.attachment_url_snapshot}
                          target="_blank"
                          rel="noreferrer"
                          className="text-blue-600 dark:text-blue-400 underline font-medium"
                        >
                          Inspect Reported Attachment
                        </a>
                      </div>
                    )}
                    {r.details && <div className="text-slate-500">Reporter Details: {r.details}</div>}
                  </div>
                )}

                {r.reviewed_by_name && (
                  <div className="text-xs text-slate-600 dark:text-zinc-400 bg-slate-50 dark:bg-zinc-950/60 px-3 py-2 rounded-lg">
                    Last Action: <span className="font-semibold">{r.resolution_action || r.status}</span> by{' '}
                    <span className="font-semibold">{r.reviewed_by_name}</span> ({r.reviewed_by_role || 'admin'})
                    {r.resolution_notes ? ` — "${r.resolution_notes}"` : ''}
                  </div>
                )}

                {/* Moderation Controls */}
                <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-zinc-800">
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                    <input
                      type="text"
                      value={notesVal}
                      onChange={(e) => setNotesByCase((prev) => ({ ...prev, [r.id]: e.target.value }))}
                      placeholder="Moderation note / reason (recorded in audit log)..."
                      className="sm:col-span-3 px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                    />
                    <select
                      value={hoursVal}
                      onChange={(e) => setHoursByCase((prev) => ({ ...prev, [r.id]: Number(e.target.value) }))}
                      className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                      aria-label="Restriction duration"
                    >
                      <option value={1}>Restrict: 1 hour</option>
                      <option value={12}>Restrict: 12 hours</option>
                      <option value={24}>Restrict: 24 hours</option>
                      <option value={72}>Restrict: 3 days</option>
                      <option value={168}>Restrict: 7 days</option>
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void executeAction(r, 'approve')}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Approve Content</span>
                    </button>

                    {['message', 'direct_message', 'file', 'group', 'community_message', 'community_poll'].includes(r.target_type) && (
                      <button
                        type="button"
                        onClick={() =>
                          setPendingConfirm({
                            report: r,
                            action: 'remove_content',
                            title: 'Remove Reported Content?',
                            description: `This removes the reported ${r.target_type.replace('_', ' ')} from student view. The Super Admin can still audit or restore it if needed.`,
                            notes: notesVal,
                            restrictHours: hoursVal,
                          })
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove Content</span>
                      </button>
                    )}

                    {r.reported_user_id && (
                      <>
                        <button
                          type="button"
                          onClick={() => void executeAction(r, 'warn_student')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
                        >
                          <AlertTriangle className="w-3.5 h-3.5" />
                          <span>Warn Student</span>
                        </button>

                        {permissions?.canRestrictCommunity && (
                          <button
                            type="button"
                            onClick={() =>
                              setPendingConfirm({
                                report: r,
                                action: 'restrict_messaging',
                                title: `Restrict Messaging for ${r.reported_user_name || 'Student'}?`,
                                description: `Messaging and posting will be blocked for ${hoursVal} hour(s) and recorded in the permanent audit log.`,
                                notes: notesVal,
                                restrictHours: hoursVal,
                              })
                            }
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0B1B3A] text-[#F3D37A] border border-[#D4AF37]/40 text-xs font-semibold"
                          >
                            <Lock className="w-3.5 h-3.5" />
                            <span>Restrict Messaging ({hoursVal}h)</span>
                          </button>
                        )}
                      </>
                    )}

                    {r.group_id && permissions?.canManageGroupMembers && (
                      <button
                        type="button"
                        onClick={() => void openReportedGroupMembers(r.group_id!, r.group_name || 'Reported Group')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs font-medium"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Group Members</span>
                      </button>
                    )}

                    {!permissions?.isSuperAdmin && (
                      <button
                        type="button"
                        onClick={() => void executeAction(r, 'escalate')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 text-xs font-semibold"
                      >
                        <ArrowUpRight className="w-3.5 h-3.5" />
                        <span>Escalate to Super Admin</span>
                      </button>
                    )}

                    {permissions?.isSuperAdmin && r.resolution_action === 'removed' && (
                      <button
                        type="button"
                        onClick={() =>
                          setPendingConfirm({
                            report: r,
                            action: 'restore_content',
                            title: 'Restore Removed Content?',
                            description: 'Restore this content back to its original group or conversation.',
                            notes: notesVal,
                            restrictHours: hoursVal,
                          })
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-blue-300 text-blue-600 text-xs font-semibold"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Restore Content</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void executeAction(r, 'dismiss')}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Permanent Moderation Audit Log (Read-only) */}
      <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-bold">Recent Moderation Audit History</h3>
            <p className="text-[11px] text-slate-500 dark:text-zinc-400">
              Append-only security record. Audit entries cannot be edited or deleted.
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-md text-[10px] font-semibold bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300">
            Immutable Log
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs whitespace-nowrap">
            <thead className="text-slate-500 border-b border-slate-200 dark:border-zinc-800">
              <tr>
                <th className="py-2 pr-3">Date &amp; Time</th>
                <th className="py-2 pr-3">Administrator</th>
                <th className="py-2 pr-3">Action</th>
                <th className="py-2 pr-3">Target</th>
                <th className="py-2 pr-3">Affected User</th>
                <th className="py-2">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
              {(data?.auditLogs || []).slice(0, 25).map((log) => (
                <tr key={log.id}>
                  <td className="py-2 pr-3 tabular-nums text-[11px] text-slate-500">
                    {new Date(log.created_at).toLocaleString()}
                  </td>
                  <td className="py-2 pr-3 font-medium">
                    {log.admin_name}{' '}
                    <span className="text-[10px] text-slate-400">({log.admin_role})</span>
                  </td>
                  <td className="py-2 pr-3 font-mono text-[11px] text-[#9A7418] dark:text-[#F3D37A]">
                    {log.action_performed}
                  </td>
                  <td className="py-2 pr-3 text-[11px]">
                    {log.target_type} ({log.target_id.slice(0, 10)})
                  </td>
                  <td className="py-2 pr-3">{log.affected_user_name || '—'}</td>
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
  );
};
