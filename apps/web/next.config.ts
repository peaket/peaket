// 소비자 웹의 Next.js 빌드 설정(docs/frontend.md §2.3·§2.5·§5.18, BUILD_ORDER HOT-290).
// 입력: PEAKET_NEXT_DIST(산출 폴더), PEAKET_POC(SEED CSS PoC 빌드), NEXT_PUBLIC_PEAKET_PG_SIMULATOR(데모 결제창),
//       PEAKET_DEV_STATIC_ORIGIN·PEAKET_DEV_QUEUE_ROOM_ORIGIN(개발 서버의 가짜 API·대기실 주소) 같은 환경 값과
//       server/cache-env.mjs·deployment-id.mjs.
// 출력: 운영 standalone 산출물에 캐시 처리기·보안(SRI)·서비스 워커 설정을 걸어 둔 Next.js 설정.
// 실행: apps/web에서 `next build`(또는 뿌리 `pnpm build`)가 이 파일을 읽는다. 시험은 server/*.test.mjs·test-int/*.build.test.mjs.
import path from 'node:path';
import type { NextConfig } from 'next';
import { withSerwist } from '@serwist/turbopack';
import { PROD_ORIGINS, staticAssetCsp } from '@peaket/config/headers/security-headers.mjs';
import { seedLayeredAlias } from '@peaket/ds/seed-layered-alias';
import { cacheConfig } from './server/cache-env.mjs';
import { deploymentIdOf } from './server/deployment-id.mjs';
import { hideSourceMaps } from './scripts/hide-source-maps.mjs';
import { writeSeatPreload } from './scripts/seat-preload.mjs';
import { writeServiceWorker } from './scripts/service-worker.mjs';
import { browserErrorsModule } from './src/_app/telemetry/build-alias.mjs';

// SEED CSS 층 PoC 빌드(FE-T36, tools/web-checks/seed-css/). 이때만 page.poc.tsx가 경로가 된다(운영 빌드에는 탐침 화면이 없다)
const seedCssPoc = process.env.PEAKET_POC === 'seed-css';

// 소비자 웹(docs/frontend.md §2.3·§2.5·§5.14.1, BUILD_ORDER HOT-290).
// - Cache Components를 켠다: (cached) 묶음은 빌드 때 정적 셸, (request) 묶음은 루트 레이아웃이 요청 nonce를 읽어 정적 셸 없이 그린다(FE-T35).
// - 해시 방식(SRI)을 켠다: 외부 스크립트에 integrity를 단다(배포 경로의 변조 확인). App Router 인라인 스크립트는 덮지 못한다(SRI PoC, csp/web.spec.mjs).
// - 화면 묶음별 보안 헤더는 proxy.ts가 단다.
// 계약 패키지는 개발 서버에서도 빌드한 dist를 읽는다: 원본(src/gen)의 './x.js' 가져오기를 Turbopack이 .ts로 풀지 못해 로그인 경로가 500이 된다
const CONTRACTS_DIST = {
  '@peaket/contracts/proto': '../../packages/contracts/dist/proto/index.js',
  '@peaket/contracts/openapi/tickets': '../../packages/contracts/dist/openapi/tickets.js',
};
// 데모 SIMULATOR 결제창은 빌드 값이 있을 때만 묶음에 든다(FE-T21, ADR-0253). 그 밖은 대역을 싣는다
const simulatorWindowModule = process.env.NEXT_PUBLIC_PEAKET_PG_SIMULATOR === '1' ? './src/entities/payment/windows/simulator.ts' : './src/entities/payment/windows/simulator-absent.ts';

