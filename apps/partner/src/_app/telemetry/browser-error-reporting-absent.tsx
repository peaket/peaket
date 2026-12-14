// 공개 DSN이 없는 파트너 콘솔 빌드가 싣는 빈 조각(FIX-sentry-lazy-2026-12-14, docs/frontend.md §5.8 '관측 라이브러리의 몫').
// 서버 조각으로 둔다. 브라우저 조각으로 표시하면 빈 파일도 첫 JS에 덩어리와 참조가 생긴다
export function BrowserErrorReporting(): null {
  return null;
}
