# 작업 계획: FIX-ci-unit-import — 단위 시험의 파일 불러오기를 줄이고 런북 개수를 바로잡는다

- **묶음**: FIX-ci-unit-import(B등급 CI 고침, INF-010). 소유자 결정 2026-12-12 "네"(loadtest 고치기 → 단위 시험 불러오기 줄이기), "네, 그렇게 진행"(구매·결제는 전부 격리, 일곱은 위험한 파일만, 매주 전부 격리). 정본은 [ADR-0454](../../adr/0454-share-module-loads-between-safe-unit-tests.md)다.
- **바탕**: 가지 `fix/loadtest-runbook-count-2026-12-12`, 기준 `origin/develop` `a0922426a`.
- **말 풀이**: **격리**는 Vitest(단위 시험 실행기)가 시험 파일마다 새 작업 프로세스를 띄워 모듈을 처음부터 다시 불러오는 것이다. 파일끼리 상태가 섞이지 않는 대신, 같은 라이브러리를 수백 번 불러온다. **모듈 바꿔치기**(`vi.mock`)는 시험이 모듈을 가짜로 갈아 끼우는 것이다.

## 1. 문제와 잰 값

### 가. 단위 시험

- 공용 패키지가 바뀌어 캐시 없이 전체를 도는 실행(48762362265)에서 타입 검사·단위 시험·빌드 단계가 25분이었다. 시간의 대부분은 불러오기다: core-svc 1,167초(불러오기 77%), ops-svc 1,139초(55%), purchase-svc 1,008초(90%), payment-svc 798초(86%).
- `@peaket/platform` 하나를 불러오는 데 이 PC에서 6.8초가 든다. 그것을 시험 파일마다 되풀이한다.
- 격리를 모두 끄면 크게 줄지만 `vi.mock` 등을 쓰는 파일 일부가 깨진다. 그 파일만 격리하고 파일 차례를 두세 번 섞어 돌린 시제품의 결과(작업자 4, 이 PC):

| 서비스 | 격리한 파일 / 전체 | 시제품 시간 | 결과 |
| --- | --- | --- | --- |
| core-svc | 32 / 238 | 146~150초 | 1,608개 통과 × 3 |
| ops-svc | 37 / 267 | 189~193초 | 2,177개 통과 × 2 |
| purchase-svc | 7 / 198 | 33~40초 | 4,811개 통과 × 3 |
| payment-svc | 8 / 104 | 36~38초 | 3,752개 통과 × 3 |
| identity-svc | 3 / 80 | 23~35초 | 858개 통과 × 3 |
| queue-svc | 0 / 59 | 19~26초 | 768개 통과 × 3 |
| ticket-svc | 1 / 72 | 13~16초 | 613개 통과 × 3 |
| admission-ctrl | 1 / 29 | 12~13초(지금 78초) | 453개 통과 × 3 |
| trust-svc | 1 / 24 | 10~16초 | 250개 통과 × 3 |

### 나. 런북 개수

- `docs/runbooks/README.md` 제목이 '런북 42종', 16줄이 '42종 목록'인데 파일은 RB-01~RB-43이다(RB-43은 F-01-11-pipeline이 더함). `loadtest`의 F0812-1 ③·F0813-1 ③이 이 어긋남을 옳게 잡아 `loadtest-check`가 실패한다.
- 런북이나 `docs/infra.md` §10을 바꿔도 그 시험이 도는 범위(`loadtest`)가 켜지지 않아 바로 드러나지 않았다.

## 2. 목표와 비목표

1. 일곱 서비스(core·ops·identity·ticket·queue·trust·admission-ctrl)의 단위 시험이 **위험한 파일만 격리**하고 나머지는 작업자를 함께 쓴다. 도는 시험의 수는 그대로다.
2. 런북 개수 글을 43으로 맞추고, 런북·`docs/infra.md`가 바뀌면 `loadtest` 범위가 켜진다.

