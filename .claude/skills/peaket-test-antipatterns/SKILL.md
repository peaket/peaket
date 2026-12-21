---
name: peaket-test-antipatterns
description: PEAKET에서 시험 코드(Vitest 단위·통합 시험, Playwright 화면 검사, k6 부하 시나리오, node --test)를 새로 쓰거나 고치거나 리뷰할 때 기본으로 지키는 지침. 시험 담당 에이전트(docs/architecture.md §8.6 '역할 나누기'의 시험)가 시험을 쓰기 전에 읽는다. 초록불인데 아무것도 검증하지 않는 시험, 고정 대기, 내부 업무 로직 모킹, 진짜와 짝이 없는 가짜 부품 같은 안티패턴을 만들지 않게 한다. 시험 파일(*.test.*, *.spec.*, test/, test-int/, test-sim/, e2e/, tools/web-checks/, loadtest/scenarios/)을 건드리는 모든 일에 쓴다.
---

# 시험 안티패턴 막기

**정본이 이긴다.** 시험 규칙의 정본은 `docs/architecture.md` §8.6(4의 3 '구현, 그다음 독립 시험', 7 '시험 규칙', '자주 놓친 결함')이다. 이 스킬은 그 규칙을 지키는 **쓰는 법**이고, 정본과 다르면 정본을 따른다. 근거 조사는 `reports/테스트 프레임워크 안티패턴 조사.md`(2026-11-19)다.

> 용어
> - **안티패턴**: 그럴듯해 보이지만 결과를 해치는 습관.
> - **거짓 통과**: 실제로는 깨졌는데 시험이 초록불인 것. 이 스킬이 가장 먼저 막는 것이다.
> - **불안정(flaky) 시험**: 같은 코드인데 돌릴 때마다 통과·실패가 갈리는 시험.
> - **모킹(mock)·가짜 부품**: 진짜 부품 대신 정해진 답을 주는 대역. 이 문서는 '가짜'라고 쓴다.
> - **짝 가짜**: 진짜 부품과 같은 인터페이스(함수 이름·인자·반환 모양)를 타입으로 묶고, 같은 계약 시험을 통과하는 가짜.

## 0. 가장 먼저 기억할 것

빨간불인 시험은 눈에 띈다. **초록불인데 아무것도 검증하지 않은 시험은 아무도 모른다.** 그래서 우선순위는 이렇다.

1. 조용히 통과하는 길을 막는다(0개 실행, 단언 없음, 재시도로 덮기, 게이트가 아닌 기준선).
2. 내부 업무 로직을 가짜로 바꿔 시험을 빠져나가지 않는다.
3. 시간 대신 조건으로 기다린다.
4. 그다음에 모양(선택자, 스냅샷 크기 등)을 다듬는다.

## 1. 세 원칙

### 원칙 1. 프레임워크의 약한 곳을 먼저 안다

시험 도구의 메서드는 타입 제약이 약한 것이 많다. 타입이 약하면 린트(코드 모양을 자동으로 검사하는 도구)와 타입 검사를 그대로 뚫고 지나간다. 이 저장소에서 **자동 검사가 지켜 주지 않는 곳**은 이렇다(2026-11-19 조사 기준).

| 약한 곳 | 왜 위험한가 |
|---|---|
| `tools/web-checks/**/*.spec.mjs`(Playwright) | 자바스크립트라 타입 검사가 없고, 뿌리 린트(`pnpm lint`) 범위 밖이다 |
| `loadtest/`(k6) | 린트 범위 밖이고 타입도 없다. k6는 `check()` 실패로 끝 코드를 바꾸지 않는다 |
| Vitest·Playwright 전용 린트 규칙 | 설치되어 있지 않다. `expect-expect`(단언 없는 시험 금지), `no-wait-for-timeout` 같은 규칙이 없다 |
| `as unknown as`·`as any`·타입 인자 없는 `vi.fn()`·`importOriginal<Record<string, unknown>>()` | 가짜가 진짜와 모양이 달라도 컴파일된다(시험 파일 220개가 `as unknown as`를 쓴다) |
| `page.evaluate()`의 반환값 | `any`라 무엇을 단언하든 통과한다 |

그래서 **자유도가 커서 안티패턴이 되기 쉬운 기능은 이 스킬에서 사용 금지로 정한다**(아래 2절). 자동 검사가 없으니, 시험 담당이 스스로 지키고 리뷰 담당이 이 표로 본다.

