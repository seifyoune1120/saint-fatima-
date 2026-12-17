import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { SchoolCrest } from './SchoolLogo';
import type { GlobalThemeMode } from '../types';

interface AppleIntroSequenceProps {
  active: boolean;
  globalTheme?: GlobalThemeMode;
  onComplete: () => void;
}

type IntroStage = 'opening' | 'typography' | 'photographs' | 'finale' | 'exiting';

const EASE_APPLE: [number, number, number, number] = [0.16, 1, 0.3, 1];

const SCHOOL_WORDS = ['SAINT', 'FATIMA', 'INTERNATIONAL', 'SCHOOL'];

const INTRO_PHOTOS = {
  featured: '/assets/aistudio/WhatsApp_Image_2026-12-15_at_7.12.23_PM__1__5dd3f8be.jpeg',
  left: '/assets/aistudio/WhatsApp_Image_2026-12-15_at_7.12.23_PM__2__4e99a633.jpeg',
  right: '/assets/aistudio/WhatsApp_Image_2026-12-15_at_7.12.24_PM__1__167910e5.jpeg',
  accent: '/assets/aistudio/WhatsApp_Image_2026-12-15_at_7.12.24_PM__3__ca5243a5.jpeg',
};

const STAGE_LABELS: Record<IntroStage, string> = {
  opening: '01 · SCHOOL IDENTITY',
  typography: '02 · YEAR 10 — CLASS 10 D',
  photographs: '03 · CLASS MEMORIES',
  finale: '04 · ENTERING PORTAL',
  exiting: '04 · ENTERING PORTAL',
};

