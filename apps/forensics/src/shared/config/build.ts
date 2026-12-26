// F-04-16 포렌식 앱의 빌드 갈래와 응답 헤더. 정본: docs/frontend.md §5.14.1(묶음 G·C+COEP)·§5.19,
// docs/features/forensic-replay.md §6.8, docs/design/d5 §7.17. 운영 빌드는 콘솔과 같은 출처의 /forensics/ 아래에 둔다.
import { consoleForensicsHeaders, staticAppHeaders } from '@peaket/config/headers/security-headers.mjs';

export type ForensicsMode = 'demo' | 'operating';

/**
 * 환경 값 PEAKET_FORENSICS_MODE를 빌드 갈래로 읽는다. 없거나 demo면 시험·시연, operating이면 운영이다.
 * 모르는 값은 조용히 demo로 떨어뜨리지 않고 던진다. 오타 하나로 운영 빌드가 데모로 나가는 일을 막는다.
 */
export function forensicsMode(env: Record<string, string | undefined>): ForensicsMode {
  const value = env.PEAKET_FORENSICS_MODE;
  if (value === undefined || value === 'demo') return 'demo';
  if (value === 'operating') return 'operating';
  throw new TypeError(`PEAKET_FORENSICS_MODE는 demo 또는 operating이어야 합니다: ${value}`);
}

/** Vite에 넘길 진입 HTML. 운영은 operating.html 하나, 시험·시연은 index.html 하나다 */
export function forensicsInput(mode: ForensicsMode): Record<string, string> {
  return mode === 'operating' ? { forensics: 'operating.html' } : { index: 'index.html' };
}

/** 정적 자산의 기준 경로. 운영은 콘솔과 같은 출처의 /forensics/ 아래에 둔다 */
export function forensicsBase(mode: ForensicsMode): '/' | '/forensics/' {
  return mode === 'operating' ? '/forensics/' : '/';
}

/** 갈래에 맞는 정본 응답 헤더. 값은 packages/config 한 곳에서만 만든다 */
function sourceHeaders(mode: ForensicsMode): Record<string, string> {
  return mode === 'operating' ? consoleForensicsHeaders() : staticAppHeaders('forensics');
}

/**
 * 개발 서버가 붙이는 헤더. 운영과 같은 격리(COOP·COEP)를 켜 두어 공유 메모리 여부를 같은 조건에서 본다.
 * 격리·리퍼러·권한 헤더만 걸고, 나머지는 배포 응답 정책과 미리보기 서버가 맡는다.
 */
export function forensicsDevHeaders(mode: ForensicsMode): Record<string, string> {
  const h = sourceHeaders(mode);
  return {
    'Referrer-Policy': h['Referrer-Policy'],
    'Cross-Origin-Opener-Policy': h['Cross-Origin-Opener-Policy'],
    'Cross-Origin-Embedder-Policy': h['Cross-Origin-Embedder-Policy'],
    'Permissions-Policy': h['Permissions-Policy'],
  };
}

/** 미리보기 서버는 빌드 결과를 그대로 내므로 정본 헤더를 모두 붙인다 */
export function forensicsPreviewHeaders(mode: ForensicsMode): Record<string, string> {
  return sourceHeaders(mode);
}
