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
  - `globalThis`에 대입, `setGlobal…(`(OpenTelemetry 전역 등록), `registerInstrumentations`, `prom-client` 가져오기(전역 지표 등록소)
  - 전역 기능 가로채기: `vi.spyOn`의 첫 인자가 `globalThis`·`global`·`process`·`console`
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
- **정하지 않은 것**: `process.stdout`을 가로채는 파일(identity-svc 다섯, ops-svc 하나)은 §3.1의 네 이름에 들지 않아 시험이 어느 쪽도 요구하지 않는다. 다섯은 `vi.spyOn` 뒤 되돌리고 하나는 직접 되돌린다.

## 리뷰

### 시험 리뷰

시험 리뷰 담당이 적는다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ci-unit-import-plan | claude-opus-5-5 | 2026-12-12T13:16+09:00 | 2026-12-12T14:16+09:00 |
| test | ci-unit-import-test | claude-opus-5-5 | 2026-12-12T14:18:42+09:00 | 2026-12-12T14:30:23+09:00 |
| test | ci-unit-import-test2 | claude-opus-5-5 | 2026-12-12T20:39:51+09:00 | 2026-12-12T20:46:44+09:00 |

- 뒤 역할(test·review·impl)은 자기 작업 때 이 표에 자기 줄을 더한다.
