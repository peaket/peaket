'use client';
// 운영 공지에 붙는 다음 안내 시각(ADR-0709). 문장은 서버가 네 언어로 채워 주고, 그 시각이 되면 거둔다.
import { useEffect, useState } from 'react';
import { useLocale } from '@/shared/i18n/jsx/host';
import type { NextNotice } from '../model/notice';

export interface NextNoticeTextProps {
  next: NextNotice;
}

export function NextNoticeText({ next }: NextNoticeTextProps) {
  const locale = useLocale();
  const { atMs, texts } = next;
  const [isPassed, setPassed] = useState(() => atMs <= Date.now());
  useEffect(() => {
    const leftMs = atMs - Date.now();
    setPassed(leftMs <= 0);
    if (leftMs <= 0) return;
    const timer = window.setTimeout(() => setPassed(true), leftMs);
    return () => window.clearTimeout(timer);
  }, [atMs]);
  return isPassed ? null : (
    <span className="block" lang={locale}>
      {texts[locale]}
    </span>
  );
}
