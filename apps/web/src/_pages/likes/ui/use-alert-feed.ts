'use client';
// SCR-054 알림 신청 탭의 실제 목록(F-05-8). 읽기는 api/alert-feed-query.ts가 한다.
// - 끄기는 DELETE, 다시 신청·밤 웹 푸시는 POST다. 누르는 즉시 화면에 반영하고(낙관적 갱신), 실패하면 이전 목록으로 되돌린다.
// - 401이 끝나면 로그인 안내, 5xx는 문의 번호(traceId)와 [다시 시도]를 보인다. 오프라인이면 보내지 않고 안내한다.
// - 연타는 잠금(지금 보내는 쓰기가 있는지)으로 막는다. 목업 카드는 ?state= 미리보기 보드에만 있다.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { subscriptionChanged } from '@/entities/subscription/browser';
import { useOffline } from '@/shared/lib/use-offline';
import { useToast } from '@/shared/ui/toast';
import { alertFeedQuery } from '../api/alert-feed-query';
import { activeAlertCount, alertFailureScreen, alertFailureText, alertRollback, alertUpdate, traceIdOf, type AlertCard, type AlertChange } from '../model/alerts';

export type AlertScreen = 'loading' | 'ready' | 'guest' | 'error';

const SAVE_KEY = ['alert-feed', 'save'];

export interface AlertFeed {
  screen: AlertScreen;
  cards: readonly AlertCard[];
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

/** 바꿈 하나를 서버에 보낸다. 켜기·밤 웹 푸시는 POST, 끄기는 DELETE다 */
async function saveChange({ item, change }: { item: AlertCard; change: AlertChange }): Promise<void> {
  const [{ createEventSubscription, deleteEventSubscriptions }, { ensureBrowserApi, withFanRefresh }] = await Promise.all([import('@peaket/api-client/endpoints/identity'), import('@/shared/api')]);
  ensureBrowserApi();
  const kind = item.kind === 'open' ? 'OPEN' : 'CANCELLATION';
  await withFanRefresh<unknown>(() => {
    if (change.type === 'off') return deleteEventSubscriptions(item.eventId, { kind });
    if (change.type === 'resubscribe') return createEventSubscription(item.eventId, { kind: 'CANCELLATION', nightPush: item.nightPush });
    return createEventSubscription(item.eventId, { kind, nightPush: change.nightPush });
  });
}

function savedText({ item, change }: { item: AlertCard; change: AlertChange }): { text: string; icon: string } {
  if (change.type === 'off') return { text: `${item.kindLabel}을 껐습니다`, icon: 'ic-bell' };
  if (change.type === 'resubscribe') return { text: `${item.kindLabel}을 신청했습니다`, icon: 'ic-bell-fill' };
  return { text: change.nightPush ? '밤에도 웹 푸시로 받습니다' : '밤에는 이메일로만 받습니다', icon: 'ic-bell' };
}

export function useAlertFeed(): AlertFeed {
  const client = useQueryClient();
  const offline = useOffline();
  const toast = useToast();
  // 보내는 동안 다시 읽은 답이 방금 바꾼 것을 덮지 않게, 쓰기가 끝날 때까지 읽지 않는다
  const { data: cards = [], isPending, error, refetch } = useQuery({ ...alertFeedQuery, enabled: () => client.isMutating({ mutationKey: SAVE_KEY }) === 0 });

  const save = useMutation({
    mutationKey: SAVE_KEY,
    mutationFn: saveChange,
    onMutate: async ({ change }) => {
      await client.cancelQueries({ queryKey: alertFeedQuery.queryKey });
      const update = alertUpdate(client.getQueryData(alertFeedQuery.queryKey) ?? [], change);
      client.setQueryData(alertFeedQuery.queryKey, update.after);
      return update;
    },
    onSuccess: (_, saved) => {
      const { item, change } = saved;
      subscriptionChanged(client, item.eventId, change.type === 'night' ? { nightPush: change.nightPush } : item.kind === 'open' ? { open: false } : { cancellationStatus: change.type === 'off' ? null : 'ACTIVE' });
      const { text, icon } = savedText(saved);
      toast(text, icon);
    },
    onError: (e, { change }, update) => {
      if (update) client.setQueryData(alertFeedQuery.queryKey, alertRollback(update));
      if (alertFailureScreen(e) !== 'guest') toast(alertFailureText(e, change.type), 'ic-alert-circle');
    },
  });

  const send = (item: AlertCard, change: AlertChange): void => {
    // 되돌림이 다른 카드의 성공을 덮지 않도록 한 번에 한 동작만 보낸다(화면도 locked로 잠근다)
    if (client.isMutating({ mutationKey: SAVE_KEY }) > 0) return;
    if (!navigator.onLine) {
      toast('인터넷 연결이 없습니다. 연결된 뒤 다시 시도해 주세요', 'ic-wifi-off');
      return;
    }
    save.mutate({ item, change });
  };

  const failure = save.error && alertFailureScreen(save.error) === 'guest' ? save.error : cards.length === 0 ? error : null;
  const screen: AlertScreen = failure ? alertFailureScreen(failure) : isPending ? 'loading' : 'ready';
  const traceId = failure ? traceIdOf(failure) : undefined;
  return {
    screen,
    cards,
    badge: screen === 'ready' && cards.length > 0 ? activeAlertCount(cards) : undefined,
    offline,
    busyIds: save.isPending ? [save.variables.item.id] : [],
    locked: save.isPending,
    ...(traceId ? { traceId } : {}),
    retry: () => void refetch(),
    toggle: (item) => send(item, { type: item.endedText === undefined ? 'off' : 'resubscribe', id: item.id }),
    setNightPush: (item, nightPush) => send(item, { type: 'night', id: item.id, nightPush }),
  };
}
