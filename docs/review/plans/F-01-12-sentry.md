# 기능 계획: F-01-12-sentry (T4/소유자 몫 첫 열차 — 브라우저 오류 수집)

- **무엇**: F-01-12(관측·경보, B, OPS-070)의 남은 T4/소유자 몫 셋을 소유자 결정 C-1의 차례대로 연다. ① **Sentry**(무료 Sentry 클라우드 계정·DSN, 화면 넷의 브라우저 오류 SDK·수집 잠금·오류 표본·같은 출처 터널 `/_t/err`·수집기 전달·CSP 보고 정합), ② **CloudFront `/_t/*`**(화면 배포 넷의 `/_t/*` 캐시 동작·전체 메서드·원본 확인 헤더·`X-Peaket-App`, F-09-4 원본 정책), ③ **WAF**(화면 ACL의 `/_t/*` IP당 속도 제한, 실제 트래픽을 본 뒤 마지막에). 이 계획 파일은 셋의 차례·시험·게이트를 한 문서에 고정하고, **이번 가지에서는 ①만 구현**한다.
- **왜**: 2026-12-10 소유자 결정 C-1이 "Sentry 먼저, CloudFront 다음, WAF 마지막"을 골랐다. F-01-12-kind(R-986)가 kind에서 V-T56 ⑤(화면 → 게이트웨이 → 수집기 → Prometheus)를 끝냈고, BUILD_ORDER F-01-12 행과 OPS-070 단계 줄에 남은 것은 "CloudFront 화면 배포 넷·WAF·Sentry 전달"(T4/소유자)뿐이다. ADR-0356 결정 7은 브라우저 Sentry SDK를 "맡을 기능 미정"으로 남겼고, 이 묶음이 그 기능이다. F-08-15(2026-12-06 소유자 결정)가 운영 방식을 **Sentry 관리형(클라우드)**으로 이미 골랐으므로(GlitchTip 철회) 이 계획은 그 결정을 다시 열지 않는다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/lane-f0112-sentry`, 가지 `feature/lane-obs-F-01-12-sentry`, `origin/develop` = `b3407e07e`(2026-12-11, R-1004 머리). 시작할 때 `git status`는 깨끗했고 이 계획 커밋은 `docs/review/plans/F-01-12-sentry.md` 한 파일만 바꾼다.
- **묶음**: `Batch: F-01-12-sentry`(커밋 꼬리말). 이 계획 커밋의 역할은 `Role: plan`이고, 기록은 다음다음 열차의 `Role: record` 담당이 맡는다(§10).
- **등급·차례**: **A**(2026-12-11 감독 보정 지시. BUILD_ORDER F-01-12 표기는 B이므로 기록 담당이 맞춘다). 계획 → 시험(기준 트리 실패 확인) → 시험 리뷰(`Review-Of: test`, 고정) → 구현 → 구현 리뷰(`Review-Of: impl`) → 게이트 확인 → 기록. 계획 커밋에 `Batch-Grade: A`가 아직 없어 `roles-check`의 A 검사는 켜지지 않는다(감독이 보정한다). 시험을 먼저 쓴다(`Batch-Order`를 뒤집지 않는다).
- **크기**: ① Sentry 약 2일 [가정], ② CloudFront 약 1일 [가정], ③ WAF 약 0.5일 [가정]. 이번 가지(①)는 약 2일 [가정]이다. ①~③은 한 계획이지만 서로 다른 열차라 한 번에 합치지 않는다.
- **넣지 않는 것**: 다른 화면 기능·결제·관제 화면, 수집기 `rum_*`·`csp_violation_total` 계약 변경(T1 고정), V-T56 ①~④ 재작성, 데이터 분석 저장소, Sentry 요약 위젯(C-T30, OPS-380), WAF 한도 보정을 위한 가짜 트래픽 생성. 실제 계정·DSN·원본 확인 값·AWS apply는 **소유자**가 한다(§10).
- **정본**: `docs/BUILD_ORDER.md` F-01-12(59행)·OPS-070(691행)·F-09-4·F-08-15(151행), `docs/review/plans/F-01-12-kind.md` '감독에게'·'기록', `docs/observability.md` §11(719~748행), `docs/infra.md` §4.1(358~384행)·§9 WAF 규칙표, `docs/api/guidelines.md` §9(260~264행), `docs/frontend.md` §5.16(1563~1590행)·§5.14.1, `docs/security/data-classification.md` 'Sentry 오류 사건'·'국-07', `docs/security/secrets-and-keys.md`, `docs/verification.md` V-T39(676행)·V-T56(656행), ADR-0439·ADR-0356 결정 4·6·7·ADR-0067 결정 6·ADR-0139 결정 3·ADR-0145 결정 6·ADR-0271 결정 20·ADR-0332, `infra/modules/cloudfront-waf/edge-plan.json`·`main.tf`.

## 1. 지금 있는 것과 빈자리(기준 트리 `b3407e07e`)

| # | 필요한 것 | 지금 | 자리 | 이 묶음(열차) |
| --- | --- | --- | --- | --- |
| 1 | 서버 오류 수집(Sentry) | `packages/platform`이 `@sentry/core`로 켜고 수집 잠금(`beforeSend` 가림·`accountRef`만·IP/본문/쿠키/쿼리 끔)을 고정했다. `PEAKET_SENTRY_DSN`이 비면 네트워크 호출 0. **조직·DSN이 없어 모든 환경에서 꺼져 있다** | `packages/platform/src/error-reporting.ts`, `packages/platform/src/service.ts` | ① 소유자가 DSN을 주면 켠다(코드 변경 없음). 브라우저와 같은 계정·프로젝트를 쓴다 |
| 2 | 브라우저 오류 SDK | **없다.** `packages/telemetry/src/full.ts`는 "오류 도구 연결은 그 도구를 붙이는 단계에서 더한다"는 주석만 있고, `@sentry/browser` 의존성이 없다. ADR-0356 결정 7이 "맡을 기능 미정"으로 남겼다 | `packages/telemetry/`, `apps/*` | **①** 새 모듈·앱 넷 배선 |
| 3 | `/_t/err` 받는 곳 | 수집기 `services/telemetry-ingest`가 봉투 형식만 검사하고 **저장·전달하지 않는다**(ADR-0439 결정 1·7). 지금은 SDK도 없어 들어오는 사건이 사실상 없다 | `services/telemetry-ingest/src/sentry.ts`, `src/ingest-app.ts` | **①** 유효 봉투를 검사·가림해 DSN이 있을 때만 Sentry로 전달 |
| 4 | CSP·보고 | `REPORTING_ENDPOINTS = 'csp="/_t/csp"'`, 묶음 A·A′·B·C·D에 `report-to csp`, `connect-src`는 `'self'`를 포함한다. **Sentry 출처는 없다**(같은 출처 터널 전제). 대기실 경량 페이지(G)만 보고를 두지 않는다 | `packages/config/headers/security-headers.mjs` | ① CSP는 **바꾸지 않는다**. 오류는 `/_t/err` 터널로만 보낸다 |
| 5 | 화면 앱 배선 | `apps/web`·`apps/console-host`만 `@peaket/telemetry`를 쓴다(둘 다 `sendBatch` 등 lite 일부). `apps/partner`·`apps/scanner`는 의존성도 없다. Sentry 초기화 호출은 어디에도 없다 | `apps/web`, `apps/console-host`, `apps/partner`, `apps/scanner` | **①** 넷 모두 배선(대기실 `queue-room` 제외) |
| 6 | CloudFront `/_t/*` | `edge-plan.json`의 `www`에만 `/_t/*`(no-store)가 있다. 그런데 `main.tf`의 모든 캐시 동작 `allowed_methods`가 `GET·HEAD·OPTIONS`라 **POST는 CloudFront에서 거부된다**. 원본 `custom_header`(원본 확인·`X-Peaket-App`)가 없고, `partner`·`console`·`scanner`에는 `/_t/*` 동작 자체가 없다 | `infra/modules/cloudfront-waf/` | **②** 넷에 동작·전체 메서드·원본 헤더·`content-type` 전달 |
| 7 | WAF `/_t/*` | `screen-partner-console` ACL에 `/_t/*`만 겨눈 규칙이 없다. 전역 `rate`는 5분 2,000건 `count`(모든 경로)뿐이다 | 같은 `edge-plan.json`·`main.tf` | **③** `telemetry-rate`를 `count`로 먼저 넣고, 트래픽 뒤 한도·block 전환 |
| 8 | 정본·장부 | V-T56 ①~⑤는 모두 자동 시험이고 F-01-12는 `일부 완료`다. V-T39 ②(브라우저 오류 개인정보)는 ledger-notes에서 '다른 단계'다. `docs/security/asvs/frontend.md` 14.2.3은 '미실행', `secrets-and-keys.md`에 Sentry DSN 자리가 없고, `docs/observability.md` §11은 브라우저 SDK를 아직 "맡을 기능"으로 적는다 | `docs/` | ①~③이 끝나면 기록 담당이 문서·장부를 맞춘다(§10) |

- **원인 한 줄**: 서버 쪽 수집 잠금과 수집기 입구는 이미 있으나, **보내는 브라우저 SDK·전달자·엣지 설정·WAF 규칙이 없어** 운영에서는 화면 사건이 Sentry에 닿지 않는다. kind 증거(V-T56 ⑤)는 "사건이 지표로 보인다"까지만 증명한다.

## 2. 열차 순서와 범위

### 2.1 이번 열차 ① — Sentry(이번 가지에서 구현)

1. **공용 브라우저 모듈**: `packages/telemetry/src/sentry.ts`(새)가 오류 SDK 초기화를 한 곳에 잠근다. `@peaket/telemetry/sentry` 하위 경로로 내보내고, lite·full 번들에는 Sentry를 끌어들이지 않는다.
2. **수집 잠금·가림**: 사용자 정보·쿠키·머리·본문·쿼리 문자열을 모으지 않고, `beforeSend`에서 사건을 허용 칸만 남긴 뒤 서버와 같은 가림 함수로 이메일·전화번호·카드번호 꼴을 가린다. 화면 경로는 경로 템플릿(`/events/[id]`)만 `route` 태그로 남긴다.
3. **오류 표본**: 웹 0.1, 파트너·관제·스캐너 1.0 [가정]. 무료 등급 월 5천 건을 넘기지 않게 웹에서 먼저 줄인다. 값은 빌드 환경 변수로만 바꾸고 기본값은 코드에 고정한다.
4. **같은 출처 터널**: SDK는 `/_t/err`로만 보낸다(`tunnel: '/_t/err'`). 추적 기능(`browserTracingIntegration`)·세션 녹화·자가 추적 헤더(`sentry-trace`·`baggage`)를 싣지 않는다(`tracePropagationTargets: []`). CSP `connect-src`에 Sentry 출처를 넣지 않는다.
5. **앱 배선**: `apps/web`·`apps/partner`는 Next.js 루트 문서에 클라이언트 조각 하나, `apps/console-host`는 `bootstrap.tsx` 진입, `apps/scanner`는 `main.tsx` 진입에서 초기화한다. 대기실 경량 페이지(`apps/web/queue-room`)는 SDK를 싣지 않는다.
6. **수집기 전달**: `services/telemetry-ingest`가 `/_t/err` 봉투를 형식 검사한 뒤 ① `event` 항목만, ② 서버와 같은 가림(`lockEvent`)을 거쳐, ③ `PEAKET_SENTRY_DSN`이 있을 때만 Sentry로 비동기 전달한다. 응답은 지금처럼 204·빈 본문이고 전달은 요청을 기다리게 하지 않는다. 봉투 머리의 `dsn`은 절대 목적지로 쓰지 않는다(위조 DSN으로 다른 호스트에 보내는 SSRF를 막는다).
7. **문서**: 관측 §11(브라우저 SDK·터널·전달·표본), 프론트 §5.16(초기화 자리·릴리스 `dpl`·경로 태그), API 지침 §9(`/_t/err` 전달), 비밀·키(DSN 자리), ASVS frontend 14.2.3(적용), data-classification(바뀌는 것 없음 확인). 새 결정은 ADR로 남긴다(§10).

### 2.2 그 뒤 열차 ② — CloudFront `/_t/*`(F-09-4 원본 정책과 함께)

1. `edge-plan.json`에 **화면 배포 넷**(`www`·`partner`·`console`·`scanner`)의 `/_t/*` 캐시 동작을 둔다. `www`는 이미 있으므로 메서드·원본 헤더를 보강하고, 나머지 셋은 새로 만든다.
2. 캐시 정책은 `no-store`(캐시 안 함), 시청자 프로토콜은 앱 배포와 같은 `redirect-to-https`/`https-only`, 허용 메서드는 **전체 묶음**(GET·HEAD·OPTIONS·PUT·POST·PATCH·DELETE)이다. CloudFront는 "POST만" 묶음을 제공하지 않으므로, POST 밖의 메서드는 지금처럼 gw-fan의 405 규칙이 막는다(docs/infra.md §4.1).
3. **텔레메트리 원본은 gw-fan(① 팬·파트너 원본 NLB)이다**: `console`·`scanner` 배포의 기존 원본은 각각 gw-ops(② 관제)·정적 S3라서 `/_t/*`를 그 원본으로 보내면 안 된다. 모듈에 `telemetry_origin_domain_name`(① NLB) 변수를 더하고, 두 배포에 `telemetry-origin`을 따로 두어 `/_t/*` 동작만 그리로 보낸다. `www`·`partner`의 기존 원본은 이미 ①이므로 `www-origin`/`partner-origin`을 쓴다. 시험 ④가 이 원본 선택을 본다.
4. **원본 확인 헤더**: `/_t/*`가 닿는 원본(`www-origin`·`partner-origin`·`telemetry-origin`)의 `custom_header`에 `x-peaket-origin-verify`를 단다. 값은 저장소에 두지 않고 Terraform 변수(민감)로 받는다(정본 이름·교체 규칙은 `secrets-and-keys.md`).
5. **앱 이름**: 같은 원본 헤더에 `X-Peaket-App`을 배포별로 단다(`www`=web, `partner`=partner, `console`=console, `scanner`=scanner). CloudFront가 같은 이름의 시청자 헤더를 덮어쓰고, gw-fan Lua가 원본 확인 뒤 `x-peaket-app`으로 승격한다(ADR-0439 결정 4).
6. **원본 요청 정책**: `/_t/*`는 `content-type`을 반드시 넘긴다(안 넘기면 수집기가 415로 버린다). `www`는 허니팟 경로가 팬 쿠키를 읽어야 하므로 쿠키를 넘기고, 나머지 셋은 쿠키를 넘기지 않는다(`sendBeacon`이 쿠키를 실어도 CloudFront에서 끊는다). 쿼리 문자열은 넘기지 않는다.
7. `main.tf`의 캐시 동작 메서드는 `edge-plan.json`의 `methods` 값을 읽게 바꾼다. 지금처럼 모든 동작을 GET·HEAD·OPTIONS로 굳히지 않는다. 테스트는 `test ④`(§6).
8. 실제 apply는 AWS 계정·ACM·원본 확인 값이 생긴 뒤(T4/소유자)다. 이 열차는 모듈·정적 시험·`terraform validate`까지다.

### 2.3 마지막 열차 ③ — WAF

1. `screen-partner-console` ACL에 `telemetry-rate` 규칙을 더한다. 범위는 네 화면 호스트의 `/_t/*`만, 집계 키는 IP, 창은 300초, 한도는 `[가정] 60`이다(탭 여러 개·60초 주기 RUM·CSP 보고를 넉넉히 받는 값).
2. 처음은 `count`(막지 않음)다. 실제 트래픽과 오탐(정상 사용자가 차단되는 비율)을 본 뒤 `block`으로 바꾸고 한도를 조정한다. 한도·전환 시점은 소유자·감독이 정한다.
3. WAF 로그는 지금처럼 BLOCK·COUNT만 남기고 쿼리 문자열을 지운다. `queue-files`·`developers` 배포에는 ACL을 붙이지 않는다(현재 그대로).
4. 테스트는 `test ⑤`, 실제 apply·관측은 출시 뒤 운영 몫이다.

### 2.4 하지 않는 것(이 계획 전체)

| 하지 않는 것 | 까닭·갈 곳 |
| --- | --- |
| Sentry 운영 방식 재결정(클라우드 vs 직접 설치 vs GlitchTip) | F-08-15·2026-12-06 소유자 결정으로 끝났다. 이 계획은 그 결정을 쓴다 |
| Sentry 요약 API·콘솔 위젯(C-T30) | OPS-380(F-03-3)·ADR-0356 결정 6 |
| `rum_*`·`csp_violation_total` 계약·라벨 변경 | T1 고정. 결함은 새 고침 묶음 |
| V-T56 ①~④ 재작성, K1~K6 재실행 | R-986·R-988에서 끝났다. 이 계획은 T4만 더한다 |
| 화면 녹화(Replay)·성능 추적·세션 추적 | observability §11·ADR-0079 결정 15가 금지한다 |
| 직접 Sentry 출처로 보내기(`connect-src`에 Sentry 추가) | 같은 출처 터널 정본과 어긋나고 CSP를 넓힌다 |
| WAF 가짜 트래픽 생성·한도 자동 보정 | 실제 트래픽 없이는 못 정한다(소유자 결정 C-1) |
| `queue-room` 경량 페이지의 Sentry | 문서가 SDK 없이 `/_t/rum` 최소 사건만 보낸다고 정했다 |
| AWS 계정·DSN·원본 확인 값·ACM·apply | 소유자 몫(§10) |

## 3. ① Sentry 설계

### 3.1 공용 모듈 계약

`packages/telemetry/src/sentry.ts`(새)는 다음만 공개한다.

```ts
export type BrowserApp = 'web' | 'partner' | 'console' | 'scanner';
export const SENTRY_TUNNEL = '/_t/err';
/** 앱별 기본 오류 표본. 값은 빌드 환경 변수로만 바꾼다 */
export const DEFAULT_ERROR_SAMPLE_RATES: Readonly<Record<BrowserApp, number>>;
export interface BrowserErrorOptions {
  app: BrowserApp;
  dsn: string | undefined;
  environment: string;              // local | ci | staging | production
  release?: string;                 // 배포 ID(dpl). 없으면 생략
  routes: readonly string[];        // 경로 템플릿 목록
  sampleRate?: number;              // 기본값은 앱별 상수
  /** 시험용. 기본은 window.location·document·fetch */
  deps?: BrowserErrorDeps;
}
export interface BrowserErrorDeps { init(o: unknown): void; fetch: typeof fetch; href: string }
export interface BrowserErrorEvent { /* Sentry Event 모양(사건 본문) */ }
/** 시험이 잠금·표본을 직접 본다. SDK를 띄우지 않는 순수 함수 */
export function browserSentryOptions(o: BrowserErrorOptions): Record<string, unknown>;
/** 시험이 가림·버리기를 직접 본다. null이면 보내지 않는다 */
export function browserBeforeSend(event: BrowserErrorEvent, o: { routes: readonly string[]; href: string }): BrowserErrorEvent | null;
export function startBrowserErrorReporting(o: BrowserErrorOptions): { enabled: boolean; reason: 'enabled' | 'no-dsn' | 'invalid-dsn'; close(): void };
```

- **끄는 조건**: `dsn`이 비면 SDK를 만들지 않고 네트워크 호출도 없다(시작 로그 한 줄, DSN은 남기지 않음). 꼴이 틀리거나 `local`·`ci` 밖에서 `http://`면 끈다. DSN 꼴 검사는 서버와 같은 함수를 쓴다(`packages/platform`의 `isSentryDsn`을 밖으로 내보내 재사용).
- **수집 잠금(코드에 고정, 인자로 못 바꿈)**: `sendDefaultPii: false`, `dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false, graphQL: { document: false, variables: false }, genAI: { inputs: false, outputs: false } }`, `maxBreadcrumbs: 0`, `attachStacktrace: false`, `autoSessionTracking: false`, `sendClientReports: false`, `enableLogs: false`(판이 모르면 무시한다), `tracesSampleRate` 없음, `tracePropagationTargets: []`, `tunnel: SENTRY_TUNNEL`, `defaultIntegrations: false`.
- **허용 통합**: `globalHandlers`(window `error`·`unhandledrejection`), `dedupe`, `functionToString`, `linkedErrors`만. `browserTracing`·`replay`·`httpContext`·`breadcrumbs`·`captureConsole`은 넣지 않는다.
- **표본**: `sampleRate`는 오류 사건 표본이다(성능 표본이 아니다). 앱별 기본값 웹 0.1, 나머지 1.0 [가정]. 0보다 크고 1 이하만 받는다.
- **보내는 사건**: 처리되지 않은 예외·거절, 그리고 브라우저가 낸 런타임 오류만. API 4xx·5xx 실패는 이미 RUM `apiFail`이 세므로 `ignoreErrors`/`beforeSend`에서 뺀다(중복 집계 방지). `ResizeObserver loop`·`AbortError`·확장 프로그램 출처(`chrome-extension:`·`moz-extension:`·`safari-extension:`)는 버린다.
- **릴리스·태그**: `release`는 배포 ID(`dpl`, docs/frontend.md §5.16), `environment`는 배포 환경, 태그 `app`은 앱 이름, `route`는 경로 템플릿이다. `browserTraceId`가 있으면 태그로 싣는다(같은 trace-id로 서버 trace를 찾는 규칙, observability §11).
- **경로**: `beforeSend`가 `event.request?.url`(없으면 `location.href`)의 경로만 떼어 `routeTemplate(url, routes)`로 바꾸고 `request`는 지운다. 틀이 없으면 `(unknown)`이다.

