import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Download,
  FileText,
  Flag,
  LogOut,
  Megaphone,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
  Users,
  Video,
} from 'lucide-react';
import { apiRequest, uploadFile } from '../lib/api';
import {
  saveModerationCaseToFirestore,
  saveStudyGroupFileToFirestore,
  saveStudyGroupMemberToFirestore,
  saveStudyGroupMessageToFirestore,
  saveStudyGroupToFirestore,
  saveUserBlockToFirestore,
} from '../lib/cloudPersistence';
import { formatStudentNumberLabel, isAdminRole, isSuperAdminRole } from '../lib/phone';
import ConfirmActionModal from './ConfirmActionModal';
import { StudySessionWorkspace } from './StudySessionWorkspace';
import type {
  CallParticipant,
  CommunitySettings,
  GroupFile,
  GroupMember,
  GroupMessage,
  PublicStudent,
  StudyGroup,
  StudySessionItem,
  StudyTimerState,
  Subject,
  SuperAdminModeratorLog,
  UserCommunityAccess,
  UserProfile,
  UserWarningItem,
  WhiteboardStroke,
} from '../types';

interface StudyGroupsViewProps {
  user: UserProfile;
  latestWsEvent: {
    event: string;
    groupId?: string;
    message?: GroupMessage;
    file?: GroupFile;
    [key: string]: unknown;
  } | null;
  sendWsMessage?: (payload: Record<string, unknown>) => boolean;
}

