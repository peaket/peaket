// 뿌리 ESLint 설정(pnpm lint). 서비스 안 구조의 층 의존 방향 규칙(docs/architecture.md §3.1, 기술 검토 낮음-008)을 건다.
// 화면 코드에는 브라우저 지원 린트(eslint-plugin-compat과 MDN 자료를 직접 읽는 보조 규칙, docs/frontend.md §1.5)와 화면 보안 규칙
// (HTML 넣기·창 메시지 수신기 금지, asvs/delivery.md 3.2.2·3.5.5)을 건다. 서비스 코드에는 서비스 보안 규칙(공용 외부 호출 클라이언트 밖의
// fetch·node:http(s)·undici 금지, 응답 스키마 없는 새 라우트 처리기 금지, asvs/delivery.md 15.3.2·15.3.1, V-T31 ③)을 건다(BUILD_ORDER BAS-010 ①, ADR-0259).
// 화면·서비스 코드와 공용 서버 패키지(packages/platform/src)에는 프로토타입 오염 꼴 금지(asvs/delivery.md 15.3.6)를, 서비스 코드와 공용 서버 패키지에는
// sql.raw() 허용 목록(ADR-0037, architecture §8.3)을 건다. 처음에 Semgrep에 맡겼던 몫이다(BUILD_ORDER BAS-011 ②, ADR-0263 결정 6).
// 프로토타입 오염 꼴 금지는 이 설정이 보는 모든 파일(시험·이야기·스크립트·설정 파일 포함)에 켜 둔다(맨 끝에 두어 앞 설정이 끄지 못한다,
// devops §4.4 '리뷰 뒤 더한 규칙' ⑥, ADR-0263 결정 13).
import { serviceLayerConfigs } from './packages/config/eslint/service-layers.mjs';
import { serviceSecurityConfigs, serviceSecurityPlugin } from './packages/config/eslint/service-security.mjs';
import { webCompatConfigs, tsParser } from './packages/config/eslint/web-compat.mjs';
import { webSecurityConfigs, webSecurityPlugin } from './packages/config/eslint/web-security.mjs';
import { webBoundaryConfigs } from './packages/config/eslint/web-boundaries.mjs';
import { serverStateConfigs } from './packages/config/eslint/server-state.mjs';
import { mockApiBoundaryConfigs } from './packages/config/eslint/mock-api-boundaries.mjs';
import { screenTextConfigs } from './packages/config/eslint/screen-text.mjs';

/** 화면 코드(앱과 화면용 패키지의 소스). 브라우저 지원 린트를 건다(docs/frontend.md §1.5, BAS-210) */
export const WEB_FILES = [
  'apps/**/src/**/*.{ts,tsx,js,mjs}',
  'apps/web/app/**/*.{ts,tsx}',
  'apps/partner/app/**/*.{ts,tsx}',
  'packages/{ds,api-client,telemetry,validation,console-contract,seatmap}/src/**/*.{ts,tsx}',
];

/** 서비스 코드(서비스와 서비스 뼈대의 소스). 서비스 보안 규칙을 건다(시험 폴더 test/·test-int/는 소스 밖이다) */
const SERVICE_SOURCES = ['services/*/src', 'packages/platform/template/src'];
/** 서비스(와 화면)가 함께 쓰는 공용 패키지 소스. sql.raw·프로토타입 오염 규칙만 건다(공용 외부 호출 클라이언트 자신은 fetch를 쓴다) */
const SHARED_SERVER_SOURCES = ['packages/platform/src', 'packages/shuffle/src', 'packages/search-normalize/src'];

/**
 * 프로토타입 오염 규칙을 이 설정이 보는 모든 파일에 켠다. 이미 보는 파일 묶음(화면 코드 글롭, 기본으로 보는 JS)만 가리켜 새 파일을 린트에 들이지 않는다.
 * 앱·화면 패키지는 peaket-web/, 서비스·공용 패키지는 peaket-service/ 이름이다(줄 안 주석 끄기 검사가 두 이름을 본다)
 */
