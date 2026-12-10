// 파트너 콘솔 공개 빌드 값 모음(F-01-12-sentry, docs/frontend.md §5.14.6·§5.16).
// Next.js는 `process.env.NEXT_PUBLIC_*` 참조를 빌드 때 글자로 바꾼다. 그래서 이 파일에만 참조를 모으고,
// 설정 함수(browserErrorConfig)는 환경 변수를 직접 읽지 않는다(서버 DSN 이름이 브라우저 코드로 새지 않게).
export const browserErrorEnv: Record<string, string | undefined> = {
  NEXT_PUBLIC_PEAKET_SENTRY_DSN: process.env.NEXT_PUBLIC_PEAKET_SENTRY_DSN,
  NEXT_PUBLIC_PEAKET_ENV: process.env.NEXT_PUBLIC_PEAKET_ENV,
  NEXT_PUBLIC_PEAKET_DPL: process.env.NEXT_PUBLIC_PEAKET_DPL,
};
