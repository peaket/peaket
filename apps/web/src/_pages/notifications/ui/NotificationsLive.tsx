'use client';
// SCR-072 알림함 실제 화면(openapi GET /v1/notifications, POST /v1/notifications/{id}/read, POST /v1/notification-read-all,
// docs/features/notify.md §4.11, d5 §5.36, N-T34). 목록은 최근 순이고 커서로 [더 보기]를 잇는다.
// - 탭 [새로운 알림](처음 여는 탭)·[전체], 분류 칩은 서버에 unreadOnly·category(쉼표)로 보낸다. 머리의 안 읽은 수는 응답의 unreadCount다.
// - 항목을 누르면 읽음(204, 멱등)을 보내고 서버가 허용한 내부 경로(url)로 간다. 실패하면 화면을 되돌리고 다시 시도하게 한다.
// - 401(갱신도 401)은 /login?next=/my/notifications, 그 밖의 실패는 문의 번호(traceId)와 [다시 시도], 연결 끊김은 오프라인 안내다.
// - 개인 알림은 브라우저 저장소에 남기지 않는다(d5 §5.36 오프라인). api-client는 첫 화면 JS 예산을 줄이려고 늦게 싣는다.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { EmptyState } from '@peaket/ds/EmptyState';
import { ErrorState } from '@peaket/ds/ErrorState';
import { Skeleton, SkeletonGroup } from '@peaket/ds/Skeleton';
import { Tabs } from '@peaket/ds/Tabs';
import { ORIGINS } from '@/shared/config/origins';
import { openHref } from '@/shared/lib/document-navigator';
import { loginHrefAfterRefresh } from '@/shared/lib/token-refresh';
import { useToast } from '@/shared/ui/toast';
import {
  NOTIFICATIONS_CHANGED_EVENT,
  appendNotificationPage,
  categoryParamOf,
  markAllRead,
  notificationFailureScreen,
  notificationItems,
  notificationTraceId,
  unreadCountOf,
  withRead,
  type NotificationFilterKey,
  type NotificationItem,
  type NotificationRow,
  type NotificationTab,
} from '../model/inbox';
import { CategoryChips } from './CategoryChips';
import { NotificationRows } from './NotificationRows';
import { NotificationsHead } from './NotificationsHead';

const PATH = '/my/notifications';
const PAGE_SIZE = 20;

async function loadApi() {
  const [identity, api] = await Promise.all([import('@peaket/api-client/endpoints/identity'), import('@/shared/api')]);
  api.ensureBrowserApi();
  return {
    listNotifications: identity.listNotifications,
    createNotificationRead: identity.createNotificationRead,
    createNotificationReadAll: identity.createNotificationReadAll,
    withFanRefresh: api.withFanRefresh,
  };
}

const subscribeOnline = (cb: () => void) => {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
};

/** 연결이 끊겼는가(서버가 그릴 때와 첫 그리기는 연결된 것으로 본다) */
function useOffline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => !navigator.onLine,
    () => false,
  );
}

type Screen = 'loading' | 'ready' | 'login' | 'error';
type More = 'idle' | 'loading' | 'error';

interface PageQuery {
  tab: NotificationTab;
  category: NotificationFilterKey | null;
  cursor?: string;
  append: boolean;
}

