import React, { useEffect, useRef, useState } from 'react';
import {
  Circle,
  Download,
  Eraser,
  Highlighter,
  Minus,
  PenLine,
  RotateCcw,
  Square,
  Trash2,
  Type,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  clearWhiteboardInFirestore,
  saveWhiteboardStrokeToFirestore,
} from '../lib/cloudPersistence';
import type { UserProfile, WhiteboardPoint, WhiteboardStroke, WhiteboardTool } from '../types';

interface CollaborativeWhiteboardProps {
  groupId: string;
  user: UserProfile;
  canCollaborate: boolean;
  strokes: WhiteboardStroke[];
  onStrokesChange: React.Dispatch<React.SetStateAction<WhiteboardStroke[]>>;
  latestWsEvent: { event: string; groupId?: string; [key: string]: unknown } | null;
  sendWsMessage: (payload: Record<string, unknown>) => boolean;
}

const COLORS = ['#0B1B3A', '#2563EB', '#059669', '#DC2626', '#D4AF37', '#7C3AED'];
const SIZES = [2, 4, 8, 14];
const BOARD_W = 1200;
const BOARD_H = 675;

function drawStrokeOnContext(ctx: CanvasRenderingContext2D, stroke: WhiteboardStroke) {
  const pts = stroke.points;
  if (!pts || pts.length === 0) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (stroke.tool === 'eraser') {
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = stroke.size * 2.4;
    ctx.globalAlpha = 1;
  } else if (stroke.tool === 'highlighter') {
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.size * 3.2;
    ctx.globalAlpha = 0.28;
  } else {
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.lineWidth = stroke.size;
    ctx.globalAlpha = 1;
  }

  if (stroke.tool === 'text') {
    const p0 = pts[0];
    const fontSize = Math.max(16, stroke.size * 4.5);
    ctx.font = `600 ${fontSize}px Inter, system-ui, sans-serif`;
    ctx.fillText(stroke.text_content || '', p0.x * BOARD_W, p0.y * BOARD_H);
    ctx.restore();
    return;
  }

  if (stroke.tool === 'line' && pts.length >= 2) {
    const start = pts[0];
    const end = pts[pts.length - 1];
    ctx.beginPath();
    ctx.moveTo(start.x * BOARD_W, start.y * BOARD_H);
    ctx.lineTo(end.x * BOARD_W, end.y * BOARD_H);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (stroke.tool === 'rect' && pts.length >= 2) {
    const start = pts[0];
    const end = pts[pts.length - 1];
    const x = Math.min(start.x, end.x) * BOARD_W;
    const y = Math.min(start.y, end.y) * BOARD_H;
    const w = Math.abs(end.x - start.x) * BOARD_W;
    const h = Math.abs(end.y - start.y) * BOARD_H;
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
    return;
  }

  if (stroke.tool === 'circle' && pts.length >= 2) {
    const start = pts[0];
    const end = pts[pts.length - 1];
    const cx = ((start.x + end.x) / 2) * BOARD_W;
    const cy = ((start.y + end.y) / 2) * BOARD_H;
    const rx = Math.max(2, (Math.abs(end.x - start.x) * BOARD_W) / 2);
    const ry = Math.max(2, (Math.abs(end.y - start.y) * BOARD_H) / 2);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(pts[0].x * BOARD_W, pts[0].y * BOARD_H);
  if (pts.length === 1) {
    ctx.lineTo(pts[0].x * BOARD_W + 0.5, pts[0].y * BOARD_H + 0.5);
  } else {
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x * BOARD_W, pts[i].y * BOARD_H);
    }
  }
  ctx.stroke();
  ctx.restore();
}

