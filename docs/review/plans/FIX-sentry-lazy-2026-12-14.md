# 작업 계획: FIX-sentry-lazy-2026-12-14 — 오류 SDK를 첫 화면 묶음에서 떼어 첫 그리기 뒤에 싣는다

- **묶음**: FIX-sentry-lazy-2026-12-14(OPS-070, INF-010, INT-01). B등급 코드 묶음이고 시험 먼저다(계획 → 시험 → 시험 리뷰 → 구현 → 기록, ADR-0372). `Batch-Grade`는 달지 않는다.
- **바탕**: 통합 가지 `integrate/2026-12-14-r2`의 `beef6711f`, 작업 가지 `fix/sentry-lazy-2026-12-14`. 통합 가지가 `develop`에 들기 전에 이 고침이 들어가야 한다.
- **정본**: `docs/frontend.md` §5.8(첫 JS 예산, '관측 라이브러리의 몫')·§5.14.1(CSP)·§5.14.2(SRI)·§5.16('오류 도구'), `docs/observability.md` §11, ADR-0457. 이 계획 커밋이 §5.8·§5.16·observability §11의 빈칸(언제 싣나, 그 사이 오류, 놓치는 구간)을 먼저 채웠다. ADR-0457의 결정(한 모듈이 잠금, 같은 출처 터널, 앱 넷)은 바뀌지 않아 새 ADR은 쓰지 않는다.
- **말 풀이**: 'DSN'은 오류를 받을 곳의 공개 주소, '첫 JS'는 첫 화면 HTML이 바로 싣는 자바스크립트의 gzip 합, '시작 조각'은 첫 묶음에 남는 작은 코드, '대기열'은 SDK가 오기 전에 난 오류를 잠깐 모으는 메모리 목록이다.

## 목표와 비목표

1. 공개 DSN이 없는 빌드는 SDK를 내려받지 않고, 첫 JS도 오류 수집이 없던 때와 같거나 작다.
2. DSN이 있으면 첫 그리기(문서 `load` 사건) 뒤에 SDK를 싣고, 그 사이 오류를 20건 [가정]까지 모았다가 같은 잠금·가림·표본으로 보낸다. SDK를 못 실어도 화면은 그대로다.
3. 모든 경로가 지금 예산 안이다. **예산과 기준선은 올리지 않는다.** DSN이 있는 빌드도 같다.

비목표: 터널·수집기·CSP·게이트웨이 변경, 가림 규칙 변경, 실제 DSN 넣기(소유자 몫), SDK 축소판 만들기, 실패한 SDK를 다시 받기.

## 지금 모습(2026-12-14 확인)

| 화면 앱 | Sentry를 부르나 | 첫 화면에 실리는 자리 | 잰 값(SDK 있음 → import를 뺀 빌드) |
| --- | --- | --- | --- |
| 소비자 웹 | 예 | `_app/layouts/RootDocument.tsx` → `telemetry/browser-error-reporting.tsx`(모든 경로) | 월렛 197.4 → 165.7kB(한도 166), 홈 207.0 → 175.3(175.8), 결제 203.3 → 171.6(180), 좌석 214.4 → 182.7(200), 추가 검증 201.6 → 169.9(200) |
| 파트너 콘솔 | 예 | `_app/layouts/RootLayout.tsx` | `/events` 202.7kB(한도 250, 이미 SDK 포함) |
| 관제 콘솔 | 예 | `bootstrap.tsx` 첫 import | 대시보드 262.3kB(한도 250) |
| 스캐너 | 예 | `main.tsx` 첫 import | 147.9kB(한도 150, 이미 SDK 포함) |
| 대기실·포렌식 | 아니오 | — | 바꾸지 않는다 |

- 월렛은 SDK가 없어도 한도까지 약 0.3kB뿐이다(통합 기록의 다른 잰 값은 165.9kB). 시작 조각 시제품은 gzip 262B, Turbopack 덩어리 꼴로 감싸면 약 460B라 그대로 더하면 월렛이 넘는다.
- 같은 빌드에서 군더더기를 찾았다. `app/(cached)/error.tsx`와 `app/(request)/error.tsx`가 `@/_pages/system-notice` 전체 공개 파일을 가져와, 미리보기용 상태 목록(`shared/config/screens.discovery.ts`의 후기 모달 상태 글자들)이 모든 소비자 경로의 첫 JS에 실린다. 그 덩어리가 600B이고, 오류 화면만 가져오면 약 200B다. 이것을 걷어 시작 조각의 자리를 만든다.
- Next.js(Turbopack)는 값이 없는 `NEXT_PUBLIC_*`를 상수로 접지 않는다(빌드 산출물에서 `env.NEXT_PUBLIC_…` 참조가 남는 것을 확인). 그래서 조건문만으로는 코드가 남고, 이미 있는 방식(`peaket-pg-simulator-window` 빌드 별칭, FE-T21)을 쓴다. webpack의 `DefinePlugin` 빈 글자와 Vite의 없는 `import.meta.env.*`는 상수로 접힌다.

