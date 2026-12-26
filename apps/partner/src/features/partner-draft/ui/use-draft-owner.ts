'use client';
// 초안의 주인: 로그인한 계정의 구분 값(ADR-0607 결정 2). 계정을 읽지 못하면 아무 곳에도 저장하지 않는다.
import { usePartnerAccount } from '@/entities/partner-session';
import type { DraftOwner } from '../lib/browser-deps';

export function useDraftOwner(): DraftOwner {
  const { session } = usePartnerAccount();
  if (session.status === 'ready') return { status: 'known', accountKey: session.value.accountKey };
  return session.status === 'loading' ? { status: 'loading' } : { status: 'unknown' };
}
