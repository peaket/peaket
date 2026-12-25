'use client';
// 내가 읽지 않은 파트너 알림 수(ADR-0509 결정 7). 화면이 보일 때만 1분마다 묻고, 다시 보이면 바로 묻는다.
// 자동 조회는 사람 입력이 아니다. 401은 partnerApi의 세션 규칙이 다룬다(ADR-0505).
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PartnerNotificationUnreadCount } from '@peaket/api-client/model';
import { afterContent } from '@/shared/lib/after-content';

const POLL_MS = 60_000;

export interface UnreadCount {
  /** 한 번도 읽지 못했으면 null. 읽은 뒤의 조회가 실패하면 직전 수를 둔다 */
  unread: PartnerNotificationUnreadCount | null;
  setUnread: (next: PartnerNotificationUnreadCount) => void;
  /** 지금 다시 묻는다 */
  refresh: () => void;
}

export function useUnreadCount(enabled: boolean): UnreadCount {
  const [unread, setUnread] = useState<PartnerNotificationUnreadCount | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const refresh = useCallback(() => {
    // 앞선 물음의 늦은 답이 새 답을 덮지 않게 끊는다
    abortRef.current?.abort();
    const abort = new AbortController();
    abortRef.current = abort;
    readUnreadCount(abort.signal).then(
      (next) => {
        if (!abort.signal.aborted) setUnread(next);
      },
      () => undefined, // 직전 수를 그대로 두고 다음 주기에 다시 묻는다
    );
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const sync = () => {
      clearInterval(timer);
      if (document.visibilityState !== 'visible') return;
      refresh();
      timer = setInterval(refresh, POLL_MS);
    };
    document.addEventListener('visibilitychange', sync);
    sync();
    return () => {
      document.removeEventListener('visibilitychange', sync);
      clearInterval(timer);
      abortRef.current?.abort();
    };
  }, [enabled, refresh]);

  return { unread, setUnread, refresh };
}

// API 실행부는 늦게 가져온다(첫 화면 JS 예산, docs/frontend.md §5.8)
async function readUnreadCount(signal: AbortSignal): Promise<PartnerNotificationUnreadCount> {
  await afterContent();
  const { partnerApi, OPERATIONS } = await import('@/shared/api');
  return partnerApi().request<PartnerNotificationUnreadCount>(OPERATIONS.getPartnerNotificationUnreadCount, { signal });
}