const PROTOTYPE_EVERYWHERE = [
  {
    // apps 뿌리의 TS(proxy.ts·next.config.ts·instrumentation.ts 등)까지 덮는다(ADR-0264 리뷰 S1). 그 파일들은 화면 린트(WEB_FILES) 밖이라
    // 여기서 빠지면 규칙이 꺼진 채 lint 대상에 남는다(packages/config/eslint/js-security.test.mjs).
    files: [...WEB_FILES, 'apps/**/*.{ts,tsx,js,mjs,cjs}'],
    languageOptions: { parser: tsParser, parserOptions: { ecmaFeatures: { jsx: true }, sourceType: 'module' } },
    plugins: { 'peaket-web': webSecurityPlugin },
    rules: { 'peaket-web/no-prototype-mutation': 'error' },
  },
  {
    files: ['services/**/*.{js,mjs,cjs}', 'packages/**/*.{js,mjs,cjs}', ...SERVICE_SOURCES.map((r) => `${r}/**/*.ts`), ...SHARED_SERVER_SOURCES.map((r) => `${r}/**/*.ts`)],
    ignores: ['apps/**'],
    plugins: { 'peaket-service': serviceSecurityPlugin },
    rules: { 'peaket-service/no-prototype-mutation': 'error' },
  },
];

/**
 * 앱의 운영 코드는 목업 처리기·가짜 값 도구를 가져오지 않는다(ADR-0196·0199, FE-T21). 시험·이야기(Storybook) 파일은 뺀다.
 * 가짜 API(apps/web/scripts/mock-api.mjs)는 고정 자료를 따로 띄우는 개발 도구라 앱 코드가 아니다
 */
// proxy.ts·instrumentation.ts는 서버에서만 돌고 화면 린트(TS 해석기)를 받지 않는다. 운영 묶음의 MSW 글자는 FE-T21이 막는다
const APP_RUNTIME_FILES = ['apps/**/src/**/*.{ts,tsx,js,mjs}', 'apps/web/app/**/*.{ts,tsx}', 'apps/partner/app/**/*.{ts,tsx}'];
const MOCK_SOURCE = /^(?:msw(?:\/.*)?|@faker-js\/faker(?:\/.*)?|.*\/scripts\/mock-api(?:\.mjs)?)$/;
const NO_MOCKS_IN_APPS = {
  files: APP_RUNTIME_FILES,
  ignores: ['**/*.test.*', '**/*.spec.*', '**/*.stories.*'],
  rules: {
    'no-restricted-imports': [
      'error',
      {
        paths: [
          { name: '@peaket/api-client', importNames: ['setOrvalClient'], message: 'api-client 클라이언트는 shared/api 한 곳에서만 꽂는다(ADR-0199 결정 3)' },
        ],
        patterns: [{ group: ['msw', 'msw/*', '@faker-js/faker', '@faker-js/faker/*', '**/scripts/mock-api', '**/scripts/mock-api.mjs'], message: '목업·가짜 값 도구는 운영 코드가 가져오지 않는다(ADR-0199 결정 2, FE-T21)' }],
      },
    ],
    'no-restricted-syntax': [
      'error',
      { selector: `ImportExpression[source.value=${MOCK_SOURCE}]`, message: '목업·가짜 값 도구는 동적 가져오기로도 가져오지 않는다(ADR-0199 결정 2, FE-T21)' },
    ],
  },
};
/** setOrvalClient를 꽂는 한 곳(ADR-0199 결정 3) */
const API_CLIENT_HOME = { files: ['apps/web/src/shared/api/index.ts', 'apps/console-host/src/shared/api/index.ts'], rules: { 'no-restricted-imports': 'off' } };

/** 느슨한 비교(==·!=) 금지. null 견주기(x == null)만 받는다(asvs/delivery.md 15.3.5) */
const STRICT_EQUALITY = { eqeqeq: ['error', 'always', { null: 'ignore' }] };

/** 앱 코드의 동적 코드 실행 금지: eval·new Function·문자열 타이머(setTimeout('…'))(asvs/seat-hold.md 1.3.2, ADR-0264, BUILD_ORDER HOT-220) */
// no-implied-eval은 전역으로 선언된 타이머만 본다. 그래서 타이머 이름을 전역으로 둔다(값은 바꾸지 않는다)
export const NO_DYNAMIC_CODE = {
  // 앱 운영 코드에 더해 화면용 패키지와 서비스 소스까지 넓힌다(asvs/seat-hold.md 1.3.2, ADR-0264 결정 2, 리뷰 S3).
  // 시험 폴더(test/·test-int/)와 이야기는 넣지 않는다
  files: [...APP_RUNTIME_FILES, 'packages/*/src/**/*.{ts,tsx,js,mjs}', 'services/*/src/**/*.{ts,tsx,js,mjs}'],
  languageOptions: { globals: { setTimeout: 'readonly', setInterval: 'readonly', execScript: 'readonly', window: 'readonly', self: 'readonly', globalThis: 'readonly' } },
  rules: { 'no-eval': 'error', 'no-implied-eval': 'error', 'no-new-func': 'error', ...STRICT_EQUALITY },
};

