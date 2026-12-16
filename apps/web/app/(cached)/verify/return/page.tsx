// 본인확인 기관에서 돌아온 뒤의 화면 경로(/verify/return). 화면 구현은 _pages/verify-return에 있다.
export { VerifyReturnPage as default, metadata } from '@/_pages/verify-return';

// 주소 값(searchParams)을 Suspense 밖에서 읽는 요청 화면이라 즉시 이동 셸을 두지 않는다고 표시한다(BUILD_ORDER HOT-323, 개발 서버 'URL data during prerendering')
export const instant = false;