비목표: 시험 내용 바꾸기, 통합 시험(`test-int`)의 격리, `purchase-svc`·`payment-svc`(돈·좌석이라 지금대로 모두 격리, 설정을 바꾸지 않는다), `packages/platform`(전역 OpenTelemetry 상태를 쓰는 시험이 많아 지금대로 모두 격리), 나머지 작은 서비스, 시험 상한·재시도.

## 3. 고침

### 3.1 `packages/config/vitest/isolation.mjs`

- `needsIsolation(file)`: 시험 파일과 그것이 상대 경로로 가져오는 **같은 서비스 `test/` 아래의 도움 파일**까지 따라가, 아래 가운데 하나라도 있으면 `true`다.
  - `vi.mock`·`doMock`·`unmock`·`doUnmock`·`resetModules`·`stubGlobal`·`stubEnv`·`useFakeTimers`
  - `process.env`에 쓰기(대입, `delete`, `Object.assign`)
  - `globalThis`에 대입, `setGlobal…(`(OpenTelemetry 전역 등록), `registerInstrumentations`, `startTelemetry(`(공용 패키지 안에서 전역 추적을 켠다), `@prometheus-io/client`·`prom-client` 가져오기(전역 지표 등록소)
  - 전역 기능 가로채기: `vi.spyOn`의 첫 인자가 `globalThis`·`global`·`process`·`process.stdout`·`process.stderr`·`console`, 그리고 `process.stdout`·`process.stderr`의 함수에 직접 대입
- `withIsolation(config, { root })`: Vitest 설정 객체를 받아 프로젝트 둘(`shared`: `isolate: false`, `isolated`: `isolate: true`)로 나눈 설정을 돌려준다. `include`·`exclude`·별칭·시간 한도는 두 프로젝트가 물려받고, 보고서와 `passWithNoTests`는 맨 위에 남는다. 두 목록은 합치면 원래 파일 전부이고 겹치지 않는다. 한쪽이 비면 그 프로젝트를 만들지 않는다.
- 환경 변수 `PEAKET_TEST_ISOLATE=all`이면 모두 격리한다(함께 돌 때만 깨지는 시험의 원인을 가릴 때 쓴다).
- 파일 하나만 돌리는 지금 명령(`pnpm --filter @peaket/queue-svc test test/admission-jwks.test.ts`)이 그대로 돈다.

### 3.2 서비스 일곱의 `vitest.config.mjs`

`export default withIsolation(defineConfig({ … }), { root })` 꼴로 감싼다. 다른 값은 바꾸지 않는다.

### 3.3 런북과 범위

- `docs/runbooks/README.md`의 두 곳을 43으로 고친다.
- `tools/ci/changes.mjs`: `docs/runbooks/`와 `docs/infra.md`가 `loadtest` 범위를 켠다.

### 3.4 캐시와 주간 실행

- `turbo.json`의 `test` 작업: `env`에 `PEAKET_TEST_ISOLATE`, `inputs`에 `$TURBO_ROOT$/packages/config/vitest/**`를 더한다. 없으면 변수나 `isolation.mjs`가 바뀌어도 옛 캐시 결과로 통과한다.
- 새 워크플로 `.github/workflows/unit-isolated-weekly.yml`: 매주 일요일 03:00 KST(토요일 18:00 UTC) [가정] 예약과 수동 실행. 전체 설치 뒤 일곱 서비스의 단위 시험을 `PEAKET_TEST_ISOLATE=all`로, Turborepo 캐시를 쓰지 않고(`--force`) 돈다. 예약 실행이 실패하면 `dast-nightly.yml`과 같은 꼴로 SEV3 이슈를 연다. 상한은 60분이다.

### 3.5 정본

`docs/devops.md` §3.1 `ci-node.yml` 행에 선택 격리 한 문장과 `PEAKET_TEST_ISOLATE`를 적고, 표에 주간 워크플로 행을 더한다. `docs/00-summary.md`의 '런북 42종'(§ 문서 표)도 43으로 맞춘다. FIX-ci-split이 첫 실행에서 잰 시간(전체 19.5분, kind 네 잡 11.3~18.8분, 통합 무리 9.4~11.7분, reflow 7.5~10.8분)을 그 계획 파일 '## 첫 실행 결과' 절로 더한다.