### 3.2 개인정보 가림(`beforeSend`)

- 사건에서 허용 칸만 남긴다: `event_id`·`timestamp`·`platform`·`level`·`release`·`environment`·`exception`·`tags`·`contexts`(`browser`·`os`·`device`·`trace`만)·`sdk`·`fingerprint`·`transaction`·`message`.
- 지우는 칸: `request`(주소·쿼리·머리·쿠키·본문), `breadcrumbs`, `extra`, `user`의 `id` 밖의 모든 칸(이메일·닉네임·IP 등), `server_name`.
- 글 가림: `exception.values[].value`, `message`, `fingerprint`, `transaction`에 서버와 같은 이메일·전화번호·카드번호 꼴 가림을 건다. 브라우저판 가림 모듈(`packages/telemetry/src/pii-text.ts`, 새)은 `packages/platform/src/pii-patterns.json`의 규칙과 결과가 같아야 하고, 시험 ①이 둘을 대조한다(정본 값을 베끼지 않게).
- `sdk.settings.infer_ip: 'never'`처럼 IP를 받는 곳이 짐작하지 않게 하는 표시를 서버와 같이 남긴다.
- **사용자 식별값**: 첫 구현은 `user`를 보내지 않는다. 앱이 이미 가명 `accountRef`를 가진 경우에만 `user: { id }`를 남긴다. 원문 계정 ID·이메일·전화번호는 절대 싣지 않는다.