### 원칙 2. 내부 업무 로직은 가짜로 바꾸지 않는다

업무 로직(좌석 홀드, 대기 순번, 결제 상태 전이, 가격 계산 등)을 맡은 코드를 가짜로 바꾸면, 시험은 **진짜 로직을 한 줄도 지나지 않고** 가짜가 준 답만 확인한 채 통과한다. 이것이 시험이 빠져나가는 가장 흔한 길이다.

그래서 **무엇을 가짜로 바꿔도 되는지를 목록으로 관리한다.** 기본은 **허용 목록(화이트리스트)** 방식이다: 목록에 있는 경계(시간, 외부 사업자, 저장소 포트 등)만 바꿀 수 있고, 목록에 없으면 바꾸지 않는다. 새 모듈은 따로 적지 않아도 자동으로 보호된다. 업무 로직이 사는 자리는 **모킹 금지 목록(블랙리스트)**으로 한 번 더 못 박는다. 목록과 판단 순서는 [mock-policy.md](mock-policy.md)에 있다. **가짜를 하나라도 쓰는 시험을 쓰기 전에 반드시 연다.**

### 원칙 3. 가짜가 필요하면 진짜와 정확히 짝지은 가짜만 쓴다

모든 기능을 가짜 없이 시험하기는 매우 어렵다(외부 결제사, 시계, 다른 서비스). 그때 쓰는 가짜는 **진짜 서비스 함수와 정확히 짝**이어야 한다. 짝의 조건은 셋이다.

1. **타입 짝**: 가짜는 진짜와 같은 포트(인터페이스)를 `implements`하거나 `satisfies`로 묶는다. `vi.fn`은 `vi.fn<typeof 진짜함수>()`로 쓴다. `as unknown as`로 끼우지 않는다.
2. **행동 짝**: 같은 계약 시험(같은 입력에 같은 결과를 기대하는 시험 묶음)을 진짜 어댑터와 가짜 어댑터 둘 다에 돌린다. 진짜 쪽은 통합 시험(`test-int/`)에서 돈다.
3. **답의 출처**: 가짜가 돌려주는 값은 정본이나 진짜 어댑터의 실제 응답에서 가져온다. 시험 담당이 지어낸 모양이 아니다.

짝이 없으면 가짜를 그 자리에서 만들지 말고, 포트에 맞는 `adapters/memory-*.ts` 가짜와 계약 시험을 먼저 둔다. 예시는 [examples/common/mock-pairing.md](examples/common/mock-pairing.md).

## 2. 사용 금지 기능(원칙 1)

아래 기능은 쓰지 않는다. 꼭 써야 하면 **그 줄 위에 예외 표기**(5절)를 단다. 표기가 없는 사용은 리뷰에서 지적 대상이다.