## 4. 시험 계획

| ID | 무엇을 보나 | 파일 |
| --- | --- | --- |
| CIU ① | `needsIsolation`이 §3.1의 꼴마다 참, 읽기만 하는 파일은 거짓이다. 도움 파일에 있는 꼴도 따라가며, 서로 가져오는 파일에서 끝없이 돌지 않는다 | 새 `packages/config/vitest/isolation.test.mjs` |
| CIU ② | `withIsolation`이 모든 시험 파일을 빠짐도 겹침도 없이 나누고, `exclude`(core-svc의 migration 시험)와 설정을 지키며, `PEAKET_TEST_ISOLATE=all`이면 모두 격리한다 | 같은 파일 |
| CIU ③ | (`tools/ci/unit-isolation.test.mjs`) 작은 임시 시험 묶음을 실제 Vitest로 돌려, 함께 도는 파일은 모듈을 한 번만 불러오고 `vi.mock` 파일은 서로 영향을 주지 않으며, 실패한 시험이 종료 코드 1로 나오고 JSON 보고서 하나에 모두 든다 | 같은 파일 |
| CIU ④ | 일곱 서비스의 설정이 실제로 나뉜 프로젝트를 쓰고 나누기 전과 같은 파일 목록을 돈다. purchase-svc·payment-svc·platform은 모든 파일이 격리된다. 저장소의 어떤 Vitest 설정도 `isolate: false`를 직접 쓰지 않는다 | `tools/ci/unit-isolation.test.mjs` |
| CIU ⑤ | `docs/runbooks/…`·`docs/infra.md` 변경이 `loadtest` 범위를 켠다 | `tools/ci/changes.test.mjs` |
| CIU ⑥ | 주간 워크플로가 일곱 서비스를 빠짐없이 `PEAKET_TEST_ISOLATE=all`로 캐시 없이 돌고, 예약 실패가 이슈를 열며, `turbo.json`의 `env`·`inputs`가 §3.4대로다 | `tools/ci/unit-isolation.test.mjs` |
| F0812-1 ③·F0813-1 ③ | 지금 빨강인 기존 시험이 문서 고침으로 초록이 된다(시험은 고치지 않는다) | `loadtest/test/` |

## 5. 확인과 위험

- 구현 담당은 일곱 서비스를 파일 차례를 섞어(`--sequence.shuffle.files`, 씨앗 셋) 돌려 시험 수가 지금과 같고 모두 통과하는지 적는다. `packages/platform`은 바뀌지 않는다.
- 위험: 함께 도는 파일이 모듈 안의 상태(캐시, 싱글턴)를 남기면 다른 파일이 우연히 통과하거나 깨질 수 있다. 깨짐은 섞어 돌리기로, 우연한 통과는 §3.1의 꼴 목록으로 막는다. 흔들림이 나오면 `PEAKET_TEST_ISOLATE=all`로 가르고 그 꼴을 목록에 더한다.
- 되돌릴 조건: 함께 돌아서 생긴 흔들림이 한 달에 세 번 [가정] 넘게 나오는 서비스는 감싸기를 푼다.

## 실패 확인

2026-12-12 20:43~20:46(이 PC), 바뀐 계획에 맞춰 고친 시험을 구현 전 트리에서 다시 잰 값이다(첫 판은 같은 날 14:25~14:30).

