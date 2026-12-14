// 오류 화면만 내는 브라우저 공개 파일(FIX-sentry-lazy-2026-12-14, docs/frontend.md §5.8). 묶음별 error.tsx가 쓴다.
// error.tsx는 브라우저 조각이라 index.ts 전체를 가져오면 미리보기 상태 목록까지 모든 경로의 첫 JS에 실린다
export { ErrorScreen } from './ui/ErrorScreen';
