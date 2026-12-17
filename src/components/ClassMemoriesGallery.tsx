import React, { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion, useScroll, useTransform } from 'motion/react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { GlobalThemeMode } from '../types';
import { SeasonalSectionDivider } from './FestiveDecorations';

interface ClassMemoriesGalleryProps {
  globalTheme?: GlobalThemeMode;
}

export interface GalleryPhotoItem {
  id: number;
  url: string;
  alt: string;
  aspectClass: string;
  objectPos: string;
}

export const CLASSROOM_MEMORIES: GalleryPhotoItem[] = [
  {
    id: 1,
    url: '/assets/aistudio/WhatsApp_Image_2026-12-15_at_7.12.23_PM__1__5dd3f8be.jpeg',
    alt: 'Year 10 Class 10 D students gathered together inside the classroom',
    aspectClass: 'aspect-[4/3]',
    objectPos: 'object-[50%_30%]',
  },
  {
    id: 2,
    url: '/assets/aistudio/WhatsApp_Image_2026-12-15_at_7.12.23_PM__2__4e99a633.jpeg',
    alt: 'Class 10 D students during a blackboard session',
    aspectClass: 'aspect-[4/3]',
    objectPos: 'object-[50%_25%]',
  },
  {
    id: 3,
    url: '/assets/aistudio/WhatsApp_Image_2026-12-15_at_7.12.23_PM__3__ff72e58a.jpeg',
    alt: 'Class 10 D students presenting their class project',
    aspectClass: 'aspect-[4/3]',
    objectPos: 'object-[50%_28%]',
  },
  {
    id: 4,
    url: '/assets/aistudio/WhatsApp_Image_2026-12-15_at_7.12.23_PM_23fef2d9.jpeg',
    alt: 'Class 10 D classmates smiling together in class',
    aspectClass: 'aspect-[3/4]',
    objectPos: 'object-[50%_20%]',
  },
  {
    id: 5,
    url: '/assets/aistudio/WhatsApp_Image_2026-12-15_at_7.12.24_PM__1__167910e5.jpeg',
    alt: 'Class 10 D students working in the science laboratory',
    aspectClass: 'aspect-[4/3]',
    objectPos: 'object-[50%_25%]',
  },
  {
    id: 6,
    url: '/assets/aistudio/WhatsApp_Image_2026-12-15_at_7.12.24_PM__2__45975d8b.jpeg',
    alt: 'Class 10 D friends sharing a candid moment between lessons',
    aspectClass: 'aspect-[3/4]',
    objectPos: 'object-[50%_20%]',
  },
  {
    id: 7,
    url: '/assets/aistudio/WhatsApp_Image_2026-12-15_at_7.12.24_PM__3__ca5243a5.jpeg',
    alt: 'Class 10 D students in laboratory coats after a chemistry practical',
    aspectClass: 'aspect-[16/10]',
    objectPos: 'object-[50%_25%]',
  },
];

const EASE_CURVE: [number, number, number, number] = [0.16, 1, 0.3, 1];

interface PhotoTileProps {
  photo: GalleryPhotoItem;
  index: number;
  onOpen: (idx: number) => void;
  frameRingClass: string;
  priority?: boolean;
  className?: string;
}

const CleanPhotoFrame: React.FC<PhotoTileProps> = ({
  photo,
  index,
  onOpen,
  frameRingClass,
  priority = false,
  className = '',
}) => {
  const prefersReducedMotion = useReducedMotion();

  return (
    <motion.button
      type="button"
      onClick={() => onOpen(index)}
      initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 28, scale: 0.97 }}
      whileInView={{ opacity: 1, y: 0, scale: 1 }}
      viewport={{ once: true, amount: 0.15 }}
      transition={{ duration: 0.85, ease: EASE_CURVE }}
      aria-label={`View classroom photograph: ${photo.alt}`}
      className={`group block w-full text-left rounded-2xl overflow-hidden bg-[var(--bg-card)] shadow-[0_18px_46px_-18px_rgba(15,23,42,0.18)] dark:shadow-[0_24px_56px_-18px_rgba(0,0,0,0.6)] ring-1 ${frameRingClass} transition-shadow duration-500 hover:shadow-[0_28px_64px_-18px_rgba(15,23,42,0.28)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37] ${className}`}
    >
      <div className={`w-full ${photo.aspectClass} overflow-hidden bg-[var(--bg-secondary)]/40`}>
        <img
          src={photo.url}
          alt={photo.alt}
          loading={priority ? 'eager' : 'lazy'}
          referrerPolicy="no-referrer"
          className={`w-full h-full object-cover ${photo.objectPos} transition-transform duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-[1.03]`}
        />
      </div>
    </motion.button>
  );
};

