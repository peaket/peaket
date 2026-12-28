// 화면 묶음별 보안 헤더 값의 한 곳(docs/frontend.md §5.14.1, docs/architecture.md §6.3, ADR-0065·ADR-0079·ADR-0111, BUILD_ORDER BAS-220).
// 정본은 §5.14.1의 글 상자와 헤더 표다. headers.test.mjs가 이 값과 정본이 글자까지 같은지 본다(정본을 고치면 여기도 고친다).
// 붙이는 곳은 묶음마다 다르다: 앱 서버(A 캐시 화면 ISR 응답, B proxy.ts), 배포 응답 헤더 정책(A′ 대기실, C 관제, D 스캐너, infra/),
// 정적 앱의 개발·미리보기 서버(vite·webpack 설정. 운영과 같은 헤더로 화면을 본다). HSTS·nosniff는 배포·게이트웨이 정책이 붙인다(ADR-0065 결정 3).
//
// 자리 표시: {n} 요청마다 만드는 nonce, {h} 빌드 때 정한 인라인 스크립트 해시 목록, {api}·{queue}·{queueFiles}·{partnerApi}·{opsApi}·
// {scannerApi} API 출처, {apiWs} 좌석 WebSocket 출처, {img} 이미지 파생본 출처, {identity} 본인확인기관 출처(연동 계약 때 확정이라 아직 값이 없다. 쓰는 곳이 넘긴다).
// 출처 값은 https·wss 출처(개발은 http://localhost·127.0.0.1)만 받는다. 채우지 않은 자리 표시가 남거나 꼴이 틀리면 만들지 않는다.

/** 운영 출처(정본 §5.14.1이 쓰는 이름). 환경마다 다른 값은 renderCsp의 origins로 넘긴다 */
export const PROD_ORIGINS = {
  api: 'https://api.peaket.example',
  queue: 'https://queue.peaket.example',
  queueFiles: 'https://queue-files.peaket.example',
  partnerApi: 'https://partner-api.peaket.example',
  opsApi: 'https://ops-api.peaket.example',
  scannerApi: 'https://scanner-api.peaket.example',
  apiWs: 'wss://api.peaket.example',
  /** 공연 포스터·배너 파생본(ADR-0199 결정 4) [가정] */
  img: 'https://img.peaket.example',
  /**
   * 소셜 제공자 인가 출처(로그인·재인증·로그인 수단 추가 양식의 form-action, ADR-0215) [가정, 연동 때 제공자 문서로 확정].
   * 카카오는 인가 주소(kauth)가 카카오계정 로그인(accounts)으로 넘기므로 둘 다 둔다(form-action은 제출 뒤 넘김마다 본다).
   * 로컬·CI에서 제공자 issuer를 모의 제공자로 바꾸면 쓰는 곳이 그 출처로 덮는다(apps/web page-headers.ts socialAuthOrigins)
   */
  kakaoAuth: 'https://kauth.kakao.com',
  kakaoAccounts: 'https://accounts.kakao.com',
  naverAuth: 'https://nid.naver.com',
  googleAuth: 'https://accounts.google.com',
};

