'use client';

import { Monitor, Moon, Sun } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Segmented } from '@/components/ui';
import { THEME_KEY } from './theme-script';

export type ThemePref = 'system' | 'light' | 'dark';
const KEY = THEME_KEY;

function read(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

function apply(pref: ThemePref) {
  const root = document.documentElement;
  if (pref === 'system') delete root.dataset.theme;
  else root.dataset.theme = pref;
}

export function useTheme(): [ThemePref, (p: ThemePref) => void] {
  const [pref, setPref] = useState<ThemePref>('system');
  useEffect(() => setPref(read()), []);
  const update = useCallback((p: ThemePref) => {
    setPref(p);
    apply(p);
    try {
      if (p === 'system') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, p);
    } catch {
      // Storage can be unavailable (private mode); the theme still applies for this page.
    }
  }, []);
  return [pref, update];
}

export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const [pref, setPref] = useTheme();
  return (
    <Segmented<ThemePref>
      label="Theme"
      value={pref}
      onChange={setPref}
      className={compact ? 'w-full' : undefined}
      options={[
        { value: 'system', label: compact ? '' : 'System', icon: Monitor, title: 'System' },
        { value: 'light', label: compact ? '' : 'Light', icon: Sun, title: 'Light' },
        { value: 'dark', label: compact ? '' : 'Dark', icon: Moon, title: 'Dark' },
      ]}
    />
  );
}
