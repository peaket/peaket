'use client';
// SCR-054 알림 신청 탭의 실제 목록(F-05-8). 목록은 브라우저가 `GET /v1/subscriptions`를 부르고,
// 회차 공개 요약(`GET /v1/events/{eventId}`)으로 공연명·회차 시각을 채운다.
// - 끄기는 DELETE, 다시 신청·밤 웹 푸시는 POST다. 누르는 즉시 화면에 반영하고(낙관적 갱신), 실패하면 이전 목록으로 되돌린다.
// - 401이 끝나면 로그인 안내, 5xx는 문의 번호(traceId)와 [다시 시도]를 보인다. 오프라인이면 보내지 않고 안내한다.
// - 연타는 카드별 잠금(busyRef)으로 막는다. 목업 카드는 ?state= 미리보기 보드에만 있다.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ORIGINS } from '@/shared/config/origins';
import { useToast } from '@/shared/ui/toast';
import {
  activeAlertCount,
  alertCards,
  alertFailureScreen,
  alertFailureText,
  alertRollback,
  alertUpdate,
  eventInfoOf,
  traceIdOf,
  type AlertCard,
  type AlertChange,
  type AlertEventInfo,
  type AlertStateRow,
} from '../model/alerts';

export type AlertScreen = 'loading' | 'ready' | 'guest' | 'error';

async function loadApi() {
  const [identity, catalog, api] = await Promise.all([
    import('@peaket/api-client/endpoints/identity'),
    import('@peaket/api-client/endpoints/catalog'),
    import('@/shared/api'),
  ]);
  api.ensureBrowserApi();
  return {
    listSubscriptions: identity.listSubscriptions,
    createEventSubscription: identity.createEventSubscription,
    deleteEventSubscriptions: identity.deleteEventSubscriptions,
    getEvent: catalog.getEvent,
    withFanRefresh: api.withFanRefresh,
  };
}