| 시험 | 파일 | 구현 전 결과와 까닭 |
| --- | --- | --- |
| CIU ① 넷·② 넷 | `packages/config/vitest/isolation.test.mjs` | 8개 모두 실패: `isolation.mjs가 없다` |
| CIU ③ 다섯 | `tools/ci/unit-isolation.test.mjs` | 5개 모두 실패: `isolation.mjs가 없다` |
| CIU ④ 서비스마다 하나, 일곱 | 같은 파일 | 7개 모두 실패: 파일 목록은 맞고 `작업자를 함께 쓰는 프로젝트(isolate: false)가 없다` |
| CIU ④ `withIsolation`을 쓰는 설정 목록 | 같은 파일 | 실패: 쓰는 설정이 하나도 없어 일곱과 다르다 |
| CIU ④ purchase·payment·platform 전부 격리 셋, `isolate: false` 금지 하나 | 같은 파일 | 4개 **통과**: 지금 상태를 지키는 시험이다. 아래 틀린 구현에서 실패하는 것을 봤다 |
| CIU ⑥ 주간 워크플로 다섯 | 같은 파일 | 5개 모두 실패: `unit-isolated-weekly.yml이 없다` |
| CIU ⑥ `turbo.json` 하나 | 같은 파일 | 실패: `env에 PEAKET_TEST_ISOLATE이 없다` |
| CIU ⑤ | `tools/ci/changes.test.mjs` | 실패: 런북 파일을 더한 변경이 `docs`만 켜고 `loadtest`가 빠진다 |
| F0812-1 ③·F0813-1 ③(기존) | `loadtest/test/` | 둘 다 실패: 정본 42종과 파일 43개(RB-43)가 다르다(첫 판에서 확인) |

- **③④⑥의 자리**: `tools/ci/`에 둔다. `packages/config`의 시험은 ci-web의 budgets 잡에서도 도는데 거기에는 서비스 의존성이 없어 실패한다. 또 Turborepo는 서비스 설정이 바뀐 것을 `packages/config`의 변경으로 보지 않아 옛 결과를 캐시에서 꺼낸다. `tools-check`는 전체 설치가 있고 서비스가 바뀌면(`js` 범위) 캐시 없이 돈다.
- **⑥이 보는 법**: 워크플로의 글자가 아니라 동작을 본다. 단계의 명령을 실제 bash로 돌리되 `pnpm`·`gh`는 받은 인자를 기록하는 대역으로 바꾸고, 기록한 명령이 어느 서비스의 시험을 도는지는 실제 Turborepo에 묻는다(`--dry`, 시험은 돌지 않는다). 그래서 한 명령에 `--filter` 일곱을 쓰든 잡 일곱으로 펼치든(matrix) 통과한다. 견줄 목록은 `withIsolation`을 쓰는 실제 설정에서 뽑는다. `turbo.json`도 변수에 따라 캐시 열쇠가 달라지고 격리 규칙 파일이 열쇠에 드는지까지 묻는다.
- **통과할 수 있는지**: 커밋하지 않은 일회용 구현(끝나고 되돌림)으로 ①~⑥이 모두 통과했다. 런북 `README.md`의 두 곳만 43으로 고치면 F0812-1·F0813-1 묶음 34개도 모두 통과한다(첫 판에서 확인).
- **틀린 구현 스물아홉을 모두 잡았다**(바뀐 시험 몫):
  - ① 넷: 전역 가로채기 규칙 없음, 모든 `vi.spyOn`을 격리, 이름만 비슷한 객체까지 격리, `console` 빠짐.
  - ④ 일곱: purchase·payment·platform의 격리 끄기, 통합 시험 설정·`report.mjs`·명령줄 값(`--no-isolate`)으로 끄기, 여덟째 서비스를 감싸기(주간 목록에 없어 ⑥도 실패).
  - ⑥ 열여덟: 서비스 하나 빠짐, purchase-svc 더함, `--force` 없음, 환경 변수 없음, `|| true`·`tee`·`continue-on-error`로 실패 삼키기, 수동 실패에도 이슈, `failure()`·`needs` 빠짐, 찾는 글과 제목이 다름, 권한 과다 둘, 예약 시각 다름, push에도 돎, `turbo.json`의 `env`·`inputs` 빠짐, 넣은 `inputs`를 뒤에서 다시 빼기.
