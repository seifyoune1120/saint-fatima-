import React, { useEffect, useState } from 'react';
import {
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Presentation,
  X,
} from 'lucide-react';
import { downloadAuthenticatedCommunityFile, fetchAuthenticatedBlobUrl } from '../lib/api';
import type { ClassCommunityAttachment } from '../types';

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes < 1024) return `${Math.max(1, bytes || 0)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const CommunityFileCard: React.FC<{
  attachment: ClassCommunityAttachment;
  isMine?: boolean;
  onPreview: (attachment: ClassCommunityAttachment, resolvedUrl: string) => void;
}> = ({ attachment, isMine, onPreview }) => {
  const [resolvedUrl, setResolvedUrl] = useState<string>('');
  const [downloading, setDownloading] = useState(false);

  const isImage = attachment.category === 'image';
  const isPreviewable = isImage || attachment.category === 'pdf' || attachment.fileName.endsWith('.txt') || attachment.fileName.endsWith('.md');

  useEffect(() => {
    let active = true;
    if (isImage) {
      void fetchAuthenticatedBlobUrl(attachment.fileUrl)
        .then((u) => {
          if (active) setResolvedUrl(u);
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [attachment.fileUrl, isImage]);

  async function handleOpenPreview() {
    try {
      const url = resolvedUrl || (await fetchAuthenticatedBlobUrl(attachment.fileUrl));
      setResolvedUrl(url);
      onPreview(attachment, url);
    } catch {
      // Fallback to download
      await handleDownload();
    }
  }

  async function handleDownload() {
    setDownloading(true);
    try {
      await downloadAuthenticatedCommunityFile(attachment.fileUrl, attachment.fileName);
    } finally {
      setDownloading(false);
    }
  }

  const badgeStyles: Record<ClassCommunityAttachment['category'], { label: string; bg: string; icon: React.ReactNode }> = {
    pdf: {
      label: 'PDF',
      bg: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
      icon: <FileText className="w-5 h-5" />,
    },
    word: {
      label: 'WORD',
      bg: 'bg-blue-500/15 text-blue-700 dark:text-blue-300',
      icon: <FileText className="w-5 h-5" />,
    },
    powerpoint: {
      label: 'PPT',
      bg: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
      icon: <Presentation className="w-5 h-5" />,
    },
    excel: {
      label: 'EXCEL',
      bg: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
      icon: <FileSpreadsheet className="w-5 h-5" />,
    },
    image: {
      label: 'IMG',
      bg: 'bg-violet-500/15 text-violet-700 dark:text-violet-300',
      icon: <ImageIcon className="w-5 h-5" />,
    },
    document: {
      label: 'DOC',
      bg: 'bg-slate-500/15 text-slate-700 dark:text-slate-300',
      icon: <FileText className="w-5 h-5" />,
    },
  };

  const meta = badgeStyles[attachment.category] || badgeStyles.document;

  if (isImage) {
    return (
      <div className="space-y-1.5 max-w-[300px]">
        <button
          type="button"
          onClick={handleOpenPreview}
          className="block w-full overflow-hidden rounded-xl border border-black/10 dark:border-white/10 bg-black/10 group relative"
        >
          {resolvedUrl ? (
            <img
              src={resolvedUrl}
              alt={attachment.fileName}
              className="w-full max-h-60 object-cover transition-transform duration-300 group-hover:scale-[1.02]"
            />
          ) : (
            <div className="h-36 flex items-center justify-center text-xs opacity-70">
              Loading image...
            </div>
          )}
          <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-lg bg-black/60 text-white text-[10px] font-medium flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
            <Eye className="w-3 h-3" />
            <span>View</span>
          </span>
        </button>
        <div className="flex items-center justify-between gap-2 text-[11px] opacity-85">
          <span className="truncate">{attachment.fileName}</span>
          <button
            type="button"
            onClick={handleDownload}
            disabled={downloading}
            className="inline-flex items-center gap-1 font-semibold hover:underline shrink-0"
          >
            <Download className="w-3 h-3" />
            <span>{formatFileSize(attachment.size)}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`flex items-center gap-3 rounded-xl p-2.5 min-w-[230px] max-w-[320px] ${
        isMine
          ? 'bg-black/15 dark:bg-black/20'
          : 'bg-[var(--bg-secondary)]/85 border border-[var(--border-color)]/70'
      }`}
    >
      <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${meta.bg}`}>
        {meta.icon}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-xs font-semibold truncate">{attachment.fileName}</p>
        <p className="text-[10px] opacity-80 flex items-center gap-1.5 mt-0.5">
          <span className="font-bold">{meta.label}</span>
          <span>•</span>
          <span>{formatFileSize(attachment.size)}</span>
        </p>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        {isPreviewable && (
          <button
            type="button"
            onClick={handleOpenPreview}
            title="Preview file"
            className="p-1.5 rounded-lg hover:bg-black/10 transition-colors"
          >
            <Eye className="w-4 h-4" />
          </button>
        )}
        <button
          type="button"
          onClick={handleDownload}
          disabled={downloading}
          title="Download file"
          className="p-1.5 rounded-lg hover:bg-black/10 transition-colors"
        >
          <Download className={`w-4 h-4 ${downloading ? 'animate-bounce' : ''}`} />
        </button>
      </div>
    </div>
  );
};

export const CommunityFilePreviewModal: React.FC<{
  attachment: ClassCommunityAttachment | null;
  resolvedUrl: string;
  onClose: () => void;
}> = ({ attachment, resolvedUrl, onClose }) => {
  if (!attachment || !resolvedUrl) return null;

  return (
    <div className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6">
      <div className="w-full max-w-4xl max-h-[90vh] rounded-2xl bg-[var(--bg-card)] border border-[var(--border-color)] shadow-2xl flex flex-col overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--border-color)] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-[var(--text-main)] truncate">{attachment.fileName}</p>
            <p className="text-[11px] text-[var(--text-secondary)]">{formatFileSize(attachment.size)}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void downloadAuthenticatedCommunityFile(attachment.fileUrl, attachment.fileName)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] text-xs font-semibold"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download</span>
            </button>
            <a
              href={resolvedUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="p-2 rounded-xl border border-[var(--border-color)] text-[var(--text-main)] hover:bg-[var(--bg-secondary)]"
              title="Open in tab"
            >
              <ExternalLink className="w-4 h-4" />
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="p-2 rounded-xl border border-[var(--border-color)] text-[var(--text-main)] hover:bg-[var(--bg-secondary)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-auto bg-black/5 dark:bg-black/30 flex items-center justify-center p-3">
          {attachment.category === 'image' ? (
            <img src={resolvedUrl} alt={attachment.fileName} className="max-w-full max-h-[75vh] rounded-xl object-contain" />
          ) : (
            <iframe
              src={resolvedUrl}
              title={attachment.fileName}
              className="w-full h-[72vh] rounded-xl bg-white"
            />
          )}
        </div>
      </div>
    </div>
  );
};