## 설계

```
첫 묶음: 시작 조각(듣기 + 대기열) ──load 뒤──▶ import(앱의 시작 모듈 + sentry.ts + SDK)
                                                └ init → 듣기 멈춤·대기열 꺼내기 → 하나씩 capture
```

- **경계**: `packages/telemetry/src/sentry-lazy.ts`(새 하위 경로 `./sentry-lazy`)는 첫 묶음에 들어도 되는 유일한 오류 코드다. `./sentry`·`@sentry/*`·`@peaket/platform`을 값으로 가져오지 않는다(타입만). 앱의 경로 틀·환경 값도 늦은 덩어리에 둔다.
- **크기**: 시작 조각은 Turbopack 덩어리 껍데기까지 0.5kB [가정], 껍데기 없이 묶은 크기는 400B [가정] 이하다.
- **DSN 없음**: Next.js 앱 둘은 빌드 별칭 `peaket-browser-errors`가 빈 서버 조각(`browser-error-reporting-absent.tsx`, `'use client'` 없음, `null` 반환)을 고른다. 첫 JS에 0바이트다. 관제는 `__CONSOLE_SENTRY_DSN__`, 스캐너는 `import.meta.env.VITE_PEAKET_SENTRY_DSN`이 비면 `import()`째 사라진다.
- **언제**: `document.readyState`가 `complete`면 다음 작업(`setTimeout 0`), 아니면 `load` 사건 뒤 다음 작업이다. 한 번만 부르고 다시 하지 않는다.
- **넘기기**: SDK `init`(자기 듣기를 건다) → 시작 조각의 듣기를 떼고 대기열을 꺼냄 → `captureException`. 한 작업 안에서 끝나 겹치거나 비는 틈이 없다. 사건은 SDK의 `beforeSend`와 표본을 그대로 거친다.
- **실패**: `import()` 거절·시작 예외·틀린 DSN·틀린 표본이면 듣기를 떼고 대기열을 버린다. 콘솔에 쓰지 않고, 처리되지 않은 거절을 남기지 않는다.
- **CSP·SRI**: 늦은 덩어리는 각 번들러가 만드는 같은 출처 파일이다. 묶음 A·C·D의 `script-src 'self'`, 묶음 B·E·F의 `'strict-dynamic'`(믿는 스크립트가 넣은 스크립트)로 실행된다. `/_next/static/` 덩어리의 SRI는 §5.14.2의 표·바이트 대조가 그대로 덮는다. 관제는 webpack의 `peaket-webpack-host` Trusted Types 정책을 거친다. 인라인 스크립트는 만들지 않는다.
- **스캐너 오프라인**: 서비스 워커의 미리 저장 목록(`sw-precache.json`)은 빌드의 모든 파일이다. DSN이 있는 빌드의 SDK 덩어리는 목록에 두어 오프라인으로 켠 기기도 나중 오류를 모은다. 서비스 워커의 배경 내려받기라 첫 그리기를 막지 않는다.

놓치는 구간은 정본 §5.16 '놓치는 오류'에 적었다. 지금 구현도 시작 모듈이 실행되기 전의 오류는 놓치므로 ①은 새로 생기는 구멍이 아니고, ②~④가 새로 생긴다.

### 공개 인터페이스

```ts
// packages/telemetry/src/sentry-lazy.ts
export const ERROR_QUEUE_LIMIT = 20;
export type QueuedErrorEvent = ErrorEvent | PromiseRejectionEvent;
/** 듣기를 떼고 모은 것을 난 차례로 준다. 두 번째부터는 빈 목록 */
export type TakeQueuedErrors = () => readonly QueuedErrorEvent[];
export interface ErrorCollectorModule { start(take: TakeQueuedErrors): void }
export function queueErrorsUntilLoaded(load: () => Promise<ErrorCollectorModule>, host?: Window): void; // host 기본 window

// packages/telemetry/src/sentry.ts (더하는 칸만)
interface BrowserErrorOptions { queued?: TakeQueuedErrors }
interface BrowserErrorDeps { capture?(error: unknown, hint: { mechanism: { handled: false; type: string } }): void }
```

- `capture`에 넘기는 값: `ErrorEvent`는 `error ?? message`, 거절은 `reason`. `type`은 `auto.browser.global_handlers.onerror` 또는 `…onunhandledrejection`(SDK가 쓰는 이름 그대로).
- 앱마다 시작 모듈은 `start(take)` 하나를 내보낸다.

## 손댈 파일(구현)

