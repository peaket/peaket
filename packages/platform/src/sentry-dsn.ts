// 오류 수집 받는 곳 주소(DSN) 꼴 검사. 서버(packages/platform/src/error-reporting.ts)와 브라우저(packages/telemetry/src/sentry.ts)가
// 같은 함수를 쓴다(docs/observability.md §11, 계획 docs/review/plans/F-01-12-sentry.md §3.1). 브라우저 패키지가 Node 서버 모듈을
// 끌어들이지 않게 이 파일은 아무것도 import하지 않는다(플랫폼 package.json의 `./sentry-dsn` 하위 경로).

/** 평문(http://) 받는 곳을 허락하는 환경: 로컬 가짜 수신기만(docs/api/guidelines.md §8 바깥 호출 표의 오류 수집 행은 HTTPS, 리뷰 RV012-1) */
const PLAINTEXT_DSN_ENVS: readonly string[] = ['local', 'ci'];

/**
 * DSN 꼴(<https>://<공개 키>@<호스트>[:포트]/<경로…>/<프로젝트 번호>)인지 본다. http://는 local·ci에서만 받는다.
 * Sentry의 해석기는 틀린 값을 콘솔에 그대로 찍어(키가 로그에 남는다) 쓰지 않는다
 */
export function isSentryDsn(value: string, environment: string): boolean {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  const scheme = u.protocol === 'https:' || (u.protocol === 'http:' && PLAINTEXT_DSN_ENVS.includes(environment));
  return scheme && /^\w+$/.test(u.username) && u.hostname.length > 0 && /\/\d+$/.test(u.pathname) && !u.search && !u.hash;
}
