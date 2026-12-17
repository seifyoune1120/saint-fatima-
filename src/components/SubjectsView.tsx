import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Download,
  FileText,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiRequest, uploadFile } from '../lib/api';
import { logAdminAuditToFirestore, saveLessonToFirestore } from '../lib/cloudPersistence';
import { isAdminRole, isSuperAdminRole } from '../lib/phone';
import ConfirmActionModal from './ConfirmActionModal';
import { SeasonalSectionDivider } from './FestiveDecorations';
import type { GlobalThemeMode, LessonMaterial, NavPage, Subject, UserProfile } from '../types';

interface SubjectsViewProps {
  user: UserProfile;
  initialSubjectId?: string;
  globalTheme?: GlobalThemeMode;
  onNavigate: (page: NavPage, contextId?: string) => void;
}

const MATERIAL_TYPES = [
  { id: 'all', label: 'All Materials' },
  { id: 'lesson', label: 'Lessons' },
  { id: 'worksheet', label: 'Worksheets' },
  { id: 'past_paper', label: 'Past Papers' },
  { id: 'revision_guide', label: 'Revision Notes' },
  { id: 'pdf', label: 'PDF Documents' },
];

export const SubjectsView: React.FC<SubjectsViewProps> = ({
  user,
  initialSubjectId,
  globalTheme = 'classic',
  onNavigate,
}) => {
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [selectedSubject, setSelectedSubject] = useState<string>(initialSubjectId || 'all');
  const [materialType, setMaterialType] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [lessons, setLessons] = useState<LessonMaterial[]>([]);
  const [activeLesson, setActiveLesson] = useState<LessonMaterial | null>(null);
  const [loading, setLoading] = useState(true);
  const [showAddForm, setShowAddForm] = useState(false);

  // Admin add lesson form state
  const [formSubject, setFormSubject] = useState(initialSubjectId && initialSubjectId !== 'all' ? initialSubjectId : 'chemistry');
  const [formUnit, setFormUnit] = useState('');
  const [formChapter, setFormChapter] = useState('');
  const [formTopic, setFormTopic] = useState('');
  const [formTitle, setFormTitle] = useState('');
  const [formType, setFormType] = useState<'lesson' | 'worksheet' | 'past_paper' | 'revision_guide' | 'pdf'>('lesson');
  const [formSummary, setFormSummary] = useState('');
  const [formExplanation, setFormExplanation] = useState('');
  const [formSteps, setFormSteps] = useState('');
  const [formExamples, setFormExamples] = useState('');
  const [formDefinitions, setFormDefinitions] = useState('');
  const [formRevision, setFormRevision] = useState('');
  const [formExamQuestions, setFormExamQuestions] = useState('');
  const [attachmentName, setAttachmentName] = useState('');
  const [attachmentUrl, setAttachmentUrl] = useState('');
  const [attachmentMime, setAttachmentMime] = useState('');
  const [extractedText, setExtractedText] = useState('');
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [confirmDeleteLesson, setConfirmDeleteLesson] = useState<LessonMaterial | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (initialSubjectId) {
      setSelectedSubject(initialSubjectId);
      if (initialSubjectId !== 'all') setFormSubject(initialSubjectId);
    }
  }, [initialSubjectId]);

  async function loadData() {
    setLoading(true);
    try {
      const [subjRes, lesRes] = await Promise.all([
        apiRequest<{ subjects: Subject[] }>('/api/subjects'),
        apiRequest<{ lessons: LessonMaterial[] }>(
          `/api/lessons?subjectId=${encodeURIComponent(selectedSubject)}&materialType=${encodeURIComponent(materialType)}&q=${encodeURIComponent(searchQuery)}`
        ),
      ]);
      setSubjects(subjRes.subjects);
      setLessons(lesRes.lessons);
      if (lesRes.lessons.length > 0 && (!activeLesson || !lesRes.lessons.some((l) => l.id === activeLesson.id))) {
        setActiveLesson(lesRes.lessons[0]);
      } else if (lesRes.lessons.length === 0) {
        setActiveLesson(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load library');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, [selectedSubject, materialType, searchQuery]);

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError('');
    try {
      const res = await uploadFile(file);
      setAttachmentName(res.fileName);
      setAttachmentUrl(res.fileUrl);
      setAttachmentMime(res.mimeType);
      setExtractedText(res.extractedText);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'File upload failed');
    } finally {
      setUploading(false);
    }
  }

  async function handleCreateLesson(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const lessonPayload = {
        subject_id: formSubject,
        unit: formUnit,
        chapter: formChapter,
        topic: formTopic,
        title: formTitle,
        material_type: formType,
        summary: formSummary,
        written_explanation: formExplanation,
        step_by_step: formSteps,
        worked_examples: formExamples,
        definitions: formDefinitions,
        revision_notes: formRevision,
        exam_questions: formExamQuestions,
        attachment_name: attachmentName,
        attachment_url: attachmentUrl,
        attachment_mime: attachmentMime,
        extracted_text: extractedText,
      };
      const res = await apiRequest<{ id: string }>('/api/lessons', {
        method: 'POST',
        body: JSON.stringify(lessonPayload),
      });
      await saveLessonToFirestore({ id: res.id, ...lessonPayload });
      await logAdminAuditToFirestore({
        adminRole: isSuperAdminRole(user.role) ? 'super_admin' : 'admin',
        actionType: 'create',
        entityType: 'lesson',
        entityId: res.id,
        summary: `Published study material: ${formTitle}`,
      });
      setShowAddForm(false);
      setFormTitle('');
      setFormUnit('');
      setFormChapter('');
      setFormTopic('');
      setFormSummary('');
      setFormExplanation('');
      setFormSteps('');
      setFormExamples('');
      setFormDefinitions('');
      setFormRevision('');
      setFormExamQuestions('');
      setAttachmentName('');
      setAttachmentUrl('');
      setExtractedText('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not publish material');
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmDeleteLessonAction() {
    if (!confirmDeleteLesson) return;
    setDeleting(true);
    try {
      const target = confirmDeleteLesson;
      await apiRequest(`/api/lessons/${target.id}`, { method: 'DELETE' });
      await saveLessonToFirestore({ id: target.id, subject_id: target.subject_id, title: target.title }, true);
      await logAdminAuditToFirestore({
        adminRole: isSuperAdminRole(user.role) ? 'super_admin' : 'admin',
        actionType: 'soft_delete',
        entityType: 'lesson',
        entityId: target.id,
        summary: `Archived study material: ${target.title}`,
      });
      setConfirmDeleteLesson(null);
      setActiveLesson(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete material');
    } finally {
      setDeleting(false);
    }
  }

  const currentSubjectObj = subjects.find((s) => s.id === selectedSubject);
  const heroImg =
    selectedSubject === 'chemistry' || selectedSubject === 'physics'
      ? '/src/assets/images/subject_sciences_lab_1796548481504.jpg'
      : selectedSubject === 'mathematics'
      ? '/src/assets/images/subject_math_geometry_1796548482121.jpg'
      : null;

  return (
    <div className="space-y-6">
      {/* Header & Admin Add Material Button */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text-heading)]">
            {currentSubjectObj ? `${currentSubjectObj.name} (${currentSubjectObj.board} · ${currentSubjectObj.code})` : 'Subjects & Learning Library'}
          </h1>
          <p className="text-xs text-[var(--text-secondary)] mt-1">
            {currentSubjectObj
              ? currentSubjectObj.description
              : 'Organized by unit, chapter, and topic across Oxford, Pearson Edexcel, Cambridge, and Egyptian Ministry boards.'}
          </p>
        </div>
        {isAdminRole(user.role) && (
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold whitespace-nowrap transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>{showAddForm ? 'Close Form' : 'Upload Lesson / Material'}</span>
          </button>
        )}
      </div>

      <SeasonalSectionDivider activeTheme={globalTheme} label="IGCSE Study Resources" />

      {/* Subject Contextual Banner (if Math or Sciences selected) */}
      {heroImg && currentSubjectObj && (
        <div className="relative h-36 rounded-2xl overflow-hidden border border-[var(--border-color)]">
          <img
            src={heroImg}
            alt={currentSubjectObj.name}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-zinc-950/85 via-zinc-950/55 to-transparent flex items-center p-6">
            <div className="text-white max-w-lg">
              <div className="text-xs text-blue-300 font-medium">
                {currentSubjectObj.board} Examination Board · Syllabus {currentSubjectObj.code}
              </div>
              <div className="font-display text-xl font-bold mt-1">
                {currentSubjectObj.name} Study & Revision Library
              </div>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Admin Upload Lesson Form */}
      {showAddForm && isAdminRole(user.role) && (
        <form
          onSubmit={handleCreateLesson}
          className="rounded-2xl sfis-seasonal-surface border p-6 space-y-4"
        >
          <h2 className="font-display text-base font-semibold text-[var(--text-section)]">Publish New Lesson or Study Material</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-xs font-medium mb-1">Subject</label>
              <select
                value={formSubject}
                onChange={(e) => setFormSubject(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.board})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Material Type</label>
              <select
                value={formType}
                onChange={(e) => setFormType(e.target.value as typeof formType)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              >
                <option value="lesson">Lesson</option>
                <option value="worksheet">Worksheet</option>
                <option value="past_paper">Past Paper</option>
                <option value="revision_guide">Revision Notes</option>
                <option value="pdf">PDF Document</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Title *</label>
              <input
                type="text"
                required
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                placeholder="e.g., Electrolysis of Molten Salts"
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-xs font-medium mb-1">Unit *</label>
              <input
                type="text"
                required
                value={formUnit}
                onChange={(e) => setFormUnit(e.target.value)}
                placeholder="e.g., Unit 4: Electrochemistry"
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Chapter *</label>
              <input
                type="text"
                required
                value={formChapter}
                onChange={(e) => setFormChapter(e.target.value)}
                placeholder="e.g., Chapter 5"
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Topic *</label>
              <input
                type="text"
                required
                value={formTopic}
                onChange={(e) => setFormTopic(e.target.value)}
                placeholder="e.g., Half-Equations"
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium mb-1">Lesson Summary</label>
              <textarea
                rows={2}
                value={formSummary}
                onChange={(e) => setFormSummary(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Written Explanation</label>
              <textarea
                rows={2}
                value={formExplanation}
                onChange={(e) => setFormExplanation(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Step-by-Step Guide</label>
              <textarea
                rows={2}
                value={formSteps}
                onChange={(e) => setFormSteps(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Worked Examples</label>
              <textarea
                rows={2}
                value={formExamples}
                onChange={(e) => setFormExamples(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Important Definitions</label>
              <textarea
                rows={2}
                value={formDefinitions}
                onChange={(e) => setFormDefinitions(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Revision Notes & Exam Questions</label>
              <textarea
                rows={2}
                value={formRevision}
                onChange={(e) => setFormRevision(e.target.value)}
                placeholder="Key exam pitfalls..."
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Exam Questions (Practice)</label>
            <textarea
              rows={2}
              value={formExamQuestions}
              onChange={(e) => setFormExamQuestions(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
            <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-medium cursor-pointer hover:bg-slate-50 dark:hover:bg-zinc-800">
              <Upload className="w-4 h-4" />
              <span>{uploading ? 'Uploading & extracting text...' : attachmentName ? `Attached: ${attachmentName}` : 'Attach PDF / Worksheet (AI-indexed)'}</span>
              <input type="file" accept=".pdf,.txt,.md,.doc,.docx,.ppt,.pptx,.png,.jpg" onChange={handleFileUpload} className="hidden" />
            </label>
            <button
              type="submit"
              disabled={submitting || uploading}
              className="px-5 py-2 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold"
            >
              {submitting ? 'Publishing...' : 'Publish Material'}
            </button>
          </div>
        </form>
      )}

      {/* Subject Tabs & Filter Toolbar */}
      <div className="rounded-2xl sfis-seasonal-surface border p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedSubject('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
              selectedSubject === 'all'
                ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] font-semibold'
                : 'bg-[var(--bg-secondary)]/75 text-[var(--text-main)] hover:bg-[var(--bg-secondary)]'
            }`}
          >
            All Subjects
          </button>
          {subjects.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSelectedSubject(s.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                selectedSubject === s.id
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] font-semibold'
                  : 'bg-[var(--bg-secondary)]/75 text-[var(--text-main)] hover:bg-[var(--bg-secondary)]'
              }`}
            >
              {s.name}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-[var(--border-color)]">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[var(--bg-secondary)] rounded-lg">
            {MATERIAL_TYPES.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setMaterialType(t.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  materialType === t.id
                    ? 'bg-[var(--bg-card)] text-[var(--text-heading)] shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-main)]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search topics, units, notes..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]"
            />
          </div>
        </div>
      </div>

      {/* Master-Detail Lesson Explorer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-4 space-y-2.5">
          {loading ? (
            <div className="h-40 rounded-2xl bg-[var(--bg-secondary)] animate-pulse" />
          ) : lessons.length === 0 ? (
            <div className="rounded-2xl sfis-seasonal-surface border p-6 text-center text-xs text-[var(--text-secondary)]">
              No lessons or materials match this filter yet.
            </div>
          ) : (
            lessons.map((les) => (
              <button
                key={les.id}
                type="button"
                onClick={() => setActiveLesson(les)}
                className={`w-full text-left p-4 rounded-xl border transition-colors ${
                  activeLesson?.id === les.id
                    ? 'bg-[var(--bg-secondary)]/85 border-[var(--accent-primary)] shadow-sm'
                    : 'sfis-seasonal-surface hover:border-[var(--accent-primary)]/50'
                }`}
              >
                <div className="text-[11px] text-[var(--text-secondary)]">
                  {les.subject_name} · {les.unit} · {les.chapter}
                </div>
                <div className="font-display text-sm font-semibold text-[var(--text-heading)] mt-1">{les.title}</div>
                <div className="text-xs text-[var(--text-secondary)] mt-1 truncate">
                  {les.topic}
                </div>
              </button>
            ))
          )}
        </div>

        {/* Lesson Content Reader */}
        <div className="lg:col-span-8">
          {activeLesson ? (
            <div className="rounded-2xl sfis-seasonal-surface border p-6 space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-color)] pb-4">
                <div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    {activeLesson.subject_name} ({activeLesson.board}) · {activeLesson.unit} · {activeLesson.chapter} · {activeLesson.topic}
                  </div>
                  <h2 className="font-display text-xl font-bold text-[var(--text-heading)] mt-1">{activeLesson.title}</h2>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onNavigate('ai-assistant', `${activeLesson.subject_id}::${activeLesson.id}`)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-xs font-medium whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Ask Gemini AI</span>
                  </button>
                  {isAdminRole(user.role) && (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteLesson(activeLesson)}
                      className="p-2 rounded-lg border border-[var(--border-color)] text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                      title="Archive material"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {activeLesson.attachment_url && (
                <div className="p-3.5 rounded-xl bg-[var(--bg-input)] border border-[var(--border-color)] flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FileText className="w-4 h-4 text-[var(--text-link)] shrink-0" />
                    <span className="text-xs font-medium truncate">{activeLesson.attachment_name}</span>
                  </div>
                  <a
                    href={activeLesson.attachment_url}
                    download={activeLesson.attachment_name}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] text-xs font-semibold whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download File</span>
                  </a>
                </div>
              )}

              {activeLesson.summary && (
                <div>
                  <h3 className="text-xs font-semibold text-[var(--text-secondary)] uppercase tracking-wider mb-1.5">
                    Lesson Summary
                  </h3>
                  <p className="text-sm leading-relaxed text-[var(--text-main)]">
                    {activeLesson.summary}
                  </p>
                </div>
              )}

              {activeLesson.written_explanation && (
                <div>
                  <h3 className="text-xs font-semibold text-[var(--text-secondary)] uppercase tracking-wider mb-1.5">
                    Written Explanation
                  </h3>
                  <p className="text-sm leading-relaxed whitespace-pre-line text-[var(--text-main)]">
                    {activeLesson.written_explanation}
                  </p>
                </div>
              )}

              {activeLesson.step_by_step && (
                <div className="p-4 rounded-xl bg-[var(--bg-input)] border border-[var(--border-color)]">
                  <h3 className="text-xs font-semibold text-[var(--text-link)] uppercase tracking-wider mb-2">
                    Step-by-Step Method
                  </h3>
                  <p className="text-sm leading-relaxed whitespace-pre-line">{activeLesson.step_by_step}</p>
                </div>
              )}

              {activeLesson.worked_examples && (
                <div className="p-4 rounded-xl bg-[var(--bg-input)] border border-[var(--border-color)]">
                  <h3 className="text-xs font-semibold text-[var(--text-section)] uppercase tracking-wider mb-2">
                    Worked Examples
                  </h3>
                  <p className="text-sm font-mono leading-relaxed whitespace-pre-line">
                    {activeLesson.worked_examples}
                  </p>
                </div>
              )}

              {activeLesson.definitions && (
                <div>
                  <h3 className="text-xs font-semibold text-[var(--text-secondary)] uppercase tracking-wider mb-1.5">
                    Important Definitions
                  </h3>
                  <p className="text-sm leading-relaxed whitespace-pre-line">{activeLesson.definitions}</p>
                </div>
              )}

              {activeLesson.revision_notes && (
                <div className="p-4 rounded-xl bg-purple-50/70 dark:bg-purple-950/25 border border-purple-200 dark:border-purple-900">
                  <h3 className="text-xs font-semibold text-purple-700 dark:text-purple-300 uppercase tracking-wider mb-1.5">
                    Revision Notes & Exam Tips
                  </h3>
                  <p className="text-sm leading-relaxed whitespace-pre-line">{activeLesson.revision_notes}</p>
                </div>
              )}

              {activeLesson.exam_questions && (
                <div className="p-4 rounded-xl bg-[var(--bg-input)] border border-[var(--border-color)]">
                  <h3 className="text-xs font-semibold text-red-600 dark:text-red-400 uppercase tracking-wider mb-1.5">
                    Practice Exam Question
                  </h3>
                  <p className="text-sm leading-relaxed whitespace-pre-line">{activeLesson.exam_questions}</p>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-2xl sfis-seasonal-surface border p-10 text-center space-y-2">
              <BookOpen className="w-8 h-8 text-[var(--text-secondary)] mx-auto" />
              <p className="text-sm font-medium">Select a lesson or worksheet to read</p>
              <p className="text-xs text-[var(--text-secondary)]">
                Browse by subject, unit, chapter, or search keywords above.
              </p>
            </div>
          )}
        </div>
      </div>

      <ConfirmActionModal
        open={Boolean(confirmDeleteLesson)}
        title="Archive Lesson Material?"
        description={`"${confirmDeleteLesson?.title || ''}" will be archived and recoverable by administrators from the Deleted Records Recovery panel.`}
        confirmLabel="Archive Material"
        loading={deleting}
        onConfirm={confirmDeleteLessonAction}
        onCancel={() => !deleting && setConfirmDeleteLesson(null)}
      />
    </div>
  );
};
