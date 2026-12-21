'use client';
// 소비자 웹의 밝게/어둡게 선택. 기본은 운영체제 테마이고, 푸터 스위치를 누르면 그 선택을 저장해 새로고침·다른 화면에서도 이어 간다.
// 실제 색은 html의 data-seed-user-color-scheme을 SEED 색 모드 스크립트와 같은 규칙으로 바꿔 입힌다. 첫 그림 전에는 public/theme-preference.js가 맡는다.
import { useCallback, useSyncExternalStore } from 'react';

export type ThemeMode = 'light' | 'dark';
export const THEME_STORAGE_KEY = 'peaket.theme';
export const THEME_EVENT = 'peaket-theme-change';

export function themeFromScheme(scheme: string | undefined, fallback: ThemeMode = 'light'): ThemeMode {
  return scheme === 'dark' || scheme === 'light' ? scheme : fallback;
}

export function readStoredTheme(storage: Pick<Storage, 'getItem'> | null): ThemeMode | null {
  if (!storage) return null;
  try {
    const value = storage.getItem(THEME_STORAGE_KEY);
    return value === 'dark' || value === 'light' ? value : null;
  } catch {
    return null;
  }
}

export function currentTheme(): ThemeMode {
  if (typeof document === 'undefined') return 'light';
  return themeFromScheme(document.documentElement.dataset.seedUserColorScheme);
}

export function writeThemeMode(mode: ThemeMode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.seedUserColorScheme = mode;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    /* 저장소를 막은 브라우저에서도 이 화면의 전환은 유지한다 */
  }
  window.dispatchEvent(new Event(THEME_EVENT));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(THEME_EVENT, onChange);
  window.addEventListener('storage', onChange);
  const media = window.matchMedia?.('(prefers-color-scheme: dark)');
  media?.addEventListener?.('change', onChange);
  return () => {
    window.removeEventListener(THEME_EVENT, onChange);
    window.removeEventListener('storage', onChange);
    media?.removeEventListener?.('change', onChange);
  };
}

export function useThemeMode(): { theme: ThemeMode; toggleTheme: () => void } {
  const theme = useSyncExternalStore<ThemeMode>(subscribe, currentTheme, () => 'light');
  const toggleTheme = useCallback(() => {
    const next: ThemeMode = currentTheme() === 'dark' ? 'light' : 'dark';
    writeThemeMode(next);
  }, []);
  return { theme, toggleTheme };
}