export const StudyGroupsView: React.FC<StudyGroupsViewProps> = ({ user, latestWsEvent, sendWsMessage }) => {
  const [groups, setGroups] = useState<StudyGroup[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [students, setStudents] = useState<PublicStudent[]>([]);
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [messages, setMessages] = useState<GroupMessage[]>([]);
  const [files, setFiles] = useState<GroupFile[]>([]);
  const [tab, setTab] = useState<'chat' | 'session' | 'files' | 'members'>('chat');
  const [sessions, setSessions] = useState<StudySessionItem[]>([]);
  const [timer, setTimer] = useState<StudyTimerState | null>(null);
  const [strokes, setStrokes] = useState<WhiteboardStroke[]>([]);
  const [activeCallPeers, setActiveCallPeers] = useState<CallParticipant[]>([]);
  const [activeModerators, setActiveModerators] = useState<SuperAdminModeratorLog[]>([]);
  const [moderatorLogs, setModeratorLogs] = useState<SuperAdminModeratorLog[]>([]);
  const [isActiveModerator, setIsActiveModerator] = useState(false);
  const [moderatorToast, setModeratorToast] = useState<string>('');

  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newSubject, setNewSubject] = useState('');

  const [msgText, setMsgText] = useState('');
  const [isAnnouncement, setIsAnnouncement] = useState(false);
  const [inviteStudentId, setInviteStudentId] = useState('');
  const [fileTitle, setFileTitle] = useState('');
  const [uploadingFile, setUploadingFile] = useState(false);
  const [reportTarget, setReportTarget] = useState<{ type: 'message' | 'file' | 'user' | 'group'; id: string } | null>(null);
  const [reportReason, setReportReason] = useState('Inappropriate content');
  const [communityAccess, setCommunityAccess] = useState<UserCommunityAccess | null>(null);
  const [communitySettings, setCommunitySettings] = useState<CommunitySettings | null>(null);
  const [myWarnings, setMyWarnings] = useState<UserWarningItem[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pendingDelete, setPendingDelete] = useState<{
    type: 'message' | 'file';
    id: string;
    label: string;
  } | null>(null);
  const [deletingItem, setDeletingItem] = useState(false);

  async function loadGroups() {
    try {
      const [gRes, sRes, stRes, cRes] = await Promise.all([
        apiRequest<{ groups: StudyGroup[] }>('/api/study-groups'),
        apiRequest<{ subjects: Subject[] }>('/api/subjects'),
        apiRequest<{ students: PublicStudent[] }>('/api/students'),
        apiRequest<{
          access: UserCommunityAccess;
          settings: CommunitySettings;
          warnings: UserWarningItem[];
        }>('/api/community/status'),
      ]);
      setGroups(gRes.groups);
      setSubjects(sRes.subjects);
      setStudents(stRes.students.filter((s) => s.id !== user.id));
      setCommunityAccess(cRes.access);
      setCommunitySettings(cRes.settings);
      setMyWarnings(cRes.warnings || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load study groups');
    }
  }

  async function loadDetails(groupId: string) {
    try {
      const [res, wsRes] = await Promise.all([
        apiRequest<{
          members: GroupMember[];
          messages: GroupMessage[];
          files: GroupFile[];
        }>(`/api/study-groups/${groupId}/details`),
        apiRequest<{
          sessions: StudySessionItem[];
          timer: StudyTimerState;
          strokes: WhiteboardStroke[];
          activeCallPeers: CallParticipant[];
          activeModerators: SuperAdminModeratorLog[];
          moderatorLogs: SuperAdminModeratorLog[];
          isActiveModerator: boolean;
        }>(`/api/study-groups/${groupId}/workspace`),
      ]);
      setMembers(res.members);
      setMessages(res.messages);
      setFiles(res.files);
      setSessions(wsRes.sessions || []);
      setTimer(wsRes.timer || null);
      setStrokes(wsRes.strokes || []);
      setActiveCallPeers(wsRes.activeCallPeers || []);
      setActiveModerators(wsRes.activeModerators || []);
      setModeratorLogs(wsRes.moderatorLogs || []);
      setIsActiveModerator(Boolean(wsRes.isActiveModerator));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open study group');
    }
  }

  useEffect(() => {
    void loadGroups();
  }, []);

  useEffect(() => {
    if (activeGroupId) {
      setModeratorToast('');
      void loadDetails(activeGroupId);
    }
  }, [activeGroupId]);

  useEffect(() => {
    if (!latestWsEvent || !activeGroupId) return;
    if (latestWsEvent.event === 'group:message' && latestWsEvent.groupId === activeGroupId && latestWsEvent.message) {
      const incoming = latestWsEvent.message;
      setMessages((prev) => (prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]));
    }
    if (latestWsEvent.event === 'group:file' && latestWsEvent.groupId === activeGroupId && latestWsEvent.file) {
      const incoming = latestWsEvent.file;
      setFiles((prev) => (prev.some((f) => f.id === incoming.id) ? prev : [incoming, ...prev]));
    }
    if (latestWsEvent.event === 'group:session' && latestWsEvent.groupId === activeGroupId) {
      const nextSessions = latestWsEvent.sessions as StudySessionItem[] | undefined;
      if (Array.isArray(nextSessions)) setSessions(nextSessions);
    }
    if (latestWsEvent.event === 'group:timer' && latestWsEvent.groupId === activeGroupId && latestWsEvent.timer) {
      setTimer(latestWsEvent.timer as StudyTimerState);
    }
    if (latestWsEvent.event === 'group:whiteboard:stroke' && latestWsEvent.groupId === activeGroupId && latestWsEvent.stroke) {
      const incoming = latestWsEvent.stroke as WhiteboardStroke;
      setStrokes((prev) => (prev.some((s) => s.id === incoming.id) ? prev : [...prev, incoming]));
    }
    if (latestWsEvent.event === 'group:whiteboard:undo' && latestWsEvent.groupId === activeGroupId) {
      const strokeId = typeof latestWsEvent.strokeId === 'string' ? latestWsEvent.strokeId : '';
      if (strokeId) setStrokes((prev) => prev.filter((s) => s.id !== strokeId));
    }
    if (latestWsEvent.event === 'group:whiteboard:clear' && latestWsEvent.groupId === activeGroupId) {
      setStrokes([]);
    }
    if (latestWsEvent.event === 'group:call-status' && latestWsEvent.groupId === activeGroupId) {
      const peers = latestWsEvent.peers as CallParticipant[] | undefined;
      if (Array.isArray(peers)) setActiveCallPeers(peers);
    }
    if (latestWsEvent.event === 'group:moderator_joined' && latestWsEvent.groupId === activeGroupId) {
      const mod = latestWsEvent.moderator as { name?: string; enteredAt?: string } | undefined;
      setModeratorToast(
        `Super Admin ${mod?.name || 'Moderator'} joined this study group as a moderator at ${new Date(
          mod?.enteredAt || Date.now()
        ).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`
      );
      void apiRequest<{ activeModerators: SuperAdminModeratorLog[]; moderatorLogs: SuperAdminModeratorLog[] }>(
        `/api/study-groups/${activeGroupId}/moderator/logs`
      )
        .then((res) => {
          setActiveModerators(res.activeModerators || []);
          setModeratorLogs(res.moderatorLogs || []);
        })
        .catch(() => {});
    }
    if (latestWsEvent.event === 'group:moderator_left' && latestWsEvent.groupId === activeGroupId) {
      setModeratorToast('Super Admin moderator exited moderation mode.');
      void apiRequest<{ activeModerators: SuperAdminModeratorLog[]; moderatorLogs: SuperAdminModeratorLog[] }>(
        `/api/study-groups/${activeGroupId}/moderator/logs`
      )
        .then((res) => {
          setActiveModerators(res.activeModerators || []);
          setModeratorLogs(res.moderatorLogs || []);
        })
        .catch(() => {});
    }
  }, [latestWsEvent, activeGroupId]);

  async function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const res = await apiRequest<{ id: string }>('/api/study-groups', {
        method: 'POST',
        body: JSON.stringify({ name: newName, description: newDesc, subjectId: newSubject || null }),
      });
      await saveStudyGroupToFirestore({
        id: res.id,
        name: newName,
        description: newDesc,
        subject_id: newSubject || null,
        creator_name: user.full_name,
      });
      await saveStudyGroupMemberToFirestore({
        groupId: res.id,
        internalUserId: user.id,
        joined: true,
        role: 'owner',
        fullName: user.full_name,
      });
      setShowCreate(false);
      setNewName('');
      setNewDesc('');
      await loadGroups();
      setActiveGroupId(res.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create study group');
    }
  }

  async function handleJoin(groupId: string) {
    setError('');
    try {
      await apiRequest(`/api/study-groups/${groupId}/join`, { method: 'POST' });
      await saveStudyGroupMemberToFirestore({
        groupId,
        internalUserId: user.id,
        joined: true,
        role: 'member',
        fullName: user.full_name,
      });
      await loadGroups();
      setActiveGroupId(groupId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not join study group');
    }
  }

  async function handleLeave(groupId: string) {
    setError('');
    try {
      await apiRequest(`/api/study-groups/${groupId}/leave`, { method: 'POST' });
      await saveStudyGroupMemberToFirestore({
        groupId,
        internalUserId: user.id,
        joined: false,
        fullName: user.full_name,
      });
      if (activeGroupId === groupId) setActiveGroupId(null);
      await loadGroups();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not leave study group');
    }
  }

  async function handleSendMessage(e: React.FormEvent) {
    e.preventDefault();
    if (!activeGroupId || !msgText.trim()) return;
    setError('');
    try {
      const res = await apiRequest<{ message: GroupMessage }>(`/api/study-groups/${activeGroupId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: msgText, isAnnouncement }),
      });
      await saveStudyGroupMessageToFirestore(res.message);
      setMsgText('');
      setIsAnnouncement(false);
      setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send message');
    }
  }

  async function handleShareFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !activeGroupId) return;
    setUploadingFile(true);
    setError('');
    try {
      const uploaded = await uploadFile(file);
      const res = await apiRequest<{ file: GroupFile }>(`/api/study-groups/${activeGroupId}/files`, {
        method: 'POST',
        body: JSON.stringify({
          title: fileTitle.trim() || uploaded.fileName,
          fileName: uploaded.fileName,
          fileUrl: uploaded.fileUrl,
          fileType: uploaded.mimeType,
          fileSize: uploaded.size,
        }),
      });
      await saveStudyGroupFileToFirestore(res.file);
      setFileTitle('');
      setFiles((prev) => (prev.some((f) => f.id === res.file.id) ? prev : [res.file, ...prev]));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'File share failed');
    } finally {
      setUploadingFile(false);
    }
  }

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!activeGroupId || !inviteStudentId) return;
    try {
      await apiRequest(`/api/study-groups/${activeGroupId}/invite`, {
        method: 'POST',
        body: JSON.stringify({ studentId: inviteStudentId }),
      });
      setNotice('Classmate added and notified.');
      setInviteStudentId('');
      await loadDetails(activeGroupId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invite failed');
    }
  }

  async function confirmDeleteItem() {
    if (!pendingDelete) return;
    setDeletingItem(true);
    setError('');
    try {
      if (pendingDelete.type === 'message') {
        await apiRequest(`/api/study-groups/messages/${pendingDelete.id}`, { method: 'DELETE' });
        if (activeGroupId) {
          await saveStudyGroupMessageToFirestore({ id: pendingDelete.id, group_id: activeGroupId }, true);
        }
        setMessages((prev) => prev.filter((m) => m.id !== pendingDelete.id));
      } else {
        await apiRequest(`/api/study-groups/files/${pendingDelete.id}`, { method: 'DELETE' });
        if (activeGroupId) {
          await saveStudyGroupFileToFirestore({ id: pendingDelete.id, group_id: activeGroupId }, true);
        }
        setFiles((prev) => prev.filter((f) => f.id !== pendingDelete.id));
      }
      setPendingDelete(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete item');
    } finally {
      setDeletingItem(false);
    }
  }

  async function handleBlockUser(targetUserId: string) {
    setError('');
    try {
      await apiRequest(`/api/blocks/${targetUserId}`, { method: 'POST' });
      await saveUserBlockToFirestore({
        blockedInternalId: targetUserId,
        blocked: true,
      });
      setNotice('User blocked. Their messages are now hidden from your feed.');
      if (activeGroupId) await loadDetails(activeGroupId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not block user');
    }
  }

  async function submitReport(e: React.FormEvent) {
    e.preventDefault();
    if (!reportTarget) return;
    setError('');
    try {
      const res = await apiRequest<{ id: string }>('/api/moderation/report', {
        method: 'POST',
        body: JSON.stringify({
          targetType: reportTarget.type,
          targetId: reportTarget.id,
          reason: reportReason,
        }),
      });
      await saveModerationCaseToFirestore({
        id: res.id,
        targetType: reportTarget.type,
        targetId: reportTarget.id,
        reason: reportReason,
        status: 'open',
      });
      setReportTarget(null);
      setNotice('Report submitted to Student Administrators.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit report');
    }
  }

  async function handleModeratorJoin(groupId: string) {
    setError('');
    try {
      const res = await apiRequest<{
        activeModerators: SuperAdminModeratorLog[];
        moderatorLogs: SuperAdminModeratorLog[];
      }>(`/api/study-groups/${groupId}/moderator/join`, { method: 'POST', body: JSON.stringify({}) });
      setActiveGroupId(groupId);
      setActiveModerators(res.activeModerators || []);
      setModeratorLogs(res.moderatorLogs || []);
      setIsActiveModerator(true);
      setNotice('Joined group as Super Admin Moderator. Members have been notified and entry time logged.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not join as moderator');
    }
  }

  async function handleModeratorLeave(groupId: string) {
    setError('');
    try {
      const res = await apiRequest<{
        activeModerators: SuperAdminModeratorLog[];
        moderatorLogs: SuperAdminModeratorLog[];
      }>(`/api/study-groups/${groupId}/moderator/leave`, { method: 'POST', body: JSON.stringify({}) });
      setActiveModerators(res.activeModerators || []);
      setModeratorLogs(res.moderatorLogs || []);
      setIsActiveModerator(false);
      setNotice('Exited moderator mode and recorded exit timestamp.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not exit moderator mode');
    }
  }

  const activeGroup = groups.find((g) => g.id === activeGroupId);
  const isSuper = isSuperAdminRole(user.role);
  const canCreateGroup =
    (communityAccess ? communityAccess.canAccessCommunity : true) &&
    (communitySettings ? communitySettings.community_group_creation_enabled || isSuper : true);
  const canPostMessages = communityAccess ? communityAccess.canSendMessages : true;
  const canShareFiles =
    (communityAccess ? communityAccess.canAccessCommunity : true) &&
    (communitySettings ? communitySettings.community_file_sharing_enabled || isSuper : true);
  const canCollaborateInActive = Boolean(activeGroup && (activeGroup.is_member || (isSuper && isActiveModerator)));
  const safeSendWs = sendWsMessage || (() => false);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Study Groups</h1>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
            Peer revision groups, real-time messaging, shared PDFs &amp; notes, and class safety moderation
          </p>
        </div>
        <button
          type="button"
          disabled={!canCreateGroup}
          onClick={() => setShowCreate((v) => !v)}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>{showCreate ? 'Cancel' : 'Create Study Group'}</span>
        </button>
      </div>

      {/* Community Privacy Disclosure Notice */}
      <div className="rounded-2xl bg-[#0B1B3A]/5 dark:bg-[#0B1B3A]/40 border border-[#D4AF37]/40 p-4 flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-[#9A7418] dark:text-[#F3D37A] shrink-0 mt-0.5" />
        <div className="text-xs text-slate-700 dark:text-zinc-200 leading-relaxed">
          <div className="font-semibold text-[#0B1B3A] dark:text-[#F3D37A] mb-0.5">
            Community Safety &amp; Privacy Disclosure
          </div>
          {communitySettings?.community_privacy_notice ||
            'Messages, study groups, and uploaded files in this community may be reviewed by authorized administrators when necessary for safety and moderation.'}
        </div>
      </div>

      {communityAccess && (!communityAccess.canAccessCommunity || !communityAccess.canSendMessages || communityAccess.moderation_warnings > 0) && (
        <div
          className={`rounded-2xl p-4 border text-xs space-y-1 ${
            !communityAccess.canAccessCommunity || !communityAccess.canSendMessages
              ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-800 dark:text-red-200'
              : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200'
          }`}
        >
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              {!communityAccess.canSendMessages
                ? `Community Status: ${communityAccess.community_status.toUpperCase()}${communityAccess.messaging_blocked ? ' (Messaging Restricted)' : ''}`
                : `Community Safety Warnings: ${communityAccess.moderation_warnings}`}
            </span>
          </div>
          {communityAccess.community_restriction_reason && (
            <p>Reason: {communityAccess.community_restriction_reason}</p>
          )}
          {myWarnings.length > 0 && (
            <p className="opacity-90">
              Latest notice ({myWarnings[0].issued_by_name}): {myWarnings[0].reason}
            </p>
          )}
        </div>
      )}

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

      {showCreate && (
        <form
          onSubmit={handleCreateGroup}
          className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-6 space-y-4"
        >
          <h2 className="font-display text-base font-semibold">Start a New Class Study Group</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium mb-1">Group Name *</label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g., Cambridge 0620 Organic Chem Revision"
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Subject Focus (Optional)</label>
              <select
                value={newSubject}
                onChange={(e) => setNewSubject(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              >
                <option value="">General / Multi-Subject</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.board})
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Group Description</label>
            <textarea
              rows={2}
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="What papers, topics, or weekly goals will this group cover?"
              className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
            />
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium"
            >
              Create Study Group
            </button>
          </div>
        </form>
      )}

      {reportTarget && (
        <form
          onSubmit={submitReport}
          className="rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 p-5 flex flex-wrap items-center justify-between gap-4"
        >
          <div className="flex-1 min-w-[220px]">
            <label className="block text-xs font-semibold text-red-700 dark:text-red-300 mb-1">
              Report {reportTarget.type} to Student Administrators
            </label>
            <input
              type="text"
              required
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg border border-red-200 dark:border-red-800 bg-white dark:bg-zinc-950"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setReportTarget(null)}
              className="px-3 py-2 rounded-lg text-xs border border-slate-300 dark:border-zinc-700"
            >
              Cancel
            </button>
            <button type="submit" className="px-3.5 py-2 rounded-lg bg-red-600 text-white text-xs font-medium">
              Submit Report
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Groups Sidebar */}
        <div className={`space-y-3 ${activeGroupId ? 'hidden lg:block lg:col-span-4' : 'col-span-1 lg:col-span-4'}`}>
          {groups.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-6 text-center text-xs text-slate-500 dark:text-zinc-400">
              No study groups yet. Create the first group for your class!
            </div>
          ) : (
            groups.map((g) => (
              <div
                key={g.id}
                onClick={() => (g.is_member || isAdminRole(user.role)) && setActiveGroupId(g.id)}
                className={`rounded-2xl border p-4 space-y-2.5 transition-colors ${
                  activeGroupId === g.id
                    ? 'bg-blue-50/70 dark:bg-blue-950/30 border-blue-500'
                    : 'bg-white dark:bg-zinc-900 border-slate-200 dark:border-zinc-800'
                } ${g.is_member || isAdminRole(user.role) ? 'cursor-pointer' : ''}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-semibold">{g.name}</h3>
                    <div className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5 tabular-nums">
                      {g.subject_name || 'General'} · {g.member_count} members · {g.message_count} messages
                    </div>
                  </div>
                </div>
                {g.description && (
                  <p className="text-xs text-slate-600 dark:text-zinc-400 line-clamp-2">{g.description}</p>
                )}
                <div className="flex items-center justify-between pt-1 gap-2">
                  <span className="text-[11px] text-slate-500 dark:text-zinc-400">By {g.creator_name}</span>
                  <div className="flex items-center gap-2">
                    {isSuper && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleModeratorJoin(g.id);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0B1B3A] text-[#F3D37A] text-[11px] font-semibold hover:opacity-90"
                      >
                        <ShieldCheck className="w-3 h-3" />
                        <span>Moderate</span>
                      </button>
                    )}
                    {g.is_member ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleLeave(g.id);
                        }}
                        className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-zinc-400 hover:text-red-600"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>Leave</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleJoin(g.id);
                        }}
                        className="px-3 py-1 rounded-lg bg-blue-600 text-white text-xs font-medium"
                      >
                        Join Group
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Active Study Group Room */}
        <div className={`lg:col-span-8 ${activeGroupId ? 'col-span-1' : 'hidden lg:block'}`}>
          {activeGroup ? (
            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 flex flex-col min-h-[540px]">
              <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => setActiveGroupId(null)}
                    className="lg:hidden inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400 mb-1.5 touch-hitbox"
                  >
                    ← Back to Groups
                  </button>
                  <div className="flex items-center gap-2">
                    <h2 className="font-display text-lg font-bold truncate">{activeGroup.name}</h2>
                    {activeGroup.is_archived === 1 && (
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                        Archived
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-zinc-400 line-clamp-1">{activeGroup.description}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {isSuper && (
                    isActiveModerator ? (
                      <button
                        type="button"
                        onClick={() => void handleModeratorLeave(activeGroup.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Exit Moderator Mode</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleModeratorJoin(activeGroup.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0B1B3A] hover:opacity-90 text-[#F3D37A] text-[11px] font-semibold"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Join as Moderator</span>
                      </button>
                    )
                  )}
                  <button
                    type="button"
                    onClick={() => setReportTarget({ type: 'group', id: activeGroup.id })}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 text-[11px] font-medium hover:bg-red-50 dark:hover:bg-red-950/30"
                  >
                    <Flag className="w-3 h-3" />
                    <span>Report Group</span>
                  </button>
                  <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-zinc-800 rounded-lg">
                    {(['chat', 'session', 'files', 'members'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setTab(t)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md ${
                          tab === t ? 'bg-white dark:bg-zinc-900 shadow-sm' : 'text-slate-600 dark:text-zinc-400'
                        }`}
                      >
                        {t === 'session' && <Video className="w-3.5 h-3.5 text-blue-600" />}
                        <span>
                          {t === 'chat'
                            ? 'Chat & Notices'
                            : t === 'session'
                            ? `Study Room${activeCallPeers.length > 0 ? ` (${activeCallPeers.length} Live)` : ''}`
                            : t === 'files'
                            ? `Files (${files.length})`
                            : `Members (${members.length})`}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Visible Notification Banner to All Group Members When Super Admin Joins/Moderates */}
              {(activeModerators.length > 0 || moderatorToast) && (
                <div className="mx-4 sm:mx-5 mt-4 rounded-xl bg-[#0B1B3A] text-white border border-[#D4AF37]/60 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <ShieldCheck className="w-4 h-4 text-[#F3D37A] shrink-0 mt-0.5" />
                    <div className="text-xs leading-relaxed">
                      <span className="font-semibold text-[#F3D37A]">
                        {activeModerators.length > 0
                          ? `Super Admin Moderator Present: ${activeModerators.map((m) => m.super_admin_name).join(', ')}`
                          : 'Super Admin Moderation Update'}
                      </span>
                      <div className="text-[11px] text-slate-200 mt-0.5">
                        {activeModerators.length > 0
                          ? `Joined as moderator at ${new Date(activeModerators[0].entered_at).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}. Entry and exit times are logged automatically.`
                          : moderatorToast}
                      </div>
                    </div>
                  </div>
                  {moderatorToast && activeModerators.length === 0 && (
                    <button
                      type="button"
                      onClick={() => setModeratorToast('')}
                      className="text-[11px] text-[#F3D37A] hover:underline"
                    >
                      Dismiss
                    </button>
                  )}
                </div>
              )}

              {tab === 'chat' && (
                <>
                  <div className="flex-1 p-5 overflow-y-auto space-y-3.5 max-h-[420px]">
                    {messages.length === 0 ? (
                      <div className="py-12 text-center text-xs text-slate-500 dark:text-zinc-400">
                        No messages yet. Say hello or share a revision focus!
                      </div>
                    ) : (
                      messages.map((m) => (
                        <div
                          key={m.id}
                          className={`p-3.5 rounded-xl border ${
                            m.is_announcement
                              ? 'bg-blue-50/70 dark:bg-blue-950/30 border-blue-200 dark:border-blue-900'
                              : 'bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <img
                                src={m.sender_avatar || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
                                alt={m.sender_name}
                                referrerPolicy="no-referrer"
                                className="w-6 h-6 rounded-full object-cover"
                              />
                              <span className="text-xs font-semibold">{m.sender_name}</span>
                              {m.is_announcement === 1 && (
                                <span className="text-[11px] font-medium text-blue-600 dark:text-blue-400">
                                  · Group Announcement
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2 text-slate-400">
                              {m.sender_id !== user.id && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => setReportTarget({ type: 'message', id: m.id })}
                                    title="Report message"
                                    className="hover:text-red-500"
                                  >
                                    <Flag className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleBlockUser(m.sender_id)}
                                    title="Block classmate"
                                    className="hover:text-red-500"
                                  >
                                    <Ban className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                              {(m.sender_id === user.id || isAdminRole(user.role)) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPendingDelete({
                                      type: 'message',
                                      id: m.id,
                                      label: m.content.slice(0, 60) || 'group message',
                                    })
                                  }
                                  title="Delete message"
                                  className="hover:text-red-500"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                          <p className="text-sm mt-2 whitespace-pre-wrap">{m.content}</p>
                        </div>
                      ))
                    )}
                  </div>

                  <form
                    onSubmit={handleSendMessage}
                    className="p-4 border-t border-slate-200 dark:border-zinc-800 space-y-2.5"
                  >
                    <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-zinc-400 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isAnnouncement}
                        onChange={(e) => setIsAnnouncement(e.target.checked)}
                        className="rounded text-blue-600"
                      />
                      <Megaphone className="w-3.5 h-3.5 text-blue-600" />
                      <span>Publish as group announcement</span>
                    </label>
                    <div className="flex items-center gap-2.5">
                      <input
                        type="text"
                        value={msgText}
                        disabled={!canPostMessages || activeGroup.is_archived === 1}
                        onChange={(e) => setMsgText(e.target.value)}
                        placeholder={
                          !canPostMessages
                            ? 'Messaging is restricted on your account...'
                            : activeGroup.is_archived === 1
                            ? 'This group is archived (read-only)...'
                            : 'Write a message to the study group...'
                        }
                        className="flex-1 px-4 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 disabled:opacity-60"
                      />
                      <button
                        type="submit"
                        disabled={!canPostMessages || activeGroup.is_archived === 1}
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-medium"
                      >
                        <Send className="w-4 h-4" />
                        <span>Send</span>
                      </button>
                    </div>
                  </form>
                </>
              )}

              {tab === 'files' && (
                <div className="p-5 space-y-4">
                  <div className="flex flex-wrap items-center gap-3 p-4 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800">
                    <input
                      type="text"
                      value={fileTitle}
                      disabled={!canShareFiles}
                      onChange={(e) => setFileTitle(e.target.value)}
                      placeholder={canShareFiles ? 'Resource title (e.g., Chemistry Unit 3 Summary PDF)' : 'File sharing is currently disabled'}
                      className="flex-1 min-w-[200px] px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 disabled:opacity-60"
                    />
                    <label
                      className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-white text-xs font-medium ${
                        canShareFiles ? 'bg-blue-600 hover:bg-blue-700 cursor-pointer' : 'bg-slate-400 cursor-not-allowed'
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{uploadingFile ? 'Uploading...' : 'Share PDF / Notes'}</span>
                      <input type="file" disabled={!canShareFiles} onChange={handleShareFile} className="hidden" />
                    </label>
                  </div>

                  {files.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-zinc-400 py-8 text-center">
                      No study files shared in this group yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-zinc-800">
                      {files.map((f) => (
                        <div key={f.id} className="py-3 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <FileText className="w-4 h-4 text-blue-600 shrink-0" />
                            <div className="min-w-0">
                              <div className="text-sm font-medium truncate">{f.title}</div>
                              <div className="text-[11px] text-slate-500 dark:text-zinc-400">
                                {f.file_name} · Shared by {f.uploader_name}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <a
                              href={f.file_url}
                              download={f.file_name}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs font-medium"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Download</span>
                            </a>
                            <button
                              type="button"
                              onClick={() => setReportTarget({ type: 'file', id: f.id })}
                              className="p-1.5 text-slate-400 hover:text-red-500"
                              title="Report file"
                            >
                              <Flag className="w-3.5 h-3.5" />
                            </button>
                            {(f.uploader_id === user.id || isAdminRole(user.role)) && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingDelete({
                                    type: 'file',
                                    id: f.id,
                                    label: f.title || f.file_name,
                                  })
                                }
                                className="p-1.5 text-red-500"
                                title="Delete file"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {tab === 'members' && (
                <div className="p-5 space-y-5">
                  <form onSubmit={handleInvite} className="flex flex-wrap items-center gap-2.5">
                    <select
                      value={inviteStudentId}
                      onChange={(e) => setInviteStudentId(e.target.value)}
                      className="flex-1 min-w-[200px] px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                    >
                      <option value="">Select a classmate to invite...</option>
                      {students
                        .filter((s) => !members.some((m) => m.id === s.id))
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.full_name} ({formatStudentNumberLabel(s.student_number)})
                          </option>
                        ))}
                    </select>
                    <button
                      type="submit"
                      disabled={!inviteStudentId}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium disabled:opacity-50"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>Invite Classmate</span>
                    </button>
                  </form>

                  <div className="divide-y divide-slate-100 dark:divide-zinc-800">
                    {members.map((m) => (
                      <div key={m.id} className="py-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <img
                            src={m.avatar_url || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
                            alt={m.full_name}
                            referrerPolicy="no-referrer"
                            className="w-9 h-9 rounded-xl object-cover"
                          />
                          <div>
                            <div className="text-sm font-medium">{m.full_name}</div>
                            <div className="text-xs text-slate-500 dark:text-zinc-400 tabular-nums">
                              {formatStudentNumberLabel(m.student_number)} · {m.group_role === 'owner' ? 'Group Creator' : 'Member'}
                            </div>
                          </div>
                        </div>
                        {m.id !== user.id && (
                          <button
                            type="button"
                            onClick={() => handleBlockUser(m.id)}
                            className="text-xs text-slate-500 hover:text-red-600"
                          >
                            Block
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {tab === 'session' && (
                <StudySessionWorkspace
                  groupId={activeGroup.id}
                  user={user}
                  canCollaborate={canCollaborateInActive}
                  files={files}
                  sessions={sessions}
                  onSessionsChange={setSessions}
                  timer={timer}
                  onTimerChange={setTimer}
                  strokes={strokes}
                  onStrokesChange={setStrokes}
                  activeCallPeers={activeCallPeers}
                  moderatorLogs={moderatorLogs}
                  activeModerators={activeModerators}
                  latestWsEvent={latestWsEvent}
                  sendWsMessage={safeSendWs}
                />
              )}
            </div>
          ) : (
            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-12 text-center space-y-2">
              <Users className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-medium">Select or join a study group</p>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Collaborate with classmates on notes, past papers, and revision schedules.
              </p>
            </div>
          )}
        </div>
      </div>

      <ConfirmActionModal
        open={Boolean(pendingDelete)}
        title={pendingDelete?.type === 'file' ? 'Archive Shared Study File?' : 'Remove Group Message?'}
        description={`"${pendingDelete?.label || 'Item'}" will be removed from the active feed and can be recovered by the Super Admin if needed.`}
        confirmLabel={pendingDelete?.type === 'file' ? 'Remove File' : 'Remove Message'}
        variant="danger"
        loading={deletingItem}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => void confirmDeleteItem()}
      />
    </div>
  );
};
