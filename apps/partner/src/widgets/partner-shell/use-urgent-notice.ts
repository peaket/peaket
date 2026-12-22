'use client';
// 긴급 공지 팝업을 띄우고 닫는다(ADR-0518 결정 5·6, d5 §3.2). 무엇을 띄울지는 서버가 고른다(읽지 않은 수의 urgent).
// - 뜬 공지는 사람이 닫을 때까지 바뀌지도 사라지지도 않는다. 닫으면 기다리던 새 공지가 바로 뜬다.
// - 닫으면 그 공지만 읽음으로 보낸다. 읽음이 실패해도 이 화면에서는 같은 공지를 다시 띄우지 않는다.
import { useState } from 'react';
import type { PartnerNotification } from '@peaket/api-client/model';

export function useUrgentNotice(latest: PartnerNotification | null, onRead: (id: string) => void): { shown: PartnerNotification | null; close: () => void } {
  const [shown, setShown] = useState<PartnerNotification | null>(null);
  const [closedIds, setClosedIds] = useState<readonly string[]>([]);
  if (shown === null && latest !== null && !closedIds.includes(latest.notificationId)) setShown(latest);

  const close = () => {
    if (shown === null) return;
    setClosedIds((ids) => [...ids, shown.notificationId]);
    setShown(null);
    onRead(shown.notificationId);
  };
  return { shown, close };
}
