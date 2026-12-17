import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  AtSign,
  BarChart3,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  ChevronUp,
  Copy,
  Crown,
  Edit3,
  ExternalLink,
  Flag,
  Forward,
  Info,
  Loader2,
  Lock,
  Mic,
  Paperclip,
  Pin,
  PinOff,
  Reply,
  Search,
  Send,
  Shield,
  ShieldCheck,
  Smile,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { doc, onSnapshot } from 'firebase/firestore';
import {
  apiRequest,
  fetchAuthenticatedBlobUrl,
  uploadCommunityFileWithProgress,
} from '../lib/api';
import {
  saveClassCommunityMessageToFirestore,
  saveClassCommunityPollToFirestore,
  saveClassCommunityPollVoteToFirestore,
  saveClassCommunityReactionToFirestore,
  saveClassCommunityReadStateToFirestore,
  saveCommunityPrefsToFirestore,
} from '../lib/cloudPersistence';
import { auth, db } from '../lib/firebase';
import { ClassCommunityAdminDrawer } from './ClassCommunityAdminDrawer';
import { CommunityFileCard, CommunityFilePreviewModal } from './CommunityFileComponents';
import { CommunityPollCard, CommunityPollModal } from './CommunityPollComponents';
import { CommunityVoicePlayer, CommunityVoiceRecorder } from './CommunityVoiceRecorder';
import ConfirmActionModal from './ConfirmActionModal';
import { GirlsGroupMembershipModal } from './GirlsGroupMembershipModal';
import type {
  ClassCommunityAttachment,
  ClassCommunityBootstrapPayload,
  ClassCommunityMember,
  ClassCommunityMessage,
  ClassCommunityNotificationPrefs,
  UserProfile,
} from '../types';

interface ClassCommunityViewProps {
  user: UserProfile;
  latestWsEvent: {
    event: string;
    groupId?: string;
    [key: string]: unknown;
  } | null;
  sendWsMessage?: (payload: Record<string, unknown>) => boolean;
  onUnreadCountChange?: (count: number) => void;
}

const QUICK_REACTIONS = ['👍', '❤️', '🔥', '👏', '🎓', '😂', '😮', '🙏'];
const EMOJI_PICKER_GRID = [
  '👍', '❤️', '🔥', '👏', '😂', '😊', '😍', '🤩',
  '😮', '😢', '🙏', '🎉', '🎓', '📚', '✅', '💡',
  '💯', '🤝', '⭐', '🚀', '⚡', '📝', '🔬', '🧮',
];

const ACCEPTED_COMMUNITY_FILES =
  '.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.md,.png,.jpg,.jpeg,.webp';

function formatMessageTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