| 파일 | 무엇 |
| --- | --- |
| `packages/telemetry/src/sentry-lazy.ts`(새), `src/sentry.ts`, `package.json` | 위 인터페이스, `exports`에 `./sentry-lazy` |
| `apps/web/src/_app/telemetry/browser-error-reporting.tsx` | `'use client'`. `window`가 있으면 `queueErrorsUntilLoaded(() => import('./browser-error-start'))`만 부른다 |
| `apps/web/src/_app/telemetry/browser-error-start.ts`(새), `browser-error-reporting-absent.tsx`(새), `build-alias.mjs`(새) | 설정을 읽어 `startBrowserErrorReporting({ …, queued: take })`, 빈 조각, `browserErrorsModule(env)`(DSN이 공백뿐이면 빈 조각) |
| `apps/web/next.config.ts`, `tsconfig.json`, `_app/layouts/RootDocument.tsx` | 별칭 `peaket-browser-errors`, 타입 경로, 가져오는 이름 |
| `apps/web/src/_pages/system-notice/browser.ts`(새), `app/(cached)/error.tsx`, `app/(request)/error.tsx` | 오류 화면만 내는 브라우저 공개 파일로 바꾼다(ADR-0329가 허락하는 `browser.ts`) |
| `apps/partner/…`의 같은 파일 넷과 `next.config.ts`·`tsconfig.json`·`RootLayout.tsx` | 웹과 같은 꼴 |
| `apps/console-host/src/shared/lib/telemetry/sentry.ts`, `sentry-start.ts`(새) | `if (__CONSOLE_SENTRY_DSN__) queueErrorsUntilLoaded(() => import(/* webpackChunkName: "error-sdk" */ './sentry-start'))`. `bootstrap.tsx`의 첫 import 자리는 그대로 |
| `apps/scanner/src/telemetry/sentry.ts`, `sentry-start.ts`(새) | 같은 꼴(`import.meta.env.VITE_PEAKET_SENTRY_DSN`) |
| `tools/web-checks/budgets/limits.mjs` | `ERROR_STARTER_KB = 0.5` |
| `tools/web-checks/budgets/build-error-sdk.mjs`(새), `playwright.budgets.config.mjs`, `seed-css/serve-all.mjs`, `.github/workflows/ci-web.yml` `budgets` 잡 | 가짜 DSN을 넣은 스캐너 빌드(`dist-error-sdk`, 환경 `ci`)와 그 정적 서버, 프로젝트 `error-sdk` |
| `docs/security/asvs/frontend.md` 14.2.3 | 시험 칸에 `F0112L`을 더한다 |

## 시험

시험 이름은 `F0112L`로 시작한다. `F0112S ④`~는 F-01-12-sentry 계획이 이미 잡아 둔 번호라 쓰지 않는다.

| 시험 | 파일 | 단언 |
| --- | --- | --- |
| `F0112L ①` 대기열과 때 | `packages/telemetry/test/sentry-lazy.test.ts`(새) | 부르자마자 `error`·`unhandledrejection`을 듣는다. `load` 전에는 `load()`를 0번, 뒤에는 정확히 한 번 부른다. 이미 `complete`면 같은 작업 안에서는 0번, 다음 작업에서 한 번. 오류 21건이면 먼저 난 20건만 난 차례로 준다(19·20·21 경계). `take()` 뒤에는 듣지 않고 두 번째 `take()`는 빈 목록 |
| `F0112L ②` 못 실었을 때 | 같은 파일 | `load()` 거절과 `start` 예외 각각: 듣기가 떼이고, 대기열이 비고, `load()`를 다시 부르지 않고, 처리되지 않은 거절과 콘솔 출력이 0이다 |
| `F0112L ③` 넘기기 | `packages/telemetry/test/sentry.test.ts` | 차례가 `init` → `queued()` → `capture`다. `Error`·글자뿐인 거절·`error`가 없는 `ErrorEvent`의 값과 `handled: false`·`type`이 위 표대로다. DSN 없음·틀린 꼴·틀린 표본·`init` 예외면 `queued()`로 비우고 `capture`는 0번. 기존 `F0112S ①`은 그대로 통과 |
| `F0112L ④` 첫 묶음 경계와 크기 | `apps/web/src/_app/telemetry/error-starter-size.test.mjs`(새, 앱의 `esbuild`) | 시작 조각을 묶은 입력 목록에 `@sentry/`·`packages/platform`·`telemetry/src/sentry.ts`·앱 `config.ts`가 없고, 최소화한 gzip이 400B 이하다. 짝 확인: 늦은 모듈을 묶으면 SDK 표지가 있다 |
| `F0112L ⑤` 앱 잇기 | 앱 넷의 기존 `F0112S ②` 시험 파일 | 첫 묶음 파일은 `./sentry-lazy`만 값으로 가져오고 시작 모듈은 `import()`로만 부른다. 시작 모듈이 `app`·`dsn`·`environment`·`release`·`routes`·`queued`를 넘긴다. `browserErrorsModule`은 DSN 없음·빈 글자·공백이면 빈 조각, 있으면 진짜 조각이고, 빈 조각 파일에 `'use client'`가 없다. `F0112S ②`에서 옛 배치를 고정한 단언만 옮기고 잠금 단언(SDK 직접 import 금지, 서버 DSN 금지, `useEffect` 금지, 첫 import 자리, 대기실 제외)은 지우지 않는다 |
| `F0112L ⑥` 예산 | `tools/web-checks/budgets/js.spec.mjs` | DSN 없는 운영 빌드의 산출 폴더(웹·파트너 `.next/static`, 관제·스캐너 `dist`) 어디에도 SDK 표지 `auto.browser.global_handlers`가 없다. 오류를 모으는 앱 넷의 모든 경로에서 잰 값 + 0.5kB가 한도 이하다. 월렛·로그인 첫 JS에 후기 상태 글자 `신고기관 바로가기`가 없다 |
| `F0112L ⑦` 진짜 SDK 흐름 | `tools/web-checks/budgets/error-sdk.spec.mjs`(새, DSN을 넣은 스캐너 빌드) | 첫 HTML 스크립트에 SDK 표지가 없고 `load` 뒤에 받은 덩어리에 있다. `DOMContentLoaded`에서 던진 이메일 든 오류가 같은 출처 `/_t/err`로 한 번 가고 본문에 이메일이 없고 `[REDACTED]`가 있다. SDK 덩어리를 막으면 화면은 그려지고 `/_t/err` 요청과 새 화면 오류가 0이다. 다른 출처 요청이 0이다. DSN 없는 스캐너 빌드는 같은 오류에 요청 0 |

