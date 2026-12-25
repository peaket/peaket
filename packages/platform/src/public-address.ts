// 바깥에 보이는 주소 설정의 시작 검사(FIX-public-origin-2026-12-25). 메일·알림 링크, 로그인 출처처럼 고객이 보거나 여는 주소가 대상이다.
// 없을 때 자리 표시 주소로 조용히 돌면 고객이 열리지 않는 링크를 받는다. 그래서 staging·prod는 값이 없거나, https가 아니거나,
// 자리 표시 도메인(RFC 2606·6761의 example·test·invalid·localhost)이면 시작하지 않는다. local·ci·demo·시험은 기본값을 쓴다.
import { PlatformConfigError, PRODUCTION_PEAKET_ENVS } from './config.js';

type Env = Readonly<Record<string, string | undefined>>;

/** 진짜 주소가 있어야 하는 환경인가. PEAKET_ENV가 없으면 NODE_ENV=production일 때만 그렇다 */
export const needsRealAddress = (env: Env): boolean => (env.PEAKET_ENV ? (PRODUCTION_PEAKET_ENVS as readonly string[]).includes(env.PEAKET_ENV) : env.NODE_ENV === 'production');

/** 문서와 시험에만 쓰는 도메인인가(example.com 꼴, .example·.test·.invalid·localhost). 주소 자리에 IP를 적은 것도 진짜 도메인이 아니다 */
export function isPlaceholderHost(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return h === '' || !h.includes('.') || /(?:^|\.)example\.(?:com|net|org)$/.test(h) || /\.(?:example|test|invalid|localhost)$/.test(h) || /^[\d.]+$/.test(h) || h.startsWith('[');
}

/** 도메인 하나(사람 확인의 호스트, 메일 도메인). 빈 값은 기본값이고, staging·prod는 진짜 도메인이어야 한다 */
export function publicHostFromEnv(env: Env, name: string, fallback: string): string {
  const raw = env[name]?.trim();
  if (needsRealAddress(env)) {
    if (!raw) throw new PlatformConfigError(`${name}이 없다(staging·prod는 실제 도메인을 넣어야 한다)`);
    if (isPlaceholderHost(raw)) throw new PlatformConfigError(`${name}에 자리 표시 도메인이 남았다: ${raw}`);
  }
  return raw || fallback;
}

/** 끝의 /를 모두 뗀다. 정규식(/\/+$/)은 /가 길게 이어진 글에서 제곱으로 느려져 쓰지 않는다 */
function withoutTrailingSlashes(address: string): string {
  let end = address.length;
  while (end > 0 && address[end - 1] === '/') end -= 1;
  return address.slice(0, end);
}

/**
 * 바깥에 보이는 주소 하나. 끝의 /는 뗀다. 쿼리·조각·사용자 정보는 어느 환경에서도 받지 않고, path: true가 아니면 경로도 받지 않는다.
 * local·ci·demo·시험은 빈 값이면 fallback이고 http도 받는다
 */
export function publicAddressFromEnv(env: Env, name: string, fallback: string, o: { path?: boolean } = {}): string {
  const strict = needsRealAddress(env);
  const raw = env[name]?.trim();
  if (!raw) {
    if (strict) throw new PlatformConfigError(`${name}이 없다(staging·prod는 고객이 여는 실제 주소를 넣어야 한다. 없으면 열리지 않는 링크가 나간다)`);
    return withoutTrailingSlashes(fallback);
  }
  if (!URL.canParse(raw)) throw new PlatformConfigError(`${name}이 주소가 아니다: ${raw}`);
  const url = new URL(raw);
  if (url.protocol !== 'https:' && (strict || url.protocol !== 'http:')) throw new PlatformConfigError(`${name}은 https 주소여야 한다: ${raw}`);
  if (url.search !== '' || url.hash !== '' || url.username !== '' || url.password !== '') throw new PlatformConfigError(`${name}에는 쿼리·조각·사용자 정보를 붙일 수 없다`);
  if (!o.path && url.pathname !== '/') throw new PlatformConfigError(`${name}은 경로가 없는 출처여야 한다: ${raw}`);
  if (strict && isPlaceholderHost(url.hostname)) throw new PlatformConfigError(`${name}에 자리 표시 도메인이 남았다: ${raw}`);
  return withoutTrailingSlashes(raw);
}
