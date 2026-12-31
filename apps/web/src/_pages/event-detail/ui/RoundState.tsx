'use client';
// SCR-002 고른 회차 공급자(ADR-0500). 같은 탭의 회차 칩 누르기는 페이지를 옮기지 않고 회차 공개 요약(getEvent, 공개 CDN)을 받아
// 회차 값만 바꾼다. 주소는 replaceState로 고른 회차 주소가 되고 기록은 쌓지 않는다. 서버가 그린 공연 값 부분은 다시 그리지 않는다.
// 회차를 열쇠로 쓰는 공급자(찜·알림, 예매 버튼, 사전 검증)는 여기서 고른 회차 값으로 그린다. 받기가 실패하면 그 회차 주소로 보통 이동한다.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Locale } from '@/shared/i18n/catalog';
import { toEventDetail, type EventDetail } from '../model/detail';
import { createRoundLoader, loginHrefOf, roundPath, signupHrefOf, swappedTitle } from '../model/round-switch';
import { BookingProvider, type BookingData } from './Booking';
import { DetailPersonalProvider } from './DetailPersonal';
import { PreverifyProvider } from './Preverify';
import { SelectedRoundContext, type SelectedRound } from './round-context';

/** 받기가 이보다 길면 예매 묶음 뼈대를 보인다(ADR-0500 결정 5의 300ms [가정]) */
const SLOW_MS = 300;

/** 회차 값으로 예매 묶음 값을 만든다(서버 화면이 만들던 값과 같다) */
function bookingDataOf(d: EventDetail, path: string, locale: Locale | undefined, notice: string | undefined): BookingData {
  return {
    eventId: d.eventId,
    title: d.title,
    roundLabel: d.roundLabel,
    status: d.status,
    openAtMs: d.openAtMs,
    ...(d.lobbyOpensAtMs !== undefined ? { lobbyOpensAtMs: d.lobbyOpensAtMs } : {}),
    saleEndsAtMs: d.saleEndsAtMs,
    openText: d.openText,
    ...(d.delayedFromText ? { delayedFromText: d.delayedFromText } : {}),
    ...(d.extraOpen ? { extraOpen: d.extraOpen } : {}),
    ...(d.lobbyText ? { lobbyText: d.lobbyText } : {}),
    openTimeText: d.openTimeText,
    rounds: d.rounds,
    tiers: d.tiers,
    salePhases: d.salePhases,
    sellerName: d.sellerName,
    hasLobby: d.lobbyOpensAtMs !== undefined,
    loginHref: loginHrefOf(path, locale),
    signupHref: signupHrefOf(path),
    ...(notice ? { domesticPhoneNotice: notice } : {}),
    ...(locale ? { locale } : {}),
  };
}

/** 회차 공개 요약을 브라우저에서 받는다(공개 CDN 경로, 대기실과 같은 원본). 관심 공연·결제 결과와 같은 캐시다. 팬 API가 없으면 실패로 보고 보통 이동한다 */
async function fetchDetail(eventId: string): Promise<EventDetail | undefined> {
  const { publicEventQuery, webQueryClient } = await import('@/shared/api/public-event');
  return toEventDetail(await webQueryClient().fetchQuery(publicEventQuery(eventId)));
}

export function SelectedRoundProvider({ initial, locale, notice, children }: { initial: EventDetail; locale?: Locale; notice?: string; children: ReactNode }) {
  const [detail, setDetail] = useState(initial);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [unavailableId, setUnavailableId] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const [announce, setAnnounce] = useState('');
  const slowTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shown = useRef(initial);
  const loader = useMemo(() => {
    const l = createRoundLoader<EventDetail>({ fetchDetail });
    l.seed(initial.eventId, initial);
    return l;
  }, [initial]);

  useEffect(
    () => () => {
      if (slowTimer.current) clearTimeout(slowTimer.current);
    },
    [],
  );

  const apply = useCallback(
    (d: EventDetail) => {
      const prev = shown.current;
      shown.current = d;
      setDetail(d);
      const url = `${roundPath(d.eventId, locale)}${window.location.search}${window.location.hash}`;
      // Next.js 앱 라우터가 쓰는 기록 상태를 그대로 넘긴다(라우터가 주소 변화를 따라간다). 기록은 쌓지 않는다(ADR-0500 결정 3)
      window.history.replaceState(window.history.state, '', url);
      document.title = swappedTitle(document.title, prev.roundLabel, d.roundLabel);
      setAnnounce(`${d.roundLabel} 회차를 골랐습니다`);
    },
    [locale],
  );

  const select = useCallback(
    (item: { id: string; href: string }): boolean => {
      if (item.id === shown.current.eventId && pendingId === null && unavailableId === null) return true;
      setPendingId(item.id);
      setUnavailableId(null);
      if (slowTimer.current) clearTimeout(slowTimer.current);
      slowTimer.current = setTimeout(() => setSlow(true), SLOW_MS);
      void loader.select(item.id).then((r) => {
        if (r.kind === 'stale') return;
        if (slowTimer.current) clearTimeout(slowTimer.current);
        setSlow(false);
        setPendingId(null);
        if (r.kind === 'ok') apply(r.detail);
        else if (r.kind === 'unavailable') setUnavailableId(item.id);
        // 그 밖의 실패·시간 초과는 지금까지처럼 그 회차 주소로 옮긴다(화면이 망가진 채 남지 않게)
        else window.location.assign(item.href);
      });
      return true;
    },
    [apply, loader, pendingId, unavailableId],
  );

  const path = roundPath(detail.eventId, locale);
  const booking = useMemo(() => bookingDataOf(detail, path, locale, notice), [detail, path, locale, notice]);
  const value = useMemo<SelectedRound>(
    () => ({
      detail,
      booking,
      path,
      loginHref: booking.loginHref,
      chosenId: pendingId ?? unavailableId ?? detail.eventId,
      slow,
      unavailable: unavailableId !== null && pendingId === null,
      select,
      prefetch: loader.prefetch,
    }),
    [detail, booking, path, pendingId, unavailableId, slow, select, loader],
  );

  return (
    <SelectedRoundContext.Provider value={value}>
      <DetailPersonalProvider eventId={detail.eventId} productionId={detail.productionId} loginHref={booking.loginHref}>
        <BookingProvider data={booking}>
          <PreverifyProvider eventId={detail.eventId} loginHref={booking.loginHref}>
            {children}
          </PreverifyProvider>
        </BookingProvider>
      </DetailPersonalProvider>
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
    </SelectedRoundContext.Provider>
  );
}
