import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  FileText,
  History,
  Send,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiRequest, uploadFile } from '../lib/api';
import { saveAiConversationToFirestore } from '../lib/cloudPersistence';
import type { AiConversation, AiMessage, GlobalThemeMode, LessonMaterial, Subject } from '../types';
import ConfirmActionModal from './ConfirmActionModal';
import { SeasonalSectionDivider } from './FestiveDecorations';

interface AiAssistantViewProps {
  initialContext?: string;
  globalTheme?: GlobalThemeMode;
}

const MODES = [
  { id: 'ask', label: 'Ask Question' },
  { id: 'simple_explanation', label: 'Simple Explanation' },
  { id: 'step_by_step', label: 'Step-by-Step Solution' },
  { id: 'summary', label: 'Lesson Summary' },
  { id: 'revision_notes', label: 'Revision Notes' },
  { id: 'practice_questions', label: 'Practice Questions' },
  { id: 'exam_explanation', label: 'Exam Question Breakdown' },
] as const;

export const AiAssistantView: React.FC<AiAssistantViewProps> = ({
  initialContext,
  globalTheme = 'classic',
}) => {
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [lessons, setLessons] = useState<LessonMaterial[]>([]);
  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiMessage[]>([]);

  const [subjectId, setSubjectId] = useState('all');
  const [mode, setMode] = useState<(typeof MODES)[number]['id']>('ask');
  const [selectedLessonIds, setSelectedLessonIds] = useState<string[]>([]);
  const [question, setQuestion] = useState('');
  const [adHocFileName, setAdHocFileName] = useState('');
  const [adHocFileText, setAdHocFileText] = useState('');
  const [uploadingFile, setUploadingFile] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');
  const [pendingDeleteConvId, setPendingDeleteConvId] = useState<string | null>(null);
  const [deletingConv, setDeletingConv] = useState(false);

  useEffect(() => {
    if (initialContext && initialContext.includes('::')) {
      const [sub, les] = initialContext.split('::');
      if (sub) setSubjectId(sub);
      if (les) setSelectedLessonIds([les]);
    }
  }, [initialContext]);

  async function loadInitial() {
    try {
      const [subjRes, lesRes, convRes] = await Promise.all([
        apiRequest<{ subjects: Subject[] }>('/api/subjects'),
        apiRequest<{ lessons: LessonMaterial[] }>('/api/lessons'),
        apiRequest<{ conversations: AiConversation[] }>('/api/ai/conversations'),
      ]);
      setSubjects(subjRes.subjects);
      setLessons(lesRes.lessons);
      setConversations(convRes.conversations);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to initialize AI assistant');
    }
  }

  useEffect(() => {
    void loadInitial();
  }, []);

  const filteredLessons =
    subjectId === 'all' ? lessons : lessons.filter((l) => l.subject_id === subjectId);

  function toggleLessonSelection(id: string) {
    setSelectedLessonIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  async function handleDocumentUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingFile(true);
    setError('');
    try {
      const res = await uploadFile(file);
      if (!res.extractedText) {
        setError('Uploaded file did not contain readable text (use PDF, TXT, or Markdown for AI extraction).');
      }
      setAdHocFileName(res.fileName);
      setAdHocFileText(res.extractedText);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read document');
    } finally {
      setUploadingFile(false);
    }
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!question.trim() || asking) return;
    setError('');
    const prompt = question.trim();
    setQuestion('');
    setMessages((prev) => [...prev, { role: 'user', content: prompt }]);
    setAsking(true);

    try {
      const res = await apiRequest<{
        conversationId: string;
        answer: string;
        messages: AiMessage[];
      }>('/api/ai/ask', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: activeConvId,
          question: prompt,
          subjectId,
          mode,
          selectedLessonIds,
          adHocFileText: adHocFileText || undefined,
          adHocFileName: adHocFileName || undefined,
        }),
      });
      setActiveConvId(res.conversationId);
      setMessages(res.messages);
      await saveAiConversationToFirestore({
        id: res.conversationId,
        subject_id: subjectId,
        title: prompt.slice(0, 65),
        messages: res.messages,
      });
      const convRes = await apiRequest<{ conversations: AiConversation[] }>('/api/ai/conversations');
      setConversations(convRes.conversations);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gemini AI request failed');
      setMessages((prev) => prev.slice(0, -1));
      setQuestion(prompt);
    } finally {
      setAsking(false);
    }
  }

  function openConversation(conv: AiConversation) {
    setActiveConvId(conv.id);
    setSubjectId(conv.subject_id || 'all');
    try {
      setMessages(JSON.parse(conv.messages_json));
    } catch {
      setMessages([]);
    }
  }

  async function confirmDeleteConversation() {
    if (!pendingDeleteConvId) return;
    setDeletingConv(true);
    try {
      const id = pendingDeleteConvId;
      await apiRequest(`/api/ai/conversations/${id}`, { method: 'DELETE' });
      await saveAiConversationToFirestore({ id, title: '', messages: [] }, true);
      if (activeConvId === id) {
        setActiveConvId(null);
        setMessages([]);
      }
      setConversations((prev) => prev.filter((c) => c.id !== id));
      setPendingDeleteConvId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not archive AI session');
    } finally {
      setDeletingConv(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-[var(--accent-secondary)]" />
            <h1 className="font-display text-2xl font-bold tracking-tight">Gemini AI Study Assistant</h1>
          </div>
          <p className="text-xs text-[var(--text-secondary)] mt-1">
            Prioritizes your uploaded class PDFs and IGCSE / Egyptian Ministry lessons, citing source documents whenever used.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setActiveConvId(null);
            setMessages([]);
          }}
          className="sfis-seasonal-surface px-3.5 py-2 rounded-xl border text-xs font-medium hover:bg-[var(--bg-secondary)]"
        >
          New Study Session
        </button>
      </div>

      <SeasonalSectionDivider activeTheme={globalTheme} label="AI Study Companion" />

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Material Grounding & History Panel */}
        <div className="lg:col-span-4 space-y-4">
          <div className="sfis-seasonal-surface rounded-2xl border p-4 space-y-3">
            <h2 className="font-display text-sm font-semibold">Subject & Study Mode</h2>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-zinc-400 mb-1">
                Target Subject & Exam Board
              </label>
              <select
                value={subjectId}
                onChange={(e) => {
                  setSubjectId(e.target.value);
                  setSelectedLessonIds([]);
                }}
                className="w-full px-3 py-2 text-xs rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)]"
              >
                <option value="all">All Class Subjects</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.board} · {s.code})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1.5">
                Study Mode
              </label>
              <div className="flex flex-wrap gap-1.5">
                {MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMode(m.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition-colors ${
                      mode === m.id
                        ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                        : 'bg-[var(--bg-secondary)] text-[var(--text-main)] hover:opacity-85'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Grounding Documents Selector */}
          <div className="sfis-seasonal-surface rounded-2xl border p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold">Class Materials Context</h2>
              <span className="text-[11px] text-purple-600 dark:text-purple-400 tabular-nums">
                {selectedLessonIds.length > 0 ? `${selectedLessonIds.length} pinned` : 'Auto-match'}
              </span>
            </div>

            <label className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border border-dashed border-purple-400 dark:border-purple-700 bg-purple-50/50 dark:bg-purple-950/20 text-xs font-medium text-purple-700 dark:text-purple-300 cursor-pointer hover:bg-purple-50 dark:hover:bg-purple-950/35">
              <Upload className="w-4 h-4" />
              <span>
                {uploadingFile
                  ? 'Extracting PDF text...'
                  : adHocFileName
                  ? `Using: ${adHocFileName}`
                  : 'Upload PDF / Notes for AI'}
              </span>
              <input type="file" accept=".pdf,.txt,.md" onChange={handleDocumentUpload} className="hidden" />
            </label>

            <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
              {filteredLessons.map((les) => {
                const checked = selectedLessonIds.includes(les.id);
                return (
                  <label
                    key={les.id}
                    className={`flex items-start gap-2 p-2 rounded-lg text-xs cursor-pointer border ${
                      checked
                        ? 'border-purple-500 bg-purple-50/60 dark:bg-purple-950/25'
                        : 'border-slate-100 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-800/50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleLessonSelection(les.id)}
                      className="mt-0.5 rounded text-purple-600"
                    />
                    <div className="min-w-0">
                      <div className="font-medium truncate">{les.title}</div>
                      <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                        {les.subject_name} · {les.unit}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Past Sessions */}
          <div className="sfis-seasonal-surface rounded-2xl border p-4 space-y-2.5">
            <div className="flex items-center gap-2 text-sm font-display font-semibold">
              <History className="w-4 h-4 text-[var(--text-secondary)]" />
              <span>Recent Study Sessions</span>
            </div>
            {conversations.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)]">No saved sessions yet.</p>
            ) : (
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {conversations.map((c) => (
                  <div
                    key={c.id}
                    onClick={() => openConversation(c)}
                    className={`flex items-center justify-between gap-2 p-2 rounded-lg cursor-pointer text-xs ${
                      activeConvId === c.id
                        ? 'bg-[var(--accent-primary)]/12 text-[var(--text-link)]'
                        : 'hover:bg-[var(--bg-secondary)]'
                    }`}
                  >
                    <span className="truncate">{c.title}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setPendingDeleteConvId(c.id);
                      }}
                      className="text-slate-400 hover:text-red-500 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Chat Stage */}
        <div className="lg:col-span-8 sfis-seasonal-surface rounded-2xl border flex flex-col min-h-[540px]">
          <div className="flex-1 p-5 overflow-y-auto space-y-4">
            {messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto py-12 space-y-4">
                <div className="w-12 h-12 rounded-2xl bg-purple-100 dark:bg-purple-950/50 text-purple-600 dark:text-purple-400 flex items-center justify-center">
                  <BookOpen className="w-6 h-6" />
                </div>
                <h3 className="font-display text-lg font-semibold">Ask about any IGCSE topic or uploaded PDF</h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
                  Select a subject, choose a study mode, and optionally pin specific class lessons or upload a worksheet PDF on the left. Gemini will prioritize your class documents first.
                </p>
                <div className="flex flex-wrap justify-center gap-2 pt-2">
                  {[
                    'Give me a step-by-step stoichiometry mole example from our Chemistry notes.',
                    'Summarize completing the square for Edexcel 4MA1.',
                    'Create 3 Cambridge 0625 momentum practice questions.',
                  ].map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      onClick={() => setQuestion(sample)}
                      className="text-left px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs hover:border-purple-500 transition-colors"
                    >
                      {sample}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m, idx) => (
                <div
                  key={idx}
                  className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                      m.role === 'user'
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-slate-800 dark:text-zinc-100'
                    }`}
                  >
                    {m.content}
                  </div>
                  {m.role === 'assistant' && m.sources && m.sources.length > 0 && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-zinc-400">
                      <FileText className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
                      <span>Context checked:</span>
                      {m.sources.map((src) => (
                        <span key={src.id} className="font-medium text-slate-700 dark:text-zinc-300">
                          {src.title}
                          {src.attachmentName ? ` (${src.attachmentName})` : ''}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
            {asking && (
              <div className="text-xs text-purple-600 dark:text-purple-400 font-medium">
                Analyzing class materials with Gemini...
              </div>
            )}
          </div>

          <form
            onSubmit={handleSend}
            className="p-4 border-t border-[var(--border-color)] flex items-center gap-3"
          >
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask a question, request revision notes, or paste an exam problem..."
              className="flex-1 px-4 py-2.5 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]"
            />
            <button
              type="submit"
              disabled={asking || !question.trim()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-50 text-[var(--btn-primary-text)] text-xs font-medium whitespace-nowrap"
            >
              <Send className="w-4 h-4" />
              <span>Ask Gemini</span>
            </button>
          </form>
        </div>
      </div>

      <ConfirmActionModal
        open={Boolean(pendingDeleteConvId)}
        title="Archive AI Study Session?"
        description="This AI study conversation will be removed from your recent sessions list."
        confirmLabel="Remove Session"
        variant="danger"
        loading={deletingConv}
        onCancel={() => setPendingDeleteConvId(null)}
        onConfirm={() => void confirmDeleteConversation()}
      />
    </div>
  );
};