| 도구 | 금지 기능 | 대신 쓸 것 |
|---|---|---|
| 공통 | `test.skip`·`it.skip`·`test.todo`를 커밋에 남기기, `.only` | 지우거나, 조건부 건너뛰기는 까닭과 기한을 단 예외 표기 |
| 공통 | `as unknown as`·`as any`·`@ts-ignore`·`@ts-expect-error`로 가짜 끼우기 | 짝 가짜(`implements`·`satisfies`) |
| 공통 | `toBeDefined()`·`toBeTruthy()`·`not.toBeNull()`만으로 끝내는 단언 | 정확한 값·모양 단언(`toEqual`, `toStrictEqual`) |
| 공통 | `if`·`try/catch` 안에서만 도는 단언 | `expect(...).rejects`, `expect(() => ...).toThrow(...)` |
| Vitest | 타입 인자 없는 `vi.fn()`, `importOriginal<Record<string, unknown>>()` | `vi.fn<typeof f>()`, `vi.mock(import('./x.js'), ...)`, `importOriginal<typeof import('./x.js')>()` |
| Vitest | 모킹 금지 목록 경로의 `vi.mock`(통과 감시는 예외, mock-policy.md) | 진짜 모듈 + 짝 가짜 어댑터 |
| Vitest | 설정의 `retry`, `passWithNoTests: true`, `isolate: false`, `dangerouslyIgnoreUnhandledErrors`, 전역 `testTimeout` 인상, `setupFiles`의 전역 `vi.mock`, 모든 패키지 `environment: 'jsdom'` | 원인 고치기 |
| Vitest | 단위 시험(`test/`)의 `setTimeout` 고정 대기, `Date.now()` 차이로 시간 단언 | 가짜 시계, 주입한 `sleep`·`now` |
| Vitest | 단위 시험에서 실제 포트 열기(`createServer().listen`), `node:child_process` | 메모리 전송 또는 `test-int/`로 옮기기 |
| Playwright | `page.waitForTimeout()`, `waitUntil: 'networkidle'` | `expect(locator)` 조건 단언, `expect.poll`, `waitForResponse`, `page.clock` |
| Playwright | `force: true`, `page.pause()`, `ElementHandle`·`page.$` | 사용자가 할 수 있는 동작, 로케이터 |
| Playwright | 엄격 모드 위반을 `.first()`·`.nth()`로 덮기 | 역할·이름으로 좁힌 로케이터, `filter({ hasText })` |
| Playwright | 우리 서버 API를 `page.route`로 가짜 응답 내기(그 흐름의 유일한 시험일 때) | 실제 서버 연결(정본 §8.6 4의 4). 가짜 API 시험은 덧붙이는 것만 |
| Playwright | 설정의 `trace: 'on'` 상시, 전역 `retries` 2회 이상, `workers: 1`로 불안정 덮기 | `trace: 'retain-on-failure'`, 원인 고치기 |
| k6 | `Math.random()` 직접 사용 | 시드를 받는 난수(`randomSeed(__ENV.SEED)`) |
| k6 | `constant-vus`·`ramping-vus`로 도착률 흉내, `rps` 옵션 | `constant-arrival-rate`·`ramping-arrival-rate` |
| k6 | `check()`를 합격 기준으로 믿기, `>=0` 기준선을 게이트로 믿기 | `checks: ['rate>…']` 기준선과 게이트 표기(5절) |
| k6 | `--http-debug`, 토큰·헤더 `console.log` | 비밀 없는 요약 로그 |

## 3. 작업 순서

1. **무엇을 시험하나 정한다.** 계획 파일의 시험 목록과 정본의 판정 기준(시험 ID와 ①②③)을 읽는다. 단언 값은 **정본에서** 가져온다. 코드의 상수를 가져오지 않는다. 위험 등급(A 돈·좌석·순번 / B / C)을 확인한다.
2. **층과 도구를 고른다.**

   | 확인할 것 | 층 | 도구 |
   |---|---|---|
   | 계산·상태 전이·권한 판정(도메인 공개 함수) | 단위 `test/` | Vitest |
   | 저장소·Lua·메시지·서비스 사이 연결 | 통합 `test-int/` | Vitest(실제 Postgres·Valkey·Kafka) |
   | 화면 흐름·화면에서 실제 서버까지 | 화면 검사 | Playwright(`tools/web-checks/`) |
   | 처리량·지연·병목 | 부하 | k6(`loadtest/scenarios/`) |
   | 앱 안의 스크립트·도구 | 단위 | `node --test`(Vitest 지침을 그대로 따른다) |

   입력 검증·오류 코드 같은 규칙을 Playwright로 시험하지 않는다. 가장 낮은 층에서 재현한다.
3. **가짜를 쓸지 정한다.** 하나라도 쓰면 [mock-policy.md](mock-policy.md)의 판단 순서를 따른다.
4. **쓴다.** 아래 4절 색인에서 그 도구의 줄을 훑는다. 하려는 코드가 '하지 말 것'에 닿으면 **그때** 예시 파일을 열어 나쁜 예·좋은 예를 본다. 예시 파일을 미리 다 읽지 않는다.
5. **실패를 본다.** 구현 전 트리나 틀린 구현에서 새 시험이 실패하는 것을 보고 계획 파일 '실패 확인' 절에 적는다(ADR-0281). 실패를 본 적 없는 시험은 완료 근거가 아니다.
6. **6절 점검표로 스스로 본다.** 걸리는 줄이 있으면 고치거나 예외 표기를 단다.

## 4. 안티패턴 색인

ID 머리: `TA-C` 공통, `TA-V` Vitest, `TA-P` Playwright, `TA-K` k6. '심각'은 거짓 통과로 이어지는 것, '주의'는 불안정·유지비 문제다.