- `F0112L ⑦`의 짝 확인은 한 방향으로 끝내지 않는다. 오류를 던지지 않으면 `/_t/err`가 0인 것도 함께 본다.
- 기준 트리에서 실패해야 할 것: ①~⑤·⑦은 모듈이나 배치가 없어 실패, ⑥은 크기와 표지로 실패.

### 틀린 구현(시험이 잡아야 하는 것)

1. `sentry-lazy.ts`가 `sentry.ts`를 값으로 가져온다(④·⑥). 2. `load`를 기다리지 않고 바로 `import()`한다(①·⑦). 3. 상한이 없거나 마지막 20건을 남긴다(①). 4. 듣기를 `init` 앞에서 뗀다(③). 5. 떼지 않아 SDK와 두 번 보낸다(①·⑦). 6. `import()` 거절을 잡지 않는다(②·⑦). 7. 대기열을 SDK를 거치지 않고 `fetch`로 보낸다(③·⑦의 가림). 8. DSN이 없어도 덩어리를 빌드에 남긴다(⑥).

## 구현 뒤 확인(숫자를 계획 파일에 남긴다)

1. DSN 없이 `PEAKET_BUILDS=prod node seed-css/build.mjs` 뒤 `playwright test -c playwright.budgets.config.mjs --project=js --project=chunks --project=error-sdk`.
2. 소비자 웹을 가짜 DSN(`NEXT_PUBLIC_PEAKET_SENTRY_DSN`, `NEXT_PUBLIC_PEAKET_ENV=ci`)으로 한 번 더 빌드해 월렛 166kB·홈 175.8kB 이하를 잰다. CI는 이 빌드를 만들지 않고 ⑥의 0.5kB 몫으로 막는다.
3. 월렛이 한 번이라도 넘으면 예산을 올리지 말고 멈춰 보고한다.
4. `pnpm --filter @peaket/telemetry test`, 앱 넷의 `test`, 타입 검사, `pnpm lint`, CSP 시험(`playwright.csp.config.mjs`), 문서 점검.

## 되돌리기

- 값으로 끄기: 공개 DSN을 빼고 다시 빌드하면 시작 조각과 SDK가 모두 빠진다.
- 코드로 되돌리기: 이 묶음의 구현 커밋을 되돌리면 SDK가 첫 묶음으로 돌아가 예산 검사가 막는다. 그때는 `F-01-12-sentry`의 화면 잇기까지 함께 되돌린다. 저장 자료와 계약은 바뀌지 않는다.

## 남은 위험

- 소비자 웹·파트너 이미지의 `Dockerfile`에는 DSN 빌드 인자가 없어, 지금 올리는 이미지는 늘 꺼져 있다. 실제 DSN을 넣을 때 인자를 더하고 위 확인 2를 다시 한다.
- `browserSentryOptions`는 시작할 때의 주소를 한 번만 읽는다(앞 묶음의 동작). 앱 안에서 화면을 옮긴 뒤의 오류에도 처음 화면의 경로 틀이 붙는다. 이 묶음은 고치지 않고 정리 목록에 남긴다.
- Turbopack이 덩어리를 나누는 방식은 화면 코드에 따라 바뀐다. 월렛 여유가 0.5kB 안팎이라 다른 묶음이 월렛에 코드를 더하면 다시 넘을 수 있다.

## 실패 확인

**고친 시험과 새 시험**(`F0112L`): ① 5개·② 2개 `packages/telemetry/test/sentry-lazy.test.ts`, ③ 4개 `sentry.test.ts`, ④ 3개 `error-starter-size.test.mjs`, ⑤ 앱마다 2~4개(모두 12개), ⑥ 예산 18개와 상수 1개, ⑦ 브라우저 5개와 설정 짝 3개. 기존 `F0112S ②`에서는 배치를 고정한 단언(공용 모듈·설정 함수를 부르는 파일, 루트 문서가 가져오는 이름)만 시작 모듈과 별칭 쪽으로 옮겼고, 잠금 단언은 첫 묶음 파일과 시작 모듈 둘 다에서 본다.

