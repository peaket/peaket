// 관제가 지켜보는 회차 하나. 주소의 ?event=가 원본이고, 주소에 없으면 앞 화면에서 고른 회차를 이어 쓰며 주소에도 적는다.
// 메뉴·경보·승인 링크에는 회차가 없으므로, 이어 쓰지 않으면 화면을 옮길 때마다 고른 회차가 풀린다(ADR-0650).
import { useCallback, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { opsApiAvailable } from '@/shared/api';
import { setLiveEvent } from '@/shared/api/live';
import { hostStore, useLiveHost } from '@/shared/model/live-host';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function eventIdOf(search: string): string | null {
  const value = new URLSearchParams(search).get('event');
  return value && UUID.test(value) ? value.toLowerCase() : null;
}

/** 주소의 회차만 바꾼다. 탭·거르기 같은 다른 칸은 그대로 둔다 */
export function withEvent(search: string, eventId: string | null): string {
  const params = new URLSearchParams(search);
  if (eventId) params.set('event', eventId);
  else params.delete('event');
  const text = params.toString();
  return text ? `?${text}` : '';
}

/** 회차마다 값이 다른 화면이 쓴다. screen은 접속 운영자 표시에 쓰는 화면 이름이고, isEnabled가 false면(견본 보드) 아무 일도 하지 않는다 */
export function useSelectedEvent(screen: string, isEnabled = true): string | null {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  const fromAddress = eventIdOf(search);
  const remembered = useLiveHost((s) => s.scope.eventId);
  const eventId = fromAddress ?? remembered;
  const isOn = isEnabled && opsApiAvailable();

  useEffect(() => {
    if (isOn) setLiveEvent(eventId, screen);
  }, [isOn, eventId, screen]);
  useEffect(() => {
    if (isOn && eventId && !fromAddress) navigate({ pathname, search: withEvent(search, eventId), hash }, { replace: true });
  }, [isOn, eventId, fromAddress, pathname, search, hash, navigate]);

  return isEnabled ? eventId : fromAddress;
}

/** 회차마다 값이 다른 화면. 여기서 고르면 그 자리에서 바뀌고, 다른 화면에서 고르면 대시보드로 간다 */
const EVENT_SCREENS = ['/dashboard', '/commands', '/audit', '/bot-review', '/investigations', '/research-exports'];

export function useChooseEvent(): (eventId: string | null) => void {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  return useCallback(
    (eventId) => {
      const isEventScreen = EVENT_SCREENS.includes(pathname) || pathname.startsWith('/commands/');
      // 주소에서만 지우면 기억한 회차가 다시 적힌다. 기억을 먼저 바꾼다
      if (hostStore.getState().scope.eventId !== eventId) setLiveEvent(eventId);
      if (isEventScreen) navigate({ pathname, search: withEvent(search, eventId) });
      else if (eventId) navigate({ pathname: '/dashboard', search: withEvent('', eventId) });
    },
    [navigate, pathname, search],
  );
}
