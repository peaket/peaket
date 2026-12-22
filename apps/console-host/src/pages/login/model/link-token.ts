// 메일 링크의 URL 조각 토큰(#token=) 읽기(초대 수락·잠금 해제, d5 §7.1, docs/features/identity.md §8 'URL 조각의 비밀 처리').
// 화면이 그려지면 바로 주소에서 지워 방문 기록·화면 공유·뒤로 가기에 남지 않게 한다. 토큰은 메모리에만 둔다.
import { useEffect, useState } from 'react';

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export function tokenOfHash(hash: string): string | null {
  const value = new URLSearchParams(hash.replace(/^#/, '')).get('token');
  return value !== null && TOKEN.test(value) ? value : null;
}

export function stripHash(w: Pick<Window, 'location' | 'history'>): void {
  if (w.location.hash !== '') w.history.replaceState(w.history.state, '', `${w.location.pathname}${w.location.search}`);
}

/** 링크 토큰(꼴이 틀리거나 없으면 null). 읽기는 처음 한 번이고, 지우기는 그린 뒤 한다(StrictMode가 두 번 그려도 토큰을 잃지 않는다) */
export function useLinkToken(): string | null {
  const [token] = useState(() => tokenOfHash(window.location.hash));
  useEffect(() => stripHash(window), []);
  return token;
}