### 공통

| ID | 하지 말 것 | 대신 | 정도 | 예시 |
|---|---|---|---|---|
| TA-C01 | 단언이 없거나 `toBeDefined`·'성공했다'만 보는 단언 | 정확한 값·남은 시간·합계·목록까지 단언 | 심각 | [assertions](examples/common/assertions.md) |
| TA-C02 | 구현 코드를 옮긴 기대값, 코드 상수를 가져온 기대값 | 정본의 값을 적고, 시험 값은 상수와 다르게 고른다 | 심각 | [assertions](examples/common/assertions.md) |
| TA-C03 | `if`·`try/catch` 안의 단언, 삼켜진 거부 | `rejects`·`toThrow`, `expect.assertions(n)` | 심각 | [assertions](examples/common/assertions.md) |
| TA-C04 | 프레임워크 자체·getter·단순 위임을 시험하기 | "이 시험이 실패하려면 어떤 버그가 있어야 하나"에 답이 있는 시험만 | 주의 | [assertions](examples/common/assertions.md) |
| TA-C05 | 0개 실행이 통과로 끝나기, 영구 skip | 최소 실행 수 단언, skip 지우기 | 심각 | [silent-pass](examples/common/silent-pass.md) |
| TA-C06 | 재시도·시간 한도 인상으로 불안정 덮기 | 원인(공유 상태·고정 대기) 고치기 | 심각 | [silent-pass](examples/common/silent-pass.md) |
| TA-C07 | 타입 탈출(`as unknown as`, `as any`, 타입 없는 `vi.fn`)로 가짜 끼우기 | `implements`·`satisfies`·`vi.fn<typeof f>()` | 심각 | [type-escape](examples/common/type-escape.md) |
| TA-C08 | 모킹 금지 목록의 업무 로직을 가짜로 바꾸기 | 진짜 로직 + 경계만 짝 가짜 | 심각 | [mock-pairing](examples/common/mock-pairing.md) |
| TA-C09 | 진짜와 짝이 없는 손수 만든 가짜(부분 객체) | 포트를 구현한 `memory-*` 가짜 + 계약 시험 | 심각 | [mock-pairing](examples/common/mock-pairing.md) |
| TA-C10 | 가짜가 준 답을 그대로 단언하기 | 진짜 로직이 그 답으로 만든 결과를 단언 | 심각 | [mock-pairing](examples/common/mock-pairing.md) |

### Vitest

| ID | 하지 말 것 | 대신 | 정도 | 예시 |
|---|---|---|---|---|
| TA-V01 | 파일 스코프 가변 상태 공유, `beforeAll` 픽스처를 시험이 바꾸기, 실행 순서 의존 | 시험마다 `beforeEach`로 새로 만들기, 만드는 함수(`harness()`) | 주의 | [isolation](examples/vitest/isolation.md) |
| TA-V02 | `process.env`·전역 객체를 바꾸고 되돌리지 않기 | `vi.stubEnv`·`vi.stubGlobal` + `unstubAll*` | 주의 | [isolation](examples/vitest/isolation.md) |
| TA-V03 | 실제 시계·난수·로케일에 기대기 | 주입한 `now`·`random`, 가짜 시계, 로케일 고정 | 주의 | [isolation](examples/vitest/isolation.md) |
| TA-V04 | `setTimeout` 고정 대기, 벽시계 차이로 시간 단언 | `vi.advanceTimersByTimeAsync`, 주입한 `sleep` 기록 | 주의 | [async](examples/vitest/async.md) |
| TA-V05 | `await` 빠진 비동기 호출(떠 있는 Promise) | 모든 비동기 호출과 `expect(...).resolves/rejects`에 `await` | 심각 | [async](examples/vitest/async.md) |
| TA-V06 | 가짜 시계를 켜고 되돌리지 않기, `toFake` 범위 너무 넓게 | `afterEach(vi.useRealTimers)`, `toFake` 좁히기 | 주의 | [async](examples/vitest/async.md) |
| TA-V07 | 처리 안 된 거부 무시, 열린 핸들(서버·타이머) 남기기 | `afterEach`에서 닫기, 거부는 단언 | 주의 | [async](examples/vitest/async.md) |
| TA-V08 | 단위 시험이 실제 포트·자식 프로세스·빌드 도구를 띄우기 | 메모리 전송·주입, 아니면 `test-int/`로 | 주의 | [boundary](examples/vitest/boundary.md) |
| TA-V09 | 통합 시험이 공유 DB에 고정 키를 쓰고 정리하지 않기 | 실행마다 고유 이름공간(`runId`), 정리 | 주의 | [boundary](examples/vitest/boundary.md) |
| TA-V10 | 협력자를 모두 `vi.mock`, 호이스팅·`vi.doMock` 오해 | 경계만 가짜, `vi.hoisted`, 타입 있는 팩토리 | 심각 | [mocking](examples/vitest/mocking.md) |
| TA-V11 | 내부 호출 순서·횟수 단언(`invocationCallOrder`) | 바깥에서 보이는 결과 단언 | 주의 | [mocking](examples/vitest/mocking.md) |
| TA-V12 | ESM 모듈 export에 `vi.spyOn` | 주입, 또는 `vi.mock`의 통과 감시 | 주의 | [mocking](examples/vitest/mocking.md) |
| TA-V13 | 거대 스냅샷, 습관적 `-u`, 비결정 값이 든 스냅샷, 의미 단언 대신 스냅샷 | 필요한 칸만 단언, 작은 인라인 스냅샷 | 심각 | [snapshot](examples/vitest/snapshot.md) |
| TA-V14 | 설정으로 초록불의 뜻 바꾸기(`retry`, `passWithNoTests`, `isolate:false`, 전역 시간 한도 인상 등) | 원인 고치기, 패키지 설정은 건드리지 않기 | 심각 | [config](examples/vitest/config.md) |
| TA-V15 | 통합 시험(`test:integration`)을 만들고 CI 잡에 잇지 않기 | `ci-node.yml` 통합 잡에 그 패키지가 있는지 확인 | 심각 | [config](examples/vitest/config.md) |

