import { appStorage } from '../utils/demoMode';
import React, { useState, useEffect } from 'react';
import { useSquash } from '../context/SquashContext';
import { LETTY_TIP_ITEMS } from '../data/lettyTips';
import { RefreshCw, X, BookOpen, Smartphone } from 'lucide-react';

interface LettyBannerProps {
  customMessage?: string;
  variant?: 'home' | 'match' | 'tips' | 'victory';
  onOpenHowToPlay?: () => void;
  onOpenHowToUseApp?: () => void;
}

// Settings > About > "Restore Welcome Banner" needs to bring this banner back without a
// full page reload — this component only reads localStorage once, on mount, so a plain
// removeItem() from elsewhere wouldn't be noticed by an already-mounted
// instance. Broadcasting this event lets it react live instead.
export const WELCOME_BANNER_RESTORED_EVENT = 'letty:welcome-banner-restored';

export const LettyBanner: React.FC<LettyBannerProps> = ({
  customMessage,
  variant = 'home',
  onOpenHowToPlay,
  onOpenHowToUseApp,
}) => {
  const { settings } = useSquash();
  const [tipIndex, setTipIndex] = useState(0);
  const [isDismissed, setIsDismissed] = useState<boolean>(false);

  useEffect(() => {
    try {
      setIsDismissed(appStorage().getItem('welcomeBannerDismissed') === 'true');
    } catch { /* The welcome banner also works when storage is blocked. */ }

    const handleRestore = () => setIsDismissed(false);
    window.addEventListener(WELCOME_BANNER_RESTORED_EVENT, handleRestore);
    return () => window.removeEventListener(WELCOME_BANNER_RESTORED_EVENT, handleRestore);
  }, []);

  const handleDismiss = () => {
    try { appStorage().setItem('welcomeBannerDismissed', 'true'); } catch { /* Keep dismissal in memory. */ }
    setIsDismissed(true);
  };

  if (settings.showMascotTips === false && variant === 'tips') {
    return null;
  }

  // If onboarding banner was dismissed by tapping X, hide home variant
  if (variant === 'home' && isDismissed) {
    return null;
  }

  const nextTip = () => {
    setTipIndex((prev) => (prev + 1) % LETTY_TIP_ITEMS.length);
  };

  // Dedicated compact live match status bar
  if (variant === 'match') {
    return (
      <div className="ios-glass-card rounded-xl p-2.5 mb-3 border border-slate-200/80 shadow-2xs flex items-center space-x-3 bg-gradient-to-r from-white via-amber-50/20 to-slate-50">
        <div className="w-9 h-9 rounded-lg overflow-hidden shadow-xs ring-1 ring-amber-500/30 bg-slate-100 flex-shrink-0">
          <img
            src="/assets/letty_play.png"
            alt="Letty Play"
            className="w-full h-full object-cover"
          />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-xs font-bold text-slate-800 leading-tight">
            {customMessage || LETTY_TIP_ITEMS[0].text}
          </p>
        </div>
      </div>
    );
  }

  // Functional Onboarding Banner: New to Letty? + Dual Action Buttons + 44x44px Touch Dismiss X
  if (variant === 'home') {
    return (
      <div className="relative rounded-3xl p-4 min-h-[110px] overflow-hidden bg-gradient-to-r from-amber-500 via-amber-400 to-amber-500 text-slate-950 shadow-lg border border-amber-300/80 flex items-center mb-4 z-10">
        {/* Ambient background glow */}
        <div className="absolute left-0 top-0 bottom-0 w-32 bg-white/20 rounded-full blur-xl pointer-events-none" />

        {/* Letty peeking from far left edge */}
        <div className="absolute -left-1 bottom-0 h-full flex items-end z-10 pointer-events-none">
          <img
            src="/assets/letty_wants_to_play.png"
            alt="Letty Peeking"
            className="h-[110px] w-auto object-contain drop-shadow-md"
          />
        </div>

        {/* Dismiss Button X (44x44px touch area compliant with Apple HIG) */}
        <button
          onClick={handleDismiss}
          className="absolute top-1 right-1 z-30 w-11 h-11 flex items-center justify-center text-slate-950/70 hover:text-slate-950 transition-colors"
          aria-label="Dismiss welcome message"
          title="Dismiss banner"
        >
          <X className="w-4 h-4 stroke-[2.5]" />
        </button>

        {/* Text & Dual Action Content */}
        <div className="pl-14 sm:pl-16 pr-8 flex-1 z-20 space-y-1">
          <h2 className="text-base sm:text-lg font-black text-slate-950 leading-tight tracking-tight">
            New to Letty?
          </h2>
          <p className="text-[11px] font-bold text-slate-950/80 leading-tight">
            Learn squash rules or check how to referee with the app.
          </p>

          {/* Equal Secondary Outline Action Buttons (Identical Outline Navy Style) */}
          <div className="pt-1 flex items-center space-x-2 flex-wrap gap-y-1.5">
            {onOpenHowToPlay && (
              <button
                onClick={onOpenHowToPlay}
                className="py-1.5 px-3 bg-transparent hover:bg-slate-950/10 text-slate-950 border border-slate-950/80 font-black text-[11px] rounded-xl shadow-2xs inline-flex items-center space-x-1.5 transition-all active:scale-95"
              >
                <BookOpen className="w-3.5 h-3.5 text-slate-950 stroke-[2.5]" />
                <span>How to Play Squash?</span>
              </button>
            )}

            {onOpenHowToUseApp && (
              <button
                onClick={onOpenHowToUseApp}
                className="py-1.5 px-3 bg-transparent hover:bg-slate-950/10 text-slate-950 border border-slate-950/80 font-black text-[11px] rounded-xl shadow-2xs inline-flex items-center space-x-1.5 transition-all active:scale-95"
              >
                <Smartphone className="w-3.5 h-3.5 text-slate-950 stroke-[2.5]" />
                <span>How to Use App?</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const currentItem = LETTY_TIP_ITEMS[tipIndex];

  const getCategoryStyle = (cat: string) => {
    switch (cat) {
      case 'RULE':
        return 'bg-slate-900 text-amber-400 border border-slate-800';
      case 'TACTIC':
        return 'bg-emerald-100 text-emerald-900 border border-emerald-200';
      case 'FACT':
        return 'bg-purple-100 text-purple-900 border border-purple-200';
      default:
        return 'bg-slate-100 text-slate-800';
    }
  };

  // Clean Standalone Letty Tips Card
  return (
    <div className="ios-card rounded-2xl p-4 mb-4 border border-slate-200/90 shadow-md bg-gradient-to-br from-white via-slate-50 to-amber-50/40 overflow-hidden relative">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center space-x-2">
          <span className="text-[10px] font-black uppercase tracking-wider text-slate-950 bg-amber-400 px-2.5 py-1 rounded-lg shadow-2xs">
            Tips from Letty
          </span>
          <span className={`text-[9px] font-extrabold px-2.5 py-1 rounded-lg uppercase tracking-wider ${getCategoryStyle(currentItem.category)}`}>
            {currentItem.categoryLabel}
          </span>
        </div>

        <button
          onClick={nextTip}
          className="text-slate-400 hover:text-slate-900 transition-colors p-1.5 rounded-lg hover:bg-slate-100"
          title="Next Tip or Fact"
        >
          <RefreshCw className="w-4 h-4" />
        </button>
      </div>

      <div className="flex items-center justify-between pt-1">
        {/* Tip Content */}
        <div className="flex-1 min-w-0 pr-1 z-10 space-y-1">
          <h4 className="text-xs font-black text-slate-900 leading-tight">
            {currentItem.title}
          </h4>
          <p className="text-[11px] font-medium text-slate-600 leading-relaxed">
            {customMessage || currentItem.text}
          </p>
        </div>

        {/* Mascot Image on FAR RIGHT */}
        <div className="w-28 h-28 sm:w-32 sm:h-32 flex-shrink-0 pointer-events-none -mr-3 sm:-mr-4 -my-3 flex items-center justify-end z-20">
          <img
            src="/assets/letty_think.png"
            alt="Letty Thinking"
            className="w-full h-full object-contain drop-shadow-sm"
          />
        </div>
      </div>
    </div>
  );
};
