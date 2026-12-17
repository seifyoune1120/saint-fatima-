import React from 'react';
import type { GlobalThemeMode } from '../types';

interface GlobalFestiveBackdropProps {
  activeTheme: GlobalThemeMode;
}

// -------------------------------------------------------------
// 1. CLASSIC MODE ORNAMENTS (Soft Sage / Gold & Forest Green)
// -------------------------------------------------------------

export const ClassicLaurelCrest: React.FC<{ className?: string }> = ({ className = 'w-16 h-16' }) => (
  <svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
    {/* Outer Laurel Leaves Left */}
    <path
      d="M26 72C22 62 20 48 24 36C26 31 29 26 33 22M24 36C20 38 15 44 16 50C17 56 22 62 26 64M28 48C24 51 20 57 21 64C22 69 27 73 32 75M33 60C30 65 29 72 32 78C35 83 41 85 46 84"
      stroke="#D4AF37"
      strokeWidth="2.2"
      strokeLinecap="round"
    />
    {/* Outer Laurel Leaves Right */}
    <path
      d="M74 72C78 62 80 48 76 36C74 31 71 26 67 22M76 36C80 38 85 44 84 50C83 56 78 62 74 64M72 48C76 51 80 57 79 64C78 69 73 73 68 75M67 60C70 65 71 72 68 78C65 83 59 85 54 84"
      stroke="#D4AF37"
      strokeWidth="2.2"
      strokeLinecap="round"
    />
    {/* Inner Shield */}
    <path
      d="M50 16L68 26V50C68 64 59 74 50 80C41 74 32 64 32 50V26L50 16Z"
      fill="#1F3123"
      stroke="#D4AF37"
      strokeWidth="2.4"
    />
    {/* Gold Diagonal Cross & Stars */}
    <path d="M40 34L60 62M60 34L40 62" stroke="#F4D77B" strokeWidth="1.6" strokeLinecap="round" />
    <circle cx="50" cy="48" r="4.5" fill="#D4AF37" stroke="#F4D77B" strokeWidth="1" />
    {/* Top Crown */}
    <path
      d="M42 22L45 28L50 23L55 28L58 22L56 31H44L42 22Z"
      fill="#D4AF37"
      stroke="#F4D77B"
      strokeWidth="1"
    />
    {/* Bottom Ribbon */}
    <path
      d="M34 82C44 86 56 86 66 82L62 88C54 91 46 91 38 88L34 82Z"
      fill="#D4AF37"
    />
  </svg>
);