const config: NextConfig = {
  reactStrictMode: false,
  poweredByHeader: false,
  // 퍼블리싱 중 여러 사람이 같은 앱을 동시에 빌드할 때만 산출 폴더를 나눈다(기본은 .next)
  distDir: process.env.PEAKET_NEXT_DIST ?? '.next',
  // 운영 이미지는 standalone 산출물만 담는다(docs/frontend.md §5.18, ASVS 13.4.1, HOT-390).
  // server/start.mjs는 `<distDir>/standalone/apps/web/server.js`가 있으면 그것을 안쪽 포트에 띄운다.
  output: 'standalone',
  // 출시 후보 커밋 SHA를 배포 식별자로 쓴다(화면·서버 배포 식별자가 다르면 새로고침, HOT-390).
  deploymentId: deploymentIdOf(),
  // 공유 캐시 처리기(docs/frontend.md §5.18 '공유 캐시 처리기 세부', HOT-390): 환경 값과 관계없이 늘 미리 그린 화면 캐시(cacheHandler)와
  // 'use cache'(cacheHandlers.default)를 걸고 메모리 캐시를 0으로 한다. standalone server.js는 이 설정을 빌드 때 굳히므로 걸지 말지를 환경으로 정하지 않는다
  // (BAT-170 리뷰 R170-1). 저장소는 처리기가 실행 때 고른다: PEAKET_WEB_CACHE_REDIS_URL이 있으면 Redis, 없으면 프로세스 메모리(local·ci·demo).
  // server/start.mjs가 산출물의 required-server-files.json을 보고 두 처리기·메모리 0이 아니면 뜨지 않는다. 두 처리기 파일과 redis는 Next.js가 standalone에 추적해 싣는다
  ...cacheConfig(),
  // 서버 묶음에 넣지 않고 실행 때 node_modules에서 불러오는 패키지(docs/frontend.md §5.18 '앱 서버 실행'). 까닭은 둘이다.
  // - 공유 캐시 처리기의 redis와 하위 패키지 다섯(BAT-170 첫 JS 예산): 묶음에 넣으면 서버 모듈 수가 늘어 모듈 번호가 길어지고, 그 번호가
  //   브라우저 묶음에도 실려 첫 JS가 경로마다 약 0.35~0.43kB 커진다. 밖에 둔 패키지는 Next.js 추적으로 standalone node_modules에 실린다
  //   (test-int/standalone-scm.build.test.mjs가 본다)
  // - 앱 서버 텔레메트리 @peaket/platform(instrumentation.ts, BUILD_ORDER HOT-400): Node가 그대로 읽는다(OTel SDK가 모듈 읽기를 가로채 계측한다)
  // - platform은 작업 공간 패키지라 이름만으로는 밖에 두어지지 않는다. 그래서 platform이 쓰는 OTel SDK 여섯을 이 앱의 직접 의존성으로 두고
  //   (판 적기는 packages/platform/package.json과 같다) 같은 배열에 넣는다. 묶으면 서버 모듈 번호가 한 자리 길어져 첫 JS가 경로마다 약
  //   0.4~0.5kB 는다(2026-11-17 develop CI, 계획 docs/review/plans/W8-L1-ci-fix4.md)
  // 이 키는 하나만 둔다. 같은 키를 두 번 쓰면 뒤의 값이 앞을 조용히 덮는다(2026-11-16 develop CI, 계획 docs/review/plans/W8-L1-ci-fix2.md)
  serverExternalPackages: [
    'redis',
    '@redis/client',
    '@redis/bloom',
    '@redis/json',
    '@redis/search',
    '@redis/time-series',
    '@peaket/platform',
    '@opentelemetry/api',
    '@opentelemetry/core',
    '@opentelemetry/exporter-trace-otlp-proto',
    '@opentelemetry/resources',
    '@opentelemetry/sdk-node',
    '@opentelemetry/sdk-trace',
  ],
  transpilePackages: ['@peaket/ds', '@peaket/api-client', '@peaket/seatmap'],
  // JSX 런타임을 우리 것으로 바꾼다(tsconfig.json jsxImportSource): 한국어가 든 요소를 로케일 화면에서 그 언어로 그린다(ADR-0461)
  // SEED recipe를 층 판(@layer seed-components)으로 돌린다. Turbopack은 내보내기 조건 seed-layered를 고르지 못해서다(d2 §1, FE-T36)
  // 오류 수집 조각은 공개 DSN이 있을 때만 묶음에 든다(docs/frontend.md §5.8 '관측 라이브러리의 몫')
  turbopack: { root: path.join(import.meta.dirname, '../..'), resolveAlias: { ...seedLayeredAlias(import.meta.dirname), ...CONTRACTS_DIST, 'peaket-l10n/jsx-runtime': './src/shared/i18n/jsx/jsx-runtime.ts', 'peaket-l10n/jsx-dev-runtime': './src/shared/i18n/jsx/jsx-dev-runtime.ts', 'peaket-content-phrases': process.env.PEAKET_DEMO_CONTENT === '1' ? './scripts/mock-api/demo-phrases/index.ts' : './src/shared/i18n/content/absent.ts', 'peaket-pg-simulator-window': simulatorWindowModule, 'peaket-browser-errors': browserErrorsModule(process.env) } },
  pageExtensions: seedCssPoc ? ['poc.tsx', 'tsx', 'ts', 'jsx', 'js'] : ['tsx', 'ts', 'jsx', 'js'],
  // 루트 레이아웃이 둘((cached)·(request))이라 맞는 경로가 없는 주소는 app/global-not-found.tsx가 받는다(Next.js 16 실험 기능)
  cacheComponents: true,
  // 링크는 경로마다 하나인 정적 셸(App Shell)만 미리 받는다(Cache Components 새 프로젝트 권장값, Next.js 'Adopting Partial Prefetching')
  partialPrefetching: true,
  // instantInsights: '눌렀을 때 바로 뜨는지' 개발 서버 검사는 instant를 직접 적은 화면만 한다. 기본값('warning')은 레이아웃의 instant = false와
  // 관계없이 모든 화면을 검사해, 주소 값을 기다렸다 그리기로 한 화면마다 오류를 띄운다. 바로 떠야 하는 화면은 instant = true를 적는다
  experimental: { globalNotFound: true, sri: { algorithm: 'sha256' }, instantInsights: { validationLevel: 'manual-warning' } },
  // 숨김 소스 맵(docs/frontend.md §5.18, HOT-291): 맵을 만들되, 컴파일 직후(정적 화면을 만들기 전) static/의 JS·CSS 끝 링크를 지우고
  // 지운 JS의 새 해시로 SRI 표를 고치며 맵을 static/ 밖(<distDir>/browser-source-maps/)으로 옮긴다. 맵은 올리지 않는다(오류 도구 단계에서 올린다)
  productionBrowserSourceMaps: true,
  compiler: {
    runAfterProductionCompile: async ({ distDir }) => {
      hideSourceMaps({ distDir });
      // 좌석 화면 자산 목록(대기실이 차례 전에 받는다, ADR-0216 결정 3). PoC 빌드에도 같은 경로가 있어 함께 만든다
      writeSeatPreload({ distDir });
      // 월렛·킬 스위치·웹 푸시 서비스 워커를 빌드 때 묶어 <distDir>/serwist/ 아래에 둔다. 숨김 소스 맵 뒤라 미리 저장 판이 배포 파일과 맞고,
      // 경로 처리기는 요청 때 다시 묶지 않는다(BAT-171 시험 이의 6)
      await writeServiceWorker({ distDir });
    },
  },
  // next dev가 앱 폴더에 AGENTS.md를 만들지 않게 한다(저장소 규칙은 뿌리 CLAUDE.md·docs가 정한다)
  agentRules: false,
  // 이미지는 image-worker가 만든 파생본을 CDN에서 바로 받는다. /_next/image는 쓰지 않고, 폭 목록은 파생본 단계와 같다(ADR-0199 결정 4)
  images: { loader: 'custom', loaderFile: './src/shared/lib/image-loader.ts', deviceSizes: [320, 640, 960, 1280], imageSizes: [] },
  // 정적 자산의 CSP(docs/frontend.md §5.14.1): 좌석맵 Worker는 화면이 아니라 자기 스크립트 응답의 CSP를 따른다. 스냅샷·실시간 좌석을 팬 API에서 받는다
  async headers() {
    if (process.env.NODE_ENV !== 'production') return [];
    const api = process.env.NEXT_PUBLIC_API_ORIGIN || PROD_ORIGINS.api;
    // https면 wss, 로컬 http면 ws
    return [{ source: '/_next/static/:path*', headers: [{ key: 'Content-Security-Policy', value: staticAssetCsp([api, api.replace(/^http/, 'ws')]) }] }];
  },
  // 인기 굿즈 대기열은 아직 만들지 않았다(FR-015 '뒤 단계'). 그 주소를 열면 상품 화면으로 돌린다
  async redirects() {
    return [{ source: '/shop/:productId/queue', destination: '/shop/:productId', permanent: false }];
  },
  // 개발 서버에서만:
  // - 같은 출처 정적 파일(랭킹 파일)을 계약 모양 가짜 API(scripts/mock-api.mjs)로 넘긴다(ADR-0199 결정 2)
  // - 대기실 경로(`/queue/{id}`)와 대기실 자산(`/_q/*`)을 대기실 개발 서버로 넘긴다. 운영의 CloudFront 경로 나눔처럼
  //   같은 출처가 되어 공연 상세가 쓴 사전 검증 토큰을 대기실이 읽는다(ADR-0211 결정 5). `/queue/{id}/verify`(추가 검증)는 이 앱의 화면이다
  async rewrites() {
    if (process.env.NODE_ENV !== 'development') return [];
    const mock = process.env.PEAKET_DEV_STATIC_ORIGIN;
    const queueRoom = process.env.PEAKET_DEV_QUEUE_ROOM_ORIGIN || 'http://localhost:3004';
    return [
      ...(mock ? [{ source: '/v1/home/rankings.json', destination: `${mock}/v1/home/rankings.json` }] : []),
      // 좌석맵 파일(www 출처 정적 파일, 대기실이 차례 전에 미리 받는다, ADR-0216)
      ...(mock ? [{ source: '/v1/events/:eventId/seatmap-layouts/:file', destination: `${mock}/v1/events/:eventId/seatmap-layouts/:file` }] : []),
      { source: '/queue/:eventId', destination: `${queueRoom}/queue/:eventId` },
      { source: '/_q/:path*', destination: `${queueRoom}/_q/:path*` },
    ];
  },
};

// 월렛 서비스 워커(offline-gate §2·§4, BAT-350, ADR-0363 결정 5·6·7). 빌드 때 scripts/service-worker.mjs가 묶고 app/my/tickets/sw.js/route.ts(월렛·킬 스위치)와
// app/push/sw.js/route.ts(웹 푸시)가 그 파일을 낸다.
// withSerwist는 esbuild를 서버 외부 패키지로 둔다(빌드 때 묶기에 쓴다).
export default withSerwist(config);
