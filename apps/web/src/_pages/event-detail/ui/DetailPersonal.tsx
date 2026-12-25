'use client';
// 공연 상세의 개인 값(찜·오픈 알림, d5 §5.2 ⑥·⑫ '정적 셸 위에 … 알림·찜 토글을 클라이언트 영역으로 얹는다', BUILD_ORDER HOT-311).
// 상세 응답(공개 캐시)은 개인 값을 싣지 않는다. 화면 스크립트가 같은 사이트 요청으로 받는다(docs/frontend.md §2.5).
// - 찜 상태: `GET /v1/wishes?productionIds=`(찜한 것만), 알림 상태: `GET /v1/subscriptions?eventIds=`. 401(갱신 뒤에도)이면 비로그인이다.
// - 상태를 받기 전·못 받았으면 토글을 누를 수 없다(모르는 상태에서 켜면 이미 있던 신청을 덮어쓴다, HOT-300과 같다).
// - 알림 상태 응답(캐시하지 않음)의 Date로 서버 시각 보정 표본을 더한다(docs/frontend.md §3.3 '그 밖의 화면').
// - 취소표 알림(매진의 [ 취소표 알림 받기 ], ADR-0272 결정 2)은 같은 알림 상태 응답의 cancellationStatus가 ACTIVE일 때 켜짐이다.
//   켜기 POST {kind: CANCELLATION}, 끄기 DELETE ?kind=CANCELLATION이고 실패 글은 알림 종류로 고른다(features/open-alert/failure.ts)
// - 본인확인·예매 제한·선예매 같은 다른 개인 상태는 HOT-321·340·346이 얹는다. api-client는 늦게 가져온다(첫 화면 JS 예산, §5.8).
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { alertChannelsToApi, type AlertChannelChoice } from '@/entities/subscription';
import { alertFailureText, OpenAlertProvider } from '@/features/open-alert';
import { enableWebPush } from '@/widgets/app-shell';
import { isRefreshUnavailableError, isUnauthorizedError as isUnauthorized } from '@/shared/api/refresh';
import { ORIGINS } from '@/shared/config/origins';
import { browserClock } from '@/shared/lib/clock';
import { subscriptionFlags } from '../model/subscriptions';

type Status = 'loading' | 'guest' | 'ready';

interface PersonalValue {
  status: Status;
  alertKnown: boolean;
  alertOn: boolean;
  /** 오픈 알림 신청·끄기. 받을 방법은 마이페이지 알림 설정 값을 쓴다 */
  setAlert: (on: boolean, channels?: AlertChannelChoice) => Promise<true | string>;
  /** 취소표 알림 신청 상태(알림 상태를 받았는지는 alertKnown과 같다) */
  cancelOn: boolean;
  setCancel: (on: boolean, channels?: AlertChannelChoice) => Promise<true | string>;
  wishKnown: boolean;
  wished: boolean;
  setWish: (on: boolean) => Promise<true | string>;
}

const PersonalContext = createContext<PersonalValue>({
  status: 'loading',
  alertKnown: false,
  alertOn: false,
  setAlert: async () => '',
  cancelOn: false,
  setCancel: async () => '',
  wishKnown: false,
  wished: false,
  setWish: async () => '',
});

export function useDetailPersonal(): PersonalValue {
  return useContext(PersonalContext);
}

async function loadApi() {
  const [identity, api] = await Promise.all([import('@peaket/api-client/endpoints/identity'), import('@/shared/api')]);
  api.ensureBrowserApi();
  return { ...identity, withFanRefresh: api.withFanRefresh };
}

/** 찜 오프라인 대기열(FE-T37). 찜 상태와 함께 받아 두므로 버튼을 누를 수 있을 때는 이미 있다 */
const loadWishQueue = () => import('@/features/wish-queue');

