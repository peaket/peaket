// 로그인이 필요한 경로 묶음(마이페이지·계정 설정·고객센터 문의)의 레이아웃: 비로그인이면 화면 스크립트가 로그인 화면으로 보낸다
// (서버는 쿠키로 로그인 여부를 정하지 않는다, ADR-0065 결정 8, 소유자 피드백 2026-12-21)
import type { ReactNode } from 'react';
import { MemberOnly } from '@/entities/me';

export function MemberLayout({ children }: { children: ReactNode }) {
  return <MemberOnly>{children}</MemberOnly>;
}