- 첫 판은 ①~④에서 틀린 구현 열하나를 잡았다: 함께 돌 파일까지 격리, 모두 비격리, 맨 위 `include`를 남겨 두 번 돌기, 도움 파일을 따라가지 않기, `exclude` 잃기, 별칭 잃기, 파일 하나 빠뜨리기, `PEAKET_TEST_ISOLATE` 무시, `passWithNoTests` 잃기, 보고서 잃기, 서로 가져오는 파일에서 중간 답을 기억하기. 그 시험들은 ④의 대상 수 말고는 그대로다.
- **시험 리뷰 RV-01·02·03 반영**(2026-12-12 21:03~): CIU ①의 두 목록과 ④의 눈금(`DIRECT`)에 `startTelemetry(`, `process.stdout`·`process.stderr`의 `vi.spyOn`과 직접 대입(형을 바꾼 꼴까지), `@prometheus-io/client` 가져오기를 더했다. 부르기·견주기·자식 프로세스의 출력·이름만 비슷한 함수·글로만 있는 패키지 이름은 격리하지 않는 짝으로 본다. ④는 전역을 남기는 실제 파일 셋(identity-svc·trust-svc의 `test/outbound-trace.test.ts`, ops-svc의 `test/research-export-http.test.ts`)을 이름으로도 본다.
  - 구현 전 트리에서 까닭은 위 표와 같다: 두 파일의 31개 가운데 27개 실패, 지금 상태를 지키는 4개 통과.
  - 일회용 구현에서는 두 파일이 모두 통과했다. 틀린 구현 열셋은 모두 잡았다: 새 규칙을 하나씩 뺀 것 넷, 형을 바꾼 대입을 못 보는 것, `stderr`를 빠뜨린 것 둘, 너무 넓게 잡는 것 다섯, ④의 눈금을 끄고 규칙도 뺀 것(이름으로만 잡는다).
- **정하지 않은 것**: `@prometheus-io/client`에서 형(type)만 가져오는 글(`import type`)은 실행 때 사라지고, 일곱 서비스의 시험에 쓰는 곳이 없다. 그래서 시험이 어느 쪽도 요구하지 않는다.

## 리뷰

### 시험 리뷰

시험 커밋 `7722e2d63`·`8595c750c`을 봤다. 확인은 저장소 밖 임시 사본에 일회용 구현을 만들어 했고 끝나고 지웠다.

**지적**

- **RV-01 (높음) 전역 추적을 켜는 파일이 함께 돌아도 모든 시험이 통과한다.**
  - 근거: `services/identity-svc/test/outbound-trace.test.ts`와 `services/trust-svc/test/outbound-trace.test.ts`는 파일 맨 위에서 `startTelemetry(…)`를 부른다. 전역 등록은 공용 패키지 안에서 일어나 시험 글에는 `setGlobal…`도 `registerInstrumentations`도 없다. §3.1의 글자대로 만든 일회용 구현은 CIU ①~④·⑥을 모두 통과하면서 두 파일을 `shared`에 넣었다.
  - 실제로 샌다: 같은 작업자에서 바로 뒤에 돈 파일의 `fetch`에 `traceparent`가 실렸고 전역 추적 등록이 남았다(두 서비스 모두). 격리하면 둘 다 없다. `telemetry.shutdown()`은 이것을 되돌리지 않는다. 추적 머리가 있고 없음을 보는 시험이 파일 차례에 따라 통과하거나 깨질 수 있다. ADR-0454 결정 1의 '전역 추적 등록소'가 막으려던 바로 그 경우다.
  - 바라는 고침: CIU ①의 `RISKY`에 `startTelemetry({ … })` 꼴을 더하고, CIU ④의 `DIRECT`에도 더해 실제 두 파일이 격리되는지 본다. 이 꼴을 더한 일회용 규칙은 지금의 CIU ①② 65개를 그대로 통과했고, 격리 대상은 두 서비스에서 하나씩만 늘었다.
