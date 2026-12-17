import React, { useEffect } from 'react';
import confetti from 'canvas-confetti';
import { PartyPopper, Sparkles, X } from 'lucide-react';
import type { BirthdayCelebrationStatus } from '../types';
import { WrappedGiftIllustration } from './FestiveDecorations';

interface BirthdayCelebrationModalProps {
  open: boolean;
  celebration: BirthdayCelebrationStatus | null;
  isPreview?: boolean;
  onClose: () => void;
}

const CONFETTI_PIECES = [
  { left: '4%', color: '#D4AF37', delay: '0s', duration: '4.2s', size: 'w-3 h-5' },
  { left: '12%', color: '#EC4899', delay: '0.6s', duration: '4.8s', size: 'w-2.5 h-4' },
  { left: '20%', color: '#3B82F6', delay: '1.2s', duration: '4.4s', size: 'w-3 h-5' },
  { left: '28%', color: '#10B981', delay: '0.3s', duration: '5.1s', size: 'w-2 h-4' },
  { left: '38%', color: '#F59E0B', delay: '1.5s', duration: '4.5s', size: 'w-3.5 h-6' },
  { left: '48%', color: '#8B5CF6', delay: '0.8s', duration: '4.9s', size: 'w-2.5 h-4' },
  { left: '58%', color: '#EF4444', delay: '0.2s', duration: '4.3s', size: 'w-3 h-5' },
  { left: '68%', color: '#D4AF37', delay: '1.7s', duration: '5.0s', size: 'w-3 h-4' },
  { left: '78%', color: '#10B981', delay: '0.9s', duration: '4.6s', size: 'w-2.5 h-5' },
  { left: '86%', color: '#EC4899', delay: '1.4s', duration: '4.7s', size: 'w-3 h-4' },
  { left: '94%', color: '#3B82F6', delay: '0.5s', duration: '5.2s', size: 'w-3.5 h-5' },
];

const BALLOONS = [
  { color: '#EC4899', highlight: '#F9A8D4', delay: '0s', size: 'w-8 h-12' },
  { color: '#D4AF37', highlight: '#FDE68A', delay: '0.6s', size: 'w-9 h-14' },
  { color: '#3B82F6', highlight: '#93C5FD', delay: '1.2s', size: 'w-8 h-12' },
  { color: '#10B981', highlight: '#86EFAC', delay: '0.4s', size: 'w-9 h-13' },
  { color: '#8B5CF6', highlight: '#C4B5FD', delay: '1.6s', size: 'w-8 h-12' },
  { color: '#EF4444', highlight: '#FCA5A5', delay: '0.8s', size: 'w-9 h-14' },
];

