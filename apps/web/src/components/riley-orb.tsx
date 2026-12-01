'use client';

import { cx } from './ui';

export type OrbState = 'connecting' | 'initializing' | 'listening' | 'thinking' | 'speaking' | 'idle';

/**
 * Riley's presence: breathes while listening, shows a spinning ring while thinking,
 * and scales with the real output volume while speaking. Motion is disabled for
 * users who prefer reduced motion; the state is always also written as text.
 */
export function RileyOrb({ state, volume = 0, size = 176 }: { state: OrbState; volume?: number; size?: number }) {
  const speaking = state === 'speaking';
  const scale = speaking ? 1 + Math.min(1, volume * 2.2) * 0.14 : undefined;
  return (
    <div className="relative grid place-items-center" style={{ width: size * 1.45, height: size * 1.45 }} aria-hidden>
      {(state === 'listening' || state === 'idle') && (
        <>
          <span className="orb-ripple absolute rounded-full" style={{ inset: size * 0.22 }} />
          <span className="orb-ripple absolute rounded-full [animation-delay:1.3s]" style={{ inset: size * 0.22 }} />
        </>
      )}
      {state === 'thinking' && <span className="orb-ring absolute rounded-full" style={{ inset: size * 0.13 }} />}
      {speaking && (
        <span
          className="absolute rounded-full bg-[#3b82f6] blur-2xl transition-opacity"
          style={{ inset: size * 0.2, opacity: 0.25 + Math.min(1, volume * 2) * 0.35 }}
        />
      )}
      <div
        className={cx('orb relative rounded-full')}
        data-state={state}
        style={{ width: size, height: size, transform: scale ? `scale(${scale})` : undefined }}
      />
    </div>
  );
}
