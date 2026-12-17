import React, { useEffect, useState } from 'react';
import {
  Calendar,
  Check,
  Clock,
  Download,
  Edit3,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiRequest, formatCountdown, uploadFile } from '../lib/api';
import {
  logAdminAuditToFirestore,
  saveHomeworkSubmissionToFirestore,
  saveHomeworkToFirestore,
} from '../lib/cloudPersistence';
import { isAdminRole, isSuperAdminRole } from '../lib/phone';
import ConfirmActionModal from './ConfirmActionModal';
import type { HomeworkItem, Subject, UserProfile } from '../types';

interface HomeworkViewProps {
  user: UserProfile;
}

export const HomeworkView: React.FC<HomeworkViewProps> = ({ user }) => {
  const [items, setItems] = useState<HomeworkItem[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'Upcoming' | 'Due Today' | 'Overdue' | 'Completed'>('all');
  const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Admin modal/form state
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [fSubject, setFSubject] = useState('mathematics');
  const [fTitle, setFTitle] = useState('');
  const [fDescription, setFDescription] = useState('');
  const [fInstructions, setFInstructions] = useState('');
  const [fDate, setFDate] = useState(() => new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10));
  const [fTime, setFTime] = useState('23:59');
  const [fAttachName, setFAttachName] = useState('');
  const [fAttachUrl, setFAttachUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteHw, setConfirmDeleteHw] = useState<HomeworkItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function loadAll() {
    setLoading(true);
    try {
      const [hwRes, subjRes] = await Promise.all([
        apiRequest<{ homework: HomeworkItem[] }>('/api/homework'),
        apiRequest<{ subjects: Subject[] }>('/api/subjects'),
      ]);
      setItems(hwRes.homework);
      setSubjects(subjRes.subjects);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load homework');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  async function toggleComplete(id: string) {
    try {
      const res = await apiRequest<{ completed: boolean }>(`/api/homework/${id}/toggle-complete`, { method: 'POST' });
      await saveHomeworkSubmissionToFirestore(id, Boolean(res.completed));
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update status');
    }
  }

  async function handleAttachment(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const res = await uploadFile(file);
      setFAttachName(res.fileName);
      setFAttachUrl(res.fileUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  }

  function startEdit(hw: HomeworkItem) {
    setEditingId(hw.id);
    setFSubject(hw.subject_id);
    setFTitle(hw.title);
    setFDescription(hw.description);
    setFInstructions(hw.instructions);
    setFDate(hw.deadline_date);
    setFTime(hw.deadline_time);
    setFAttachName(hw.attachment_name);
    setFAttachUrl(hw.attachment_url);
    setShowForm(true);
  }

  function resetForm() {
    setEditingId(null);
    setFTitle('');
    setFDescription('');
    setFInstructions('');
    setFAttachName('');
    setFAttachUrl('');
    setShowForm(false);
  }

  async function handleSaveHomework(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const payload = {
        subject_id: fSubject,
        title: fTitle,
        description: fDescription,
        instructions: fInstructions,
        deadline_date: fDate,
        deadline_time: fTime,
        attachment_name: fAttachName,
        attachment_url: fAttachUrl,
      };
      const adminRole = isSuperAdminRole(user.role) ? 'super_admin' : 'admin';
      if (editingId) {
        const res = await apiRequest<{ ok: boolean; homework?: HomeworkItem }>(`/api/homework/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        await saveHomeworkToFirestore(res.homework || { id: editingId, ...payload });
        await logAdminAuditToFirestore({
          adminRole,
          actionType: 'update',
          entityType: 'homework',
          entityId: editingId,
          summary: `Updated homework: ${fTitle}`,
        });
      } else {
        const res = await apiRequest<{ id: string; homework?: HomeworkItem }>('/api/homework', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        await saveHomeworkToFirestore(res.homework || { id: res.id, ...payload });
        await logAdminAuditToFirestore({
          adminRole,
          actionType: 'create',
          entityType: 'homework',
          entityId: res.id,
          summary: `Published homework: ${fTitle}`,
        });
      }
      resetForm();
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save assignment');
    } finally {
      setSaving(false);
    }
  }

  async function confirmDeleteHomework() {
    if (!confirmDeleteHw) return;
    setDeleting(true);
    try {
      const target = confirmDeleteHw;
      await apiRequest(`/api/homework/${target.id}`, { method: 'DELETE' });
      await saveHomeworkToFirestore({ id: target.id, subject_id: target.subject_id, title: target.title }, { isDeleted: true });
      await logAdminAuditToFirestore({
        adminRole: isSuperAdminRole(user.role) ? 'super_admin' : 'admin',
        actionType: 'soft_delete',
        entityType: 'homework',
        entityId: target.id,
        summary: `Archived homework: ${target.title}`,
      });
      setConfirmDeleteHw(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeleting(false);
    }
  }

  const filtered = items.filter((h) => {
    if (subjectFilter !== 'all' && h.subject_id !== subjectFilter) return false;
    if (statusFilter !== 'all' && h.status !== statusFilter) return false;
    return true;
  });

  const counts = {
    all: items.length,
    Upcoming: items.filter((h) => h.status === 'Upcoming').length,
    'Due Today': items.filter((h) => h.status === 'Due Today').length,
    Overdue: items.filter((h) => h.status === 'Overdue').length,
    Completed: items.filter((h) => h.status === 'Completed').length,
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text-heading)]">Homework Management</h1>
          <p className="text-xs text-[var(--text-secondary)] mt-1">
            Live deadline countdowns, subject filters, and automatic 24h & deadline-day reminders
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-[var(--bg-secondary)] rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md ${
                viewMode === 'list' ? 'bg-[var(--bg-card)] text-[var(--text-heading)] shadow-sm' : 'text-[var(--text-secondary)]'
              }`}
            >
              Assignments
            </button>
            <button
              type="button"
              onClick={() => setViewMode('calendar')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md ${
                viewMode === 'calendar' ? 'bg-[var(--bg-card)] text-[var(--text-heading)] shadow-sm' : 'text-[var(--text-secondary)]'
              }`}
            >
              Deadline Timeline
            </button>
          </div>
          {isAdminRole(user.role) && (
            <button
              type="button"
              onClick={() => (showForm ? resetForm() : setShowForm(true))}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-medium whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>{showForm ? 'Cancel' : 'Add Homework'}</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {showForm && isAdminRole(user.role) && (
        <form
          onSubmit={handleSaveHomework}
          className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] p-6 space-y-4"
        >
          <h2 className="font-display text-base font-semibold text-[var(--text-section)]">
            {editingId ? 'Edit Homework Assignment' : 'Publish New Homework Assignment'}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-[var(--text-main)] mb-1">Subject</label>
              <select
                value={fSubject}
                onChange={(e) => setFSubject(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.board})
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2 lg:col-span-1">
              <label className="block text-xs font-medium text-[var(--text-main)] mb-1">Homework Title *</label>
              <input
                type="text"
                required
                value={fTitle}
                onChange={(e) => setFTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-main)] mb-1">Deadline Date *</label>
              <input
                type="date"
                required
                value={fDate}
                onChange={(e) => setFDate(e.target.value)}
                className="w-full px-3 py-2 text-sm tabular-nums rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-main)] mb-1">Deadline Time *</label>
              <input
                type="time"
                required
                value={fTime}
                onChange={(e) => setFTime(e.target.value)}
                className="w-full px-3 py-2 text-sm tabular-nums rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-[var(--text-main)] mb-1">Description</label>
              <textarea
                rows={2}
                value={fDescription}
                onChange={(e) => setFDescription(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-main)] mb-1">Submission Instructions</label>
              <textarea
                rows={2}
                value={fInstructions}
                onChange={(e) => setFInstructions(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-[var(--border-color)] text-xs font-medium cursor-pointer hover:bg-[var(--bg-secondary)]">
              <Upload className="w-4 h-4" />
              <span>{uploading ? 'Uploading...' : fAttachName ? `Attached: ${fAttachName}` : 'Attach Worksheet / PDF'}</span>
              <input type="file" onChange={handleAttachment} className="hidden" />
            </label>
            <button
              type="submit"
              disabled={uploading || saving}
              className="px-5 py-2 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-60 text-[var(--btn-primary-text)] text-xs font-medium"
            >
              {saving ? 'Saving to Firebase...' : editingId ? 'Save Changes' : 'Publish & Notify Class'}
            </button>
          </div>
        </form>
      )}

      {/* Status & Subject Filters */}
      <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] p-4 space-y-3">
        <div className="flex flex-nowrap sm:flex-wrap overflow-x-auto no-scrollbar items-center gap-1.5 pb-1 sm:pb-0">
          {(['all', 'Upcoming', 'Due Today', 'Overdue', 'Completed'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium tabular-nums transition-colors whitespace-nowrap min-h-[36px] ${
                statusFilter === st
                  ? st === 'Overdue' || st === 'Due Today'
                    ? 'bg-red-600 text-white'
                    : 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                  : 'bg-[var(--bg-secondary)] text-[var(--text-main)]'
              }`}
            >
              {st === 'all' ? 'All' : st} ({counts[st]})
            </button>
          ))}
        </div>

        <div className="flex flex-nowrap sm:flex-wrap overflow-x-auto no-scrollbar items-center gap-1.5 pt-2 border-t border-[var(--border-color)]">
          <button
            type="button"
            onClick={() => setSubjectFilter('all')}
            className={`shrink-0 px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap min-h-[34px] ${
              subjectFilter === 'all'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]'
            }`}
          >
            All Subjects
          </button>
          {subjects.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSubjectFilter(s.id)}
              className={`shrink-0 px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap min-h-[34px] ${
                subjectFilter === s.id
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]'
              }`}
            >
              {s.name}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="h-48 rounded-2xl bg-[var(--bg-secondary)] animate-pulse" />
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] p-10 text-center text-sm text-[var(--text-secondary)]">
          No homework assignments match the selected filter.
        </div>
      ) : viewMode === 'calendar' ? (
        <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] divide-y divide-[var(--border-color)]">
          {filtered.map((hw) => (
            <div key={hw.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <Calendar className="w-4 h-4 text-[var(--text-link)] shrink-0" />
                <div>
                  <div className="text-sm font-semibold text-[var(--text-main)]">{hw.deadline_date} · {hw.deadline_time}</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    {hw.subject_name} — {hw.title}
                  </div>
                </div>
              </div>
              <span className={`text-xs font-medium ${
                hw.status === 'Completed'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : hw.status === 'Overdue' || hw.status === 'Due Today'
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-[var(--text-link)]'
              }`}>
                {hw.status}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-3.5">
          {filtered.map((hw) => {
            const cd = formatCountdown(hw.deadline_date, hw.deadline_time, nowMs);
            return (
              <div
                key={hw.id}
                className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] p-5 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-start gap-3.5">
                    <button
                      type="button"
                      onClick={() => toggleComplete(hw.id)}
                      className={`mt-0.5 w-6 h-6 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
                        hw.completed
                          ? 'bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                          : 'border-[var(--border-color)] hover:border-[var(--accent-primary)]'
                      }`}
                      title={hw.completed ? 'Mark incomplete' : 'Mark completed'}
                    >
                      {hw.completed && <Check className="w-4 h-4" />}
                    </button>
                    <div>
                      <div className="text-xs text-[var(--text-secondary)] tabular-nums">
                        {hw.subject_name} ({hw.board}) · Published {hw.date_published} · Status: {hw.status}
                      </div>
                      <h3 className={`font-display text-base font-semibold text-[var(--text-section)] mt-0.5 ${hw.completed ? 'line-through opacity-70' : ''}`}>
                        {hw.title}
                      </h3>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    {!hw.completed && (
                      <div className="text-right">
                        <div className={`inline-flex items-center gap-1.5 font-mono text-xs font-semibold tabular-nums ${
                          cd.overdue || cd.urgent ? 'text-red-600 dark:text-red-400' : 'text-[var(--text-link)]'
                        }`}>
                          <Clock className="w-3.5 h-3.5" />
                          <span>{cd.label}</span>
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                          Due {hw.deadline_date} {hw.deadline_time}
                        </div>
                      </div>
                    )}
                    {isAdminRole(user.role) && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => startEdit(hw)}
                          className="p-2 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-secondary)]"
                          title="Edit assignment"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteHw(hw)}
                          className="p-2 rounded-lg border border-[var(--border-color)] text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                          title="Archive assignment"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {(hw.description || hw.instructions) && (
                  <div className="pl-9 space-y-1.5 text-sm text-[var(--text-main)]">
                    {hw.description && <p>{hw.description}</p>}
                    {hw.instructions && (
                      <p className="text-xs text-[var(--text-secondary)]">
                        Instructions: {hw.instructions}
                      </p>
                    )}
                  </div>
                )}

                {hw.attachment_url && (
                  <div className="pl-9">
                    <a
                      href={hw.attachment_url}
                      download={hw.attachment_name}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-link)] hover:underline"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download Attachment ({hw.attachment_name})</span>
                    </a>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <ConfirmActionModal
        open={Boolean(confirmDeleteHw)}
        title="Archive Homework Assignment?"
        description={`"${confirmDeleteHw?.title || ''}" will be hidden from students and moved to Admin Recovery. Submissions and records remain preserved and can be restored anytime.`}
        confirmLabel="Archive Homework"
        loading={deleting}
        onConfirm={confirmDeleteHomework}
        onCancel={() => !deleting && setConfirmDeleteHw(null)}
      />
    </div>
  );
};