/**
 * 앱·패키지·서비스 코드의 엄격한 비교(null 대조만 예외)와 같은 객체의 겹친 키 금지. 느슨한 비교는 타입이 다른 값을 같다고 보고(ASVS 15.3.5),
 * 겹친 키는 앞의 값을 소리 없이 버린다(가지를 다시 올릴 때 next.config.ts에서 실제로 났다, W8-L1-ci-fix2)
 */
export const STRICT_CODE = {
  files: ['apps/**/*.{ts,tsx,js,mjs,cjs}', 'packages/*/src/**/*.{ts,tsx,js,mjs}', 'services/*/src/**/*.{ts,tsx,js,mjs}'],
  languageOptions: { parser: tsParser, parserOptions: { ecmaFeatures: { jsx: true }, sourceType: 'module' } },
  rules: { eqeqeq: ['error', 'always', { null: 'ignore' }], 'no-dupe-keys': 'error' },
};

/**
 * 파트너 콘솔은 Konva(위험 구성 요소, asvs/frontend.md 15.1.4)를 CMP-051 폴더(apps/partner/src/features/seatmap-canvas)에서만 가져온다(ADR-0264 결정 2).
 * 같은 규칙 이름의 설정은 뒤 것이 앞 것을 통째로 덮으므로 목업 금지(NO_MOCKS_IN_APPS)의 목록을 함께 싣는다. 그 폴더는 목업 금지만 받는다
 */
export const KONVA_HOME = 'apps/partner/src/features/seatmap-canvas/**';
const KONVA_MESSAGE = 'Konva는 CMP-051 폴더(apps/partner/src/features/seatmap-canvas)에서만 가져온다(ADR-0264 결정 2, asvs/frontend.md 15.1.4)';
const [MOCK_IMPORTS] = NO_MOCKS_IN_APPS.rules['no-restricted-imports'].slice(1);
const [MOCK_SYNTAX] = NO_MOCKS_IN_APPS.rules['no-restricted-syntax'].slice(1);
/** Konva 모듈 이름(작은·큰따옴표, require, 식 없는 템플릿 글자) */
const KONVA_SOURCE = String.raw`/^konva(?:\/.*)?$/`;
export const PARTNER_KONVA_OUTSIDE = {
  // apps/partner/msw 뿌리 파일(proxy.ts·next.config.ts)과 .jsx·.cjs·.mts·.cts까지 덮는다(리뷰 S1). 운영 코드가 아닌 scripts 폴더는 뺀다
  files: ['apps/partner/src/**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}', 'apps/partner/app/**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}', 'apps/partner/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}'],
  ignores: [KONVA_HOME, '**/*.test.*', '**/*.spec.*', '**/*.stories.*', '**/scripts/**'],
  languageOptions: { parser: tsParser, parserOptions: { ecmaFeatures: { jsx: true }, sourceType: 'module' } },
  rules: {
    'no-restricted-imports': ['error', { paths: MOCK_IMPORTS.paths, patterns: [...MOCK_IMPORTS.patterns, { group: ['konva', 'konva/*'], message: KONVA_MESSAGE }] }],
    'no-restricted-syntax': [
      'error',
      MOCK_SYNTAX,
      { selector: `ImportExpression[source.value=${KONVA_SOURCE}]`, message: KONVA_MESSAGE },
      { selector: `ImportExpression[source.type='TemplateLiteral'][source.quasis.0.value.cooked=${KONVA_SOURCE}]`, message: KONVA_MESSAGE },
      { selector: `CallExpression[callee.name='require'][arguments.0.value=${KONVA_SOURCE}]`, message: KONVA_MESSAGE },
      { selector: `CallExpression[callee.name='require'][arguments.0.type='TemplateLiteral'][arguments.0.quasis.0.value.cooked=${KONVA_SOURCE}]`, message: KONVA_MESSAGE },
    ],
  },
};

/**
 * 관제 원격 위젯 폴더(apps/widgets/<원격>/src)의 금지(docs/frontend.md §4.5 '금지', ASVS 3.2.3, ADR-0361 결정 7):
 * 바깥 통로(fetch·WebSocket·EventSource·XMLHttpRequest)와 브라우저 저장소(localStorage·sessionStorage·indexedDB)를 직접 쓰지 않고(호스트가 넘긴 ConsoleServices만),
 * 전역(window·globalThis·self·document)에 값을 두지 않으며, @peaket/* 가운데 계약 패키지(@peaket/console-contract)만 가져온다(공유 싱글턴은 호스트가
 * 실제로 내놓는 것만 쓴다: react·react-dom·계약 패키지). ESLint 내장 규칙만 쓴다. 같은 규칙 이름의 앞 설정(목업 금지)을 통째로 덮으므로 그 목록을 함께 싣는다
 */
