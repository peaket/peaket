'use client';
// 머리 알림 버튼·작은 알림 확인 창의 값(SCR-072, d5 §3.1·§5.36, openapi getNotificationUnreadCount·listNotifications·createNotificationRead).
// - 안 읽은 수는 로그인한 셸이 붙을 때·화면이 다시 보일 때·주소가 바뀔 때 읽는다(폴링하지 않는다, d5 §5.36 '머리 배지').
// - 팝오버를 열면 최근 알림 5건을 읽는다. 항목을 누르면 낙관적으로 읽음으로 바꾸고 POST 뒤 허용한 내부 경로로 간다. 실패하면 되돌린다.
// - api-client는 첫 화면 JS 예산을 줄이려고 늦게 싣는다(docs/frontend.md §5.8).
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { WebShellNotificationItem, WebShellNotifications } from '@peaket/ds/WebShell';
import {
  NOTIFICATIONS_CHANGED_EVENT,
  notificationFailureScreen,
  notificationItems,
  withRead,
  type NotificationItem,
  type NotificationRow,
} from '@/entities/notification';
import { ORIGINS } from '@/shared/config/origins';
import { openHref } from '@/shared/lib/document-navigator';

/** 팝오버에 보일 최근 알림 수 */
export const HEADER_NOTIFICATIONS_LIMIT = 5;
const PATH = '/my/notifications';

async function loadApi() {
  const [identity, api] = await Promise.all([import('@peaket/api-client/endpoints/identity'), import('@/shared/api')]);
  api.ensureBrowserApi();
  return {
    listNotifications: identity.listNotifications,
    getNotificationUnreadCount: identity.getNotificationUnreadCount,
    createNotificationRead: identity.createNotificationRead,
    withFanRefresh: api.withFanRefresh,
  };
}

/** 머리 알림 버튼에 넘길 값. enabled=false(비로그인·미리보기)면 null */
export function useHeaderNotifications(enabled: boolean): WebShellNotifications | null {
  const router = useRouter();
  const [unreadCount, setUnreadCount] = useState(0);
  const [items, setItems] = useState<NotificationItem[] | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  const requestSeq = useRef(0);
  const itemsRef = useRef<NotificationItem[] | undefined>(undefined);
  const unreadRef = useRef(0);
  itemsRef.current = items;
  unreadRef.current = unreadCount;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const refreshUnread = useCallback(async (): Promise<void> => {
    if (!enabled || ORIGINS.api === '') return;
    try {
      const api = await loadApi();
      const r = await api.withFanRefresh(() => api.getNotificationUnreadCount());
      if (!mounted.current || !enabled) return;
      setUnreadCount(typeof r.data.count === 'number' ? Math.max(0, Math.trunc(r.data.count)) : 0);
    } catch {
      /* 머리 배지는 조용히 갱신한다. 실패해도 지난 값이 남고 화면 흐름을 막지 않는다 */
    }
  }, [enabled]);

  const loadList = useCallback(async (): Promise<void> => {
    if (!enabled || ORIGINS.api === '') return;
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    try {
      const api = await loadApi();
      const r = await api.withFanRefresh(() => api.listNotifications({ limit: HEADER_NOTIFICATIONS_LIMIT }));
      if (!mounted.current || seq !== requestSeq.current) return;
      const mapped = notificationItems((r.data.items ?? []) as NotificationRow[], Date.now()).slice(0, HEADER_NOTIFICATIONS_LIMIT);
      setItems(mapped);
      if (typeof r.data.unreadCount === 'number') setUnreadCount(Math.max(0, Math.trunc(r.data.unreadCount)));
    } catch (e) {
      if (!mounted.current || seq !== requestSeq.current) return;
      setError(notificationFailureScreen(e) === 'login' ? '로그인이 필요합니다. 다시 로그인해 주세요.' : '알림을 불러오지 못했습니다. 다시 시도해 주세요.');
    } finally {
      if (mounted.current && seq === requestSeq.current) setLoading(false);
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) {
      requestSeq.current += 1;
      setUnreadCount(0);
      setItems(undefined);
      setLoading(false);
      setError(null);
      return;
    }
    void refreshUnread();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshUnread();
    };
    const onChanged = () => {
      void refreshUnread();
      if (itemsRef.current !== undefined) void loadList();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, onChanged);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, onChanged);
    };
  }, [enabled, refreshUnread, loadList]);

  const onOpen = useCallback(() => {
    void refreshUnread();
    void loadList();
  }, [refreshUnread, loadList]);

  const onRetry = useCallback(() => {
    void loadList();
  }, [loadList]);

  const onOpenItem = useCallback(
    async (shown: WebShellNotificationItem): Promise<void> => {
      const currentItems = itemsRef.current;
      const item = currentItems?.find((x) => x.id === shown.id);
      if (!item) return;
      const beforeItems = currentItems;
      const beforeUnread = unreadRef.current;
      if (item.unread) {
        const readAt = new Date().toISOString();
        setItems((current) => (current ? withRead(current, item.id, readAt) : current));
        setUnreadCount(Math.max(0, beforeUnread - 1));
        setError(null);
        try {
          const api = await loadApi();
          await api.withFanRefresh(() => api.createNotificationRead(item.id));
          window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
        } catch (e) {
          if (!mounted.current) return;
          setItems(beforeItems);
          setUnreadCount(beforeUnread);
          setError(notificationFailureScreen(e) === 'login' ? '로그인이 필요합니다. 다시 로그인해 주세요.' : '읽음으로 바꾸지 못했습니다. 다시 시도해 주세요.');
          return;
        }
      }
      openHref(item.href, (to) => router.push(to));
    },
    [router],
  );

  const shownItems = useMemo<readonly WebShellNotificationItem[] | undefined>(
    () =>
      items?.map((item) => ({
        id: item.id,
        title: item.title,
        ...(item.body ? { body: item.body } : {}),
        timeText: item.timeText,
        href: item.href,
        unread: item.unread,
        categoryLabel: item.categoryLabel,
      })),
    [items],
  );

  return useMemo(
    () =>
      enabled
        ? {
            href: PATH,
            unreadCount,
            ...(shownItems !== undefined ? { items: shownItems } : {}),
            loading,
            error,
            onOpen,
            onRetry,
            onOpenItem: (item: WebShellNotificationItem) => void onOpenItem(item),
          }
        : null,
    [enabled, unreadCount, shownItems, loading, error, onOpen, onRetry, onOpenItem],
  );
}

/** 로그인한 동안만 붙는다. 값을 셸에 올리고, 로그아웃해 떼어지면 비운다 */
export function HeaderNotificationsSource({ onChange }: { onChange: (value: WebShellNotifications | null) => void }) {
  const value = useHeaderNotifications(true);
  useEffect(() => onChange(value), [value, onChange]);
  useEffect(() => () => onChange(null), [onChange]);
  return null;
}