- **RV-02 (중간) `process.stdout`·`process.stderr` 가로채기를 격리하기로 한 감독 결정을 시험이 요구하지 않는다.**
  - 근거: `vi.spyOn(process.stdout, 'write')`를 쓰는 identity-svc 다섯(`admin-login-http`·`admin-passkey-http`·`admin-token-refresh`·`legal-access-log`·`session.grpc`)과 직접 대입하는 ops-svc 하나(`research-export-http.test.ts` 825줄)가 있다. `vi.spyOn`만 보는 규칙은 뒤의 것을 놓친다. Vitest는 파일 사이에 `vi.spyOn`은 되돌리지만 직접 대입은 되돌리지 않는다.
  - 바라는 고침: `RISKY`에 `vi.spyOn(process.stdout, 'write')`, `vi.spyOn(process.stderr, 'write')`, `(process.stdout as unknown as { … }).write = …`를, `READ_ONLY`에 부르기만 하는 `process.stdout.write('x')`를 더한다. `DIRECT`에도 두 꼴을 더한다. '실패 확인'의 '정하지 않은 것' 줄을 결정에 맞춘다.
- **RV-03 (중간) 전역 지표 등록소 규칙이 이 저장소가 쓰지 않는 패키지 이름을 본다.**
  - 근거: 저장소의 지표 라이브러리는 `@prometheus-io/client`다(`packages/platform/package.json`, `packages/platform/src/metrics.ts`). `prom-client`를 가져오는 시험은 일곱 서비스에 하나도 없어 규칙이 아무것도 잡지 못한다. 지금 해는 없다: 새 이름을 가져오는 시험은 identity-svc 둘(`kms-failover`·`merge-notice-contract`)뿐이고 전역 등록소가 아니라 새 `Registry`를 만든다.
  - 바라는 고침: `RISKY`에 `@prometheus-io/client` 가져오기(정적·동적)를 더한다. §3.1의 글은 감독이 같은 이름으로 고친다.
- **RV-04 (낮음) 주간 실행에서 한 서비스가 실패하면 나머지를 돌지 않아도 통과한다.**
  - 근거: Turborepo는 `--continue`가 없으면 첫 실패에서 멈춘다. 실패는 드러나지만 다른 서비스의 문제는 다음 주까지 가려진다.
  - 바라는 고침: 시험은 그대로 두어도 된다. 구현이 `--continue`를 붙인다(붙인 명령도 지금 시험을 통과한다).

**문제없다고 확인한 것**

- 빠짐·겹침·삼킨 실패: CIU ②③④가 실제 폴더 전체와 견주고, 실패가 종료 코드와 보고서에 나오는지 본다.
- 계획의 파일 수: ops-svc는 267개로 옳게 적혀 있다. 252라는 수는 계획과 ADR에 없다.
- 클래스 원형(`prototype`) 가로채기: `vi.spyOn(MemoryStore.prototype, …)`을 거짓으로 고정한 것은 옳다. Vitest 5.0.5는 함께 도는 파일 사이에도 `vi.restoreAllMocks()`와 `vi.resetConfig()`를 부른다. 되돌리지 않은 가로채기를 두고 돌려 봤고 다음 파일에 새지 않았다.
- 시간과 환경: 일회용 구현으로 `tools/ci/unit-isolation.test.mjs` 전체가 이 PC에서 20초였다(`CI`·`GITHUB_ACTIONS`를 켠 채, 23개 통과). tools-check의 15분 상한에 여유가 있다. 판정에 시간을 쓰지 않는다. Linux에서는 돌려 보지 못했다.
- 섞어 돌리기: identity·trust·ticket·queue·admission-ctrl을 작업자 하나, 씨앗 둘(11·22)로 돌려 858·250·613·768·453개가 모두 통과했다. core-svc·ops-svc는 돌리지 않았다.

**구현 담당 주의**

- 격리 대상에 더한다: `startTelemetry(`(RV-01의 두 파일), `process.stdout`·`process.stderr`의 `vi.spyOn`과 직접 대입(RV-02의 여섯 파일), `@prometheus-io/client` 가져오기(RV-03).
- `isolation.mjs`는 Node 기본 모듈만 가져온다. ci-web의 budgets 잡은 `vitest`가 없는 채로 `packages/config` 시험을 돈다.
- 글의 꼴로 잡히지 않는 모듈 안 상태가 있다. 지금 깨지는 시험은 찾지 못했으니 격리하지 말고, 흔들림이 나오면 먼저 의심한다.
  - ticket-svc `memory-ticket-store.ts`의 `memoryTicketRegistry`와 `memory-device-key-store.ts`의 `MemoryDeviceKeyStore.instances`: 파일을 넘어 쌓이고, 시험 여럿이 같은 티켓 ID를 쓴다. '없는 티켓' 시험(`device-keys.test.ts`)이 영향을 받을 수 있는 자리다.
  - `packages/api-client/src/orval-fetch.ts`의 `client`: ops-svc `cs-charged-closed-case`·`cs-inbox-screen-link`가 `setOrvalClient`로 바꾸고 되돌리지 않는다.