export const REMOTE_WIDGET_FILES = ['apps/widgets/*/src/**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}'];
const REMOTE_GLOBAL_OBJECT = String.raw`/^(?:window|globalThis|self|document|top|parent|frames)$/`;
const REMOTE_CHANNEL = String.raw`/^(?:fetch|WebSocket|EventSource|XMLHttpRequest|localStorage|sessionStorage|indexedDB|BroadcastChannel|SharedWorker|Worker)$/`;
const REMOTE_GLOBAL_MESSAGE = '원격 위젯은 전역(window·globalThis·document)에 값을 두지 않는다(docs/frontend.md §4.5, ASVS 3.2.3)';
const REMOTE_CHANNEL_MESSAGE = '원격 위젯은 바깥 통로·브라우저 저장소를 직접 쓰지 않고 호스트가 넘긴 ConsoleServices만 쓴다(docs/frontend.md §4.5)';
export const REMOTE_WIDGET_RULES = {
  files: REMOTE_WIDGET_FILES,
  ignores: ['**/*.test.*', '**/*.spec.*', '**/*.stories.*'],
  languageOptions: { parser: tsParser, parserOptions: { ecmaFeatures: { jsx: true }, sourceType: 'module' } },
  rules: {
    'no-restricted-globals': [
      'error',
      ...['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest', 'localStorage', 'sessionStorage', 'indexedDB', 'BroadcastChannel', 'SharedWorker', 'Worker'].map((name) => ({ name, message: REMOTE_CHANNEL_MESSAGE })),
    ],
    'no-restricted-imports': [
      'error',
      {
        paths: MOCK_IMPORTS.paths,
        patterns: [
          ...MOCK_IMPORTS.patterns,
          { group: ['@peaket/*', '!@peaket/console-contract'], message: '원격 위젯은 @peaket/* 가운데 계약 패키지(@peaket/console-contract)만 가져온다(docs/frontend.md §4.5 공유 싱글턴, ADR-0361 결정 7)' },
        ],
      },
    ],
    'no-restricted-syntax': [
      'error',
      MOCK_SYNTAX,
      // window.x = …·globalThis['x'] = …·window.x += …·delete window.x
      { selector: `AssignmentExpression > MemberExpression.left[object.name=${REMOTE_GLOBAL_OBJECT}]`, message: REMOTE_GLOBAL_MESSAGE },
      { selector: `UpdateExpression > MemberExpression.argument[object.name=${REMOTE_GLOBAL_OBJECT}]`, message: REMOTE_GLOBAL_MESSAGE },
      { selector: `UnaryExpression[operator='delete'] > MemberExpression.argument[object.name=${REMOTE_GLOBAL_OBJECT}]`, message: REMOTE_GLOBAL_MESSAGE },
      // Object.assign(window, …)·Object.defineProperty(globalThis, …)·Reflect.set(window, …)
      {
        selector: `CallExpression[callee.object.name=/^(?:Object|Reflect)$/][callee.property.name=/^(?:assign|defineProperty|defineProperties|set)$/][arguments.0.name=${REMOTE_GLOBAL_OBJECT}]`,
        message: REMOTE_GLOBAL_MESSAGE,
      },
      // window.fetch(…)·globalThis.localStorage 같은 전역 객체를 거친 통로
      { selector: `MemberExpression[object.name=${REMOTE_GLOBAL_OBJECT}][property.name=${REMOTE_CHANNEL}]`, message: REMOTE_CHANNEL_MESSAGE },
      { selector: `MemberExpression[object.name=${REMOTE_GLOBAL_OBJECT}][property.value=${REMOTE_CHANNEL}]`, message: REMOTE_CHANNEL_MESSAGE },
      // 동적 가져오기로도 다른 @peaket/* 패키지를 가져오지 않는다
      { selector: `ImportExpression[source.value=/^@peaket./]:not([source.value=/^@peaket.console-contract$/])`, message: '원격 위젯은 @peaket/* 가운데 계약 패키지만 가져온다(ADR-0361 결정 7)' },
    ],
  },
};

