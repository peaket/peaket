// 스캐너 앱이 부르는 API 주소와 실제 연결 스위치(docs/frontend.md §2.3, offline-gate §6.1).
// - 배포 이미지는 `VITE_SCANNER_LIVE=1`로 구워 실제 API를 기본으로 부른다(SCR-033~036·052).
// - 퍼블리싱(고정 데이터) 미리보기는 주소에 `?live=0`을 붙여 켠다. `?live=1`은 빌드 값과 무관하게 실제 연결을 켠다.
// - 운영 빌드에는 개발 주소가 남지 않는다(import.meta.env.DEV가 글자로 바뀐다).
const env = ((import.meta as unknown as { env?: Record<string, string | boolean | undefined> }).env ?? {}) as Record<string, string | boolean | undefined>;

export const SCANNER_API_ORIGIN: string =
  typeof env.VITE_SCANNER_API_ORIGIN === 'string' && env.VITE_SCANNER_API_ORIGIN
    ? env.VITE_SCANNER_API_ORIGIN
    : (env as { DEV?: boolean }).DEV
      ? 'http://localhost:3001'
      : 'https://scanner-api.peaket.example';

/** 주소의 `?live=1`·`?live=0`이 빌드 값보다 우선한다. 값이 없으면 빌드 `VITE_SCANNER_LIVE=1`을 따른다 */
export function liveRequested(search: string): boolean {
  let param: string | null = null;
  try {
    param = new URLSearchParams(search).get('live');
  } catch {
    param = null;
  }
  if (param === '1') return true;
  if (param === '0') return false;
  return env.VITE_SCANNER_LIVE === '1';
}