/** 정본 글 상자의 '+' 줄(화면에 따라 더하거나 바꾸는 것). 로그인 화면의 소셜 제공자 form-action 출처는 [가정]이고 연동 때 제공자 문서로 확정한다 */
export const CSP_VARIANTS = {
  /** 사람 확인을 싣는 화면(추가 검증·파트너 로그인 묶음 B, 관제 로그인 묶음 C) */
  humanCheck: { add: { 'script-src': ['https://challenges.cloudflare.com'], 'frame-src': ['https://challenges.cloudflare.com'] } },
  /**
   * 공연장 지도를 싣는 화면(공연 상세, 묶음 A): 카카오 지도 JavaScript SDK와 타일·표식 자원(ADR-0501).
   * 키가 없거나 SDK를 싣지 못하면 오픈스트리트맵 삽입 지도로 위치를 유지한다(ADR-0461).
   */
  map: {
    add: {
      'script-src': ['https://dapi.kakao.com'],
      'style-src': ['https://*.kakaocdn.net', 'https://*.daumcdn.net'],
      'img-src': ['https://*.kakaocdn.net', 'https://*.daumcdn.net'],
      'connect-src': ['https://dapi.kakao.com', 'https://*.kakaocdn.net', 'https://*.daumcdn.net'],
      'frame-src': ['https://www.openstreetmap.org'],
    },
  },
  /** 카카오톡 공유를 여는 화면(공연 상세, 묶음 A): 누를 때 싣는 공식 SDK와 공유 창으로 보내는 양식(ADR-0461) */
  kakaoShare: { add: { 'script-src': ['https://t1.kakaocdn.net'], 'form-action': ['https://sharer.kakao.com'] } },
  /** 카카오 우편번호 검색을 여는 화면(굿즈 주문·결제, 묶음 E): 누를 때 싣는 공식 SDK와 검색 프레임(ADR-0494) */
  kakaoPostcode: {
    add: {
      'script-src': ['https://t1.kakaocdn.net'],
      'frame-src': ['https://postcode.map.kakao.com'],
    },
  },
  /** 본인확인을 여는 화면(공연 상세·월렛·스태프 초대 수락, 묶음 A·B) */
  identityForm: { add: { 'form-action': ['{identity}'] } },
  /** 로그인·로그인 수단 잇기 확인·재인증·로그인 수단 추가 화면(묶음 B): POST /login·/reauth·/link/{제공자} 뒤 303으로 제공자로 간다(ADR-0215) */
  socialLogin: { add: { 'form-action': ['{kakaoAuth}', '{kakaoAccounts}', '{naverAuth}', '{googleAuth}'] } },
  /** 파트너 콘솔(묶음 B): connect-src를 바꾼다 */
  partner: { set: { 'connect-src': ["'self'", '{partnerApi}'] } },
};

/** 관제 콘솔(묶음 C)의 Trusted Types 보고 모드 헤더. 정책 이름은 호스트와 원격마다 따로 준다(§5.14.1 'Trusted Types') */
export function trustedTypesReportOnly(remotes = ['queue', 'purchase']) {
  for (const r of remotes) if (!/^[a-z][a-z0-9-]*$/.test(r)) throw new TypeError(`원격 이름이 틀렸다: ${r}`);
  const names = ['peaket', 'peaket-webpack-host', ...remotes.map((r) => `peaket-webpack-${r}`), 'peaket-remote', 'default'];
  return `require-trusted-types-for 'script'; trusted-types ${names.join(' ')}; report-to csp`;
}

// 모든 묶음이 함께 쓰는 꼬리 지시문: 플러그인 개체를 막고(object-src), 상대 주소 기준을 막고(base-uri),
// 다른 사이트가 이 화면을 프레임에 넣지 못하게 하고(frame-ancestors), 위반 보고를 받을 곳을 정한다(report-to csp)
const TAIL = "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; report-to csp";

/** 묶음별 기본 CSP(정본 글 상자의 '+' 줄을 뺀 본문) */
export const CSP = {
  A:
    "default-src 'self'; script-src 'self' {h}; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data: blob: {img}; font-src 'self'; " +
    "connect-src 'self' {api} {queue} {queueFiles}; worker-src 'self'; manifest-src 'self'; frame-src 'none'; form-action 'self'; " +
    TAIL,
  'A′':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
    "connect-src 'self' {queue} {queueFiles} {api}; frame-src 'none'; manifest-src 'self'; form-action {identity}; " +
    TAIL,
  B:
    "default-src 'self'; script-src 'nonce-{n}' 'strict-dynamic'; style-src 'self' 'nonce-{n}'; style-src-attr 'unsafe-inline'; img-src 'self' data: blob: {img}; font-src 'self'; " +
    "connect-src 'self' {api} {queue} {queueFiles}; worker-src 'self'; manifest-src 'self'; frame-src 'none'; form-action 'self'; " +
    TAIL,
  C:
    "default-src 'none'; script-src 'self' {h}; style-src 'self'; img-src 'self' data: {img}; font-src 'self'; " +
    "connect-src 'self' {opsApi}; worker-src 'self'; manifest-src 'self'; form-action 'self'; " +
    TAIL,
  D:
    "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; " +
    "connect-src 'self' {scannerApi}; worker-src 'self'; manifest-src 'self'; form-action 'none'; " +
    TAIL,
  G:
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; font-src 'self'; " +
    "connect-src 'self'; worker-src 'self'; manifest-src 'self'; form-action 'none'; " +
    "object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
};