export const AppleIntroSequence: React.FC<AppleIntroSequenceProps> = ({
  active,
  globalTheme = 'classic',
  onComplete,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [stage, setStage] = useState<IntroStage>('opening');
  const completedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const finishOnce = useCallback(() => {
    if (completedRef.current) return;
    completedRef.current = true;
    onCompleteRef.current();
  }, []);

  useEffect(() => {
    if (!active) {
      completedRef.current = false;
      return;
    }

    completedRef.current = false;
    setStage('opening');

    // Preload original classroom photographs immediately so Stage 3 appears seamlessly at 6s
    Object.values(INTRO_PHOTOS).forEach((src) => {
      const img = new Image();
      img.src = src;
    });

    if (prefersReducedMotion) {
      const quickTimer = window.setTimeout(() => {
        finishOnce();
      }, 250);
      return () => window.clearTimeout(quickTimer);
    }

    // Stage 2 (3–6s): Animated YEAR 10 – CLASS 10 D display typography
    const typographyTimer = window.setTimeout(() => {
      setStage('typography');
    }, 3000);

    // Stage 3 (6–9s): Original classroom photographs showcase
    const photographsTimer = window.setTimeout(() => {
      setStage('photographs');
    }, 6000);

    // Stage 4 (9–12s): Final closing lockup before dissolving cleanly to homepage
    const finaleTimer = window.setTimeout(() => {
      setStage('finale');
    }, 9000);

    // Aperture dissolve out at 11.25s -> complete at 12.0s
    const exitTimer = window.setTimeout(() => {
      setStage('exiting');
    }, 11250);

    const doneTimer = window.setTimeout(() => {
      finishOnce();
    }, 12000);

    // Safety guarantee if browser tab throttles timers
    const failsafeTimer = window.setTimeout(() => {
      finishOnce();
    }, 12600);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        finishOnce();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.clearTimeout(typographyTimer);
      window.clearTimeout(photographsTimer);
      window.clearTimeout(finaleTimer);
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
      window.clearTimeout(failsafeTimer);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [active, prefersReducedMotion, finishOnce]);

  const stageBg =
    globalTheme === 'christmas'
      ? '#09140F'
      : globalTheme === 'ramadan'
        ? '#081312'
        : globalTheme === 'birthday'
          ? '#120C1C'
          : '#0A0D12';

  const ambientGlow =
    globalTheme === 'christmas'
      ? 'rgba(212, 175, 55, 0.17)'
      : globalTheme === 'ramadan'
        ? 'rgba(244, 215, 123, 0.18)'
        : globalTheme === 'birthday'
          ? 'rgba(244, 114, 182, 0.16)'
          : 'rgba(212, 175, 55, 0.17)';

  return (
    <AnimatePresence>
      {active && (
        <motion.div
          key="apple-intro-stage"
          role="dialog"
          aria-modal="true"
          aria-label="Saint Fatima International School Class 10 D Introduction"
          initial={{ opacity: 1 }}
          animate={{
            opacity: stage === 'exiting' ? 0 : 1,
            scale: stage === 'exiting' ? 1.02 : 1,
          }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.75, ease: EASE_APPLE }}
          className="fixed inset-0 z-[90] overflow-hidden select-none flex flex-col justify-between px-5 py-6 sm:px-10 sm:py-8"
          style={{ backgroundColor: stageBg }}
        >
          {/* Ambient Aperture Light */}
          <motion.div
            className="pointer-events-none absolute inset-0"
            initial={{ opacity: 0.35, scale: 0.9 }}
            animate={{ opacity: 1, scale: stage === 'finale' || stage === 'exiting' ? 1.12 : 1 }}
            transition={{ duration: 3, ease: EASE_APPLE }}
            style={{
              background: `radial-gradient(ellipse 68% 55% at 50% 46%, ${ambientGlow}, transparent 72%)`,
            }}
          />

          {/* Top Minimal Hairline Header */}
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.7, delay: 0.15, ease: EASE_APPLE }}
            className="relative z-10 flex items-center justify-between text-[11px] font-mono tracking-[0.22em] text-white/65"
          >
            <span className="truncate">SAINT FATIMA INTERNATIONAL SCHOOL</span>
            <span className="hidden sm:inline tabular-nums shrink-0">EGYPT · IGCSE 2027</span>
          </motion.div>

          {/* Center 4-Stage Choreographed Canvas */}
          <div className="relative z-10 flex-1 flex flex-col items-center justify-center max-w-5xl w-full mx-auto text-center py-4">
            <AnimatePresence mode="wait">
              {/* STAGE 1 (0–3s): Elegant Opening & School Identity Reveal */}
              {stage === 'opening' && (
                <motion.div
                  key="intro-stage-opening"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, y: -18, scale: 0.98 }}
                  transition={{ duration: 0.55, ease: EASE_APPLE }}
                  className="flex flex-col items-center space-y-6 sm:space-y-7 w-full max-w-2xl"
                >
                  <motion.div
                    initial={{ opacity: 0, scale: 0.78, y: 12 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    transition={{ duration: 1.0, delay: 0.15, ease: EASE_APPLE }}
                    className="p-3 rounded-2xl border border-[#D4AF37]/30 bg-white/[0.03] shadow-[0_20px_60px_-15px_rgba(212,175,55,0.22)]"
                  >
                    <SchoolCrest size="lg" />
                  </motion.div>

                  <div className="flex flex-wrap items-center justify-center gap-x-2.5 sm:gap-x-3.5 gap-y-1.5 text-sm sm:text-base md:text-lg font-mono tracking-[0.24em] text-[#F3D37A]">
                    {SCHOOL_WORDS.map((word, idx) => (
                      <motion.span
                        key={word}
                        initial={{ opacity: 0, y: 16 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{
                          duration: 0.75,
                          delay: 0.45 + idx * 0.18,
                          ease: EASE_APPLE,
                        }}
                      >
                        {word}
                      </motion.span>
                    ))}
                  </div>

                  <motion.div
                    initial={{ scaleX: 0, opacity: 0 }}
                    animate={{ scaleX: 1, opacity: 1 }}
                    transition={{ duration: 1.1, delay: 1.1, ease: EASE_APPLE }}
                    className="h-px w-48 sm:w-72 mx-auto bg-gradient-to-r from-transparent via-[#D4AF37]/80 to-transparent origin-center"
                  />

                  <motion.p
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 0.85, y: 0 }}
                    transition={{ duration: 0.85, delay: 1.45, ease: EASE_APPLE }}
                    className="font-mono text-[11px] sm:text-xs tracking-[0.26em] text-white/75 uppercase"
                  >
                    OFFICIAL ACADEMIC ARCHIVE · EGYPT
                  </motion.p>
                </motion.div>
              )}

              {/* STAGE 2 (3–6s): Animated YEAR 10 – CLASS 10 D Typography */}
              {stage === 'typography' && (
                <motion.div
                  key="intro-stage-typography"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, y: -18, scale: 1.02 }}
                  transition={{ duration: 0.55, ease: EASE_APPLE }}
                  className="space-y-6 sm:space-y-7 w-full"
                >
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.7, delay: 0.1, ease: EASE_APPLE }}
                    className="font-mono text-[11px] sm:text-xs tracking-[0.3em] text-[#F3D37A]/90 uppercase"
                  >
                    COHORT EDITION · CLASS OF 2027
                  </motion.div>

                  <div className="overflow-hidden py-1">
                    <motion.h1
                      initial={{ opacity: 0, y: 40, scale: 0.94 }}
                      animate={{ opacity: 1, y: 0, scale: 1.02 }}
                      transition={{
                        opacity: { duration: 0.85, delay: 0.25, ease: EASE_APPLE },
                        y: { duration: 0.95, delay: 0.25, ease: EASE_APPLE },
                        scale: { duration: 2.75, delay: 0.25, ease: 'easeOut' },
                      }}
                      className="font-display font-bold tracking-tight text-white leading-[1.03]"
                      style={{ fontSize: 'clamp(2.35rem, 7vw, 5.25rem)' }}
                    >
                      <span>YEAR 10</span>
                      <span className="mx-3 sm:mx-5 text-[#D4AF37] font-light">—</span>
                      <span
                        style={{
                          color: 'transparent',
                          WebkitTextStroke: '1.75px #F4D77B',
                        }}
                      >
                        CLASS 10 D
                      </span>
                    </motion.h1>
                  </div>

                  <motion.div
                    initial={{ scaleX: 0, opacity: 0 }}
                    animate={{ scaleX: 1, opacity: 1 }}
                    transition={{ duration: 0.95, delay: 0.7, ease: EASE_APPLE }}
                    className="h-px w-52 sm:w-80 mx-auto bg-gradient-to-r from-transparent via-[#D4AF37]/85 to-transparent origin-center"
                  />

                  <motion.p
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 0.9, y: 0 }}
                    transition={{ duration: 0.85, delay: 0.95, ease: EASE_APPLE }}
                    className="font-mono text-xs sm:text-sm tracking-[0.24em] text-white/85 tabular-nums"
                  >
                    IGCSE MAY/JUNE 2027 · SAINT FATIMA INTERNATIONAL SCHOOL
                  </motion.p>
                </motion.div>
              )}

              {/* STAGE 3 (6–9s): Original Class Photographs Showcase */}
              {stage === 'photographs' && (
                <motion.div
                  key="intro-stage-photographs"
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, y: -16, scale: 0.98 }}
                  transition={{ duration: 0.6, ease: EASE_APPLE }}
                  className="relative w-full max-w-4xl mx-auto flex flex-col items-center space-y-4 sm:space-y-5"
                >
                  {/* Clean eyebrow ABOVE the photographs (never overlaid on faces) */}
                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.65, delay: 0.1, ease: EASE_APPLE }}
                    className="font-mono text-[11px] sm:text-xs tracking-[0.26em] text-[#F3D37A] uppercase"
                  >
                    OUR CLASS MEMORIES · ORIGINAL CLASSROOM ARCHIVE
                  </motion.div>

                  {/* Center Showcase Composition with Companion Real Photos */}
                  <div className="relative w-full flex items-center justify-center">
                    {/* Left Companion Archival Frame (Desktop/Tablet) */}
                    <motion.div
                      initial={{ opacity: 0, x: -36, y: 18, rotate: -7, scale: 0.88 }}
                      animate={{ opacity: 0.88, x: 0, y: 0, rotate: -5, scale: 1 }}
                      transition={{ duration: 1.0, delay: 0.35, ease: EASE_APPLE }}
                      className="hidden md:block w-40 lg:w-48 aspect-[4/3] rounded-xl overflow-hidden shadow-2xl border border-white/20 bg-black -mr-8 z-0"
                    >
                      <img
                        src={INTRO_PHOTOS.left}
                        alt="Class 10 D students together"
                        className="w-full h-full object-cover object-center"
                      />
                    </motion.div>

                    {/* Primary Featured Classroom Group Photograph (Unobstructed) */}
                    <motion.div
                      initial={{ opacity: 0, y: 18, scale: 0.94 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={{ duration: 0.9, delay: 0.15, ease: EASE_APPLE }}
                      className="relative z-10 w-full max-w-md sm:max-w-lg aspect-[4/3] rounded-2xl overflow-hidden shadow-[0_32px_90px_-20px_rgba(0,0,0,0.85)] border border-[#D4AF37]/35 bg-black"
                    >
                      <motion.img
                        src={INTRO_PHOTOS.featured}
                        alt="Year 10 Class 10 D cohort classroom group photograph"
                        initial={{ scale: 1.08 }}
                        animate={{ scale: 1 }}
                        transition={{ duration: 2.8, ease: 'easeOut' }}
                        className="w-full h-full object-cover object-center"
                      />
                    </motion.div>

                    {/* Right Companion Archival Frame (Desktop/Tablet) */}
                    <motion.div
                      initial={{ opacity: 0, x: 36, y: -14, rotate: 7, scale: 0.88 }}
                      animate={{ opacity: 0.88, x: 0, y: 0, rotate: 5, scale: 1 }}
                      transition={{ duration: 1.0, delay: 0.5, ease: EASE_APPLE }}
                      className="hidden md:block w-40 lg:w-48 aspect-[4/3] rounded-xl overflow-hidden shadow-2xl border border-white/20 bg-black -ml-8 z-0"
                    >
                      <img
                        src={INTRO_PHOTOS.right}
                        alt="Class 10 D classroom memory"
                        className="w-full h-full object-cover object-center"
                      />
                    </motion.div>
                  </div>

                  {/* Mobile Companion Strip (visible below md so all viewports see multiple original photos) */}
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.75, delay: 0.45, ease: EASE_APPLE }}
                    className="flex md:hidden items-center justify-center gap-2.5 w-full max-w-xs"
                  >
                    {[INTRO_PHOTOS.left, INTRO_PHOTOS.right, INTRO_PHOTOS.accent].map((src, idx) => (
                      <div
                        key={src}
                        className="flex-1 aspect-[4/3] rounded-lg overflow-hidden border border-white/20 shadow-lg bg-black"
                      >
                        <img
                          src={src}
                          alt={`Class 10 D classroom moment ${idx + 2}`}
                          className="w-full h-full object-cover object-center"
                        />
                      </div>
                    ))}
                  </motion.div>

                  {/* Caption settled cleanly BELOW photographs */}
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.7, delay: 0.4, ease: EASE_APPLE }}
                    className="text-center space-y-1"
                  >
                    <div className="font-display text-lg sm:text-xl font-bold tracking-tight text-white">
                      YEAR 10 — CLASS 10 D
                    </div>
                    <div className="font-mono text-[10px] sm:text-[11px] tracking-[0.2em] text-white/70">
                      MEMORIES CAPTURED TOGETHER · SAINT FATIMA INTERNATIONAL SCHOOL
                    </div>
                  </motion.div>
                </motion.div>
              )}

              {/* STAGE 4 (9–12s): Smooth Closing Transition into Homepage */}
              {(stage === 'finale' || stage === 'exiting') && (
                <motion.div
                  key="intro-stage-finale"
                  initial={{ opacity: 0, scale: 0.96, y: 12 }}
                  animate={{ opacity: 1, scale: 1.02, y: 0 }}
                  transition={{ duration: 1.8, ease: EASE_APPLE }}
                  className="flex flex-col items-center space-y-5 max-w-2xl mx-auto"
                >
                  <motion.div
                    initial={{ opacity: 0, scale: 0.88 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ duration: 0.9, ease: EASE_APPLE }}
                  >
                    <SchoolCrest size="md" />
                  </motion.div>

                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.85, delay: 0.2, ease: EASE_APPLE }}
                    className="font-mono text-xs tracking-[0.26em] text-[#F3D37A] uppercase"
                  >
                    ENTERING CLASSROOM PORTAL
                  </motion.div>

                  <motion.h2
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.9, delay: 0.35, ease: EASE_APPLE }}
                    className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-white leading-tight"
                  >
                    YEAR 10 — CLASS 10 D
                  </motion.h2>

                  <motion.div
                    initial={{ scaleX: 0, opacity: 0 }}
                    animate={{ scaleX: 1, opacity: 1 }}
                    transition={{ duration: 1.1, delay: 0.55, ease: EASE_APPLE }}
                    className="h-px w-44 sm:w-64 mx-auto bg-gradient-to-r from-transparent via-[#D4AF37]/80 to-transparent origin-center"
                  />

                  <motion.p
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 0.82, y: 0 }}
                    transition={{ duration: 0.8, delay: 0.7, ease: EASE_APPLE }}
                    className="font-mono text-[11px] sm:text-xs tracking-[0.22em] text-white/75"
                  >
                    SAINT FATIMA INTERNATIONAL SCHOOL · IGCSE MAY/JUNE 2027
                  </motion.p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Bottom 12-Second Timeline Progress Bar + Accessible Skip Intro Button */}
          <div className="relative z-20 flex items-center justify-between gap-4 max-w-6xl w-full mx-auto">
            <div className="flex-1 max-w-xs space-y-1.5 min-w-0">
              <div className="h-[2px] w-full bg-white/15 rounded-full overflow-hidden">
                <motion.div
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: 11.8, ease: 'linear' }}
                  className="h-full bg-gradient-to-r from-[#D4AF37] to-[#F3D37A] origin-left"
                />
              </div>
              <div className="text-[10px] font-mono tracking-[0.18em] text-white/55 truncate">
                {STAGE_LABELS[stage]}
              </div>
            </div>

            <button
              type="button"
              onClick={finishOnce}
              aria-label="Skip intro animation and go directly to homepage"
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl border border-white/30 bg-white/15 hover:bg-white/25 text-white text-xs sm:text-sm font-semibold backdrop-blur-md shadow-lg transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
            >
              <span>Skip Intro →</span>
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
