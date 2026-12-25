'use client';
// SCR-016 후기 모달을 주소 값(?reviews=all · ?review=new · ?report=)으로 띄운다. 공연 상세는 캐시 화면이라(ISR, BUILD_ORDER HOT-311)
// 서버가 주소 값을 읽지 않고 화면 스크립트가 읽는다(useSearchParams는 Suspense 안에서만, 정적 셸에는 아무것도 그리지 않는다).
// 모달 안 목록·요약·쓰기·신고는 core-svc 후기 API에 연결한다. 운영자 조치는 운영자 화면에서 moderator를 참으로 준다.
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';

// 후기 모달 본체(목록·쓰기·신고·운영자 조치, api-client 실행부)는 첫 화면 JS 예산에서 뺀다.
// 주소가 모달을 가리킬 때만 이 덩어리를 받는다(next/dynamic, docs/frontend.md §5.8).
const ReviewModalsResolved = dynamic(() => import('./ReviewModalsResolved').then((m) => m.ReviewModalsResolved), {
  ssr: false,
  loading: () => null,
});

export interface ReviewModalsFromUrlProps {
  /** 회차 id(공연 상세 주소의 id) */
  eventId: string;
  title: string;
  /** 이 공연의 회차(쓰기 모달의 회차 고르기) */
  rounds: readonly { value: string; label: string }[];
  /** 로그인 전(쓰기·신고는 로그인 안내로 바뀐다) */
  guest: boolean;
  /** 관제 운영자 조치를 함께 보일지(운영자 화면에서만 참) */
  moderator?: boolean;
}

/** 주소가 모달을 가리킬 수 있는 값. 하나도 없으면 고르는 규칙도 받지 않는다 */
const KEYS = process.env.NODE_ENV === 'production' ? ['reviews', 'review', 'report'] : ['reviews', 'review', 'report', 'state'];

function Inner(props: ReviewModalsFromUrlProps) {
  const query = useSearchParams();
  return KEYS.some((k) => query.has(k)) ? <ReviewModalsResolved {...props} /> : null;
}

export function ReviewModalsFromUrl(props: ReviewModalsFromUrlProps) {
  return (
    <Suspense fallback={null}>
      <Inner {...props} />
    </Suspense>
  );
}