- core-svc와 ops-svc는 §5대로 씨앗 셋으로 섞어 돌리고, 작업자 하나로도 한 번 돌린다(모든 파일이 한 프로세스에 모여 새는 것이 가장 잘 드러난다).

판정: 높음 1건(RV-01)으로 **고침 필요**.

**고친 시험을 다시 봤다**(2026-12-12, 시험 커밋 `26c2d3153`). 범위는 `a59076f4d` 뒤에 바뀐 부분이다. 시험 담당의 일회용 구현을 보지 않고 §3.1만으로 따로 만든 구현을 저장소 밖 임시 사본에서 돌렸고, 끝나고 지웠다. CIU ①② 83개(작은 시험까지 센 수)와 ③④ 17개가 모두 통과했다. ⑥은 바뀌지 않아 다시 돌리지 않았다.

- **RV-01 닫힘.** CIU ①이 `startTelemetry(` 꼴 둘을 요구하고, ④는 눈금과 파일 이름으로 두 번 본다. 이 규칙만 뺀 구현은 ①과 ④의 identity-svc·trust-svc에서 실패했다. 이제 두 `outbound-trace.test.ts`가 `shared`에 들면 통과할 수 없다.
- **RV-02 닫힘.** `vi.spyOn` 규칙을 뺀 구현은 ①과 ④의 identity-svc에서, 직접 대입 규칙을 뺀 구현은 ①과 ④의 ops-svc에서 실패했다. 형을 바꾼 대입만 못 보는 구현과 `stderr`만 빠뜨린 구현도 잡는다. '정하지 않은 것' 줄도 결정에 맞게 바뀌었다.
- **RV-03 닫힘.** `@prometheus-io/client`를 빠뜨린 구현은 ①의 가져오기 꼴 넷과 ④의 identity-svc에서 실패했다. §3.1의 글도 같은 이름이다.
- **RV-04 열림(낮음, 시험을 고정하는 데 걸리지 않는다).** 시험이 아니라 구현이 주간 명령에 `--continue`를 붙여 닫는다.

**새 단언이 옳은 구현을 막는가**: 막는 것을 찾지 못했다. 주석을 떼고 보는 구현과 `import type`을 격리하지 않는 구현도 ①②④를 모두 통과했다. 너무 넓은 규칙 넷(이름만 나와도 격리, 패키지 이름이 글로만 있어도 격리, `process.stdout`에 쓰기만 해도 격리, 견주기까지 격리)은 ①의 `READ_ONLY`가 모두 잡는다. 새 지적은 없다.

**구현 담당이 더 알 것**

- 따로 만든 구현에서 격리한 파일 / 전체는 core-svc 33/238, ops-svc 39/267, identity-svc 11/80, ticket-svc 1/72, queue-svc 0/59, trust-svc 2/24, admission-ctrl 1/29다. §1의 표는 규칙을 더하기 전 시제품의 값이라 이보다 작다. 크게 다르면 규칙이 너무 넓거나 좁은 것이다.
- `vi.spyOn(process.stdout as any, 'write')`처럼 형을 바꾼 첫 인자는 `globalThis`로만 시험한다. 지금 저장소에는 쓰는 곳이 없지만 같은 식으로 함께 잡는다.
- `KNOWN_LEAKS`의 파일을 옮기거나 지우면 ④가 '격리되지 않았다'며 실패한다. 그때는 시험의 이름 목록을 고친다.

판정: **시험을 고정한다**.