### 3.3 앱 배선

| 앱 | 초기화 파일(새) | 붙이는 곳 | DSN 환경 변수(빌드 때) |
| --- | --- | --- | --- |
| `apps/web` | `src/_app/telemetry/browser-error-reporting.tsx`(클라이언트 조각, `null` 반환) + `src/_app/telemetry/config.ts` | `src/_app/layouts/RootDocument.tsx`에 조각 하나 | `NEXT_PUBLIC_PEAKET_SENTRY_DSN` |
| `apps/partner` | `src/_app/telemetry/browser-error-reporting.tsx` + `config.ts` | `src/_app/layouts/RootLayout.tsx` | `NEXT_PUBLIC_PEAKET_SENTRY_DSN` |
| `apps/console-host` | `src/shared/lib/telemetry/sentry.ts` | `src/bootstrap.tsx` 첫 import | `PEAKET_CONSOLE_SENTRY_DSN`를 webpack `DefinePlugin`의 `__CONSOLE_SENTRY_DSN__`으로 넣고, 소스는 그 상수를 읽는다 |
| `apps/scanner` | `src/telemetry/sentry.ts` | `src/main.tsx` 첫 import | `VITE_PEAKET_SENTRY_DSN` |

- **서버 DSN과 브라우저 DSN을 나눈다**: 서버는 `PEAKET_SENTRY_DSN`(클라이언트 키 A), 브라우저는 공개 키 B를 쓴다. 브라우저 번들에 서버 키가 들어가지 않게 시험 ②가 의존성·import 그래프와 서버 DSN 이름의 부재를 본다(실제 산출물은 `ci-web`의 `test:build`·`budgets`·`boot` 게이트가 본다). 키를 나누면 브라우저 키만 폐기·교체할 수 있다.
- **웹·파트너 공개 설정 함수**: `config.ts`는 `browserErrorConfig(env: Record<string, string | undefined>)`를 이름으로 내보내고 `{ app, dsn, environment, release?, routes }`를 돌려준다. `env`는 `NEXT_PUBLIC_PEAKET_SENTRY_DSN`·`NEXT_PUBLIC_PEAKET_ENV`·`NEXT_PUBLIC_PEAKET_DPL`을 읽는다. DSN이 비었거나 공백뿐이면 `dsn: undefined`다. 공용 함수는 환경 변수를 직접 읽지 않는다(서버 DSN이 브라우저로 새지 않게).
- **초기화 때**: 클라이언트 조각은 모듈 평가 때 한 번 초기화한다(중복 초기화 표식). `useEffect`만 쓰면 첫 그리기 전 오류를 놓치므로 쓰지 않는다.
- **표본·환경 값**: `PEAKET_*_SENTRY_SAMPLE_RATE` 같은 공개 빌드 변수는 선택이다. 없으면 앱별 기본값을 쓴다. 값이 0 이하·1 초과·숫자가 아니면 시작하지 않고 경고 한 줄만 남긴다.
- **대기실**: `apps/web/queue-room`은 `@peaket/telemetry/lite`만 쓰고 Sentry를 싣지 않는다. 시험 ②가 대기실 패키지·소스에 `@sentry/`와 `@peaket/telemetry/sentry`가 없는지 본다.

### 3.4 수집기 전달(`services/telemetry-ingest`)

- **새 모듈**: `src/sentry-forward.ts`(새). `createSentryForwarder({ dsn, env, fetch, now, bufferSize, concurrency, timeoutMs })`가 `forward(body): Promise<ForwardResult>`와 `close()`를 돌려준다. `env`는 `PEAKET_ENV`, `dsn`은 `PEAKET_SENTRY_DSN`(서버와 같은 이름)이다. 기본 큐 256건 [가정], 시한 5초, 동시 4건이다. 시험은 `bufferSize`·`concurrency`·`now`를 주입해 큐·한도·시계를 결정적으로 본다.
- **받는 즉시 204**: `ingest-app.ts`는 봉투 형식이 맞으면 지금처럼 204를 먼저 돌려주고, 전달은 큐에 넣어 비동기로 한다. 큐가 차면 새 봉투를 버리고 `overflow`를 센다. 요청 처리 시간에 네트워크 왕복을 넣지 않는다.
- **전달 규칙**: ① 봉투 머리의 `dsn`은 무시하고 설정 DSN으로 덮어 설정 DSN으로만 보낸다 ② 항목은 `type: 'event'`만 넘긴다(`attachment`·`session`·`replay_event`·`client_report`·`check_in`·`profile`·`log` 등은 버린다) ③ 이벤트 본문을 `lockEvent`(플랫폼의 서버 가림 함수, `browser`·`device` 문맥을 남기게 확장)로 가린 뒤 봉투를 다시 만든다. 브라우저 사건에는 서버 문맥이 없으므로 가린 뒤 `server_name`과 `runtime` 문맥을 지워 §3.2와 같은 문맥(`browser`·`os`·`device`·`trace`)만 남긴다 ④ `fetch`는 `POST`·`application/x-sentry-envelope`·`credentials: 'omit'`·`redirect: 'error'`·`AbortSignal.timeout(5_000)`·추적 헤더 없음 ⑤ 실패·시간 초과·3xx·비 2xx는 재시도 없이 버리고 `failed`를 센다 ⑥ 동시에 4건까지만 보낸다.
- **전체 한도**: 초당 50건 [가정] 토큰 버킷으로 Sentry 쿼터를 보호한다. 넘으면 `rate_limited`로 버린다. IP 단위 제한은 WAF(③)가 맡는다.
- **지표**: `telemetry_ingest_sentry_forward_total{result}`(`forwarded`·`failed`·`disabled`·`invalid`·`overflow`·`rate_limited`), `telemetry_ingest_sentry_forward_seconds` 히스토그램. 본문·주소·사용자 식별값은 라벨·로그에 남기지 않는다. 받은 봉투 수는 기존 `telemetry_ingest_requests_total{path="err",result="accepted"}`가 이미 센다.
- **DSN 없음**: `disabled`만 세고 네트워크 호출은 0. 지금 동작(204·형식 검사)과 같다.
- **CSP·게이트웨이 불변**: `connect-src`에 Sentry 출처를 넣지 않고, gw-fan `/_t/err` 라우트(POST·64KiB·쿠키/인증 제거·`x-peaket-origin-app` 승격)를 바꾸지 않는다. 시험 ③이 둘을 대조한다.

### 3.5 왜 수집기에서 전달하는가(대안)

| 대안 | 판단 |
| --- | --- |
| 브라우저가 Sentry로 직접 보낸다 | CSP `connect-src`에 Sentry 출처를 넣어야 하고 정본(같은 출처 터널)과 어긋난다. 사내 방화벽·광고 차단에 막힌다 |
| CloudFront `/_t/err`를 Sentry로 바로 보낸다 | 수집기를 건너뛰어 형식 검사·가림·지표를 잃고, 위조 봉투가 그대로 Sentry 쿼터를 태운다. 원본 확인 뒤에도 공개 입력이다 |
| 수집기가 검사·가림해 전달한다(채택) | CSP·게이트웨이·계약을 그대로 두고, 공개 입력을 한 곳에서 검사·가림·제한한다. 대신 수집기에 바깥 호출이 하나 생긴다(시한 5초·재시도 없음·204 먼저) |

## 4. ② CloudFront `/_t/*` 설계

- **정본**: docs/infra.md §4.1(358~360행) — 화면 배포 넷의 `/_t/*`는 캐시하지 않고 전체 메서드 묶음이며, 원본 요청에 원본 확인 헤더와 `X-Peaket-App`을 붙인다. 지금 `main.tf`는 이 문장을 따르지 않는다.
- **edge-plan.json**: 각 배포의 `behaviors`에 `/_t/*`를 더하고, 동작마다 `methods`를 적는다.
  - `www`: 기존 `/_t/*`에 `methods: "all"`, `originRequestPolicy: "www-app"`(쿠키 유지·`content-type` 포함), `origin: "www-origin"`, `X-Peaket-App: "web"`.
  - `partner`: `methods: "all"`, 새 정책 `telemetry`(쿠키 없음·`content-type`), `origin: "partner-origin"`, `X-Peaket-App: "partner"`.
  - `console`: 같음, `origin: "telemetry-origin"`(gw-fan), `X-Peaket-App: "console"`.
  - `scanner`: 같음, `origin: "telemetry-origin"`(gw-fan), `X-Peaket-App: "scanner"`.
- **`telemetry` 원본 요청 정책**: `headers: ["content-type"]`, `cookies: none`, `queryStrings: none`. `www`는 허니팟이 `__Host-peaket_fv`·`__Secure-peaket_at` 쿠키를 읽어야 하므로 `www-app`(쿠키 all·ASN·`content-type`)을 쓴다.
- **원본 custom header**: `/_t/*`가 닿는 원본(`www-origin`·`partner-origin`·`telemetry-origin`)의 `custom_header`에 `x-peaket-origin-verify`를 단다. 값은 `var.origin_verify_value`(sensitive)로 받고, `variables.tf`에 변수를 더한다. `X-Peaket-App`은 배포마다 고정 값이므로 edge-plan에서 읽어 `custom_header`로 단다. `telemetry-origin`은 `var.telemetry_origin_domain_name`(① 팬·파트너 NLB)이다.
- **메서드 매핑**: `main.tf`가 `behavior.methods`를 읽어 `"all"`이면 `["GET","HEAD","OPTIONS","PUT","POST","PATCH","DELETE"]`, `"read"`면 `["GET","HEAD","OPTIONS"]`로 편다. 기본값은 `"read"`라 기존 동작이 바뀌지 않는다. `/_t/*`만 `"all"`이다.
- **캐시 동작 충돌**: `/v1/*`(partner·console)와 `/_t/*`는 겹치지 않는다. `www`의 `/_t/*`는 기존처럼 `/serwist/*`보다 앞에 둔다(구체 경로가 일반 경로보다 먼저).
- **F-09-4 경계**: 정본은 원본 확인 헤더를 **모든 원본**에 다는 것이다. 이 열차는 `/_t/*`가 닿는 원본(`www-origin`·`partner-origin`·`telemetry-origin`)에 반드시 달고, `console-origin`(gw-ops)·`scanner-origin`(정적) 쪽 누락은 F-09-4 원본 정책에서 함께 닫는다. 시험 ④는 `_t` 원본만 본다.
- **검증**: `test ④`가 edge-plan·main.tf·security-headers를 정적으로 본다. `terraform validate`는 모듈에서 돌린다(계정 없이). 실제 apply·`terraform plan`은 소유자(T4)다.

## 5. ③ WAF `/_t/*` 설계

- **자리**: `screen-partner-console` ACL의 규칙 순서 `console-allowlist → ip-reputation → common → telemetry-rate → rate → bot-control`. `telemetry-rate`는 전역 `rate`보다 앞에 둬 `/_t/*`가 먼저 세어지게 한다.
- **규칙**: `rate_based_statement`(집계 키 `IP`, `evaluation_window_sec: 300`, `limit: 60` [가정]), `scope_down_statement`로 네 호스트(`www`·`partner`·`console`·`scanner`)와 경로 `/_t/` 앞부분 매치. 처음 `action { count {} }`.
- **로그·지표**: `visibility_config` 켜기, WAF 로그는 BLOCK·COUNT만 남기고 쿼리 문자열 제거 유지. 한도에 닿은 수를 본 뒤 `block`으로 바꾼다.
- **하지 않는 것**: `queue-files`·`developers`에 ACL을 붙이지 않는다(현재 정본). Bot Control 범위를 `/_t/*`로 넓히지 않는다(로그인 경로만 유지).
- **검증**: `test ⑤`가 규칙·범위·`count`를 정적으로 본다. 실제 차단 비율은 출시 뒤 운영에서 본다.

