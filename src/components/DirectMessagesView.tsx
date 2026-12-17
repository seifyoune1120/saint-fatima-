import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Download,
  Flag,
  Lock,
  MessageSquare,
  Paperclip,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { apiRequest, uploadFile } from '../lib/api';
import {
  saveDirectMessageToFirestore,
  saveModerationCaseToFirestore,
  saveUserBlockToFirestore,
} from '../lib/cloudPersistence';
import { formatRoleLabel, formatStudentNumberLabel, isSuperAdminRole } from '../lib/phone';
import type {
  CommunitySettings,
  DirectMessageItem,
  DirectThreadSummary,
  PublicStudent,
  UserCommunityAccess,
  UserProfile,
  UserWarningItem,
} from '../types';
import ConfirmActionModal from './ConfirmActionModal';

interface DirectMessagesViewProps {
  user: UserProfile;
  initialPeerId?: string;
  latestWsEvent: {
    event: string;
    conversationId?: string;
    dmMessage?: DirectMessageItem;
  } | null;
}

export const DirectMessagesView: React.FC<DirectMessagesViewProps> = ({
  user,
  initialPeerId,
  latestWsEvent,
}) => {
  const [threads, setThreads] = useState<DirectThreadSummary[]>([]);
  const [classmates, setClassmates] = useState<PublicStudent[]>([]);
  const [access, setAccess] = useState<UserCommunityAccess | null>(null);
  const [settings, setSettings] = useState<CommunitySettings | null>(null);
  const [warnings, setWarnings] = useState<UserWarningItem[]>([]);

  const [selectedPeerId, setSelectedPeerId] = useState<string | null>(initialPeerId || null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [activePeer, setActivePeer] = useState<PublicStudent | null>(null);
  const [messages, setMessages] = useState<DirectMessageItem[]>([]);
  const [isBlockedByMe, setIsBlockedByMe] = useState(false);

  const [showNewPicker, setShowNewPicker] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [msgText, setMsgText] = useState('');
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [pendingAttachment, setPendingAttachment] = useState<{ name: string; url: string } | null>(null);

  const [reportTarget, setReportTarget] = useState<DirectMessageItem | null>(null);
  const [reportReason, setReportReason] = useState('Inappropriate or unsafe message');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pendingDeleteMsgId, setPendingDeleteMsgId] = useState<string | null>(null);
  const [deletingMsg, setDeletingMsg] = useState(false);

  async function loadThreads() {
    try {
      const [tRes, sRes] = await Promise.all([
        apiRequest<{
          threads: DirectThreadSummary[];
          classmates: PublicStudent[];
          access: UserCommunityAccess;
          settings: CommunitySettings;
        }>('/api/messages/threads'),
        apiRequest<{
          access: UserCommunityAccess;
          settings: CommunitySettings;
          warnings: UserWarningItem[];
        }>('/api/community/status'),
      ]);
      setThreads(tRes.threads);
      setClassmates(tRes.classmates);
      setAccess(sRes.access || tRes.access);
      setSettings(sRes.settings || tRes.settings);
      setWarnings(sRes.warnings || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load direct messages.');
    }
  }

  async function loadConversation(peerId: string) {
    try {
      const res = await apiRequest<{
        conversationId: string;
        peer: PublicStudent;
        isBlockedByMe: boolean;
        messages: DirectMessageItem[];
      }>(`/api/messages/with/${peerId}`);
      setConversationId(res.conversationId);
      setActivePeer(res.peer);
      setIsBlockedByMe(res.isBlockedByMe);
      setMessages(res.messages);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load conversation.');
    }
  }

  useEffect(() => {
    void loadThreads();
  }, []);

  useEffect(() => {
    if (initialPeerId && initialPeerId !== user.id) {
      setSelectedPeerId(initialPeerId);
    }
  }, [initialPeerId, user.id]);

  useEffect(() => {
    if (selectedPeerId) {
      void loadConversation(selectedPeerId);
    }
  }, [selectedPeerId]);

  useEffect(() => {
    if (!latestWsEvent || latestWsEvent.event !== 'dm:message' || !latestWsEvent.dmMessage) return;
    const incoming = latestWsEvent.dmMessage;
    if (conversationId && incoming.conversation_id === conversationId) {
      setMessages((prev) => (prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]));
    }
    void loadThreads();
  }, [latestWsEvent, conversationId]);

  async function handleAttachFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError('');
    try {
      const uploaded = await uploadFile(file);
      setPendingAttachment({ name: uploaded.fileName, url: uploaded.fileUrl });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Attachment upload failed.');
    } finally {
      setUploading(false);
    }
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPeerId || (!msgText.trim() && !pendingAttachment)) return;
    setSending(true);
    setError('');
    try {
      const res = await apiRequest<{ message: DirectMessageItem }>(`/api/messages/with/${selectedPeerId}`, {
        method: 'POST',
        body: JSON.stringify({
          content: msgText,
          attachmentName: pendingAttachment?.name || '',
          attachmentUrl: pendingAttachment?.url || '',
        }),
      });
      await saveDirectMessageToFirestore({
        conversationId: res.message.conversation_id,
        messageId: res.message.id,
        peerFirebaseUid: activePeer?.firebase_uid,
        content: res.message.content,
        attachmentName: res.message.attachment_name,
        attachmentUrl: res.message.attachment_url,
      });
      setMsgText('');
      setPendingAttachment(null);
      setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
      await loadThreads();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send message.');
    } finally {
      setSending(false);
    }
  }

  async function confirmDeleteMessage() {
    if (!pendingDeleteMsgId) return;
    setDeletingMsg(true);
    try {
      const targetId = pendingDeleteMsgId;
      await apiRequest(`/api/messages/${targetId}`, { method: 'DELETE' });
      if (conversationId) {
        await saveDirectMessageToFirestore({
          conversationId,
          messageId: targetId,
          peerFirebaseUid: activePeer?.firebase_uid,
          content: '',
          isDeleted: true,
        });
      }
      setMessages((prev) => prev.filter((m) => m.id !== targetId));
      setPendingDeleteMsgId(null);
      await loadThreads();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete message.');
    } finally {
      setDeletingMsg(false);
    }
  }

  async function handleToggleBlock(peerId: string) {
    setError('');
    try {
      if (isBlockedByMe) {
        await apiRequest(`/api/blocks/${peerId}`, { method: 'DELETE' });
        await saveUserBlockToFirestore({
          blockedInternalId: peerId,
          blockedFirebaseUid: activePeer?.firebase_uid,
          blocked: false,
        });
        setIsBlockedByMe(false);
        setNotice('Classmate unblocked.');
      } else {
        await apiRequest(`/api/blocks/${peerId}`, { method: 'POST' });
        await saveUserBlockToFirestore({
          blockedInternalId: peerId,
          blockedFirebaseUid: activePeer?.firebase_uid,
          blocked: true,
        });
        setIsBlockedByMe(true);
        setNotice('Classmate blocked. Direct messaging is now disabled between both accounts.');
      }
      await loadThreads();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update block status.');
    }
  }

  async function handleSubmitReport(e: React.FormEvent) {
    e.preventDefault();
    if (!reportTarget) return;
    setError('');
    try {
      const res = await apiRequest<{ id: string }>('/api/moderation/report', {
        method: 'POST',
        body: JSON.stringify({
          targetType: 'direct_message',
          targetId: reportTarget.id,
          reason: reportReason,
          details: `Reported inside Direct Messages conversation ${reportTarget.conversation_id}`,
        }),
      });
      await saveModerationCaseToFirestore({
        id: res.id,
        targetType: 'direct_message',
        targetId: reportTarget.id,
        reason: reportReason,
        status: 'open',
      });
      setReportTarget(null);
      setNotice('Direct message reported to authorized Safety & Moderation Administrators.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit report.');
    }
  }

  const isSuper = isSuperAdminRole(user.role);
  const dmDisabledGlobally = settings ? !settings.community_direct_messaging_enabled && !isSuper : false;
  const messagingRestricted = access ? !access.canSendMessages || dmDisabledGlobally : false;
  const canAttach = settings ? settings.community_file_sharing_enabled || isSuper : true;

  const filteredThreads = threads.filter((t) =>
    !searchQuery.trim()
      ? true
      : t.peer_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (t.peer_student_number || '').toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredClassmates = classmates.filter((s) =>
    !searchQuery.trim()
      ? true
      : s.full_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (s.student_number || '').toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Direct Messages</h1>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
            Private classmate study discussions protected by school community safety standards
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowNewPicker((v) => !v)}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#0B1B3A] hover:bg-[#132954] text-[#F3D37A] border border-[#D4AF37]/40 text-xs font-semibold min-h-[40px]"
        >
          <Plus className="w-4 h-4" />
          <span>{showNewPicker ? 'View Conversations' : 'New Conversation'}</span>
        </button>
      </div>

      {/* Prominent Privacy Disclosure Banner */}
      <div className="rounded-2xl bg-[#0B1B3A]/5 dark:bg-[#0B1B3A]/40 border border-[#D4AF37]/40 p-4 flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-[#9A7418] dark:text-[#F3D37A] shrink-0 mt-0.5" />
        <div className="text-xs text-slate-700 dark:text-zinc-200 leading-relaxed">
          <div className="font-semibold text-[#0B1B3A] dark:text-[#F3D37A] mb-0.5">
            Community Safety &amp; Privacy Notice
          </div>
          {settings?.community_privacy_notice ||
            'Messages, study groups, and uploaded files in this community may be reviewed by authorized administrators when necessary for safety and moderation.'}
        </div>
      </div>

      {/* Account Restriction or Warnings Notice */}
      {access && (!access.canSendMessages || access.moderation_warnings > 0) && (
        <div
          className={`rounded-2xl p-4 border text-xs space-y-1.5 ${
            !access.canSendMessages
              ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-800 dark:text-red-200'
              : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200'
          }`}
        >
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              {!access.canSendMessages
                ? `Messaging Access ${access.community_status.toUpperCase()}${access.messaging_blocked ? ' (Messaging Blocked)' : ''}`
                : `Safety Warnings Recorded: ${access.moderation_warnings}`}
            </span>
          </div>
          {access.community_restriction_reason && (
            <p>Reason: {access.community_restriction_reason}</p>
          )}
          {access.community_restricted_until && (
            <p>Restriction expires: {new Date(access.community_restricted_until).toLocaleString()}</p>
          )}
          {warnings.length > 0 && (
            <p className="opacity-90">
              Latest warning ({warnings[0].issued_by_name}): {warnings[0].reason}
            </p>
          )}
        </div>
      )}

      {dmDisabledGlobally && (
        <div className="rounded-2xl bg-slate-100 dark:bg-zinc-900 border border-slate-300 dark:border-zinc-700 p-4 flex items-center gap-2.5 text-xs text-slate-700 dark:text-zinc-300">
          <Lock className="w-4 h-4 text-amber-600 shrink-0" />
          <span>Direct messaging is temporarily paused across the class by the Super Administrator.</span>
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

      {reportTarget && (
        <form
          onSubmit={handleSubmitReport}
          className="rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 p-4 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex-1 min-w-[220px] space-y-1">
            <div className="text-xs font-semibold text-red-700 dark:text-red-300">
              Report direct message from {reportTarget.sender_name}
            </div>
            <p className="text-[11px] text-slate-600 dark:text-zinc-400 line-clamp-1">
              “{reportTarget.content}”
            </p>
            <input
              type="text"
              required
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              placeholder="Explain why this message violates class safety guidelines..."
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
            <button type="submit" className="px-4 py-2 rounded-lg bg-red-600 text-white text-xs font-semibold">
              Submit Report
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Thread / Classmate Picker */}
        <div className={`space-y-3 ${selectedPeerId ? 'hidden lg:block lg:col-span-4' : 'col-span-1 lg:col-span-4'}`}>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={showNewPicker ? 'Search classmates...' : 'Filter conversations...'}
            className="w-full px-3.5 py-2.5 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
          />

          <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 divide-y divide-slate-100 dark:divide-zinc-800 max-h-[520px] overflow-y-auto">
            {showNewPicker ? (
              filteredClassmates.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">No classmates match your search.</div>
              ) : (
                filteredClassmates.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setSelectedPeerId(c.id);
                      setShowNewPicker(false);
                    }}
                    className="w-full p-3.5 text-left hover:bg-slate-50 dark:hover:bg-zinc-800/60 flex items-center gap-3 transition-colors"
                  >
                    <img
                      src={c.avatar_url || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
                      alt={c.full_name}
                      referrerPolicy="no-referrer"
                      className="w-9 h-9 rounded-xl object-cover shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold truncate">{c.full_name}</div>
                      <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                        {formatRoleLabel(c.role)} · {formatStudentNumberLabel(c.student_number)}
                      </div>
                    </div>
                  </button>
                ))
              )
            ) : filteredThreads.length === 0 ? (
              <div className="p-8 text-center space-y-2 text-xs text-slate-500 dark:text-zinc-400">
                <MessageSquare className="w-7 h-7 mx-auto text-slate-400" />
                <p className="font-medium text-slate-700 dark:text-zinc-300">No conversations yet</p>
                <p>Click “New Conversation” to message a classmate.</p>
              </div>
            ) : (
              filteredThreads.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedPeerId(t.peer_id)}
                  className={`w-full p-3.5 text-left flex items-center gap-3 transition-colors ${
                    selectedPeerId === t.peer_id
                      ? 'bg-blue-50/70 dark:bg-blue-950/30'
                      : 'hover:bg-slate-50 dark:hover:bg-zinc-800/60'
                  }`}
                >
                  <img
                    src={t.peer_avatar || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
                    alt={t.peer_name}
                    referrerPolicy="no-referrer"
                    className="w-9 h-9 rounded-xl object-cover shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold truncate">{t.peer_name}</span>
                      <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
                        {t.message_count} msgs
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate mt-0.5">
                      {t.last_message || 'Start chatting...'}
                    </p>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        {/* Right Conversation Thread */}
        <div className={`lg:col-span-8 ${selectedPeerId ? 'col-span-1' : 'hidden lg:block'}`}>
          {selectedPeerId && activePeer ? (
            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 flex flex-col min-h-[540px]">
              <div className="p-4 border-b border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => setSelectedPeerId(null)}
                    className="lg:hidden text-xs font-semibold text-blue-600 dark:text-blue-400"
                  >
                    ← Back
                  </button>
                  <img
                    src={activePeer.avatar_url || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
                    alt={activePeer.full_name}
                    referrerPolicy="no-referrer"
                    className="w-9 h-9 rounded-xl object-cover shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-bold truncate">{activePeer.full_name}</div>
                    <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                      {formatRoleLabel(activePeer.role)} · {formatStudentNumberLabel(activePeer.student_number)}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleToggleBlock(activePeer.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border ${
                    isBlockedByMe
                      ? 'border-emerald-300 text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30'
                      : 'border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 hover:text-red-600'
                  }`}
                >
                  <Ban className="w-3.5 h-3.5" />
                  <span>{isBlockedByMe ? 'Unblock User' : 'Block User'}</span>
                </button>
              </div>

              <div className="flex-1 p-4 sm:p-5 overflow-y-auto space-y-3 max-h-[420px]">
                {messages.length === 0 ? (
                  <div className="py-14 text-center text-xs text-slate-500 dark:text-zinc-400">
                    No messages yet with {activePeer.full_name}. Say hello below!
                  </div>
                ) : (
                  messages.map((m) => {
                    const isMine = m.sender_id === user.id;
                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                      >
                        <div
                          className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-4 py-3 border ${
                            isMine
                              ? 'bg-[#0B1B3A] text-white border-[#0B1B3A]'
                              : 'bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-4 mb-1">
                            <span className={`text-[11px] font-semibold ${isMine ? 'text-[#F3D37A]' : 'text-slate-600 dark:text-zinc-300'}`}>
                              {m.sender_name}
                            </span>
                            <div className="flex items-center gap-2">
                              {!isMine && (
                                <button
                                  type="button"
                                  onClick={() => setReportTarget(m)}
                                  title="Report direct message"
                                  className="text-slate-400 hover:text-red-500"
                                >
                                  <Flag className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {(isMine || isSuper) && (
                                <button
                                  type="button"
                                  onClick={() => setPendingDeleteMsgId(m.id)}
                                  title="Delete message"
                                  className={`${isMine ? 'text-slate-300 hover:text-red-300' : 'text-slate-400 hover:text-red-500'}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                          <p className="text-xs sm:text-sm whitespace-pre-wrap break-words">{m.content}</p>
                          {m.attachment_url && (
                            <a
                              href={m.attachment_url}
                              download={m.attachment_name || 'attachment'}
                              className={`mt-2 inline-flex items-center gap-1.5 text-[11px] underline ${
                                isMine ? 'text-[#F3D37A]' : 'text-blue-600 dark:text-blue-400'
                              }`}
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>{m.attachment_name || 'Download Attachment'}</span>
                            </a>
                          )}
                          <div className={`text-[10px] mt-1 ${isMine ? 'text-slate-300' : 'text-slate-400'}`}>
                            {new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <form onSubmit={handleSend} className="p-4 border-t border-slate-200 dark:border-zinc-800 space-y-2.5">
                {pendingAttachment && (
                  <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-blue-50 dark:bg-blue-950/30 text-xs text-blue-700 dark:text-blue-300">
                    <span className="truncate">Attached: {pendingAttachment.name}</span>
                    <button
                      type="button"
                      onClick={() => setPendingAttachment(null)}
                      className="text-red-600 font-semibold"
                    >
                      Remove
                    </button>
                  </div>
                )}
                <div className="flex items-center gap-2">
                  {canAttach && (
                    <label className="p-2.5 rounded-xl border border-slate-200 dark:border-zinc-700 hover:bg-slate-50 dark:hover:bg-zinc-800 cursor-pointer shrink-0">
                      <Paperclip className="w-4 h-4 text-slate-600 dark:text-zinc-300" />
                      <input type="file" onChange={handleAttachFile} disabled={uploading || messagingRestricted} className="hidden" />
                    </label>
                  )}
                  <input
                    type="text"
                    value={msgText}
                    onChange={(e) => setMsgText(e.target.value)}
                    disabled={messagingRestricted || isBlockedByMe}
                    placeholder={
                      isBlockedByMe
                        ? 'Unblock this user to resume messaging...'
                        : messagingRestricted
                        ? 'Messaging restricted by moderation or community settings...'
                        : `Message ${activePeer.full_name}...`
                    }
                    className="flex-1 px-4 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 disabled:opacity-60"
                  />
                  <button
                    type="submit"
                    disabled={sending || messagingRestricted || isBlockedByMe || (!msgText.trim() && !pendingAttachment)}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    <Send className="w-4 h-4" />
                    <span>Send</span>
                  </button>
                </div>
              </form>
            </div>
          ) : (
            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-12 text-center space-y-2">
              <MessageSquare className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-medium">Select a classmate conversation</p>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Discuss IGCSE revision topics privately or start a new chat from the list.
              </p>
            </div>
          )}
        </div>
      </div>

      <ConfirmActionModal
        open={Boolean(pendingDeleteMsgId)}
        title="Remove Direct Message?"
        description="This message will be removed from the conversation view. Super Admins can review or restore flagged content if needed."
        confirmLabel="Remove Message"
        variant="danger"
        loading={deletingMsg}
        onCancel={() => setPendingDeleteMsgId(null)}
        onConfirm={() => void confirmDeleteMessage()}
      />
    </div>
  );
};
