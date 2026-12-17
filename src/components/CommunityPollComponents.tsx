import React, { useState } from 'react';
import { BarChart3, Check, CheckSquare, Clock, EyeOff, Lock, Plus, Square, Trash2, Users, X } from 'lucide-react';
import type { ClassCommunityPoll } from '../types';

interface CommunityPollModalProps {
  open: boolean;
  canMarkImportant: boolean;
  onClose: () => void;
  onCreatePoll: (payload: {
    question: string;
    description: string;
    options: string[];
    allowMultiple: boolean;
    isAnonymous: boolean;
    allowVoteChange: boolean;
    closesAt: string | null;
    isImportant: boolean;
  }) => Promise<void>;
}

export const CommunityPollModal: React.FC<CommunityPollModalProps> = ({
  open,
  canMarkImportant,
  onClose,
  onCreatePoll,
}) => {
  const [question, setQuestion] = useState('');
  const [description, setDescription] = useState('');
  const [options, setOptions] = useState<string[]>(['', '']);
  const [allowMultiple, setAllowMultiple] = useState(false);
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [allowVoteChange, setAllowVoteChange] = useState(true);
  const [closesAtLocal, setClosesAtLocal] = useState('');
  const [isImportant, setIsImportant] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const cleanQ = question.trim();
    const cleanOpts = Array.from(new Set(options.map((o) => o.trim()).filter(Boolean)));
    if (!cleanQ) {
      setError('Please enter a poll question.');
      return;
    }
    if (cleanOpts.length < 2) {
      setError('Please enter at least 2 distinct options.');
      return;
    }
    let closesIso: string | null = null;
    if (closesAtLocal) {
      const parsed = new Date(closesAtLocal);
      if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
        setError('Optional closing date/time must be in the future.');
        return;
      }
      closesIso = parsed.toISOString();
    }

    setSubmitting(true);
    try {
      await onCreatePoll({
        question: cleanQ,
        description: description.trim(),
        options: cleanOpts,
        allowMultiple,
        isAnonymous,
        allowVoteChange,
        closesAt: closesIso,
        isImportant,
      });
      setQuestion('');
      setDescription('');
      setOptions(['', '']);
      setClosesAtLocal('');
      setIsImportant(false);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create poll.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 border-b border-[var(--border-color)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-[var(--text-link)]" />
            <h3 className="font-display text-base font-semibold text-[var(--text-heading)]">
              Create Class Poll
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-[var(--bg-secondary)] text-[var(--text-secondary)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-400">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-[var(--text-main)] mb-1">
              Poll Question *
            </label>
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              maxLength={300}
              placeholder="e.g., Which day works best for Chemistry Paper 4 revision?"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-input)] border border-[var(--border-color)] text-sm text-[var(--text-main)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]/40"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--text-main)] mb-1">
              Description (optional)
            </label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={800}
              rows={2}
              placeholder="Add extra context or syllabus details..."
              className="w-full px-3.5 py-2 rounded-xl bg-[var(--bg-input)] border border-[var(--border-color)] text-xs text-[var(--text-main)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]/40"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-[var(--text-main)]">Options (2–12)</label>
              {options.length < 12 && (
                <button
                  type="button"
                  onClick={() => setOptions((prev) => [...prev, ''])}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--text-link)] hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Option</span>
                </button>
              )}
            </div>
            {options.map((opt, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="text"
                  value={opt}
                  onChange={(e) => {
                    const next = [...options];
                    next[idx] = e.target.value;
                    setOptions(next);
                  }}
                  maxLength={160}
                  placeholder={`Option ${idx + 1}`}
                  className="flex-1 px-3 py-2 rounded-xl bg-[var(--bg-input)] border border-[var(--border-color)] text-xs text-[var(--text-main)]"
                />
                {options.length > 2 && (
                  <button
                    type="button"
                    onClick={() => setOptions((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-2 rounded-xl text-rose-500 hover:bg-rose-500/10"
                    title="Remove option"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <label className="flex items-center gap-2 p-2.5 rounded-xl bg-[var(--bg-secondary)]/60 border border-[var(--border-color)] text-xs text-[var(--text-main)] cursor-pointer">
              <input
                type="checkbox"
                checked={allowMultiple}
                onChange={(e) => setAllowMultiple(e.target.checked)}
                className="rounded"
              />
              <span>Allow multiple answers</span>
            </label>
            <label className="flex items-center gap-2 p-2.5 rounded-xl bg-[var(--bg-secondary)]/60 border border-[var(--border-color)] text-xs text-[var(--text-main)] cursor-pointer">
              <input
                type="checkbox"
                checked={isAnonymous}
                onChange={(e) => setIsAnonymous(e.target.checked)}
                className="rounded"
              />
              <span>Anonymous voting</span>
            </label>
            <label className="flex items-center gap-2 p-2.5 rounded-xl bg-[var(--bg-secondary)]/60 border border-[var(--border-color)] text-xs text-[var(--text-main)] cursor-pointer">
              <input
                type="checkbox"
                checked={allowVoteChange}
                onChange={(e) => setAllowVoteChange(e.target.checked)}
                className="rounded"
              />
              <span>Allow changing vote</span>
            </label>
            {canMarkImportant && (
              <label className="flex items-center gap-2 p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs font-medium text-[var(--text-main)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={isImportant}
                  onChange={(e) => setIsImportant(e.target.checked)}
                  className="rounded"
                />
                <span>Mark Important</span>
              </label>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--text-main)] mb-1">
              Optional Closing Date & Time
            </label>
            <input
              type="datetime-local"
              value={closesAtLocal}
              onChange={(e) => setClosesAtLocal(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-[var(--bg-input)] border border-[var(--border-color)] text-xs text-[var(--text-main)]"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-[var(--border-color)] text-xs font-medium text-[var(--text-secondary)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold disabled:opacity-60"
            >
              {submitting ? 'Sharing Poll...' : 'Share Poll to Class'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface CommunityPollCardProps {
  poll: ClassCommunityPoll;
  currentUserId: string;
  canModerate: boolean;
  canVote: boolean;
  isMine: boolean;
  onVote: (pollId: string, optionIds: string[]) => Promise<void>;
  onToggleClose: (pollId: string, isClosed: boolean) => Promise<void>;
}

export const CommunityPollCard: React.FC<CommunityPollCardProps> = ({
  poll,
  currentUserId,
  canModerate,
  canVote,
  isMine,
  onVote,
  onToggleClose,
}) => {
  const [voting, setVoting] = useState(false);
  const [showVoters, setShowVoters] = useState(false);
  const mySelectedIds = poll.options.filter((o) => o.votedByMe).map((o) => o.id);
  const hasVoted = mySelectedIds.length > 0;
  const canToggleOption = canVote && !poll.isClosed && (!hasVoted || poll.allowVoteChange);

  async function handleOptionClick(optionId: string) {
    if (!canToggleOption || voting) return;
    let nextIds: string[];
    if (poll.allowMultiple) {
      if (mySelectedIds.includes(optionId)) {
        nextIds = mySelectedIds.filter((id) => id !== optionId);
      } else {
        nextIds = [...mySelectedIds, optionId];
      }
    } else {
      nextIds = mySelectedIds.includes(optionId) && poll.allowVoteChange ? [] : [optionId];
    }
    setVoting(true);
    try {
      await onVote(poll.id, nextIds);
    } finally {
      setVoting(false);
    }
  }

  return (
    <div
      className={`rounded-xl p-3 min-w-[250px] max-w-[340px] space-y-2.5 ${
        isMine
          ? 'bg-black/15 dark:bg-black/20'
          : 'bg-[var(--bg-secondary)]/85 border border-[var(--border-color)]'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 mb-1">
            <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider opacity-80">
              <BarChart3 className="w-3 h-3" />
              <span>Class Poll</span>
            </span>
            {poll.isAnonymous && (
              <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-black/10">
                <EyeOff className="w-2.5 h-2.5" />
                <span>Anonymous</span>
              </span>
            )}
            {poll.isClosed && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-rose-500/20 text-rose-600 dark:text-rose-300">
                <Lock className="w-2.5 h-2.5" />
                <span>Closed</span>
              </span>
            )}
          </div>
          <p className="text-sm font-semibold leading-snug">{poll.question}</p>
          {poll.description && <p className="text-xs opacity-80 mt-0.5">{poll.description}</p>}
        </div>
      </div>

      <p className="text-[10px] opacity-75">
        {poll.allowMultiple ? 'Select one or more options' : 'Select one option'}
        {!poll.allowVoteChange && ' • Final vote'}
      </p>

      <div className="space-y-1.5">
        {poll.options.map((opt) => {
          const pct = poll.totalVotes > 0 ? Math.round((opt.voteCount / poll.totalVotes) * 100) : 0;
          return (
            <button
              key={opt.id}
              type="button"
              disabled={!canToggleOption || voting}
              onClick={() => void handleOptionClick(opt.id)}
              className={`w-full text-left relative overflow-hidden rounded-xl border px-3 py-2 transition-all ${
                opt.votedByMe
                  ? 'border-current ring-1 ring-current/30'
                  : 'border-black/15 dark:border-white/15 hover:border-current/40'
              } ${!canToggleOption ? 'cursor-default' : 'cursor-pointer'}`}
            >
              <div
                className="absolute inset-y-0 left-0 bg-current/15 transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
              <div className="relative flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  {poll.allowMultiple ? (
                    opt.votedByMe ? (
                      <CheckSquare className="w-4 h-4 shrink-0" />
                    ) : (
                      <Square className="w-4 h-4 shrink-0 opacity-65" />
                    )
                  ) : (
                    <span
                      className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                        opt.votedByMe ? 'border-current bg-current/20' : 'border-current/50'
                      }`}
                    >
                      {opt.votedByMe && <Check className="w-2.5 h-2.5" />}
                    </span>
                  )}
                  <span className="font-medium truncate">{opt.optionText}</span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 font-mono text-[11px] tabular-nums">
                  <span className="font-semibold">{opt.voteCount}</span>
                  <span className="opacity-70">({pct}%)</span>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] opacity-85 border-t border-black/10 dark:border-white/10">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1">
            <Users className="w-3 h-3" />
            <span>
              {poll.uniqueVoterCount} {poll.uniqueVoterCount === 1 ? 'voter' : 'voters'} ({poll.totalVotes} votes)
            </span>
          </span>
          {poll.closesAt && !poll.isClosed && (
            <span className="inline-flex items-center gap-1 text-[10px]">
              <Clock className="w-3 h-3" />
              <span>Ends {new Date(poll.closesAt).toLocaleDateString()}</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {!poll.isAnonymous && poll.totalVotes > 0 && (
            <button
              type="button"
              onClick={() => setShowVoters((v) => !v)}
              className="font-semibold hover:underline"
            >
              {showVoters ? 'Hide Votes' : 'View Votes'}
            </button>
          )}
          {(poll.createdById === currentUserId || canModerate) && (
            <button
              type="button"
              onClick={() => void onToggleClose(poll.id, !poll.isClosed)}
              className="font-semibold hover:underline"
            >
              {poll.isClosed ? 'Reopen' : 'Close Poll'}
            </button>
          )}
        </div>
      </div>

      {showVoters && !poll.isAnonymous && (
        <div className="pt-2 border-t border-black/10 dark:border-white/10 space-y-2 max-h-44 overflow-y-auto text-[11px]">
          {poll.options.map((opt) => (
            <div key={opt.id}>
              <p className="font-semibold opacity-90">
                {opt.optionText} ({opt.voteCount})
              </p>
              {opt.voters.length === 0 ? (
                <p className="opacity-60 pl-2">No votes yet</p>
              ) : (
                <div className="pl-2 flex flex-wrap gap-1 mt-0.5">
                  {opt.voters.map((v) => (
                    <span
                      key={v.id}
                      className="px-1.5 py-0.5 rounded bg-black/10 text-[10px]"
                    >
                      {v.fullName}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
