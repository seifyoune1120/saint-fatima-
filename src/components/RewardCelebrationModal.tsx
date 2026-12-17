import React from 'react';
import { Crown, Sparkles, Trophy, X } from 'lucide-react';
import type { RewardCelebrationPayload } from '../types';
import { getRarityStyle, renderBadgeIcon } from './BadgeVisuals';

interface RewardCelebrationModalProps {
  reward: RewardCelebrationPayload;
  onClose: () => void;
  onViewLeaderboard: () => void;
}

export const RewardCelebrationModal: React.FC<RewardCelebrationModalProps> = ({
  reward,
  onClose,
  onViewLeaderboard,
}) => {
  const hasBadges = reward.badges && reward.badges.length > 0;
  const hasPositivePoints = reward.pointsDelta > 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Achievement Celebration"
      className="fixed inset-0 z-50 bg-[#07132B]/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="relative w-full max-w-lg rounded-3xl bg-gradient-to-b from-[#0B1B3A] via-[#0B1B3A] to-[#07132B] border-2 border-[#D4AF37] text-white p-6 sm:p-8 shadow-2xl overflow-hidden">
        {/* Decorative Animated Sparkles */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute -top-10 -left-10 w-40 h-40 rounded-full bg-[#D4AF37]/20 blur-2xl animate-pulse" />
          <div className="absolute -bottom-10 -right-10 w-44 h-44 rounded-full bg-blue-500/20 blur-2xl animate-pulse" />
          <Sparkles className="w-5 h-5 text-[#F3D37A] absolute top-6 left-7 animate-bounce" />
          <Sparkles className="w-4 h-4 text-[#D4AF37] absolute top-14 right-12 animate-pulse" />
          <Sparkles className="w-4 h-4 text-[#F3D37A] absolute bottom-16 left-10 animate-pulse" />
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close celebration"
          className="absolute top-4 right-4 p-2 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="relative z-10 text-center space-y-5">
          {/* Emblem */}
          <div className="mx-auto w-20 h-20 rounded-2xl bg-gradient-to-br from-[#D4AF37] to-[#9A7418] text-[#07132B] flex items-center justify-center shadow-lg shadow-[#D4AF37]/30 animate-bounce">
            {hasBadges ? (
              renderBadgeIcon(reward.badges[0].icon, 'w-10 h-10')
            ) : (
              <Crown className="w-10 h-10" />
            )}
          </div>

          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#D4AF37]/20 border border-[#D4AF37]/50 text-[#F3D37A] text-[11px] font-bold tracking-wider uppercase">
              <Sparkles className="w-3.5 h-3.5" />
              <span>
                {hasBadges && hasPositivePoints
                  ? 'Points & Badge Unlocked!'
                  : hasBadges
                    ? reward.badges.length > 1
                      ? `${reward.badges.length} Badges Unlocked!`
                      : 'New Badge Unlocked!'
                    : 'Achievement Points Awarded!'}
              </span>
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-white">
              Congratulations!
            </h2>
            <p className="text-xs text-slate-300">
              Recognized by <span className="font-semibold text-[#F3D37A]">{reward.adminName}</span>
            </p>
          </div>

          {/* Points Earned Box */}
          {hasPositivePoints && (
            <div className="rounded-2xl bg-white/10 border border-[#D4AF37]/40 p-4 flex items-center justify-around gap-3">
              <div>
                <div className="text-[11px] uppercase tracking-wider text-slate-300">Earned</div>
                <div className="font-mono text-2xl font-bold text-[#F3D37A] tabular-nums">
                  +{reward.pointsDelta} pts
                </div>
              </div>
              <div className="h-10 w-px bg-white/15" />
              <div>
                <div className="text-[11px] uppercase tracking-wider text-slate-300">New Balance</div>
                <div className="font-mono text-2xl font-bold text-white tabular-nums">
                  {reward.newBalance} pts
                </div>
              </div>
            </div>
          )}

          {/* Badges List */}
          {hasBadges && (
            <div className="space-y-2.5 text-left max-h-56 overflow-y-auto pr-1">
              {reward.badges.map((b) => {
                const rarityStyle = getRarityStyle(b.rarity);
                return (
                  <div
                    key={b.id}
                    className="rounded-2xl bg-white/10 border border-[#D4AF37]/40 p-3.5 flex items-start gap-3"
                  >
                    <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${rarityStyle.iconBgClass}`}>
                      {renderBadgeIcon(b.icon, 'w-5 h-5')}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-display text-sm font-bold text-white">{b.name}</span>
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${rarityStyle.badgeClass}`}>
                          {rarityStyle.label}
                        </span>
                      </div>
                      <p className="text-xs text-slate-200 mt-1 leading-relaxed">
                        {b.personalMessage || b.description}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Reason / Personal Message when points-only */}
          {reward.reason && !hasBadges && (
            <div className="rounded-xl bg-white/10 border border-white/15 px-4 py-3 text-xs text-slate-100 leading-relaxed">
              "{reward.reason}"
            </div>
          )}

          {/* Actions */}
          <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
            <button
              type="button"
              onClick={onViewLeaderboard}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#D4AF37] hover:bg-[#e1bd4a] text-[#07132B] text-xs font-bold transition-colors"
            >
              <Trophy className="w-4 h-4" />
              <span>View Leaderboard & Badges</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold transition-colors"
            >
              Awesome!
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