export const ClassMemoriesGallery: React.FC<ClassMemoriesGalleryProps> = ({ globalTheme = 'classic' }) => {
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const prefersReducedMotion = useReducedMotion();

  const chapterOneRef = useRef<HTMLDivElement | null>(null);
  const chapterTwoRef = useRef<HTMLDivElement | null>(null);
  const chapterThreeRef = useRef<HTMLDivElement | null>(null);

  const { scrollYProgress: c1Progress } = useScroll({
    target: chapterOneRef,
    offset: ['start end', 'end start'],
  });
  const { scrollYProgress: c2Progress } = useScroll({
    target: chapterTwoRef,
    offset: ['start end', 'end start'],
  });
  const { scrollYProgress: c3Progress } = useScroll({
    target: chapterThreeRef,
    offset: ['start end', 'end start'],
  });

  // Gentle scroll-linked compositor transforms (respecting reduced motion)
  const marqueeX = useTransform(c1Progress, [0, 1], prefersReducedMotion ? [0, 0] : [40, -60]);
  const c1RightY = useTransform(c1Progress, [0, 1], prefersReducedMotion ? [0, 0] : [26, -26]);
  const c2HeadingY = useTransform(c2Progress, [0, 1], prefersReducedMotion ? [0, 0] : [20, -18]);
  const c2StaggerY = useTransform(c2Progress, [0, 1], prefersReducedMotion ? [0, 0] : [32, -24]);
  const c3LeftY = useTransform(c3Progress, [0, 1], prefersReducedMotion ? [0, 0] : [18, -18]);

  useEffect(() => {
    if (lightboxIndex === null) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxIndex(null);
      } else if (e.key === 'ArrowRight') {
        setLightboxIndex((prev) =>
          prev !== null ? (prev + 1) % CLASSROOM_MEMORIES.length : null
        );
      } else if (e.key === 'ArrowLeft') {
        setLightboxIndex((prev) =>
          prev !== null ? (prev - 1 + CLASSROOM_MEMORIES.length) % CLASSROOM_MEMORIES.length : null
        );
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [lightboxIndex]);

  const frameRingClass =
    globalTheme === 'christmas'
      ? 'ring-[#15803D]/25 dark:ring-[#F4D77B]/20'
      : globalTheme === 'ramadan'
        ? 'ring-[#D4AF37]/30 dark:ring-[#F4D77B]/25'
        : globalTheme === 'birthday'
          ? 'ring-pink-400/25 dark:ring-amber-300/20'
          : 'ring-black/8 dark:ring-[#D4AF37]/20';

  const bandSurfaceClass =
    globalTheme === 'christmas'
      ? 'bg-[var(--bg-secondary)]/55 dark:bg-[#10251C]/70 border-y border-[#15803D]/15 dark:border-[#D4AF37]/20'
      : globalTheme === 'ramadan'
        ? 'bg-[var(--bg-secondary)]/60 dark:bg-[#101C36]/75 border-y border-[#D4AF37]/25'
        : globalTheme === 'birthday'
          ? 'bg-[var(--bg-secondary)]/50 dark:bg-[#1B1330]/75 border-y border-pink-400/20'
          : 'bg-[var(--bg-secondary)]/50 dark:bg-[var(--bg-card)]/60 border-y border-[var(--border-color)]/60';

  const accentRuleColor =
    globalTheme === 'christmas'
      ? 'via-[#B91C1C]/45'
      : globalTheme === 'ramadan'
        ? 'via-[#D4AF37]/60'
        : globalTheme === 'birthday'
          ? 'via-pink-500/45'
          : 'via-[#D4AF37]/55';

  const activeLightboxPhoto = lightboxIndex !== null ? CLASSROOM_MEMORIES[lightboxIndex] : null;

  return (
    <section id="class-memories" className="relative pt-14 sm:pt-20 pb-8 scroll-mt-20 overflow-x-clip">
      {/* Editorial Section Intro */}
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 mb-10 sm:mb-14">
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 border-b border-[var(--border-color)]/70 pb-6">
          <div className="space-y-2">
            <div className="text-xs font-mono tracking-[0.18em] text-[var(--text-secondary)]">
              YEAR 10 — CLASS 10 D · SAINT FATIMA INTERNATIONAL SCHOOL
            </div>
            <h2
              className="font-display font-bold tracking-tight text-[var(--text-heading)] leading-[1.06]"
              style={{ fontSize: 'clamp(1.85rem, 4.2vw, 3.15rem)' }}
            >
              Our Class <span className="editorial-outline-text">Memories.</span>
            </h2>
          </div>
          <p className="text-sm text-[var(--text-secondary)] max-w-md leading-relaxed">
            Real moments from Class 10 D across lessons, presentations, and laboratory work throughout our IGCSE journey.
          </p>
        </div>
        <SeasonalSectionDivider activeTheme={globalTheme} className="mt-4" />
      </div>

      {/* Chapter 1: Connected Classroom Story (Photos 1, 4, 2) */}
      <div ref={chapterOneRef} className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10 sm:space-y-14 pb-16 sm:pb-24">
        {/* Scroll-linked kinetic typographic ribbon */}
        <div className="overflow-hidden py-1" aria-hidden="true">
          <motion.div
            style={{ x: marqueeX }}
            className="flex items-center gap-6 whitespace-nowrap text-xs font-mono tracking-[0.22em] text-[var(--text-secondary)]/70"
          >
            <span>SAINT FATIMA INTERNATIONAL SCHOOL</span>
            <span>·</span>
            <span>YEAR 10 CLASS 10 D</span>
            <span>·</span>
            <span>IGCSE MAY/JUNE 2027</span>
            <span>·</span>
            <span>EGYPT</span>
            <span>·</span>
            <span>SAINT FATIMA INTERNATIONAL SCHOOL</span>
          </motion.div>
        </div>

        {/* Paired Composition 1: Balanced 4:3 Group Moment + 3:4 Candid Portrait */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-6 sm:gap-8 lg:gap-12 items-center">
          <div className="md:col-span-7">
            <CleanPhotoFrame
              photo={CLASSROOM_MEMORIES[0]}
              index={0}
              onOpen={setLightboxIndex}
              frameRingClass={frameRingClass}
              priority
            />
          </div>

          <motion.div style={{ y: c1RightY }} className="md:col-span-5 max-w-sm mx-auto w-full">
            <CleanPhotoFrame
              photo={CLASSROOM_MEMORIES[3]}
              index={3}
              onOpen={setLightboxIndex}
              frameRingClass={frameRingClass}
            />
          </motion.div>
        </div>

        {/* Flowing Offset Story Row: Editorial Narrative alongside Photo 2 */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-6 sm:gap-10 items-center pt-2">
          <div className="md:col-span-5 order-2 md:order-1 space-y-3 md:pr-4">
            <div className={`h-px w-16 bg-gradient-to-r from-[#D4AF37] ${accentRuleColor} to-transparent`} />
            <h3
              className="font-display font-bold tracking-tight text-[var(--text-heading)] leading-snug"
              style={{ fontSize: 'clamp(1.35rem, 2.6vw, 2rem)' }}
            >
              Shared desks, solved equations, and mornings that built a cohort.
            </h3>
            <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
              Every session inside Class 10 D moves seamlessly from board derivations and group discussions to moments captured right in the room.
            </p>
          </div>
          <div className="md:col-span-7 order-1 md:order-2">
            <CleanPhotoFrame
              photo={CLASSROOM_MEMORIES[1]}
              index={1}
              onOpen={setLightboxIndex}
              frameRingClass={frameRingClass}
            />
          </div>
        </div>
      </div>

      {/* Chapter 2: Tonal Band — Projects & Laboratory Discovery (Photos 3 & 5) */}
      <div ref={chapterTwoRef} className={`py-14 sm:py-22 ${bandSurfaceClass} transition-colors duration-300`}>
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10 sm:space-y-14">
          <motion.div
            style={{ y: c2HeadingY }}
            className="flex flex-col md:flex-row md:items-end justify-between gap-4"
          >
            <div className="space-y-2 max-w-xl">
              <div className="text-xs font-mono tracking-[0.18em] text-[var(--text-link)]">
                PRACTICALS · COLLABORATION · DISCOVERY
              </div>
              <h3
                className="font-display font-bold tracking-tight text-[var(--text-heading)] leading-[1.1]"
                style={{ fontSize: 'clamp(1.5rem, 3.2vw, 2.5rem)' }}
              >
                From class exhibitions to laboratory benches.
              </h3>
            </div>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)] max-w-xs leading-relaxed">
              Click any photograph to open the full-resolution gallery viewer.
            </p>
          </motion.div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 sm:gap-8 lg:gap-12 items-start">
            <div>
              <CleanPhotoFrame
                photo={CLASSROOM_MEMORIES[2]}
                index={2}
                onOpen={setLightboxIndex}
                frameRingClass={frameRingClass}
              />
            </div>

            <motion.div style={{ y: c2StaggerY }} className="md:mt-8">
              <CleanPhotoFrame
                photo={CLASSROOM_MEMORIES[4]}
                index={4}
                onOpen={setLightboxIndex}
                frameRingClass={frameRingClass}
              />
            </motion.div>
          </div>
        </div>
      </div>

      {/* Chapter 3: Closing Connected Pair (Photos 6 & 7) */}
      <div ref={chapterThreeRef} className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-22 space-y-10">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-6 sm:gap-8 lg:gap-12 items-center">
          <motion.div style={{ y: c3LeftY }} className="md:col-span-5 max-w-sm mx-auto w-full">
            <CleanPhotoFrame
              photo={CLASSROOM_MEMORIES[5]}
              index={5}
              onOpen={setLightboxIndex}
              frameRingClass={frameRingClass}
            />
          </motion.div>

          <div className="md:col-span-7 space-y-6">
            <CleanPhotoFrame
              photo={CLASSROOM_MEMORIES[6]}
              index={6}
              onOpen={setLightboxIndex}
              frameRingClass={frameRingClass}
            />
            <div className="flex items-center justify-between text-xs font-mono tracking-[0.14em] text-[var(--text-secondary)] pt-1">
              <span>YEAR 10 — CLASS 10 D</span>
              <span>7 ORIGINAL PHOTOGRAPHS</span>
            </div>
          </div>
        </div>
      </div>

      {/* Clean Full-Size Lightbox Viewer (Zero Text Overlays on Photos) */}
      {activeLightboxPhoto && lightboxIndex !== null && (
        <div
          className="fixed inset-0 z-50 bg-black/92 backdrop-blur-xl flex flex-col justify-between p-3 sm:p-6"
          onClick={() => setLightboxIndex(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Full size photograph viewer"
        >
          {/* Minimal Top Controls */}
          <div className="flex items-center justify-between text-white/80 max-w-6xl w-full mx-auto">
            <span className="text-xs font-mono tabular-nums tracking-wider">
              {lightboxIndex + 1} / {CLASSROOM_MEMORIES.length}
            </span>
            <button
              type="button"
              onClick={() => setLightboxIndex(null)}
              className="p-2.5 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/15 transition-colors"
              aria-label="Close photograph viewer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Unobstructed Main Image Stage */}
          <div
            className="relative flex-1 flex items-center justify-center my-3 max-w-5xl w-full mx-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() =>
                setLightboxIndex((prev) =>
                  prev !== null ? (prev - 1 + CLASSROOM_MEMORIES.length) % CLASSROOM_MEMORIES.length : 0
                )
              }
              className="absolute left-1 sm:-left-4 z-20 p-3 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-black/65 hover:bg-black/90 text-white border border-white/20 transition-transform hover:scale-105"
              aria-label="Previous photograph"
            >
              <ChevronLeft className="w-5 h-5 sm:w-6 sm:h-6" />
            </button>

            <div className="rounded-2xl overflow-hidden bg-black shadow-2xl border border-white/15 max-h-[72vh] flex items-center justify-center">
              <img
                src={activeLightboxPhoto.url}
                alt={activeLightboxPhoto.alt}
                referrerPolicy="no-referrer"
                className="max-h-[72vh] max-w-full object-contain"
              />
            </div>

            <button
              type="button"
              onClick={() =>
                setLightboxIndex((prev) =>
                  prev !== null ? (prev + 1) % CLASSROOM_MEMORIES.length : 0
                )
              }
              className="absolute right-1 sm:-right-4 z-20 p-3 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-black/65 hover:bg-black/90 text-white border border-white/20 transition-transform hover:scale-105"
              aria-label="Next photograph"
            >
              <ChevronRight className="w-5 h-5 sm:w-6 sm:h-6" />
            </button>
          </div>

          {/* Interactive Filmstrip Thumbnails */}
          <div
            className="flex items-center justify-center gap-2 overflow-x-auto no-scrollbar py-1 max-w-3xl w-full mx-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {CLASSROOM_MEMORIES.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setLightboxIndex(idx)}
                aria-label={`Select photograph ${idx + 1}`}
                className={`w-12 h-12 sm:w-14 sm:h-14 rounded-lg overflow-hidden shrink-0 border-2 transition-all ${
                  idx === lightboxIndex
                    ? 'border-[#D4AF37] scale-105 opacity-100'
                    : 'border-white/20 opacity-55 hover:opacity-90'
                }`}
              >
                <img
                  src={item.url}
                  alt=""
                  aria-hidden="true"
                  className="w-full h-full object-cover object-center"
                />
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};
