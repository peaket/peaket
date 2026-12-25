// 공연 상세의 찜·알림 읽기와 쓰기(DetailPersonal.tsx가 늦게 싣는다, docs/frontend.md §5.8). 값은 홈·관심 공연과 같은 캐시에 있다.
import type { LateSource } from '@peaket/api-client/query';
import { createEventSubscription, deleteEventSubscriptions, deleteProductionWish, putProductionWish } from '@peaket/api-client/endpoints/identity';
import { lateWished, wishSet } from '@/entities/like/browser';
import { alertChannelsToApi, type AlertChannelChoice } from '@/entities/subscription';
import { lateSubscriptions, subscriptionChanged } from '@/entities/subscription/browser';
import { queueWish, readStoredWishQueue, writeStoredWishQueue } from '@/features/wish-queue';
import { ensureBrowserApi, withFanRefresh } from '@/shared/api';
import { webQueryClient } from '@/shared/api/query-client';
import { browserClock } from '@/shared/lib/clock';

export { lateSubscriptions };

/** 아직 보내지 못한 오프라인 동작이 있으면 그 마지막 동작을 따른다(FE-T37) */
export const lateShownWish = (productionId: string): LateSource<boolean> =>
  lateWished(productionId, (isWished) => {
    const queued = readStoredWishQueue().find((x) => x.productionId === productionId);
    return queued ? queued.action === 'PUT' : isWished;
  });

export async function saveAlert(eventId: string, kind: 'OPEN' | 'CANCELLATION', on: boolean, channels?: AlertChannelChoice): Promise<void> {
  ensureBrowserApi();
  await withFanRefresh<unknown>(() =>
    on ? createEventSubscription(eventId, { kind, ...(channels ? { channels: alertChannelsToApi(channels) } : {}) }) : deleteEventSubscriptions(eventId, { kind }),
  );
  subscriptionChanged(webQueryClient(), eventId, kind === 'OPEN' ? { open: on } : { cancellation: on, cancellationStatus: on ? 'ACTIVE' : null });
}

export async function saveWish(productionId: string, on: boolean): Promise<void> {
  if (navigator.onLine) {
    ensureBrowserApi();
    await withFanRefresh<unknown>(() => (on ? putProductionWish(productionId) : deleteProductionWish(productionId)));
  } else {
    // 오프라인이면 화면만 바꾸고 마지막 동작을 대기열에 남긴다(연결되면 다시 보낸다, FE-T37)
    writeStoredWishQueue(queueWish(readStoredWishQueue(), productionId, on ? 'PUT' : 'DELETE', browserClock().now()));
  }
  await wishSet(productionId, on);
}
