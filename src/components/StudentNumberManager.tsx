import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Edit3,
  Hash,
  Search,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { syncStudentNumberToFirestore } from '../lib/cloudPersistence';
import { formatRoleLabel } from '../lib/phone';
import type { AdminStudentNumberRow } from '../types';

interface StudentNumberManagerProps {
  onUpdated?: () => void;
}

export const StudentNumberManager: React.FC<StudentNumberManagerProps> = ({ onUpdated }) => {
  const [students, setStudents] = useState<AdminStudentNumberRow[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftNumber, setDraftNumber] = useState('');
  const [allowReassign, setAllowReassign] = useState(false);
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function loadStudentNumbers() {
    try {
      const res = await apiRequest<{ students: AdminStudentNumberRow[] }>(
        '/api/admin/student-numbers'
      );
      setStudents(res.students);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load student numbers');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadStudentNumbers();
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return students;
    return students.filter(
      (s) =>
        s.full_name.toLowerCase().includes(q) ||
        (s.student_number || 'pending student number').toLowerCase().includes(q)
    );
  }, [students, search]);

  const pendingCount = useMemo(
    () => students.filter((s) => !s.student_number).length,
    [students]
  );
  const assignedCount = students.length - pendingCount;

  function startEdit(student: AdminStudentNumberRow) {
    setEditingId(student.id);
    setDraftNumber(student.student_number || '');
    setAllowReassign(false);
    setError('');
    setNotice('');
  }

  function cancelEdit() {
    setEditingId(null);
    setDraftNumber('');
    setAllowReassign(false);
  }

  async function handleGenerateNumber() {
    setGenerating(true);
    setError('');
    try {
      const res = await apiRequest<{ generatedNumber: string }>(
        '/api/admin/student-numbers/generate',
        { method: 'POST' }
      );
      setDraftNumber(res.generatedNumber);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate student number');
    } finally {
      setGenerating(false);
    }
  }

  async function handleAssignSubmit(studentId: string, nextValue: string | null) {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<{
        student: AdminStudentNumberRow;
        reassignedFromName?: string;
        reassignedFromFirebaseUid?: string | null;
      }>(`/api/admin/students/${studentId}/student-number`, {
        method: 'PATCH',
        body: JSON.stringify({
          studentNumber: nextValue,
          reassign: allowReassign,
        }),
      });
      if (res.reassignedFromFirebaseUid) {
        await syncStudentNumberToFirestore(res.reassignedFromFirebaseUid, null);
      }
      await syncStudentNumberToFirestore(res.student.firebase_uid, res.student.student_number);
      await loadStudentNumbers();
      setEditingId(null);
      setDraftNumber('');
      setAllowReassign(false);

      if (res.student.student_number) {
        setNotice(
          res.reassignedFromName
            ? `Assigned #${res.student.student_number} to ${res.student.full_name} (reassigned from ${res.reassignedFromName}).`
            : `Assigned #${res.student.student_number} to ${res.student.full_name}.`
        );
      } else {
        setNotice(`Cleared student number for ${res.student.full_name} (Pending Student Number).`);
      }
      onUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not assign student number');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-2xl bg-white dark:bg-zinc-900 border border-[#D4AF37]/40 dark:border-[#D4AF37]/30 p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 dark:border-zinc-800 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Hash className="w-4 h-4 text-[#9A7418] dark:text-[#F3D37A]" />
            <h2 className="font-display text-base sm:text-lg font-bold text-[#0B1B3A] dark:text-white">
              Admin Student Number Management
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            Class Administrators control all official student numbers. New student accounts stay as Pending Student Number until assigned here.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
          <div className="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800">
            <span className="text-slate-500 dark:text-zinc-400">Total: </span>
            <span className="font-semibold">{students.length}</span>
          </div>
          <div className="px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300">
            <span>Assigned: </span>
            <span className="font-semibold">{assignedCount}</span>
          </div>
          <div className="px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300">
            <span>Pending: </span>
            <span className="font-semibold">{pendingCount}</span>
          </div>
        </div>
      </div>

      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search students by name or student number..."
          className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 focus:outline-none focus:ring-2 focus:ring-[#0B1B3A] dark:focus:ring-[#D4AF37]"
        />
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 text-xs text-blue-700 dark:text-blue-300">
          {notice}
        </div>
      )}

      {loading ? (
        <div className="py-6 text-xs text-slate-500">Loading student roster...</div>
      ) : filtered.length === 0 ? (
        <div className="py-6 text-xs text-slate-500 dark:text-zinc-400">
          No students match "{search}".
        </div>
      ) : (
        <div className="divide-y divide-slate-100 dark:divide-zinc-800">
          {filtered.map((st) => {
            const isEditing = editingId === st.id;
            return (
              <div key={st.id} className="py-3.5 first:pt-0 last:pb-0 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display text-sm font-semibold">{st.full_name}</span>
                      <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                        {formatRoleLabel(st.role)}
                      </span>
                    </div>
                    <div className="text-xs mt-0.5 tabular-nums">
                      {st.student_number ? (
                        <span className="font-mono font-semibold text-[#0B1B3A] dark:text-[#F3D37A]">
                          Assigned Number: #{st.student_number}
                        </span>
                      ) : (
                        <span className="font-medium text-amber-700 dark:text-amber-400">
                          Status: Pending Student Number
                        </span>
                      )}
                    </div>
                  </div>

                  {!isEditing && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => startEdit(st)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0B1B3A] hover:bg-[#132954] text-[#F3D37A] border border-[#D4AF37]/40 text-xs font-medium whitespace-nowrap"
                      >
                        {st.student_number ? (
                          <>
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Edit / Reassign</span>
                          </>
                        ) : (
                          <>
                            <UserCheck className="w-3.5 h-3.5" />
                            <span>Assign Number</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>

                {isEditing && (
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={draftNumber}
                        onChange={(e) => setDraftNumber(e.target.value)}
                        placeholder="e.g., SFIS-10D-001"
                        className="flex-1 min-w-[180px] px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                      />
                      <button
                        type="button"
                        disabled={generating || saving}
                        onClick={handleGenerateNumber}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#D4AF37]/50 bg-[#0B1B3A]/5 dark:bg-[#0B1B3A]/60 text-[#0B1B3A] dark:text-[#F3D37A] text-xs font-medium hover:bg-[#0B1B3A]/10 whitespace-nowrap"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>{generating ? 'Generating...' : 'Generate Unique'}</span>
                      </button>
                    </div>

                    <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-zinc-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={allowReassign}
                        onChange={(e) => setAllowReassign(e.target.checked)}
                      />
                      <ArrowLeftRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>
                        Reassign if this number is already held by another student (moves previous holder to Pending)
                      </span>
                    </label>

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {st.student_number && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => handleAssignSubmit(st.id, null)}
                          className="px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-xs font-medium hover:bg-red-50 dark:hover:bg-red-950/30"
                        >
                          Clear to Pending
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={saving}
                        onClick={cancelEdit}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Cancel</span>
                      </button>
                      <button
                        type="button"
                        disabled={saving || !draftNumber.trim()}
                        onClick={() => handleAssignSubmit(st.id, draftNumber)}
                        className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-[#0B1B3A] hover:bg-[#132954] disabled:opacity-50 text-[#F3D37A] border border-[#D4AF37]/40 text-xs font-semibold"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>{saving ? 'Saving...' : 'Save Student Number'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