## 6. 시험 계획

시험 이름은 `F0112S ① …`~`F0112S ⑤ …`다. `F0112S`는 이 묶음의 **묶음 시험 이름**이고, 장부 ID(`X-Tn`)가 아니다. 장부는 V-T56 ①~⑤를 그대로 두고, 브라우저 개인정보 시험은 이름에 `[V-T39 ②]`를 함께 달아 장부가 V-T39 ②를 세게 한다. `ledger.mjs`는 `F0112S`를 세지 않지만 `trace-check --ids "F0112S ①,…,F0112S ⑤"`는 이름으로 찾는다. 시험 담당은 `peaket-test-antipatterns`를 먼저 읽고, 기준 트리에서 실패를 확인한다.

### 6.1 시험 표

| ID | 이름 | 파일 | 본다 |
| --- | --- | --- | --- |
| `F0112S ①` | `[V-T39 ②]` 브라우저 오류 SDK의 수집 잠금·표본·가림은 서버 잠금과 같고 개인정보를 싣지 않는다 | `packages/telemetry/test/sentry.test.ts`(새) | ① DSN 없음·틀린 꼴·`local`·`ci` 밖 `http` → `enabled false`·네트워크 0 ② 잠금 값(`sendDefaultPii: false`, `dataCollection` 일곱(사용자 정보·쿠키·머리·본문·쿼리·graphQL·genAI), `httpBodies: []`, `maxBreadcrumbs: 0`, `autoSessionTracking: false`, `sendClientReports: false`, `tracesSampleRate` 없음, `tracePropagationTargets: []`, `tunnel: '/_t/err'`) ③ 허용 통합은 `globalHandlers`·`dedupe`·`functionToString`·`linkedErrors`뿐 ④ `beforeSend`가 `request`·`breadcrumbs`·`extra`·`server_name`을 지우고 `user`는 `{id}`만, `contexts`는 browser·os·device·trace만 ⑤ 이메일·전화·카드 글과 쿼리 URL이 가려지고 `route`가 템플릿 ⑥ 앱별 표본(web 0.1, 나머지 1.0 [가정])·0<rate≤1 ⑦ `pii-patterns.json`의 각 규칙이 브라우저 가림 모듈과 같고 같은 입력의 결과가 서버 `maskPiiText`와 같다 ⑧ SDK에 `browserTracing`·`replay`·`httpContext` 통합이 없다 |
| `F0112S ②` | 화면 넷이 같은 출처 `/_t/err`로만 오류를 보내고, DSN이 없으면 아무것도 보내지 않는다 | `apps/web/src/_app/telemetry/browser-error-reporting.test.mjs`(새), `apps/partner/src/_app/telemetry/browser-error-reporting.test.mjs`(새), `apps/console-host/src/shared/lib/telemetry/sentry.test.mjs`(새), `apps/scanner/src/telemetry/sentry.test.mjs`(새) | ① 앱 넷이 `app`·`dsn`·`environment`·`release`(있으면)·`routes`를 넘겨 초기화한다(관제는 webpack `DefinePlugin`의 `__CONSOLE_SENTRY_DSN__`과 `process.env.PEAKET_CONSOLE_SENTRY_DSN`이 짝인지 함께 본다) ② DSN 빈 값이면 SDK 생성·`fetch` 0 ③ `tunnel`은 `/_t/err` 하나이고 다른 출처가 없다 ④ `window` `error`·`unhandledrejection`만 잡고 `console.error`·API 4xx/5xx는 잡지 않는다 ⑤ `sentry-trace`·`baggage`·`X-Peaket-App`을 브라우저가 싣지 않는다 ⑥ 의존성·import 그래프로 앱 넷이 `@sentry/`를 공용 모듈 하나로만 쓰고 대기실에는 없다(실제 산출물은 `ci-web` 게이트가 본다) ⑦ 브라우저 코드·패키지에 서버 DSN 이름이 없다(공개 키만) |
| `F0112S ③` | 수집기가 봉투를 검사·가림해 DSN이 있을 때만 Sentry로 넘기고, CSP·게이트웨이 계약은 그대로다 | `services/telemetry-ingest/test/sentry-forward.test.ts`(새), `services/telemetry-ingest/test/ingest-app.test.ts`(새), `tools/ci/browser-sentry.test.mjs`(새) | ① DSN 없음 → 204·전달 0·`disabled` ② 유효 봉투 → 204 먼저, 가짜 수신기가 5초 안에 `application/x-sentry-envelope`를 받는다 ③ 봉투 머리의 `dsn`을 무시·덮어쓰고 설정 DSN으로만 보낸다(위조 DSN으로 다른 호스트 0) ④ `event`만 넘기고 `attachment`·`session`·`replay_event`·`client_report`는 버린다 ⑤ 이벤트 글·쿼리 URL·쿠키·사용자 식별값이 서버 `lockEvent`와 같은 가림을 거치고, 브라우저 사건의 `server_name`·`runtime`은 지운다(§3.4 ③) ⑥ 실패·시간 초과·3xx는 재시도 없이 버리고 `failed` ⑦ 본문·식별값이 로그에 0 ⑧ CSP A·A′·B·C·D에 Sentry 출처 0, `Reporting-Endpoints: csp="/_t/csp"`·`report-to csp` 유지 ⑨ gw-fan `/_t/err` 라우트(POST·64KiB·쿠키/인증 제거·`x-peaket-origin-app` 승격) 불변 ⑩ `telemetry_ingest_sentry_forward_total{result}`·전달 시간 히스토그램이 는다 |
| `F0112S ④` | CloudFront 화면 배포 넷이 `/_t/*`를 POST로 받아 원본 확인·앱 머리를 붙여 gw-fan으로 보낸다 | `tools/ci/f0112s-edge.test.mjs`(새) | ① www·partner·console·scanner 각각 `/_t/*` 동작, `no-store`·`methods: "all"`(POST 포함)·`redirect-to-https`/`https-only` ② **console·scanner의 `/_t/*` 대상 원본은 `telemetry-origin`(① gw-fan NLB)이고 콘솔의 `console-origin`(gw-ops)·스캐너의 `scanner-origin`이 아니다.** www·partner는 `www-origin`/`partner-origin`(①) ③ 원본 `custom_header` 둘: `x-peaket-origin-verify`(변수, 저장소에 값 없음)과 `X-Peaket-App`(web/partner/console/scanner) ④ `content-type`을 원본으로 넘긴다 ⑤ `www`는 쿠키를 넘기고, 나머지 셋은 넘기지 않는다 ⑥ `main.tf`가 `methods`를 매핑하고 `variables.tf`에 `origin_verify_value`(sensitive)·`telemetry_origin_domain_name`이 있다 ⑦ 기존 F-09-4 정적 시험(`f09-4-t3.test.mjs`·`platform-security.test.mjs`)이 그대로 통과한다 |
| `F0112S ⑤` | WAF 화면 ACL이 `/_t/*`만 IP당 속도 제한으로 세고, 한도는 실제 트래픽 뒤에 조정한다 | `tools/ci/f0112s-waf.test.mjs`(새) | ① `screen-partner-console` ACL에 `telemetry-rate`, `console-allowlist` 뒤·`bot-control` 앞 ② 범위: 네 호스트·`/_t/*`, IP·300초·한도 60 [가정] ③ 처음 `count`, `visibility_config` 켬 ④ WAF 로그는 BLOCK·COUNT만·쿼리 문자열 제거 유지 ⑤ `queue-files`·`developers` ACL 없음 그대로 ⑥ `block` 전환·한도 조정은 이 시험이 아니라 출시 뒤 운영 기록이 맡는다 |

### 6.2 기준 트리 실패(예측 — 시험 담당이 명령·출력으로 확인)

| 시험 | 기준 트리에서 실패하는 까닭 |
| --- | --- |
| ① | `packages/telemetry/src/sentry.ts`·`pii-text.ts`가 없어 import 실패 |
| ② | 앱 넷의 초기화 모듈이 없어 import 실패. 빌드 산출물 검사도 실패 |
| ③ | `services/telemetry-ingest/src/sentry-forward.ts`가 없어 import 실패. 기존 수집기 시험은 204·형식 검사만 통과 |
| ④ | `edge-plan.json`의 partner·console·scanner에 `/_t/*`가 없고, www `_t`에도 `methods`가 없으며, `main.tf`는 `GET·HEAD·OPTIONS`로 굳어 있고 `custom_header`가 없다 |
| ⑤ | `edge-plan.json`에 `telemetry-rate`가 없다 |

- ③의 CSP 부분(⑧)은 기준 트리에서도 통과해야 한다(가드). 나머지는 구현이 없어 실패한다. 시험 담당은 이 표를 그대로 쓰지 말고 실제 명령·실패 수를 `## 실패 확인`에 적는다.

### 6.3 로컬 브라우저·kind 게이트(①의 끝 확인, CI에 넣지 않음)

- **파일**: `tools/local/e2e/sentry-browser.e2e.mjs`(새). K5처럼 `createRequire`로 Playwright를 쓰고, 파일 머리에 "로컬 전용, CI 잡 없음"과 실행 명령을 적는다.
- **무대**: `PEAKET_CLUSTER=lane-f0112s`·`PEAKET_GATEWAY_BASE_PORT=18651`(Sentry 점검용 새 클러스터, 끝나면 지운다). `gateways` → `observability` → `telemetry-ingest`(가짜 Sentry 수신기 DSN `http://peaket@127.0.0.1:<port>/1`) → 웹 운영 빌드 → 시험.
- **본다**: ① 웹 페이지에서 예외를 하나 낸다 ② SDK가 `/_t/err`로 봉투를 보낸다 ③ 수집기가 204를 먼저 돌려주고 가짜 수신기가 사건을 받는다 ④ 사건에 이메일·전화번호·카드번호·쿼리 URL·쿠키·IP가 없다 ⑤ `telemetry_ingest_sentry_forward_total{result="forwarded"}`가 1 는다. 조건 대기(`expect.poll`·`waitForResponse`)만 쓰고 `waitForTimeout`·`networkidle`을 쓰지 않는다.
- **CloudFront 대역**: kind에는 CloudFront가 없으므로 K5처럼 시험 안 edge 대역이 `POST /_t/err` 원문을 받아 `x-peaket-origin-verify`·`X-Peaket-App: web`(CloudFront 몫)을 붙여 실제 gw-fan에 넘긴다. 브라우저는 `X-Peaket-App`을 싣지 않는다(§3.3).
- **CI**: 넣지 않는다. 웹 운영 빌드·Playwright·가짜 수신기가 무거워 `ci-kind` 잡 한도(90분)에 가깝다(K5와 같은 판단). 파일은 저장소에 남긴다.

## 7. 게이트

### 7.1 저장소 게이트(클러스터 없음)

