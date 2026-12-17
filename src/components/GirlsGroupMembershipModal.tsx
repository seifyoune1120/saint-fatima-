import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Crown,
  Lock,
  RefreshCw,
  Search,
  Shield,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { saveGirlsGroupMembershipToFirestore } from '../lib/cloudPersistence';
import { formatRoleLabel, formatStudentNumberLabel } from '../lib/phone';

interface GirlsGroupStudent {
  id: string;
  firebase_uid?: string | null;
  full_name: string;
  email: string;
  student_number: string | null;
  role: string;
  avatar_url: string;
  class_name: string;
  inGirlsGroup: boolean;
}

interface GirlsGroupMembershipModalProps {
  isOpen: boolean;
  onClose: () => void;
  onMembershipChanged?: () => void;
}

export const GirlsGroupMembershipModal: React.FC<GirlsGroupMembershipModalProps> = ({
  isOpen,
  onClose,
  onMembershipChanged,
}) => {
  const [students, setStudents] = useState<GirlsGroupStudent[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  async function loadStudents() {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ members: GirlsGroupStudent[] }>(
        '/api/super-admin/community/girls-group/members'
      );
      setStudents(res.members || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load student directory.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (isOpen) {
      void loadStudents();
      setSearchQuery('');
      setNotice('');
      setError('');
    }
  }, [isOpen]);

  if (!isOpen) return null;

  async function handleAdd(student: GirlsGroupStudent) {
    setBusyUserId(student.id);
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/super-admin/community/girls-group/members/${student.id}/add`, {
        method: 'POST',
      });
      await saveGirlsGroupMembershipToFirestore({
        targetDocId: student.firebase_uid || student.id,
        internalUserId: student.id,
        inGirlsGroup: true,
        fullName: student.full_name,
        studentNumber: student.student_number,
      });
      setStudents((prev) =>
        prev.map((s) => (s.id === student.id ? { ...s, inGirlsGroup: true } : s))
      );
      setNotice(`Added ${student.full_name} to GIRLS GROUP. They retain full membership in the Public Class Group.`);
      onMembershipChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not add ${student.full_name}.`);
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleRemove(student: GirlsGroupStudent) {
    setBusyUserId(student.id);
    setError('');
    setNotice('');
    try {
      await apiRequest(`/api/super-admin/community/girls-group/members/${student.id}/remove`, {
        method: 'POST',
      });
      await saveGirlsGroupMembershipToFirestore({
        targetDocId: student.firebase_uid || student.id,
        internalUserId: student.id,
        inGirlsGroup: false,
        fullName: student.full_name,
        studentNumber: student.student_number,
      });
      setStudents((prev) =>
        prev.map((s) => (s.id === student.id ? { ...s, inGirlsGroup: false } : s))
      );
      setNotice(`Removed ${student.full_name} from GIRLS GROUP. Their Public Class Group membership is untouched.`);
      onMembershipChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not remove ${student.full_name}.`);
    } finally {
      setBusyUserId(null);
    }
  }

  const filtered = students.filter((s) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      s.full_name.toLowerCase().includes(q) ||
      (s.student_number || '').toLowerCase().includes(q) ||
      s.email.toLowerCase().includes(q)
    );
  });

  const inCount = students.filter((s) => s.inGirlsGroup).length;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
      <div className="w-full max-w-2xl bg-[var(--bg-card)] border border-[var(--border-color)] rounded-2xl shadow-2xl flex flex-col max-h-[90vh] overflow-hidden">
        {/* Header */}
        <div className="p-4 sm:p-5 bg-gradient-to-r from-[#0B1B3A] via-[#14264E] to-[#0B1B3A] text-white border-b border-[#D4AF37]/30 flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-white/10 border border-[#D4AF37]/40 text-[#F3D37A]">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-display font-bold text-base sm:text-lg">
                  Girls Group Access Control
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#D4AF37]/20 text-[#F3D37A] text-[10px] font-bold tracking-wider uppercase">
                  <Crown className="w-3 h-3" />
                  Super Admin
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-0.5">
                Privately select students permitted into GIRLS GROUP. All students permanently remain in the Public Class Group.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Informative Shared Membership Guarantee */}
        <div className="px-4 py-2.5 bg-blue-50/80 dark:bg-blue-950/30 border-b border-blue-200/50 dark:border-blue-900/40 text-[11px] text-blue-800 dark:text-blue-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-blue-600 shrink-0" />
            <span>
              <strong>Shared Membership Guarantee:</strong> Selected students belong to <em>BOTH</em> groups simultaneously. Removing a student here never affects Public Class Group membership.
            </span>
          </div>
          <span className="px-2 py-0.5 rounded-full bg-blue-200/60 dark:bg-blue-900/60 text-blue-900 dark:text-blue-100 font-bold shrink-0">
            {inCount} permitted
          </span>
        </div>

        {/* Notices */}
        {notice && (
          <div className="mx-4 mt-3 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
        {error && (
          <div className="mx-4 mt-3 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Search Bar */}
        <div className="p-4 border-b border-[var(--border-color)] flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search student name, student number, or email..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-[var(--bg-input)] border border-[var(--border-color)] text-[var(--text-main)] placeholder:text-[var(--text-secondary)]"
            />
          </div>
          <button
            type="button"
            onClick={() => void loadStudents()}
            title="Reload directory"
            className="p-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] text-[var(--text-secondary)] hover:text-[var(--text-main)]"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Student Directory List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {loading ? (
            <div className="py-12 text-center text-xs text-[var(--text-secondary)]">
              Loading student directory...
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-12 text-center text-xs text-[var(--text-secondary)]">
              No students found matching "{searchQuery}".
            </div>
          ) : (
            filtered.map((s) => {
              const isBusy = busyUserId === s.id;
              const isSuper = s.role === 'super_admin';
              return (
                <div
                  key={s.id}
                  className="p-3 rounded-xl border border-[var(--border-color)] bg-[var(--bg-main)] hover:bg-[var(--bg-card)] transition-colors flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <img
                      src={s.avatar_url || '/src/assets/images/avatar_student_female_1796548482896.jpg'}
                      alt={s.full_name}
                      className="w-9 h-9 rounded-full object-cover shrink-0 border border-[var(--border-color)]"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-[var(--text-heading)] truncate">
                          {s.full_name}
                        </span>
                        {isSuper && (
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-[#D4AF37]/20 text-[#D4AF37]">
                            Super Admin
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)] truncate">
                        {formatRoleLabel(s.role)} • {formatStudentNumberLabel(s.student_number)} • {s.class_name || 'Year 10 D'}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {s.inGirlsGroup ? (
                      <>
                        <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>In Girls Group</span>
                        </span>
                        {!isSuper && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleRemove(s)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50"
                          >
                            <UserMinus className="w-3.5 h-3.5" />
                            <span>Remove</span>
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400 text-[11px] font-medium">
                          Public Only
                        </span>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleAdd(s)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0B1B3A] text-[#F3D37A] border border-[#D4AF37]/40 text-xs font-semibold hover:bg-[#14264E] disabled:opacity-50"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          <span>Add to Girls Group</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="p-3.5 bg-[var(--bg-main)] border-t border-[var(--border-color)] flex items-center justify-between">
          <span className="text-[11px] text-[var(--text-secondary)]">
            Total Class 10 D Directory: {students.length} students
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] text-xs font-semibold text-[var(--text-main)] hover:bg-[var(--bg-secondary)]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
