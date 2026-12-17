import React from 'react';
import { AlertTriangle, RotateCcw, Trash2, X } from 'lucide-react';

interface ConfirmActionModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'warning' | 'restore';
  loading?: boolean;
  children?: React.ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function ConfirmActionModal({
  open,
  title,
  description,
  confirmLabel = 'Archive Record',
  cancelLabel = 'Cancel',
  variant = 'danger',
  loading = false,
  children,
  onConfirm,
  onCancel,
}: ConfirmActionModalProps) {
  if (!open) return null;

  const isRestore = variant === 'restore';
  const iconBg = isRestore
    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
    : variant === 'warning'
    ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
    : 'bg-rose-500/15 text-rose-600 dark:text-rose-400';

  const confirmBtn = isRestore
    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
    : variant === 'warning'
    ? 'bg-amber-600 hover:bg-amber-700 text-white'
    : 'bg-rose-600 hover:bg-rose-700 text-white';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-action-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] shadow-2xl overflow-hidden">
        <div className="flex items-start gap-3 p-5 border-b border-[var(--border-color)]">
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${iconBg}`}>
            {isRestore ? (
              <RotateCcw className="w-5 h-5" />
            ) : variant === 'warning' ? (
              <AlertTriangle className="w-5 h-5" />
            ) : (
              <Trash2 className="w-5 h-5" />
            )}
          </div>
          <div className="flex-1 min-w-0">
            <h3 id="confirm-action-title" className="text-base font-bold text-[var(--text-heading)]">
              {title}
            </h3>
            <p className="mt-1 text-sm text-[var(--text-secondary)] leading-relaxed">{description}</p>
            {children && <div className="mt-3">{children}</div>}
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={loading}
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-main)] hover:bg-[var(--bg-secondary)]"
            aria-label="Close confirmation modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-5 py-3.5 bg-[var(--bg-secondary)]/60 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            disabled={loading}
            className="px-4 py-2 rounded-xl text-sm font-medium border border-[var(--border-color)] text-[var(--text-main)] hover:bg-[var(--bg-card)] disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={loading}
            className={`px-4 py-2 rounded-xl text-sm font-semibold shadow-sm transition-colors disabled:opacity-50 ${confirmBtn}`}
          >
            {loading ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
