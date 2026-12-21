'use client';
// SCR-002 고른 회차(ADR-0500)의 공유 값. 공급자는 RoundState.tsx, 읽는 쪽은 예매 묶음·판매 조건·후기·로그인 링크다.
// 공급자 파일과 나눠 둔 것은 Booking.tsx(읽는 쪽)와 RoundState.tsx(Booking의 공급자를 그린다)가 서로 가져오지 않게 하려는 것이다.
import { createContext, useContext } from 'react';
import type { EventDetail } from '../model/detail';
import type { BookingData } from './Booking';

export interface SelectedRound {
  /** 지금 화면에 그린 회차 값(처음은 서버가 그린 회차) */
  detail: EventDetail;
  /** 예매 묶음 값(detail과 로케일·로그인 주소로 만든다) */
  booking: BookingData;
  /** 고른 회차 주소(로케일 접두 포함) */
  path: string;
  loginHref: string;
  /** 칩이 선택으로 보일 회차: 받는 중이면 막 고른 회차, 판매 중지면 그 회차 */
  chosenId: string;
  /** 받기가 300ms를 넘었다(예매 묶음 뼈대를 보인다) */
  slow: boolean;
  /** 고른 회차가 없거나 판매 중지다(404·410) */
  unavailable: boolean;
  /** 칩 누르기를 맡는다. 참이면 링크 이동을 막는다 */
  select: (item: { id: string; href: string }) => boolean;
  prefetch: (eventId: string) => void;
}

export const SelectedRoundContext = createContext<SelectedRound | null>(null);

/** 공연 상세 안이면 고른 회차, 밖(미리보기 등)이면 null */
export function useSelectedRound(): SelectedRound | null {
  return useContext(SelectedRoundContext);
}

/** 로그인 링크: 고른 회차로 돌아오게 한다. 공연 상세 밖이면 받은 값 그대로 */
export function useRoundLoginHref(fallback: string): string {
  return useContext(SelectedRoundContext)?.loginHref ?? fallback;
}
