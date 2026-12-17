import React from 'react';
import {
  Award,
  BookOpen,
  CheckCircle2,
  Compass,
  Crown,
  Flame,
  GraduationCap,
  Heart,
  Medal,
  Rocket,
  Share2,
  ShieldCheck,
  Sparkles,
  Star,
  Target,
  Trophy,
  Users,
  Zap,
} from 'lucide-react';
import type { BadgeRarity } from '../types';

export const BADGE_ICON_OPTIONS: Array<{ key: string; label: string }> = [
  { key: 'Award', label: 'Award' },
  { key: 'Crown', label: 'Crown' },
  { key: 'Trophy', label: 'Trophy' },
  { key: 'Star', label: 'Star' },
  { key: 'Sparkles', label: 'Sparkles' },
  { key: 'Medal', label: 'Medal' },
  { key: 'ShieldCheck', label: 'Shield' },
  { key: 'Flame', label: 'Flame' },
  { key: 'Rocket', label: 'Rocket' },
  { key: 'Heart', label: 'Heart' },
  { key: 'BookOpen', label: 'Book' },
  { key: 'GraduationCap', label: 'Scholar' },
  { key: 'Zap', label: 'Lightning' },
  { key: 'Target', label: 'Target' },
  { key: 'Compass', label: 'Compass' },
];

export function renderBadgeIcon(iconName: string | undefined, className = 'w-5 h-5') {
  switch (iconName) {
    case 'Crown':
      return <Crown className={className} />;
    case 'Trophy':
      return <Trophy className={className} />;
    case 'Star':
      return <Star className={className} />;
    case 'Sparkles':
      return <Sparkles className={className} />;
    case 'Medal':
      return <Medal className={className} />;
    case 'ShieldCheck':
      return <ShieldCheck className={className} />;
    case 'Flame':
      return <Flame className={className} />;
    case 'Rocket':
      return <Rocket className={className} />;
    case 'Heart':
      return <Heart className={className} />;
    case 'BookOpen':
      return <BookOpen className={className} />;
    case 'GraduationCap':
      return <GraduationCap className={className} />;
    case 'Zap':
      return <Zap className={className} />;
    case 'Target':
      return <Target className={className} />;
    case 'Compass':
      return <Compass className={className} />;
    case 'CheckCircle2':
      return <CheckCircle2 className={className} />;
    case 'Users':
      return <Users className={className} />;
    case 'Share2':
      return <Share2 className={className} />;
    default:
      return <Award className={className} />;
  }
}

export function getRarityStyle(rarity: BadgeRarity | undefined): {
  label: string;
  badgeClass: string;
  cardClass: string;
  iconBgClass: string;
} {
  switch (rarity) {
    case 'legendary':
      return {
        label: 'Legendary',
        badgeClass:
          'bg-gradient-to-r from-[#0B1B3A] to-[#132954] text-[#F3D37A] border border-[#D4AF37]',
        cardClass:
          'border-[#D4AF37]/70 bg-gradient-to-br from-[#0B1B3A]/[0.06] via-[#D4AF37]/[0.08] to-transparent dark:from-[#0B1B3A]/60 dark:via-[#D4AF37]/10',
        iconBgClass: 'bg-[#0B1B3A] text-[#F3D37A] border border-[#D4AF37]/60',
      };
    case 'epic':
      return {
        label: 'Epic',
        badgeClass: 'bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border border-purple-300 dark:border-purple-700',
        cardClass: 'border-purple-300 dark:border-purple-800/80 bg-purple-50/50 dark:bg-purple-950/20',
        iconBgClass: 'bg-purple-600 text-white border border-purple-400/50',
      };
    case 'rare':
      return {
        label: 'Rare',
        badgeClass: 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-300 dark:border-blue-700',
        cardClass: 'border-blue-300 dark:border-blue-800/80 bg-blue-50/50 dark:bg-blue-950/20',
        iconBgClass: 'bg-blue-600 text-white border border-blue-400/50',
      };
    default:
      return {
        label: 'Common',
        badgeClass: 'bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 border border-slate-300 dark:border-zinc-700',
        cardClass: 'border-slate-300 dark:border-zinc-700 bg-slate-50/70 dark:bg-zinc-900',
        iconBgClass: 'bg-slate-700 text-white border border-slate-500/40',
      };
  }
}
