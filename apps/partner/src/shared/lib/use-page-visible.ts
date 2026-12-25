'use client';
// 이 탭이 지금 보이는가. 숨긴 탭에서 늦춰 묻는 주기 조회가 쓴다(docs/frontend.md §4.4.6).
import { useSyncExternalStore } from 'react';

function subscribe(onChange: () => void): () => void {
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
}

export const usePageVisible = (): boolean => useSyncExternalStore(subscribe, () => document.visibilityState !== 'hidden', () => true);
