import { GoogleGenAI } from '@google/genai';
import { db } from './db.ts';

export type AiStudyMode =
  | 'ask'
  | 'simple_explanation'
  | 'step_by_step'
  | 'summary'
  | 'revision_notes'
  | 'practice_questions'
  | 'exam_explanation';

interface LessonDocRow {
  id: string;
  subject_id: string;
  subject_name: string;
  board: string;
  unit: string;
  topic: string;
  chapter: string;
  title: string;
  material_type: string;
  summary: string;
  written_explanation: string;
  step_by_step: string;
  worked_examples: string;
  definitions: string;
  revision_notes: string;
  exam_questions: string;
  attachment_name: string;
  extracted_text: string;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function scoreRelevance(doc: LessonDocRow, queryText: string): number {
  const words = queryText
    .toLowerCase()
    .split(/[^a-z0-9\u0600-\u06FF]+/)
    .filter((w) => w.length >= 2);
  if (words.length === 0) return 1;
  const hay = [
    doc.title,
    doc.topic,
    doc.unit,
    doc.chapter,
    doc.summary,
    doc.written_explanation,
    doc.definitions,
    doc.revision_notes,
    doc.extracted_text,
    doc.attachment_name,
  ]
    .join(' ')
    .toLowerCase();
  let score = 0;
  for (const w of words) {
    if (hay.includes(w)) score += 1;
  }
  return score;
}

export async function runStudyAssistantQuery(params: {
  question: string;
  subjectId: string;
  mode: AiStudyMode;
  selectedLessonIds: string[];
  adHocFileText?: string;
  adHocFileName?: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
}) {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Please add a valid Gemini API key in Settings > Secrets.'
    );
  }

  let subjectLabel = 'All IGCSE Class Subjects';
  if (params.subjectId && params.subjectId !== 'all') {
    const subj = db.prepare('SELECT name, board, code FROM subjects WHERE id = ?').get(params.subjectId) as
      | { name: string; board: string; code: string }
      | undefined;
    if (subj) {
      subjectLabel = `${subj.name} (${subj.board} ${subj.code})`;
    }
  }

  // Fetch candidate uploaded materials & lessons from the database
  let candidateDocs: LessonDocRow[] = [];
  if (params.selectedLessonIds.length > 0) {
    const placeholders = params.selectedLessonIds.map(() => '?').join(',');
    candidateDocs = db.prepare(`
      SELECT l.*, s.name as subject_name, s.board
      FROM lessons l
      JOIN subjects s ON s.id = l.subject_id
      WHERE l.id IN (${placeholders})
    `).all(...params.selectedLessonIds) as unknown as LessonDocRow[];
  } else if (params.subjectId && params.subjectId !== 'all') {
    candidateDocs = db.prepare(`
      SELECT l.*, s.name as subject_name, s.board
      FROM lessons l
      JOIN subjects s ON s.id = l.subject_id
      WHERE l.subject_id = ?
      ORDER BY l.updated_at DESC
      LIMIT 12
    `).all(params.subjectId) as unknown as LessonDocRow[];
  } else {
    candidateDocs = db.prepare(`
      SELECT l.*, s.name as subject_name, s.board
      FROM lessons l
      JOIN subjects s ON s.id = l.subject_id
      ORDER BY l.updated_at DESC
      LIMIT 20
    `).all() as unknown as LessonDocRow[];
  }

  const rankedDocs = [...candidateDocs]
    .map((d) => ({ doc: d, score: scoreRelevance(d, params.question) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((x) => x.doc);

  const contextBlocks: string[] = [];
  const referencedSources: Array<{ id: string; title: string; subject: string; attachmentName?: string }> = [];

  for (const d of rankedDocs) {
    const bodyParts = [
      `Subject: ${d.subject_name} (${d.board})`,
      `Hierarchy: ${d.unit} > ${d.chapter} > ${d.topic}`,
      `Type: ${d.material_type}`,
      d.attachment_name ? `Attached File: ${d.attachment_name}` : '',
      d.summary ? `Summary: ${d.summary}` : '',
      d.written_explanation ? `Explanation: ${d.written_explanation}` : '',
      d.step_by_step ? `Step-by-Step: ${d.step_by_step}` : '',
      d.worked_examples ? `Worked Examples: ${d.worked_examples}` : '',
      d.definitions ? `Definitions: ${d.definitions}` : '',
      d.revision_notes ? `Revision Notes: ${d.revision_notes}` : '',
      d.exam_questions ? `Exam Questions: ${d.exam_questions}` : '',
      d.extracted_text ? `Extracted File Content:\n${d.extracted_text.slice(0, 4500)}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    contextBlocks.push(`=== CLASS MATERIAL [ID: ${d.id}] "${d.title}" ===\n${bodyParts}`);
    referencedSources.push({
      id: d.id,
      title: d.title,
      subject: `${d.subject_name} (${d.board})`,
      attachmentName: d.attachment_name || undefined,
    });
  }

  if (params.adHocFileText && params.adHocFileText.trim().length > 0) {
    const docName = params.adHocFileName || 'Student Uploaded Document';
    contextBlocks.push(
      `=== STUDENT UPLOADED DOCUMENT "${docName}" ===\n${params.adHocFileText.slice(0, 8000)}`
    );
    referencedSources.unshift({
      id: 'ad-hoc-upload',
      title: docName,
      subject: subjectLabel,
      attachmentName: docName,
    });
  }

  const modeInstructions: Record<AiStudyMode, string> = {
    ask: 'Answer the student question clearly and accurately for an IGCSE May/June 2027 candidate.',
    simple_explanation: 'Explain the concept in plain, intuitive language with everyday analogies before connecting back to the exam terminology.',
    step_by_step: 'Provide a numbered, step-by-step worked solution showing every formula, substitution, unit, and mark-scheme point.',
    summary: 'Produce a crisp, structured lesson summary with key takeaways, core rules, and common exam pitfalls.',
    revision_notes: 'Generate high-yield IGCSE revision notes organized by bullet points, key definitions, and formula checks.',
    practice_questions: 'Create 3–5 exam-style practice questions aligned with the exact examination board (with mark allocations and hidden/separated answers at the end).',
    exam_explanation: 'Break down the exam question command words, mark scheme expectations, and common candidate mistakes.',
  };

  const systemInstruction = `You are the dedicated AI Study Assistant for an IGCSE student class in Egypt preparing for the May/June 2027 examination session.
Class Subjects & Boards:
- English (Oxford 9280)
- Mathematics (Pearson Edexcel 4MA1)
- Chemistry (Cambridge 0620)
- Physics (Cambridge 0625)
- ICT (Cambridge 0417)
- Arabic (Egyptian Ministry)
- History (Egyptian Ministry)

CRITICAL GROUNDING RULES:
1. Prioritize the provided Class Materials and Student Uploaded Documents above general knowledge.
2. Whenever your explanation uses content from a provided lesson or document, explicitly cite its exact title or filename in your response (e.g., "From class material: *Moles, Molar Mass & Reacting Masses (0620)*").
3. NEVER invent information or claim an answer comes from a class document when it does not. If the provided class materials do not cover part of the question, state clearly: "Note: This point is not covered in the uploaded class materials, so here is general guidance for [Subject/Board]:".
4. Format responses cleanly with clear headings, numbered steps, and precise exam-board terminology.
5. Current Subject Focus: ${subjectLabel}
6. Task Mode: ${modeInstructions[params.mode]}`;

  const historyText = (params.history || [])
    .slice(-6)
    .map((m) => `${m.role === 'user' ? 'Student' : 'Tutor'}: ${m.content}`)
    .join('\n\n');

  const fullPrompt = [
    contextBlocks.length > 0
      ? `UPLOADED & CLASS MATERIALS:\n${contextBlocks.join('\n\n')}`
      : 'UPLOADED & CLASS MATERIALS: None matched or selected for this query.',
    historyText ? `RECENT CONVERSATION:\n${historyText}` : '',
    `STUDENT REQUEST (${params.mode}):\n${params.question}`,
  ]
    .filter(Boolean)
    .join('\n\n---\n\n');

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: fullPrompt,
    config: {
      systemInstruction,
    },
  });

  const answerText = response.text?.trim();
  if (!answerText) {
    throw new Error('Gemini did not return a response. Please try rephrasing your question.');
  }

  return {
    answer: answerText,
    sourcesProvided: referencedSources,
  };
}
