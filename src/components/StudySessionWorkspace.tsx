import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  CalendarClock,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Pause,
  Pin,
  Play,
  Plus,
  RotateCcw,
  ShieldCheck,
  Square,
  Timer,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  saveStudyGroupSessionToFirestore,
  saveStudyGroupTimerToFirestore,
} from '../lib/cloudPersistence';
import { CollaborativeWhiteboard } from './CollaborativeWhiteboard';
import { GroupVideoCallPanel } from './GroupVideoCallPanel';
import type {
  CallParticipant,
  GroupFile,
  StudySessionItem,
  StudyTimerState,
  SuperAdminModeratorLog,
  UserProfile,
  WhiteboardStroke,
} from '../types';

interface StudySessionWorkspaceProps {
  groupId: string;
  user: UserProfile;
  canCollaborate: boolean;
  files: GroupFile[];
  sessions: StudySessionItem[];
  onSessionsChange: React.Dispatch<React.SetStateAction<StudySessionItem[]>>;
  timer: StudyTimerState | null;
  onTimerChange: React.Dispatch<React.SetStateAction<StudyTimerState | null>>;
  strokes: WhiteboardStroke[];
  onStrokesChange: React.Dispatch<React.SetStateAction<WhiteboardStroke[]>>;
  activeCallPeers: CallParticipant[];
  moderatorLogs: SuperAdminModeratorLog[];
  activeModerators: SuperAdminModeratorLog[];
  latestWsEvent: { event: string; groupId?: string; [key: string]: unknown } | null;
  sendWsMessage: (payload: Record<string, unknown>) => boolean;
}

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatDuration(seconds: number | null): string {
  if (seconds === null || seconds === undefined) return 'Active now';
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}m ${s}s`;
}

function playGentleChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.18);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.65);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.66);
  } catch {
    // ignore browser audio restriction
  }
}

export const StudySessionWorkspace: React.FC<StudySessionWorkspaceProps> = ({
  groupId,
  user,
  canCollaborate,
  files,
  sessions,
  onSessionsChange,
  timer,
  onTimerChange,
  strokes,
  onStrokesChange,
  activeCallPeers,
  moderatorLogs,
  activeModerators,
  latestWsEvent,
  sendWsMessage,
}) => {
  const [showNewSessionForm, setShowNewSessionForm] = useState(false);
  const [sessionTitle, setSessionTitle] = useState('');
  const [sessionTopic, setSessionTopic] = useState('');
  const [sessionMode, setSessionMode] = useState<'active' | 'scheduled'>('active');
  const [scheduledFor, setScheduledFor] = useState('');
  const [pinnedFileId, setPinnedFileId] = useState('');
  const [submittingSession, setSubmittingSession] = useState(false);

  const [displaySeconds, setDisplaySeconds] = useState<number>(timer?.effective_remaining_seconds ?? 1500);
  const [customMinutes, setCustomMinutes] = useState('30');
  const [timerChimeEnabled, setTimerChimeEnabled] = useState(true);
  const [previewFile, setPreviewFile] = useState<GroupFile | null>(null);
  const [workspaceError, setWorkspaceError] = useState('');

  // Keep shared study timer ticking smoothly every second based on authoritative server started_at
  useEffect(() => {
    if (!timer) return;
    const computeNow = () => {
      if (timer.status === 'running' && timer.started_at) {
        const elapsed = Math.max(0, Math.floor((Date.now() - Date.parse(timer.started_at)) / 1000));
        return Math.max(0, timer.remaining_seconds - elapsed);
      }
      return Math.max(0, timer.effective_remaining_seconds ?? timer.remaining_seconds);
    };

    const initial = computeNow();
    setDisplaySeconds(initial);

    if (timer.status !== 'running') return;
    let chimePlayed = initial === 0;
    const interval = window.setInterval(() => {
      const next = computeNow();
      setDisplaySeconds(next);
      if (next === 0 && !chimePlayed) {
        chimePlayed = true;
        if (timerChimeEnabled) playGentleChime();
      }
    }, 500);
    return () => window.clearInterval(interval);
  }, [timer, timerChimeEnabled]);

  const activeSession = sessions.find((s) => s.status === 'active') || null;
  const scheduledSessions = sessions.filter((s) => s.status === 'scheduled');
  const recentEndedSessions = sessions.filter((s) => s.status === 'ended').slice(0, 5);

  async function handleCreateSession(e: React.FormEvent) {
    e.preventDefault();
    if (!sessionTitle.trim()) return;
    setSubmittingSession(true);
    setWorkspaceError('');
    try {
      const res = await apiRequest<{ sessions: StudySessionItem[] }>(`/api/study-groups/${groupId}/sessions`, {
        method: 'POST',
        body: JSON.stringify({
          title: sessionTitle.trim(),
          topic: sessionTopic.trim(),
          mode: sessionMode,
          scheduledFor: sessionMode === 'scheduled' ? scheduledFor : null,
          pinnedFileId: pinnedFileId || null,
        }),
      });
      const createdSession =
        res.sessions.find((s) => s.title === sessionTitle.trim() && s.status === sessionMode) ||
        res.sessions[0];
      if (createdSession) {
        await saveStudyGroupSessionToFirestore(groupId, createdSession);
      }
      onSessionsChange(res.sessions);
      setShowNewSessionForm(false);
      setSessionTitle('');
      setSessionTopic('');
      setScheduledFor('');
      setPinnedFileId('');
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'Failed to start study session');
    } finally {
      setSubmittingSession(false);
    }
  }

  async function handleSessionAction(sessionId: string, action?: 'start' | 'end', nextPinnedFileId?: string | null) {
    setWorkspaceError('');
    try {
      const res = await apiRequest<{ sessions: StudySessionItem[] }>(
        `/api/study-groups/${groupId}/sessions/${sessionId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            ...(action ? { action } : {}),
            ...(nextPinnedFileId !== undefined ? { pinnedFileId: nextPinnedFileId } : {}),
          }),
        }
      );
      const updatedSession = res.sessions.find((s) => s.id === sessionId);
      if (updatedSession) {
        await saveStudyGroupSessionToFirestore(groupId, updatedSession);
      }
      onSessionsChange(res.sessions);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'Failed to update study session');
    }
  }

  async function handleTimerAction(
    action: 'start' | 'pause' | 'reset' | 'set',
    opts?: { mode?: 'focus' | 'break' | 'custom'; label?: string; durationSeconds?: number }
  ) {
    setWorkspaceError('');
    try {
      const res = await apiRequest<{ timer: StudyTimerState }>(`/api/study-groups/${groupId}/timer`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          ...opts,
        }),
      });
      if (res.timer) {
        await saveStudyGroupTimerToFirestore(groupId, res.timer);
      }
      onTimerChange(res.timer);
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : 'Failed to update shared timer');
    }
  }

  const activePinnedFile = activeSession?.pinned_file_id
    ? files.find((f) => f.id === activeSession.pinned_file_id) || null
    : null;

  return (
    <div className="p-4 sm:p-5 space-y-5">
      {workspaceError && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {workspaceError}
        </div>
      )}

      {/* 1. Shared Study Sessions & Pinned Group File */}
      <div className="rounded-2xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#0B1B3A] text-[#F3D37A] flex items-center justify-center shrink-0">
              <BookOpen className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-display text-sm font-bold">Shared Study Sessions</h3>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                Coordinate live revision sessions, pin existing group files, and study together
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={!canCollaborate}
            onClick={() => setShowNewSessionForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-medium"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{showNewSessionForm ? 'Cancel' : 'New Study Session'}</span>
          </button>
        </div>

        {showNewSessionForm && (
          <form
            onSubmit={handleCreateSession}
            className="rounded-xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-4 space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium mb-1">Session Title *</label>
                <input
                  type="text"
                  required
                  value={sessionTitle}
                  onChange={(e) => setSessionTitle(e.target.value)}
                  placeholder="e.g., Physics Paper 4 Past Questions Sprint"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium mb-1">Revision Topic / Paper Code</label>
                <input
                  type="text"
                  value={sessionTopic}
                  onChange={(e) => setSessionTopic(e.target.value)}
                  placeholder="e.g., 0625 Thermal Physics & Waves"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium mb-1">Start Mode</label>
                <select
                  value={sessionMode}
                  onChange={(e) => setSessionMode(e.target.value as 'active' | 'scheduled')}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                >
                  <option value="active">Start Live Immediately</option>
                  <option value="scheduled">Schedule for Later</option>
                </select>
              </div>
              {sessionMode === 'scheduled' && (
                <div>
                  <label className="block text-[11px] font-medium mb-1">Scheduled Date &amp; Time</label>
                  <input
                    type="datetime-local"
                    required
                    value={scheduledFor}
                    onChange={(e) => setScheduledFor(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                  />
                </div>
              )}
              <div>
                <label className="block text-[11px] font-medium mb-1">Pin Existing Group File</label>
                <select
                  value={pinnedFileId}
                  onChange={(e) => setPinnedFileId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                >
                  <option value="">None pinned yet</option>
                  {files.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.title} ({f.file_name})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={submittingSession}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium disabled:opacity-50"
              >
                {submittingSession
                  ? 'Saving...'
                  : sessionMode === 'active'
                  ? 'Launch Live Study Session'
                  : 'Schedule Study Session'}
              </button>
            </div>
          </form>
        )}

        {activeSession ? (
          <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-800/60 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-semibold uppercase tracking-wide">
                    Live Session
                  </span>
                  <span className="font-display text-sm font-bold text-slate-900 dark:text-white">
                    {activeSession.title}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-zinc-300 mt-1">
                  {activeSession.topic ? `${activeSession.topic} · ` : ''}
                  Hosted by {activeSession.host_name} · Started {new Date(activeSession.started_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </p>
              </div>

              {canCollaborate && (
                <button
                  type="button"
                  onClick={() => void handleSessionAction(activeSession.id, 'end')}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium"
                >
                  <Square className="w-3 h-3" />
                  <span>End Session</span>
                </button>
              )}
            </div>

            {activePinnedFile && (
              <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-white dark:bg-zinc-900 border border-emerald-200 dark:border-emerald-900/50">
                <div className="flex items-center gap-2 min-w-0">
                  <Pin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span className="text-xs font-medium truncate">
                    Pinned Resource: {activePinnedFile.title}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPreviewFile(activePinnedFile)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-600 text-white text-[11px] font-medium"
                  >
                    <Eye className="w-3 h-3" />
                    <span>Open File</span>
                  </button>
                  <a
                    href={activePinnedFile.file_url}
                    download={activePinnedFile.file_name}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-zinc-700 text-[11px]"
                  >
                    <Download className="w-3 h-3" />
                    <span>Download</span>
                  </a>
                </div>
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            No active live study session yet. Start one above or collaborate directly using the timer, video call, and whiteboard below.
          </p>
        )}

        {scheduledSessions.length > 0 && (
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
              Upcoming Scheduled Sessions
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {scheduledSessions.map((s) => (
                <div
                  key={s.id}
                  className="p-3 rounded-xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">{s.title}</div>
                    <div className="text-[11px] text-slate-500 dark:text-zinc-400 flex items-center gap-1 mt-0.5">
                      <CalendarClock className="w-3 h-3 shrink-0" />
                      <span>
                        {s.scheduled_for ? new Date(s.scheduled_for).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'TBD'}
                      </span>
                    </div>
                  </div>
                  {canCollaborate && (
                    <button
                      type="button"
                      onClick={() => void handleSessionAction(s.id, 'start')}
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-medium shrink-0"
                    >
                      Start Now
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 2. Shared Study Timer + Existing Group Files Access (Side by Side on Desktop) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Shared Study Timer */}
        <div className="xl:col-span-5 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Timer className="w-4 h-4 text-blue-600" />
              <h3 className="font-display text-sm font-bold">Shared Study Timer</h3>
            </div>
            <button
              type="button"
              onClick={() => setTimerChimeEnabled((v) => !v)}
              title={timerChimeEnabled ? 'Mute end chime' : 'Enable end chime'}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-slate-500 hover:text-slate-800 dark:hover:text-white"
            >
              {timerChimeEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            </button>
          </div>

          <div className="rounded-xl bg-[#0B1B3A] text-white p-4 text-center space-y-1.5">
            <div className="text-[11px] uppercase tracking-wider text-[#F3D37A] font-semibold">
              {timer?.label || 'IGCSE Focus Sprint'} · {timer?.status === 'running' ? 'Running' : 'Paused'}
            </div>
            <div className="font-mono text-4xl font-bold tracking-tight tabular-nums">
              {formatClock(displaySeconds)}
            </div>
            <div className="text-[11px] text-slate-300">
              {displaySeconds === 0
                ? 'Timer completed! Great work.'
                : `Last synced by ${timer?.updated_by_name || 'Class Workspace'}`}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2">
            {timer?.status === 'running' ? (
              <button
                type="button"
                disabled={!canCollaborate}
                onClick={() => void handleTimerAction('pause')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-medium disabled:opacity-50"
              >
                <Pause className="w-3.5 h-3.5" />
                <span>Pause for Group</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={!canCollaborate}
                onClick={() => void handleTimerAction('start')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Start for Group</span>
              </button>
            )}
            <button
              type="button"
              disabled={!canCollaborate}
              onClick={() => void handleTimerAction('reset')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-zinc-800 disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={!canCollaborate}
              onClick={() =>
                void handleTimerAction('set', { mode: 'focus', label: '25m Pomodoro Focus', durationSeconds: 25 * 60 })
              }
              className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-zinc-800 hover:bg-blue-50 dark:hover:bg-blue-950/40 text-[11px] font-medium"
            >
              25m Focus
            </button>
            <button
              type="button"
              disabled={!canCollaborate}
              onClick={() =>
                void handleTimerAction('set', { mode: 'focus', label: '50m IGCSE Past Paper', durationSeconds: 50 * 60 })
              }
              className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-zinc-800 hover:bg-blue-50 dark:hover:bg-blue-950/40 text-[11px] font-medium"
            >
              50m Paper
            </button>
            <button
              type="button"
              disabled={!canCollaborate}
              onClick={() =>
                void handleTimerAction('set', { mode: 'break', label: '5m Short Break', durationSeconds: 5 * 60 })
              }
              className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-zinc-800 hover:bg-blue-50 dark:hover:bg-blue-950/40 text-[11px] font-medium"
            >
              5m Break
            </button>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const mins = Math.max(1, Math.min(120, Math.round(Number(customMinutes) || 30)));
                void handleTimerAction('set', {
                  mode: 'custom',
                  label: `${mins}m Custom Study Sprint`,
                  durationSeconds: mins * 60,
                });
              }}
              className="inline-flex items-center gap-1 ml-auto"
            >
              <input
                type="number"
                min={1}
                max={120}
                value={customMinutes}
                onChange={(e) => setCustomMinutes(e.target.value)}
                className="w-14 px-2 py-1 text-[11px] rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
              <button
                type="submit"
                disabled={!canCollaborate}
                className="px-2 py-1 rounded-lg bg-blue-600 text-white text-[11px] font-medium disabled:opacity-50"
              >
                Set m
              </button>
            </form>
          </div>
        </div>

        {/* Access Existing Group Files During Study Sessions */}
        <div className="xl:col-span-7 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-blue-600" />
              <h3 className="font-display text-sm font-bold">Group Files in This Session ({files.length})</h3>
            </div>
            <span className="text-[11px] text-slate-500 dark:text-zinc-400">
              Open or pin existing group materials
            </span>
          </div>

          {files.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500 dark:text-zinc-400 border border-dashed border-slate-200 dark:border-zinc-800 rounded-xl">
              No files uploaded to this group yet. Use the Files tab to upload notes or PDFs.
            </div>
          ) : (
            <div className="space-y-2 max-h-[250px] overflow-y-auto pr-1">
              {files.map((f) => {
                const isPinned = activeSession?.pinned_file_id === f.id;
                return (
                  <div
                    key={f.id}
                    className={`p-2.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${
                      isPinned
                        ? 'bg-emerald-50/60 dark:bg-emerald-950/20 border-emerald-300 dark:border-emerald-800'
                        : 'bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-800'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold truncate">{f.title}</div>
                      <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                        {f.file_name} · By {f.uploader_name}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setPreviewFile(f)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-medium"
                      >
                        <Eye className="w-3 h-3" />
                        <span>View</span>
                      </button>
                      {activeSession && canCollaborate && (
                        <button
                          type="button"
                          onClick={() => void handleSessionAction(activeSession.id, undefined, isPinned ? null : f.id)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium ${
                            isPinned
                              ? 'border-emerald-500 bg-emerald-600 text-white'
                              : 'border-slate-200 dark:border-zinc-700 hover:bg-white dark:hover:bg-zinc-800'
                          }`}
                        >
                          <Pin className="w-3 h-3" />
                          <span>{isPinned ? 'Pinned' : 'Pin'}</span>
                        </button>
                      )}
                      <a
                        href={f.file_url}
                        download={f.file_name}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 text-[11px]"
                        title="Download file"
                      >
                        <Download className="w-3 h-3" />
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 3. Group Video Calls (WebRTC) */}
      <GroupVideoCallPanel
        groupId={groupId}
        user={user}
        canCollaborate={canCollaborate}
        activeCallPeers={activeCallPeers}
        latestWsEvent={latestWsEvent}
        sendWsMessage={sendWsMessage}
      />

      {/* 4. Shared Collaborative Whiteboard */}
      <CollaborativeWhiteboard
        groupId={groupId}
        user={user}
        canCollaborate={canCollaborate}
        strokes={strokes}
        onStrokesChange={onStrokesChange}
        latestWsEvent={latestWsEvent}
        sendWsMessage={sendWsMessage}
      />

      {/* 5. Recent Session History & Super Admin Moderator Entry/Exit Log */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-4 space-y-2.5">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-slate-500" />
            <h3 className="font-display text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-zinc-300">
              Recent Study Sessions
            </h3>
          </div>
          {recentEndedSessions.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-zinc-400">No completed sessions recorded yet.</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-zinc-800">
              {recentEndedSessions.map((s) => (
                <div key={s.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium truncate">{s.title}</div>
                    <div className="text-[11px] text-slate-500 dark:text-zinc-400">
                      Hosted by {s.host_name} · {new Date(s.started_at).toLocaleDateString()}
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 text-[10px] font-medium shrink-0">
                    Completed
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#9A7418] dark:text-[#F3D37A]" />
              <h3 className="font-display text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-zinc-300">
                Super Admin Moderator Log
              </h3>
            </div>
            {activeModerators.length > 0 && (
              <span className="px-2 py-0.5 rounded bg-[#D4AF37]/20 text-[#8A6712] dark:text-[#F3D37A] text-[10px] font-semibold">
                Moderator Active
              </span>
            )}
          </div>
          {moderatorLogs.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              No Super Admin moderation visits logged for this group yet.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-zinc-800 max-h-[180px] overflow-y-auto pr-1">
              {moderatorLogs.map((log) => (
                <div key={log.id} className="py-2 text-xs space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#0B1B3A] dark:text-[#F3D37A]">
                      {log.super_admin_name} (Super Admin)
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                        log.status === 'active'
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                          : 'bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-300'
                      }`}
                    >
                      {log.status === 'active' ? 'In Group' : formatDuration(log.duration_seconds)}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-zinc-400 tabular-nums">
                    Entered: {new Date(log.entered_at).toLocaleString()}
                    {log.exited_at ? ` · Exited: ${new Date(log.exited_at).toLocaleString()}` : ' · Currently moderating'}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Inline File Preview Modal (so students keep Whiteboard & Video Call active while viewing files) */}
      {previewFile && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-4xl max-h-[90vh] rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h4 className="font-display text-sm font-bold truncate">{previewFile.title}</h4>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                  {previewFile.file_name} · Shared by {previewFile.uploader_name}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={previewFile.file_url}
                  download={previewFile.file_name}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </a>
                <a
                  href={previewFile.file_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs font-medium"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>New Tab</span>
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewFile(null)}
                  className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800"
                  aria-label="Close file viewer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 bg-slate-100 dark:bg-zinc-950 overflow-auto p-3 flex items-center justify-center min-h-[380px]">
              {previewFile.file_type.startsWith('image/') ? (
                <img
                  src={previewFile.file_url}
                  alt={previewFile.title}
                  className="max-w-full max-h-[75vh] object-contain rounded-lg shadow"
                />
              ) : previewFile.file_type.includes('pdf') || previewFile.file_name.toLowerCase().endsWith('.pdf') ? (
                <iframe
                  src={previewFile.file_url}
                  title={previewFile.title}
                  className="w-full h-[72vh] rounded-lg bg-white border border-slate-200 dark:border-zinc-800"
                />
              ) : (
                <div className="text-center space-y-3 p-8">
                  <FileText className="w-10 h-10 text-blue-600 mx-auto" />
                  <p className="text-sm font-medium">{previewFile.file_name}</p>
                  <p className="text-xs text-slate-500 dark:text-zinc-400">
                    Use Download or Open in New Tab to inspect this file format during your study session.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