// 계약 생성물(packages/contracts/src/gen)만 뺀다. 화면이 묶는 생성물(packages/ds/src/gen 토큰, BAS-040의 packages/api-client/src/gen orval 호출 함수)은
// 브라우저 지원 린트를 받는다(구간 1 끝 정리)
/**
 * 포렌식 합성 생성기의 금지 함수(FX-T1, docs/features/forensic-replay.md §5.3).
 * 실행 중 로그·지수·거듭제곱·삼각 함수와 시계·난수를 쓰면 엔진마다 마지막 자리가 달라질 수 있다.
 * 표를 만드는 빌드 스크립트(apps/forensics/scripts/build-inv-cdf.mjs)는 이 범위 밖이다.
 */
export const FORENSICS_GENERATOR_FILES = ['apps/forensics/src/features/scenario/model/{prng,cdf,scenario}.ts', 'apps/forensics/src/entities/replay/model/checkpoint.ts', 'apps/forensics/src/shared/lib/math.ts'];
const FORENSICS_DETERMINISM_MESSAGE = '포렌식 생성기는 결정적이어야 한다. 로그·지수·삼각 함수, Math.random, Date.now, performance.now를 쓰지 않는다(FX-T1)';
const FORENSICS_FORBIDDEN_MATH = [
  'random', 'log', 'log10', 'log2', 'log1p', 'exp', 'expm1', 'pow', 'round', 'ceil',
  'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2',
  'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh', 'cbrt', 'hypot',
];
export const FORENSICS_GENERATOR_RULES = {
  files: FORENSICS_GENERATOR_FILES,
  rules: {
    'no-restricted-properties': [
      'error',
      ...FORENSICS_FORBIDDEN_MATH.map((property) => ({ object: 'Math', property, message: FORENSICS_DETERMINISM_MESSAGE })),
      { object: 'Date', property: 'now', message: FORENSICS_DETERMINISM_MESSAGE },
      { object: 'performance', property: 'now', message: FORENSICS_DETERMINISM_MESSAGE },
    ],
    'no-restricted-syntax': [
      'error',
      MOCK_SYNTAX,
      { selector: `NewExpression[callee.name='Date']`, message: FORENSICS_DETERMINISM_MESSAGE },
      { selector: `CallExpression[callee.name='Date']`, message: FORENSICS_DETERMINISM_MESSAGE },
    ],
  },
};

export default [
  { ignores: ['**/node_modules/**', '**/dist/**', '**/dist-poc/**', '**/dist-check/**', '**/dist-error-sdk/**', '**/.next/**', '**/.next-*/**', '**/.turbo/**', 'packages/contracts/src/gen/**'] },
  ...serviceLayerConfigs(['services/*/src/modules', 'packages/platform/template/src/modules'], ['services/edge-flag-writer/src']),
  ...serviceSecurityConfigs(SERVICE_SOURCES, { sharedRoots: SHARED_SERVER_SOURCES, root: import.meta.dirname }),
  ...webCompatConfigs(WEB_FILES),
  // 창 메시지 수신기 금지(처음의 NO_WINDOW_MESSAGE)는 화면 보안 규칙으로 옮겼고, 범위를 앱 코드에서 화면 코드 전체로 넓혔다
  ...webSecurityConfigs(WEB_FILES),
  // 화면 앱 구조: FSD 층 방향·조각 공개 파일·파일 이름·받는 값 타입 이름·Next.js 경로 파일(ADR-0329). 들이기 전 위반은 기준선 파일에 둔다
  ...webBoundaryConfigs(),
  // 화면의 서버 값 읽기는 TanStack Query로(ADR-0600). useEffect로 REST를 부르던 곳은 기준선 파일에 개수로 두고 줄이기만 한다
  ...serverStateConfigs(),
  // 가짜 API의 가져오기 방향: 기능 폴더끼리 가져오지 않고, 업무 규칙은 HTTP와 MSW를 모른다(ADR-0634)
  ...mockApiBoundaryConfigs(),
  // 관제·파트너 화면 글에 내부 번호(명령 1·POL-032 등)를 보이지 않는다(d5 §9.2)
  ...screenTextConfigs(),
  NO_MOCKS_IN_APPS,
  API_CLIENT_HOME,
  ...PROTOTYPE_EVERYWHERE,
  PARTNER_KONVA_OUTSIDE,
  REMOTE_WIDGET_RULES,
  FORENSICS_GENERATOR_RULES,
  NO_DYNAMIC_CODE,
  STRICT_CODE,
];