export const BirthdayCakeIllustration: React.FC<{ className?: string }> = ({ className = 'w-24 h-24' }) => (
  <svg viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
    {/* Cake Stand / Plate */}
    <ellipse cx="60" cy="104" rx="46" ry="7" fill="#D4AF37" />
    <ellipse cx="60" cy="102" rx="42" ry="5.5" fill="#F4D77B" />
    <path d="M54 104H66L63 112H57L54 104Z" fill="#D4AF37" />

    {/* Bottom Cake Tier */}
    <rect x="22" y="74" width="76" height="26" rx="4" fill="#FDE68A" />
    <path d="M22 84C28 88 38 88 44 84C50 88 60 88 66 84C72 88 82 88 88 84C94 88 98 86 98 84V74H22V84Z" fill="#F43F5E" />
    {/* Strawberry / Cherry Frosting Accents */}
    <circle cx="34" cy="92" r="2.5" fill="#DC2626" />
    <circle cx="60" cy="92" r="2.5" fill="#DC2626" />
    <circle cx="86" cy="92" r="2.5" fill="#DC2626" />

    {/* Middle Cake Tier */}
    <rect x="32" y="52" width="56" height="23" rx="4" fill="#FFFBEB" stroke="#D4AF37" strokeWidth="1" />
    <path d="M32 60C38 63 46 63 52 60C58 63 66 63 72 60C78 63 84 62 88 60V52H32V60Z" fill="#3B82F6" />
    <circle cx="46" cy="67" r="2" fill="#FBBF24" />
    <circle cx="60" cy="67" r="2" fill="#FBBF24" />
    <circle cx="74" cy="67" r="2" fill="#FBBF24" />

    {/* Top Cake Tier */}
    <rect x="42" y="34" width="36" height="19" rx="3" fill="#FCE7F3" stroke="#D4AF37" strokeWidth="1" />
    <path d="M42 40C46 43 52 43 56 40C60 43 66 43 70 40C74 42 78 41 78 40V34H42V40Z" fill="#10B981" />

    {/* Lit Birthday Candles */}
    {/* Left Candle */}
    <rect x="47" y="22" width="4" height="12" rx="1" fill="#3B82F6" />
    <line x1="49" y1="22" x2="49" y2="19" stroke="#1F2937" strokeWidth="1" />
    <path d="M49 12C51 15 52 17 52 19C52 20.5 50.5 21.5 49 21.5C47.5 21.5 46 20.5 46 19C46 17 47 15 49 12Z" fill="#F59E0B" className="sfis-animate-flame" />
    <circle cx="49" cy="18" r="1.5" fill="#FEF3C7" />

    {/* Center Candle */}
    <rect x="58" y="20" width="4" height="14" rx="1" fill="#EF4444" />
    <line x1="60" y1="20" x2="60" y2="17" stroke="#1F2937" strokeWidth="1" />
    <path d="M60 10C62 13 63 15 63 17C63 18.5 61.5 19.5 60 19.5C58.5 19.5 57 18.5 57 17C57 15 58 13 60 10Z" fill="#F59E0B" className="sfis-animate-flame" />
    <circle cx="60" cy="16" r="1.5" fill="#FEF3C7" />

    {/* Right Candle */}
    <rect x="69" y="22" width="4" height="12" rx="1" fill="#F59E0B" />
    <line x1="71" y1="22" x2="71" y2="19" stroke="#1F2937" strokeWidth="1" />
    <path d="M71 12C73 15 74 17 74 19C74 20.5 72.5 21.5 71 21.5C69.5 21.5 68 20.5 68 19C68 17 69 15 71 12Z" fill="#F59E0B" className="sfis-animate-flame" />
    <circle cx="71" cy="18" r="1.5" fill="#FEF3C7" />
  </svg>
);

