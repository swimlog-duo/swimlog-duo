import React from 'react';
import splashDarkBg from '../../assets/images/aquvia_splash_dark_1796208466495.jpg';
import splashLightBg from '../../assets/images/aquvia_splash_light_1796208466380.jpg';
import waveDarkBg from '../../assets/images/aquvia_wave_dark_1796208468950.jpg';
import waveLightBg from '../../assets/images/aquvia_wave_light_1796208471321.jpg';

interface AquviaWaterBackdropProps {
  variant: 'splash' | 'wave';
}

export const AquviaWaterBackdrop: React.FC<AquviaWaterBackdropProps> = ({ variant }) => {
  const isSplash = variant === 'splash';
  const lightSrc = isSplash ? splashLightBg : waveLightBg;
  const darkSrc = isSplash ? splashDarkBg : waveDarkBg;

  return (
    <div
      aria-hidden="true"
      className="no-print pointer-events-none fixed inset-0 z-0 overflow-hidden select-none bg-[var(--bg-canvas)]"
    >
      {/* Light Mode: PURE × GRAPHITE Water Splash / Silky Liquid Wave */}
      <div className="absolute inset-0 dark:hidden">
        <img
          src={lightSrc}
          alt=""
          referrerPolicy="no-referrer"
          draggable={false}
          className={`h-full w-full object-cover object-center ${
            isSplash ? 'opacity-95' : 'opacity-85'
          }`}
        />
        <div
          className={`absolute inset-0 ${
            isSplash
              ? 'bg-gradient-to-b from-white/10 via-transparent to-[#f4f6f9]/45'
              : 'bg-[#f4f6f9]/25'
          }`}
        />
      </div>

      {/* Dark Mode: OBSIDIAN × DEEP FLOW Water Splash / Silky Liquid Wave */}
      <div className="absolute inset-0 hidden dark:block">
        <img
          src={darkSrc}
          alt=""
          referrerPolicy="no-referrer"
          draggable={false}
          className={`h-full w-full object-cover object-center ${
            isSplash ? 'opacity-95' : 'opacity-80'
          }`}
        />
        <div
          className={`absolute inset-0 ${
            isSplash
              ? 'bg-gradient-to-b from-black/15 via-transparent to-[#030508]/60'
              : 'bg-[#030508]/35'
          }`}
        />
      </div>
    </div>
  );
};
