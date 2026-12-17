import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Check,
  Clock,
  Coins,
  Crown,
  History,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import { apiRequest, formatShortDate } from '../lib/api';
import {
  logAdminAuditToFirestore,
  saveBadgeCatalogToFirestore,
  syncStudentRewardsAdjustmentToFirestore,
} from '../lib/cloudPersistence';
import { formatStudentNumberLabel, isSuperAdminRole } from '../lib/phone';
import type {
  BadgeCategory,
  BadgeItem,
  BadgeRarity,
  PointsLedgerItem,
  RewardAuditEntry,
  RewardStudentSummary,
  UserProfile,
} from '../types';
import { BADGE_ICON_OPTIONS, getRarityStyle, renderBadgeIcon } from './BadgeVisuals';

interface StudentRewardsManagerProps {
  currentUser: UserProfile;
  onSyncStudents?: () => Promise<void> | void;
}

interface PendingConfirmAction {
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
}

const ACTION_TYPE_LABELS: Record<RewardAuditEntry['action_type'], string> = {
  points_add: 'Points Added',
  points_deduct: 'Points Deducted',
  points_set: 'Custom Balance Set',
  points_reset: 'Balance Reset',
  badge_award: 'Badge Awarded',
  badge_remove: 'Badge Removed',
  badge_create: 'Custom Badge Created',
};