**기준 트리**(`5a0bf2324`, 시험만 더함)

| 명령 | 결과 | 까닭 |
| --- | --- | --- |
| `pnpm --filter @peaket/telemetry test` | 31개 가운데 4 실패, `sentry-lazy.test.ts`는 읽지 못함 | ③은 `queued`·`capture`를 쓰지 않아 실패. ①②는 모듈이 없어 실행되지 않으므로 실패로 세지 않고, 아무것도 하지 않는 빈 뼈대로 다시 봤다: 7개 가운데 6 실패. 나머지 하나(기본 처리를 막지 않음)는 막는 틀린 구현에서 실패 |
| 앱 넷의 오류 수집 시험 | 웹 12개 중 10, 파트너 9개 중 7, 관제 6개 중 4, 스캐너 6개 중 4 실패 | 옮길 파일·별칭·빈 조각이 없고, 첫 묶음이 SDK를 바로 읽는다. ④의 시작 조각은 33,896B |
| `node --test "budgets/*.test.mjs"` | 61개 가운데 5 실패 | 상수 `ERROR_STARTER_KB`, `error-sdk` 프로젝트, CI 빌드 단계, 빌드 파일이 없다 |
| ⑥ 관제·스캐너 운영 빌드 | 산출 폴더 검사 둘과 관제 첫 화면 검사 실패 | SDK 표지가 있다. 웹·파트너는 기준 트리를 다시 빌드하지 않았다(무거운 빌드는 한 번). 크기는 위 '지금 모습'의 잰 값으로 월렛·홈·결제 등이 넘는다 |
| ⑦ DSN을 넣은 기준 스캐너 빌드 | 5개 가운데 3 실패 | 첫 HTML에 SDK가 있고, SDK 파일을 막으면 화면이 뜨지 않고, DSN 없는 빌드에도 SDK가 있다. 통과한 둘(한 번·가림, 오류 없으면 0)은 이미 있는 동작을 지키는 시험이고 아래 틀린 구현에서 실패를 봤다 |

**올바른 임시 구현**(지웠다): telemetry 38/38, 앱 넷의 `test` 전체(웹 1,430·파트너 424·관제 793·스캐너 219) 통과, 타입 검사 다섯 패키지 오류 0, ⑥·⑦과 기존 예산·`chunks` 모두 통과(포렌식은 바뀌지 않아 빌드하지 않았다). DSN 없는 운영 빌드에서 잰 값: 월렛 165.3kB(한도 166), 홈 174.9kB(175.8), 공연 상세 194.4kB(203.3), 결제 171.2kB, 좌석 182.3kB, 파트너 171.0kB, 스캐너 115.8kB. 시작 조각은 껍데기 없이 349B다. DSN을 넣은 소비자 웹 빌드는 재지 않았다('구현 뒤 확인' 2).

**틀린 구현**: ①~③ 25개, ④⑤ 13개, ⑦ 9개를 하나씩 넣어 모두 잡았다. 계획의 여덟 가지에 더해 본 것: `DOMContentLoaded`에 싣기, 21건, 거절을 듣지 않음, 콘솔에 남김, 다시 받기, 꺼졌는데 보냄, `handled: true`, `beforeSend` 가림 빠짐, 터널 대신 Sentry로 바로, 공백 DSN, 빈 조각의 `'use client'`, 별칭을 잇지 않음, 다른 파일이 시작 모듈을 정적으로 가져옴. 처음 쓴 ⑦은 'load를 기다리지 않음'을 놓쳐(스캐너 로그인은 첫 묶음과 `load` 사이가 거의 없다) 그림 하나를 붙잡아 `load`를 늦추도록 고쳤다.

**타입 검사**: 기준 트리에서 telemetry만 12개 오류이고 모두 `./sentry-lazy` 모듈과 `queued`·`capture` 칸이 없어서다. 앱 넷은 오류 0. **린트**: 통과(`dist-error-sdk`를 지운 뒤).

### 구현 담당이 알아야 할 계획의 빈칸

1. `dist-error-sdk`는 `.gitignore`와 `eslint.config.mjs`의 무시 목록 둘에 더해야 한다(빌드가 남아 있으면 `pnpm lint`가 그 파일에서 실패한다). ⑦의 설정 시험이 본다.
2. DSN을 넣은 빌드의 서버 포트는 계획에 없어 시험이 **4124**로 정했다(스캐너 4104 + 20). `playwright.budgets.config.mjs`와 `serve-all.mjs --budgets`가 같은 번호로 띄운다.
3. 관제 `/`의 첫 HTML 스크립트는 7.5kB 파일 하나뿐이라 `js.spec.mjs`로는 관제 첫 화면을 재지 못한다. 관제의 0.5kB 몫은 `chunks.spec.mjs`의 `F0112L ⑥`(로그인·대시보드가 받은 전체)이 본다.
4. `BAT-177-r2 T6 ①`이 `limits.mjs`의 내보내기 목록을 정확히 고정해 두어, 목록에 `ERROR_STARTER_KB`를 더했다.
5. `import()`가 거절된 때 대기열이 비는지는 밖에서 볼 길이 없다. 듣기가 떼이고 다시 받지 않는 것으로 본다.