/**
 * B에 더하는 묶음(E 결제 화면, F 좌석 화면). 결제사 출처(토스페이먼츠·포트원)는 결제 위젯 스크립트·프레임·연결·이동에 쓴다.
 * 포트원 결제창은 portone.io가 아니라 checkout-service.prod.iamport.co에서 뜬다(2026-12-28 실제 시험 채널에서 확인)
 * (docs/frontend.md §5.14.1 [E 결제 화면], ADR-0253). 실제 결제사 문서로 확정 [가정].
 */
export const CSP_ADDITIONS = {
  E: {
    'script-src': ['https://js.tosspayments.com', 'https://cdn.portone.io'],
    'connect-src': ['https://js.tosspayments.com', 'https://*.tosspayments.com', 'https://cdn.portone.io', 'https://*.portone.io', 'https://checkout-service.prod.iamport.co'],
    'frame-src': ['https://js.tosspayments.com', 'https://*.tosspayments.com', 'https://cdn.portone.io', 'https://*.portone.io', 'https://checkout-service.prod.iamport.co'],
    'form-action': ['https://*.tosspayments.com', 'https://*.portone.io'],
  },
  F: { 'connect-src': ['{apiWs}'] },
};

/** CloudFront 응답 헤더 정책의 CSP 값 한도(ADR-0065). A′·C·D는 배포 응답 헤더 정책에 고정 문자열로 든다 */
export const CLOUDFRONT_CSP_MAX = 1783;

/** 보고 받을 곳(모든 묶음, G 제외. 서버가 없는 공개 위치라 보고를 두지 않는다) */
export const REPORTING_ENDPOINTS = 'csp="/_t/csp"';

const PERMISSIONS_OFF = 'camera=(), microphone=(), geolocation=(), usb=(), serial=(), hid=(), bluetooth=()';

/**
 * 화면 종류별 CSP 밖 헤더(정본 §5.14.1 헤더 표와 그 아래 '포렌식 리플레이 데모'). 소비자 웹의 복귀·스태프 화면(Referrer-Policy no-referrer),
 * 본인확인 복귀 화면 /verify/return(COOP unsafe-none)은 그 경로의 붙이는 곳이 따로 정한다
 */