```bash
corepack pnpm --filter @peaket/platform test
corepack pnpm --filter @peaket/platform typecheck
corepack pnpm --filter @peaket/telemetry test
corepack pnpm --filter @peaket/telemetry typecheck
corepack pnpm --filter @peaket/telemetry-ingest test
corepack pnpm --filter @peaket/telemetry-ingest typecheck
corepack pnpm --filter @peaket/web exec node --test "src/**/*.test.mjs"
corepack pnpm --filter @peaket/web typecheck
corepack pnpm --filter @peaket/partner test
corepack pnpm --filter @peaket/partner typecheck
corepack pnpm --filter @peaket/console-host test
corepack pnpm --filter @peaket/console-host typecheck
corepack pnpm --filter @peaket/scanner test
corepack pnpm --filter @peaket/scanner typecheck
node tools/ci/min-versions.mjs
node --test tools/ci/f09-4-t3.test.mjs tools/ci/platform-security.test.mjs
node --test tools/ci/browser-sentry.test.mjs
node --test tools/ci/f0112s-edge.test.mjs tools/ci/f0112s-waf.test.mjs   # ②③ 열차에서
node tools/ci/gateway-routes.mjs --check
corepack pnpm lint
python -X utf8 tools/doc-check/check_all.py
node tools/ci/trace-check.mjs --ids "F0112S ①,F0112S ②,F0112S ③" --report <시험 보고서>
node tools/ci/roles-check.mjs --base origin/develop --head HEAD
git diff --check
```

- ②③ 열차는 위 명령에 `terraform fmt -check -recursive infra/modules/cloudfront-waf`, `terraform -chdir=infra/modules/cloudfront-waf validate`(초기화 뒤), `node --test tools/ci/f0112s-edge.test.mjs`, `node --test tools/ci/f0112s-waf.test.mjs`를 더한다.
- 전체 `pnpm test`가 develop에서 빨강일 수 있으면(핸드오프 2026-12-09 §1) 손댄 작업 공간만 돌리고 그 사실을 `## 시험 결과`에 적는다.

### 7.2 로컬 브라우저·kind 게이트(①)

```bash
bash D:/ticketpass-locks/lock.sh take docker lane-f0112s
export PEAKET_CLUSTER=lane-f0112s PEAKET_GATEWAY_BASE_PORT=18651
node tools/local/cluster.mjs gateways
node tools/local/cluster.mjs observability
PEAKET_SENTRY_DSN=http://peaket@127.0.0.1:<port>/1 node tools/local/cluster.mjs telemetry-ingest
corepack pnpm --filter @peaket/web... build
node --test --test-timeout=900000 tools/local/e2e/sentry-browser.e2e.mjs
node --test --test-timeout=600000 tools/local/e2e/telemetry-ingress.e2e.mjs   # K1~K4·K6 회귀
node tools/local/cluster.mjs down
bash D:/ticketpass-locks/lock.sh drop docker lane-f0112s
```

- Docker 잠금이 1로 끝나면(측정 창·다른 갈래) kind 확인을 **미실행(잠김)**으로 적고, 가짜 수신기 단위·통합 시험(③)으로 대신 증명한다. 미실행을 통과로 적지 않는다.

### 7.3 소유자·운영 게이트(T4, 이 묶음 밖)

- Sentry 무료 계정(EU 지역. 2026-12-16 소유자 결정으로 미국 지역, ADR-0472)·조직·프로젝트·클라이언트 키 둘(서버 A·브라우저 B)·알림 이메일, `docs/security/secrets-and-keys.md` 자리와 배포 값에 DSN 넣기.
- 서버·브라우저 DSN을 켠 뒤 로컬/스테이징에서 일부러 오류를 내 Sentry에서 사건을 확인한다(개인정보가 없고 `app`·`route`·`browserTraceId` 태그가 보인다).
- CloudFront: AWS 계정·ACM·원본 확인 값·`terraform plan` 검토·apply. 배포 넷의 `/_t/*`에 POST가 닿는지 실제 요청으로 본다.
- WAF: 실제 트래픽과 WAF 로그를 본 뒤 한도·`block` 전환. `queue-files`·`developers`에는 붙이지 않는다.
- `PEAKET_KIND_IN_CI`·이미지 게시·운영 Prometheus Operator는 F-01-12-kind가 남긴 다른 T4 몫이다(이 계획과 별개).
- **기록 담당(2026-12-11, R-1011)**: §7.1은 구현 커밋 `e8baa9ff7`에서 통과했고(위 `## 시험 결과`), 기록 커밋에서 `records.mjs --check` 0·`doc-check` 오류 0·`ledger --scope "V-T39 ②"` 자동 시험 1·`roles-check` 통과를 다시 봤다. §7.2는 미실행(잠김·시간)이고, §7.3의 실제 계정·DSN·CloudFront·WAF는 소유자/T4로 남는다.

## 8. 운영 확인(docs/architecture.md §8.4)

| 확인 | 보는 곳 | 판정 | 담당 |
| --- | --- | --- | --- |
| Sentry 사건 수신·개인정보 없음 | Sentry 프로젝트 이벤트와 `telemetry_ingest_sentry_forward_total{result}` | 사건이 보이고 이메일·전화·카드·쿼리·쿠키·IP가 없다. `failed`·`overflow`가 5분 [가정] 연속 늘지 않는다 | 소유자·구현 |
| 오류 표본 상한 | Sentry 사용량(월 5천 건)과 앱별 `sampleRate` | 무료 등급 안에서 유지되고, 웹 오류 묶기가 비지 않는다 | 소유자 |
| `/_t/err` 전달 지연 | `telemetry_ingest_sentry_forward_seconds` p95 | 5초 시한 안이고, 204 응답이 느려지지 않는다(수집기 요청 지연 불변) | 구현 |
| CloudFront `_t` | 배포 넷의 실제 `POST /_t/err` 응답(204)과 접근 로그 | CloudFront 400이 없고, gw-fan에서 앱 라벨이 보인다 | 소유자 |
| WAF 오탐·차단 | WAF `COUNT`/`BLOCK` 지표·로그 | 정상 사용자 차단 비율이 낮고, 한도에 닿는 IP가 공격·봇뿐이다 | 소유자·감독 |
| CSP 보고 | `csp_violation_total`·Reporting API | `/_t/csp` 보고가 끊기지 않고 새 CSP 위반이 늘지 않는다 | 구현 |

- **기록 담당(2026-12-11, R-1011)**: 실제 Sentry DSN이 없어 'Sentry 사건 수신·개인정보 없음'·'오류 표본 상한'은 아직 미실행이다. '`/_t/err` 전달 지연'은 수집기 단위·통합 시험이 204 먼저·비동기·시한 5초·`failed`를 확인했다. CloudFront `_t`·WAF 오탐·CSP 보고는 ②③·출시 뒤 운영 몫이다.

## 9. 실패 시나리오·되돌릴 조건

- **Sentry 멈춤·429·월 상한**: SDK는 사건을 버리고 앱을 기다리게 하지 않는다. 수집기 전달도 5초 뒤 버리고 `failed`만 센다. 판매·관제 경로는 멈추지 않는다(observability §11).
- **DSN 오설정**: SDK·수집기 모두 끄고 시작 로그 한 줄(DSN 값은 남기지 않음). `disabled`·`invalid`만 는다.
- **공개 입력 악용(위조 봉투·쿼터 소진)**: 형식·항목 종류·가림·큐·초당 한도·WAF가 막는다. 그래도 늘면 `PEAKET_SENTRY_DSN`을 비워 전달을 끄고 수집기 지표만 남긴다.
- **개인정보 유출 발견**: 전달을 즉시 끄고(`DSN` 비움) Sentry에서 해당 사건을 지운다. 원인은 `beforeSend`·`lockEvent`·패턴 대조 시험으로 고친다. `secrets-and-keys.md`·data-classification을 갱신한다.
- **CloudFront 원본 헤더 오설정**: 원본 확인이 틀리면 게이트웨이가 204로 버려 사건이 조용히 사라진다. `telemetry_ingest_requests_total{path="err"}`가 0이면 배포 넷의 `x-peaket-origin-verify`·`X-Peaket-App`을 먼저 본다.
- **CloudFront `content-type` 미전달**: 수집기가 415를 낸다. 원본 요청 정책에 `content-type`이 있는지 시험 ④가 지킨다.
- **WAF 오탐**: `count`에서 `block`으로 바꾼 뒤 정상 사용자 차단이 늘면 즉시 `count`로 되돌리고 한도를 올린다. 되돌리기는 규칙 값 커밋이다.
- **되돌릴 조건**: 수집기 전달이 지연·유출·쿼터 문제를 만들면 ADR-0439 결정 7의 "전달하지 않음"으로 돌아가고, 브라우저 SDK는 `tunnel`만 두고 전달을 끈다. CloudFront `custom_header`가 원본 확인 값 교체를 어렵게 하면 gw-fan 라우트 상수로 되돌리는 안을 ADR로 다시 본다. WAF 한도가 트래픽과 맞지 않으면 `count`로 유지한다.

## 10. 열차·기록·문서

- **열차**: 이 계획(계획 커밋) → 다음 열차(시험·시험 리뷰·구현·게이트, ①) → **다음다음 열차(기록, `R-?`)** → 그 뒤 열차 ② CloudFront → 마지막 열차 ③ WAF. 각 열차는 자기 시험·게이트·기록을 갖는다.
- **기록**: 이 계획 커밋은 `docs/PROGRESS.md`·`docs/BUILD_ORDER.md`·장부를 고치지 않는다. **다음다음 열차의 기록 담당**이 `R-?`(2026-12-11 현재 마지막 R-1004 다음)로 ①의 결과를 적고, ②③은 각 열차의 기록 담당이 맡는다.
- **기록 때 맞출 것(①)**:
  - `docs/PROGRESS.md` 새 R-? 줄, `docs/progress-archive.md`로 오래된 줄 옮기기(크기 규칙).
  - `docs/BUILD_ORDER.md` F-01-12 비고(브라우저 Sentry·터널·전달, 남은 ②③), F-01-2 비고의 "V-T39 ② 맡을 기능 미정"을 "F-01-12-sentry가 맡음"으로, OPS-070 단계 줄은 ②③이 끝날 때까지 체크하지 않는다.
  - `docs/review/ledger-notes.md` V-T39 ② '다른 단계' 줄을 지우고, 시험 이름 `[V-T39 ②]`가 자동 시험으로 잡히게 한다. `docs/review/ledger/*`를 `node tools/ci/ledger.mjs`로 다시 만든다.
  - `docs/verification.md` V-T39 ② 근거에 `F0112S ①`를, V-T56 ⑤에 실제 DSN 확인 결과를 덧붙인다(계약 문장은 바꾸지 않는다).
  - `docs/security/secrets-and-keys.md`에 `PEAKET_SENTRY_DSN`(서버)·공개 브라우저 DSN(클라이언트 키 B)·원본 확인 값 자리, `docs/security/asvs/frontend.md` 14.2.3을 '적용'과 시험 이름으로.
  - `docs/observability.md` §11·`docs/frontend.md` §5.16·`docs/api/guidelines.md` §9·`docs/infra.md` §4.1(②)·§9(③).
  - `docs/review/consistency-review.md`·`docs/00-summary.md` §4 표 행(기록 담당).
- **ADR**: ①에서 **"수집기가 봉투를 검사·가림해 Sentry로 넘긴다"**를 새 ADR로 남긴다(ADR-0439 결정 7의 "전달은 나중에"를 대신한다). 번호는 그 커밋이 매긴다. ②는 F-09-4 원본 정책의 연장이라 ADR이 필요 없고, ③ WAF 한도는 운영 값이라 ADR 대신 infra §9 표에 `[가정]`으로 적는다.

