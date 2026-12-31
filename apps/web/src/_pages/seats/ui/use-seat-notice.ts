'use client';
// SCR-010 좌석 화면의 운영 공지 훅(관제 명령 7, ADR-0437). 읽는 때·실패 규칙은 model/notice.ts의 운전자가 정하고, 이 파일은 브라우저 값만 넣는다.
// 대기 상태 파일 구간 0을 쿠키 없이·브라우저 캐시 없이 읽는다(공연 상세 sale-live.ts와 같은 요청). 화면을 떠나거나 꺼지면 멈춘다.
import { useEffect, useState } from 'react';
import { ORIGINS } from '@/shared/config/origins';
import { createSeatNotice, type NextNotice } from '../model/notice';

/** 한 번 받기의 시간 한도 [가정](넘으면 연결 실패와 같다: 직전 공지를 둔다) */
const SEAT_NOTICE_TIMEOUT_MS = 5000;

export interface ShownNotice {
  text: string;
  next: NextNotice | null;
}

export function useSeatNotice(eventId: string, enabled: boolean): ShownNotice | null {
  const [notice, setNotice] = useState<ShownNotice | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const reader = createSeatNotice({
      eventId,
      filesOrigin: ORIGINS.queueFiles,
      fetchFile: async (url, init) => {
        const r = await fetch(url, { ...init, signal: AbortSignal.timeout(SEAT_NOTICE_TIMEOUT_MS) });
        const body: unknown = r.status === 200 ? await r.json().catch(() => undefined) : undefined;
        return { status: r.status, body };
      },
      now: () => performance.now(),
      setTimer: (fn, ms) => {
        const t = window.setTimeout(fn, ms);
        return () => window.clearTimeout(t);
      },
      random: Math.random,
      hidden: () => document.visibilityState === 'hidden',
    });
    const off = reader.listen(() => {
      const text = reader.get();
      setNotice(text === null ? null : { text, next: reader.next() });
    });
    const onVisibility = () => reader.onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    reader.start();
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      off();
      reader.stop();
    };
  }, [eventId, enabled]);
  return enabled ? notice : null;
}
