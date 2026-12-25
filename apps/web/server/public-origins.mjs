// 웹 서버가 실행 중에 읽는 바깥 주소의 시작 검사(U-20, ADR-0563). 서비스의 같은 규칙은 packages/platform/src/public-address.ts다.
// - PEAKET_SITE_ORIGIN: 정규 주소·구조화 데이터의 절대 주소. 틀리면 검색 결과가 없는 도메인을 가리킨다
// - PEAKET_STAFF_WEB_ORIGIN: 스태프 전용 호스트. 틀리면 스태프 화면이 모두 404다
export const RUNTIME_ORIGINS = ['PEAKET_SITE_ORIGIN', 'PEAKET_STAFF_WEB_ORIGIN'];
const NON_PROD_ENVS = new Set(['local', 'ci', 'demo']);
const PLACEHOLDER = /(?:^|\.)example\.(?:com|net|org)$|\.(?:example|test|invalid|localhost)$|^localhost$|^[\d.]+$/;

/** 진짜 https 출처인가(자리 표시 도메인·IP·경로가 붙은 값은 아니다) */
export function isRealOrigin(value) {
  if (!URL.canParse(value ?? '')) return false;
  const u = new URL(value);
  return u.protocol === 'https:' && value.replace(/\/$/, '') === u.origin && u.hostname.includes('.') && !PLACEHOLDER.test(u.hostname);
}

/** PEAKET_ENV가 local·ci·demo가 아니면(운영으로 본다) 두 출처가 진짜여야 한다. 아니면 던진다 */
export function assertPublicOrigins(env = process.env) {
  if (NON_PROD_ENVS.has(env.PEAKET_ENV ?? '')) return;
  const bad = RUNTIME_ORIGINS.filter((n) => !isRealOrigin(env[n]?.trim()));
  if (bad.length > 0) throw new Error(`${bad.join('·')}이 없거나 자리 표시 도메인이다: PEAKET_ENV=${JSON.stringify(env.PEAKET_ENV ?? '')}는 운영으로 보므로 실제 https 출처가 있어야 시작한다`);
}