## 시험 이의

없음(2026-12-14, 구현 담당).

## 시험 결과

구현 담당이 2026-12-14에 이 PC에서 돌렸다(Windows, 다른 세션의 Docker 시험이 함께 돌았다). Docker는 쓰지 않았다.

**첫 JS**(gzip kB, `pnpm run budgets`의 `js`와 같은 셈법). '기준'은 시험 커밋까지만 있는 `d2fae66d1`의 빌드다. DSN은 가짜(`sentry.invalid`)다.

| 화면 | 기준(SDK가 첫 묶음) | DSN 없음 | DSN 있음 | 한도 |
| --- | --- | --- | --- | --- |
| 월렛 `/my/tickets` | 197.4 | 165.3 | 165.5 | 166 |
| 홈 `/` | 207.0 | 174.9 | 175.2 | 175.8 |
| 공연 상세 | 재지 않음 | 194.4 | 194.6 | 203.3 |
| 좌석 | 214.4(계획 때) | 182.3 | 182.5 | 200 |
| 결제 | 203.3(계획 때) | 171.2 | 171.4 | 180 |
| 추가 검증 | 201.6(계획 때) | 169.5 | 169.7 | 200 |
| 검색 | 재지 않음 | 167.3 | 167.6 | 200 |
| 로그인 | 재지 않음 | 159.6 | 159.8 | 200 |
| 파트너 `/events` | 202.7 | 171.0 | 171.3 | 250 |
| 파트너 좌석맵 에디터 | 재지 않음 | 159.1 | 159.4 | 250 |
| 관제 로그인(받은 JS 전체) | 198.6 | 164.0 | 164.3 | 250 |
| 관제 대시보드(받은 JS 전체) | 262.3 | 227.7 | 228.0 | 250 |
| 스캐너 | 147.9 | 115.8 | 116.0 | 150 |

시작 조각의 실제 몫은 0.2~0.3kB로 정본의 0.5kB 안이다. 늦게 받는 SDK 덩어리는 스캐너 33.1kB, 관제 35.8kB다.

**시험과 검사**

| 명령 | 결과 |
| --- | --- |
| `pnpm --filter @peaket/telemetry test` | 38/38 |
| `pnpm --filter @peaket/web test`·`partner`·`console-host`·`scanner` | 1,436/1,436, 424/424, 793/793, 219/219 |
| `pnpm test`(`tools/web-checks`) | 199/199 |
| 타입 검사(`turbo run typecheck`, 다섯 패키지) | 오류 0 |
| `pnpm lint` | 통과(`dist-error-sdk`가 있을 때와 없을 때 둘 다) |
| 예산 `js`·`chunks`·`error-sdk`·`isr`·`worker`·`seo`·`search-quality` | 50/50(이 가운데 `F0112L` 23개) |
| 예산 `lighthouse` | 8개 가운데 1 통과, 7 실패(아래) |
| `python tools/doc-check/check_all.py` | 오류 0, 경고 23(이 묶음의 것 없음) |
| `tools/ci`의 워크플로·`.dockerignore` 시험 | `dockerignore-context` 2/2, `web-test-split` 2/2, `brief`의 HOT-381과 `ci-split`의 CIS ⑥ 통과. `changes`·`ci-split` 전체는 PC가 몰려 8분 넘게 끝나지 않아 멈췄다(실패가 아니라 미완이다. CI가 본다) |
| `playwright test -c playwright.csp.config.mjs`(Chromium·WebKit) | 78 통과, 22 건너뜀, 2 실패(아래). Firefox는 이 PC에서 뜨지 않아 돌리지 않았다 |

CSP 실패 둘은 이 묶음의 결함이 아니다. 하나(판매 중지 회차 410)는 시험이 4010의 가짜 API 상태를 바꾸는데 이번 서버는 4099를 봤기 때문이고, 4099의 상태를 바꿔 손으로 보니 410과 안내 글이 나왔다. 다른 하나(WebKit의 묶음 안 이동)는 혼자 다시 돌리니 통과했다(몰릴 때의 때 문제).

**Lighthouse**: 여덟 주소 가운데 대기실만 통과했다. 일곱은 총 차단 시간이 한도 200ms를 넘었고, 관제(9,321ms, 한도 8,495)와 파트너(3,089ms, 한도 2,940)는 LCP도 넘었다. 시간 초과가 아니라 잰 값의 실패라서, 같은 PC에서 기준 빌드와 번갈아 다시 쟀다(가운데 값). 기준 빌드도 같은 한도를 넘고, 이 묶음 뒤의 값이 더 나쁘다고 볼 차이는 없다. 이 PC의 부하 때문으로 보이며, 최종 판정은 CI 컨테이너가 한다.