## 11. 바뀔 파일

### 11.1 이번 열차(①) — 시험·구현 담당 몫

| 파일 | 역할 | 내용 |
| --- | --- | --- |
| `packages/telemetry/src/sentry.ts`(새) | impl | §3.1 공용 모듈·수집 잠금·표본·터널 |
| `packages/telemetry/src/pii-text.ts`(새) | impl | 브라우저판 가림(패턴 대조 시험 ①) |
| `packages/telemetry/package.json`, `pnpm-lock.yaml` | impl | `@sentry/browser` 11.15.0(서버 `@sentry/core`와 같은 판), `./sentry` export |
| `packages/platform/src/error-reporting.ts`, `packages/platform/src/index.ts` | impl | `isSentryDsn` 내보내기, `lockEvent` 문맥에 `browser`·`device` 허용 |
| `packages/platform/test/error-reporting.test.ts` | test | 기존 V-T39 ① 회귀·새 문맥 |
| `packages/telemetry/test/sentry.test.ts`(새) | test | `F0112S ①` |
| `apps/web/src/_app/telemetry/browser-error-reporting.tsx`(새), `config.ts`(새), `src/_app/layouts/RootDocument.tsx` | impl | 웹 초기화 |
| `apps/partner/src/_app/telemetry/browser-error-reporting.tsx`(새), `config.ts`(새), `src/_app/layouts/RootLayout.tsx`, `apps/partner/package.json` | impl | 파트너 초기화·의존성 |
| `apps/console-host/src/shared/lib/telemetry/sentry.ts`(새), `src/bootstrap.tsx`, `webpack.config.mjs`, `apps/console-host/package.json` | impl | 관제 초기화·DSN DefinePlugin·의존성 |
| `apps/scanner/src/telemetry/sentry.ts`(새), `src/main.tsx`, `apps/scanner/package.json`, `apps/scanner/package.json`의 `test` 목록 | impl | 스캐너 초기화·의존성·시험 목록 |
| `apps/web/src/_app/telemetry/browser-error-reporting.test.mjs`(새), `apps/partner/...test.mjs`(새), `apps/console-host/...test.mjs`(새), `apps/scanner/src/telemetry/sentry.test.mjs`(새) | test | `F0112S ②` |
| `services/telemetry-ingest/src/sentry-forward.ts`(새), `src/ingest-app.ts`, `src/metrics.ts`, `src/main.ts`, `test/sentry-forward.test.ts`(새), `test/ingest-app.test.ts`(새), `test/support.ts`(시험 seam) | impl·test | §3.4, `F0112S ③` |
| `tools/ci/browser-sentry.test.mjs`(새) | test | `F0112S ③` CSP·게이트웨이 대조 |
| `tools/local/e2e/sentry-browser.e2e.mjs`(새) | test | §6.3 로컬 전용 |
| `deploy/workloads/telemetry-ingest/values.yaml`, `deploy/envs/local/telemetry-ingest.yaml` | impl | `PEAKET_SENTRY_DSN` 자리(기본 빈 값, 로컬은 실행 때 주입) |
| 새 ADR 파일(번호·이름은 구현 커밋이 매긴다) | impl | §10 ADR |
| `docs/observability.md` §11, `docs/frontend.md` §5.16, `docs/api/guidelines.md` §9, `docs/security/secrets-and-keys.md`, `docs/security/asvs/frontend.md` | impl | ① 문서 |

### 11.2 그 뒤 열차(②)·마지막 열차(③) — 참고

| 파일 | 역할 | 내용 |
| --- | --- | --- |
| `infra/modules/cloudfront-waf/edge-plan.json`, `main.tf`, `variables.tf`(`origin_verify_value`·`telemetry_origin_domain_name`) | impl | §4, `telemetry-origin`(gw-fan) |
| `tools/ci/f0112s-edge.test.mjs`(새) | test | `F0112S ④` |
| `infra/modules/cloudfront-waf/edge-plan.json`, `main.tf` | impl | §5 |
| `tools/ci/f0112s-waf.test.mjs`(새) | test | `F0112S ⑤` |
| `docs/infra.md` §4.1·§9 | impl | ②③ 문서 |

- 생성 파일(`deploy/gateways/*.routes.yaml`·메시 생성물·로컬 대시보드)은 바꾸지 않는다. 바꿔야 하면 생성기로만 고친다.
- `docs/BUILD_ORDER.md`·`docs/PROGRESS.md`·장부는 이 계획 커밋에서 고치지 않는다(기록 담당 몫).

## 감독에게

1. **차례·범위 확정**: 소유자 결정 C-1의 차례(① Sentry → ② CloudFront → ③ WAF)와 이번 가지가 ①만 구현하는 것을 확인해 달라. ①은 계정·DSN만 있으면 코드·시험·문서를 끝낼 수 있고, ②③은 각각 별도 열차로 쌓는다.
2. **새 ADR 승인**: "수집기가 봉투를 검사·가림해 Sentry로 전달한다"를 ADR-0439 결정 7의 후속 결정으로 남긴다. 번호는 구현 커밋이 매긴다. 대안(브라우저 직접 전송)은 CSP를 넓히고 정본과 어긋난다.
3. **소유자 질문(계정·DSN)**: ① Sentry 무료 계정의 **지역**은 data-classification의 국-07(독일 EU 프랑크푸르트)과 맞춰 EU로 만든다(2026-12-16 소유자 결정으로 미국 지역을 쓴다, ADR-0472). ② **프로젝트 하나**(`peaket` [가정])에 `app` 태그로 넷을 나눌지, 앱마다 프로젝트를 나눌지. 무료 등급은 월 5천 건·사용자 1명·이메일 알림이므로 하나를 추천한다. ③ **클라이언트 키 둘**(서버 A·브라우저 B)을 발급해 브라우저에 A가 들어가지 않게 한다. ④ 알림 받을 이메일·관리자. ⑤ 표본(웹 0.1, 나머지 1.0 [가정]) 승인. ⑥ 서버 `PEAKET_SENTRY_DSN`도 이때 함께 켤지(추천: 함께).
4. **CloudFront 값 질문**: `x-peaket-origin-verify` 값을 기존 `peaket-origin-verify` Secret에서 가져와 Terraform 변수로 넣을지, 새 값으로 돌릴지. `X-Peaket-App`을 CloudFront 원본 헤더로 두는 깊이 방어(ADR-0439 결정 4)가 게이트웨이 라우트 상수보다 나은지 확인해 달라. 실제 apply는 T4다.
5. **WAF 한도**: `/_t/*` 5분 60건 [가정]을 `count`로 먼저 켜고, 실제 트래픽·오탐을 본 뒤 `block`으로 바꾸는 시점을 감독이 정한다. WAF는 마지막이라 이 계획의 ① 완료와 분리한다.
6. **F-01-12 행 상태**: ①+실제 DSN 확인 뒤 행을 `완료(목표 등급)`로 올릴지, ②③까지 기다릴지 정해 달라. 추천은 ① 뒤 완료로 올리고 ②③은 F-09-4/출시 운영 몫으로 남기는 것이다(행 판정은 kind 지표이고 V-T56 ⑤는 이미 통과했다).
7. **위험**: ②의 `custom_header`는 원본의 모든 경로에 붙는다(게이트웨이가 지우므로 값 노출·라우팅 영향 없음). `content-type`을 빠뜨리면 수집기가 415를 내므로 시험 ④가 지킨다. ③의 WAF는 공개 익명 입력이라 `count` 없이 바로 `block`을 켜면 정상 사용자를 막을 수 있다.

## 실패 확인

기준 트리 `b3407e07e`(시험 파일만 더한 상태)에서 돌린 결과다. 시험은 `F0112S ①`~`③`을 썼고, `④`(CloudFront)·`⑤`(WAF)는 다음 열차(§2.2·§2.3, §11.2)라 **이 열차에서 쓰지 않는다**(아래 '④·⑤를 지금 쓰지 않는 까닭').

| 명령 | 결과 | 까닭 |
| --- | --- | --- |
| `corepack pnpm --filter @peaket/telemetry test` | 시험 파일 1 실패·2 통과(13 통과) | `test/sentry.test.ts`가 `../src/sentry`를 읽지 못한다(모듈 없음). 기존 `rum.test.ts`·`cleanup.test.ts` 13건은 통과 |
| `corepack pnpm --filter @peaket/web exec node --test src/_app/telemetry/browser-error-reporting.test.mjs` | 4 실패·1 통과 | `config.ts`·`browser-error-reporting.tsx`가 없고 `RootDocument`가 조각을 싣지 않는다. 대기실 제외(1)는 기준 트리에서도 통과하는 가드 |
| `corepack pnpm --filter @peaket/partner exec node --test src/_app/telemetry/browser-error-reporting.test.mjs` | 4 실패·1 통과 | 웹과 같다. 파트너 패키지에 `@peaket/telemetry` 의존이 없다 |
| `corepack pnpm --filter @peaket/console-host exec node --test src/shared/lib/telemetry/sentry.test.mjs` | 4 실패 | `src/shared/lib/telemetry/sentry.ts`가 없고, `bootstrap.tsx` 첫 import·webpack `DefinePlugin`의 `__CONSOLE_SENTRY_DSN__` 정의·패키지 의존이 아직 없다 |
| `corepack pnpm --filter @peaket/scanner exec node --test src/telemetry/sentry.test.mjs` | 4 실패 | `src/telemetry/sentry.ts`가 없고, `main.tsx` 첫 import·패키지 의존·시험 목록이 아직 없다 |
| `corepack pnpm --filter @peaket/telemetry-ingest test` | 시험 파일 2 실패·3 통과(5 실패·18 통과) | `test/sentry-forward.test.ts`가 `../src/sentry-forward`를 읽지 못한다. `test/ingest-app.test.ts`는 204·text/plain(1)은 통과하고, 전달 지표·fetch 호출(5)이 실패한다. 기존 수집기 시험 3파일은 통과 |
| `node --test tools/ci/browser-sentry.test.mjs` | 3 통과 | ③⑧⑨(CSP·게이트웨이 불변)는 **기준 트리에서도 통과해야 하는 가드**다. CSP A·A′·B·C·D에 Sentry 출처 0, `Reporting-Endpoints: csp="/_t/csp"`·`report-to csp` 유지, gw-fan `/_t/err` POST·64KiB·쿠키/인증 제거·원본 확인 뒤 앱 머리 승격, 기존 V-T56 ① 시험 통과를 함께 본다 |

- ①~③의 실패는 모두 **구현 파일이 아직 없어서** 생긴다. ③⑧(CSP)과 ③⑨(게이트웨이)는 구현이 계약을 건드리지 않았는지 보는 가드라 지금 초록불이어야 하고, 실제로 그렇다.
- 시험 리뷰 지적 RV-01~RV-04를 고친 뒤(2026-12-11 04:20) 같은 명령을 다시 돌려 위 표의 수(파일·시험 실패/통과)가 그대로임을 확인했다. 실패 까닭도 같다(모듈·파일 없음). RV-02는 유효 DSN을 16진 공개 키로 바꿔 서버 `isSentryDsn`을 지나고(가짜 `public-key`는 틀린 꼴로만 남긴다), RV-03은 `pathToFileURL`로 Windows 절대 경로를 ESM에 넘기며, RV-01은 가명 `accountRef`만 `user.id`에 남기고 나머지 표지는 사건 글에서 지우는지 따로 본다. 가림 시험은 약해지지 않았다.
- ②의 ⑥⑦(빌드 산출물에 `@sentry/` 포함·대기실 제외·서버 DSN 부재)은 단위 시험이 앱 넷을 빌드하지 않고 **의존성·import 그래프·공개 DSN 이름**으로 본다(앱 패키지가 SDK를 직접 들이지 않고 `@peaket/telemetry/sentry`만 쓴다, 대기실 소스·패키지에 `@sentry/`가 없다). 실제 번들 산출물 검사는 각 앱의 운영 빌드 게이트(`ci-web`의 `test:build`·`budgets`·`boot`)가 맡고, 이 묶음은 그 게이트를 새로 만들지 않는다.