### Playwright

| ID | 하지 말 것 | 대신 | 정도 | 예시 |
|---|---|---|---|---|
| TA-P01 | DOM 구조 CSS·XPath, `nth()`·`first()`·`last()`, `getByTitle` | `getByRole(이름)`, `getByLabel`, `filter({ hasText })`, `data-testid` | 주의 | [locators](examples/playwright/locators.md) |
| TA-P02 | CSS 클래스·`window.__*` 내부 상태를 단언 | 사용자가 보는 글·역할·상태(`toHaveText`, `toBeDisabled`) | 주의 | [locators](examples/playwright/locators.md) |
| TA-P03 | `waitForTimeout` 고정 대기, `networkidle` | 조건 단언, `expect.poll`, `waitForResponse` | 심각 | [waiting](examples/playwright/waiting.md) |
| TA-P04 | `isVisible()` + `toBe(true)` 같은 수동 단언, 자체 폴링 루프 | 다시 확인하는 단언(`await expect(loc).toBeVisible()`) | 주의 | [waiting](examples/playwright/waiting.md) |
| TA-P05 | 실제 시간을 1초 안처럼 좁게 단언, 시간 흐름을 고정 대기로 만들기 | `page.clock`으로 시간 진행 | 주의 | [waiting](examples/playwright/waiting.md) |
| TA-P06 | `force: true`, `await` 누락, `page.pause()` | 사용자가 할 수 있는 동작만, 모든 동작에 `await` | 심각 | [waiting](examples/playwright/waiting.md) |
| TA-P07 | 모듈 변수로 `page`·`context` 공유, `serial` 남용, 순서 의존 | 시험마다 픽스처의 `page` | 주의 | [isolation](examples/playwright/isolation.md) |
| TA-P08 | 매 시험 UI 로그인, 모든 워커가 같은 계정·같은 좌석 | `storageState` 준비 프로젝트, 워커별 계정·데이터 | 주의 | [isolation](examples/playwright/isolation.md) |
| TA-P09 | 규칙(입력 검증·오류 코드)을 E2E로, 준비를 UI로, 외부 결제사 실제 호출 | 규칙은 단위·통합, 준비는 API·시드, 결제는 시뮬레이터 | 주의 | [scope](examples/playwright/scope.md) |
| TA-P10 | 우리 API를 `page.route`로 가짜 응답만 내고 끝내기 | 실제 서버 연결 시험을 둔다 | 심각 | [scope](examples/playwright/scope.md) |
| TA-P11 | 시험 제목 `grep`으로 프로젝트를 나눠 0개 실행이 통과 | 파일로 나누기(`testMatch`), 0개 가드 | 심각 | [diagnostics](examples/playwright/diagnostics.md) |
| TA-P12 | `trace` 끄거나 상시 켜기, `retries`로 불안정 덮기, 엔진별 영구 `skip` | `retain-on-failure`, 원인 고치기, skip에 까닭·기한 | 주의 | [diagnostics](examples/playwright/diagnostics.md) |
| TA-P13 | 다른 OS 기준 이미지, 동적 값 촬영, `maxDiffPixels` 크게, 전체 페이지, 리뷰 없는 `--update-snapshots` | 고정 컨테이너, `mask`·`page.clock`, 부품 단위 촬영 | 주의 | [visual](examples/playwright/visual.md) |
| TA-P14 | axe 자동 검사만 믿기, `disableRules` 남발, 위반 배열 통째 스냅샷 | WCAG 태그 지정, 예외에 까닭, 키보드는 따로 시험 | 주의 | [a11y-perf](examples/playwright/a11y-perf.md) |
| TA-P15 | 성능 점수 1회 측정, 측정 잡에 trace 켜기 | 여러 번 재서 중앙값, 이전 기준과 비교 | 주의 | [a11y-perf](examples/playwright/a11y-perf.md) |
| TA-P16 | 모든 시험 × 모든 브라우저, `workers: 1`·시간 한도 인상으로 덮기 | 대표 조합만 3엔진, 고유 데이터로 병렬 | 주의 | [parallel](examples/playwright/parallel.md) |

