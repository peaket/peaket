'use client';
// 공연 상세의 개인 값(찜·오픈 알림, d5 §5.2 ⑥·⑫ '정적 셸 위에 … 알림·찜 토글을 클라이언트 영역으로 얹는다', BUILD_ORDER HOT-311).
// 상세 응답(공개 캐시)은 개인 값을 싣지 않는다. 화면 스크립트가 같은 사이트 요청으로 받는다(docs/frontend.md §2.5).
// - 찜 상태: `GET /v1/wishes?productionIds=`(찜한 것만), 알림 상태: `GET /v1/subscriptions?eventIds=`. 401(갱신 뒤에도)이면 비로그인이다.
// - 상태를 받기 전·못 받았으면 토글을 누를 수 없다(모르는 상태에서 켜면 이미 있던 신청을 덮어쓴다, HOT-300과 같다).
// - 알림 상태 응답(캐시하지 않음)의 Date로 서버 시각 보정 표본을 더한다(docs/frontend.md §3.3 '그 밖의 화면').
// - 취소표 알림(매진의 [ 취소표 알림 받기 ], ADR-0272 결정 2)은 같은 알림 상태 응답의 cancellationStatus가 ACTIVE일 때 켜짐이다.
//   켜기 POST {kind: CANCELLATION}, 끄기 DELETE ?kind=CANCELLATION이고 실패 글은 알림 종류로 고른다(features/open-alert/failure.ts)
// - 본인확인·예매 제한·선예매 같은 다른 개인 상태는 HOT-321·340·346이 얹는다. api-client는 늦게 가져온다(첫 화면 JS 예산, §5.8).
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { useLateQuery, type LateRead } from '@peaket/api-client/query/late';
import type { AlertChannelChoice } from '@/entities/subscription';
import { alertFailureText, OpenAlertProvider } from '@/features/open-alert';
import { enableWebPush } from '@/widgets/app-shell';
import { isUnauthorizedError, looksSignedOut } from '@/shared/api/refresh';
import { ORIGINS } from '@/shared/config/origins';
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

const loadPersonal = () => import('../api/personal');
const loadAlerts = async (eventId: string) => (await loadPersonal()).lateSubscriptions(eventId);
const loadWish = async (productionId: string) => (await loadPersonal()).lateShownWish(productionId);

const isGuestRead = (read: LateRead<unknown>): boolean => read.status === 'error' && looksSignedOut(read.error);

export function DetailPersonalProvider({ eventId, productionId, loginHref, children }: { eventId: string; productionId: string; loginHref: string; children: ReactNode }) {
  // 회차를 바꾸면(ADR-0500) 앞 회차의 신청 상태를 그 회차 값이 올 때까지 쓰지 않는다(useLateQuery가 받는 중으로 돌아간다)
  const alerts = useLateQuery(eventId, ORIGINS.api ? loadAlerts : null);
  const wish = useLateQuery(productionId, ORIGINS.api ? loadWish : null);
  /** 쓰다가 세션이 끝난 것을 알았다 */
  const [hasEnded, setHasEnded] = useState(false);
  const alertKnown = alerts.status === 'ready';
  const wishKnown = wish.status === 'ready';
  const { open: alertOn, cancel: cancelOn } = subscriptionFlags(alertKnown ? alerts.data : [], eventId);
  const wished = wishKnown && wish.data;
  const status: Status = !ORIGINS.api || hasEnded || isGuestRead(alerts) || isGuestRead(wish) ? 'guest' : alertKnown || wishKnown ? 'ready' : 'loading';

  /** 저장하고 true, 실패하면 보일 글을 준다 */
  const save = useCallback(async (send: (m: Awaited<ReturnType<typeof loadPersonal>>) => Promise<void>, failureText: (e: unknown) => string): Promise<true | string> => {
    try {
      await send(await loadPersonal());
      return true;
    } catch (e) {
      if (isUnauthorizedError(e)) setHasEnded(true);
      return failureText(e);
    }
  }, []);
  const setAlert = useCallback((on: boolean, channels?: AlertChannelChoice) => save((m) => m.saveAlert(eventId, 'OPEN', on, channels), (e) => alertFailureText(e, on)), [save, eventId]);
  const setCancel = useCallback((on: boolean, channels?: AlertChannelChoice) => save((m) => m.saveAlert(eventId, 'CANCELLATION', on, channels), (e) => alertFailureText(e, on, 'cancel')), [save, eventId]);
  const setWish = useCallback((on: boolean) => save((m) => m.saveWish(productionId, on), () => (on ? '찜하지 못했습니다. 잠시 뒤 다시 해 주세요' : '찜을 해제하지 못했습니다. 잠시 뒤 다시 해 주세요')), [save, productionId]);

  return (
    <PersonalContext.Provider value={{ status, alertKnown, alertOn, setAlert, cancelOn, setCancel, wishKnown, wished, setWish }}>
      <OpenAlertProvider guest={status === 'guest'} loginHref={loginHref} enablePush={enableWebPush}>
        {children}
      </OpenAlertProvider>
    </PersonalContext.Provider>
  );
}
