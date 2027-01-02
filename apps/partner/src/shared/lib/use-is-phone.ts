'use client';
// 휴대폰 폭인가(d5 §3.9). 모양만 가리면 되는 곳은 CSS(max-md:hidden)로 하고, 휴대폰에서 아예 읽지 않아야 하는 화면만 이것을 쓴다.
import { useSyncExternalStore } from 'react';

/** Tailwind md(768px) 미만 */
const PHONE = '(max-width: 767.98px)';

function subscribe(onChange: () => void) {
  const query = window.matchMedia(PHONE);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

/** 서버에서 그릴 때는 폭을 몰라 null이다 */
export const useIsPhone = (): boolean | null => useSyncExternalStore<boolean | null>(subscribe, () => window.matchMedia(PHONE).matches, () => null);
