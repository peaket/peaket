'use client';
// 머리 알림 버튼·작은 알림 확인 창의 값(SCR-072, d5 §3.1·§5.36). 읽기와 읽음 처리는 entities/notification/browser.ts에 있고, 알림함과 같은 캐시다.
// - 안 읽은 수는 로그인한 셸이 붙을 때와 화면이 다시 보일 때, 받은 지 30초가 지났으면 읽는다(폴링하지 않는다, d5 §5.36 '머리 배지').
// - 팝오버를 열면 최근 알림 5건을 읽는다. 항목을 누르면 낙관적으로 읽음으로 바꾸고 POST 뒤 허용한 내부 경로로 간다. 실패하면 되돌린다.
// - 첫 화면 JS 예산을 줄이려고 늦게 싣는다(docs/frontend.md §5.8).
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { WebShellNotificationItem, WebShellNotifications } from '@peaket/ds/WebShell';
import { useLateQuery } from '@peaket/api-client/query/late';
import type { NotificationItem } from '@/entities/notification';
import { isUnauthorizedError } from '@/shared/api/refresh';
import { ORIGINS } from '@/shared/config/origins';
import { openHref } from '@/shared/lib/document-navigator';

const PATH = '/my/notifications';
const LOGIN_NEEDED = '로그인이 필요합니다. 다시 로그인해 주세요.';

const loadBrowser = () => import('@/entities/notification/browser');
const loadCount = async () => (await loadBrowser()).lateUnreadCount();
const loadRecent = async () => (await loadBrowser()).lateRecentNotifications();

/** 머리 알림 버튼에 넘길 값. enabled=false(비로그인·미리보기)면 null */
export function useHeaderNotifications(enabled: boolean): WebShellNotifications | null {
  const router = useRouter();
  const isLive = enabled && ORIGINS.api !== '';
  const [isOpened, setIsOpened] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  // 머리 배지는 조용히 갱신한다. 실패해도 지난 값이 남고 화면 흐름을 막지 않는다
  const count = useLateQuery('', isLive ? loadCount : null);
  const recent = useLateQuery('', isLive && isOpened ? loadRecent : null);
  const items = recent.status === 'ready' ? recent.data : undefined;

  const onOpenItem = useCallback(
    async ({ id, href, unread }: Pick<NotificationItem, 'id' | 'href' | 'unread'>): Promise<void> => {
      if (unread) {
        setReadError(null);
        try {
          await (await loadBrowser()).readNotification(id);
        } catch (e) {
          setReadError(isUnauthorizedError(e) ? LOGIN_NEEDED : '읽음으로 바꾸지 못했습니다. 다시 시도해 주세요.');
          return;
        }
      }
      openHref(href, (to) => router.push(to));
    },
    [router],
  );

  return useMemo(() => {
    if (!enabled) return null;
    const listError = recent.status === 'error' ? (isUnauthorizedError(recent.error) ? LOGIN_NEEDED : '알림을 불러오지 못했습니다. 다시 시도해 주세요.') : null;
    return {
      href: PATH,
      unreadCount: count.status === 'ready' ? count.data : 0,
      ...(items ? { items } : {}),
      loading: isLive && isOpened && recent.status === 'loading',
      error: readError ?? listError,
      onOpen: () => {
        setIsOpened(true);
        setReadError(null);
        if (isLive) void loadBrowser().then((m) => m.refreshHeader(), () => undefined);
      },
      onRetry: () => {
        setReadError(null);
        if (recent.status === 'error') recent.retry();
      },
      onOpenItem: ({ id }: WebShellNotificationItem) => {
        const item = items?.find((x) => x.id === id);
        if (item) void onOpenItem(item);
      },
    };
  }, [enabled, isLive, isOpened, count, recent, items, readError, onOpenItem]);
}

/** 로그인한 동안만 붙는다. 값을 셸에 올리고, 로그아웃해 떼어지면 비운다 */
export function HeaderNotificationsSource({ onChange }: { onChange: (value: WebShellNotifications | null) => void }) {
  const value = useHeaderNotifications(true);
  useEffect(() => onChange(value), [value, onChange]);
  useEffect(() => () => onChange(null), [onChange]);
  return null;
}