export function DetailPersonalProvider({ eventId, productionId, loginHref, children }: { eventId: string; productionId: string; loginHref: string; children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [alertKnown, setAlertKnown] = useState(false);
  const [alertOn, setAlertOn] = useState(false);
  const [cancelOn, setCancelOn] = useState(false);
  const [wishKnown, setWishKnown] = useState(false);
  const [wished, setWished] = useState(false);

  useEffect(() => {
    let live = true;
    // 회차를 바꾸면(ADR-0500) 앞 회차의 알림 신청 상태를 그 회차 값이 올 때까지 쓰지 않는다
    setAlertKnown(false);
    setAlertOn(false);
    setCancelOn(false);
    if (!ORIGINS.api) {
      setStatus('guest');
      return;
    }
    const api = loadApi();
    // 첫 조회는 '다시 불러오기' 상태가 없어, 갱신이 일시 장애로 끝나도 예전처럼 비로그인 모양으로 둔다(버튼이 '불러오는 중'에 묶이지 않게)
    const guest = (e: unknown) => {
      if (live && (isUnauthorized(e) || isRefreshUnavailableError(e))) setStatus('guest');
    };
    api
      .then(({ withFanRefresh, listSubscriptions }) => {
        const sent = performance.now();
        return withFanRefresh(() => listSubscriptions({ eventIds: eventId })).then((s) => ({ s, sent, received: performance.now() }));
      })
      .then(({ s, sent, received }) => {
        if (!live) return;
        browserClock().addDateHeader(s.headers.get('date'), sent, received);
        const flags = subscriptionFlags(s.data.items, eventId);
        setAlertOn(flags.open);
        setCancelOn(flags.cancel);
        setAlertKnown(true);
        setStatus('ready');
      })
      .catch(guest);
    api
      .then(({ withFanRefresh, listWishes }) => Promise.all([withFanRefresh(() => listWishes({ productionIds: productionId })), loadWishQueue()]))
      .then(([w, { readStoredWishQueue }]) => {
        if (!live) return;
        const fromServer = (w.data.items ?? []).some((c) => c.productionId === productionId);
        // 아직 보내지 못한 오프라인 동작이 있으면 화면은 그 마지막 동작을 따른다(FE-T37)
        const queued = readStoredWishQueue().find((x) => x.productionId === productionId);
        setWished(queued ? queued.action === 'PUT' : fromServer);
        setWishKnown(true);
        setStatus('ready');
      })
      .catch(guest);
    return () => {
      live = false;
    };
  }, [eventId, productionId]);

  const setAlert = useCallback(
    async (on: boolean, channels?: AlertChannelChoice): Promise<true | string> => {
      try {
        const { withFanRefresh, createEventSubscription, deleteEventSubscriptions } = await loadApi();
        await withFanRefresh<unknown>(() =>
          on ? createEventSubscription(eventId, { kind: 'OPEN', ...(channels ? { channels: alertChannelsToApi(channels) } : {}) }) : deleteEventSubscriptions(eventId, { kind: 'OPEN' }),
        );
        setAlertOn(on);
        return true;
      } catch (e) {
        if (isUnauthorized(e)) setStatus('guest');
        return alertFailureText(e, on);
      }
    },
    [eventId],
  );

  const setCancel = useCallback(
    async (on: boolean, channels?: AlertChannelChoice): Promise<true | string> => {
      try {
        const { withFanRefresh, createEventSubscription, deleteEventSubscriptions } = await loadApi();
        await withFanRefresh<unknown>(() =>
          on
            ? createEventSubscription(eventId, { kind: 'CANCELLATION', ...(channels ? { channels: alertChannelsToApi(channels) } : {}) })
            : deleteEventSubscriptions(eventId, { kind: 'CANCELLATION' }),
        );
        setCancelOn(on);
        return true;
      } catch (e) {
        if (isUnauthorized(e)) setStatus('guest');
        return alertFailureText(e, on, 'cancel');
      }
    },
    [eventId],
  );

  const setWish = useCallback(
    async (on: boolean): Promise<true | string> => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        // 오프라인이면 화면만 바꾸고 마지막 동작을 대기열에 남긴다(연결되면 다시 보낸다, FE-T37)
        const { queueWish, readStoredWishQueue, writeStoredWishQueue } = await loadWishQueue();
        writeStoredWishQueue(queueWish(readStoredWishQueue(), productionId, on ? 'PUT' : 'DELETE', browserClock().now()));
        setWished(on);
        return true;
      }
      try {
        const { withFanRefresh, putProductionWish, deleteProductionWish } = await loadApi();
        await withFanRefresh<unknown>(() => (on ? putProductionWish(productionId) : deleteProductionWish(productionId)));
        setWished(on);
        return true;
      } catch (e) {
        if (isUnauthorized(e)) setStatus('guest');
        return on ? '찜하지 못했습니다. 잠시 뒤 다시 해 주세요' : '찜을 해제하지 못했습니다. 잠시 뒤 다시 해 주세요';
      }
    },
    [productionId],
  );

  return (
    <PersonalContext.Provider value={{ status, alertKnown, alertOn, setAlert, cancelOn, setCancel, wishKnown, wished, setWish }}>
      <OpenAlertProvider guest={status === 'guest'} loginHref={loginHref} enablePush={enableWebPush}>
        {children}
      </OpenAlertProvider>
    </PersonalContext.Provider>
  );
}
