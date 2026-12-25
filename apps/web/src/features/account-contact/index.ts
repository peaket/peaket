'use client';

// 계정 연락처(등록한 휴대폰 번호의 가린 값) 읽기(ADR-0503). 주문서 두 곳(SCR-011·015)이 같이 쓰고, 계정 설정과 같은 프로필 캐시다.
// entities/me에 두면 그것을 쓰는 모든 화면의 첫 JS에 실리므로(좌석 화면의 미리 받기 목록도 흔들린다, scripts/seat-preload.mjs) 따로 둔다.
import { useCallback } from 'react';
import { useLateQuery } from '@peaket/api-client/query/late';
import { ORIGINS } from '@/shared/config/origins';
import type { ContactPhoneState } from '@/entities/me';

const loadContact = async () => (await import('@/entities/me/browser')).lateContactPhone();

/**
 * 계정 연락처 상태. API 출처가 없으면(상태 미리보기) initial을 그대로 쓴다.
 * reload: 인증을 마쳤거나 주문이 contact-required로 거절됐을 때 다시 읽는다. 받은 번호가 있으면 다시 읽는 동안 그대로 보인다
 */
export function useAccountContact(initial: ContactPhoneState = { kind: 'loading' }): { state: ContactPhoneState; reload: () => void } {
  const read = useLateQuery('', ORIGINS.api ? loadContact : null);
  const retry = read.status === 'error' ? read.retry : undefined;
  const reload = useCallback(() => {
    if (retry) retry();
    else if (ORIGINS.api) void import('@/entities/me/browser').then((m) => m.refreshProfile(), () => undefined);
  }, [retry]);
  const state: ContactPhoneState = read.status === 'ready' ? read.data : read.status === 'error' ? { kind: 'error' } : initial;
  return { state, reload };
}
