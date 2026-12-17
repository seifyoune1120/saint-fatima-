import React, { useEffect, useRef, useState } from 'react';
import { Mic, Pause, Play, Send, Square, Trash2, Volume2, AlertCircle } from 'lucide-react';
import { fetchAuthenticatedBlobUrl, uploadCommunityFileWithProgress } from '../lib/api';

interface CommunityVoiceRecorderProps {
  onSendVoiceNote: (voiceNote: {
    fileId: string;
    fileName: string;
    fileUrl: string;
    mimeType: string;
    size: number;
    durationSeconds: number;
  }) => Promise<void>;
  onCancel: () => void;
  disabled?: boolean;
  groupId?: string;
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

export const CommunityVoiceRecorder: React.FC<CommunityVoiceRecorderProps> = ({
  onSendVoiceNote,
  onCancel,
  disabled,
  groupId = 'main_10d',
}) => {
  const [status, setStatus] = useState<'idle' | 'recording' | 'preview' | 'uploading' | 'error'>('idle');
  const [seconds, setSeconds] = useState(0);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const startedAtRef = useRef<number>(0);

  function stopTracks() {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }

  useEffect(() => {
    return () => {
      stopTracks();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  async function startRecording() {
    if (disabled) return;
    setErrorMsg('');

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof MediaRecorder === 'undefined'
    ) {
      setStatus('error');
      setErrorMsg('Audio recording is not supported by this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const mimeCandidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
      const chosenMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
      const recorder = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);

      chunksRef.current = [];
      mediaRecorderRef.current = recorder;
      startedAtRef.current = Date.now();
      setSeconds(0);

      recorder.ondataavailable = (evt) => {
        if (evt.data && evt.data.size > 0) {
          chunksRef.current.push(evt.data);
        }
      };

      recorder.onstop = () => {
        stopTracks();
        const mimeType = recorder.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mimeType });
        const elapsed = Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000));
        setSeconds(elapsed);
        if (blob.size < 200) {
          setStatus('error');
          setErrorMsg('Recording was too short or empty. Try speaking a bit longer.');
          return;
        }
        const url = URL.createObjectURL(blob);
        setRecordedBlob(blob);
        setPreviewUrl(url);
        setStatus('preview');
      };

      recorder.start(250);
      setStatus('recording');

      timerRef.current = setInterval(() => {
        const nextSec = Math.floor((Date.now() - startedAtRef.current) / 1000);
        setSeconds(nextSec);
        if (nextSec >= 300) {
          stopRecording();
        }
      }, 250);
    } catch (err) {
      stopTracks();
      setStatus('error');
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setErrorMsg('Microphone permission denied. Please allow microphone access in your browser settings.');
      } else if (name === 'NotFoundError') {
        setErrorMsg('No microphone detected on this device.');
      } else {
        setErrorMsg('Could not access microphone. Make sure no other app is locking it.');
      }
    }
  }

  function stopRecording() {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      stopTracks();
    }
  }

  function discardRecording() {
    stopTracks();
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setRecordedBlob(null);
    setPreviewUrl('');
    setSeconds(0);
    setIsPlayingPreview(false);
    setStatus('idle');
    onCancel();
  }

  async function handleSend() {
    if (!recordedBlob) return;
    setStatus('uploading');
    setUploadProgress(5);
    setErrorMsg('');

    try {
      const mime = recordedBlob.type || 'audio/webm';
      const ext = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : 'webm';
      const fileName = `voice-note-${Date.now()}.${ext}`;
      const uploaded = await uploadCommunityFileWithProgress(
        recordedBlob,
        fileName,
        'voice',
        (pct) => {
          setUploadProgress(pct);
        },
        groupId
      );
      await onSendVoiceNote({
        fileId: uploaded.fileId,
        fileName: uploaded.fileName,
        fileUrl: uploaded.fileUrl,
        mimeType: uploaded.mimeType,
        size: uploaded.size,
        durationSeconds: Math.max(1, seconds),
      });
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setRecordedBlob(null);
      setPreviewUrl('');
      onCancel();
    } catch (err) {
      setStatus('error');
      setErrorMsg(err instanceof Error ? err.message : 'Failed to upload voice note.');
    }
  }

  useEffect(() => {
    if (status === 'idle') {
      void startRecording();
    }
  }, []);

  return (
    <div className="flex flex-wrap items-center gap-2.5 w-full rounded-2xl bg-[var(--bg-secondary)]/80 border border-[var(--border-color)] px-3.5 py-2.5">
      {status === 'recording' && (
        <>
          <span className="inline-flex items-center gap-2 text-xs font-semibold text-rose-600 dark:text-rose-400">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-ping" />
            <span>Recording</span>
          </span>
          <span className="font-mono text-xs font-semibold tabular-nums text-[var(--text-main)]">
            {formatDuration(seconds)}
          </span>
          <div className="flex-1 flex items-center gap-1 h-5 overflow-hidden px-1">
            {Array.from({ length: 18 }).map((_, i) => (
              <span
                key={i}
                className="w-1 rounded-full bg-[var(--accent-secondary)] dark:bg-[var(--accent-primary)] animate-pulse"
                style={{
                  height: `${35 + ((i * 19 + seconds * 13) % 65)}%`,
                  animationDelay: `${i * 55}ms`,
                }}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={discardRecording}
            title="Discard recording"
            className="p-2 rounded-xl text-rose-600 hover:bg-rose-500/10 transition-colors"
          >
            <Trash2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={stopRecording}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition-colors"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            <span>Stop</span>
          </button>
        </>
      )}

      {status === 'preview' && (
        <>
          <button
            type="button"
            onClick={() => {
              const audio = previewAudioRef.current;
              if (!audio) return;
              if (audio.paused) {
                void audio.play();
                setIsPlayingPreview(true);
              } else {
                audio.pause();
                setIsPlayingPreview(false);
              }
            }}
            className="w-8 h-8 rounded-full bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] flex items-center justify-center shrink-0"
            aria-label={isPlayingPreview ? 'Pause preview' : 'Play preview'}
          >
            {isPlayingPreview ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
          </button>
          <audio
            ref={previewAudioRef}
            src={previewUrl}
            onEnded={() => setIsPlayingPreview(false)}
            onPause={() => setIsPlayingPreview(false)}
            className="hidden"
          />
          <div className="flex-1 min-w-[120px]">
            <p className="text-xs font-semibold text-[var(--text-main)]">Voice message ready</p>
            <p className="text-[11px] font-mono text-[var(--text-secondary)]">
              Duration {formatDuration(seconds)}
            </p>
          </div>
          <button
            type="button"
            onClick={discardRecording}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-[var(--border-color)] text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete</span>
          </button>
          <button
            type="button"
            onClick={handleSend}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Send</span>
          </button>
        </>
      )}

      {status === 'uploading' && (
        <div className="w-full flex items-center gap-3 py-1">
          <Volume2 className="w-4 h-4 text-[var(--text-link)] animate-pulse shrink-0" />
          <div className="flex-1">
            <div className="flex justify-between text-[11px] font-medium text-[var(--text-main)] mb-1">
              <span>Uploading voice message...</span>
              <span className="tabular-nums">{uploadProgress}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-[var(--border-color)] overflow-hidden">
              <div
                className="h-full bg-[var(--btn-primary-bg)] transition-all duration-150"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {status === 'error' && (
        <div className="w-full flex flex-wrap items-center justify-between gap-2 text-xs text-rose-600 dark:text-rose-400">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void startRecording()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] text-[11px] font-semibold"
            >
              <Mic className="w-3 h-3" />
              <span>Retry</span>
            </button>
            <button
              type="button"
              onClick={discardRecording}
              className="px-2.5 py-1 rounded-lg border border-[var(--border-color)] text-[var(--text-secondary)] text-[11px] font-medium"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

interface CommunityVoicePlayerProps {
  fileUrl: string;
  durationSeconds: number;
  isMine?: boolean;
}

export const CommunityVoicePlayer: React.FC<CommunityVoicePlayerProps> = ({
  fileUrl,
  durationSeconds,
  isMine,
}) => {
  const [blobUrl, setBlobUrl] = useState<string>('');
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [audioError, setAudioError] = useState('');
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(durationSeconds || 0);
  const [speed, setSpeed] = useState<1 | 1.5 | 2>(1);

  const audioRef = useRef<HTMLAudioElement | null>(null);

  async function ensureAudioLoaded(): Promise<string> {
    if (blobUrl) return blobUrl;
    setLoadingAudio(true);
    setAudioError('');
    try {
      const resolved = await fetchAuthenticatedBlobUrl(fileUrl);
      setBlobUrl(resolved);
      return resolved;
    } catch {
      setAudioError('Voice recording unavailable.');
      return '';
    } finally {
      setLoadingAudio(false);
    }
  }

  async function togglePlay() {
    if (playing && audioRef.current) {
      audioRef.current.pause();
      setPlaying(false);
      return;
    }
    const src = await ensureAudioLoaded();
    if (!src) return;
    requestAnimationFrame(() => {
      const el = audioRef.current;
      if (!el) return;
      el.playbackRate = speed;
      void el.play().then(() => setPlaying(true)).catch(() => {
        setAudioError('Could not play audio clip.');
      });
    });
  }

  function cycleSpeed() {
    const next: 1 | 1.5 | 2 = speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1;
    setSpeed(next);
    if (audioRef.current) {
      audioRef.current.playbackRate = next;
    }
  }

  const effectiveDuration = duration > 0 && Number.isFinite(duration) ? duration : Math.max(1, durationSeconds);
  const progressPct = Math.min(100, Math.round((currentTime / effectiveDuration) * 100));

  return (
    <div
      className={`flex items-center gap-2.5 rounded-xl px-2.5 py-2 min-w-[220px] max-w-[300px] ${
        isMine
          ? 'bg-black/15 dark:bg-black/20'
          : 'bg-[var(--bg-secondary)]/80 border border-[var(--border-color)]/60'
      }`}
    >
      <button
        type="button"
        onClick={togglePlay}
        disabled={loadingAudio}
        aria-label={playing ? 'Pause voice message' : 'Play voice message'}
        className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-95 ${
          isMine
            ? 'bg-white/20 hover:bg-white/30 text-current'
            : 'bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)]'
        }`}
      >
        {loadingAudio ? (
          <span className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
        ) : playing ? (
          <Pause className="w-4 h-4" />
        ) : (
          <Play className="w-4 h-4 ml-0.5" />
        )}
      </button>

      <div className="flex-1 min-w-0">
        <input
          type="range"
          min={0}
          max={effectiveDuration}
          step={0.1}
          value={Math.min(currentTime, effectiveDuration)}
          onChange={(e) => {
            const val = Number(e.target.value);
            setCurrentTime(val);
            if (audioRef.current) {
              audioRef.current.currentTime = val;
            }
          }}
          aria-label="Voice note progress"
          className="w-full h-1.5 accent-current cursor-pointer rounded-lg"
          style={{
            background: `linear-gradient(to right, currentColor ${progressPct}%, rgba(128,128,128,0.28) ${progressPct}%)`,
          }}
        />
        <div className="flex items-center justify-between text-[10px] font-mono opacity-80 mt-0.5">
          <span>{playing || currentTime > 0 ? formatDuration(currentTime) : formatDuration(effectiveDuration)}</span>
          {audioError ? <span className="text-rose-400">{audioError}</span> : <span>Voice</span>}
        </div>
      </div>

      <button
        type="button"
        onClick={cycleSpeed}
        title="Playback speed"
        className="px-1.5 py-0.5 rounded-md text-[10px] font-mono font-bold bg-black/10 hover:bg-black/20 transition-colors shrink-0"
      >
        {speed}x
      </button>

      {blobUrl && (
        <audio
          ref={audioRef}
          src={blobUrl}
          onLoadedMetadata={() => {
            if (audioRef.current && Number.isFinite(audioRef.current.duration) && audioRef.current.duration > 0) {
              setDuration(audioRef.current.duration);
            }
          }}
          onTimeUpdate={() => {
            if (audioRef.current) {
              setCurrentTime(audioRef.current.currentTime);
            }
          }}
          onEnded={() => {
            setPlaying(false);
            setCurrentTime(0);
          }}
          onPause={() => setPlaying(false)}
          className="hidden"
        />
      )}
    </div>
  );
};
