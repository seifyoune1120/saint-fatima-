import React from 'react';

interface SchoolCrestProps {
  size?: 'sm' | 'md' | 'lg';
}

export const SchoolCrest: React.FC<SchoolCrestProps> = ({ size = 'md' }) => {
  const dims =
    size === 'sm' ? 'w-9 h-9' : size === 'lg' ? 'w-16 h-16' : 'w-11 h-11';
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`${dims} shrink-0`}
      aria-label="Saint Fatima International School Year 10 Class 10 D Crest"
    >
      {/* Outer Navy Shield with Gold Trim */}
      <path
        d="M32 3.5L56.5 12.2V31.5C56.5 46.5 45.9 57.3 32 60.5C18.1 57.3 7.5 46.5 7.5 31.5V12.2L32 3.5Z"
        fill="#0B1B3A"
        stroke="#D4AF37"
        strokeWidth="2.4"
      />
      <path
        d="M32 8.5L51.8 15.6V31.5C51.8 43.5 43.1 52.4 32 55.3C20.9 52.4 12.2 43.5 12.2 31.5V15.6L32 8.5Z"
        stroke="#F3D37A"
        strokeOpacity="0.45"
        strokeWidth="1.2"
      />
      {/* Open Book Academic Base in Gold */}
      <path
        d="M19 41C23 39 27.5 39 32 41.5C36.5 39 41 39 45 41V46C41 44 36.5 44 32 46.5C27.5 44 23 44 19 46V41Z"
        fill="#D4AF37"
      />
      {/* Class 10 D Monogram */}
      <text
        x="32"
        y="33.5"
        textAnchor="middle"
        fill="#FFFFFF"
        fontSize="13.5"
        fontWeight="700"
        fontFamily="Plus Jakarta Sans, system-ui, sans-serif"
        letterSpacing="0.6"
      >
        10D
      </text>
      {/* Sovereign Star in Warm Gold */}
      <path
        d="M32 12.5L33.3 15.8L36.8 16.1L34.1 18.4L34.9 21.8L32 20L29.1 21.8L29.9 18.4L27.2 16.1L30.7 15.8L32 12.5Z"
        fill="#F3D37A"
      />
    </svg>
  );
};

interface SchoolIdentityProps {
  variant?: 'sidebar' | 'topbar' | 'hero';
}

export const SchoolIdentity: React.FC<SchoolIdentityProps> = ({ variant = 'sidebar' }) => {
  if (variant === 'hero') {
    return (
      <div className="flex items-start gap-4">
        <SchoolCrest size="lg" />
        <div className="min-w-0">
          <div className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white leading-none">
            YEAR 10
          </div>
          <div className="font-display text-lg sm:text-xl font-semibold text-[#F3D37A] tracking-wide mt-1">
            CLASS 10 D
          </div>
          <div className="text-xs sm:text-sm font-semibold text-white/95 tracking-wider mt-2">
            SAINT FATIMA INTERNATIONAL SCHOOL
          </div>
          <div className="text-xs font-medium text-[#E5C158] tracking-wider mt-0.5">
            IGCSE MAY/JUNE 2027 · EGYPT
          </div>
        </div>
      </div>
    );
  }

  if (variant === 'topbar') {
    return (
      <div className="flex items-center gap-2 sm:gap-3 min-w-0 max-w-full">
        <SchoolCrest size="sm" />
        <div className="min-w-0 leading-tight overflow-hidden">
          <div className="flex items-baseline gap-1.5 sm:gap-2.5 min-w-0">
            <span className="font-display text-xs sm:text-sm font-bold tracking-tight text-[var(--text-heading)] whitespace-nowrap shrink-0">
              YEAR 10
            </span>
            <span className="text-[11px] sm:text-xs font-semibold text-[var(--text-link)] whitespace-nowrap truncate">
              CLASS 10 D
            </span>
          </div>
          <div className="text-[10px] sm:text-[11px] font-medium text-[var(--text-secondary)] truncate max-w-[125px] sm:max-w-[230px] lg:max-w-[280px] xl:max-w-none mt-0.5">
            SAINT FATIMA INTERNATIONAL SCHOOL · IGCSE 2027
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3 min-w-0">
      <SchoolCrest size="md" />
      <div className="min-w-0 leading-tight">
        <div className="flex items-baseline gap-2.5">
          <span className="font-display font-bold text-sm tracking-tight text-[var(--text-heading)]">
            YEAR 10
          </span>
          <span className="text-[11px] font-semibold text-[var(--text-link)] tracking-wide">
            CLASS 10 D
          </span>
        </div>
        <div className="text-[10px] font-semibold text-[var(--text-main)] truncate mt-1">
          SAINT FATIMA INTERNATIONAL SCHOOL
        </div>
        <div className="text-[10px] text-[var(--text-secondary)] truncate mt-0.5">
          IGCSE MAY/JUNE 2027 · EGYPT
        </div>
      </div>
    </div>
  );
};
