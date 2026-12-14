// 빌드 별칭 `peaket-browser-errors`가 가리킬 조각(FIX-sentry-lazy-2026-12-14, next.config.ts가 쓴다).
// Next.js(Turbopack)는 값이 없는 NEXT_PUBLIC_* 참조를 상수로 접지 않아 조건문만으로는 SDK가 빌드에 남는다. 그래서 파일째 고른다

/**
 * 공개 DSN이 없거나 공백뿐이면 빈 조각, 있으면 오류를 모으는 조각(앱 폴더 기준 경로)
 * @param {Record<string, string | undefined>} env 빌드 환경 변수
 */
export function browserErrorsModule(env) {
  const dsn = env.NEXT_PUBLIC_PEAKET_SENTRY_DSN?.trim();
  return dsn ? './src/_app/telemetry/browser-error-reporting.tsx' : './src/_app/telemetry/browser-error-reporting-absent.tsx';
}