export function NotificationsLive() {
  const router = useRouter();
  const toast = useToast();
  const offline = useOffline();
  const [screen, setScreen] = useState<Screen>(ORIGINS.api ? 'loading' : 'error');
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [more, setMore] = useState<More>('idle');
  const [tab, setTab] = useState<NotificationTab>('unread');
  const [category, setCategory] = useState<NotificationFilterKey | null>(null);
  const [traceId, setTraceId] = useState<string | undefined>(undefined);
  const [busyAll, setBusyAll] = useState(false);
  const [readingId, setReadingId] = useState<string | null>(null);

  const mounted = useRef(true);
  const requestSeq = useRef(0);
  const seenCursor = useRef(new Set<string>());
  const itemsRef = useRef<NotificationItem[]>([]);
  const unreadRef = useRef(0);
  const tabRef = useRef<NotificationTab>('unread');
  const readingRef = useRef<string | null>(null);
  const allBusyRef = useRef(false);
  itemsRef.current = items;
  unreadRef.current = unread;
  tabRef.current = tab;

  const loadPage = useCallback(async (query: PageQuery): Promise<boolean> => {
    const token = ++requestSeq.current;
    if (query.append) {
      setMore('loading');
    } else {
      setScreen('loading');
      setTraceId(undefined);
      setItems([]);
      setCursor(null);
    }
    try {
      const api = await loadApi();
      const categoryParam = categoryParamOf(query.category);
      const r = await api.withFanRefresh(() =>
        api.listNotifications({
          limit: PAGE_SIZE,
          ...(query.tab === 'unread' ? { unreadOnly: true } : {}),
          ...(categoryParam ? { category: categoryParam } : {}),
          ...(query.cursor ? { cursor: query.cursor } : {}),
        }),
      );
      if (!mounted.current || token !== requestSeq.current) return false;
      const page = notificationItems((r.data.items ?? []) as NotificationRow[], Date.now());
      setItems((current) => (query.append ? appendNotificationPage(current, page) : page));
      setUnread(typeof r.data.unreadCount === 'number' ? Math.max(0, r.data.unreadCount) : unreadCountOf(page));
      setCursor(r.data.nextCursor ?? null);
      setScreen('ready');
      setMore('idle');
      return true;
    } catch (e) {
      if (!mounted.current || token !== requestSeq.current) return false;
      if (notificationFailureScreen(e) === 'login') {
        setScreen('login');
        return false;
      }
      setTraceId(notificationTraceId(e));
      if (query.append) setMore('error');
      else setScreen('error');
      return false;
    }
  }, []);

  const reload = useCallback(async (): Promise<void> => {
    seenCursor.current.clear();
    await loadPage({ tab, category, append: false });
  }, [loadPage, tab, category]);

  useEffect(() => {
    mounted.current = true;
    void reload();
    return () => {
      mounted.current = false;
    };
  }, [reload]);

  // 401은 세션을 다시 확인한 뒤에도 401이다. 로그인 화면에서 돌아올 곳을 이 화면으로 둔다
  useEffect(() => {
    if (screen === 'login') window.location.assign(loginHrefAfterRefresh(PATH));
  }, [screen]);

  // 끊겼다가 연결되면 스스로 다시 읽는다(오프라인 안내만 남기고 멈추지 않는다)
  const wasOffline = useRef(offline);
  useEffect(() => {
    if (wasOffline.current && !offline && screen === 'error' && itemsRef.current.length === 0) void reload();
    wasOffline.current = offline;
  }, [offline, screen, reload]);

  const loadMore = useCallback(async (): Promise<void> => {
    if (!cursor || more === 'loading') return;
    if (seenCursor.current.has(cursor)) {
      // 서버가 같은 커서를 다시 주면 목록이 끝난 것으로 본다(무한 [더 보기]를 막는다)
      setCursor(null);
      return;
    }
    seenCursor.current.add(cursor);
    const ok = await loadPage({ tab: tabRef.current, category, cursor, append: true });
    if (!ok) seenCursor.current.delete(cursor);
  }, [cursor, more, category, loadPage]);

  const open = useCallback(
    async (item: NotificationItem): Promise<void> => {
      if (allBusyRef.current || readingRef.current !== null) return;
      if (!item.unread) {
        openHref(item.href, (to) => router.push(to));
        return;
      }
      const before = { items: itemsRef.current, unread: unreadRef.current };
      const readAt = new Date().toISOString();
      readingRef.current = item.id;
      setReadingId(item.id);
      // 낙관적으로 먼저 바꾸고, 실패하면 누르기 전 모양으로 되돌린다
      setItems(withRead(before.items, item.id, readAt, tabRef.current === 'unread'));
      setUnread(Math.max(0, before.unread - 1));
      try {
        const api = await loadApi();
        await api.withFanRefresh(() => api.createNotificationRead(item.id));
        window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
        openHref(item.href, (to) => router.push(to));
      } catch (e) {
        if (!mounted.current) return;
        setItems(before.items);
        setUnread(before.unread);
        if (notificationFailureScreen(e) === 'login') setScreen('login');
        else toast('읽음으로 바꾸지 못했습니다. 다시 시도해 주세요', 'ic-alert-circle');
      } finally {
        readingRef.current = null;
        if (mounted.current) setReadingId(null);
      }
    },
    [router, toast],
  );

  const readAll = useCallback(async (): Promise<void> => {
    if (allBusyRef.current || readingRef.current !== null || unreadRef.current === 0) return;
    const before = { items: itemsRef.current, unread: unreadRef.current, cursor };
    const readAt = new Date().toISOString();
    allBusyRef.current = true;
    setBusyAll(true);
    setItems(tabRef.current === 'unread' ? [] : markAllRead(before.items, readAt));
    // 안 읽음 탭은 모두 읽은 뒤 더 볼 쪽이 없다. 다음 커서도 지워 [더 보기]가 남지 않게 한다
    if (tabRef.current === 'unread') setCursor(null);
    setUnread(0);
    try {
      const api = await loadApi();
      await api.withFanRefresh(() => api.createNotificationReadAll());
      window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
      toast('모두 읽음으로 바꿨습니다', 'ic-check-circle');
    } catch (e) {
      if (!mounted.current) return;
      setItems(before.items);
      setUnread(before.unread);
      setCursor(before.cursor);
      if (notificationFailureScreen(e) === 'login') setScreen('login');
      else toast('읽음으로 바꾸지 못했습니다. 다시 시도해 주세요', 'ic-alert-circle');
    } finally {
      allBusyRef.current = false;
      if (mounted.current) setBusyAll(false);
    }
  }, [toast, cursor]);

  const empty = screen === 'ready' && items.length === 0;

  let body: ReactNode;
  if (screen === 'login') {
    body = (
      <div className="state" role="status">
        <span className="state-icon">
          <i className="ic ic-bell" aria-hidden="true" />
        </span>
        <h2 className="t-lg">로그인이 필요합니다</h2>
        <p className="t-sm muted">로그인 화면으로 이동합니다.</p>
        <Link className="btn btn-secondary" href={loginHrefAfterRefresh(PATH)}>
          로그인
        </Link>
      </div>
    );
  } else if ((screen === 'loading' || screen === 'error') && offline && items.length === 0) {
    body = <EmptyState icon="wifi-off" headingLevel={2} title="인터넷 연결이 없습니다" description="연결되면 불러옵니다." />;
  } else if (screen === 'loading') {
    body = (
      <SkeletonGroup label="알림을 불러오는 중입니다" className="col gap-2">
        {[0, 1, 2].map((n) => (
          <div key={n} className="card col" style={{ gap: 8, padding: 16 }}>
            <Skeleton width="30%" height={16} />
            <Skeleton width="80%" height={22} />
            <Skeleton width="55%" height={16} />
          </div>
        ))}
      </SkeletonGroup>
    );
  } else if (screen === 'error') {
    body = (
      <ErrorState
        headingLevel={2}
        title="알림을 불러오지 못했습니다"
        description={
          <>
            <span>다시 시도해 주세요. 계속되면 고객센터에 문의해 주세요.</span>
            {traceId ? <span className="t-xs muted" style={{ display: 'block', marginTop: 4 }}>문의 번호 {traceId}</span> : null}
          </>
        }
        onRetry={() => void reload()}
      />
    );
  } else if (empty) {
    const unreadTab = tab === 'unread';
    const filtered = category !== null;
    body = (
      <EmptyState
        icon="inbox"
        headingLevel={2}
        title={unreadTab ? '새로운 알림이 없습니다' : filtered ? '이 분류의 알림이 없습니다' : '알림이 없습니다'}
        description={unreadTab ? '새 알림이 오면 여기에 보입니다.' : '예매·취소·입장 소식이 오면 여기에 모아 보여 드립니다.'}
        actions={
          unreadTab ? (
            <button className="btn btn-secondary" type="button" onClick={() => setTab('all')}>
              전체 알림 보기
            </button>
          ) : (
            <Link className="btn btn-secondary" href="/">
              홈으로 가기
            </Link>
          )
        }
      />
    );
  } else {
    body = <NotificationRows items={items} busyId={readingId} onOpen={(item) => void open(item)} />;
  }

  return (
    <>
      <NotificationsHead unread={unread} busy={busyAll} onReadAll={() => void readAll()} />
      <Tabs
        label="알림 보기"
        value={tab}
        onValueChange={(value) => setTab(value === 'unread' ? 'unread' : 'all')}
        items={[
          { value: 'unread', label: '새로운 알림' },
          { value: 'all', label: '전체' },
        ]}
      >
        {() => (
          <div className="col gap-4">
            <CategoryChips value={category} onChange={setCategory} />
            {offline && items.length > 0 ? (
              <div className="banner banner-offline" role="status">
                <i className="ic ic-wifi-off" aria-hidden="true" />
                <div className="banner-body">
                  <span className="banner-title">인터넷 연결이 없습니다</span>
                  연결되면 불러옵니다.
                </div>
              </div>
            ) : null}
            {body}
            {screen === 'ready' && cursor ? (
              <div className="col items-center" style={{ gap: 8 }}>
                {more === 'error' ? (
                  <p className="t-sm muted" role="status">
                    알림을 더 불러오지 못했습니다
                  </p>
                ) : null}
                <button
                  className="btn btn-outline"
                  type="button"
                  aria-busy={more === 'loading' || undefined}
                  disabled={more === 'loading'}
                  onClick={() => void loadMore()}
                >
                  {more === 'loading' ? '불러오는 중' : more === 'error' ? '다시 시도' : '더 보기'}
                </button>
              </div>
            ) : null}
          </div>
        )}
      </Tabs>
    </>
  );
}
