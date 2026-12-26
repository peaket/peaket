'use client';
// 자동 저장을 도는 때: 정한 주기마다, 탭이 가려질 때, 문서를 떠날 때, 화면에서 빠질 때(ADR-0607 결정 2).
import { useEffect, useSyncExternalStore } from 'react';
import type { DraftAutosave, SaveState } from '../model/autosave.ts';
import { AUTOSAVE_MS } from '../model/record.ts';

const IDLE: SaveState = { status: 'idle' };

export function useAutosave(autosave: DraftAutosave): SaveState {
  useEffect(() => {
    const flush = () => void autosave.flush();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    const timer = setInterval(flush, AUTOSAVE_MS);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [autosave]);
  return useSyncExternalStore(autosave.subscribe, autosave.getState, () => IDLE);
}