export const StudentRewardsManager: React.FC<StudentRewardsManagerProps> = ({
  currentUser,
  onSyncStudents,
}) => {
  const isSuperAdmin = isSuperAdminRole(currentUser.role);

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const [students, setStudents] = useState<RewardStudentSummary[]>([]);
  const [badgeCatalog, setBadgeCatalog] = useState<BadgeItem[]>([]);
  const [globalAuditLog, setGlobalAuditLog] = useState<RewardAuditEntry[]>([]);

  // Student search & selection
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState<string>('');
  const [studentLedger, setStudentLedger] = useState<PointsLedgerItem[]>([]);
  const [studentAuditLog, setStudentAuditLog] = useState<RewardAuditEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  // Manual points adjustment state
  const [pointsMode, setPointsMode] = useState<'add' | 'deduct' | 'set'>('add');
  const [pointsAmount, setPointsAmount] = useState<number>(25);
  const [pointsReason, setPointsReason] = useState('');

  // Badge awarding state (supports multi-badge)
  const [selectedBadgeIds, setSelectedBadgeIds] = useState<string[]>([]);
  const [badgePersonalMessage, setBadgePersonalMessage] = useState('');

  // Custom badge creator state
  const [showCustomBadgeForm, setShowCustomBadgeForm] = useState(false);
  const [cbName, setCbName] = useState('');
  const [cbDescription, setCbDescription] = useState('');
  const [cbIcon, setCbIcon] = useState('Crown');
  const [cbCategory, setCbCategory] = useState<BadgeCategory>('excellence');
  const [cbRarity, setCbRarity] = useState<BadgeRarity>('epic');

  // Audit filter
  const [auditFilter, setAuditFilter] = useState('');

  // Confirmation modal
  const [confirmModal, setConfirmModal] = useState<PendingConfirmAction | null>(null);

  async function loadOverview(preserveSelection = true) {
    if (!isSuperAdmin) {
      setLoading(false);
      return;
    }
    try {
      const res = await apiRequest<{
        students: RewardStudentSummary[];
        badgeCatalog: BadgeItem[];
        auditLog: RewardAuditEntry[];
      }>('/api/super-admin/rewards/overview');
      setStudents(res.students);
      setBadgeCatalog(res.badgeCatalog);
      setGlobalAuditLog(res.auditLog);

      if (!preserveSelection || !selectedStudentId || !res.students.some((s) => s.id === selectedStudentId)) {
        if (res.students[0]?.id) {
          setSelectedStudentId(res.students[0].id);
        }
      }
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Student Rewards Management.');
    } finally {
      setLoading(false);
    }
  }

  async function loadStudentHistory(studentId: string) {
    if (!isSuperAdmin || !studentId) return;
    setHistoryLoading(true);
    try {
      const res = await apiRequest<{
        ledger: PointsLedgerItem[];
        auditLog: RewardAuditEntry[];
      }>(`/api/super-admin/rewards/students/${studentId}/history`);
      setStudentLedger(res.ledger);
      setStudentAuditLog(res.auditLog);
    } catch {
      // keep previous state silently
    } finally {
      setHistoryLoading(false);
    }
  }

  useEffect(() => {
    void loadOverview(false);
  }, [isSuperAdmin]);

  useEffect(() => {
    if (selectedStudentId) {
      void loadStudentHistory(selectedStudentId);
      setSelectedBadgeIds([]);
    }
  }, [selectedStudentId]);

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return students;
    return students.filter((s) => {
      const num = (s.student_number || '').toLowerCase();
      return (
        s.full_name.toLowerCase().includes(q) ||
        s.email.toLowerCase().includes(q) ||
        num.includes(q)
      );
    });
  }, [students, searchQuery]);

  const selectedStudent = useMemo(
    () => students.find((s) => s.id === selectedStudentId) || null,
    [students, selectedStudentId]
  );

  const badgeCatalogMap = useMemo(() => {
    return new Map(badgeCatalog.map((b) => [b.id, b]));
  }, [badgeCatalog]);

  const filteredGlobalAudit = useMemo(() => {
    const q = auditFilter.trim().toLowerCase();
    if (!q) return globalAuditLog;
    return globalAuditLog.filter(
      (entry) =>
        entry.target_user_name.toLowerCase().includes(q) ||
        (entry.target_student_number || '').toLowerCase().includes(q) ||
        entry.reason.toLowerCase().includes(q) ||
        entry.admin_name.toLowerCase().includes(q) ||
        (entry.badge_name || '').toLowerCase().includes(q)
    );
  }, [globalAuditLog, auditFilter]);

  if (!isSuperAdmin) {
    return (
      <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-amber-300 dark:border-amber-800/70 p-6 sm:p-8 text-center space-y-2.5">
        <ShieldAlert className="w-8 h-8 text-amber-600 dark:text-[#F3D37A] mx-auto" />
        <h2 className="font-display text-lg font-bold text-[#0B1B3A] dark:text-white">
          Super Administrator Verification Required
        </h2>
        <p className="text-xs text-slate-600 dark:text-zinc-400 max-w-md mx-auto">
          Student Rewards Management—including manual points adjustments, badge awards, custom badge creation, and audit logs—is restricted exclusively to the verified Primary Super Administrator.
        </p>
      </div>
    );
  }

  async function executePointsAdjustment() {
    if (!selectedStudent) return;
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      const idempotencyKey = crypto.randomUUID();
      const res = await apiRequest<{
        previousPoints: number;
        pointsDelta: number;
        newPoints: number;
        newBadges: string[];
        targetFirebaseUid: string | null;
        ledgerId: string | null;
      }>(`/api/super-admin/rewards/students/${selectedStudent.id}/points`, {
        method: 'POST',
        body: JSON.stringify({
          mode: pointsMode,
          amount: Number(pointsAmount),
          reason: pointsReason.trim(),
          idempotencyKey,
        }),
      });
      const sign = res.pointsDelta > 0 ? `+${res.pointsDelta}` : `${res.pointsDelta}`;
      await Promise.all([
        syncStudentRewardsAdjustmentToFirestore({
          targetFirebaseUid: res.targetFirebaseUid || selectedStudent.firebase_uid,
          targetInternalId: selectedStudent.id,
          newPoints: res.newPoints,
          ledgerEntry: res.ledgerId
            ? {
                id: res.ledgerId,
                points: res.pointsDelta,
                reason: pointsReason.trim(),
                category: 'bonus',
              }
            : undefined,
          awardedBadges: res.newBadges.map((bId) => ({
            id: bId,
            name: badgeCatalogMap.get(bId)?.name || bId,
            personalMessage: badgeCatalogMap.get(bId)?.description || 'Milestone unlocked',
          })),
          awardedByName: currentUser.full_name,
        }),
        logAdminAuditToFirestore({
          adminRole: 'super_admin',
          actionType: `points_${pointsMode}`,
          entityType: 'student_rewards',
          entityId: selectedStudent.id,
          summary: `${selectedStudent.full_name}: ${res.previousPoints} -> ${res.newPoints} pts (${pointsReason.trim()})`,
        }),
      ]);
      setNotice(
        `Updated ${selectedStudent.full_name}: ${res.previousPoints} → ${res.newPoints} pts (${sign}). Student notified in real time.`
      );
      setPointsReason('');
      await Promise.all([loadOverview(true), loadStudentHistory(selectedStudent.id)]);
      await onSyncStudents?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to adjust student points.');
    } finally {
      setSubmitting(false);
    }
  }

  function handlePointsSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedStudent) return;
    setError('');
    setNotice('');

    const cleanReason = pointsReason.trim();
    if (cleanReason.length < 3) {
      setError('Please enter a clear reason (at least 3 characters) for this points adjustment.');
      return;
    }

    const amt = Number(pointsAmount);
    if (!Number.isInteger(amt) || amt < 0 || (pointsMode !== 'set' && amt <= 0)) {
      setError('Enter a valid whole number of points.');
      return;
    }

    if (pointsMode === 'deduct' || pointsMode === 'set') {
      const projected =
        pointsMode === 'deduct' ? Math.max(0, selectedStudent.points - amt) : Math.max(0, amt);
      setConfirmModal({
        title:
          pointsMode === 'deduct'
            ? `Confirm Points Deduction (${selectedStudent.full_name})`
            : `Confirm Custom Points Balance (${selectedStudent.full_name})`,
        description: `Balance will change from ${selectedStudent.points} pts to ${projected} pts. Reason: "${cleanReason}". This action will be permanently recorded in the audit log.`,
        confirmLabel: pointsMode === 'deduct' ? `Deduct ${amt} Points` : `Set Balance to ${projected} Points`,
        danger: pointsMode === 'deduct',
        onConfirm: executePointsAdjustment,
      });
      return;
    }

    void executePointsAdjustment();
  }

  function requestResetPoints() {
    if (!selectedStudent) return;
    setConfirmModal({
      title: `Reset ${selectedStudent.full_name}'s Points to 0?`,
      description: `Current balance of ${selectedStudent.points} pts will be set to 0 pts. Historical entries remain preserved in the permanent audit log.`,
      confirmLabel: 'Confirm Reset to 0',
      danger: true,
      onConfirm: async () => {
        setSubmitting(true);
        setError('');
        setNotice('');
        try {
          const resetReason = pointsReason.trim() || 'Super Admin balance reset to 0';
          const res = await apiRequest<{
            targetFirebaseUid: string | null;
            ledgerId: string | null;
            previousPoints: number;
          }>(`/api/super-admin/rewards/students/${selectedStudent.id}/reset-points`, {
            method: 'POST',
            body: JSON.stringify({
              reason: resetReason,
            }),
          });
          await Promise.all([
            syncStudentRewardsAdjustmentToFirestore({
              targetFirebaseUid: res.targetFirebaseUid || selectedStudent.firebase_uid,
              targetInternalId: selectedStudent.id,
              newPoints: 0,
              ledgerEntry: res.ledgerId
                ? {
                    id: res.ledgerId,
                    points: -res.previousPoints,
                    reason: resetReason,
                    category: 'bonus',
                  }
                : undefined,
            }),
            logAdminAuditToFirestore({
              adminRole: 'super_admin',
              actionType: 'points_reset',
              entityType: 'student_rewards',
              entityId: selectedStudent.id,
              summary: `Reset ${selectedStudent.full_name} points to 0 (${resetReason})`,
            }),
          ]);
          setNotice(`Reset ${selectedStudent.full_name}'s balance to 0 pts (audit entry logged).`);
          setPointsReason('');
          await Promise.all([loadOverview(true), loadStudentHistory(selectedStudent.id)]);
          await onSyncStudents?.();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Failed to reset points.');
        } finally {
          setSubmitting(false);
        }
      },
    });
  }

  function toggleBadgeSelection(badgeId: string) {
    setSelectedBadgeIds((prev) =>
      prev.includes(badgeId) ? prev.filter((id) => id !== badgeId) : [...prev, badgeId]
    );
  }

  async function handleAwardBadges(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedStudent) return;
    if (selectedBadgeIds.length === 0) {
      setError('Select at least one badge to award.');
      return;
    }
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      const idempotencyKey = crypto.randomUUID();
      const personalMsg = badgePersonalMessage.trim();
      const res = await apiRequest<{
        awardedBadges: BadgeItem[];
        targetFirebaseUid: string | null;
      }>(`/api/super-admin/rewards/students/${selectedStudent.id}/badges`, {
        method: 'POST',
        body: JSON.stringify({
          badgeIds: selectedBadgeIds,
          personalMessage: personalMsg,
          idempotencyKey,
        }),
      });
      await Promise.all([
        syncStudentRewardsAdjustmentToFirestore({
          targetFirebaseUid: res.targetFirebaseUid || selectedStudent.firebase_uid,
          targetInternalId: selectedStudent.id,
          awardedBadges: (res.awardedBadges || []).map((b) => ({
            id: b.id,
            name: b.name,
            personalMessage: personalMsg || b.description,
          })),
          awardedByName: currentUser.full_name,
        }),
        logAdminAuditToFirestore({
          adminRole: 'super_admin',
          actionType: 'badge_award',
          entityType: 'student_rewards',
          entityId: selectedStudent.id,
          summary: `Awarded ${selectedBadgeIds.length} badge(s) to ${selectedStudent.full_name}`,
        }),
      ]);
      setNotice(
        `Awarded ${selectedBadgeIds.length} badge${selectedBadgeIds.length > 1 ? 's' : ''} to ${selectedStudent.full_name} with celebration alert.`
      );
      setSelectedBadgeIds([]);
      setBadgePersonalMessage('');
      await Promise.all([loadOverview(true), loadStudentHistory(selectedStudent.id)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not award badge(s).');
    } finally {
      setSubmitting(false);
    }
  }

  function requestRevokeBadge(badgeId: string, badgeName: string) {
    if (!selectedStudent) return;
    setConfirmModal({
      title: `Remove "${badgeName}" from ${selectedStudent.full_name}?`,
      description: 'The badge will be removed from their profile and the removal will be logged in the permanent audit trail.',
      confirmLabel: 'Remove Badge',
      danger: true,
      onConfirm: async () => {
        setSubmitting(true);
        setError('');
        setNotice('');
        try {
          const res = await apiRequest<{ targetFirebaseUid: string | null }>(
            `/api/super-admin/rewards/students/${selectedStudent.id}/badges/${badgeId}`,
            {
              method: 'DELETE',
              body: JSON.stringify({ reason: 'Removed by Super Administrator' }),
            }
          );
          await Promise.all([
            syncStudentRewardsAdjustmentToFirestore({
              targetFirebaseUid: res.targetFirebaseUid || selectedStudent.firebase_uid,
              targetInternalId: selectedStudent.id,
              revokedBadgeId: badgeId,
            }),
            logAdminAuditToFirestore({
              adminRole: 'super_admin',
              actionType: 'badge_remove',
              entityType: 'student_rewards',
              entityId: selectedStudent.id,
              summary: `Removed badge "${badgeName}" from ${selectedStudent.full_name}`,
            }),
          ]);
          setNotice(`Removed "${badgeName}" from ${selectedStudent.full_name}.`);
          await Promise.all([loadOverview(true), loadStudentHistory(selectedStudent.id)]);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Failed to remove badge.');
        } finally {
          setSubmitting(false);
        }
      },
    });
  }

  async function handleCreateCustomBadge(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<{ badge: BadgeItem }>('/api/super-admin/rewards/badges', {
        method: 'POST',
        body: JSON.stringify({
          name: cbName.trim(),
          description: cbDescription.trim(),
          icon: cbIcon,
          category: cbCategory,
          rarity: cbRarity,
        }),
      });
      await Promise.all([
        saveBadgeCatalogToFirestore(res.badge, false),
        logAdminAuditToFirestore({
          adminRole: 'super_admin',
          actionType: 'badge_create',
          entityType: 'custom_badge',
          entityId: res.badge.id,
          summary: `Created custom badge "${res.badge.name}" (${res.badge.rarity})`,
        }),
      ]);
      setNotice(`Custom badge "${res.badge.name}" (${res.badge.rarity}) created and added to catalog.`);
      setCbName('');
      setCbDescription('');
      setShowCustomBadgeForm(false);
      await loadOverview(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create custom badge.');
    } finally {
      setSubmitting(false);
    }
  }

  function requestDeleteCustomBadge(badge: BadgeItem) {
    setConfirmModal({
      title: `Archive Custom Badge "${badge.name}"?`,
      description: 'Archiving this custom badge removes it from active catalog selection and can be restored from Recovery & Backups.',
      confirmLabel: 'Archive Custom Badge',
      danger: true,
      onConfirm: async () => {
        setSubmitting(true);
        setError('');
        setNotice('');
        try {
          await apiRequest(`/api/super-admin/rewards/badges/${badge.id}`, { method: 'DELETE' });
          await Promise.all([
            saveBadgeCatalogToFirestore(badge, true),
            logAdminAuditToFirestore({
              adminRole: 'super_admin',
              actionType: 'soft_delete',
              entityType: 'custom_badge',
              entityId: badge.id,
              summary: `Archived custom badge "${badge.name}"`,
            }),
          ]);
          setNotice(`Archived custom badge "${badge.name}".`);
          await loadOverview(true);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not delete custom badge.');
        } finally {
          setSubmitting(false);
        }
      },
    });
  }

  if (loading) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-24 rounded-2xl bg-slate-200 dark:bg-zinc-800" />
        <div className="h-80 rounded-2xl bg-slate-200 dark:bg-zinc-800" />
      </div>
    );
  }

  const ownedBadgeMap = new Map((selectedStudent?.badges || []).map((b) => [b.badge_id, b]));

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="rounded-2xl bg-gradient-to-r from-[#07132B] via-[#0B1B3A] to-[#132954] border border-[#D4AF37]/40 p-5 sm:p-6 text-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wider uppercase text-[#F3D37A]">
              <Crown className="w-3.5 h-3.5" />
              <span>Super Admin Exclusive · Year 10 Class 10 D</span>
            </div>
            <h2 className="font-display text-lg sm:text-xl font-bold">Student Rewards Management</h2>
            <p className="text-xs text-slate-300 max-w-2xl">
              Award or deduct achievement points, set custom balances, design custom rarity badges with personal celebration messages, and inspect the permanent audit trail.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowCustomBadgeForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#D4AF37] hover:bg-[#e1bd4a] text-[#07132B] text-xs font-bold transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{showCustomBadgeForm ? 'Close Badge Studio' : 'Create Custom Badge'}</span>
            </button>
            <button
              type="button"
              onClick={() => void loadOverview(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-medium border border-white/15"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} className="font-semibold hover:underline shrink-0">
            Dismiss
          </button>
        </div>
      )}
      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} className="font-semibold hover:underline shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {/* Custom Badge Studio (Collapsible) */}
      {showCustomBadgeForm && (
        <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-[#D4AF37]/50 p-5 sm:p-6 space-y-5 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Award className="w-5 h-5 text-[#9A7418] dark:text-[#F3D37A]" />
              <h3 className="font-display text-base font-bold">Custom Badge Studio</h3>
            </div>
            <button
              type="button"
              onClick={() => setShowCustomBadgeForm(false)}
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-zinc-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleCreateCustomBadge} className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium mb-1">Badge Name</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={64}
                  value={cbName}
                  onChange={(e) => setCbName(e.target.value)}
                  placeholder="e.g., Cambridge Chemistry Top Scorer"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium mb-1">Description</label>
                <textarea
                  required
                  minLength={5}
                  maxLength={220}
                  rows={2}
                  value={cbDescription}
                  onChange={(e) => setCbDescription(e.target.value)}
                  placeholder="Explain what this achievement represents in Year 10 – Class 10 D..."
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Category</label>
                <select
                  value={cbCategory}
                  onChange={(e) => setCbCategory(e.target.value as BadgeCategory)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                >
                  <option value="excellence">Academic Excellence</option>
                  <option value="leadership">Class Leadership</option>
                  <option value="milestone">Milestone</option>
                  <option value="homework">Homework</option>
                  <option value="quiz">Pop Quizzes</option>
                  <option value="study">AI Study</option>
                  <option value="community">Community</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Badge Rarity</label>
                <select
                  value={cbRarity}
                  onChange={(e) => setCbRarity(e.target.value as BadgeRarity)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                >
                  <option value="common">Common</option>
                  <option value="rare">Rare</option>
                  <option value="epic">Epic</option>
                  <option value="legendary">Legendary</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium mb-1.5">Icon</label>
                <div className="flex flex-wrap gap-1.5">
                  {BADGE_ICON_OPTIONS.map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setCbIcon(opt.key)}
                      title={opt.label}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] border transition-colors ${
                        cbIcon === opt.key
                          ? 'bg-[#0B1B3A] text-[#F3D37A] border-[#D4AF37]'
                          : 'bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300'
                      }`}
                    >
                      {renderBadgeIcon(opt.key, 'w-3.5 h-3.5')}
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Live Badge Preview + Submit */}
            <div className="lg:col-span-4 flex flex-col justify-between gap-4">
              <div className={`rounded-2xl border p-4 space-y-2.5 ${getRarityStyle(cbRarity).cardClass}`}>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                  Live Badge Preview
                </div>
                <div className="flex items-start gap-3">
                  <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${getRarityStyle(cbRarity).iconBgClass}`}>
                    {renderBadgeIcon(cbIcon, 'w-5 h-5')}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-display text-sm font-bold truncate">
                      {cbName.trim() || 'Custom Badge Title'}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 mt-1">
                      <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${getRarityStyle(cbRarity).badgeClass}`}>
                        {getRarityStyle(cbRarity).label}
                      </span>
                      <span className="text-[10px] text-slate-500 dark:text-zinc-400 capitalize">
                        {cbCategory}
                      </span>
                    </div>
                  </div>
                </div>
                <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                  {cbDescription.trim() || 'Your badge description will appear here for students.'}
                </p>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 rounded-xl bg-[#0B1B3A] hover:bg-[#132954] text-[#F3D37A] border border-[#D4AF37]/50 text-xs font-semibold disabled:opacity-60"
              >
                {submitting ? 'Creating...' : 'Save Custom Badge to Catalog'}
              </button>
            </div>
          </form>

          {/* Existing Custom Badges */}
          {badgeCatalog.some((b) => b.isCustom) && (
            <div className="pt-4 border-t border-slate-200 dark:border-zinc-800 space-y-2.5">
              <div className="text-xs font-semibold text-slate-600 dark:text-zinc-300">
                Existing Custom Badges ({badgeCatalog.filter((b) => b.isCustom).length})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {badgeCatalog
                  .filter((b) => b.isCustom)
                  .map((b) => {
                    const rarityStyle = getRarityStyle(b.rarity);
                    return (
                      <div key={b.id} className={`rounded-xl border p-3 flex items-start justify-between gap-2 ${rarityStyle.cardClass}`}>
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${rarityStyle.iconBgClass}`}>
                            {renderBadgeIcon(b.icon, 'w-4 h-4')}
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-bold truncate">{b.name}</div>
                            <span className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold ${rarityStyle.badgeClass}`}>
                              {rarityStyle.label}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => requestDeleteCustomBadge(b)}
                          title="Delete custom badge"
                          className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Main Split Workspace: Student Selector (Left) + Rewards Controls (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Searchable Student List */}
        <div className="lg:col-span-4 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-bold">Select Student</h3>
            <span className="text-[11px] text-slate-500 dark:text-zinc-400 tabular-nums">
              {filteredStudents.length} / {students.length}
            </span>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, email, or student no..."
              className="w-full pl-8 pr-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
            />
          </div>
          <div className="max-h-[520px] overflow-y-auto space-y-1.5 pr-1">
            {filteredStudents.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 dark:text-zinc-400">
                No students match "{searchQuery}".
              </div>
            ) : (
              filteredStudents.map((s) => {
                const isSelected = s.id === selectedStudentId;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSelectedStudentId(s.id)}
                    className={`w-full text-left p-2.5 rounded-xl border transition-colors flex items-center justify-between gap-2.5 ${
                      isSelected
                        ? 'bg-[#0B1B3A] text-white border-[#D4AF37]'
                        : 'bg-slate-50/70 dark:bg-zinc-950/60 border-slate-200 dark:border-zinc-800 hover:border-[#D4AF37]/50'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <img
                        src={s.avatar_url || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
                        alt={s.full_name}
                        referrerPolicy="no-referrer"
                        className="w-8 h-8 rounded-lg object-cover shrink-0 border border-[#D4AF37]/40"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{s.full_name}</div>
                        <div className={`text-[10px] truncate ${isSelected ? 'text-slate-300' : 'text-slate-500 dark:text-zinc-400'}`}>
                          {formatStudentNumberLabel(s.student_number)} · {s.badges.length} badges
                        </div>
                      </div>
                    </div>
                    <span
                      className={`font-mono text-xs font-bold tabular-nums shrink-0 ${
                        isSelected ? 'text-[#F3D37A]' : 'text-blue-600 dark:text-blue-400'
                      }`}
                    >
                      {s.points} pts
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Selected Student Console */}
        <div className="lg:col-span-8 space-y-5">
          {!selectedStudent ? (
            <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-8 text-center text-xs text-slate-500">
              Select a student on the left to manage their points and badges.
            </div>
          ) : (
            <>
              {/* Student Profile Summary Card */}
              <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <img
                      src={selectedStudent.avatar_url || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
                      alt={selectedStudent.full_name}
                      referrerPolicy="no-referrer"
                      className="w-12 h-12 rounded-xl object-cover border border-[#D4AF37]/50 shrink-0"
                    />
                    <div className="min-w-0">
                      <h3 className="font-display text-base font-bold truncate">{selectedStudent.full_name}</h3>
                      <div className="text-xs text-slate-500 dark:text-zinc-400 truncate">
                        {formatStudentNumberLabel(selectedStudent.student_number)} · {selectedStudent.email}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="px-4 py-2 rounded-xl bg-[#0B1B3A] text-[#F3D37A] border border-[#D4AF37]/40 text-center">
                      <div className="text-[10px] uppercase tracking-wider text-slate-300">Current Balance</div>
                      <div className="font-mono text-xl font-bold tabular-nums">{selectedStudent.points} pts</div>
                    </div>
                    <div className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-zinc-800 text-center">
                      <div className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-zinc-400">Badges</div>
                      <div className="font-mono text-xl font-bold tabular-nums">{selectedStudent.badges.length}</div>
                    </div>
                  </div>
                </div>

                {/* Currently Owned Badges with Remove Option */}
                <div className="pt-3 border-t border-slate-100 dark:border-zinc-800 space-y-2">
                  <div className="text-xs font-semibold text-slate-600 dark:text-zinc-300">
                    Current Badges Held by {selectedStudent.full_name}
                  </div>
                  {selectedStudent.badges.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-zinc-400">
                      No badges unlocked yet. Award one below!
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {selectedStudent.badges.map((sb) => {
                        const def = badgeCatalogMap.get(sb.badge_id);
                        const rarityStyle = getRarityStyle(def?.rarity);
                        return (
                          <div
                            key={sb.badge_id}
                            title={sb.reason_message || def?.description || ''}
                            className={`inline-flex items-center gap-2 pl-2.5 pr-1.5 py-1.5 rounded-xl border text-xs ${rarityStyle.cardClass}`}
                          >
                            <span className={`w-6 h-6 rounded-lg flex items-center justify-center ${rarityStyle.iconBgClass}`}>
                              {renderBadgeIcon(def?.icon, 'w-3.5 h-3.5')}
                            </span>
                            <div className="min-w-0">
                              <span className="font-semibold">{def?.name || sb.badge_id}</span>
                              {sb.reason_message && (
                                <span className="block text-[10px] text-slate-500 dark:text-zinc-400 max-w-[180px] truncate">
                                  "{sb.reason_message}"
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => requestRevokeBadge(sb.badge_id, def?.name || sb.badge_id)}
                              title="Remove badge"
                              className="p-1 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Manual Points Controls */}
              <form
                onSubmit={handlePointsSubmit}
                className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Coins className="w-4 h-4 text-[#9A7418] dark:text-[#F3D37A]" />
                    <h3 className="font-display text-sm font-bold">Manual Points Adjustment</h3>
                  </div>
                  <button
                    type="button"
                    onClick={requestResetPoints}
                    disabled={submitting || selectedStudent.points === 0}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-900 text-red-600 text-[11px] font-medium hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-40"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset Balance to 0</span>
                  </button>
                </div>

                {/* Mode Switcher */}
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setPointsMode('add')}
                    className={`py-2 px-3 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 transition-colors ${
                      pointsMode === 'add'
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-700'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Points</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPointsMode('deduct')}
                    className={`py-2 px-3 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 transition-colors ${
                      pointsMode === 'deduct'
                        ? 'bg-red-600 text-white border-red-600'
                        : 'bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-700'
                    }`}
                  >
                    <Minus className="w-3.5 h-3.5" />
                    <span>Deduct Points</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPointsMode('set');
                      setPointsAmount(selectedStudent.points);
                    }}
                    className={`py-2 px-3 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 transition-colors ${
                      pointsMode === 'set'
                        ? 'bg-[#0B1B3A] text-[#F3D37A] border-[#D4AF37]'
                        : 'bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-700'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>Set Custom Balance</span>
                  </button>
                </div>

                {/* Quick presets + Amount + Reason */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-500 dark:text-zinc-400 mr-1">Quick amount:</span>
                  {[10, 25, 50, 100, 200].map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setPointsAmount(val)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold border ${
                        pointsAmount === val
                          ? 'bg-[#0B1B3A] text-[#F3D37A] border-[#D4AF37]'
                          : 'bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-700'
                      }`}
                    >
                      {pointsMode === 'set' ? val : pointsMode === 'deduct' ? `-${val}` : `+${val}`}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium mb-1">
                      {pointsMode === 'set' ? 'New Exact Balance' : 'Points Amount'}
                    </label>
                    <input
                      type="number"
                      min={pointsMode === 'set' ? 0 : 1}
                      max={pointsMode === 'set' ? 100000 : 10000}
                      required
                      value={pointsAmount}
                      onChange={(e) => setPointsAmount(Number(e.target.value))}
                      className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium mb-1">
                      Reason (Required — visible in student & audit history)
                    </label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      maxLength={240}
                      value={pointsReason}
                      onChange={(e) => setPointsReason(e.target.value)}
                      placeholder="e.g., Top Cambridge 0620 Lab Report & Peer Mentoring"
                      className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-[11px] text-slate-500 dark:text-zinc-400 tabular-nums">
                    Preview balance:{' '}
                    <span className="font-semibold text-slate-800 dark:text-zinc-200">
                      {pointsMode === 'add'
                        ? selectedStudent.points + Math.max(0, pointsAmount || 0)
                        : pointsMode === 'deduct'
                          ? Math.max(0, selectedStudent.points - Math.max(0, pointsAmount || 0))
                          : Math.max(0, pointsAmount || 0)}{' '}
                      pts
                    </span>
                  </div>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-5 py-2 rounded-xl bg-[#0B1B3A] hover:bg-[#132954] text-[#F3D37A] border border-[#D4AF37]/40 text-xs font-semibold disabled:opacity-60"
                  >
                    {pointsMode === 'add'
                      ? 'Award Points Now'
                      : pointsMode === 'deduct'
                        ? 'Deduct Points'
                        : 'Set Custom Balance'}
                  </button>
                </div>
              </form>

              {/* Multi-Badge Award Form */}
              <form
                onSubmit={handleAwardBadges}
                className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Trophy className="w-4 h-4 text-[#9A7418] dark:text-[#F3D37A]" />
                    <h3 className="font-display text-sm font-bold">Award Single or Multiple Badges</h3>
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                    {selectedBadgeIds.length} selected
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-64 overflow-y-auto pr-1">
                  {badgeCatalog.map((badge) => {
                    const checked = selectedBadgeIds.includes(badge.id);
                    const alreadyHas = ownedBadgeMap.has(badge.id);
                    const rarityStyle = getRarityStyle(badge.rarity);
                    return (
                      <button
                        key={badge.id}
                        type="button"
                        onClick={() => toggleBadgeSelection(badge.id)}
                        className={`text-left p-3 rounded-xl border transition-colors flex items-start gap-2.5 ${
                          checked
                            ? 'border-[#D4AF37] bg-[#0B1B3A]/[0.06] dark:bg-[#0B1B3A]/70 ring-1 ring-[#D4AF37]'
                            : 'border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-zinc-950/60 hover:border-slate-300'
                        }`}
                      >
                        <div
                          className={`w-5 h-5 rounded-md border flex items-center justify-center mt-0.5 shrink-0 ${
                            checked
                              ? 'bg-[#D4AF37] border-[#D4AF37] text-[#07132B]'
                              : 'border-slate-300 dark:border-zinc-700'
                          }`}
                        >
                          {checked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                        </div>
                        <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${rarityStyle.iconBgClass}`}>
                          {renderBadgeIcon(badge.icon, 'w-4 h-4')}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-semibold truncate">{badge.name}</span>
                            <span className={`px-1.5 py-0.2 rounded text-[10px] font-semibold ${rarityStyle.badgeClass}`}>
                              {rarityStyle.label}
                            </span>
                            {alreadyHas && (
                              <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                                (Owned)
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-zinc-400 line-clamp-2 mt-0.5">
                            {badge.description}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div>
                  <label className="block text-[11px] font-medium mb-1">
                    Personal Celebration Message (shown inside student's celebration popup & profile)
                  </label>
                  <input
                    type="text"
                    maxLength={260}
                    value={badgePersonalMessage}
                    onChange={(e) => setBadgePersonalMessage(e.target.value)}
                    placeholder="e.g., Outstanding leadership and consistent dedication throughout Chemistry revision week!"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={submitting || selectedBadgeIds.length === 0}
                    className="px-5 py-2 rounded-xl bg-[#D4AF37] hover:bg-[#e1bd4a] text-[#07132B] text-xs font-bold disabled:opacity-50"
                  >
                    Award {selectedBadgeIds.length || ''} Selected Badge{selectedBadgeIds.length === 1 ? '' : 's'}
                  </button>
                </div>
              </form>

              {/* Selected Student's Complete Points History */}
              <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <History className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                    <h3 className="font-display text-sm font-bold">
                      {selectedStudent.full_name}'s Complete Points History
                    </h3>
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                    Immutable Ledger ({studentLedger.length} records)
                  </span>
                </div>

                {historyLoading ? (
                  <div className="h-24 rounded-xl bg-slate-100 dark:bg-zinc-800 animate-pulse" />
                ) : studentLedger.length === 0 && studentAuditLog.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-zinc-400">
                    No points transactions recorded for this student yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-zinc-800 text-slate-500 dark:text-zinc-400">
                          <th className="py-2 pr-3 font-medium">Date</th>
                          <th className="py-2 pr-3 font-medium">Reason</th>
                          <th className="py-2 pr-3 font-medium">Previous</th>
                          <th className="py-2 pr-3 font-medium">Delta</th>
                          <th className="py-2 pr-3 font-medium">New Bal</th>
                          <th className="py-2 font-medium">Admin / Source</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                        {studentLedger.map((tx) => {
                          const isPositive = tx.points >= 0;
                          return (
                            <tr key={tx.id}>
                              <td className="py-2.5 pr-3 whitespace-nowrap text-[11px] text-slate-500 dark:text-zinc-400">
                                {formatShortDate(tx.created_at)}
                              </td>
                              <td className="py-2.5 pr-3 max-w-[240px]">
                                <div className="font-medium truncate" title={tx.reason}>{tx.reason}</div>
                                <div className="text-[10px] text-slate-400 capitalize">{tx.category}</div>
                              </td>
                              <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-500 dark:text-zinc-400">
                                {tx.previous_points ?? '—'}
                              </td>
                              <td
                                className={`py-2.5 pr-3 font-mono font-bold tabular-nums ${
                                  isPositive ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                                }`}
                              >
                                {isPositive ? `+${tx.points}` : tx.points}
                              </td>
                              <td className="py-2.5 pr-3 font-mono font-semibold tabular-nums">
                                {tx.new_points ?? '—'}
                              </td>
                              <td className="py-2.5 text-[11px] text-slate-600 dark:text-zinc-300 whitespace-nowrap">
                                {tx.admin_name || 'System'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Permanent Class-Wide Audit Log */}
      <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#9A7418] dark:text-[#F3D37A]" />
            <div>
              <h3 className="font-display text-base font-bold">Permanent Rewards & Badges Audit Log</h3>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                Append-only history of every manual points adjustment, custom balance, badge award, badge removal, and custom badge creation.
              </p>
            </div>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={auditFilter}
              onChange={(e) => setAuditFilter(e.target.value)}
              placeholder="Filter audit log..."
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
            />
          </div>
        </div>

        {filteredGlobalAudit.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-zinc-400 py-4 text-center">
            No manual reward transactions recorded yet.
          </p>
        ) : (
          <div className="overflow-x-auto max-h-96 overflow-y-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="sticky top-0 bg-white dark:bg-zinc-900 z-10">
                <tr className="border-b border-slate-200 dark:border-zinc-800 text-slate-500 dark:text-zinc-400">
                  <th className="py-2 pr-3 font-medium">Date & Time</th>
                  <th className="py-2 pr-3 font-medium">Student & ID</th>
                  <th className="py-2 pr-3 font-medium">Action</th>
                  <th className="py-2 pr-3 font-medium">Change / Badge</th>
                  <th className="py-2 pr-3 font-medium">Reason / Message</th>
                  <th className="py-2 font-medium">Administrator</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                {filteredGlobalAudit.map((entry) => (
                  <tr key={entry.id}>
                    <td className="py-2.5 pr-3 whitespace-nowrap text-[11px] text-slate-500 dark:text-zinc-400">
                      {new Date(entry.created_at).toLocaleString('en-GB', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="font-semibold">{entry.target_user_name}</div>
                      <div className="text-[10px] font-mono text-slate-400">
                        {entry.target_student_number ? `#${entry.target_student_number}` : entry.target_user_id.slice(0, 12)}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-200">
                        {ACTION_TYPE_LABELS[entry.action_type] || entry.action_type}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] whitespace-nowrap">
                      {entry.badge_name ? (
                        <span className="font-sans font-semibold text-[#9A7418] dark:text-[#F3D37A]">
                          {entry.badge_name} ({entry.badge_rarity || 'common'})
                        </span>
                      ) : (
                        <span>
                          {entry.previous_points ?? 0} →{' '}
                          <strong
                            className={
                              (entry.points_delta || 0) >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-red-600 dark:text-red-400'
                            }
                          >
                            {entry.new_points ?? 0}
                          </strong>{' '}
                          ({(entry.points_delta || 0) >= 0 ? `+${entry.points_delta || 0}` : entry.points_delta})
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 max-w-[260px]">
                      <div className="truncate" title={entry.reason}>{entry.reason}</div>
                    </td>
                    <td className="py-2.5 whitespace-nowrap text-[11px] font-medium">
                      {entry.admin_name}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Confirmation Dialog */}
      {confirmModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-6 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  confirmModal.danger
                    ? 'bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400'
                    : 'bg-[#0B1B3A] text-[#F3D37A]'
                }`}
              >
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h4 className="font-display text-base font-bold">{confirmModal.title}</h4>
                <p className="text-xs text-slate-600 dark:text-zinc-400 mt-1 leading-relaxed">
                  {confirmModal.description}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={async () => {
                  const fn = confirmModal.onConfirm;
                  setConfirmModal(null);
                  await fn();
                }}
                className={`px-4 py-2 rounded-xl text-xs font-semibold text-white ${
                  confirmModal.danger
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-[#0B1B3A] hover:bg-[#132954] text-[#F3D37A]'
                }`}
              >
                {confirmModal.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
