// 스캐너 앱이 부르는 API 주소와 실제 연결 스위치(docs/frontend.md §2.3, offline-gate §6.1).
// - 배포 이미지는 `VITE_SCANNER_LIVE=1`로 구워 실제 API를 기본으로 부른다(SCR-033~036·052).
// - 퍼블리싱(고정 데이터) 미리보기는 개발 서버와 `VITE_SCANNER_LIVE=1` 없이 만든 묶음에만 있다. 주소에 `?live=0`을 붙여 켠다.
//   배포 이미지에서는 `?live=0`도 실제 연결이고, 미리보기 화면과 고정 데이터는 묶음에 들지 않는다(ASVS 13.4.2·15.2.3).
// - 운영 빌드에는 개발 주소가 남지 않는다(import.meta.env.DEV가 글자로 바뀐다).
const env = ((import.meta as unknown as { env?: Record<string, string | boolean | undefined> }).env ?? {}) as Record<string, string | boolean | undefined>;

export const SCANNER_API_ORIGIN: string =
  typeof env.VITE_SCANNER_API_ORIGIN === 'string' && env.VITE_SCANNER_API_ORIGIN
    ? env.VITE_SCANNER_API_ORIGIN
    : (env as { DEV?: boolean }).DEV
      ? 'http://localhost:3001'
      : 'https://scanner-api.peaket.example';

/** 배포 이미지면 늘 참이다. 그 밖에서는 주소의 `?live=1`·`?live=0`이 우선하고, 값이 없으면 빌드 `VITE_SCANNER_LIVE=1`을 따른다 */
export function liveRequested(search: string, build: { DEV?: unknown; VITE_SCANNER_LIVE?: unknown } = env): boolean {
  if (build.VITE_SCANNER_LIVE === '1' && !build.DEV) return true;
  let param: string | null = null;
  try {
    param = new URLSearchParams(search).get('live');
  } catch {
    param = null;
  }
  if (param === '1') return true;
  if (param === '0') return false;
  return build.VITE_SCANNER_LIVE === '1';
}
