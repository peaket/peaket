'use client';
// 공연 상세의 [휴대폰 본인확인] 버튼을 늦게 가져온다(첫 화면 JS 예산, docs/frontend.md §5.8, HOT-321).
// 본인확인 흐름(기관 창·결과 대화상자)은 본인확인 전인 로그인한 팬에게만 그리므로 첫 묶음에 넣지 않는다.
// 가져오는 동안은 같은 모양의 누를 수 없는 버튼을 둔다(자리가 흔들리지 않게).
import { lazy, Suspense } from 'react';
import type { VerifyIdentityButtonProps } from '@/features/identity-verify';
import { useSelectedRound } from './round-context';

const VerifyIdentityButton = lazy(() => import('@/features/identity-verify').then((m) => ({ default: m.VerifyIdentityButton })));

/** 공연법 적용 대상이 아닌 것으로 보는 장르(POL-001). 이 입장권 때문에 처음 본인확인하면 연계정보 별도 동의를 먼저 받는다(ADR-0550) */
const EXEMPT_GENRES: ReadonlySet<string> = new Set(['팬미팅']);

export function VerifyButtonLazy(props: VerifyIdentityButtonProps) {
  const genre = useSelectedRound()?.detail.genre;
  return (
    <Suspense
      fallback={
        <button className={props.className} style={props.style} type="button" aria-disabled="true" aria-describedby={props.describedBy}>
          {props.children}
        </button>
      }
    >
      <VerifyIdentityButton {...props} ciConsent={genre !== undefined && EXEMPT_GENRES.has(genre)} />
    </Suspense>
  );
}