| 화면 | 기준 LCP / 차단(ms) | 구현 뒤 LCP / 차단(ms) | 번갈아 잰 수 |
| --- | --- | --- | --- |
| 홈 | 2,956 / 833 | 2,604 / 632 | 5 |
| 월렛 | 2,013 / 968 | 2,062 / 716 | 5 |
| 파트너 | 3,287 / 377 | 3,109 / 305 | 5 |
| 관제(처음) | 9,411 / 619 | 9,166 / 876 | 5 |
| 관제(다시) | 9,551 / 665 | 8,981 / 702 | 11 |

**DSN을 넣은 빌드의 실제 흐름**(일회용 스크립트, Chromium): 소비자 웹 여덟 경로 모두 SDK를 `load` 뒤 7~104ms에 받기 시작했고, 시작 조각이 걸린 바로 뒤에 던진 이메일 든 오류가 `/_t/err`로 한 번씩 가려져 갔다. 캐시 화면과 요청 화면 모두 CSP·무결성 위반이 0이다. 관제는 운영 헤더를 붙인 미리보기 서버에서 로그인·대시보드의 오류가 한 번씩 갔고 CSP·Trusted Types 위반이 0이다.

- Next.js 화면에서는 시작 조각이 든 덩어리가 프레임워크 덩어리보다 약 0.1초 늦게 실행됐다. 그 사이의 오류는 정본 §5.16 '놓치는 오류' ①이다.
- 확인한 방식의 다른 점: 4010 포트를 다른 세션의 가짜 API가 쓰고 있어, 가짜 API를 4099에 띄우고 서버를 밖에서 띄우는 길(`PEAKET_WEB_CHECKS_SERVERS=external`)로 돌렸다. 예산 설정이 서버를 스스로 띄우는 길은 `error-sdk` 프로젝트로 따로 확인했다(5/5).

## 리뷰

### 시험 리뷰

시험 커밋 `cc761f389`를 정본·지금 코드·SDK 11.15.0 원본과 견줘 읽고 판정했다(2026-12-14). 시험과 빌드는 돌리지 않았다. 높음·중간 지적은 없고 낮음 2건이다.

**지적**

- **RV-01 (낮음) 그림·글꼴 같은 자원을 받지 못한 사건까지 대기열에 넣는 구현이 통과한다.**
  - 자리: `packages/telemetry/test/sentry-lazy.test.ts` 12~45줄(`FakeWindow`), `tools/web-checks/budgets/error-sdk.spec.mjs`의 첫 시험.
  - 까닭: 자원 받기 실패의 `error` 사건은 창까지 올라오지 않지만, 듣기를 잡아채기 단계(`capture: true`)로 걸면 창에도 온다. 가짜 창은 사건을 창에 바로 보내 두 단계를 가르지 못한다. 첫 브라우저 시험에는 404가 되는 그림이 있지만 그때 보낸 것이 0인지 보지 않는다.
  - 통과하는 틀린 구현: `host.addEventListener('error', push, true)`. 깨진 그림이 많은 화면에서 20칸이 그림 실패로 차 진짜 오류를 밀어내고, 값 없는 사건을 보낸다.
  - 고치는 법: 구현 담당이 잡아채기 단계를 쓰지 않으면 된다(아래). 다음에 이 시험을 고칠 때 첫 브라우저 시험 끝에 '차례 표지' 오류를 하나 던지고 그것만 왔는지 보면 막힌다.
- **RV-02 (낮음) 예산을 재는 경로를 목록에서 빼면 그 경로의 검사가 조용히 사라진다.**
  - 자리: `tools/web-checks/budgets/js.spec.mjs` 156~174줄. 경로를 `seed-css/apps.mjs`의 `pages`에서 읽는데, 이 목록을 고정한 시험이 없다. 공연 상세의 기준선(202.3kB)도 값이 고정돼 있지 않다.
  - 통과하는 틀린 구현: `pages`에서 `/my/tickets`를 지운다. 월렛은 몫을 더하면 한도까지 0.2kB뿐이라 걸리기 가장 쉬운 경로다.
  - 고치는 법: `limits.test.mjs`에 앱 넷의 경로 목록을 적어 견준다. 이 묶음의 '손댈 파일'에 `apps.mjs`가 없고 바뀌면 커밋에서 바로 보이므로, 시험을 고정하는 데 걸리지 않는다. 홈·월렛의 기준선과 예산은 `baseline.test.mjs`가 이미 고정했다.

**계획의 빈칸 판단**

