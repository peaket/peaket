'use client';
// SCR-054 관심 공연·알림 신청 탭의 실서버 목록(F-05-8, GAT-260). 목업은 API 주소가 없는 퍼블리싱 빌드에만 남긴다.
// - 찜 목록은 `GET /v1/wishes`(entities/like/browser.ts, 401이면 한 번 갱신). 401이 끝나면 로그인 안내다.
// - 알림 신청 목록은 useAlertFeed가 `GET /v1/subscriptions`로 읽는다. 두 탭의 배지 모두 실제 목록 수만 쓴다.
// - 실서버 모드에는 목업 카드 fallback·목업 배지를 쓰지 않는다(IR-06). 첫 그리기·로딩·빈·오류를 실제 값으로 그린다.
// - 찜 해제·다시 찜은 온라인이면 바로 저장하고, 오프라인이면 `peaket.wishQueue`에 마지막 동작만 남긴다.
// - online·화면 복귀에 대기열을 다시 보낸다. 204만 지우고, 401은 멈추며 4xx·5xx·끊김은 지우지 않고 남긴다(FE-T37·IR-07).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  flushWishQueue,
  queueWish,
  readStoredWishQueue,
  writeStoredWishQueue,
  type WishAction,
} from '@/features/wish-queue';
import { wishesChanged, wishListQuery } from '@/entities/like/browser';
import { useFanSession } from '@/entities/me';
import { WebQueryProvider } from '@/shared/api/query-client';
import { isUnauthorizedError } from '@/shared/api/refresh';
import { loginHrefAfterRefresh } from '@/shared/lib/token-refresh';
import { useOffline } from '@/shared/lib/use-offline';
import { PageLoadingSkeleton } from '@/shared/ui/PageLoadingSkeleton';
import { serverLikeCards } from '../model/lists';
import { liveLikesBadge, type LikesScreen } from '../model/live';
import { AlertsLive } from './AlertsLive';
import { LikesTabs } from './LikesClient';
import { LikeCardList, LikesEmpty } from './LikeCardList';
import { useAlertFeed } from './use-alert-feed';

const PAGE_SIZE = 100;

async function sendWish(productionId: string, action: WishAction): Promise<void> {
  const [{ putProductionWish, deleteProductionWish }, { ensureBrowserApi, withFanRefresh }] = await Promise.all([import('@peaket/api-client/endpoints/identity'), import('@/shared/api')]);
  ensureBrowserApi();
  await withFanRefresh<unknown>(() => (action === 'PUT' ? putProductionWish(productionId) : deleteProductionWish(productionId)));
}

const queuedIds = (): string[] => readStoredWishQueue().map((x) => x.productionId);

export interface LikesLiveProps {
  initialTab: 'likes' | 'alerts';
}

export function LikesLive(props: LikesLiveProps) {
  return (
    <WebQueryProvider>
      <Likes {...props} />
    </WebQueryProvider>
  );
}

type LikesProps = LikesLiveProps;

function Likes({ initialTab }: LikesProps) {
  const client = useQueryClient();
  const { data, error, refetch } = useQuery(wishListQuery(PAGE_SIZE));
  const cards = useMemo(() => serverLikeCards(data?.items ?? []), [data]);
  // 알림 신청 탭도 실제 목록만 쓴다. 배지는 탭을 열기 전에도 보이도록 여기서 함께 읽는다
  const alerts = useAlertFeed();
  const session = useFanSession();
  const offline = useOffline();
  const [pendingIds, setPendingIds] = useState(queuedIds);
  /** 쓰다가 세션이 끝난 것을 알았다 */
  const [hasEnded, setHasEnded] = useState(false);
  const isGuest = hasEnded || session.status === 'guest' || isUnauthorizedError(error);
  const screen: LikesScreen = isGuest ? 'guest' : data ? 'ready' : error ? 'error' : 'loading';

  // 비로그인(세션 확인 401·API 401)이면 로그인 화면으로 보내고 돌아오면 이 화면으로 온다
  useEffect(() => {
    if (isGuest) window.location.assign(loginHrefAfterRefresh(`${window.location.pathname}${window.location.search}`));
  }, [isGuest]);

  const send = async (productionId: string, action: WishAction): Promise<true | string> => {
    if (!navigator.onLine) {
      writeStoredWishQueue(queueWish(readStoredWishQueue(), productionId, action, Date.now()));
      setPendingIds(queuedIds());
      return true;
    }
    try {
      await sendWish(productionId, action);
      writeStoredWishQueue(readStoredWishQueue().filter((x) => x.productionId !== productionId));
      setPendingIds(queuedIds());
      void wishesChanged(client);
      return true;
    } catch (e) {
      if (isUnauthorizedError(e)) setHasEnded(true);
      return action === 'PUT' ? '찜하지 못했습니다. 잠시 뒤 다시 해 주세요' : '찜을 해제하지 못했습니다. 잠시 뒤 다시 해 주세요';
    }
  };

  const flush = useCallback(async (): Promise<void> => {
    if (readStoredWishQueue().length === 0) return;
    const r = await flushWishQueue({
      read: readStoredWishQueue,
      write: writeStoredWishQueue,
      send: async (item) => {
        try {
          await sendWish(item.productionId, item.action);
          return 204;
        } catch (e) {
          if (isUnauthorizedError(e)) return 401;
          const status = (e as { status?: unknown }).status;
          return typeof status === 'number' && status >= 400 ? status : 503;
        }
      },
    });
    if (r.needsLogin) setHasEnded(true);
    setPendingIds(queuedIds());
    if (r.sent === 0) return;
    await wishesChanged(client);
    await refetch();
  }, [client, refetch]);

  useEffect(() => {
    const flushQueue = () => void flush();
    const onVisible = () => {
      if (document.visibilityState === 'visible') flushQueue();
    };
    window.addEventListener('online', flushQueue);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', flushQueue);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [flush]);

  const likesPanel =
    screen === 'guest' ? (
      <div className="state" role="status" style={{ padding: '56px 16px' }}>
        <span className="state-icon">
          <i className="ic ic-heart" aria-hidden="true" />
        </span>
        <h2 className="t-lg">로그인 화면으로 이동합니다</h2>
      </div>
    ) : screen === 'error' ? (
      <div className="state" style={{ padding: '56px 16px' }}>
        <h2 className="t-lg">찜한 공연을 불러오지 못했습니다</h2>
        <button className="btn btn-secondary" type="button" onClick={() => void refetch()}>
          다시 시도
        </button>
      </div>
    ) : screen === 'loading' ? (
      <PageLoadingSkeleton label="찜한 공연을 불러오는 중" lines={4} />
    ) : cards.length === 0 ? (
      <LikesEmpty />
    ) : (
      <LikeCardList
        cards={cards.map((c) => ({ ...c, pending: pendingIds.includes(c.id) }))}
        offline={offline}
        pendingCount={pendingIds.length}
        onToggle={(id, next) => send(id, next ? 'PUT' : 'DELETE')}
      />
    );

  return (
    <LikesTabs
      initial={initialTab}
      likesBadge={liveLikesBadge(screen, cards)}
      alertsBadge={alerts.badge}
      likesPanel={likesPanel}
      alertsPanel={<AlertsLive feed={alerts} />}
    />
  );
}