export const CollaborativeWhiteboard: React.FC<CollaborativeWhiteboardProps> = ({
  groupId,
  user,
  canCollaborate,
  strokes,
  onStrokesChange,
  latestWsEvent,
  sendWsMessage,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draftStrokeRef = useRef<WhiteboardStroke | null>(null);
  const isDrawingRef = useRef(false);
  const lastCursorSentRef = useRef(0);

  const [tool, setTool] = useState<WhiteboardTool>('pen');
  const [color, setColor] = useState('#0B1B3A');
  const [size, setSize] = useState(4);
  const [pendingTextPoint, setPendingTextPoint] = useState<WhiteboardPoint | null>(null);
  const [textDraft, setTextDraft] = useState('');
  const [remoteCursors, setRemoteCursors] = useState<
    Record<string, { fullName: string; x: number; y: number; expiresAt: number }>
  >({});
  const [boardError, setBoardError] = useState('');

  // Render subtle study grid + committed strokes + active local draft
  function renderCanvas(draft?: WhiteboardStroke | null) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, BOARD_W, BOARD_H);

    // Light graph paper grid for solving IGCSE math & science questions
    ctx.save();
    ctx.strokeStyle = '#F1F5F9';
    ctx.lineWidth = 1;
    for (let x = 40; x < BOARD_W; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, BOARD_H);
      ctx.stroke();
    }
    for (let y = 40; y < BOARD_H; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(BOARD_W, y);
      ctx.stroke();
    }
    ctx.restore();

    for (const stroke of strokes) {
      drawStrokeOnContext(ctx, stroke);
    }
    if (draft) {
      drawStrokeOnContext(ctx, draft);
    }
  }

  useEffect(() => {
    renderCanvas(draftStrokeRef.current);
  }, [strokes]);

  useEffect(() => {
    if (!latestWsEvent || latestWsEvent.groupId !== groupId) return;
    if (latestWsEvent.event === 'group:whiteboard:cursor') {
      const uid = typeof latestWsEvent.userId === 'string' ? latestWsEvent.userId : '';
      const fullName = typeof latestWsEvent.fullName === 'string' ? latestWsEvent.fullName : 'Classmate';
      const x = typeof latestWsEvent.x === 'number' ? latestWsEvent.x : 0;
      const y = typeof latestWsEvent.y === 'number' ? latestWsEvent.y : 0;
      if (!uid || uid === user.id) return;
      setRemoteCursors((prev) => ({
        ...prev,
        [uid]: { fullName, x, y, expiresAt: Date.now() + 2800 },
      }));
    }
  }, [latestWsEvent, groupId, user.id]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      const now = Date.now();
      setRemoteCursors((prev) => {
        const keys = Object.keys(prev);
        if (keys.length === 0) return prev;
        let changed = false;
        const next: typeof prev = {};
        for (const k of keys) {
          if (prev[k].expiresAt > now) next[k] = prev[k];
          else changed = true;
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, []);

  function getNormalizedPoint(e: React.PointerEvent<HTMLCanvasElement>): WhiteboardPoint {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x: Number(x.toFixed(4)), y: Number(y.toFixed(4)) };
  }

  async function commitStroke(stroke: WhiteboardStroke) {
    setBoardError('');
    // Optimistically add idempotently
    onStrokesChange((prev) => (prev.some((s) => s.id === stroke.id) ? prev : [...prev, stroke]));
    try {
      await apiRequest(`/api/study-groups/${groupId}/whiteboard/strokes`, {
        method: 'POST',
        body: JSON.stringify({
          id: stroke.id,
          tool: stroke.tool,
          color: stroke.color,
          size: stroke.size,
          points: stroke.points,
          textContent: stroke.text_content,
        }),
      });
      await saveWhiteboardStrokeToFirestore(groupId, stroke);
    } catch (err) {
      // Rollback optimistic addition on failure
      onStrokesChange((prev) => prev.filter((s) => s.id !== stroke.id));
      setBoardError(err instanceof Error ? err.message : 'Failed to sync stroke');
    }
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!canCollaborate) return;
    const pt = getNormalizedPoint(e);
    if (tool === 'text') {
      setPendingTextPoint(pt);
      setTextDraft('');
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    const strokeId = `wb-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const draft: WhiteboardStroke = {
      id: strokeId,
      group_id: groupId,
      author_id: user.id,
      author_name: user.full_name,
      tool,
      color,
      size,
      points: [pt],
      text_content: '',
      created_at: new Date().toISOString(),
    };
    draftStrokeRef.current = draft;
    renderCanvas(draft);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const pt = getNormalizedPoint(e);
    const now = Date.now();
    if (canCollaborate && now - lastCursorSentRef.current > 65) {
      lastCursorSentRef.current = now;
      sendWsMessage({ event: 'whiteboard:cursor', groupId, x: pt.x, y: pt.y });
    }

    if (!isDrawingRef.current || !draftStrokeRef.current) return;
    const draft = draftStrokeRef.current;
    if (draft.tool === 'line' || draft.tool === 'rect' || draft.tool === 'circle') {
      draft.points = [draft.points[0], pt];
    } else {
      draft.points = [...draft.points, pt];
    }
    renderCanvas(draft);
  }

  function finishStroke() {
    if (!isDrawingRef.current || !draftStrokeRef.current) return;
    isDrawingRef.current = false;
    const completed = draftStrokeRef.current;
    draftStrokeRef.current = null;
    void commitStroke(completed);
  }

  async function handleTextSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!pendingTextPoint || !textDraft.trim()) {
      setPendingTextPoint(null);
      return;
    }
    const stroke: WhiteboardStroke = {
      id: `wb-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      group_id: groupId,
      author_id: user.id,
      author_name: user.full_name,
      tool: 'text',
      color,
      size,
      points: [pendingTextPoint],
      text_content: textDraft.trim().slice(0, 240),
      created_at: new Date().toISOString(),
    };
    setPendingTextPoint(null);
    setTextDraft('');
    await commitStroke(stroke);
  }

  async function handleUndo() {
    const myLastStroke = [...strokes]
      .reverse()
      .find((s) => s.author_id === user.id || user.role === 'super_admin');
    if (!myLastStroke) return;
    try {
      await apiRequest(`/api/study-groups/${groupId}/whiteboard/strokes/${myLastStroke.id}`, {
        method: 'DELETE',
      });
      await saveWhiteboardStrokeToFirestore(groupId, myLastStroke, true);
      onStrokesChange((prev) => prev.filter((s) => s.id !== myLastStroke.id));
    } catch (err) {
      setBoardError(err instanceof Error ? err.message : 'Could not undo stroke');
    }
  }

  async function handleClear() {
    try {
      const existingIds = strokes.map((s) => s.id);
      await apiRequest(`/api/study-groups/${groupId}/whiteboard`, { method: 'DELETE' });
      await clearWhiteboardInFirestore(groupId, existingIds);
      onStrokesChange([]);
    } catch (err) {
      setBoardError(err instanceof Error ? err.message : 'Could not clear whiteboard');
    }
  }

  function handleExportPng() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const link = document.createElement('a');
    link.download = `study-group-${groupId}-whiteboard.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  }

  const toolButtons: Array<{ id: WhiteboardTool; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'pen', label: 'Pen', icon: PenLine },
    { id: 'highlighter', label: 'Highlight', icon: Highlighter },
    { id: 'line', label: 'Line', icon: Minus },
    { id: 'rect', label: 'Box', icon: Square },
    { id: 'circle', label: 'Circle', icon: Circle },
    { id: 'text', label: 'Text', icon: Type },
    { id: 'eraser', label: 'Eraser', icon: Eraser },
  ];

  return (
    <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-display text-sm font-bold">Collaborative Problem-Solving Whiteboard</h3>
          <p className="text-[11px] text-slate-500 dark:text-zinc-400">
            Shared in real time across all members in this study group ({strokes.length} strokes synced)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={!canCollaborate}
            onClick={() => void handleUndo()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs hover:bg-slate-50 dark:hover:bg-zinc-800 disabled:opacity-40"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Undo</span>
          </button>
          <button
            type="button"
            disabled={!canCollaborate || strokes.length === 0}
            onClick={() => void handleClear()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 text-xs hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-40"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear</span>
          </button>
          <button
            type="button"
            onClick={handleExportPng}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0B1B3A] text-white text-xs hover:opacity-90"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export PNG</span>
          </button>
        </div>
      </div>

      {/* Whiteboard Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800">
        <div className="flex flex-wrap items-center gap-1">
          {toolButtons.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTool(t.id)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  tool === t.id
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-zinc-300 hover:bg-slate-200/70 dark:hover:bg-zinc-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            {COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                aria-label={`Color ${c}`}
                style={{ backgroundColor: c }}
                className={`w-5 h-5 rounded-full border-2 transition-transform ${
                  color === c ? 'border-slate-900 dark:border-white scale-110' : 'border-transparent'
                }`}
              />
            ))}
          </div>
          <div className="h-4 w-px bg-slate-200 dark:bg-zinc-700" />
          <div className="flex items-center gap-1">
            {SIZES.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSize(s)}
                className={`px-2 py-1 rounded text-[11px] font-medium ${
                  size === s
                    ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                    : 'text-slate-500 dark:text-zinc-400 hover:bg-slate-200/70 dark:hover:bg-zinc-800'
                }`}
              >
                {s}px
              </button>
            ))}
          </div>
        </div>
      </div>

      {pendingTextPoint && (
        <form
          onSubmit={handleTextSubmit}
          className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800"
        >
          <input
            type="text"
            autoFocus
            value={textDraft}
            onChange={(e) => setTextDraft(e.target.value)}
            placeholder="Type formula, equation, or note to place on whiteboard..."
            className="flex-1 min-w-[200px] px-3 py-1.5 text-xs rounded-lg border border-blue-200 dark:border-blue-700 bg-white dark:bg-zinc-900"
          />
          <button type="submit" className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium">
            Place Text
          </button>
          <button
            type="button"
            onClick={() => setPendingTextPoint(null)}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-zinc-700 text-xs"
          >
            Cancel
          </button>
        </form>
      )}

      {boardError && (
        <p className="text-xs text-red-600 dark:text-red-400">{boardError}</p>
      )}

      <div className="relative w-full aspect-[16/9] rounded-xl overflow-hidden border border-slate-200 dark:border-zinc-700 bg-white">
        <canvas
          ref={canvasRef}
          width={BOARD_W}
          height={BOARD_H}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          className={`w-full h-full block touch-none ${
            canCollaborate ? (tool === 'text' ? 'cursor-text' : 'cursor-crosshair') : 'cursor-not-allowed'
          }`}
        />

        {/* Remote live collaborator cursors */}
        {Object.entries(remoteCursors).map(([uid, cur]) => (
          <div
            key={uid}
            style={{ left: `${cur.x * 100}%`, top: `${cur.y * 100}%` }}
            className="pointer-events-none absolute -translate-x-1 -translate-y-1 flex items-center gap-1"
          >
            <span className="w-2.5 h-2.5 rounded-full bg-blue-600 ring-2 ring-white shadow" />
            <span className="px-1.5 py-0.5 rounded bg-blue-600 text-white text-[10px] font-medium shadow whitespace-nowrap">
              {cur.fullName}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};