async function loadRows(api: Awaited<ReturnType<typeof loadApi>>): Promise<AlertStateRow[]> {
  const rows: AlertStateRow[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  // 계정마다 살아 있는 신청은 200건 [가정]이라 100건씩 두 번이면 끝난다. 커서가 반복되면 거기서 멈춘다
  for (let page = 0; page < 10; page += 1) {
    const r = await api.withFanRefresh(() => api.listSubscriptions({ limit: 100, ...(cursor ? { cursor } : {}) }));
    rows.push(...(r.data.items ?? []));
    const next = r.data.nextCursor ?? null;
    if (!next || seen.has(next)) break;
    seen.add(next);
    cursor = next;
  }
  return rows;
}

/** 회차 공개 요약을 8개씩 나눠 읽는다. 못 읽은 회차는 비워 두고 신청 카드는 그대로 보인다 */
async function loadEventInfo(api: Awaited<ReturnType<typeof loadApi>>, eventIds: readonly string[]): Promise<Map<string, AlertEventInfo>> {
  const info = new Map<string, AlertEventInfo>();
  for (let i = 0; i < eventIds.length; i += 8) {
    await Promise.all(
      eventIds.slice(i, i + 8).map(async (eventId) => {
        try {
          const r = await api.getEvent(eventId);
          const parsed = eventInfoOf(r.data);
          if (parsed) info.set(eventId.toLowerCase(), parsed);
        } catch {
          // 공개 요약이 없는 회차(판매 중지·지난 회차)여도 신청 자체는 보여 준다
        }
      }),
    );
  }
  return info;
}

const apiKindOf = (kind: AlertCard['kind']): 'OPEN' | 'CANCELLATION' => (kind === 'open' ? 'OPEN' : 'CANCELLATION');

export interface AlertFeed {
  screen: AlertScreen;
  cards: AlertCard[];
  badge?: number;
  offline: boolean;
  busyIds: readonly string[];
  /** 한 요청이 끝날 때까지 모든 카드의 조작을 막는다 */
  locked: boolean;
  traceId?: string;
  retry: () => void;
  toggle: (item: AlertCard) => void;
  setNightPush: (item: AlertCard, next: boolean) => void;
}

export function useAlertFeed(): AlertFeed {
  const [screen, setScreen] = useState<AlertScreen>(ORIGINS.api ? 'loading' : 'guest');
  const [cards, setCards] = useState<AlertCard[]>([]);
  const [offline, setOffline] = useState(false);
  const [busyIds, setBusyIds] = useState<string[]>([]);
  const [traceId, setTraceId] = useState<string | undefined>(undefined);
  const mounted = useRef(true);
  const cardsRef = useRef<AlertCard[]>([]);
  const busyRef = useRef(new Set<string>());
  const toast = useToast();

  const load = useCallback(async (): Promise<void> => {
    if (!ORIGINS.api) {
      setScreen('guest');
      return;
    }
    // 저장이 끝나기 전에 다시 읽으면 낙관적 갱신을 덮는다. 그 요청이 끝난 뒤 새로 읽는다
    if (busyRef.current.size > 0) return;
    setScreen('loading');
    setTraceId(undefined);
    setOffline(typeof navigator !== 'undefined' && !navigator.onLine);
    try {
      const api = await loadApi();
      const rows = await loadRows(api);
      const eventIds = [...new Set(rows.flatMap((r) => (typeof r.eventId === 'string' && r.eventId !== '' ? [r.eventId] : [])))];
      const info = await loadEventInfo(api, eventIds);
      if (!mounted.current) return;
      const next = alertCards(rows, info);
      cardsRef.current = next;
      setCards(next);
      setScreen('ready');
    } catch (e) {
      if (!mounted.current) return;
      if (alertFailureScreen(e) === 'guest') {
        setScreen('guest');
        return;
      }
      setTraceId(traceIdOf(e));
      setOffline(typeof navigator !== 'undefined' && !navigator.onLine);
      setScreen('error');
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  useEffect(() => {
    const onOnline = () => {
      setOffline(false);
      void load();
    };
    const onOffline = () => setOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [load]);

  const run = useCallback(
    async (item: AlertCard, change: AlertChange, send: (api: Awaited<ReturnType<typeof loadApi>>) => Promise<unknown>, done: { text: string; icon: string }): Promise<void> => {
      // 되돌림이 다른 카드의 성공을 덮지 않도록 한 번에 한 동작만 보낸다(화면도 locked로 잠근다)
      if (busyRef.current.size > 0) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setOffline(true);
        toast('인터넷 연결이 없습니다. 연결된 뒤 다시 시도해 주세요', 'ic-wifi-off');
        return;
      }
      busyRef.current.add(item.id);
      setBusyIds([...busyRef.current]);
      const update = alertUpdate(cardsRef.current, change);
      cardsRef.current = update.after;
      setCards(update.after);
      try {
        const api = await loadApi();
        await api.withFanRefresh(() => send(api));
        if (mounted.current) toast(done.text, done.icon);
      } catch (e) {
        if (!mounted.current) return;
        cardsRef.current = alertRollback(update);
        setCards(cardsRef.current);
        if (alertFailureScreen(e) === 'guest') {
          setScreen('guest');
          return;
        }
        toast(alertFailureText(e, change.type), 'ic-alert-circle');
      } finally {
        busyRef.current.delete(item.id);
        if (mounted.current) setBusyIds([...busyRef.current]);
      }
    },
    [toast],
  );

  const toggle = useCallback(
    (item: AlertCard): void => {
      if (item.endedText !== undefined) {
        void run(
          item,
          { type: 'resubscribe', id: item.id },
          (api) => api.createEventSubscription(item.eventId, { kind: 'CANCELLATION', nightPush: item.nightPush }),
          { text: `${item.kindLabel}을 신청했습니다`, icon: 'ic-bell-fill' },
        );
        return;
      }
      void run(
        item,
        { type: 'off', id: item.id },
        (api) => api.deleteEventSubscriptions(item.eventId, { kind: apiKindOf(item.kind) }),
        { text: `${item.kindLabel}을 껐습니다`, icon: 'ic-bell' },
      );
    },
    [run],
  );

  const setNightPush = useCallback(
    (item: AlertCard, next: boolean): void => {
      void run(
        item,
        { type: 'night', id: item.id, nightPush: next },
        (api) => api.createEventSubscription(item.eventId, { kind: apiKindOf(item.kind), nightPush: next }),
        { text: next ? '밤에도 웹 푸시로 받습니다' : '밤에는 이메일로만 받습니다', icon: 'ic-bell' },
      );
    },
    [run],
  );

  return {
    screen,
    cards,
    badge: screen === 'ready' && cards.length > 0 ? activeAlertCount(cards) : undefined,
    offline,
    busyIds,
    locked: busyIds.length > 0,
    ...(traceId ? { traceId } : {}),
    retry: () => void load(),
    toggle,
    setNightPush,
  };
}