export const BirthdayCelebrationModal: React.FC<BirthdayCelebrationModalProps> = ({
  open,
  celebration,
  isPreview = false,
  onClose,
}) => {
  useEffect(() => {
    if (!open) return;
    try {
      void confetti({
        particleCount: 90,
        spread: 80,
        origin: { y: 0.6 },
        colors: ['#D4AF37', '#EC4899', '#3B82F6', '#10B981', '#F59E0B'],
      });
      const t = setTimeout(() => {
        void confetti({
          particleCount: 60,
          angle: 60,
          spread: 60,
          origin: { x: 0 },
          colors: ['#EC4899', '#D4AF37', '#F59E0B'],
        });
        void confetti({
          particleCount: 60,
          angle: 120,
          spread: 60,
          origin: { x: 1 },
          colors: ['#3B82F6', '#10B981', '#8B5CF6'],
        });
      }, 250);
      return () => clearTimeout(t);
    } catch {
      // safe fallback
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open || !celebration) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="birthday-celebration-heading"
    >
      {/* Dynamic Multi-Color Confetti Drop Across Viewport */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        {CONFETTI_PIECES.map((piece, idx) => (
          <span
            key={idx}
            className={`absolute -top-6 rounded-xs sfis-animate-confetti ${piece.size}`}
            style={{
              left: piece.left,
              backgroundColor: piece.color,
              boxShadow: `0 0 6px ${piece.color}80`,
              ['--confetti-delay' as string]: piece.delay,
              ['--confetti-duration' as string]: piece.duration,
            }}
          />
        ))}
      </div>

      <div className="relative w-full max-w-xl rounded-3xl border-2 border-[#D4AF37] bg-[var(--bg-card)] text-[var(--text-main)] shadow-2xl overflow-hidden">
        {/* Top Celebration Canopy Ribbon */}
        <div className="relative bg-gradient-to-r from-[var(--hero-from)] via-[var(--hero-via)] to-[var(--hero-to)] px-6 pt-7 pb-8 text-white overflow-hidden shadow-md">
          {/* Background Starry Radiance */}
          <div
            className="absolute inset-0 opacity-15"
            style={{
              backgroundImage: 'radial-gradient(circle at center, #F4D77B 1px, transparent 1px)',
              backgroundSize: '20px 20px',
            }}
          />

          <button
            type="button"
            onClick={onClose}
            aria-label="Close birthday celebration"
            className="absolute top-4 right-4 p-2 rounded-xl bg-white/15 hover:bg-white/25 text-white transition-colors z-10"
          >
            <X className="w-5 h-5" />
          </button>

          {/* Animated Festive Balloons Cluster */}
          <div className="flex items-center justify-center gap-4 sm:gap-6 mb-4 relative z-5" aria-hidden="true">
            {BALLOONS.map((balloon, idx) => (
              <svg
                key={idx}
                viewBox="0 0 40 62"
                className={`${balloon.size} sfis-animate-balloon drop-shadow-xl`}
                style={{ ['--balloon-delay' as string]: balloon.delay }}
              >
                <ellipse cx="20" cy="20" rx="15" ry="18" fill={balloon.color} />
                <ellipse cx="15" cy="14" rx="4" ry="6" fill={balloon.highlight} fillOpacity="0.75" />
                <path d="M17 38L20 35L23 38L20 41Z" fill={balloon.color} />
                <path d="M20 41C18 47 22 53 19 60" stroke="#F8FAFC" strokeOpacity="0.7" strokeWidth="1.4" fill="none" />
              </svg>
            ))}
          </div>

          <div className="text-center space-y-2 relative z-5">
            <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-[#D4AF37]/30 border border-[#F4D77B]/60 text-[#F4D77B] text-xs font-bold tracking-wide shadow-sm">
              <PartyPopper className="w-4 h-4" />
              <span>{isPreview ? 'Birthday Celebration Preview' : celebration.headline}</span>
            </div>

            <h2
              id="birthday-celebration-heading"
              className="font-display text-2xl sm:text-4xl font-extrabold text-white tracking-tight drop-shadow-sm"
            >
              Happy Birthday, {celebration.recipientName}!
            </h2>

            {celebration.ageTurning && celebration.ageTurning > 0 && celebration.ageTurning < 90 && (
              <div className="inline-block px-3 py-0.5 rounded-md bg-white/15 text-xs font-bold text-[#F4D77B] tracking-wider uppercase">
                Celebrating {celebration.ageTurning} Wonderful Years 🎉
              </div>
            )}
          </div>
        </div>

        {/* Body Content with Cake & Wrapped Gifts Showcase */}
        <div className="p-6 text-center space-y-6">
          <div className="flex items-center justify-center gap-4 sm:gap-8">
            <WrappedGiftIllustration className="w-12 h-12 hidden sm:block sfis-animate-float" color="#DC2626" ribbonColor="#FBBF24" />
            <div className="p-2 rounded-2xl bg-[var(--bg-secondary)]/80 border border-[#D4AF37]/40 shadow-md">
              <BirthdayCakeIllustration className="w-24 h-24 sm:w-28 sm:h-28" />
            </div>
            <WrappedGiftIllustration className="w-12 h-12 hidden sm:block sfis-animate-float" color="#2563EB" ribbonColor="#FBBF24" />
          </div>

          <p className="text-sm sm:text-base text-[var(--text-main)] font-medium leading-relaxed max-w-md mx-auto">
            {celebration.customMessage}
          </p>

          <div className="rounded-2xl bg-[var(--bg-secondary)] border border-[var(--border-color)] px-4 py-3 text-xs text-[var(--text-secondary)] flex items-center justify-center gap-2">
            <Sparkles className="w-4 h-4 text-[#D4AF37] shrink-0" />
            <span>
              Saint Fatima International School · YEAR 10 – CLASS 10 D ({celebration.celebrationYear})
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-full py-3.5 px-6 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] font-bold text-sm transition-colors shadow-lg border border-[#D4AF37]/40"
          >
            {isPreview ? 'Close Preview' : 'Thank You! Enter Class Workspace'}
          </button>
        </div>
      </div>
    </div>
  );
};