### k6

| ID | 하지 말 것 | 대신 | 정도 | 예시 |
|---|---|---|---|---|
| TA-K01 | 닫힌 모델(`constant-vus`)로 도착률 흉내, `rps`, "VU 수 = 동시 접속자"로 읽기 | 도착률 실행기(`*-arrival-rate`) | 심각 | [load-model](examples/k6/load-model.md) |
| TA-K02 | `init`에서 무거운 준비, VU끼리 상태를 나눈다고 가정, `setup()` 반환값을 공유로 오해 | `SharedArray`, `exec.vu.idInTest`로 몫 나누기 | 주의 | [vu-model](examples/k6/vu-model.md) |
| TA-K03 | `Math.random()` 시드 없이 사용 | `randomSeed(Number(__ENV.SEED))`, 결과에 시드 기록 | 주의 | [vu-model](examples/k6/vu-model.md) |
| TA-K04 | 재시도·준비 대기에 `sleep` 남발 | 의도한 대기(홀드 유지)만 `sleep`, 재시도는 횟수·까닭 기록 | 주의 | [vu-model](examples/k6/vu-model.md) |
| TA-K05 | 기준선(threshold) 없음, `>=0` 기준선이나 `check()`를 합격 기준으로 믿기, 끝 코드 99가 무시되는 줄 모르기 | 게이트·측정 표기, `checks` 기준선 | 심각 | [verdict](examples/k6/verdict.md) |
| TA-K06 | p99 표본 부족, 평균·최댓값만, 다른 요청을 한 지표로 뭉치기, 같은 키 중복 | 표본 수 확인, p95·p99, 경로별 태그 | 주의 | [verdict](examples/k6/verdict.md) |
| TA-K07 | `dropped_iterations` 무시, `preAllocatedVUs` 부족, 발생기 포화 무시 | `count==0` 확인, 무효 판정 | 심각 | [generator](examples/k6/generator.md) |
| TA-K08 | 비밀을 코드·로그·결과물에, 모두 같은 사용자·좌석, 실행 사이 데이터 오염 | `__ENV` 최소 주입, 사용자 몫 나누기, `run_id` 이름공간 | 심각 | [data-secrets](examples/k6/data-secrets.md) |
| TA-K09 | 클라이언트 지표만으로 병목 단정, 재는 범위가 다른 지표 비교 | 서버 지표와 함께, 같은 경계끼리 | 주의 | [metrics](examples/k6/metrics.md) |
| TA-K10 | 예열 없이 측정, 자동 확장 무시, 1회로 결론, 날짜 다른 실행의 절대값 비교 | 예열 분리, 3회 중앙값, 같은 날 A/A 상대 비교 | 주의 | [metrics](examples/k6/metrics.md) |