### ④·⑤를 지금 쓰지 않는 까닭

- **④ CloudFront `/_t/*`**: 다음 열차(§2.2)의 구현이 먼저 있어야 시험이 뜻이 있다. 지금 `f0112s-edge.test.mjs`를 쓰면 `tool-check`의 `node --test "tools/ci/*.test.mjs"`가 다음 열차 전까지 빨강이 되어 다른 묶음의 CI를 막는다. 시험 이름·본보기(edge-plan 네 배포·`methods`·`telemetry-origin`·원본 확인·`X-Peaket-App`·`content-type`·쿠키 유무·`main.tf` 매핑)는 §6.1 ④와 §4에 고정되어 있고, ② 열차가 그대로 쓴다.
- **⑤ WAF**: 마지막 열차(§2.3)의 실제 트래픽 뒤 `count`→한도 조정과 함께 쓴다. 지금 쓰면 규칙이 없어 빨강이고, 한도(60 [가정])는 운영 기록 전에는 확정 값이 아니다. 시험 본보기는 §6.1 ⑤·§5에 고정되어 있다.
- 두 시험을 이 열차에서 '미실행'으로 적지 않고 **다음 열차로 넘긴다**. ①~③의 초록불과 섞이지 않게 이 열차의 완료 판정은 ①~③만 본다.

## 리뷰

### 시험 리뷰

- **판정: 시험 고정 보류(시험 고침 필요).** 감독 보정 지시(2026-12-11)로 이 묶음은 A등급 절차(`Review-Of: test`)를 따른다. 계획의 B 표기와 BUILD_ORDER F-01-12의 B도 기록 담당이 감독과 맞춘다. 기준 트리 `b3407e07e`에서 계획 §6.2의 실패를 다시 돌려 확인했고, 새 시험의 실패는 모두 **구현 파일이 아직 없어서** 생겼다(오타·환경 잡음 아님). 다만 시험 코드에 구현으로는 통과할 수 없는 지적 넷(RV-01~RV-04)이 있어, 시험 담당이 고친 뒤 다시 리뷰해 시험을 고정한다. **고치기 전에는 구현을 시작하지 않는다.**
- **다시 돌린 기준선**:

| 명령 | 다시 돌린 결과 |
| --- | --- |
| `corepack pnpm --filter @peaket/telemetry test` | 시험 파일 1 실패·2 통과. 새 `test/sentry.test.ts`는 `../src/sentry`가 없어 0건 실행으로 파일 실패, 기존 13건 통과 |
| `corepack pnpm --filter @peaket/web exec node --test src/_app/telemetry/browser-error-reporting.test.mjs` | 4 실패·1 통과(대기실 제외 가드). `config.ts`·조각·`RootDocument` 배선이 없다 |
| `corepack pnpm --filter @peaket/partner exec node --test src/_app/telemetry/browser-error-reporting.test.mjs` | 4 실패·1 통과. 웹과 같고 `@peaket/telemetry` 의존도 없다 |
| `corepack pnpm --filter @peaket/console-host exec node --test src/shared/lib/telemetry/sentry.test.mjs` | 4 실패. 초기화 파일·첫 import·webpack 정의·의존이 없다 |
| `corepack pnpm --filter @peaket/scanner exec node --test src/telemetry/sentry.test.mjs` | 4 실패. 초기화 파일·첫 import·의존·시험 목록이 없다 |
| `corepack pnpm --filter @peaket/telemetry-ingest test` | 시험 파일 2 실패·3 통과, 시험 5 실패·18 통과. `../src/sentry-forward`가 없고, 전달 지표·fetch 호출이 0이다. 204·text/plain(1)은 지금처럼 통과 |
| `node --test tools/ci/browser-sentry.test.mjs` | 3 통과(CSP·게이트웨이 불변 가드) |
| `node --test tools/ci/f09-4-t3.test.mjs tools/ci/platform-security.test.mjs` | 69 통과(F-09-4 정적 시험 회귀) |
| `corepack pnpm --filter @peaket/platform test` | 80 파일·908 통과·1 건너뜀(V-T39 ① 회귀) |
| `node tools/ci/gateway-routes.mjs --check` | 통과(생성 라우트가 원천과 같다) |
| `node tools/ci/ledger.mjs --scope "V-T39 ②"` | 다른 단계 1(아래 장부 줄) |

- **RV-01 (높음, 통과 불가)**: `services/telemetry-ingest/test/sentry-forward.test.ts` 212행은 `PII`의 모든 값이 보낸 사건 글에 없어야 한다고 단언하는데, 217행은 `event.user`가 `{ id: PII.accountRef }`임을 요구한다. `accountRef`는 `user.id`에 남으므로 `JSON.stringify(event)`에 들어가 두 단언은 동시에 참일 수 없다. 구현이 무엇을 해도 이 파일은 빨강이다. `accountRef`를 유출 금지 목록에서 빼고, 사용자 칸은 `{id}`만인지와 다른 식별값이 없는지를 따로 단언하도록 시험 담당이 고쳐야 한다.
- **RV-02 (높음, DSN 꼴)**: `packages/telemetry/test/sentry.test.ts` 29행의 유효 DSN `https://public-key@o1.ingest.sentry.io/123`은 공개 키에 `-`가 있어 서버 `isSentryDsn` 규칙(`u.username`이 `^\w+$`)에서 **틀린 DSN**이다. 계획 §3.1은 서버와 같은 함수를 쓰라고 했으므로 `startBrowserErrorReporting`이 `disabled('invalid-dsn')`을 돌려주어 244행의 유효 DSN 시험이 실패한다. 웹·파트너 `config.ts` 시험의 같은 리터럴도 실제 초기화에서 꺼진다. 유효 DSN은 16진 키(예 `0123456789abcdef0123456789abcdef@o1.ingest.sentry.io/123`)로 바꾸고, `public-key`는 틀린 꼴 시험에만 남긴다. `sentry-forward.test.ts`의 DSN도 전달자가 같은 꼴 검사를 쓰면 같은 문제가 생긴다.
- **RV-03 (높음, Windows)**: `apps/web/src/_app/telemetry/browser-error-reporting.test.mjs` 35행과 `apps/partner/src/_app/telemetry/browser-error-reporting.test.mjs` 33행의 `await import(configPath)`는 Windows 절대 경로(`D:\...`)를 ESM 로더에 넘겨 `ERR_UNSUPPORTED_ESM_URL_SCHEME`로 실패한다. 기준 트리에서는 `existsSync`가 먼저 실패해 드러나지 않지만, 구현 뒤에는 유효한 설정 파일에서도 실패한다. `pathToFileURL(configPath).href`로 불러야 한다.
- **RV-04 (중간, 약한 단언)**: `apps/console-host/src/shared/lib/telemetry/sentry.test.mjs` 52~56행은 `PEAKET_CONSOLE_SENTRY_DSN` 글자와 `DefinePlugin|EnvironmentPlugin|define` 중 하나만 있으면 통과한다. 기존 webpack 설정에 `DefinePlugin`이 이미 있어, 새 DSN을 주석에만 적고 정의를 빠뜨려도 초록불이 된다. 새 정의 키(예 `__CONSOLE_SENTRY_DSN__`)와 `process.env.PEAKET_CONSOLE_SENTRY_DSN`의 짝을 단언하도록 고쳐야 한다.
- **계획에서 맞춘 것(시험은 그대로)**: ① `lockEvent`는 `server_name`과 `runtime`을 남기므로, 브라우저 봉투에서 둘을 지우는 규칙을 §3.4 ③·§6.1에 명시했다(③ 시험의 기대와 맞춤). ② `F0112S ②` 시험의 "빌드 산출물"은 실제로 의존성·import 그래프 검사라 표를 §350 설명과 맞췄다. ③ 시험이 부르는 `browserSentryOptions`·`browserBeforeSend`·`BrowserErrorEvent`·`BrowserErrorDeps`, `browserErrorConfig(env)`와 `NEXT_PUBLIC_PEAKET_ENV`·`NEXT_PUBLIC_PEAKET_DPL`, `createSentryForwarder`의 `concurrency`·`now`를 계획에 명시했다. ④ `enableLogs: false`는 판 지원과 무관하게 넘기도록 바꿨다(판이 모르면 무시).
- **게이트 보강**: `packages/platform`을 고치므로 `@peaket/platform test`·`typecheck`를, 새 가드 `tools/ci/browser-sentry.test.mjs`를, 앱 넷 `typecheck`를 §7.1에 더했다.
- **확인했으나 문제 없음**: `[V-T39 ②]`가 시험 이름(모든 사건)에 있어 `scanTests`/`marksIn`이 `V-T39 ②`를 잡는다. `F0112S ①~③`은 이름으로 찾을 수 있고 `F0112S` 자체는 장부 ID가 아니다(계획 §6). ④·⑤는 시험 파일을 만들지 않아 다른 묶음의 `node --test "tools/ci/*.test.mjs"`를 빨강으로 만들지 않는다. CSP·게이트웨이 불변 가드는 기준 트리에서 초록불이다. `skip`·`only`·고정 대기·재시도·타입 탈출은 새 시험에 없다. `vi.waitFor`는 호출 수·큐 길이·지표 같은 조건에만 쓴다.
- **관찰(차단 아님)**: `tools/ci/browser-sentry.test.mjs` 64행의 `/sentry/i`는 출처뿐 아니라 주석의 "Sentry" 글자도 막는다. 지금은 통과하지만 설명 주석을 더하면 오탐이 된다. 수집기 지표 시험은 `overflow`·`rate_limited` 라벨을 직접 세지 않는다(전달자 단위 시험이 결과를 본다).
- **장부·대조**: `docs/review/ledger-notes.md` 368행이 `V-T39 ②`를 아직 '다른 단계'로 덮는다. 기록 담당이 그 줄을 지우면 이름의 `[V-T39 ②]`로 자동 시험이 된다(지금 지우면 안 된다, 기록 몫).
- **④·⑤**: 계획 §2.2·§2.3·§6.1·§11.2에 다음 열차 본보기가 고정되어 있고, 이 열차는 시험 파일을 만들지 않았다. '미실행'이 아니라 '다음 열차'다.
- **다시 본 결과(2026-12-11 04:30, 시험 고침 `6a5780b48`): RV-01~RV-04 모두 고쳐졌고 시험을 고정한다. 구현 담당이 시작해도 된다.**
  - **RV-01 고침 확인**: `services/telemetry-ingest/test/sentry-forward.test.ts`는 가명 `accountRef`를 유출 금지 목록에서 빼는 대신, 사건의 `user`가 `{ id: accountRef }` 하나인지(`toEqual`)와 `accountRef`가 사건 글에 정확히 한 번만 나오는지(`split(...).toHaveLength(2)`)를 함께 본다. 이메일·전화번호·카드번호·쿼리·쿠키·머리·본문·IP·이동 기록·추가 칸·서버 이름은 그대로 `not.toContain`으로 막아 가림이 약해지지 않았다.
  - **RV-02 고침 확인**: 유효 DSN을 16진 공개 키(32자)로 바꿨다(`https://0123456789abcdef0123456789abcdef@o1.ingest.sentry.io/123`). 서버 DSN 꼴 검사(`^\w+$`·`/\/\d+$/`·쿼리/조각 금지·`local`·`ci` 밖 `http://` 금지)를 그대로 적용해도 통과함을 확인했다. 주소 아님·키 없음·프로젝트 번호 자리·쿼리·조각·스킴·운영 `http://`의 틀린 꼴 시험은 그대로 남아 있다. 웹·파트너·수집기 시험의 가짜 DSN도 같은 16진 꼴이다.
  - **RV-03 고침 확인**: 웹·파트너 시험이 `pathToFileURL(configPath).href`로 설정 파일을 불러 Windows 절대 경로(`D:\…`)를 ESM 로더에 넘기지 않는다. Node 24에서 같은 방식으로 `.ts` 파일을 불러오는 것을 따로 확인했다.
  - **RV-04 고침 확인**: 관제 webpack 시험이 기존 `DefinePlugin`의 존재만 보지 않고 `__CONSOLE_SENTRY_DSN__: JSON.stringify(process.env.PEAKET_CONSOLE_SENTRY_DSN…)`의 키·값 짝을 단언한다. 기준 트리에서는 이 짝이 없어 실패하고, 키나 값을 빠뜨리거나 다른 환경 변수를 쓰면 실패한다. 다만 키를 따옴표로 감싸거나 값을 상수로 빼면 통과하지 않으므로 구현은 인라인 짝으로 쓴다(차단 아님, 구현 안내).
  - **다시 돌린 수(2026-12-11 04:28~04:29, 구현 없음)**: 텔레메트리 1파일 실패·2파일 통과(13 통과), 웹 4실패·1통과, 파트너 4실패·1통과, 관제 4실패, 스캐너 4실패, 수집기 2파일 실패·3파일 통과(5실패·18통과), `tools/ci/browser-sentry.test.mjs` 3/3 통과. 계획 `## 실패 확인` 표와 수·까닭이 같고, 실패는 모두 모듈·파일이 없어서 생긴다.
  - **안티패턴 없음**: 새 시험에 `skip`·`only`·재시도·고정 대기·실제 DSN은 없다. `vi.waitFor`는 호출 수·큐 길이·지표 값 같은 조건만 본다.