1. 무시 목록 둘(`.gitignore`·`eslint.config.mjs`): 맞다. 지금 두 파일의 꼴(`dist-poc`처럼 이름마다 적음)과 같다.
2. 포트 4124: 맞다. 지금 쓰는 4100~4115·4120·4122·4130~4134·4180·4181과 겹치지 않는다.
3. 관제 첫 화면을 `chunks.spec.mjs`로 잰 것: 맞다. 관제의 첫 HTML은 작은 파일 하나뿐이라 `js.spec.mjs`의 '관제 `/`'는 늘 통과한다. 새 시험은 로그인과 대시보드가 실제로 받은 전체를 재고 SDK 표지도 본다.
4. `BAT-177-r2 T6 ①`의 목록에 `ERROR_STARTER_KB`를 더한 것: 맞다. 그 시험이 막으려는 것은 임시 알림 갈래의 부활이고, 그 세 이름을 막는 단언은 그대로다. 새 값은 정본 글과 0.5로 고정된다.

**문제없다고 확인한 것**

- 실제 외부 요청: 브라우저 시험 다섯 모두 화면을 열기 전에 `observe`로 다른 출처를 끊고, 서비스 워커도 막는다. SDK 경로를 찾으려고 따로 여는 창도 같다. 다른 브라우저 시험은 DSN 없는 빌드만 쓰고, 산출 폴더에 SDK가 없는 것을 ⑥이 본다. 단위 시험은 SDK가 `fetch`를 처음 잡기 전에 대역으로 바꾼다.
- DSN 없는 빌드: 앱 넷의 산출 폴더 전체에서 SDK 표지를 찾고, DSN을 넣은 빌드에서는 그 표지가 실제로 나오는 것을 짝으로 본다.
- 개인정보: 진짜 SDK로 이메일·전화·카드번호가 가려지고 같은 출처 `/_t/err`로만 가는 것을 본다. 대기열을 직접 보내는 구현은 `fetch` 0회 단언이 막는다.
- 상한·차례·중복: 19·20·21·45건, `init` → 비우기 → 보내기, 같은 오류 한 번을 본다. 다시 받지 않는 것과 처리되지 않은 거절 0도 본다.
- 흔들림: 고정 대기가 없고, 그림을 붙잡아 `load`의 차례를 정하며, 뒤에 던진 오류를 차례 표지로 쓴다.
- 고친 `F0112S ②`: SDK 직접 가져오기·서버 DSN·`useEffect`·앱 이름 머리 금지가 시작 파일과 시작 모듈 둘 다로 넓어졌다. 지운 글 단언은 값을 실제로 넘기는지 보는 ⑤가 대신해 더 강해졌다.

**구현 담당 주의**

- 듣기는 잡아채기 단계 없이 걸고(`addEventListener(type, fn)`), 뗄 때는 `removeEventListener`를 쓴다. `AbortController`의 `signal`로 떼면 가짜 창이 세지 못해 ①②가 실패한다.
- `seed-css/apps.mjs`의 경로, `js-baseline.json`, §5.8의 예산은 건드리지 않는다. 월렛이 넘으면 멈추고 보고한다.
- DSN을 넣은 소비자 웹 빌드는 CI가 재지 않는다. '구현 뒤 확인' 2의 값(월렛·홈)을 꼭 적는다.
- `dist-error-sdk`가 없으면 `pnpm run budgets` 전체의 서버가 뜨지 않을 수 있다. 빌드 명령을 설정 파일 머리말에 적는다. `.dockerignore`는 `**/dist`만 막으므로 `**/dist-error-sdk`도 더한다.
- 가짜 DSN의 호스트는 실제 Sentry가 아닌 주소(`*.invalid`나 `127.0.0.1`)로 둔다.

**이 묶음 밖에서 본 것(앞 묶음 F-01-12-sentry)**: 오류 줄 정보의 `filename`에서 쿼리를 지우는 코드가 브라우저(`browserBeforeSend`)에도 수집기(`lockEvent`)에도 없다. SDK는 스크립트 주소를 모르는 오류에 지금 화면의 주소 전체를 넣는다(`_enhanceEventWithInitialFrame`의 `getLocationHref()`). 주소에 토큰이 있는 화면이면 쿼리를 싣지 않는다는 정본(observability §11)과 어긋날 수 있다. 코드를 읽어 찾았고 재현하지 않았다. 실제 DSN을 넣기 전에 따로 고친다.

판정: 높음·중간이 없어 **시험을 고정한다**.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | sentry-lazy-2026-12-14-plan | claude-opus-5-5 | 2026-12-14T14:02+09:00 | 2026-12-14T14:33+09:00 |
| test | sentry-lazy-2026-12-14-test | claude-opus-5-5 | 2026-12-14T14:44+09:00 | 2026-12-14T15:25+09:00 |
| review | sentry-lazy-2026-12-14-review | claude-opus-5-5 | 2026-12-14T16:15+09:00 | 2026-12-14T16:23+09:00 |
| impl | sentry-lazy-2026-12-14-impl | claude-opus-5-5 | 2026-12-14T16:25+09:00 | 2026-12-14T18:12+09:00 |
