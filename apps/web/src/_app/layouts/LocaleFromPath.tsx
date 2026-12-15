'use client';
// 맞는 경로가 없는 주소의 404는 주소마다 따로 그리지 않는 문서 한 장이라 서버가 언어를 모른다. 화면이 뜬 뒤 주소 앞머리(/en 등)나 고른 언어에 맞춰 문구를 바꾼다.
// Next.js가 이 부품을 모든 화면의 첫 JS에 넣으므로 여기에는 늦게 가져오는 한 줄만 둔다(document-locale.tsx).
import { startTransition, useEffect, useState, type ComponentType, type ReactNode } from 'react';

type Shell = ComponentType<{ children: ReactNode }>;

export function LocaleFromPath({ children }: { children: ReactNode }) {
  const [Shell, setShell] = useState<Shell>();
  useEffect(() => void import('./document-locale').then((m) => startTransition(() => setShell(() => m.shellOfDocument())), () => undefined), []);
  return Shell ? <Shell>{children}</Shell> : children;
}