### 구현 리뷰

- **B등급: 구현 리뷰 없음(기록 담당).** ADR-0372·ADR-0373에 따라 B 묶음은 구현 코드 리뷰를 하지 않는다. 구현 담당이 `## 시험 결과`에 적은 시험·게이트 결과와 구현 커밋이 시험 파일을 건드리지 않았는지만 기록 담당이 확인했다.

## 시험 결과

### 정적 시험(2026-12-11, 이 가지 `feature/lane-obs-F-01-12-sentry`)

| 명령 | 결과 |
| --- | --- |
| `corepack pnpm --filter @peaket/telemetry test` | 3파일·27 통과(새 `sentry.test.ts` 14 포함) |
| `corepack pnpm --filter @peaket/web exec node --test src/_app/telemetry/browser-error-reporting.test.mjs` | 5 통과 |
| `corepack pnpm --filter @peaket/partner exec node --test src/_app/telemetry/browser-error-reporting.test.mjs` | 5 통과 |
| `corepack pnpm --filter @peaket/console-host exec node --test src/shared/lib/telemetry/sentry.test.mjs` | 4 통과 |
| `corepack pnpm --filter @peaket/scanner exec node --test src/telemetry/sentry.test.mjs` | 4 통과 |
| `corepack pnpm --filter @peaket/telemetry-ingest test` | 5파일·33 통과(`sentry-forward`·`ingest-app` 포함) |
| `node --test tools/ci/browser-sentry.test.mjs` | 3 통과(CSP·게이트웨이 불변) |
| `node --test tools/ci/f09-4-t3.test.mjs tools/ci/platform-security.test.mjs` | 69 통과 |
| `corepack pnpm --filter @peaket/platform test` | 80파일·908 통과·1 건너뜀(V-T39 ① 회귀) |
| `node tools/ci/min-versions.mjs` | 통과(`@sentry/browser` 11.15.0·`@sentry/core` 11.15.0) |
| `node tools/ci/gateway-routes.mjs --check` | 통과(생성 라우트 5개가 원천과 같다) |
| `corepack pnpm lint` | 통과 |
| `corepack pnpm exec turbo run typecheck --filter=@peaket/web --filter=@peaket/partner --filter=@peaket/console-host --filter=@peaket/scanner` | 통과(의존 platform·telemetry 포함) |
| `corepack pnpm --filter @peaket/platform typecheck`, `@peaket/telemetry typecheck`, `@peaket/telemetry-ingest typecheck` | 통과 |
| `python -I -X utf8 tools/doc-check/check_all.py` | 오류 0·경고 19(기존 경고) |
| `git diff --check` | 통과 |
| `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` | 통과(묶음 1·커밋 6: plan 1·test 1·impl 1·review 2·review-fix 1, 실패 0) |

- **정적 시험에서 맞춘 것**: `packages/telemetry`는 `@sentry/browser` 11.15.0과 `./sentry` export를 더했고, `pii-text.ts`는 서버와 같은 원천(`packages/platform/src/pii-patterns.json`)을 `@peaket/platform/pii-text`로 읽는다. 수집기는 `event`만 넘기고 봉투 머리 `dsn`을 덮어쓰며, `lockEvent` 뒤 `server_name`·`runtime`을 지우고 지운 칸의 값이 글에 다시 나타나면 함께 가린다. CSP·게이트웨이 라우트는 바꾸지 않았다.
- **구현 config 조정**: `services/telemetry-ingest/tsconfig.json`의 typecheck를 `moduleResolution: Bundler`로 바꿨다(시험 파일이 확장자 없는 `../src/sentry-forward`를 쓰고, Vitest는 그렇게 해석한다). 빌드(`tsconfig.build.json`)는 `NodeNext` 그대로라 산출물은 바뀌지 않는다.

### 로컬 브라우저·kind(§7.2)

- **미실행(잠김·시간)**: Docker 잠금과 이 열차의 시간 안에 kind 클러스터·웹 운영 빌드·가짜 Sentry 수신기 e2e를 띄우지 않았다. 대신 수집기 단위·통합 시험(③)이 204 먼저·비동기 전달·가림·큐·한도·실패를 실제 Fastify inject와 가짜 fetch로 본다. 미실행을 통과로 적지 않는다.

### 실제 DSN(소유자·T4)

- **미실행**: Sentry 계정·프로젝트·클라이언트 키 둘(서버 A·브라우저 B)이 없다. 모든 환경에서 `PEAKET_SENTRY_DSN`은 비어 있고 SDK·전달자는 꺼진 채 `disabled`만 센다. 실제 사건 수신·개인정보 없음 확인은 소유자가 DSN을 넣은 뒤다(§7.3).

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_d9f2250d4ffdxHLZ0525DM5uMD | deepseek-v4.1-flash | 2026-12-11T01:40+09:00 | 2026-12-11T02:20+09:00 |
| test | ses_d9ec017f8ffehjnHp6WWLW4OSb | deepseek-v4.1-flash | 2026-12-11T03:20+09:00 | 2026-12-11T03:55+09:00 |
| review | ses_d9eae4617ffeQxbLP06l2gOeXI | deepseek-v4.1-flash | 2026-12-11T03:56+09:00 | 2026-12-11T04:16+09:00 |
| test | ses_d9e9d05b5ffe9C3QNzb2uMmv0v | deepseek-v4.1-flash | 2026-12-11T04:18+09:00 | 2026-12-11T04:24+09:00 |
| review | ses_d9e948ab6ffeoeV4Xk1x62fKJz | deepseek-v4.1-flash | 2026-12-11T04:26+09:00 | 2026-12-11T04:36+09:00 |
| impl | ses_d9e8e49b9ffekItBvKOg0QZMpQ | deepseek-v4.1-flash | 2026-12-11T04:22+09:00 | 2026-12-11T04:56+09:00 |

- 마지막 `test` 줄은 시험 리뷰 지적(RV-01~RV-04)을 고친 `review-fix`(`Fix-By: test`) 세션이다. 원래 시험 줄은 그대로 둔다.

- 뒤 역할(시험·시험 리뷰·구현)은 자기 커밋에서 줄을 더한다. record는 roles-check가 담당 표에 요구하지 않아 줄을 더하지 않는다.

## 기록

- **R-1011(2026-12-11, 이 가지, B).** `node tools/ci/records.mjs --next-r`가 모든 가지의 정합 점검 표·커밋 기록을 보고 R-1011을 골랐다(다른 가지가 R-1005~R-1010을 먼저 썼다). 기록 커밋은 `docs/PROGRESS.md` 진행 로그, `docs/BUILD_ORDER.md` F-01-12(`일부 완료`)·F-01-2(V-T39 ② 맡을 행)·OPS-070 줄, `docs/review/ledger-notes.md`(V-T39 ② '다른 단계' 줄 삭제), 이 계획 파일, 생성 장부(`docs/review/ledger/*`)를 고쳤다. 담당 표에는 record 줄을 더하지 않는다(roles-check가 record 줄을 요구하지 않는다).
- **① 결과**: 브라우저 Sentry SDK(`@peaket/telemetry/sentry`)를 앱 넷(웹·파트너·관제·스캐너, 대기실 제외)에 배선하고, 같은 출처 터널 `/_t/err`·수집 잠금·가림·표본(웹 0.1·나머지 1.0 [가정])을 고정했다. 수집기 `services/telemetry-ingest`는 봉투를 검사·가림해 `PEAKET_SENTRY_DSN`이 있을 때만 `event`를 비동기 전달한다(204 먼저·시한 5초·재시도 없음). CSP·게이트웨이 라우트는 바꾸지 않았다.
- **시험·게이트**: §7.1은 구현 커밋 `e8baa9ff7`에서 통과했다 — telemetry 27, ingest 33, 앱 5/5/4/4, platform 908(1 skip), browser-sentry 3/3, F-09-4 69, lint·typecheck·gateway-routes·`git diff --check`. 기록 커밋에서 `records.mjs --check` 0, `doc-check` 오류 0(경고 19), `ledger --scope "V-T39 ②"` 자동 시험 1, `roles-check` 통과를 다시 봤다. `V-T39 ②`는 이제 이름의 `[V-T39 ②]`로 자동 시험이 된다.
- **B등급 기록**: 구현 리뷰 없음. 구현 담당의 시험 결과·게이트 결과와 시험 파일 무변경만 기록 담당이 확인했다.
- **남은 것(이 기록 밖)**: ② CloudFront 화면 배포 넷의 `/_t/*`(POST·전체 메서드·원본 확인·`X-Peaket-App`, §2.2), ③ WAF `/_t/*`(count→한도 조정, §2.3), 실제 Sentry 계정·조직·프로젝트·클라이언트 키 둘·DSN·사건 수신 확인(소유자/T4, §7.3). §7.2 로컬 브라우저·kind e2e도 미실행이다. 그래서 F-01-12는 `일부 완료`, OPS-070 줄은 미체크다.