export const ClassicCornerFiligree: React.FC<{ className?: string; flip?: 'tl' | 'tr' | 'bl' | 'br' }> = ({
  className = 'w-14 h-14',
  flip = 'tl',
}) => {
  const transform =
    flip === 'tr'
      ? 'scaleX(-1)'
      : flip === 'bl'
      ? 'scaleY(-1)'
      : flip === 'br'
      ? 'scale(-1, -1)'
      : 'none';

  return (
    <svg
      viewBox="0 0 60 60"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      style={{ transform }}
      aria-hidden="true"
    >
      <path
        d="M3 3H36C36 12 30 18 24 20C18 22 14 26 12 32C10 38 4 44 3 57V3Z"
        fill="#D4AF37"
        fillOpacity="0.08"
      />
      <path
        d="M2 2H52C46 8 38 12 30 16C24 19 19 24 16 30C12 38 8 46 2 52V2Z"
        stroke="#D4AF37"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M2 14C12 14 18 20 20 28C22 36 28 42 28 52"
        stroke="#F4D77B"
        strokeWidth="1.2"
        strokeDasharray="2 2"
      />
      <circle cx="8" cy="8" r="3.5" fill="#D4AF37" />
      <circle cx="20" cy="8" r="2" fill="#F4D77B" />
      <circle cx="8" cy="20" r="2" fill="#F4D77B" />
      <path d="M4 4L16 16" stroke="#D4AF37" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
};

export const ClassicFriezeRibbon: React.FC<{ className?: string }> = ({ className = 'w-full h-3' }) => (
  <div
    className={`w-full overflow-hidden ${className}`}
    style={{
      backgroundImage: `repeating-linear-gradient(90deg, #D4AF37 0px, #D4AF37 12px, transparent 12px, transparent 16px, #1F3123 16px, #1F3123 28px, transparent 28px, transparent 32px)`,
      height: '3px',
      opacity: 0.85,
    }}
    aria-hidden="true"
  />
);

// -------------------------------------------------------------
// 2. CHRISTMAS MODE ORNAMENTS (Festive Evergreens, Santa & Lights)
// -------------------------------------------------------------

export const SantaIllustration: React.FC<{ className?: string }> = ({ className = 'w-20 h-20' }) => (
  <svg viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
    {/* Red Hat */}
    <path d="M26 52C28 26 50 14 74 18C86 20 95 30 97 42L80 44C74 36 64 34 54 36L26 52Z" fill="#C81E3A" />
    {/* White Pom Pom */}
    <circle cx="98" cy="44" r="9" fill="#FFFDF9" stroke="#E5E7EB" strokeWidth="1.5" />
    <circle cx="96" cy="42" r="3" fill="#FFFFFF" />
    {/* Hat Trim */}
    <rect x="22" y="46" width="62" height="15" rx="7.5" fill="#FFFFFF" stroke="#E5E7EB" strokeWidth="1.5" />
    {/* Face */}
    <circle cx="53" cy="70" r="22" fill="#FCD9BD" />
    {/* Rosy Cheeks */}
    <circle cx="41" cy="74" r="4.5" fill="#F87171" fillOpacity="0.55" />
    <circle cx="65" cy="74" r="4.5" fill="#F87171" fillOpacity="0.55" />
    {/* Cheerful Eyes & Brow */}
    <path d="M38 63C41 61 45 61 47 63" stroke="#4B5563" strokeWidth="2.2" strokeLinecap="round" />
    <path d="M59 63C61 61 65 61 68 63" stroke="#4B5563" strokeWidth="2.2" strokeLinecap="round" />
    <circle cx="43" cy="67" r="2.5" fill="#1F2937" />
    <circle cx="63" cy="67" r="2.5" fill="#1F2937" />
    {/* Shiny Red Nose */}
    <circle cx="53" cy="72" r="4.5" fill="#EF4444" stroke="#DC2626" strokeWidth="1" />
    <circle cx="51.5" cy="70.5" r="1.5" fill="#FFFFFF" />
    {/* Full Fluffy Beard */}
    <path
      d="M29 74C29 96 41 112 53 112C65 112 77 96 77 74C71 78 63 80 53 80C43 80 35 78 29 74Z"
      fill="#FFFFFF"
      stroke="#E5E7EB"
      strokeWidth="1.8"
    />
    {/* Big White Mustache */}
    <path
      d="M37 76C43 73 50 74 53 79C56 74 63 73 69 76C65 83 58 84 53 81C48 84 41 83 37 76Z"
      fill="#F9FAFB"
      stroke="#E5E7EB"
      strokeWidth="1.2"
    />
    {/* Holly Leaf on Hat */}
    <path d="M30 42C33 38 38 38 41 42C38 46 33 46 30 42Z" fill="#15803D" />
    <circle cx="36" cy="44" r="2" fill="#DC2626" />
    <circle cx="39" cy="45" r="1.8" fill="#DC2626" />
  </svg>
);

export const ChristmasTreeIllustration: React.FC<{ className?: string; decorated?: boolean }> = ({
  className = 'w-20 h-20',
  decorated = true,
}) => (
  <svg viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
    {/* Radiant Star Topper */}
    <path
      d="M60 8L63.8 17.5L73.6 18.4L66.3 24.8L68.5 34.4L60 29.3L51.5 34.4L53.7 24.8L46.4 18.4L56.2 17.5L60 8Z"
      fill="#FBBF24"
      stroke="#D97706"
      strokeWidth="1.4"
    />
    <circle cx="60" cy="22" r="2" fill="#FFFBEB" />

    {/* Upper Tier */}
    <path d="M60 25L84 55H36L60 25Z" fill="#15803D" />
    <path d="M42 55C50 51 70 51 78 55H42Z" fill="#166534" />

    {/* Middle Tier */}
    <path d="M60 44L92 78H28L60 44Z" fill="#166534" />
    <path d="M34 78C44 74 76 74 86 78H34Z" fill="#14532D" />

    {/* Lower Tier */}
    <path d="M60 64L100 98H20L60 64Z" fill="#14532D" />
    <path d="M26 98C40 93 80 93 94 98H26Z" fill="#0F3923" />

    {/* Snow caps on branches */}
    <path d="M50 40C54 42 66 42 70 40C66 38 54 38 50 40Z" fill="#FFFFFF" fillOpacity="0.85" />
    <path d="M40 60C48 63 72 63 80 60C72 58 48 58 40 60Z" fill="#FFFFFF" fillOpacity="0.85" />
    <path d="M30 82C42 86 78 86 90 82C78 79 42 79 30 82Z" fill="#FFFFFF" fillOpacity="0.85" />

    {/* Wooden Trunk */}
    <rect x="52" y="98" width="16" height="15" rx="3" fill="#78350F" stroke="#451A03" strokeWidth="1" />

    {decorated && (
      <>
        {/* Tinsel Garland Swags */}
        <path d="M44 48C52 53 68 53 76 48" stroke="#FDE68A" strokeWidth="1.8" strokeLinecap="round" />
        <path d="M36 70C48 76 72 76 84 70" stroke="#FDE68A" strokeWidth="2" strokeLinecap="round" />
        <path d="M28 92C44 98 76 98 92 92" stroke="#FDE68A" strokeWidth="2.2" strokeLinecap="round" />

        {/* Shiny Glass Baubles */}
        <circle cx="53" cy="46" r="3.8" fill="#DC2626" stroke="#FEF2F2" strokeWidth="0.8" />
        <circle cx="67" cy="50" r="3.4" fill="#FBBF24" />
        <circle cx="45" cy="67" r="4.2" fill="#F59E0B" stroke="#FEF3C7" strokeWidth="0.8" />
        <circle cx="63" cy="64" r="3.8" fill="#DC2626" />
        <circle cx="76" cy="69" r="3.6" fill="#38BDF8" />
        <circle cx="39" cy="88" r="4.4" fill="#DC2626" stroke="#FEF2F2" strokeWidth="0.8" />
        <circle cx="58" cy="85" r="4" fill="#FBBF24" />
        <circle cx="80" cy="89" r="4.2" fill="#E11D48" />
        <circle cx="60" cy="74" r="3.2" fill="#FFFFFF" />
      </>
    )}
  </svg>
);

export const ChristmasWreathIllustration: React.FC<{ className?: string }> = ({ className = 'w-18 h-18' }) => (
  <svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
    {/* Wreath Pine Foliage */}
    <circle cx="50" cy="52" r="34" stroke="#15803D" strokeWidth="16" strokeDasharray="6 3" />
    <circle cx="50" cy="52" r="36" stroke="#166534" strokeWidth="8" strokeOpacity="0.8" />
    {/* Holly Berries Trios */}
    <circle cx="32" cy="36" r="3.2" fill="#DC2626" />
    <circle cx="36" cy="34" r="2.8" fill="#EF4444" />
    <circle cx="35" cy="39" r="2.8" fill="#B91C1C" />

    <circle cx="68" cy="36" r="3.2" fill="#DC2626" />
    <circle cx="64" cy="34" r="2.8" fill="#EF4444" />
    <circle cx="65" cy="39" r="2.8" fill="#B91C1C" />

    <circle cx="50" cy="78" r="3.2" fill="#DC2626" />
    <circle cx="46" cy="81" r="2.8" fill="#EF4444" />
    <circle cx="54" cy="81" r="2.8" fill="#B91C1C" />

    {/* Big Red Velvet Bow Top */}
    <path d="M50 26C42 16 32 20 38 28C42 33 48 30 50 26Z" fill="#DC2626" stroke="#991B1B" strokeWidth="1" />
    <path d="M50 26C58 16 68 20 62 28C58 33 52 30 50 26Z" fill="#DC2626" stroke="#991B1B" strokeWidth="1" />
    <circle cx="50" cy="27" r="4.5" fill="#EF4444" stroke="#991B1B" strokeWidth="1" />
    {/* Bow Ribbon Tails */}
    <path d="M47 30L40 48L46 46L50 32" fill="#DC2626" />
    <path d="M53 30L60 48L54 46L50 32" fill="#DC2626" />
    {/* Gold Jingle Bell in center */}
    <circle cx="50" cy="34" r="3.5" fill="#FBBF24" stroke="#D97706" strokeWidth="0.8" />
  </svg>
);

export const WrappedGiftIllustration: React.FC<{ className?: string; color?: string; ribbonColor?: string }> = ({
  className = 'w-12 h-12',
  color = '#DC2626',
  ribbonColor = '#FBBF24',
}) => (
  <svg viewBox="0 0 60 60" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
    {/* Box Body */}
    <rect x="8" y="22" width="44" height="32" rx="4" fill={color} />
    {/* Box Lid */}
    <rect x="5" y="16" width="50" height="9" rx="3" fill={color} filter="brightness(1.15)" />
    {/* Vertical Ribbon */}
    <rect x="26" y="16" width="8" height="38" fill={ribbonColor} />
    {/* Horizontal Ribbon */}
    <rect x="8" y="34" width="44" height="7" fill={ribbonColor} />
    {/* Bow Loops */}
    <path d="M30 16C24 6 15 10 21 16C25 18 29 17 30 16Z" fill={ribbonColor} />
    <path d="M30 16C36 6 45 10 39 16C35 18 31 17 30 16Z" fill={ribbonColor} />
    <circle cx="30" cy="16" r="3" fill={ribbonColor} filter="brightness(0.9)" />
  </svg>
);

export const ChristmasGarlandHeaderStrand: React.FC = () => {
  const bulbs = [
    '#EF4444', '#FBBF24', '#22C55E', '#38BDF8', '#F59E0B', '#DC2626', '#10B981', '#FBBF24',
    '#EF4444', '#38BDF8', '#F59E0B', '#22C55E', '#DC2626', '#FBBF24', '#EF4444', '#22C55E',
  ];

  return (
    <div className="w-full relative overflow-visible h-7 pointer-events-none" aria-hidden="true">
      {/* Pine Garland Swag Background */}
      <svg viewBox="0 0 1200 32" preserveAspectRatio="none" className="w-full h-7 absolute top-0 left-0">
        <path
          d="M0 0Q150 24 300 0Q450 24 600 0Q750 24 900 0Q1050 24 1200 0V8H0Z"
          fill="#14532D"
          fillOpacity="0.85"
        />
        <path
          d="M0 2Q150 22 300 2Q450 22 600 2Q750 22 900 2Q1050 22 1200 2"
          stroke="#15803D"
          strokeWidth="3.5"
          strokeDasharray="4 2"
        />
        <path
          d="M0 5Q150 28 300 5Q450 28 600 5Q750 28 900 5Q1050 28 1200 5"
          stroke="#DC2626"
          strokeWidth="1.2"
        />
      </svg>
      {/* Glowing Fairy Lights */}
      <div className="absolute top-2 inset-x-0 flex items-center justify-around px-2">
        {bulbs.map((c, i) => (
          <div key={i} className="flex flex-col items-center">
            <span
              className="w-2.5 h-3 rounded-full sfis-animate-twinkle shadow-md"
              style={{
                backgroundColor: c,
                boxShadow: `0 0 10px ${c}, 0 0 4px #FFFFFF`,
                ['--twinkle-duration' as string]: `${2 + (i % 3) * 0.7}s`,
                ['--twinkle-delay' as string]: `${(i % 5) * 0.3}s`,
              }}
            />
          </div>
        ))}
      </div>
    </div>
  );
};

// -------------------------------------------------------------
// 3. RAMADAN MODE ORNAMENTS (Fanous, Crescents, Stars & Girih)
// -------------------------------------------------------------

export const FanousLanternIllustration: React.FC<{ className?: string; color?: string }> = ({
  className = 'w-16 h-28',
  color = '#D4AF37',
}) => (
  <svg viewBox="0 0 90 150" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
    {/* Hanging Chain & Loop */}
    <line x1="45" y1="0" x2="45" y2="22" stroke={color} strokeWidth="2.5" />
    <circle cx="45" cy="25" r="4.5" stroke={color} strokeWidth="2.2" />

    {/* Ornate Dome Top with Crescent Finial */}
    <path
      d="M24 48C24 34 33 28 45 28C57 28 66 34 66 48H24Z"
      fill={color}
      stroke="#F4D77B"
      strokeWidth="1.5"
    />
    <circle cx="45" cy="29" r="2" fill="#F4D77B" />
    {/* Dome Windows */}
    <circle cx="36" cy="40" r="2" fill="#0F4C46" />
    <circle cx="45" cy="38" r="2.2" fill="#0F4C46" />
    <circle cx="54" cy="40" r="2" fill="#0F4C46" />

    {/* Main Glass Housing */}
    <path
      d="M20 48H70L62 104H28L20 48Z"
      fill="#FDE68A"
      fillOpacity="0.32"
      stroke={color}
      strokeWidth="2.8"
    />

    {/* Radiant Warm Ambient Glow */}
    <ellipse cx="45" cy="76" rx="14" ry="22" fill="#FBBF24" fillOpacity="0.65" />
    <ellipse cx="45" cy="76" rx="8" ry="14" fill="#FEF3C7" fillOpacity="0.85" />

    {/* Flickering Candle Flame */}
    <path
      d="M45 60C49 67 52 72 52 77C52 81 49 84 45 84C41 84 38 81 38 77C38 72 41 67 45 60Z"
      fill="#F59E0B"
      className="sfis-animate-flame"
    />
    <circle cx="45" cy="76" r="3" fill="#FFFBEB" />

    {/* Geometric Lattice Bars (Khan el-Khalili Style) */}
    <line x1="33" y1="48" x2="36" y2="104" stroke={color} strokeWidth="1.6" />
    <line x1="57" y1="48" x2="54" y2="104" stroke={color} strokeWidth="1.6" />
    <line x1="24" y1="76" x2="66" y2="76" stroke={color} strokeWidth="1.4" strokeDasharray="3 2" />

    {/* Ornate Octagonal Base */}
    <path
      d="M26 104H64L69 118H21L26 104Z"
      fill="#0F4C46"
      stroke={color}
      strokeWidth="2.2"
    />
    <circle cx="45" cy="111" r="2.5" fill="#F4D77B" />
    {/* Base Pedestal Legs & Bell */}
    <path d="M40 118H50L45 136L40 118Z" fill={color} />
    <circle cx="45" cy="138" r="2.5" fill="#F4D77B" />
  </svg>
);

export const CrescentMoonIllustration: React.FC<{ className?: string }> = ({ className = 'w-18 h-18' }) => (
  <svg viewBox="0 0 90 90" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
    {/* Outer Glow Ring */}
    <circle cx="46" cy="46" r="38" fill="#FBBF24" fillOpacity="0.08" />

    {/* Crescent Moon Body */}
    <path
      d="M52 14C35 16 22 30 24 48C26 64 40 76 56 76C62 76 67 74 72 71C68 73 63 74 58 73C43 71 32 58 34 43C35 30 44 20 56 17C54 15 53 14 52 14Z"
      fill="#F4D77B"
      stroke="#D4AF37"
      strokeWidth="2"
    />

    {/* Arabesque Engravings along the crescent curve */}
    <circle cx="34" cy="36" r="1.5" fill="#13203E" fillOpacity="0.4" />
    <circle cx="31" cy="45" r="1.8" fill="#13203E" fillOpacity="0.4" />
    <circle cx="35" cy="55" r="1.5" fill="#13203E" fillOpacity="0.4" />

    {/* Hanging 8-pointed Star from the upper tip */}
    <line x1="62" y1="20" x2="62" y2="34" stroke="#D4AF37" strokeWidth="1.2" strokeDasharray="1 1" />
    <path
      d="M62 34L64 38.5L68.5 38.8L65 41.8L66 46.2L62 43.6L58 46.2L59 41.8L55.5 38.8L60 38.5L62 34Z"
      fill="#F4D77B"
      stroke="#D4AF37"
      strokeWidth="0.8"
      className="sfis-animate-glow"
    />
  </svg>
);

export const RamadanBuntingHeaderStrand: React.FC = () => {
  return (
    <div className="w-full relative overflow-visible h-7 pointer-events-none" aria-hidden="true">
      {/* Arabesque Frieze Top Border */}
      <div
        className="w-full h-1.5"
        style={{
          backgroundImage:
            'repeating-linear-gradient(90deg, #D4AF37 0px, #D4AF37 14px, #0F4C46 14px, #0F4C46 28px)',
        }}
      />
      {/* Hanging Stars & Mini Lanterns Garland */}
      <svg viewBox="0 0 1200 28" preserveAspectRatio="none" className="w-full h-6 absolute top-1 left-0">
        <path
          d="M0 0Q100 20 200 0Q300 20 400 0Q500 20 600 0Q700 20 800 0Q900 20 1000 0Q1100 20 1200 0"
          stroke="#D4AF37"
          strokeWidth="1.4"
          fill="none"
        />
        {/* Pendants */}
        {[100, 300, 500, 700, 900, 1100].map((x, idx) => (
          <g key={idx} transform={`translate(${x}, 12)`}>
            <circle cx="0" cy="0" r="3.5" fill="#F4D77B" stroke="#D4AF37" strokeWidth="1" />
            <path d="M0 3L0 8" stroke="#D4AF37" strokeWidth="1" />
            <polygon points="0,8 1.5,12 4,12 2,14 3,17 0,15 -3,17 -2,14 -4,12 -1.5,12" fill="#F4D77B" />
          </g>
        ))}
      </svg>
    </div>
  );
};

// -------------------------------------------------------------
// 3.5. BIRTHDAY MODE ORNAMENTS (Cakes, Balloons, Confetti & Gifts)
// -------------------------------------------------------------

export const BirthdayCakeIllustration: React.FC<{ className?: string }> = ({ className = 'w-20 h-20' }) => (
  <svg viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
    {/* Cake Plate Stand */}
    <ellipse cx="60" cy="106" rx="46" ry="7" fill="#E2E8F0" />
    <path d="M48 106L52 114H68L72 106" fill="#CBD5E1" />
    
    {/* Bottom Tier */}
    <rect x="22" y="74" width="76" height="28" rx="6" fill="#F472B6" />
    <path d="M22 84C26 88 32 88 36 84C40 88 46 88 50 84C54 88 60 88 64 84C68 88 74 88 78 84C82 88 88 88 92 84C95 87 98 86 98 84V74H22V84Z" fill="#FFF1F2" />
    <circle cx="34" cy="94" r="2.5" fill="#FDE047" />
    <circle cx="48" cy="96" r="2.5" fill="#38BDF8" />
    <circle cx="60" cy="94" r="2.5" fill="#FDE047" />
    <circle cx="72" cy="96" r="2.5" fill="#4ADE80" />
    <circle cx="84" cy="94" r="2.5" fill="#FDE047" />

    {/* Top Tier */}
    <rect x="34" y="46" width="52" height="28" rx="5" fill="#FB7185" />
    <path d="M34 54C38 58 43 58 47 54C51 58 56 58 60 54C64 58 69 58 73 54C77 58 82 58 86 54V46H34V54Z" fill="#FFF1F2" />
    <circle cx="44" cy="64" r="2" fill="#FDE047" />
    <circle cx="54" cy="65" r="2" fill="#38BDF8" />
    <circle cx="64" cy="64" r="2" fill="#FDE047" />
    <circle cx="74" cy="65" r="2" fill="#A855F7" />

    {/* 3 Birthday Candles */}
    {/* Left Candle */}
    <rect x="42" y="30" width="4" height="16" rx="2" fill="#38BDF8" />
    <path d="M44 24C44 24 41 27 41 29C41 30.5 42.5 31.5 44 31.5C45.5 31.5 47 30.5 47 29C47 27 44 24 44 24Z" fill="#F59E0B" />
    <circle cx="44" cy="28" r="1.5" fill="#FEF08A" />

    {/* Middle Candle */}
    <rect x="58" y="26" width="4" height="20" rx="2" fill="#F472B6" />
    <path d="M60 20C60 20 57 23 57 25C57 26.5 58.5 27.5 60 27.5C61.5 27.5 63 26.5 63 25C63 23 60 20 60 20Z" fill="#F59E0B" />
    <circle cx="60" cy="24" r="1.5" fill="#FEF08A" />

    {/* Right Candle */}
    <rect x="74" y="30" width="4" height="16" rx="2" fill="#4ADE80" />
    <path d="M76 24C76 24 73 27 73 29C73 30.5 74.5 31.5 76 31.5C77.5 31.5 79 30.5 79 29C79 27 76 24 76 24Z" fill="#F59E0B" />
    <circle cx="76" cy="28" r="1.5" fill="#FEF08A" />
  </svg>
);

export const PartyBalloonsClusterIllustration: React.FC<{ className?: string }> = ({ className = 'w-20 h-28' }) => (
  <svg viewBox="0 0 100 140" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
    <path d="M36 68Q44 95 50 135" stroke="#94A3B8" strokeWidth="1" strokeDasharray="2 2" />
    <path d="M50 56Q48 95 50 135" stroke="#94A3B8" strokeWidth="1" strokeDasharray="2 2" />
    <path d="M66 64Q56 98 50 135" stroke="#94A3B8" strokeWidth="1" strokeDasharray="2 2" />

    {/* Left Pink Balloon */}
    <g transform="translate(16, 26)">
      <ellipse cx="20" cy="26" rx="18" ry="22" fill="#F43F5E" />
      <path d="M18 48L22 48L20 51Z" fill="#E11D48" />
      <ellipse cx="14" cy="18" rx="4" ry="7" transform="rotate(-20 14 18)" fill="white" fillOpacity="0.45" />
    </g>

    {/* Right Purple Balloon */}
    <g transform="translate(46, 20)">
      <ellipse cx="20" cy="26" rx="17" ry="21" fill="#8B5CF6" />
      <path d="M18 47L22 47L20 50Z" fill="#7C3AED" />
      <ellipse cx="15" cy="18" rx="3.5" ry="6.5" transform="rotate(-20 15 18)" fill="white" fillOpacity="0.45" />
    </g>

    {/* Center Gold Balloon */}
    <g transform="translate(30, 4)">
      <ellipse cx="20" cy="28" rx="19" ry="24" fill="#F59E0B" />
      <path d="M18 52L22 52L20 55Z" fill="#D97706" />
      <ellipse cx="14" cy="18" rx="4" ry="8" transform="rotate(-20 14 18)" fill="white" fillOpacity="0.5" />
    </g>
  </svg>
);

export const BirthdayPartyBuntingHeaderStrand: React.FC = () => {
  const flags = [
    { color: '#F43F5E' },
    { color: '#F59E0B' },
    { color: '#10B981' },
    { color: '#3B82F6' },
    { color: '#8B5CF6' },
    { color: '#EC4899' },
    { color: '#EAB308' },
    { color: '#06B6D4' },
  ];

  return (
    <div className="w-full h-8 overflow-hidden pointer-events-none" aria-hidden="true">
      <svg viewBox="0 0 1200 32" preserveAspectRatio="none" className="w-full h-full">
        <path d="M0 6 Q150 16 300 6 T600 6 T900 6 T1200 6" stroke="#CBD5E1" strokeWidth="1.5" fill="none" opacity="0.6" />
        {Array.from({ length: 24 }).map((_, idx) => {
          const x = idx * 50 + 10;
          const flag = flags[idx % flags.length];
          return (
            <polygon
              key={idx}
              points={`${x},7 ${x + 24},7 ${x + 12},28`}
              fill={flag.color}
              opacity="0.85"
            />
          );
        })}
      </svg>
    </div>
  );
};

// -------------------------------------------------------------
// 4. RICH CORNER & DIVIDER ACCENTS FOR ALL MODES
// -------------------------------------------------------------

export const IslamicArchCornerIllustration: React.FC<{
  className?: string;
  flip?: 'tl' | 'tr';
}> = ({ className = 'w-20 h-20', flip = 'tl' }) => (
  <svg
    viewBox="0 0 90 90"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    style={flip === 'tr' ? { transform: 'scaleX(-1)' } : undefined}
    aria-hidden="true"
  >
    <path
      d="M2 2H74C66 12 56 18 44 22C30 27 22 36 18 48C14 60 10 70 2 80V2Z"
      fill="#D4AF37"
      fillOpacity="0.08"
    />
    <path
      d="M2 2H84C72 10 58 14 44 20C30 26 20 36 15 50C11 62 7 74 2 84V2Z"
      stroke="#D4AF37"
      strokeWidth="1.6"
    />
    <path
      d="M2 16C18 16 26 24 30 36C34 48 42 56 54 58"
      stroke="#F4D77B"
      strokeWidth="1"
      strokeDasharray="2 3"
    />
    {/* 8-Pointed Girih Rosette */}
    <polygon
      points="15,6 17.5,11.5 23,14 17.5,16.5 15,22 12.5,16.5 7,14 12.5,11.5"
      fill="#F4D77B"
      stroke="#D4AF37"
      strokeWidth="0.9"
    />
    <circle cx="34" cy="10" r="2" fill="#D4AF37" />
    <circle cx="10" cy="34" r="2" fill="#D4AF37" />
  </svg>
);

export const ChristmasBaubleIllustration: React.FC<{
  className?: string;
  color?: string;
}> = ({ className = 'w-10 h-16', color = '#C81E3A' }) => (
  <svg viewBox="0 0 48 76" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
    <line x1="24" y1="0" x2="24" y2="18" stroke="#D4AF37" strokeWidth="1.8" />
    <rect x="19" y="18" width="10" height="6" rx="2" fill="#D4AF37" />
    <circle cx="24" cy="46" r="19" fill={color} stroke="#FDE68A" strokeWidth="1.4" />
    <path d="M9 43Q24 52 39 43" stroke="#FDE68A" strokeWidth="1.8" strokeLinecap="round" fill="none" />
    <path d="M11 53Q24 60 37 53" stroke="#FFFFFF" strokeOpacity="0.6" strokeWidth="1.2" strokeDasharray="3 2" fill="none" />
    <ellipse cx="17" cy="37" rx="3.5" ry="6" transform="rotate(-20 17 37)" fill="#FFFFFF" fillOpacity="0.35" />
  </svg>
);

export const BirthdaySparkleStar: React.FC<{ className?: string; color?: string }> = ({
  className = 'w-6 h-6',
  color = '#F59E0B',
}) => (
  <svg viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
    <path
      d="M16 2L19 13L30 16L19 19L16 30L13 19L2 16L13 13L16 2Z"
      fill={color}
    />
  </svg>
);

export const SeasonalSectionDivider: React.FC<{
  activeTheme: GlobalThemeMode;
  label?: string;
  className?: string;
}> = ({ activeTheme, label, className = '' }) => {
  const lineGradient =
    activeTheme === 'christmas'
      ? 'from-transparent via-[#B91C1C]/45 to-transparent dark:via-[#F8DC7C]/45'
      : activeTheme === 'ramadan'
        ? 'from-transparent via-[#D4AF37]/60 to-transparent'
        : activeTheme === 'birthday'
          ? 'from-transparent via-pink-500/45 to-transparent dark:via-amber-400/50'
          : 'from-transparent via-[#D4AF37]/45 to-transparent';

  return (
    <div
      className={`relative flex items-center justify-center gap-4 py-2 select-none pointer-events-none ${className}`}
      aria-hidden={!label}
    >
      <div className={`h-px flex-1 bg-gradient-to-r ${lineGradient}`} />
      <div className="inline-flex items-center gap-2 text-[11px] font-mono tracking-[0.18em] text-[var(--text-secondary)]">
        {activeTheme === 'ramadan' && (
          <>
            <svg viewBox="0 0 24 24" className="w-4 h-4 text-[#D4AF37]" fill="currentColor" aria-hidden="true">
              <path d="M14.5 3.5a8.5 8.5 0 1 0 6 14.5A7.2 7.2 0 0 1 14.5 3.5Z" />
            </svg>
            {label && <span className="uppercase">{label}</span>}
            <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 text-[#D4AF37]" fill="currentColor" aria-hidden="true">
              <polygon points="12,2 14.5,8.5 21,9 16,13.5 17.5,20 12,16.5 6.5,20 8,13.5 3,9 9.5,8.5" />
            </svg>
          </>
        )}
        {activeTheme === 'christmas' && (
          <>
            <svg viewBox="0 0 24 24" className="w-4 h-4 text-[#15803D] dark:text-emerald-400" fill="currentColor" aria-hidden="true">
              <path d="M12 2L17 9H14L19 15H15L20 20H4L9 15H5L10 9H7L12 2Z" />
            </svg>
            {label && <span className="uppercase">{label}</span>}
            <span className="w-2 h-2 rounded-full bg-[#C81E3A] dark:bg-rose-400 inline-block" aria-hidden="true" />
          </>
        )}
        {activeTheme === 'birthday' && (
          <>
            <BirthdaySparkleStar className="w-3.5 h-3.5" color="#EC4899" />
            {label && <span className="uppercase">{label}</span>}
            <BirthdaySparkleStar className="w-3.5 h-3.5" color="#F59E0B" />
          </>
        )}
        {activeTheme === 'classic' && (
          <>
            <span className="w-2 h-2 rotate-45 bg-[#D4AF37]/80 inline-block" aria-hidden="true" />
            {label && <span className="uppercase">{label}</span>}
            <span className="w-2 h-2 rotate-45 bg-[#D4AF37]/80 inline-block" aria-hidden="true" />
          </>
        )}
      </div>
      <div className={`h-px flex-1 bg-gradient-to-l ${lineGradient}`} />
    </div>
  );
};

export const SeasonalSectionCornerAccents: React.FC<{ activeTheme: GlobalThemeMode }> = ({
  activeTheme,
}) => {
  if (activeTheme === 'ramadan') {
    return (
      <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl" aria-hidden="true">
        <IslamicArchCornerIllustration flip="tl" className="w-12 h-12 opacity-65 absolute top-1 left-1" />
        <IslamicArchCornerIllustration flip="tr" className="w-12 h-12 opacity-65 absolute top-1 right-1" />
      </div>
    );
  }

  if (activeTheme === 'christmas') {
    return (
      <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl" aria-hidden="true">
        <div className="absolute top-2 right-2 opacity-75">
          <ChristmasWreathIllustration className="w-9 h-9" />
        </div>
        <div className="hidden sm:block absolute bottom-2 left-2 opacity-65">
          <WrappedGiftIllustration className="w-7 h-7" color="#DC2626" ribbonColor="#FBBF24" />
        </div>
      </div>
    );
  }

  if (activeTheme === 'birthday') {
    return (
      <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl" aria-hidden="true">
        <div className="absolute top-2 right-2 opacity-80">
          <BirthdaySparkleStar className="w-6 h-6" color="#EC4899" />
        </div>
        <div className="absolute bottom-2 left-2 opacity-75">
          <BirthdaySparkleStar className="w-5 h-5" color="#F59E0B" />
        </div>
      </div>
    );
  }

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl" aria-hidden="true">
      <ClassicCornerFiligree flip="tl" className="w-9 h-9 opacity-45 absolute top-1 left-1" />
      <ClassicCornerFiligree flip="tr" className="w-9 h-9 opacity-45 absolute top-1 right-1" />
    </div>
  );
};

export const SeasonalThemeTransitionWrapper: React.FC<{
  activeTheme: GlobalThemeMode;
  pageKey?: string;
  children: React.ReactNode;
  className?: string;
}> = ({ activeTheme, pageKey = 'view', children, className = '' }) => (
  <div key={`${activeTheme}-${pageKey}`} className={`sfis-theme-fade ${className}`}>
    {children}
  </div>
);

// -------------------------------------------------------------
// 5. GLOBAL FESTIVE BACKDROP (Renders on ALL Pages and Modes)
// -------------------------------------------------------------

const BIRTHDAY_CONFETTI_PIECES = [
  { left: '4%', size: 10, color: '#F43F5E', duration: '9s', delay: '0s' },
  { left: '12%', size: 8, color: '#F59E0B', duration: '11s', delay: '1.2s' },
  { left: '22%', size: 12, color: '#3B82F6', duration: '8.5s', delay: '2.5s' },
  { left: '33%', size: 9, color: '#10B981', duration: '12s', delay: '0.6s' },
  { left: '44%', size: 11, color: '#8B5CF6', duration: '10s', delay: '3.1s' },
  { left: '55%', size: 8, color: '#EC4899', duration: '9.5s', delay: '1.8s' },
  { left: '67%', size: 12, color: '#EAB308', duration: '11.5s', delay: '0.3s' },
  { left: '78%', size: 10, color: '#06B6D4', duration: '8s', delay: '2.8s' },
  { left: '88%', size: 9, color: '#F43F5E', duration: '10.5s', delay: '1.5s' },
  { left: '95%', size: 11, color: '#8B5CF6', duration: '12.5s', delay: '3.7s' },
];

const BIRTHDAY_SPARKLES = [
  { left: '5%', top: '18%', size: 16, color: '#EC4899', delay: '0.2s' },
  { left: '15%', top: '34%', size: 12, color: '#F59E0B', delay: '1.1s' },
  { left: '84%', top: '26%', size: 14, color: '#8B5CF6', delay: '0.7s' },
  { left: '93%', top: '19%', size: 16, color: '#F59E0B', delay: '1.9s' },
  { left: '7%', top: '62%', size: 13, color: '#06B6D4', delay: '1.4s' },
  { left: '92%', top: '58%', size: 14, color: '#EC4899', delay: '2.3s' },
];

const SNOWFLAKES = [
  { left: '3%', size: 14, duration: '10s', delay: '0s' },
  { left: '9%', size: 10, duration: '13s', delay: '1.5s' },
  { left: '16%', size: 16, duration: '9.5s', delay: '3.0s' },
  { left: '24%', size: 11, duration: '14s', delay: '0.8s' },
  { left: '32%', size: 13, duration: '11s', delay: '4.2s' },
  { left: '41%', size: 15, duration: '12s', delay: '2.4s' },
  { left: '49%', size: 9, duration: '15s', delay: '5.1s' },
  { left: '57%', size: 14, duration: '10.5s', delay: '1.2s' },
  { left: '66%', size: 12, duration: '13.5s', delay: '3.7s' },
  { left: '74%', size: 16, duration: '11.5s', delay: '0.4s' },
  { left: '82%', size: 10, duration: '14.5s', delay: '2.8s' },
  { left: '90%', size: 14, duration: '10s', delay: '4.8s' },
  { left: '96%', size: 11, duration: '12.5s', delay: '1.9s' },
];

const RAMADAN_CEILING_LANTERNS = [
  { left: '4%', size: 'w-9 h-16 sm:w-11 sm:h-22', delay: '0.2s', sway: '5.2s' },
  { left: '15%', size: 'hidden xl:block w-12 h-24', delay: '1.4s', sway: '6.4s' },
  { left: '82%', size: 'hidden xl:block w-11 h-22', delay: '0.8s', sway: '5.8s' },
  { left: '91%', size: 'w-10 h-18 sm:w-12 sm:h-24', delay: '2.1s', sway: '6.1s' },
];

const RAMADAN_AMBIENT_STARS = [
  { left: '5%', top: '16%', size: 12, delay: '0.3s' },
  { left: '14%', top: '26%', size: 10, delay: '1.7s' },
  { left: '29%', top: '13%', size: 13, delay: '0.9s' },
  { left: '71%', top: '14%', size: 13, delay: '1.1s' },
  { left: '84%', top: '25%', size: 10, delay: '2.9s' },
  { left: '93%', top: '17%', size: 14, delay: '0.6s' },
];

export const GlobalFestiveBackdrop: React.FC<GlobalFestiveBackdropProps> = ({ activeTheme }) => {
  if (activeTheme === 'classic') {
    return (
      <div className="pointer-events-none fixed inset-0 overflow-hidden z-0" aria-hidden="true">
        {/* Top Gold Filigree Ribbon */}
        <ClassicFriezeRibbon className="fixed top-0 left-0 right-0 z-10" />

        {/* Elegant Corner Filigrees on Viewport Edges */}
        <div className="hidden lg:block fixed top-2 left-2 opacity-50">
          <ClassicCornerFiligree flip="tl" className="w-16 h-16" />
        </div>
        <div className="hidden lg:block fixed top-2 right-2 opacity-50">
          <ClassicCornerFiligree flip="tr" className="w-16 h-16" />
        </div>
        <div className="hidden xl:block fixed bottom-2 left-2 opacity-40">
          <ClassicCornerFiligree flip="bl" className="w-14 h-14" />
        </div>

        {/* Subtle British IGCSE / Saint Fatima Crest Watermark Bottom-Right */}
        <div className="fixed bottom-4 right-4 opacity-35 dark:opacity-40 transition-opacity">
          <ClassicLaurelCrest className="w-24 h-24 sm:w-28 sm:h-28" />
        </div>
      </div>
    );
  }

  if (activeTheme === 'christmas') {
    return (
      <div className="pointer-events-none fixed inset-0 overflow-hidden z-20" aria-hidden="true">
        {/* Full Header Pine Garland with Twinkling Multicolored Bulbs */}
        <div className="fixed top-0 left-0 right-0 z-30">
          <ChristmasGarlandHeaderStrand />
        </div>

        {/* Dynamic Multi-layered Snowfall */}
        {SNOWFLAKES.map((flake, idx) => (
          <svg
            key={idx}
            viewBox="0 0 24 24"
            fill="none"
            className="absolute -top-6 sfis-animate-snow text-sky-200/80 dark:text-sky-100/80 drop-shadow-sm"
            style={{
              left: flake.left,
              width: `${flake.size}px`,
              height: `${flake.size}px`,
              ['--snow-duration' as string]: flake.duration,
              ['--snow-delay' as string]: flake.delay,
            }}
          >
            <path
              d="M12 2V22M4.93 4.93L19.07 19.07M19.07 4.93L4.93 19.07M2 12H22"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
            <circle cx="12" cy="12" r="1.5" fill="currentColor" />
          </svg>
        ))}

        {/* Hanging Wreaths & Glass Ornament Baubles in Top Corners */}
        <div className="hidden sm:block fixed top-7 left-5 sfis-animate-bell z-20">
          <ChristmasWreathIllustration className="w-12 h-12 drop-shadow-md" />
        </div>
        <div className="hidden lg:flex fixed top-5 right-6 items-start gap-2 sfis-animate-lantern z-20">
          <ChristmasBaubleIllustration className="w-8 h-14 drop-shadow-md" color="#C81E3A" />
          <ChristmasBaubleIllustration className="w-7 h-12 drop-shadow-md mt-1" color="#15803D" />
        </div>

        {/* Left Side Decorated Fir Tree + Wrapped Presents */}
        <div className="hidden xl:flex fixed bottom-3 left-4 items-end gap-2 z-10 opacity-90 drop-shadow-xl">
          <ChristmasTreeIllustration className="w-24 h-28" decorated={true} />
          <WrappedGiftIllustration className="w-9 h-9" color="#DC2626" ribbonColor="#FBBF24" />
          <WrappedGiftIllustration className="w-7 h-7" color="#15803D" ribbonColor="#EF4444" />
        </div>

        {/* Right Side Friendly Santa Claus Waving */}
        <div className="hidden lg:flex fixed bottom-3 right-4 items-end gap-2 z-10 opacity-95 drop-shadow-2xl">
          <WrappedGiftIllustration className="w-8 h-8" color="#3B82F6" ribbonColor="#FBBF24" />
          <SantaIllustration className="w-20 h-20 sm:w-24 sm:h-24" />
        </div>
      </div>
    );
  }

  if (activeTheme === 'birthday') {
    return (
      <div className="pointer-events-none fixed inset-0 overflow-hidden z-20" aria-hidden="true">
        {/* Celebration Triangular Bunting Header */}
        <div className="fixed top-0 left-0 right-0 z-30">
          <BirthdayPartyBuntingHeaderStrand />
        </div>

        {/* Gentle Drifting Celebration Confetti */}
        {BIRTHDAY_CONFETTI_PIECES.map((item, idx) => (
          <div
            key={idx}
            className="absolute -top-6 sfis-animate-confetti rounded-xs drop-shadow-xs"
            style={{
              left: item.left,
              width: `${item.size}px`,
              height: `${Math.round(item.size * 0.7)}px`,
              backgroundColor: item.color,
              ['--confetti-duration' as string]: item.duration,
              ['--confetti-delay' as string]: item.delay,
            }}
          />
        ))}

        {/* Edge Twinkling Celebration Sparkles */}
        {BIRTHDAY_SPARKLES.map((sp, idx) => (
          <div
            key={idx}
            className="hidden sm:block absolute sfis-animate-twinkle"
            style={{
              left: sp.left,
              top: sp.top,
              width: `${sp.size}px`,
              height: `${sp.size}px`,
              ['--twinkle-delay' as string]: sp.delay,
            }}
          >
            <BirthdaySparkleStar className="w-full h-full" color={sp.color} />
          </div>
        ))}

        {/* Top-Right Floating Balloon Cluster */}
        <div
          className="hidden lg:block fixed top-14 right-4 opacity-80 sfis-animate-balloon z-10"
          style={{ ['--balloon-duration' as string]: '4.8s' }}
        >
          <PartyBalloonsClusterIllustration className="w-16 h-24" />
        </div>

        {/* Bottom-Left Floating Balloon Cluster & Wrapped Gifts */}
        <div className="hidden xl:flex fixed bottom-3 left-4 items-end gap-2 z-10 opacity-90 drop-shadow-xl sfis-animate-balloon">
          <PartyBalloonsClusterIllustration className="w-24 h-32" />
          <WrappedGiftIllustration className="w-9 h-9" color="#EC4899" ribbonColor="#FDE047" />
          <WrappedGiftIllustration className="w-7 h-7" color="#F59E0B" ribbonColor="#EC4899" />
        </div>

        {/* Bottom-Right Tiered Birthday Cake & Gift */}
        <div className="hidden lg:flex fixed bottom-3 right-4 items-end gap-2 z-10 opacity-95 drop-shadow-2xl">
          <WrappedGiftIllustration className="w-8 h-8" color="#8B5CF6" ribbonColor="#38BDF8" />
          <BirthdayCakeIllustration className="w-20 h-20 sm:w-24 sm:h-24" />
        </div>
      </div>
    );
  }

  // RAMADAN MODE
  return (
    <div className="pointer-events-none fixed inset-0 overflow-hidden z-20" aria-hidden="true">
      {/* Geometric Arabesque Bunting Top Header */}
      <div className="fixed top-0 left-0 right-0 z-30">
        <RamadanBuntingHeaderStrand />
      </div>

      {/* Upper Islamic Geometric Arch Corner Filigree */}
      <div className="hidden lg:block fixed top-3 left-2 opacity-60 z-10">
        <IslamicArchCornerIllustration flip="tl" className="w-20 h-20" />
      </div>
      <div className="hidden lg:block fixed top-3 right-2 opacity-60 z-10">
        <IslamicArchCornerIllustration flip="tr" className="w-20 h-20" />
      </div>

      {/* Hanging Glowing Fanous Lanterns from Ceiling Perimeter */}
      {RAMADAN_CEILING_LANTERNS.map((item, idx) => (
        <div
          key={idx}
          className="fixed top-0 sfis-animate-lantern z-25 drop-shadow-2xl"
          style={{
            left: item.left,
            ['--sway-duration' as string]: item.sway,
            ['--sway-delay' as string]: item.delay,
          }}
        >
          <FanousLanternIllustration className={item.size} />
        </div>
      ))}

      {/* Floating Twinkling Golden Islamic Stars */}
      {RAMADAN_AMBIENT_STARS.map((star, idx) => (
        <svg
          key={idx}
          viewBox="0 0 24 24"
          className="absolute sfis-animate-twinkle text-[#D4AF37] dark:text-[#FBBF24]"
          style={{
            left: star.left,
            top: star.top,
            width: `${star.size}px`,
            height: `${star.size}px`,
            ['--twinkle-delay' as string]: star.delay,
            filter: 'drop-shadow(0 0 6px rgba(244, 215, 123, 0.7))',
          }}
          fill="currentColor"
        >
          <polygon points="12,2 14.5,8.5 21,9 16,13.5 17.5,20 12,16.5 6.5,20 8,13.5 3,9 9.5,8.5" />
        </svg>
      ))}

      {/* Bottom-Left Fanous & Star Accent */}
      <div className="hidden xl:block fixed bottom-3 left-5 opacity-85 drop-shadow-2xl z-10">
        <FanousLanternIllustration className="w-12 h-22" />
      </div>

      {/* Majestic Glowing Crescent Moon with Star in Bottom Right */}
      <div className="hidden sm:block fixed bottom-4 right-5 opacity-95 drop-shadow-2xl z-10">
        <CrescentMoonIllustration className="w-20 h-20 sm:w-24 sm:h-24" />
      </div>
    </div>
  );
};

// -------------------------------------------------------------
// 6. AUTH / LOGIN FESTIVE SHOWCASE
// -------------------------------------------------------------

export const AuthFestiveShowcase: React.FC<{ activeTheme: GlobalThemeMode }> = ({ activeTheme }) => {
  if (activeTheme === 'classic') {
    return (
      <div className="rounded-2xl border border-[#D4AF37]/50 bg-gradient-to-r from-[#1F3123]/95 via-[#172640]/90 to-[#101C32]/95 p-4 flex items-center justify-between gap-4 shadow-xl">
        <div className="flex items-center gap-3.5 min-w-0">
          <ClassicLaurelCrest className="w-14 h-14 shrink-0" />
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-widest text-[#F4D77B]">
              Saint Fatima International School
            </div>
            <p className="text-sm font-display font-bold text-white leading-snug">
              YEAR 10 · CLASS 10 D ACADEMIC PORTAL
            </p>
            <p className="text-xs text-slate-200/90">
              IGCSE May/June 2027 · Cambridge, Pearson Edexcel &amp; Oxford AQA syllabus hub.
            </p>
          </div>
        </div>
        <ClassicCornerFiligree flip="tr" className="w-12 h-12 shrink-0 opacity-80" />
      </div>
    );
  }

  if (activeTheme === 'christmas') {
    return (
      <div className="rounded-2xl border border-[#F4D77B]/50 bg-gradient-to-r from-[#7F1D1D]/90 via-[#14532D]/90 to-[#0F3923]/95 p-4 flex items-center justify-between gap-4 shadow-xl">
        <div className="flex items-center gap-3.5 min-w-0">
          <SantaIllustration className="w-16 h-16 shrink-0" />
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-widest text-[#FDE68A] flex items-center gap-1.5">
              <span>🎄</span>
              <span>Class 10 D Christmas Edition</span>
            </div>
            <p className="text-sm font-display font-bold text-white leading-snug">
              Season&apos;s Greetings, Class 10 D!
            </p>
            <p className="text-xs text-white/90">
              Wishing our cohort warmth, joy, and academic success for IGCSE 2027.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <ChristmasTreeIllustration className="w-14 h-14" />
          <WrappedGiftIllustration className="w-8 h-8" color="#DC2626" ribbonColor="#FBBF24" />
        </div>
      </div>
    );
  }

  if (activeTheme === 'birthday') {
    return (
      <div className="rounded-2xl border border-pink-400/50 bg-gradient-to-r from-pink-900/90 via-purple-900/90 to-indigo-950/95 p-4 flex items-center justify-between gap-4 shadow-xl">
        <div className="flex items-center gap-3.5 min-w-0">
          <BirthdayCakeIllustration className="w-16 h-16 shrink-0" />
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-widest text-pink-200 flex items-center gap-1.5">
              <span>🎂</span>
              <span>Class 10 D Birthday Celebration Edition</span>
            </div>
            <p className="text-sm font-display font-bold text-white leading-snug">
              Happy Birthday, Class 10 D!
            </p>
            <p className="text-xs text-white/90">
              Honoring every milestone, birthday, and achievement of our Saint Fatima cohort.
            </p>
          </div>
        </div>
        <PartyBalloonsClusterIllustration className="w-14 h-20 shrink-0" />
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-[#D4AF37]/50 bg-gradient-to-r from-[#0F4C46]/90 via-[#13203E]/90 to-[#0B132B]/95 p-4 flex items-center justify-between gap-4 shadow-xl">
      <div className="flex items-center gap-3.5 min-w-0">
        <CrescentMoonIllustration className="w-16 h-16 shrink-0" />
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-widest text-[#F7DA7A] flex items-center gap-1.5">
            <span>🌙</span>
            <span>Ramadan Mubarak Edition</span>
          </div>
          <p className="text-sm font-display font-bold text-white leading-snug">
            Ramadan Kareem, Class 10 D!
          </p>
          <p className="text-xs text-white/90">
            A blessed, productive, and inspiring month for our Saint Fatima cohort.
          </p>
        </div>
      </div>
      <FanousLanternIllustration className="w-12 h-20 shrink-0" />
    </div>
  );
};

// -------------------------------------------------------------
// 7. TOPBAR PILL & COMPONENT TRIMS
// -------------------------------------------------------------

export const HeaderFestivePill: React.FC<{ activeTheme: GlobalThemeMode }> = ({ activeTheme }) => {
  if (activeTheme === 'classic') {
    return (
      <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#1F3123]/10 dark:bg-[#D4AF37]/15 border border-[#1F3123]/25 dark:border-[#D4AF37]/35 text-[11px] font-semibold text-[#1F3123] dark:text-[#F4D77B]">
        <span aria-hidden="true">🏛️</span>
        <span>Classic Mode</span>
      </span>
    );
  }

  if (activeTheme === 'christmas') {
    return (
      <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#B91C1C]/15 dark:bg-[#C81E3A]/30 border border-[#B91C1C]/40 dark:border-[#F8DC7C]/40 text-[11px] font-semibold text-[#9F1239] dark:text-[#F8DC7C] shadow-xs">
        <span aria-hidden="true">🎄</span>
        <span>Christmas Mode</span>
      </span>
    );
  }

  if (activeTheme === 'birthday') {
    return (
      <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-pink-500/15 dark:bg-pink-500/25 border border-pink-400/40 text-[11px] font-semibold text-pink-700 dark:text-pink-300 shadow-xs">
        <span aria-hidden="true">🎂</span>
        <span>Birthday Mode</span>
      </span>
    );
  }

  return (
    <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0F4C46]/15 dark:bg-[#D4AF37]/25 border border-[#D4AF37]/45 text-[11px] font-semibold text-[#0F4C46] dark:text-[#F7DA7A] shadow-xs">
      <span aria-hidden="true">🌙</span>
      <span>Ramadan Mode</span>
    </span>
  );
};

export const SidebarFestiveBanner: React.FC<{ activeTheme: GlobalThemeMode }> = ({ activeTheme }) => {
  if (activeTheme === 'classic') {
    return (
      <div className="mx-3 mt-2 mb-1 p-2.5 rounded-xl bg-[var(--bg-secondary)]/80 border border-[#D4AF37]/40 flex items-center gap-2.5">
        <ClassicLaurelCrest className="w-8 h-8 shrink-0" />
        <div className="min-w-0">
          <div className="text-[10px] uppercase font-bold tracking-wider text-[#9A7418] dark:text-[#F4D77B]">
            Saint Fatima Cohort
          </div>
          <div className="text-xs font-semibold truncate text-[var(--text-main)]">
            Class 10 D · Excellence
          </div>
        </div>
      </div>
    );
  }

  if (activeTheme === 'christmas') {
    return (
      <div className="mx-3 mt-2 mb-1 p-2.5 rounded-xl bg-gradient-to-r from-red-900/40 to-emerald-900/40 border border-[#F8DC7C]/40 flex items-center justify-between gap-2 shadow-xs">
        <div className="flex items-center gap-2 min-w-0">
          <ChristmasWreathIllustration className="w-8 h-8 shrink-0" />
          <div className="min-w-0">
            <div className="text-[10px] font-bold text-red-700 dark:text-red-300 uppercase tracking-wider">
              Merry Christmas!
            </div>
            <div className="text-xs font-semibold text-emerald-900 dark:text-emerald-200 truncate">
              Holiday Cheer in 10 D
            </div>
          </div>
        </div>
        <ChristmasTreeIllustration className="w-7 h-7 shrink-0" />
      </div>
    );
  }

  if (activeTheme === 'birthday') {
    return (
      <div className="mx-3 mt-2 mb-1 p-2.5 rounded-xl bg-gradient-to-r from-pink-500/15 to-amber-500/15 dark:from-pink-900/40 dark:to-purple-900/40 border border-pink-400/40 flex items-center justify-between gap-2 shadow-xs">
        <div className="flex items-center gap-2 min-w-0">
          <BirthdayCakeIllustration className="w-8 h-8 shrink-0" />
          <div className="min-w-0">
            <div className="text-[10px] font-bold text-pink-700 dark:text-pink-300 uppercase tracking-wider">
              Happy Birthday!
            </div>
            <div className="text-xs font-semibold text-purple-900 dark:text-purple-200 truncate">
              Celebration in 10 D
            </div>
          </div>
        </div>
        <PartyBalloonsClusterIllustration className="w-6 h-8 shrink-0" />
      </div>
    );
  }

  return (
    <div className="mx-3 mt-2 mb-1 p-2.5 rounded-xl bg-gradient-to-r from-teal-900/15 to-amber-500/15 dark:from-teal-950/50 dark:to-amber-950/50 border border-[#D4AF37]/45 flex items-center justify-between gap-2 shadow-xs">
      <div className="flex items-center gap-2 min-w-0">
        <FanousLanternIllustration className="w-6 h-10 shrink-0" />
        <div className="min-w-0">
          <div className="text-[10px] font-bold text-amber-800 dark:text-[#F7DA7A] uppercase tracking-wider">
            Ramadan Mubarak
          </div>
          <div className="text-xs font-semibold text-teal-900 dark:text-teal-200 truncate">
            Blessed Study Month
          </div>
        </div>
      </div>
      <CrescentMoonIllustration className="w-7 h-7 shrink-0" />
    </div>
  );
};
