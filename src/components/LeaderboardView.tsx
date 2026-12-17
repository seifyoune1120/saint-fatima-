import React, { useEffect, useState } from 'react';
import { Award, CheckCircle2, Gift, Lock, Medal, Sparkles, Trophy } from 'lucide-react';
import { apiRequest, formatShortDate } from '../lib/api';
import {
  logAdminAuditToFirestore,
  syncStudentRewardsAdjustmentToFirestore,
} from '../lib/cloudPersistence';
import { formatStudentNumberLabel, isSuperAdminRole } from '../lib/phone';
import type { GlobalThemeMode, LeaderboardPayload, UserProfile } from '../types';
import { getRarityStyle, renderBadgeIcon } from './BadgeVisuals';
import { SeasonalSectionDivider } from './FestiveDecorations';

interface LeaderboardViewProps {
  user: UserProfile;
  globalTheme?: GlobalThemeMode;
  refreshKey?: number;
}

export const LeaderboardView: React.FC<LeaderboardViewProps> = ({ user, globalTheme = 'classic', refreshKey = 0 }) => {
  const [data, setData] = useState<LeaderboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [awardUserId, setAwardUserId] = useState('');
  const [awardPoints, setAwardPoints] = useState(25);
  const [awardReason, setAwardReason] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  async function loadLeaderboard() {
    try {
      const res = await apiRequest<LeaderboardPayload>('/api/leaderboard');
      setData(res);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load leaderboard');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadLeaderboard();
  }, [refreshKey]);

  async function handleSuperAdminQuickAward(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const targetName = data?.leaderboard.find((r) => r.id === awardUserId)?.full_name || awardUserId;
      const res = await apiRequest<{
        previousPoints: number;
        pointsDelta: number;
        newPoints: number;
        targetFirebaseUid: string | null;
        ledgerId: string | null;
      }>(`/api/super-admin/rewards/students/${awardUserId}/points`, {
        method: 'POST',
        body: JSON.stringify({
          mode: 'add',
          amount: awardPoints,
          reason: awardReason,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      await Promise.all([
        syncStudentRewardsAdjustmentToFirestore({
          targetFirebaseUid: res.targetFirebaseUid,
          targetInternalId: awardUserId,
          newPoints: res.newPoints,
          ledgerEntry: res.ledgerId
            ? {
                id: res.ledgerId,
                points: res.pointsDelta,
                reason: awardReason,
                category: 'bonus',
              }
            : undefined,
        }),
        logAdminAuditToFirestore({
          adminRole: 'super_admin',
          actionType: 'points_add',
          entityType: 'student_rewards',
          entityId: awardUserId,
          summary: `${targetName}: ${res.previousPoints} -> ${res.newPoints} pts (${awardReason})`,
        }),
      ]);
      setAwardUserId('');
      setAwardReason('');
      setNotice('Achievement points awarded and student notified.');
      await loadLeaderboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not award points');
    }
  }

  if (loading || !data) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-28 rounded-2xl bg-slate-200 dark:bg-zinc-800" />
        <div className="h-64 rounded-2xl bg-slate-200 dark:bg-zinc-800" />
      </div>
    );
  }

  const myEntry = data.leaderboard.find((e) => e.id === user.id);
  const unlockedMap = new Map(data.myUnlockedBadges.map((b) => [b.badge_id, b]));

  function getProgressForBadge(badgeId: string): number {
    const s = data!.myProfileStats;
    switch (badgeId) {
      case 'cohort_pioneer':
        return 1;
      case 'hw_starter':
      case 'hw_scholar':
        return s.hwDone;
      case 'quiz_challenger':
      case 'quiz_master':
        return s.quizCompleted;
      case 'quiz_ace':
        return s.quizAce;
      case 'ai_explorer':
        return s.aiSessions;
      case 'study_partner':
        return s.groupsJoined;
      case 'knowledge_sharer':
        return s.filesShared;
      case 'honor_roll':
        return s.points;
      default:
        return unlockedMap.has(badgeId) ? 1 : 0;
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text-heading)]">
          Year 10 Leaderboard & Achievements
        </h1>
        <p className="text-xs text-[var(--text-secondary)] mt-1">
          Earn verified points from homework completions, timed Pop Quizzes, AI study sessions, study groups, and Super Admin awards
        </p>
      </div>

      <SeasonalSectionDivider activeTheme={globalTheme} label="Class Standings & Honors" />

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

      {/* Personal Summary Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl sfis-seasonal-surface border p-5">
          <div className="text-xs text-[var(--text-secondary)]">Your Total Points</div>
          <div className="font-display text-3xl font-bold mt-1 text-[var(--text-link)] tabular-nums">
            {myEntry?.points ?? data.myProfileStats.points}
          </div>
        </div>
        <div className="rounded-2xl sfis-seasonal-surface border p-5">
          <div className="text-xs text-[var(--text-secondary)]">Current Class Rank</div>
          <div className="font-display text-3xl font-bold mt-1 text-[var(--text-heading)] tabular-nums">
            #{myEntry?.rank ?? 1}
          </div>
        </div>
        <div className="rounded-2xl sfis-seasonal-surface border p-5">
          <div className="text-xs text-[var(--text-secondary)]">Badges Unlocked</div>
          <div className="font-display text-3xl font-bold mt-1 text-[var(--text-heading)] tabular-nums">
            {unlockedMap.size} / {data.badgeCatalog.length}
          </div>
        </div>
        <div className="rounded-2xl sfis-seasonal-surface border p-5">
          <div className="text-xs text-[var(--text-secondary)]">Quizzes & Homework</div>
          <div className="font-display text-3xl font-bold mt-1 text-[var(--text-heading)] tabular-nums">
            {data.myProfileStats.quizCompleted + data.myProfileStats.hwDone}
          </div>
        </div>
      </div>

      {/* Main Grid: Leaderboard Table + Points History */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 rounded-2xl sfis-seasonal-surface border p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Trophy className="w-4 h-4 text-[var(--text-link)]" />
            <h2 className="font-display text-base font-semibold text-[var(--text-section)]">Year 10 Class Rankings</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-color)] text-[var(--text-secondary)]">
                  <th className="py-2 pr-3 font-medium">Rank</th>
                  <th className="py-2 pr-3 font-medium">Student</th>
                  <th className="py-2 pr-3 font-medium">Quizzes</th>
                  <th className="py-2 pr-3 font-medium">Homework</th>
                  <th className="py-2 pr-3 font-medium">Badges</th>
                  <th className="py-2 font-medium text-right">Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-color)]">
                {data.leaderboard.map((row) => {
                  const isMe = row.id === user.id;
                  return (
                    <tr
                      key={row.id}
                      className={isMe ? 'bg-[var(--bg-secondary)]/55' : ''}
                    >
                      <td className="py-3 pr-3 font-mono font-bold tabular-nums">
                        #{row.rank}
                      </td>
                      <td className="py-3 pr-3">
                        <div className="flex items-center gap-2.5">
                          <img
                            src={row.avatar_url || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
                            alt={row.full_name}
                            referrerPolicy="no-referrer"
                            className="w-7 h-7 rounded-lg object-cover shrink-0 border border-[var(--border-color)]"
                          />
                          <div>
                            <div className="font-medium">
                              {row.full_name} {isMe && '(You)'}
                            </div>
                            <div className="text-[11px] text-[var(--text-secondary)] font-mono tabular-nums">
                              {formatStudentNumberLabel(row.student_number)}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 pr-3 tabular-nums">{row.quizzesCompleted}</td>
                      <td className="py-3 pr-3 tabular-nums">{row.homeworkCompleted}</td>
                      <td className="py-3 pr-3 tabular-nums">{row.badgeCount}</td>
                      <td className="py-3 text-right font-mono font-bold text-[var(--text-link)] tabular-nums">
                        {row.points}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Read-only Immutable Points History */}
        <div className="lg:col-span-5 rounded-2xl sfis-seasonal-surface border p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Award className="w-4 h-4 text-[var(--accent-primary)]" />
              <h2 className="font-display text-base font-semibold text-[var(--text-section)]">My Points History</h2>
            </div>
            <span className="text-[10px] text-[var(--text-secondary)] font-medium">Read-only</span>
          </div>
          {data.myLedger.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">
              Complete homework, Pop Quizzes, or study sessions to earn your first points.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-color)] max-h-80 overflow-y-auto pr-1">
              {data.myLedger.map((item) => {
                const isPositive = item.points >= 0;
                return (
                  <div key={item.id} className="py-2.5 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-medium">{item.reason}</div>
                      <div className="text-[11px] text-[var(--text-secondary)] flex flex-wrap items-center gap-1.5 mt-0.5">
                        <span className="capitalize">{item.category}</span>
                        <span>·</span>
                        <span>{formatShortDate(item.created_at)}</span>
                        {item.admin_name && item.admin_name !== 'System' && (
                          <>
                            <span>·</span>
                            <span className="text-[var(--text-link)] font-medium">
                              By {item.admin_name}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <span
                        className={`font-mono text-xs font-bold tabular-nums ${
                          isPositive ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {isPositive ? `+${item.points}` : item.points}
                      </span>
                      {typeof item.new_points === 'number' && (
                        <div className="text-[10px] text-[var(--text-secondary)] font-mono tabular-nums">
                          Bal: {item.new_points}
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

      {/* Achievements & Badges Grid */}
      <div className="rounded-2xl sfis-seasonal-surface border p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Medal className="w-4 h-4 text-[var(--text-link)]" />
          <h2 className="font-display text-base font-semibold text-[var(--text-section)]">Achievement Badges</h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {data.badgeCatalog.map((b) => {
            const unlockedInfo = unlockedMap.get(b.id);
            const currentVal = getProgressForBadge(b.id);
            const pct = Math.min(100, Math.round((currentVal / Math.max(1, b.targetCount)) * 100));
            const rarityStyle = getRarityStyle(b.rarity);
            return (
              <div
                key={b.id}
                className={`rounded-xl border p-4 space-y-2.5 ${
                  unlockedInfo
                    ? rarityStyle.cardClass
                    : 'border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-zinc-950/60 opacity-80'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                        unlockedInfo ? rarityStyle.iconBgClass : 'bg-slate-200 dark:bg-zinc-800 text-slate-500'
                      }`}
                    >
                      {renderBadgeIcon(b.icon, 'w-4 h-4')}
                    </div>
                    <div className="min-w-0">
                      <div className="font-display text-sm font-semibold truncate">{b.name}</div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                        <span className={`px-1.5 py-0.2 rounded text-[10px] font-semibold ${rarityStyle.badgeClass}`}>
                          {rarityStyle.label}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-zinc-400 capitalize">
                          {b.category}
                        </span>
                      </div>
                    </div>
                  </div>
                  {unlockedInfo ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <Lock className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                </div>
                <p className="text-xs text-slate-600 dark:text-zinc-400 leading-relaxed">
                  {b.description}
                </p>
                {unlockedInfo?.reason_message && unlockedInfo.is_manual === 1 && (
                  <div className="rounded-lg bg-[#0B1B3A]/5 dark:bg-[#0B1B3A]/60 border border-[#D4AF37]/30 px-2.5 py-1.5 text-[11px] text-slate-700 dark:text-[#F3D37A] flex items-start gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#D4AF37]" />
                    <span>
                      "{unlockedInfo.reason_message}"
                      {unlockedInfo.awarded_by_name ? ` — ${unlockedInfo.awarded_by_name}` : ''}
                    </span>
                  </div>
                )}
                <div className="space-y-1">
                  <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full bg-[#D4AF37] rounded-full"
                      style={{ width: `${unlockedInfo ? 100 : pct}%` }}
                    />
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-zinc-400 tabular-nums">
                    {unlockedInfo
                      ? `Unlocked on ${formatShortDate(unlockedInfo.unlocked_at)}`
                      : b.isCustom
                        ? 'Awarded by Super Administrator'
                        : `Progress: ${Math.min(currentVal, b.targetCount)} / ${b.targetCount}`}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Super Admin Quick Bonus Panel */}
      {isSuperAdminRole(user.role) && (
        <form
          onSubmit={handleSuperAdminQuickAward}
          className="rounded-2xl sfis-seasonal-surface border p-6 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Gift className="w-4 h-4 text-[var(--accent-primary)]" />
            <h2 className="font-display text-base font-semibold text-[var(--text-section)]">
              Super Administrator — Quick Recognition Points
            </h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select
              required
              value={awardUserId}
              onChange={(e) => setAwardUserId(e.target.value)}
              className="px-3 py-2 text-xs rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
            >
              <option value="">Select Year 10 student...</option>
              {data.leaderboard.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.full_name} ({formatStudentNumberLabel(s.student_number)})
                </option>
              ))}
            </select>
            <input
              type="number"
              min={1}
              max={1000}
              required
              value={awardPoints}
              onChange={(e) => setAwardPoints(Number(e.target.value))}
              placeholder="Points (1–1000)"
              className="px-3 py-2 text-xs tabular-nums rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
            />
            <input
              type="text"
              required
              minLength={3}
              value={awardReason}
              onChange={(e) => setAwardReason(e.target.value)}
              placeholder="Reason (e.g., Top Physics Lab Presentation)"
              className="px-3 py-2 text-xs rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
            />
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              className="px-5 py-2 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] border border-[var(--accent-primary)]/40 text-xs font-semibold transition-colors"
            >
              Award Points
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