export const PAGE_HEADERS = {
  web: { 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Cross-Origin-Opener-Policy': 'same-origin-allow-popups', 'Permissions-Policy': PERMISSIONS_OFF },
  seats: { 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Cross-Origin-Opener-Policy': 'same-origin', 'Permissions-Policy': PERMISSIONS_OFF },
  checkout: { 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Opener-Policy': 'same-origin-allow-popups', 'Permissions-Policy': PERMISSIONS_OFF },
  partner: { 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Opener-Policy': 'same-origin', 'Permissions-Policy': PERMISSIONS_OFF },
  console: { 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Opener-Policy': 'same-origin', 'Permissions-Policy': PERMISSIONS_OFF },
  scanner: {
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(self), microphone=(), geolocation=(), usb=(), serial=(), hid=(), bluetooth=()',
  },
  forensics: {
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
    'Permissions-Policy': PERMISSIONS_OFF,
  },
};

/** CSP에 넣는 출처의 꼴: https·wss, 개발은 http의 localhost·127.0.0.1 */
const ORIGIN_RE = /^(?:https|wss):\/\/[A-Za-z0-9.-]+(?::\d+)?$|^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/;
/** 로컬 http API의 WebSocket 출처. 정적 자산 CSP(staticAssetCsp)에서만 받는다 */
const LOCAL_WS_RE = /^ws:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/;

/** 정책 문자열의 한 지시문에 출처를 더하거나(replace면 바꾼다) 없으면 지시문을 object-src 앞에 더한다 */
function addSources(policy, directive, sources, replace = false) {
  const parts = policy.split('; ');
  const i = parts.findIndex((p) => p === directive || p.startsWith(`${directive} `));
  if (i >= 0) {
    if (replace) parts[i] = `${directive} ${sources.join(' ')}`;
    else {
      // CSP에서 'none'은 다른 출처와 함께 쓰면 지시문 전체를 무시하게 만든다. 출처를 더할 때는 'none'을 뺀다
      const kept = parts[i].slice(directive.length).trim().split(/\s+/).filter((s) => s && s !== "'none'");
      const merged = [...kept, ...sources.filter((s) => s !== "'none'")];
      parts[i] = `${directive} ${merged.length > 0 ? merged.join(' ') : "'none'"}`;
    }
  } else parts.splice(parts.findIndex((p) => p.startsWith('object-src')), 0, `${directive} ${sources.join(' ')}`);
  return parts.join('; ');
}

/**
 * 묶음 하나의 CSP를 만든다.
 * @param {'A' | 'A′' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G'} bundle
 * @param {{ nonce?: string, hashes?: string[], origins?: Partial<typeof PROD_ORIGINS> & { identity?: string }, variants?: Array<keyof typeof CSP_VARIANTS>, raw?: boolean }} [o]
 *   raw면 자리 표시를 그대로 둔다(정본 대조용)
 */
export function renderCsp(bundle, o = {}) {
  const base = bundle === 'E' || bundle === 'F' ? CSP.B : CSP[bundle];
  if (base === undefined) throw new TypeError(`모르는 묶음: ${bundle}`);
  let policy = base;
  for (const [d, s] of Object.entries(CSP_ADDITIONS[bundle] ?? {})) policy = addSources(policy, d, s);
  for (const v of o.variants ?? []) {
    const def = CSP_VARIANTS[v];
    if (!def) throw new TypeError(`모르는 변형: ${v}`);
    for (const [d, s] of Object.entries(def.add ?? {})) policy = addSources(policy, d, s);
    for (const [d, s] of Object.entries(def.set ?? {})) policy = addSources(policy, d, s, true);
  }
  if (o.raw) return policy;
  const origins = { ...PROD_ORIGINS, ...o.origins };
  for (const [k, v] of Object.entries(origins)) {
    if (!ORIGIN_RE.test(String(v))) throw new TypeError(`출처 ${k}의 꼴이 틀렸다: ${v}`);
  }
  if (policy.includes('{n}')) {
    // CSP3 권고: nonce는 128비트 이상(base64 22자 이상)
    if (!o.nonce || !/^[A-Za-z0-9+/=_-]{22,}$/.test(o.nonce)) throw new TypeError(`묶음 ${bundle}은 요청마다 만든 nonce(128비트 이상, base64 22자 이상)가 필요하다`);
    policy = policy.replaceAll('{n}', o.nonce);
  }
  if (policy.includes('{h}')) {
    const hashes = o.hashes ?? [];
    if (hashes.some((h) => !/^'sha(256|384|512)-[A-Za-z0-9+/=]+'$/.test(h))) throw new TypeError("해시는 'sha256-…' 꼴이어야 한다");
    policy = policy.replace(' {h}', hashes.length ? ` ${hashes.join(' ')}` : '');
  }
  for (const [k, v] of Object.entries(origins)) policy = policy.replaceAll(`{${k}}`, v);
  if (/\{[^}]*\}/.test(policy)) throw new TypeError(`채우지 않은 자리 표시가 남았다(본인확인기관 출처 등은 쓰는 곳이 넘긴다): ${policy}`);
  return policy;
}

/**
 * 결제 화면(E)에 한 겹 더하는 정책: 스크립트를 받는 출처만 못 박는다(소유자 결정 2026-12-25 마11).
 * 'strict-dynamic'은 우리 스크립트가 넣은 스크립트를 출처와 관계없이 믿고, 그때 출처 목록은 무시된다. 그래서 목록만 적은 정책을 따로 단다.
 * 브라우저는 두 정책을 모두 만족하는 것만 싣는다. 인라인은 첫 정책의 nonce가 막으므로 여기서는 열어 둔다(닫으면 우리 인라인까지 막힌다)
 * @param {{ variants?: Array<keyof typeof CSP_VARIANTS> }} [o]
 */
export function checkoutScriptOriginCsp(o = {}) {
  const extra = (o.variants ?? []).flatMap((v) => CSP_VARIANTS[v]?.add?.['script-src'] ?? []);
  return `script-src 'self' 'unsafe-inline' ${[...CSP_ADDITIONS.E['script-src'], ...extra].join(' ')}; report-to csp`;
}

/**
 * Next.js 앱 정적 자산(`/_next/static/*`)의 CSP(정본 §5.14.1 첫머리). Web Worker는 화면이 아니라 자기 스크립트 응답의 CSP를 따른다.
 * 앱이 주지 않으면 게이트웨이가 API 기본값을 붙여 Worker가 나머지 조각을 가져오지 못한다
 * @param {readonly string[]} connect Worker가 부르는 바깥 출처(없으면 같은 출처만)
 */
export function staticAssetCsp(connect) {
  for (const o of connect) if (!ORIGIN_RE.test(o) && !LOCAL_WS_RE.test(o)) throw new TypeError(`정적 자산 CSP 출처의 꼴이 틀렸다: ${o}`);
  return `default-src 'none'; script-src 'self'; connect-src ${["'self'", ...connect].join(' ')}; frame-ancestors 'none'`;
}

/**
 * 정적 앱의 응답 헤더(배포 응답 헤더 정책과 개발·미리보기 서버가 같은 값을 쓴다). HSTS·nosniff는 배포 정책이 더한다
 * @param {'queue-room' | 'console' | 'scanner' | 'forensics'} app
 * @param {{ hashes?: string[], origins?: Partial<typeof PROD_ORIGINS> & { identity?: string }, remotes?: string[] }} [o] 대기실(A′)은 origins.identity가 있어야 한다
 */
export function staticAppHeaders(app, o = {}) {
  const bundle = { 'queue-room': 'A′', console: 'C', scanner: 'D', forensics: 'G' }[app];
  if (!bundle) throw new TypeError(`정적 앱이 아니다: ${app}`);
  const page = app === 'queue-room' ? PAGE_HEADERS.web : PAGE_HEADERS[app];
  return {
    'Content-Security-Policy': renderCsp(bundle, o),
    ...(app === 'console' ? { 'Content-Security-Policy-Report-Only': trustedTypesReportOnly(o.remotes) } : {}),
    ...(bundle === 'G' ? {} : { 'Reporting-Endpoints': REPORTING_ENDPOINTS }),
    ...page,
  };
}

/**
 * 관제 콘솔 로그인 문서(`/login`)의 응답 헤더. 사람 확인 도구의 외부 출처를 이 문서에만 연다(ADR-0590).
 * 화면은 로그인에 들어올 때와 나갈 때 문서를 새로 열어, 로그인한 뒤의 화면은 이 권한을 갖지 않는다
 * @param {{ hashes?: string[], origins?: Partial<typeof PROD_ORIGINS> & { identity?: string }, remotes?: string[] }} [o]
 */
export function consoleLoginHeaders(o = {}) {
  return staticAppHeaders('console', { ...o, variants: ['humanCheck'] });
}

/**
 * 관제 콘솔 주소 아래 따로 여는 리플레이 페이지(`/forensics`)의 응답 헤더.
 * 콘솔 묶음 C에 COEP `require-corp`만 더한다(docs/frontend.md §5.14.1, docs/features/forensic-replay.md §6.8).
 * 배포(`deploy/`)는 동결 범위라 이 함수만 두고, 동결을 풀 때 CloudFront 헤더 정책에 연결한다.
 * @param {{ hashes?: string[], origins?: Partial<typeof PROD_ORIGINS> & { identity?: string }, remotes?: string[] }} [o]
 */
export function consoleForensicsHeaders(o = {}) {
  return { ...staticAppHeaders('console', o), 'Cross-Origin-Embedder-Policy': 'require-corp' };
}
