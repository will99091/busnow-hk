import { useCallback, useEffect, useState } from 'react';

export type ThemeMode = 'system' | 'light' | 'dark';
export type TimeFormat = '12h' | '24h';
export type EtaDisplayMode = 'countdown' | 'clock';
export type RouteVariantMode = 'expanded' | 'grouped';

export interface AppSettings {
  theme: ThemeMode;
  timeFormat: TimeFormat;
  etaMode: EtaDisplayMode;
  routeVariantMode: RouteVariantMode;
}

const SETTINGS_KEY = 'busnow_settings_v1';

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  timeFormat: '12h',
  etaMode: 'countdown',
  routeVariantMode: 'expanded',
};

function readSettings(): AppSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      theme:
        parsed.theme === 'light' || parsed.theme === 'dark' || parsed.theme === 'system'
          ? parsed.theme
          : DEFAULT_SETTINGS.theme,
      timeFormat: parsed.timeFormat === '24h' ? '24h' : '12h',
      etaMode: parsed.etaMode === 'clock' ? 'clock' : 'countdown',
      routeVariantMode: parsed.routeVariantMode === 'grouped' ? 'grouped' : 'expanded',
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function applyThemeToDocument(theme: ThemeMode) {
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  const isDark = theme === 'dark' || (theme === 'system' && prefersDark);

  document.documentElement.classList.toggle('dark', isDark);
  document.documentElement.style.colorScheme = isDark ? 'dark' : 'light';

  // Update theme-color meta so iOS status bar matches manual light/dark choice immediately
  const color = isDark ? '#000000' : '#EBEBF0';
  let meta = document.querySelector('meta[name="theme-color"][data-dynamic="true"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    meta.setAttribute('data-dynamic', 'true');
    document.head.appendChild(meta);
  }
  meta.setAttribute('content', color);
}

export function useAppSettings() {
  const [settings, setSettings] = useState<AppSettings>(() => readSettings());

  useEffect(() => {
    applyThemeToDocument(settings.theme);
    if (settings.theme !== 'system') return;

    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyThemeToDocument('system');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [settings.theme]);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  return { settings, updateSettings };
}