## 5. 예외 표기

금지 기능을 꼭 써야 하면 그 줄 바로 위에 아래 꼴의 주석을 단다. `<까닭>`은 왜 다른 방법이 안 되는지, `<ID>`는 묶음·결함·이슈 ID다. **지금은 이 표기를 자동으로 검사하는 도구가 없다.** 리뷰 담당이 이 절로 본다.

| 표기 | 쓰는 곳 |
|---|---|
| `// fixed-wait: <까닭> <ID>` | Playwright·Vitest의 고정 대기(애니메이션 끝처럼 조건이 없는 경우) |
| `// real-time: <까닭> <ID>` | 단위 시험에서 실제 시계·실제 포트가 꼭 필요할 때 |
| `// mock-exception: <까닭> <ID>` | 모킹 금지 목록 경로를 가짜로 바꿀 때(mock-policy.md 4절) |
| `// type-escape: <까닭> <ID>` | `as unknown as` 등 타입 탈출이 꼭 필요할 때 |
| `// skip-until: <날짜> <까닭> <ID>` | 조건부 건너뛰기(엔진 미지원 등). 날짜가 지나면 지우거나 다시 정한다 |
| `// metric-only` / `// gate` | k6 기준선이 기록용인지 합격 판정인지(verdict 예시 참고) |

## 6. 제출 전 점검표

시험 커밋 전에 하나씩 본다. 하나라도 "아니요"면 고치거나 예외 표기를 단다.

- [ ] 모든 시험에 정본 값을 쓴 **정확한** 단언이 있다(TA-C01·C02).
- [ ] 시험 이름에 시험 ID와 세부 번호가 있다(정본 §8.6 7).
- [ ] 구현 전 트리나 틀린 구현에서 **실패를 봤다**(ADR-0281).
- [ ] 가짜를 쓴다면 mock-policy.md의 허용 목록에 있고, 짝 조건 셋을 지킨다(TA-C08~C10).
- [ ] `as unknown as`·`as any`·타입 없는 `vi.fn()`이 없다(TA-C07).
- [ ] 고정 대기·`networkidle`·벽시계 단언이 없다(TA-V04·P03·P05).
- [ ] `await`이 빠진 비동기 호출이 없다(TA-V05·P06).
- [ ] 0개 실행·영구 skip·재시도로 통과하는 길이 없다(TA-C05·C06·P11).
- [ ] 단위 시험이 실제 포트·자식 프로세스를 띄우지 않는다(TA-V08).
- [ ] 새 통합 시험이 CI 잡에서 실제로 돈다(TA-V15).
- [ ] (k6) 기준선마다 `metric-only`·`gate` 표기가 있고 시드를 받는다(TA-K03·K05).
- [ ] 정본 §8.6 '자주 놓친 결함' 목록을 한 번 훑었다.

## 7. 깨지 말아야 할 이 저장소의 좋은 관행

새 시험이 아래를 깨면 안 된다. 좋은 예로 그대로 따른다.

- Vitest: 모든 설정이 `testReport()`를 쓴다, `passWithNoTests: false`, 단위(`test/`)·통합(`test-int/`)·시뮬(`test-sim/`) 폴더 분리, Docker가 없으면 건너뛰지 않고 실패.
- 가짜 시계 짝: `services/core-svc/test/seatmap-pool-cpu.test.ts`의 `beforeEach(vi.useFakeTimers)` + `afterEach(vi.useRealTimers)`, `services/payment-svc/test/pg-channel-sync.test.ts`의 `toFake` 범위 좁히기.
- 주입한 대기: `packages/platform/test/keyed-consumer.test.ts`의 `sleep`을 주입해 기록만 하는 `harness()`.
- 짝 가짜 어댑터: `services/*/src/modules/*/adapters/memory-*.ts`가 포트를 `implements`한다.
- Playwright: 고정 컨테이너 이미지, 모든 설정 `forbidOnly`, `getByRole` 중심, 매 시험 UI 로그인 없음, 시각 회귀의 Linux 가드, Storybook 이야기 0개 가드.
- k6: 도착률 실행기, 예열(`phase:warm`)과 본구간 분리, 발생기 포화 무효 판정, 같은 날 A/A 상대 비교, 원본 표본과 집계를 함께 남기기.