## 구현 결과

§3을 그대로 구현했다. 시험 파일은 고치지 않았고, 주간 명령에 `--continue`를 붙여 RV-04를 닫았다.

서비스마다 파일 차례를 섞어 세 번(작업자 4, 씨앗 1·2·3), 작업자 하나로 한 번 돌렸다. 네 번 모두 실패가 없었고 시험 수는 나누기 전과 같다. 이 PC에서 2026-12-12에 잰 값이다.

| 서비스 | 격리한 파일 / 전체 | 통과한 시험 | 작업자 4(씨앗 1·2·3) | 작업자 1 |
| --- | --- | --- | --- | --- |
| core-svc | 33 / 238 | 1,608 | 158·149·144초 | 222초 |
| ops-svc | 39 / 267 | 2,177 | 191·185·179초 | 328초 |
| identity-svc | 11 / 80 | 858 | 44·42·41초 | 57초 |
| ticket-svc | 1 / 72 | 613 | 15·12·12초 | 14초 |
| queue-svc | 0 / 59 | 768 | 25·19·18초 | 25초 |
| trust-svc | 2 / 24 | 250 | 13·11·12초 | 15초 |
| admission-ctrl | 1 / 29 | 453 | 15·10·11초 | 10초 |

| 확인 | 결과 |
| --- | --- |
| `PEAKET_TEST_ISOLATE=all`(작업자 4) | queue-svc 59개, trust-svc 24개 파일이 모두 `isolated` 프로젝트 하나에 든다. 시험 768개·250개 통과, 87초·28초 |
| 파일 하나만 돌리기(`pnpm --filter @peaket/queue-svc test test/admission-jwks.test.ts`) | 그 파일만 돌고 8개 통과 |
| CIU ①② / ③④⑥ / ⑤가 든 `changes.test.mjs` | 83 / 23 / 45개 모두 통과 |
| F0812-1 · F0813-1 묶음, `f0811-runbooks.test.mjs` | 16 · 18 · 10개 모두 통과 |
| `check-workflows.test.mjs`, `check-workflows.mjs` | 72개 가운데 71 통과·1 건너뜀, 워크플로 27개 통과 |
| `packages/config` 시험 전체 | 216개 통과 |
| `check_all.py`, 바뀐 코드의 ESLint | 오류 0(경고 23은 이 묶음과 상관없는 파일) |

- **고른 것**: 격리 규칙은 주석을 떼지 않고 본다. 글로 잘못 떼면 위험한 줄을 놓치지만, 주석 때문에 격리하면 조금 느릴 뿐이다. 지표 패키지의 형만 가져오는 글(`import type`)은 격리하지 않는다.
- **돌리지 못한 것**: 주간 워크플로의 실제 실행과 Linux에서의 시간. 첫 예약 실행이나 수동 실행에서 본다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ci-unit-import-plan | claude-opus-5-5 | 2026-12-12T13:16+09:00 | 2026-12-12T14:16+09:00 |
| test | ci-unit-import-test | claude-opus-5-5 | 2026-12-12T14:18:42+09:00 | 2026-12-12T14:30:23+09:00 |
| test | ci-unit-import-test2 | claude-opus-5-5 | 2026-12-12T20:39:51+09:00 | 2026-12-12T20:46:44+09:00 |
| test | ci-unit-import-test3 | claude-opus-5-5 | 2026-12-12T21:02:06+09:00 | 2026-12-12T21:17:13+09:00 |
| review | ci-unit-import-review | claude-opus-5-5 | 2026-12-12T20:48:20+09:00 | 2026-12-12T21:00:51+09:00 |
| review | ci-unit-import-review2 | claude-opus-5-5 | 2026-12-12T21:18:21+09:00 | 2026-12-12T21:28:34+09:00 |
| impl | ci-unit-import-impl | claude-opus-5-5 | 2026-12-12T21:29:31+09:00 | 2026-12-12T22:13:24+09:00 |

- 뒤 역할(test·review·impl)은 자기 작업 때 이 표에 자기 줄을 더한다.