function formatDateHeading(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const today = new Date();
  const yesterday = new Date(Date.now() - 86400_000);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function renderMessageTextWithMentionsAndLinks(
  text: string,
  mentions: Array<{ id: string; fullName: string }>,
  isMine: boolean
) {
  if (!text) return null;
  const mentionNames = mentions.map((m) => `@${m.fullName}`).sort((a, b) => b.length - a.length);
  const urlRegex = /(https?:\/\/[^\s<>"')]+)/gi;
  const parts = text.split(urlRegex);

  return parts.map((segment, idx) => {
    if (/^https?:\/\//i.test(segment)) {
      return (
        <a
          key={`url-${idx}`}
          href={segment}
          target="_blank"
          rel="noopener noreferrer"
          className={`underline break-all font-medium ${
            isMine ? 'text-amber-200 hover:text-white' : 'text-[var(--text-link)]'
          }`}
        >
          {segment}
        </a>
      );
    }

    if (mentionNames.length === 0) {
      return <React.Fragment key={`txt-${idx}`}>{segment}</React.Fragment>;
    }

    const escaped = mentionNames.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const mentionRegex = new RegExp(`(${escaped.join('|')})`, 'g');
    const subParts = segment.split(mentionRegex);

    return (
      <React.Fragment key={`seg-${idx}`}>
        {subParts.map((sub, sIdx) =>
          mentionNames.includes(sub) ? (
            <span
              key={`m-${idx}-${sIdx}`}
              className={`inline-block px-1 py-0.2 rounded font-semibold ${
                isMine
                  ? 'bg-white/20 text-white'
                  : 'bg-[var(--accent-secondary)]/15 text-[var(--text-link)]'
              }`}
            >
              {sub}
            </span>
          ) : (
            <React.Fragment key={`s-${idx}-${sIdx}`}>{sub}</React.Fragment>
          )
        )}
      </React.Fragment>
    );
  });
}

export const ClassCommunityView: React.FC<ClassCommunityViewProps> = ({
  user,
  latestWsEvent,
  sendWsMessage,
  onUnreadCountChange,
}) => {
  const [activeGroupId, setActiveGroupId] = useState<'main_10d' | 'girls_10d'>('main_10d');
  const [bootstrap, setBootstrap] = useState<ClassCommunityBootstrapPayload | null>(null);
  const [messages, setMessages] = useState<ClassCommunityMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [accessError, setAccessError] = useState('');
  const [bannerError, setBannerError] = useState('');
  const [toastMsg, setToastMsg] = useState('');

  // Composer & Actions state
  const [composerText, setComposerText] = useState('');
  const [sending, setSending] = useState(false);
  const [replyTarget, setReplyTarget] = useState<ClassCommunityMessage | null>(null);
  const [editingTarget, setEditingTarget] = useState<ClassCommunityMessage | null>(null);
  const [markImportant, setMarkImportant] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadingName, setUploadingName] = useState('');

  // @Mention autocomplete
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionCursorIdx, setMentionCursorIdx] = useState(0);
  const [selectedMentions, setSelectedMentions] = useState<Array<{ id: string; fullName: string }>>([]);

  // Search, Pinned Banner, Scroll & Typing indicators
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [pinnedCycleIdx, setPinnedCycleIdx] = useState(0);
  const [typingUsers, setTypingUsers] = useState<Record<string, { fullName: string; expiresAt: number }>>({});
  const [isNearBottom, setIsNearBottom] = useState(true);
  const [liveUnreadBelow, setLiveUnreadBelow] = useState(0);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [initialUnreadBoundaryId, setInitialUnreadBoundaryId] = useState<string | null>(null);

  // Modals & Popovers
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'info' | 'notifications' | 'settings' | 'logs'>('info');
  const [girlsModalOpen, setGirlsModalOpen] = useState(false);
  const [pollModalOpen, setPollModalOpen] = useState(false);
  const [forwardTarget, setForwardTarget] = useState<ClassCommunityMessage | null>(null);
  const [forwardNote, setForwardNote] = useState('');
  const [previewFile, setPreviewFile] = useState<{ attachment: ClassCommunityAttachment; url: string } | null>(null);
  const [reactionPickerMsgId, setReactionPickerMsgId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ClassCommunityMessage | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deletingMsg, setDeletingMsg] = useState(false);
  const [reportTarget, setReportTarget] = useState<{ type: 'community_message' | 'community_poll'; id: string; label: string } | null>(null);
  const [reportReason, setReportReason] = useState('Inappropriate language');
  const [reportDetails, setReportDetails] = useState('');
  const [resolvedGroupAvatar, setResolvedGroupAvatar] = useState('');

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const lastTypingEmitRef = useRef<number>(0);

  function showToast(msg: string) {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((curr) => (curr === msg ? '' : curr));
    }, 2800);
  }

  function handleSelectGroup(nextGroupId: 'main_10d' | 'girls_10d') {
    if (nextGroupId === activeGroupId) return;
    setActiveGroupId(nextGroupId);
    setLoading(true);
    setAccessError('');
    setBannerError('');
    setReplyTarget(null);
    setEditingTarget(null);
    setForwardTarget(null);
    setDeleteTarget(null);
    setReactionPickerMsgId(null);
    setInitialUnreadBoundaryId(null);
    setSearchOpen(false);
    setSearchQuery('');
    setLiveUnreadBelow(0);
    setTypingUsers({});
    setIsNearBottom(true);
    setPinnedCycleIdx(0);
    setRecordingVoice(false);
  }

  const markAsRead = useCallback(async (lastMsgId?: string, groupOverride?: 'main_10d' | 'girls_10d') => {
    const gId = groupOverride || activeGroupId;
    try {
      await apiRequest('/api/class-community/read', {
        method: 'POST',
        body: JSON.stringify({ groupId: gId, messageId: lastMsgId }),
      });
      void saveClassCommunityReadStateToFirestore({
        groupId: gId,
        lastReadMessageId: lastMsgId || '',
      });
      setLiveUnreadBelow(0);
      setBootstrap((prev) =>
        prev
          ? {
              ...prev,
              unreadCount: 0,
              availableGroups: prev.availableGroups?.map((g) =>
                g.id === gId ? { ...g, unread_count: 0 } : g
              ),
            }
          : prev
      );
      if (gId === 'main_10d') {
        onUnreadCountChange?.(0);
      }
    } catch {
      // ignore non-fatal read cursor update failure
    }
  }, [activeGroupId, onUnreadCountChange]);

  const loadBootstrapAndMessages = useCallback(async (q = '', targetGroupId?: 'main_10d' | 'girls_10d') => {
    const gId = targetGroupId || activeGroupId;
    try {
      const [boot, msgRes] = await Promise.all([
        apiRequest<ClassCommunityBootstrapPayload>(
          `/api/class-community?groupId=${encodeURIComponent(gId)}`
        ),
        apiRequest<{ messages: ClassCommunityMessage[]; hasMore: boolean }>(
          `/api/class-community/messages?groupId=${encodeURIComponent(gId)}&limit=45${
            q ? `&q=${encodeURIComponent(q)}` : ''
          }`
        ),
      ]);
      setBootstrap(boot);
      setMessages(msgRes.messages);
      setHasMore(msgRes.hasMore);
      setAccessError('');
      const totalUnread = (boot.availableGroups || []).reduce(
        (sum, g) => sum + (g.id === gId ? 0 : Number(g.unread_count || 0)),
        0
      );
      onUnreadCountChange?.(totalUnread || boot.unreadCount);

      if (!q && boot.lastReadAt && boot.unreadCount > 0) {
        const firstUnread = msgRes.messages.find(
          (m) => !m.isDeleted && m.senderId !== user.id && m.createdAt > boot.lastReadAt!
        );
        if (firstUnread) setInitialUnreadBoundaryId(firstUnread.id);
      }

      if (!q && msgRes.messages.length > 0) {
        const latest = msgRes.messages[msgRes.messages.length - 1];
        void markAsRead(latest.id, gId);
      }
    } catch (err) {
      setAccessError(err instanceof Error ? err.message : 'Unable to load Class Community.');
    } finally {
      setLoading(false);
    }
  }, [activeGroupId, markAsRead, onUnreadCountChange, user.id]);

  useEffect(() => {
    void loadBootstrapAndMessages('', activeGroupId);
  }, [loadBootstrapAndMessages, activeGroupId]);

  // Resolve protected group avatar if stored under /api/class-community/files/
  useEffect(() => {
    const rawAvatar = bootstrap?.group.avatar_url || '';
    if (!rawAvatar) return;
    if (rawAvatar.startsWith('/api/class-community/files/')) {
      void fetchAuthenticatedBlobUrl(rawAvatar)
        .then(setResolvedGroupAvatar)
        .catch(() => setResolvedGroupAvatar('/assets/aistudio/WhatsApp_Image_2026-12-15_at_7.12.23_PM__1__5dd3f8be.jpeg'));
    } else {
      setResolvedGroupAvatar(rawAvatar);
    }
  }, [bootstrap?.group.avatar_url]);

  // Debounced search query
  useEffect(() => {
    if (!searchOpen) return;
    const t = setTimeout(() => {
      void apiRequest<{ messages: ClassCommunityMessage[]; hasMore: boolean }>(
        `/api/class-community/messages?groupId=${encodeURIComponent(activeGroupId)}&limit=60&q=${encodeURIComponent(
          searchQuery.trim()
        )}`
      )
        .then((res) => {
          setMessages(res.messages);
          setHasMore(res.hasMore);
        })
        .catch(() => {});
    }, 250);
    return () => clearTimeout(t);
  }, [searchQuery, searchOpen, activeGroupId]);

  // Real-time Firestore group settings sync across devices
  useEffect(() => {
    if (!auth.currentUser || auth.currentUser.isAnonymous) return;
    let firstSnap = true;
    const unsub = onSnapshot(
      doc(db, 'classCommunity', activeGroupId),
      (snap) => {
        if (firstSnap) {
          firstSnap = false;
          return;
        }
        if (snap.exists() && !snap.metadata.hasPendingWrites) {
          void loadBootstrapAndMessages(searchOpen ? searchQuery : '', activeGroupId);
        }
      },
      () => {}
    );
    return () => unsub();
  }, [activeGroupId, loadBootstrapAndMessages, searchOpen, searchQuery]);

  // Prune expired typing indicators
  useEffect(() => {
    const interval = setInterval(() => {
      const now = Date.now();
      setTypingUsers((prev) => {
        const entries = Object.entries(prev).filter(([, v]) => v.expiresAt > now);
        if (entries.length === Object.keys(prev).length) return prev;
        return Object.fromEntries(entries);
      });
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  // Scroll to bottom on initial load
  useEffect(() => {
    if (!loading && messages.length > 0 && isNearBottom) {
      requestAnimationFrame(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
      });
    }
  }, [loading, activeGroupId]);

  // Handle real-time WebSocket events (strictly scoped by groupId)
  useEffect(() => {
    if (!latestWsEvent || !latestWsEvent.event?.startsWith('community:')) return;
    const evt = latestWsEvent.event;
    const evtGroupId = String(latestWsEvent.groupId || 'main_10d');

    if (evt === 'community:presence' && Array.isArray(latestWsEvent.onlineUserIds)) {
      const onlineIds = latestWsEvent.onlineUserIds as string[];
      setBootstrap((prev) => (prev ? { ...prev, onlineUserIds: onlineIds } : prev));
      return;
    }

    if (evt === 'community:members-updated') {
      void loadBootstrapAndMessages(searchOpen ? searchQuery : '', activeGroupId);
      return;
    }

    if (evt === 'community:settings-updated' || evt === 'community:moderators-updated') {
      if (evtGroupId === activeGroupId) {
        void loadBootstrapAndMessages(searchOpen ? searchQuery : '', activeGroupId);
      }
      return;
    }

    if (evt === 'community:typing') {
      if (evtGroupId !== activeGroupId) return;
      const uid = String(latestWsEvent.userId || '');
      const fullName = String(latestWsEvent.fullName || 'Classmate');
      const isTyping = Boolean(latestWsEvent.isTyping);
      if (!uid || uid === user.id) return;
      setTypingUsers((prev) => {
        if (!isTyping) {
          const next = { ...prev };
          delete next[uid];
          return next;
        }
        return { ...prev, [uid]: { fullName, expiresAt: Date.now() + 3500 } };
      });
      return;
    }

    if (evt === 'community:message' && latestWsEvent.message) {
      const incoming = latestWsEvent.message as ClassCommunityMessage;
      const msgGroupId = incoming.groupId || evtGroupId;
      if (msgGroupId !== activeGroupId) {
        if (incoming.senderId !== user.id) {
          setBootstrap((prev) =>
            prev
              ? {
                  ...prev,
                  availableGroups: prev.availableGroups?.map((g) =>
                    g.id === msgGroupId ? { ...g, unread_count: Number(g.unread_count || 0) + 1 } : g
                  ),
                }
              : prev
          );
        }
        return;
      }
      setMessages((prev) => {
        if (prev.some((m) => m.id === incoming.id)) {
          return prev.map((m) => (m.id === incoming.id ? incoming : m));
        }
        return [...prev, incoming];
      });
      setTypingUsers((prev) => {
        if (!prev[incoming.senderId]) return prev;
        const next = { ...prev };
        delete next[incoming.senderId];
        return next;
      });
      if (isNearBottom || incoming.senderId === user.id) {
        requestAnimationFrame(() => {
          messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        });
        void markAsRead(incoming.id, activeGroupId);
      } else {
        setLiveUnreadBelow((c) => c + 1);
      }
      return;
    }

    if (evt === 'community:message-updated' && latestWsEvent.message) {
      const updated = latestWsEvent.message as ClassCommunityMessage;
      if ((updated.groupId || evtGroupId) !== activeGroupId) return;
      setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      return;
    }

    if (evt === 'community:pin-updated' && latestWsEvent.message) {
      const updated = latestWsEvent.message as ClassCommunityMessage;
      if ((updated.groupId || evtGroupId) !== activeGroupId) return;
      setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      setBootstrap((prev) => {
        if (!prev) return prev;
        const without = prev.pinnedMessages.filter((p) => p.id !== updated.id);
        return {
          ...prev,
          pinnedMessages: updated.isPinned ? [updated, ...without] : without,
        };
      });
      return;
    }

    if (evt === 'community:message-deleted' && latestWsEvent.messageId) {
      if (evtGroupId !== activeGroupId) return;
      const deletedId = String(latestWsEvent.messageId);
      const deletedReason = String(latestWsEvent.deletedReason || 'Message deleted');
      setMessages((prev) =>
        prev.map((m) =>
          m.id === deletedId
            ? {
                ...m,
                isDeleted: true,
                isPinned: false,
                content: '',
                attachment: null,
                voiceNote: null,
                poll: null,
                reactions: [],
                deletedReason,
              }
            : m
        )
      );
      setBootstrap((prev) =>
        prev
          ? { ...prev, pinnedMessages: prev.pinnedMessages.filter((p) => p.id !== deletedId) }
          : prev
      );
      return;
    }

    if (evt === 'community:read-receipt') {
      if (evtGroupId !== activeGroupId) return;
      const readerId = String(latestWsEvent.userId || '');
      if (!readerId || readerId === user.id) return;
      setMessages((prev) =>
        prev.map((m) =>
          m.senderId === user.id && m.deliveryStatus !== 'read'
            ? { ...m, deliveryStatus: 'read', readByCount: Math.max(1, m.readByCount) }
            : m
        )
      );
      return;
    }
  }, [latestWsEvent, user.id, activeGroupId, isNearBottom, markAsRead, loadBootstrapAndMessages, searchOpen, searchQuery]);

  async function loadOlderMessages() {
    if (loadingOlder || !hasMore || messages.length === 0) return;
    setLoadingOlder(true);
    const container = scrollContainerRef.current;
    const prevHeight = container?.scrollHeight || 0;
    try {
      const oldest = messages[0];
      const res = await apiRequest<{ messages: ClassCommunityMessage[]; hasMore: boolean }>(
        `/api/class-community/messages?groupId=${encodeURIComponent(activeGroupId)}&limit=45&before=${encodeURIComponent(
          oldest.createdAt
        )}${searchOpen && searchQuery.trim() ? `&q=${encodeURIComponent(searchQuery.trim())}` : ''}`
      );
      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const fresh = res.messages.filter((m) => !existingIds.has(m.id));
        return [...fresh, ...prev];
      });
      setHasMore(res.hasMore);
      requestAnimationFrame(() => {
        if (container) {
          container.scrollTop = container.scrollHeight - prevHeight;
        }
      });
    } catch {
      setBannerError('Could not load earlier messages.');
    } finally {
      setLoadingOlder(false);
    }
  }

  function handleScroll() {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distanceFromBottom < 90;
    setIsNearBottom(near);
    if (near && liveUnreadBelow > 0) {
      const lastMsg = messages[messages.length - 1];
      void markAsRead(lastMsg?.id);
    }
  }

  function jumpToMessage(msgId: string) {
    const el = document.getElementById(`cc-msg-${msgId}`);
    if (!el) {
      showToast('Message is further up in history — click "Load earlier messages".');
      return;
    }
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedMsgId(msgId);
    setTimeout(() => setHighlightedMsgId((curr) => (curr === msgId ? null : curr)), 2000);
  }

  function handleComposerInput(val: string) {
    setComposerText(val);

    // Emit throttled typing indicator scoped to activeGroupId
    const now = Date.now();
    if (sendWsMessage && val.trim() && now - lastTypingEmitRef.current > 1800) {
      lastTypingEmitRef.current = now;
      sendWsMessage({ event: 'community:typing', groupId: activeGroupId, isTyping: true });
    } else if (sendWsMessage && !val.trim()) {
      sendWsMessage({ event: 'community:typing', groupId: activeGroupId, isTyping: false });
    }

    // Detect @mention query at caret
    const caret = textareaRef.current?.selectionStart ?? val.length;
    const upToCaret = val.slice(0, caret);
    const match = upToCaret.match(/(?:^|\s)@([a-zA-Z0-9_\-\s]{0,25})$/);
    if (match) {
      setMentionQuery(match[1].toLowerCase());
      setMentionCursorIdx(0);
    } else {
      setMentionQuery(null);
    }
  }

  const mentionCandidates: ClassCommunityMember[] = useMemo(() => {
    if (mentionQuery === null || !bootstrap) return [];
    return bootstrap.members
      .filter(
        (m) =>
          m.id !== user.id &&
          m.membership_status !== 'removed' &&
          (m.full_name.toLowerCase().includes(mentionQuery) ||
            (m.student_number || '').toLowerCase().includes(mentionQuery))
      )
      .slice(0, 6);
  }, [mentionQuery, bootstrap, user.id]);

  function insertMention(member: ClassCommunityMember) {
    const caret = textareaRef.current?.selectionStart ?? composerText.length;
    const upToCaret = composerText.slice(0, caret);
    const afterCaret = composerText.slice(caret);
    const replaced = upToCaret.replace(/(?:^|\s)@[a-zA-Z0-9_\-\s]{0,25}$/, (fullMatch) => {
      const leadingSpace = fullMatch.startsWith(' ') ? ' ' : '';
      return `${leadingSpace}@${member.full_name} `;
    });
    const nextText = `${replaced}${afterCaret}`;
    setComposerText(nextText);
    setMentionQuery(null);
    setSelectedMentions((prev) =>
      prev.some((p) => p.id === member.id) ? prev : [...prev, { id: member.id, fullName: member.full_name }]
    );
    requestAnimationFrame(() => textareaRef.current?.focus());
  }

  async function handleSendTextOrEdit(e?: React.FormEvent) {
    e?.preventDefault();
    const text = composerText.trim();
    if (!text || sending) return;

    setBannerError('');
    setSending(true);
    try {
      if (editingTarget) {
        const res = await apiRequest<{ message: ClassCommunityMessage }>(
          `/api/class-community/messages/${editingTarget.id}`,
          {
            method: 'PATCH',
            body: JSON.stringify({ groupId: activeGroupId, content: text }),
          }
        );
        if (res.message) {
          await saveClassCommunityMessageToFirestore(activeGroupId, res.message);
          setMessages((prev) => prev.map((m) => (m.id === res.message.id ? res.message : m)));
        }
        setEditingTarget(null);
        setComposerText('');
        showToast('Message updated.');
      } else {
        const activeMentionIds = selectedMentions
          .filter((m) => text.includes(`@${m.fullName}`))
          .map((m) => m.id);

        const res = await apiRequest<{ message: ClassCommunityMessage }>('/api/class-community/messages', {
          method: 'POST',
          body: JSON.stringify({
            groupId: activeGroupId,
            messageType: 'text',
            content: text,
            replyToId: replyTarget?.id || null,
            mentions: activeMentionIds,
            isImportant: markImportant,
          }),
        });
        if (res.message) {
          await saveClassCommunityMessageToFirestore(activeGroupId, res.message);
          setMessages((prev) =>
            prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
          );
          requestAnimationFrame(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }));
        }
        setComposerText('');
        setReplyTarget(null);
        setSelectedMentions([]);
        setMarkImportant(false);
        setShowEmojiPicker(false);
        sendWsMessage?.({ event: 'community:typing', groupId: activeGroupId, isTyping: false });
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setSending(false);
    }
  }

  async function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      setBannerError('File exceeds maximum limit of 15 MB.');
      return;
    }
    setBannerError('');
    setUploadingName(file.name);
    setUploadProgress(5);
    try {
      const uploaded = await uploadCommunityFileWithProgress(
        file,
        file.name,
        'file',
        (pct) => {
          setUploadProgress(pct);
        },
        activeGroupId
      );
      const res = await apiRequest<{ message: ClassCommunityMessage }>('/api/class-community/messages', {
        method: 'POST',
        body: JSON.stringify({
          groupId: activeGroupId,
          messageType: 'file',
          content: composerText.trim(),
          replyToId: replyTarget?.id || null,
          attachment: uploaded,
          isImportant: markImportant,
        }),
      });
      if (res.message) {
        await saveClassCommunityMessageToFirestore(activeGroupId, res.message);
        setMessages((prev) =>
          prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
        );
        requestAnimationFrame(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }));
      }
      setComposerText('');
      setReplyTarget(null);
      setMarkImportant(false);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      setUploadProgress(null);
      setUploadingName('');
    }
  }

  async function handleSendVoiceNote(voiceNote: {
    fileId: string;
    fileName: string;
    fileUrl: string;
    mimeType: string;
    size: number;
    durationSeconds: number;
  }) {
    const res = await apiRequest<{ message: ClassCommunityMessage }>('/api/class-community/messages', {
      method: 'POST',
      body: JSON.stringify({
        groupId: activeGroupId,
        messageType: 'voice',
        content: '',
        replyToId: replyTarget?.id || null,
        voiceNote,
        isImportant: markImportant,
      }),
    });
    if (res.message) {
      await saveClassCommunityMessageToFirestore(activeGroupId, res.message);
      setMessages((prev) =>
        prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
      );
      requestAnimationFrame(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }));
    }
    setReplyTarget(null);
    setMarkImportant(false);
  }

  async function handleCreatePoll(payload: {
    question: string;
    description: string;
    options: string[];
    allowMultiple: boolean;
    isAnonymous: boolean;
    allowVoteChange: boolean;
    closesAt: string | null;
    isImportant: boolean;
  }) {
    const res = await apiRequest<{ message: ClassCommunityMessage }>('/api/class-community/polls', {
      method: 'POST',
      body: JSON.stringify({ ...payload, groupId: activeGroupId }),
    });
    if (res.message) {
      await saveClassCommunityMessageToFirestore(activeGroupId, res.message);
      if (res.message.poll) {
        await saveClassCommunityPollToFirestore(activeGroupId, res.message.poll);
      }
      setMessages((prev) =>
        prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
      );
      requestAnimationFrame(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }));
    }
  }

  async function handleVotePoll(pollId: string, optionIds: string[]) {
    try {
      const res = await apiRequest<{ poll?: ClassCommunityMessage['poll'] }>(
        `/api/class-community/polls/${pollId}/vote`,
        {
          method: 'POST',
          body: JSON.stringify({ groupId: activeGroupId, optionIds }),
        }
      );
      await saveClassCommunityPollVoteToFirestore({
        groupId: activeGroupId,
        pollId,
        optionIds,
        updatedPoll: res.poll,
      });
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Could not submit vote.');
    }
  }

  async function handleTogglePollClose(pollId: string, isClosed: boolean) {
    try {
      const res = await apiRequest<{ poll?: ClassCommunityMessage['poll'] }>(
        `/api/class-community/polls/${pollId}/close`,
        {
          method: 'PATCH',
          body: JSON.stringify({ groupId: activeGroupId, isClosed }),
        }
      );
      if (res.poll) {
        await saveClassCommunityPollToFirestore(activeGroupId, res.poll);
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Could not update poll status.');
    }
  }

  async function handleToggleReaction(messageId: string, emoji: string) {
    setReactionPickerMsgId(null);
    try {
      const res = await apiRequest<{ reactions?: ClassCommunityMessage['reactions'] }>(
        `/api/class-community/messages/${messageId}/react`,
        {
          method: 'POST',
          body: JSON.stringify({ groupId: activeGroupId, emoji }),
        }
      );
      const reactedNow = Boolean(
        res.reactions?.find((r) => r.emoji === emoji)?.reactedByMe
      );
      await saveClassCommunityReactionToFirestore({
        groupId: activeGroupId,
        messageId,
        emoji,
        reacted: reactedNow,
        userName: user.full_name,
      });
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Could not add reaction.');
    }
  }

  async function handleTogglePin(msg: ClassCommunityMessage) {
    try {
      const res = await apiRequest<{ message?: ClassCommunityMessage }>(
        `/api/class-community/messages/${msg.id}/pin`,
        {
          method: 'POST',
          body: JSON.stringify({ groupId: activeGroupId }),
        }
      );
      if (res.message) {
        await saveClassCommunityMessageToFirestore(activeGroupId, res.message);
      }
      showToast(msg.isPinned ? 'Message unpinned.' : `Message pinned to ${bootstrap?.group.name || 'Class Community'}.`);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Could not update pin.');
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeletingMsg(true);
    try {
      const res = await apiRequest<{ deletedReason?: string }>(
        `/api/class-community/messages/${deleteTarget.id}?groupId=${encodeURIComponent(activeGroupId)}`,
        {
          method: 'DELETE',
          body: JSON.stringify({ groupId: activeGroupId, reason: deleteReason.trim() }),
        }
      );
      await saveClassCommunityMessageToFirestore(activeGroupId, {
        ...deleteTarget,
        isDeleted: true,
        isPinned: false,
        content: '',
        deletedReason: res.deletedReason || deleteReason.trim() || 'Message deleted',
      });
      setDeleteTarget(null);
      setDeleteReason('');
      showToast('Message removed.');
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to delete message.');
    } finally {
      setDeletingMsg(false);
    }
  }

  async function handleConfirmForward(e: React.FormEvent) {
    e.preventDefault();
    if (!forwardTarget) return;
    try {
      const res = await apiRequest<{ message: ClassCommunityMessage }>('/api/class-community/messages', {
        method: 'POST',
        body: JSON.stringify({
          groupId: activeGroupId,
          messageType: forwardTarget.messageType === 'voice' ? 'voice' : forwardTarget.messageType === 'file' ? 'file' : 'text',
          content: forwardNote.trim() || forwardTarget.content,
          forwardedFromId: forwardTarget.id,
        }),
      });
      if (res.message) {
        await saveClassCommunityMessageToFirestore(activeGroupId, res.message);
        setMessages((prev) =>
          prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
        );
        requestAnimationFrame(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }));
      }
      setForwardTarget(null);
      setForwardNote('');
      showToast(`Message forwarded to ${bootstrap?.group.name || 'Class Community'}.`);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Could not forward message.');
    }
  }

  async function handleSubmitReport(e: React.FormEvent) {
    e.preventDefault();
    if (!reportTarget) return;
    try {
      await apiRequest('/api/moderation/report', {
        method: 'POST',
        body: JSON.stringify({
          targetType: reportTarget.type,
          targetId: reportTarget.id,
          reason: reportReason,
          details: reportDetails.trim(),
        }),
      });
      setReportTarget(null);
      setReportDetails('');
      showToast('Report submitted to School Moderation Team.');
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to submit report.');
    }
  }

  async function handleUpdateNotificationPrefs(next: ClassCommunityNotificationPrefs) {
    try {
      const res = await apiRequest<{ preferences: ClassCommunityNotificationPrefs }>(
        '/api/class-community/preferences',
        {
          method: 'PATCH',
          body: JSON.stringify(next),
        }
      );
      await saveCommunityPrefsToFirestore(res.preferences);
      setBootstrap((prev) => (prev ? { ...prev, notificationPrefs: res.preferences } : prev));
      showToast(res.preferences.muteAll ? 'Class Community notifications muted.' : 'Notification preferences saved.');
    } catch {
      setBannerError('Could not update notification preferences.');
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[420px] rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)]">
        <div className="flex items-center gap-2.5 text-sm text-[var(--text-secondary)]">
          <Loader2 className="w-5 h-5 animate-spin text-[var(--text-link)]" />
          <span>Connecting to {activeGroupId === 'girls_10d' ? 'GIRLS GROUP' : 'YEAR 10 – CLASS 10 D'}...</span>
        </div>
      </div>
    );
  }

  if (accessError || !bootstrap) {
    return (
      <div className="rounded-2xl bg-[var(--bg-card)] border border-rose-500/30 p-8 text-center space-y-3">
        <AlertTriangle className="w-10 h-10 text-rose-500 mx-auto" />
        <h2 className="font-display text-lg font-bold text-[var(--text-heading)]">
          Class Community Unavailable
        </h2>
        <p className="text-sm text-[var(--text-secondary)] max-w-md mx-auto">
          {accessError || 'You do not currently have access to this Class Community group.'}
        </p>
        {activeGroupId !== 'main_10d' && (
          <button
            type="button"
            onClick={() => handleSelectGroup('main_10d')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] text-xs font-semibold"
          >
            <Users className="w-4 h-4" />
            <span>Return to Public Class Group</span>
          </button>
        )}
      </div>
    );
  }

  const { group, members, totalMembersCount, onlineUserIds, pinnedMessages, permissions, notificationPrefs } =
    bootstrap;
  const availableGroups = bootstrap.availableGroups || [
    {
      id: 'main_10d',
      name: group.name,
      description: group.description,
      avatar_url: group.avatar_url,
      is_private: false,
      member_count: totalMembersCount,
      unread_count: bootstrap.unreadCount,
    },
  ];
  const activeTypers = Object.values(typingUsers).map((t) => t.fullName);
  const currentPinned = pinnedMessages.length > 0 ? pinnedMessages[pinnedCycleIdx % pinnedMessages.length] : null;

  return (
    <div className="flex flex-col h-[calc(100vh-11.5rem)] lg:h-[calc(100vh-7.25rem)] min-h-[540px] rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] shadow-lg overflow-hidden relative">
      {/* Group Switcher Strip (Public Class 10 D & Private Girls Group) */}
      {(availableGroups.length > 1 || permissions.isSuperAdmin) && (
        <div className="px-3.5 sm:px-5 py-2 bg-[var(--bg-secondary)]/55 border-b border-[var(--border-color)] flex flex-wrap items-center justify-between gap-2 z-20">
          <div className="flex flex-wrap items-center gap-1.5">
            {availableGroups.map((grp) => {
              const selected = activeGroupId === grp.id;
              return (
                <button
                  key={grp.id}
                  type="button"
                  onClick={() => handleSelectGroup(grp.id === 'girls_10d' ? 'girls_10d' : 'main_10d')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                    selected
                      ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] border-transparent shadow-xs'
                      : 'bg-[var(--bg-card)] text-[var(--text-main)] border-[var(--border-color)] hover:bg-[var(--bg-main)]'
                  }`}
                >
                  {grp.is_private ? <Lock className="w-3.5 h-3.5" /> : <Users className="w-3.5 h-3.5" />}
                  <span>{grp.name}</span>
                  {grp.is_private && (
                    <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.2 rounded bg-black/15">
                      Private
                    </span>
                  )}
                  {!selected && grp.unread_count > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[10px] font-bold">
                      {grp.unread_count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {permissions.isSuperAdmin && (
            <button
              type="button"
              onClick={() => setGirlsModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0B1B3A] text-[#F3D37A] border border-[#D4AF37]/40 text-xs font-semibold hover:bg-[#14264E] transition-colors"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Girls Group Access</span>
            </button>
          )}
        </div>
      )}

      {/* Top WhatsApp-style Group Header */}
      <header className="px-3.5 sm:px-5 py-3 bg-[var(--bg-card)] border-b border-[var(--border-color)] flex items-center justify-between gap-3 z-20">
        <button
          type="button"
          onClick={() => {
            setDrawerTab('info');
            setDrawerOpen(true);
          }}
          className="flex items-center gap-3 min-w-0 text-left group"
        >
          <div className="relative shrink-0">
            <img
              src={resolvedGroupAvatar || group.avatar_url}
              alt={group.name}
              className="w-10 h-10 sm:w-11 sm:h-11 rounded-full object-cover border-2 border-[var(--accent-primary)]/40 shadow-xs group-hover:scale-105 transition-transform"
            />
            <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-500 border-2 border-[var(--bg-card)]" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="font-display text-sm sm:text-base font-bold text-[var(--text-heading)] truncate">
                {group.name}
              </h1>
              {permissions.isModerator && !permissions.isAdmin && (
                <span className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                  <ShieldCheck className="w-3 h-3" />
                  <span>Mod</span>
                </span>
              )}
            </div>
            <p className="text-[11px] text-[var(--text-secondary)] truncate">
              {activeTypers.length > 0 ? (
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold animate-pulse">
                  {activeTypers.slice(0, 2).join(', ')} {activeTypers.length > 1 ? 'are' : 'is'} typing...
                </span>
              ) : (
                <span>
                  {totalMembersCount} members •{' '}
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                    {onlineUserIds.length} online
                  </span>
                </span>
              )}
            </p>
          </div>
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setSearchOpen((v) => !v);
              if (searchOpen) {
                setSearchQuery('');
                void loadBootstrapAndMessages('');
              }
            }}
            title="Search group messages"
            className={`p-2 rounded-xl border transition-colors ${
              searchOpen
                ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--text-main)]'
                : 'border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-secondary)] hover:text-[var(--text-main)]'
            }`}
          >
            <Search className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() =>
              void handleUpdateNotificationPrefs({
                ...notificationPrefs,
                muteAll: !notificationPrefs.muteAll,
              })
            }
            title={notificationPrefs.muteAll ? 'Unmute Class Community alerts' : 'Mute Class Community alerts'}
            className="p-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-secondary)] hover:text-[var(--text-main)] transition-colors"
          >
            {notificationPrefs.muteAll ? (
              <BellOff className="w-4 h-4 text-rose-500" />
            ) : (
              <Bell className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setDrawerTab('info');
              setDrawerOpen(true);
            }}
            title="Group Info, Members & Controls"
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] hover:bg-[var(--bg-secondary)] text-xs font-semibold text-[var(--text-main)] transition-colors"
          >
            <Info className="w-4 h-4" />
            <span className="hidden md:inline">Group Info</span>
          </button>
        </div>
      </header>

      {/* Expandable Search Bar */}
      {searchOpen && (
        <div className="px-4 py-2.5 bg-[var(--bg-secondary)]/70 border-b border-[var(--border-color)] flex items-center gap-2 z-10">
          <Search className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
          <input
            type="text"
            autoFocus
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search messages, filenames, classmates, or polls..."
            className="flex-1 bg-transparent text-xs text-[var(--text-main)] focus:outline-none"
          />
          <span className="text-[11px] text-[var(--text-secondary)] tabular-nums shrink-0">
            {messages.length} results
          </span>
          <button
            type="button"
            onClick={() => {
              setSearchOpen(false);
              setSearchQuery('');
              void loadBootstrapAndMessages('');
            }}
            className="p-1 rounded-lg hover:bg-black/10 text-[var(--text-secondary)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Pinned Message Banner */}
      {currentPinned && (
        <div className="px-4 py-2 bg-[var(--bg-secondary)]/90 border-b border-[var(--border-color)] flex items-center justify-between gap-3 z-10">
          <button
            type="button"
            onClick={() => {
              jumpToMessage(currentPinned.id);
              if (pinnedMessages.length > 1) {
                setPinnedCycleIdx((i) => (i + 1) % pinnedMessages.length);
              }
            }}
            className="flex items-center gap-2.5 min-w-0 text-left flex-1"
          >
            <Pin className="w-4 h-4 text-[var(--text-link)] shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-link)]">
                Pinned Message {pinnedMessages.length > 1 ? `(${(pinnedCycleIdx % pinnedMessages.length) + 1}/${pinnedMessages.length})` : ''} • {currentPinned.senderName}
              </p>
              <p className="text-xs text-[var(--text-main)] truncate">
                {currentPinned.content || currentPinned.attachment?.fileName || currentPinned.poll?.question || 'Voice message'}
              </p>
            </div>
          </button>
          {permissions.canPinMessages && (
            <button
              type="button"
              onClick={() => void handleTogglePin(currentPinned)}
              title="Unpin message"
              className="p-1.5 rounded-lg hover:bg-black/10 text-[var(--text-secondary)] shrink-0"
            >
              <PinOff className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Error & Toast Notifications */}
      {(bannerError || toastMsg) && (
        <div className="px-4 pt-2 z-10">
          {bannerError && (
            <div className="px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-400 flex items-center justify-between">
              <span>{bannerError}</span>
              <button type="button" onClick={() => setBannerError('')} className="font-semibold ml-3">
                Dismiss
              </button>
            </div>
          )}
          {toastMsg && (
            <div className="px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs font-medium text-emerald-700 dark:text-emerald-300 text-center">
              {toastMsg}
            </div>
          )}
        </div>
      )}

      {/* Scrollable WhatsApp-Style Chat Stream */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-3 sm:px-5 py-4 space-y-2 bg-[var(--bg-main)]/55 relative"
        style={{
          backgroundImage:
            'radial-gradient(color-mix(in srgb, var(--accent-primary) 7%, transparent) 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      >
        {/* Welcome / Description Header Card at top of history */}
        {!hasMore && !searchOpen && (
          <div className="max-w-md mx-auto my-3 p-4 rounded-2xl bg-[var(--bg-card)]/90 border border-[var(--border-color)] text-center shadow-xs space-y-1.5">
            <img
              src={resolvedGroupAvatar || group.avatar_url}
              alt={group.name}
              className="w-12 h-12 rounded-full object-cover mx-auto border border-[var(--border-color)]"
            />
            <p className="font-display text-xs font-bold text-[var(--text-heading)]">{group.name}</p>
            <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
              {group.description}
            </p>
          </div>
        )}

        {/* Load earlier messages pagination */}
        {hasMore && (
          <div className="flex justify-center pb-2">
            <button
              type="button"
              onClick={() => void loadOlderMessages()}
              disabled={loadingOlder}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[var(--bg-card)] border border-[var(--border-color)] shadow-xs text-xs font-semibold text-[var(--text-main)] hover:bg-[var(--bg-secondary)]"
            >
              {loadingOlder ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ChevronUp className="w-3.5 h-3.5" />}
              <span>{loadingOlder ? 'Loading earlier messages...' : 'Load earlier messages'}</span>
            </button>
          </div>
        )}

        {messages.length === 0 && (
          <div className="py-12 text-center text-xs text-[var(--text-secondary)]">
            {searchOpen
              ? 'No messages matched your search.'
              : 'No messages yet in YEAR 10 – CLASS 10 D. Say hello to start the class conversation!'}
          </div>
        )}

        {messages.map((msg, idx) => {
          const isMine = msg.senderId === user.id;
          const prev = idx > 0 ? messages[idx - 1] : null;
          const prevDate = prev ? formatDateHeading(prev.createdAt) : '';
          const currDate = formatDateHeading(msg.createdAt);
          const showDateSeparator = currDate && currDate !== prevDate;
          const showSenderHeader =
            !isMine && (!prev || prev.senderId !== msg.senderId || showDateSeparator);
          const showUnreadDivider = initialUnreadBoundaryId === msg.id;

          return (
            <React.Fragment key={msg.id}>
              {showDateSeparator && (
                <div className="flex justify-center my-3">
                  <span className="px-3 py-1 rounded-full bg-[var(--bg-card)] border border-[var(--border-color)] shadow-xs text-[11px] font-semibold text-[var(--text-secondary)]">
                    {currDate}
                  </span>
                </div>
              )}

              {showUnreadDivider && (
                <div className="flex items-center gap-2 my-3">
                  <div className="flex-1 h-px bg-[var(--accent-secondary)]/40" />
                  <span className="px-3 py-0.5 rounded-full bg-[var(--accent-secondary)]/15 text-[var(--text-link)] text-[10px] font-bold uppercase tracking-wider">
                    Unread Messages
                  </span>
                  <div className="flex-1 h-px bg-[var(--accent-secondary)]/40" />
                </div>
              )}

              <div
                id={`cc-msg-${msg.id}`}
                className={`flex flex-col ${isMine ? 'items-end' : 'items-start'} group transition-colors duration-500 ${
                  highlightedMsgId === msg.id ? 'bg-[var(--accent-primary)]/15 rounded-2xl p-1 -m-1' : ''
                }`}
              >
                <div className={`flex items-end gap-2 max-w-[90%] sm:max-w-[78%] lg:max-w-[68%] ${isMine ? 'flex-row-reverse' : 'flex-row'}`}>
                  {!isMine && (
                    <img
                      src={msg.senderAvatar || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
                      alt={msg.senderName}
                      className={`w-7 h-7 rounded-full object-cover border border-[var(--border-color)] shrink-0 ${
                        showSenderHeader ? 'opacity-100' : 'opacity-0'
                      }`}
                    />
                  )}

                  <div className="relative">
                    {/* Message Bubble */}
                    <div
                      onDoubleClick={() => {
                        if (!msg.isDeleted) setReplyTarget(msg);
                      }}
                      className={`rounded-2xl px-3.5 py-2 shadow-xs transition-all ${
                        msg.isDeleted
                          ? 'bg-[var(--bg-card)]/70 border border-dashed border-[var(--border-color)] text-[var(--text-secondary)] italic'
                          : isMine
                            ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] rounded-br-sm'
                            : 'bg-[var(--bg-card)] border border-[var(--border-color)] text-[var(--text-main)] rounded-bl-sm'
                      } ${msg.isImportant && !msg.isDeleted ? 'ring-2 ring-amber-400/70' : ''}`}
                    >
                      {/* Sender Name + Role Badge */}
                      {showSenderHeader && !msg.isDeleted && (
                        <div className="flex flex-wrap items-center gap-1.5 mb-1">
                          <span className="text-[11px] font-bold text-[var(--text-link)]">
                            {msg.senderName}
                          </span>
                          {msg.senderRole === 'super_admin' && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[9px] font-bold">
                              <Crown className="w-2.5 h-2.5" />
                              <span>Super Admin</span>
                            </span>
                          )}
                          {msg.senderRole === 'admin' && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-blue-500/15 text-blue-700 dark:text-blue-300 text-[9px] font-bold">
                              <Shield className="w-2.5 h-2.5" />
                              <span>Admin</span>
                            </span>
                          )}
                          {msg.senderIsModerator && msg.senderRole !== 'super_admin' && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[9px] font-bold">
                              <ShieldCheck className="w-2.5 h-2.5" />
                              <span>Moderator</span>
                            </span>
                          )}
                        </div>
                      )}

                      {/* Badges: Important / Forwarded / Pinned */}
                      {!msg.isDeleted && (msg.isImportant || msg.forwardedFromId || msg.isPinned) && (
                        <div className="flex flex-wrap items-center gap-1.5 mb-1.5 text-[10px] font-semibold">
                          {msg.isImportant && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-500 dark:text-amber-300">
                              <Sparkles className="w-2.5 h-2.5" />
                              <span>Important</span>
                            </span>
                          )}
                          {msg.forwardedFromId && (
                            <span className="inline-flex items-center gap-1 opacity-75 italic">
                              <Forward className="w-2.5 h-2.5" />
                              <span>Forwarded{msg.forwardedFromSenderName ? ` from ${msg.forwardedFromSenderName}` : ''}</span>
                            </span>
                          )}
                          {msg.isPinned && (
                            <span className="inline-flex items-center gap-1 opacity-80">
                              <Pin className="w-2.5 h-2.5" />
                              <span>Pinned</span>
                            </span>
                          )}
                        </div>
                      )}

                      {/* Reply Quote Block */}
                      {!msg.isDeleted && msg.replyTo && (
                        <button
                          type="button"
                          onClick={() => jumpToMessage(msg.replyTo!.id)}
                          className={`w-full text-left mb-2 pl-2.5 pr-2 py-1.5 rounded-xl border-l-4 text-[11px] block ${
                            isMine
                              ? 'bg-black/15 border-amber-300'
                              : 'bg-[var(--bg-secondary)]/75 border-[var(--accent-secondary)]'
                          }`}
                        >
                          <p className="font-bold truncate opacity-90">{msg.replyTo.senderName}</p>
                          <p className="truncate opacity-80">{msg.replyTo.contentPreview}</p>
                        </button>
                      )}

                      {/* Deleted Placeholder OR Content */}
                      {msg.isDeleted ? (
                        <p className="text-xs flex items-center gap-1.5">
                          <Trash2 className="w-3.5 h-3.5 opacity-60" />
                          <span>{msg.deletedReason || 'This message was deleted.'}</span>
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {msg.messageType === 'file' && msg.attachment && (
                            <CommunityFileCard
                              attachment={msg.attachment}
                              isMine={isMine}
                              onPreview={(att, url) => setPreviewFile({ attachment: att, url })}
                            />
                          )}

                          {msg.messageType === 'voice' && msg.voiceNote && (
                            <CommunityVoicePlayer
                              fileUrl={msg.voiceNote.fileUrl}
                              durationSeconds={msg.voiceNote.durationSeconds}
                              isMine={isMine}
                            />
                          )}

                          {msg.messageType === 'poll' && msg.poll && (
                            <CommunityPollCard
                              poll={msg.poll}
                              currentUserId={user.id}
                              canModerate={permissions.canModerateMessages}
                              canVote={permissions.canAccess && permissions.membershipStatus === 'active'}
                              isMine={isMine}
                              onVote={handleVotePoll}
                              onToggleClose={handleTogglePollClose}
                            />
                          )}

                          {msg.content && msg.messageType !== 'poll' && (
                            <p className="text-[13px] sm:text-sm leading-relaxed whitespace-pre-wrap break-words">
                              {renderMessageTextWithMentionsAndLinks(msg.content, msg.mentions, isMine)}
                            </p>
                          )}

                          {/* Safe Link Preview Card */}
                          {msg.linkPreview && (
                            <a
                              href={msg.linkPreview.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={`flex items-center justify-between gap-2 p-2 rounded-xl border text-xs transition-opacity hover:opacity-90 ${
                                isMine
                                  ? 'bg-black/15 border-white/15'
                                  : 'bg-[var(--bg-secondary)]/65 border-[var(--border-color)]'
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="font-semibold truncate">{msg.linkPreview.domain}</p>
                                <p className="text-[10px] opacity-75 truncate">{msg.linkPreview.title}</p>
                              </div>
                              <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-75" />
                            </a>
                          )}
                        </div>
                      )}

                      {/* Timestamp, Edited & Delivery/Read Status */}
                      <div className="flex items-center justify-end gap-1.5 mt-1 text-[10px] opacity-75 select-none">
                        {msg.isEdited && !msg.isDeleted && <span>edited</span>}
                        <span className="tabular-nums">{formatMessageTime(msg.createdAt)}</span>
                        {isMine && !msg.isDeleted && (
                          <span
                            title={
                              msg.deliveryStatus === 'read'
                                ? `Read by ${msg.readByCount} classmate${msg.readByCount === 1 ? '' : 's'}`
                                : msg.deliveryStatus === 'delivered'
                                  ? 'Delivered'
                                  : 'Sent'
                            }
                          >
                            {msg.deliveryStatus === 'sent' ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <CheckCheck
                                className={`w-3.5 h-3.5 ${
                                  msg.deliveryStatus === 'read' ? 'text-sky-400 dark:text-emerald-300' : ''
                                }`}
                              />
                            )}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Emoji Reactions Row */}
                    {!msg.isDeleted && msg.reactions.length > 0 && (
                      <div className={`flex flex-wrap gap-1 mt-1 ${isMine ? 'justify-end' : 'justify-start'}`}>
                        {msg.reactions.map((r) => (
                          <button
                            key={r.emoji}
                            type="button"
                            onClick={() => void handleToggleReaction(msg.id, r.emoji)}
                            title={r.userNames.join(', ')}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] border shadow-2xs transition-transform hover:scale-105 ${
                              r.reactedByMe
                                ? 'bg-[var(--accent-primary)]/20 border-[var(--accent-primary)] text-[var(--text-main)] font-semibold'
                                : 'bg-[var(--bg-card)] border-[var(--border-color)] text-[var(--text-main)]'
                            }`}
                          >
                            <span>{r.emoji}</span>
                            <span className="tabular-nums text-[10px]">{r.count}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Message Quick Actions Strip (on hover / toggle) */}
                    {!msg.isDeleted && (
                      <div
                        className={`flex items-center gap-0.5 mt-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity ${
                          isMine ? 'justify-end' : 'justify-start'
                        }`}
                      >
                        {permissions.canReact && (
                          <div className="relative">
                            <button
                              type="button"
                              onClick={() =>
                                setReactionPickerMsgId((curr) => (curr === msg.id ? null : msg.id))
                              }
                              title="React with emoji"
                              className="p-1 rounded-lg bg-[var(--bg-card)]/90 border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-main)]"
                            >
                              <Smile className="w-3.5 h-3.5" />
                            </button>
                            {reactionPickerMsgId === msg.id && (
                              <div
                                className={`absolute bottom-full mb-1.5 z-40 p-1.5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] shadow-xl flex items-center gap-1 ${
                                  isMine ? 'right-0' : 'left-0'
                                }`}
                              >
                                {QUICK_REACTIONS.map((em) => (
                                  <button
                                    key={em}
                                    type="button"
                                    onClick={() => void handleToggleReaction(msg.id, em)}
                                    className="w-7 h-7 rounded-lg hover:bg-[var(--bg-secondary)] flex items-center justify-center text-base transition-transform hover:scale-125"
                                  >
                                    {em}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        {permissions.canPost && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingTarget(null);
                              setReplyTarget(msg);
                              textareaRef.current?.focus();
                            }}
                            title="Reply"
                            className="p-1 rounded-lg bg-[var(--bg-card)]/90 border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-main)]"
                          >
                            <Reply className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {permissions.canPost && msg.messageType !== 'poll' && (
                          <button
                            type="button"
                            onClick={() => {
                              setForwardTarget(msg);
                              setForwardNote('');
                            }}
                            title="Forward inside Class Community"
                            className="p-1 rounded-lg bg-[var(--bg-card)]/90 border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-main)]"
                          >
                            <Forward className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {msg.content && (
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard.writeText(msg.content);
                              showToast('Copied message text.');
                            }}
                            title="Copy text"
                            className="p-1 rounded-lg bg-[var(--bg-card)]/90 border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-main)]"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {isMine && msg.messageType !== 'poll' && (
                          <button
                            type="button"
                            onClick={() => {
                              setReplyTarget(null);
                              setEditingTarget(msg);
                              setComposerText(msg.content);
                              textareaRef.current?.focus();
                            }}
                            title="Edit message"
                            className="p-1 rounded-lg bg-[var(--bg-card)]/90 border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-main)]"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {permissions.canPinMessages && (
                          <button
                            type="button"
                            onClick={() => void handleTogglePin(msg)}
                            title={msg.isPinned ? 'Unpin message' : 'Pin message'}
                            className="p-1 rounded-lg bg-[var(--bg-card)]/90 border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-link)]"
                          >
                            {msg.isPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                          </button>
                        )}

                        {(isMine || permissions.canModerateMessages) && (
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteTarget(msg);
                              setDeleteReason('');
                            }}
                            title="Delete message"
                            className="p-1 rounded-lg bg-[var(--bg-card)]/90 border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-rose-500"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {!isMine && (
                          <button
                            type="button"
                            onClick={() =>
                              setReportTarget({
                                type: msg.poll ? 'community_poll' : 'community_message',
                                id: msg.poll ? msg.poll.id : msg.id,
                                label: msg.poll ? `Poll: ${msg.poll.question}` : `${msg.senderName}'s message`,
                              })
                            }
                            title="Report message"
                            className="p-1 rounded-lg bg-[var(--bg-card)]/90 border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-amber-500"
                          >
                            <Flag className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </React.Fragment>
          );
        })}

        <div ref={messagesEndRef} />

        {/* Scroll-to-Bottom Floating Button */}
        {!isNearBottom && (
          <button
            type="button"
            onClick={() => {
              messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
              const lastMsg = messages[messages.length - 1];
              if (lastMsg) void markAsRead(lastMsg.id);
            }}
            className="sticky bottom-3 float-right mr-1 inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] shadow-lg text-xs font-semibold hover:scale-105 transition-transform"
          >
            <ArrowDown className="w-4 h-4" />
            {liveUnreadBelow > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[10px] font-bold">
                {liveUnreadBelow}
              </span>
            )}
          </button>
        )}
      </div>

      {/* Bottom Composer Area */}
      <footer className="bg-[var(--bg-card)] border-t border-[var(--border-color)] p-3 sm:px-4 relative z-20">
        {/* Upload Progress Bar */}
        {uploadProgress !== null && (
          <div className="mb-2.5 p-2.5 rounded-xl bg-[var(--bg-secondary)]/80 border border-[var(--border-color)]">
            <div className="flex justify-between text-[11px] font-medium text-[var(--text-main)] mb-1">
              <span className="truncate">Uploading {uploadingName}...</span>
              <span className="tabular-nums shrink-0 ml-2">{uploadProgress}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-[var(--border-color)] overflow-hidden">
              <div
                className="h-full bg-[var(--btn-primary-bg)] transition-all duration-150"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          </div>
        )}

        {/* Reply / Edit Context Banner */}
        {(replyTarget || editingTarget) && (
          <div className="mb-2 px-3 py-2 rounded-xl bg-[var(--bg-secondary)]/80 border-l-4 border-[var(--accent-secondary)] flex items-center justify-between gap-2 text-xs">
            <div className="min-w-0">
              <p className="font-bold text-[var(--text-link)]">
                {editingTarget ? 'Editing message' : `Replying to ${replyTarget?.senderName}`}
              </p>
              <p className="text-[var(--text-secondary)] truncate">
                {editingTarget
                  ? editingTarget.content
                  : replyTarget?.content ||
                    replyTarget?.attachment?.fileName ||
                    replyTarget?.poll?.question ||
                    'Voice message'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setReplyTarget(null);
                setEditingTarget(null);
                if (editingTarget) setComposerText('');
              }}
              className="p-1 rounded-lg hover:bg-black/10 text-[var(--text-secondary)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* @Mention Autocomplete Popover */}
        {mentionQuery !== null && mentionCandidates.length > 0 && (
          <div className="absolute bottom-full left-3 right-3 sm:left-4 sm:right-auto sm:w-80 mb-2 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] shadow-2xl overflow-hidden z-40">
            <div className="px-3 py-1.5 border-b border-[var(--border-color)] text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)] flex items-center gap-1">
              <AtSign className="w-3 h-3" />
              <span>Mention Classmate</span>
            </div>
            {mentionCandidates.map((cand, idx) => (
              <button
                key={cand.id}
                type="button"
                onClick={() => insertMention(cand)}
                className={`w-full text-left px-3 py-2 flex items-center gap-2.5 text-xs transition-colors ${
                  idx === mentionCursorIdx
                    ? 'bg-[var(--bg-secondary)] text-[var(--text-main)]'
                    : 'hover:bg-[var(--bg-secondary)]/60 text-[var(--text-main)]'
                }`}
              >
                <img
                  src={cand.avatar_url || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
                  alt={cand.full_name}
                  className="w-6 h-6 rounded-full object-cover"
                />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold truncate">{cand.full_name}</p>
                </div>
                {cand.is_online && <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />}
              </button>
            ))}
          </div>
        )}

        {/* Emoji Quick Insert Popover */}
        {showEmojiPicker && (
          <div className="absolute bottom-full left-3 mb-2 p-2.5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] shadow-2xl grid grid-cols-8 gap-1 z-40">
            {EMOJI_PICKER_GRID.map((em) => (
              <button
                key={em}
                type="button"
                onClick={() => {
                  setComposerText((prev) => `${prev}${em}`);
                  textareaRef.current?.focus();
                }}
                className="w-8 h-8 rounded-lg hover:bg-[var(--bg-secondary)] flex items-center justify-center text-lg transition-transform hover:scale-110"
              >
                {em}
              </button>
            ))}
          </div>
        )}

        {!permissions.canPost ? (
          <div className="p-3 rounded-xl bg-[var(--bg-secondary)]/80 border border-[var(--border-color)] text-center text-xs text-[var(--text-secondary)]">
            {permissions.restrictionReason || 'Posting is currently disabled for your account.'}
          </div>
        ) : recordingVoice ? (
          <CommunityVoiceRecorder
            groupId={activeGroupId}
            onSendVoiceNote={handleSendVoiceNote}
            onCancel={() => setRecordingVoice(false)}
          />
        ) : (
          <form onSubmit={handleSendTextOrEdit} className="flex items-end gap-1.5 sm:gap-2">
            {/* Emoji Toggle */}
            <button
              type="button"
              onClick={() => setShowEmojiPicker((v) => !v)}
              title="Emoji"
              className="p-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-secondary)] hover:text-[var(--text-main)] shrink-0"
            >
              <Smile className="w-4 h-4 sm:w-5 sm:h-5" />
            </button>

            {/* File Attach Button */}
            {permissions.canShareFiles && !editingTarget && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={ACCEPTED_COMMUNITY_FILES}
                  onChange={handleFileSelected}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title="Share PDF, Word, PowerPoint, Excel, or Image"
                  className="p-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-secondary)] hover:text-[var(--text-main)] shrink-0"
                >
                  <Paperclip className="w-4 h-4 sm:w-5 sm:h-5" />
                </button>
              </>
            )}

            {/* Create Poll Button */}
            {permissions.canCreatePolls && !editingTarget && (
              <button
                type="button"
                onClick={() => setPollModalOpen(true)}
                title="Create Class Poll"
                className="p-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-secondary)] hover:text-[var(--text-link)] shrink-0"
              >
                <BarChart3 className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            )}

            {/* Mark Important Toggle (Admin / Moderator only) */}
            {(permissions.isSuperAdmin || permissions.isAdmin || permissions.isModerator) && !editingTarget && (
              <button
                type="button"
                onClick={() => setMarkImportant((v) => !v)}
                title="Mark message as Important"
                className={`hidden sm:flex p-2.5 rounded-xl border transition-colors shrink-0 ${
                  markImportant
                    ? 'border-amber-500 bg-amber-500/20 text-amber-600 dark:text-amber-300'
                    : 'border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-secondary)] hover:text-amber-500'
                }`}
              >
                <Sparkles className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            )}

            {/* Auto-growing Message Input */}
            <textarea
              ref={textareaRef}
              value={composerText}
              onChange={(e) => handleComposerInput(e.target.value)}
              onKeyDown={(e) => {
                if (mentionQuery !== null && mentionCandidates.length > 0) {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setMentionCursorIdx((i) => (i + 1) % mentionCandidates.length);
                    return;
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setMentionCursorIdx((i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length);
                    return;
                  }
                  if (e.key === 'Enter' || e.key === 'Tab') {
                    e.preventDefault();
                    insertMention(mentionCandidates[mentionCursorIdx]);
                    return;
                  }
                  if (e.key === 'Escape') {
                    setMentionQuery(null);
                    return;
                  }
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSendTextOrEdit();
                }
              }}
              rows={1}
              maxLength={4000}
              placeholder={
                editingTarget
                  ? 'Edit your message...'
                  : 'Message YEAR 10 – CLASS 10 D (use @ to mention)...'
              }
              className="flex-1 resize-none max-h-28 px-3.5 py-2.5 rounded-2xl bg-[var(--bg-input)] border border-[var(--border-color)] text-sm text-[var(--text-main)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]/40"
            />

            {/* Dynamic Send OR Voice Mic Button */}
            {composerText.trim() || editingTarget ? (
              <button
                type="submit"
                disabled={sending || !composerText.trim()}
                aria-label="Send message"
                className="p-2.5 sm:px-4 sm:py-2.5 rounded-2xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] font-semibold text-xs flex items-center gap-1.5 shrink-0 disabled:opacity-60 transition-transform active:scale-95"
              >
                {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                <span className="hidden sm:inline">{editingTarget ? 'Save' : 'Send'}</span>
              </button>
            ) : permissions.canSendVoice ? (
              <button
                type="button"
                onClick={() => setRecordingVoice(true)}
                aria-label="Record voice message"
                title="Record Voice Message"
                className="p-2.5 sm:px-3.5 sm:py-2.5 rounded-2xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] flex items-center gap-1.5 shrink-0 transition-transform active:scale-95"
              >
                <Mic className="w-4 h-4 sm:w-5 sm:h-5" />
                <span className="hidden sm:inline text-xs font-semibold">Voice</span>
              </button>
            ) : null}
          </form>
        )}
      </footer>

      {/* Group Info, Notification Preferences & Admin Drawer */}
      <ClassCommunityAdminDrawer
        open={drawerOpen}
        initialTab={drawerTab}
        activeGroupId={activeGroupId}
        isGirlsGroup={activeGroupId === 'girls_10d'}
        group={group}
        members={members}
        totalMembersCount={totalMembersCount}
        onlineUserIds={onlineUserIds}
        permissions={permissions}
        notificationPrefs={notificationPrefs}
        onClose={() => setDrawerOpen(false)}
        onRefresh={() => loadBootstrapAndMessages(searchOpen ? searchQuery : '', activeGroupId)}
        onUpdateNotificationPrefs={handleUpdateNotificationPrefs}
        onOpenGirlsMembershipModal={() => setGirlsModalOpen(true)}
      />

      {/* Super Admin: Private Girls Group Membership Control Modal */}
      {permissions.isSuperAdmin && (
        <GirlsGroupMembershipModal
          isOpen={girlsModalOpen}
          onClose={() => setGirlsModalOpen(false)}
          onMembershipChanged={() => {
            void loadBootstrapAndMessages(searchOpen ? searchQuery : '', activeGroupId);
          }}
        />
      )}

      {/* Poll Creation Modal */}
      <CommunityPollModal
        open={pollModalOpen}
        canMarkImportant={permissions.isSuperAdmin || permissions.isAdmin || permissions.isModerator}
        onClose={() => setPollModalOpen(false)}
        onCreatePoll={handleCreatePoll}
      />

      {/* File & Image Preview Lightbox */}
      <CommunityFilePreviewModal
        attachment={previewFile?.attachment || null}
        resolvedUrl={previewFile?.url || ''}
        onClose={() => setPreviewFile(null)}
      />

      {/* Forward Message Modal */}
      {forwardTarget && (
        <div className="fixed inset-0 z-[70] bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmForward}
            className="w-full max-w-md rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-[var(--text-heading)] flex items-center gap-2">
                <Forward className="w-4 h-4 text-[var(--text-link)]" />
                <span>Forward to YEAR 10 – CLASS 10 D</span>
              </h3>
              <button
                type="button"
                onClick={() => setForwardTarget(null)}
                className="p-1 rounded-lg hover:bg-[var(--bg-secondary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 rounded-xl bg-[var(--bg-secondary)]/70 border border-[var(--border-color)] text-xs text-[var(--text-main)]">
              <p className="font-semibold text-[var(--text-link)] mb-0.5">
                Originally from {forwardTarget.senderName}
              </p>
              <p className="line-clamp-3">
                {forwardTarget.content || forwardTarget.attachment?.fileName || 'Voice message'}
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-main)] mb-1">
                Optional Note
              </label>
              <input
                type="text"
                value={forwardNote}
                onChange={(e) => setForwardNote(e.target.value)}
                placeholder="Add a comment before forwarding..."
                className="w-full px-3 py-2 rounded-xl bg-[var(--bg-input)] border border-[var(--border-color)] text-xs text-[var(--text-main)]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setForwardTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-[var(--border-color)] text-xs font-medium text-[var(--text-secondary)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] text-xs font-semibold"
              >
                Forward Message
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Report Message / Poll Modal */}
      {reportTarget && (
        <div className="fixed inset-0 z-[70] bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitReport}
            className="w-full max-w-md rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-[var(--text-heading)] flex items-center gap-2">
                <Flag className="w-4 h-4 text-amber-500" />
                <span>Report Content</span>
              </h3>
              <button
                type="button"
                onClick={() => setReportTarget(null)}
                className="p-1 rounded-lg hover:bg-[var(--bg-secondary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              Reporting: <strong className="text-[var(--text-main)]">{reportTarget.label}</strong>
            </p>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-main)] mb-1">Reason</label>
              <select
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[var(--bg-input)] border border-[var(--border-color)] text-xs text-[var(--text-main)]"
              >
                <option value="Inappropriate language">Inappropriate language</option>
                <option value="Harassment or bullying">Harassment or bullying</option>
                <option value="Spam or off-topic flooding">Spam or off-topic flooding</option>
                <option value="Unsafe or unauthorized file">Unsafe or unauthorized file</option>
                <option value="Academic dishonesty">Academic dishonesty</option>
                <option value="Other policy violation">Other policy violation</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-main)] mb-1">
                Additional Details (optional)
              </label>
              <textarea
                value={reportDetails}
                onChange={(e) => setReportDetails(e.target.value)}
                rows={3}
                maxLength={800}
                placeholder="Explain why this needs moderation review..."
                className="w-full px-3 py-2 rounded-xl bg-[var(--bg-input)] border border-[var(--border-color)] text-xs text-[var(--text-main)]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-[var(--border-color)] text-xs font-medium text-[var(--text-secondary)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
              >
                Submit Report
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      <ConfirmActionModal
        open={Boolean(deleteTarget)}
        title="Delete Message?"
        description={
          deleteTarget?.senderId === user.id
            ? 'This will remove your message for everyone in YEAR 10 – CLASS 10 D.'
            : `Moderation removal of ${deleteTarget?.senderName}'s message.`
        }
        confirmLabel={deletingMsg ? 'Deleting...' : 'Delete Message'}
        variant="danger"
        loading={deletingMsg}
        onCancel={() => {
          setDeleteTarget(null);
          setDeleteReason('');
        }}
        onConfirm={() => void handleConfirmDelete()}
      >
        {deleteTarget && deleteTarget.senderId !== user.id && permissions.canModerateMessages && (
          <div className="mt-2">
            <label className="block text-xs font-semibold text-[var(--text-main)] mb-1">
              Moderation Reason (optional)
            </label>
            <input
              type="text"
              value={deleteReason}
              onChange={(e) => setDeleteReason(e.target.value)}
              placeholder="e.g., Off-topic or inappropriate content"
              className="w-full px-3 py-2 rounded-xl bg-[var(--bg-input)] border border-[var(--border-color)] text-xs text-[var(--text-main)]"
            />
          </div>
        )}
      </ConfirmActionModal>
    </div>
  );
};
