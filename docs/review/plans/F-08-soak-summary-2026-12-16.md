# 계획: F-08-soak-summary-2026-12-16 — k6 요약에서 soak 사전 점검·판정 입력을 잇는다 (F-08-5, NFR-027, OPS-170)

- **묶음**: `F-08-soak-summary-2026-12-16`. 등급 **B**(측정 도구 정리, 제품·좌석·결제 로직을 바꾸지 않는다). 역할은 계획 → 시험 → 시험 리뷰 → 구현 → 검증이다. `Batch-Grade`는 달지 않는다.
- **가지·폴더**: 가지 `feature/lane9-F-08-soak-summary-2026-12-16`, 작업 폴더 `D:/ticketpass/.claude/worktrees/lane9-soak-summary-2026-12-16`. 이 가지는 `integrate/2026-12-16-fixes` 위에 있고 푸시하지 않는다.
- **근거**: `docs/lanes/lane6-cleanup.md`의 F-08-t1 IR-03(중간)·IR-04(낮음), 계획 `docs/review/plans/F-08-t1-2026-12-11.md` §3.1 ④ 동작 3·6, `docs/review/plans/F-08-5.md` §6.3~§6.4. 정본은 `docs/verification.md` §3.6·V-T10, `docs/architecture.md` §7 NFR-027이다.
- **쉬운 말**:
  - **k6 요약(`summary.json`)**: 부하 시험 도구 k6가 실행 끝에 남기는 결과 파일이다. 이 파일은 수치들을 `metrics`라는 칸 아래에 모아 두고, 맨 위에는 `mainRequests` 한 개만 둔다.
  - **사전 점검(`preflightOf`)**: 6시간 장시간 시험을 시작하기 전에 10분 점검 결과를 보고 시작해도 되는지(`ok`)를 가른다. `dropped`·`setupFailed`·`mainRequests`를 맨 위 칸에서 읽는다.
  - **판정(`judgeNFR027`)**: 6시간 실행 결과로 NFR-027 통과·미달·무효·판정 못 함을 가른다. 맨 위 `mainRequests`가 0이면 무효로 본다.
  - **변환(`soakSummaryOf`)**: k6 요약 파일에서 `metrics` 아래 수치를 꺼내 사전 점검·판정이 읽는 꼴로 바꾼다. 읽지 못한 값은 0으로 채우지 않고 `null`로 둔다.
  - **명령(`node loadtest/runner/soak.mjs preflight|judge`)**: 측정 담당이 파일 경로만 넘겨 사전 점검·판정을 실제로 부르는 입구다.

## 1. 목표와 비목표

### 1.1 목표

1. k6 `summary.json` 꼴(수치가 `metrics` 아래, 맨 위 `mainRequests` 있음·없음)을 그대로 넣어도 `preflightOf`·`judgeNFR027`이 올바른 입력으로 보게 한다. 맨 위 `mainRequests`가 빠져도 `metrics['http_reqs{phase:main}']`의 0건을 읽어 0건 규칙이 조용히 빠져나가지 않게 한다.
2. `summary.json`에서 사전 점검·판정 입력을 만드는 작은 순수 변환 `soakSummaryOf(summary)`를 더하고, 두 함수가 그 변환을 실제로 쓰게 한다.
3. 측정 담당이 `summary.json` 파일을 그대로 넘겨 두 함수를 부를 수 있는 명령 입구 `main(argv)`를 `loadtest/runner/soak.mjs`에 둔다. 시험은 명령을 실제로 띄워 파일 → 변환 → `preflightOf`/`judgeNFR027` 경로를 확인한다.
4. IR-04를 고친다. `loadtest/runner/args.mjs`에서 `parseSoakCommandArgs`의 JSDoc이 `SOAK_MIN_MEMORY_MI` 선언 앞에 붙어 있으므로 함수 바로 위로 옮기고, 상수에는 상수 설명만 남긴다.
5. 위 동작을 구현 전에 실패하는 시험으로 먼저 고정한다.

### 1.2 비목표

- 10분 사전 점검·6시간 soak를 실제로 다시 돌리지 않는다(Docker·kind·k6 실행 없음). 측정값·판정값을 새로 만들지 않는다.
- `judgeNFR027`의 판정 문턱(360분·예열 30분·표본 330·2분 간격·자원 여섯·p99 10%·오류 이항 상한·`limit_hit` 예산)과 `preflightOf`의 문턱(발생기 CPU 80%·메모리 90%, 호스트 CPU 85%·`procs_running`, WS 연결)을 바꾸지 않는다.
- `preflightOf`·`judgeNFR027`·`mainRequestsOf`의 기존 호출 꼴과 반환 꼴을 깨지 않는다. 기존 시험 `loadtest/test/f085-soak.test.mjs`·`loadtest/test/f085-soak-t1.test.mjs`의 단언을 바꾸지 않는다.
- `v1-soak.js`의 시나리오·부하 모양·요약 내용을 바꾸지 않는다(필요하면 최소 수정만 허용하지만, 이번 변환은 이미 있는 `metrics`를 읽으므로 바꾸지 않는다).
- `docs/PROGRESS.md`·`docs/BUILD_ORDER.md`·`docs/lanes/*cleanup.md`·`docs/progress-archive.md`·`docs/review/consistency-review.md`·`docs/00-summary.md`는 기록 담당 몫이라 건드리지 않는다.
- 다른 F-08-t1 지적(IR-05·IR-06은 통합으로 닫힘, `warmOver`/`beforeStart` 낮은 관찰)과 다른 F-08 항목은 범위 밖이다.

## 2. 원인과 기준선

- 지금 `loadtest/runner/soak.mjs`의 `preflightOf`는 `summary.dropped`·`summary.setupFailed`·`summary.mainRequests`·`summary.wsConnections`를 맨 위에서 읽는다. `judgeNFR027`은 `run.dropped`·`run.mainRequests`·`run.limitHits`를 맨 위에서 읽는다.
- 그러나 `loadtest/scenarios/v1-soak.js`의 `handleSummary(data)`가 쓰는 `summary.json`은 `{ generated_at, mainRequests, metrics: data.metrics, root_group, options, state }` 꼴이다. `dropped_iterations`·`setup_failed`·`limit_hit`·`http_reqs{phase:main}`·`ws_connections`는 `metrics` 아래에 있다. `wsConnections`·`limitHits`는 맨 위에 없다.
- 그래서 측정 담당이 `summary.json`을 그대로 `preflightOf`의 `summary`로 넣으면 `dropped`·`setupFailed`를 읽지 못해 사전 점검이 늘 막힌다. `judgeNFR027`에 `summary.json`을 그대로 넣거나 변환에서 `mainRequests`를 빠뜨리면 본구간 0건 규칙이 "값이 없는 옛 산출물" 예외로 빠져 조용히 통과한다.
- `mainRequestsOf(summary)`는 `metrics['http_reqs{phase:main}'].values.count`를 읽지만, 이를 `preflightOf`·`judgeNFR027` 입력으로 잇는 호출자·변환이 없고, 두 함수를 부르는 실제 명령도 없다(시험만 부른다).
- 기준선(2026-12-16 02:15 KST, 이 작업 폴더): `node --test --test-reporter=tap loadtest/test/f085-soak.test.mjs loadtest/test/f085-soak-t1.test.mjs` → **19/19 통과**(`f085-soak-t1` 11/11, `f085-soak` 8/8). `git status --short` 깨끗함. Docker·kind·k6는 쓰지 않았다.

## 3. 고칠 방향

1. **변환 함수**: `loadtest/runner/soak.mjs`에 `soakSummaryOf(summary)`를 더한다. `metrics` 아래 수치를 먼저 읽고, 없으면 옛 맨 위 칸을 본다. 읽지 못한 값은 0으로 채우지 않고 `null`이다. 반환하는 수는 `dropped`·`setupFailed`·`limitHits`·`mainRequests`·`wsConnections` 다섯이다.
   - `dropped` ← `metrics.dropped_iterations.values.count`(있으면), 없으면 `summary.dropped`
   - `setupFailed` ← `metrics.setup_failed.values.count`, 없으면 `summary.setupFailed`
   - `limitHits` ← `metrics.limit_hit.values.count`, 없으면 `summary.limitHits`
   - `mainRequests` ← `mainRequestsOf(summary)`, 없으면 `summary.mainRequests`
   - `wsConnections` ← `metrics.ws_connections.values.count`, 없으면 `summary.wsConnections`
   - 수치가 유한수가 아니거나 없으면 `null`; 0은 그대로 0으로 둔다.
2. **사전 점검**: `preflightOf`가 `summary`를 받을 때 위 변환을 거친 값을 쓰게 한다. 기존처럼 맨 위 칸만 있는 옛 입력도 그대로 동작한다. 반환 꼴 `{ ok, reasons }`와 까닭 문구는 바꾸지 않는다.
3. **판정**: `judgeNFR027`이 `run.summary`(k6 `summary.json` 원문 객체)가 있으면 그 안에서 `dropped`·`limitHits`·`mainRequests`를 변환해 쓴다. `run`의 맨 위에 같은 이름의 유한수가 있으면 그 값을 먼저 쓴다. `summary`가 없으면 지금 동작 그대로다. 판정 문턱·반환 꼴은 바꾸지 않는다.
4. **명령 입구**: `loadtest/runner/soak.mjs` 아래에 `main(argv)`를 두고 파일로 직접 실행할 때만 돈다.
   - `node loadtest/runner/soak.mjs preflight --input <입력.json> [--summary <summary.json>]`
   - `node loadtest/runner/soak.mjs judge --input <입력.json> [--summary <summary.json>]`
   - `--input`은 사전 점검 입력(`target`·`durationMin`·`samples`·`generator`·`host`) 또는 판정 입력(`target`·`durationMin`·`warmupMin`·`samples`·… )을 담은 JSON이다. `--summary`를 주면 그 파일을 읽어 입력의 `summary` 자리에 넣는다(입력에 이미 `summary`가 있어도 파일이 이긴다). `--summary`를 주지 않으면 입력 JSON을 그대로 쓴다.
   - 결과는 표준 출력에 JSON으로 찍는다. `preflight`는 `ok: true`면 0, `ok: false`면 1로 끝난다. `judge`는 계산을 마치면 판정과 관계없이 0으로 끝난다. 인자 오류는 `UsageError`로 2, 파일 읽기·JSON 해석 오류는 1이다.
5. **IR-04**: `loadtest/runner/args.mjs`에서 `parseSoakCommandArgs`의 JSDoc(`v1 soak` 전용 인자 설명·`@param`)을 함수 바로 위로 옮긴다. `SOAK_MIN_MEMORY_MI` 선언 위에는 그 상수의 짧은 설명만 남긴다. 인자 검사·반환값은 바꾸지 않는다.

## 4. 공개 인터페이스

- `soak.mjs`:
  - `soakSummaryOf(summary)`(새 순수 함수) → `{ dropped, setupFailed, limitHits, mainRequests, wsConnections }` (각 값은 유한수 또는 `null`).
  - `preflightOf(input)`(기존 이름·꼴 유지, `summary`에 k6 `summary.json` 원문을 직접 넣어도 됨).
  - `judgeNFR027(run)`(기존 이름·꼴 유지, `run.summary`에 k6 `summary.json` 원문을 넣을 수 있음).
  - `main(argv)`(새 명령 입구)과 파일 직접 실행 가드.
  - 기존 `mainRequestsOf(summary)`·`SOAK_TARGETS`·`SOAK_DEFAULTS`·`NFR027_METRICS`·`parseSoakArgs`·`slopePerHour`·`judgeVT10`·`renderSoakReport`·`validateSoakReport`는 그대로다.
- `args.mjs`: 함수 이름·동작 변화 없음. JSDoc 위치만 고친다.

## 5. 시험 목록(시험 먼저)

새 시험 파일: `loadtest/test/f085-soak-summary.test.mjs`. Docker·kind·k6를 쓰지 않고 Node 표준 라이브러리만 쓴다. 실제 k6 `summary.json` 꼴(`metrics` 아래 카운터, 맨 위 `mainRequests` 있음/없음)과 0건 규칙을 입력으로 쓴다.

| ID | 시험 이름 | 지킬 것 | 기준 트리(구현 전)에서 기대 |
| --- | --- | --- | --- |
| `F08SS ①` | `soakSummaryOf`가 k6 요약 metrics와 옛 맨 위 칸을 읽고 없는 값을 0으로 채우지 않는다 | metrics 다섯 카운터를 읽고, 맨 위 `mainRequests`가 없어도 metrics의 0을 0으로 읽으며, 값이 없으면 `null`, 옛 맨 위 칸 입력도 읽고, `null`·빈 객체·음수 아닌 비정상 값을 0으로 바꾸지 않는다 | 실패(`soakSummaryOf`가 없다) |
| `F08SS ②` | `preflightOf`가 k6 `summary.json` 원문을 그대로 받아 맨 위 mainRequests 유무와 무관하게 본구간 0건·dropped·setup 실패를 막는다 | 원문 요약으로 통과(`ok: true`), `dropped_iterations` 1·`setup_failed` 1·`http_reqs{phase:main}` 0(맨 위 mainRequests 없음)·main 지표 없음·WS 연결 0을 모두 `ok: false`로 본다. WS 연결 1은 통과 | 실패(`dropped`·`setupFailed`를 맨 위에서 못 읽어 늘 막힌다) |
| `F08SS ③` | `judgeNFR027`이 `run.summary`의 k6 요약에서 dropped·limit_hit·mainRequests를 읽어 0건 규칙과 예산을 적용한다 | 맨 위 mainRequests 없이 metrics `http_reqs{phase:main}` 0이면 `무효`, >0이면 통과, `dropped_iterations` 1이면 `무효`, `limit_hit` 101·예산 100이면 `판정 못 함`, 옛 산출물(지표 없음)은 지금처럼 통과, 맨 위 유한수가 있으면 그 값을 먼저 쓴다 | 실패(`run.summary`를 읽지 않아 0건 규칙이 빠진다) |
| `F08SS ④` | soak 명령이 `summary.json` 파일을 읽어 preflight와 judge를 실제로 부른다 | `node loadtest/runner/soak.mjs preflight --input … --summary …`가 원문 요약으로 `ok: true`·끝 코드 0, dropped 1·main 0이면 `ok: false`·끝 코드 1. `judge`가 원문 요약 main 0이면 `무효`·끝 코드 0, >0이면 통과. `--input` 누락은 `UsageError`·끝 코드 2 | 실패(`main`·명령 입구가 없다) |
| `F08SS ⑤` | `parseSoakCommandArgs` JSDoc이 함수에 붙고 상수 `SOAK_MIN_MEMORY_MI`에는 상수 설명만 붙는다 | `args.mjs`에서 `function parseSoakCommandArgs` 바로 앞 주석에 `@param`과 `parseSoakArgs`가 있고, `const SOAK_MIN_MEMORY_MI` 바로 앞 주석에는 메모리 하한 설명만 있으며 `@param`이 없다 | 실패(JSDoc이 `SOAK_MIN_MEMORY_MI` 앞에 붙어 있다) |

- 시험 값은 코드 상수에서 가져오지 않고 시험 파일에 적는다(대상 `purchase-svc`·`realtime-gw`, 6시간·예열 30분, 예산 100 등).
- `skip`·`only`·`todo`·재시도·고정 대기를 쓰지 않는다. 명령 시험은 `spawnSync`로 자식을 끝까지 기다리고 임시 폴더는 `finally`에서 지운다.

## 6. 게이트와 명령

모두 `D:/ticketpass/.claude/worktrees/lane9-soak-summary-2026-12-16`에서 돌린다.

1. **새 시험**: `node --test --test-reporter=tap loadtest/test/f085-soak-summary.test.mjs` — 구현 전 실패(까닭 확인) → 구현 뒤 통과.
2. **관련 시험**: `node --test --test-reporter=tap loadtest/test/f085-soak.test.mjs loadtest/test/f085-soak-t1.test.mjs loadtest/test/f085-soak-summary.test.mjs`, 가능하면 `node --test loadtest/test/*.test.mjs`(Docker를 쓰는 시험은 돌리지 않는다).
3. **문법**: 바꾼 `loadtest/runner/soak.mjs`·`loadtest/runner/args.mjs`·새 시험 파일에 `node --check`.
4. **문서**: `python -X utf8 tools/doc-check/check_all.py` 오류 0.
5. **역할**: `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` 통과(앞선 묶음들과 이 묶음을 함께 본다).
6. **금지**: Docker·k6 실제 실행·kind·푸시·다른 작업 폴더 편집은 하지 않는다. `git status --short`는 깨끗해야 한다.

## 7. 차례

1. **계획**(이 커밋): 이 계획 파일만 더한다.
2. **시험**: 새 시험 파일과 이 계획의 `## 실패 확인`·`## 담당 표` test 줄을 쓰고, 구현 전 실패를 실제로 확인해 명령·결과를 적는다. 시험 커밋은 새 시험 파일과 계획 파일만 바꾼다.
3. **시험 리뷰**: 새 세션의 review 역할이 시험을 다시 돌려 보고 계획 `## 리뷰` 절과 `## 담당 표` review 줄을 바꾼다. 계획 파일만 바꾼다.
4. **구현**: `loadtest/runner/soak.mjs`·`loadtest/runner/args.mjs`를 고치고, 시험 파일은 고치지 않는다. 계획 `## 시험 결과`와 `## 담당 표` impl 줄을 채운다.
5. **검증**: 6절의 명령을 돌리고 결과를 보고한다.

## 실패 확인

- **구현 전 실패(2026-12-16 02:17 KST, 시험 역할)**: 뿌리에서 `node --test --test-reporter=tap loadtest/test/f085-soak-summary.test.mjs`를 돌렸다. 결과 **5개 중 0 통과, 5 실패**다.
  - `F08SS ①`: `runner/soak.mjs에 soakSummaryOf가 없다`에서 실패(`undefined` vs `function`).
  - `F08SS ②`: `preflightOf({ summary: k6Summary(...) })`가 `{ ok: true, reasons: [] }`가 아니라 `{ ok: false, reasons: ['dropped_iterations를 읽지 못했다', 'setup_failed를 읽지 못했다'] }`로 막혔다. k6 `summary.json` 꼴을 그대로 넣으면 늘 막히는 IR-03 그대로다.
  - `F08SS ③`: `judgeNFR027`이 `run.summary`를 읽지 않아 `dropped_iterations를 읽지 못했다`로 멈추고 0건 규칙 까닭(`본구간|main`)이 나오지 않았다.
  - `F08SS ④`: `loadtest/runner/soak.mjs`에 명령 입구가 없어 표준 출력이 비었고 `JSON.parse`가 `Unexpected end of JSON input`으로 실패했다.
  - `F08SS ⑤`: `parseSoakCommandArgs 바로 위에 JSDoc이 없다(IR-04)`에서 실패했다. JSDoc이 `SOAK_MIN_MEMORY_MI` 앞에 붙어 있다.
- **기존 시험 기준선(고치기 전)**: 같은 날 `node --test --test-reporter=tap loadtest/test/f085-soak.test.mjs loadtest/test/f085-soak-t1.test.mjs` → **19/19 통과**(`f085-soak` 8/8, `f085-soak-t1` 11/11). 새 시험이 기존 시험을 깨지 않고 따로 빨간불이다.

## 리뷰

### 시험 리뷰

- **리뷰 담당**: review 세션 `f08soak-20261216-review`(deepseek-v4.1-flash), 2026-12-16 02:19~02:21 KST. 대상: 계획 `d707c4cff`·시험 `825cb6590`. 정본은 `docs/verification.md` §3.6·V-T10, `docs/architecture.md` §7 NFR-027, 계획 `docs/review/plans/F-08-t1-2026-12-11.md` §3.1 ④ 동작 3·6, `docs/lanes/lane6-cleanup.md`의 F-08-t1 IR-03·IR-04다.
- **변경 범위**: 시험 커밋 `825cb6590`은 새 시험 파일 `loadtest/test/f085-soak-summary.test.mjs`(+388)와 이 계획 파일(+9/−2)만 바꿨다. 다른 시험 파일·`loadtest/runner/soak.mjs`·`args.mjs`·`v1-soak.js`·제품 코드는 바뀌지 않았다.
- **다시 돌린 결과(2026-12-16 02:18~02:19 KST, 뿌리)**:
  - `node --test --test-reporter=tap loadtest/test/f085-soak-summary.test.mjs` → **5개 중 0 통과, 5 실패**. `F08SS ①`은 `soakSummaryOf` 없음, `F08SS ②`는 원문 `summary`에서 `dropped`·`setupFailed`를 못 읽어 통과해야 할 입력이 `ok:false`로 막힘(IR-03 재현), `F08SS ③`은 `run.summary`를 읽지 않아 0건 까닭이 나오지 않음, `F08SS ④`는 명령 입구가 없어 표준 출력이 비어 `JSON.parse` 실패, `F08SS ⑤`는 `parseSoakCommandArgs` 바로 위 JSDoc 없음(IR-04 재현)이다. 까닭이 "기능 없음"에 맞고 기존 시험 오류가 아니다.
  - `node --test --test-reporter=tap loadtest/test/f085-soak.test.mjs loadtest/test/f085-soak-t1.test.mjs` → **19/19 통과**. 새 시험이 기존 계약을 깨지 않는다.
- **계획 대조**: `F08SS ①`~`⑤`가 계획 §5의 다섯 ID와 맞고, 각 시험이 IR-03의 두 위험(원문 넣으면 늘 막힘, `mainRequests` 빠뜨리면 0건 규칙이 옛 산출물로 통과)과 IR-04를 직접 겨눈다. `F08SS ①`은 metrics 우선·맨 위 칸 대체·없는 값 `null`·0 보존을, `F08SS ②`는 맨 위 `mainRequests` 있음/없음·metrics 0건·stale 맨 위 값·`dropped`·`setup_failed`·WS 연결을, `F08SS ③`은 `run.summary`의 `dropped`·`limit_hit`·`mainRequests`·옛 산출물 예외·WS 예외·맨 위 유한수 우선을, `F08SS ④`는 실제 자식 프로세스로 `preflight`·`judge`·끝 코드·`UsageError` 2를 본다. `F08SS ⑤`는 `args.mjs` 원문에서 함수·상수 주석 위치를 본다.
- **안티패턴 없음**: `skip`·`only`·`todo`·재시도·고정 대기(`setTimeout`·`waitForTimeout`)가 없다. 명령 시험은 `spawnSync`로 끝까지 기다리고 임시 폴더를 `finally`에서 지운다. 브라우저·Docker·kind·k6·외부 망을 쓰지 않는다. 시험 값(6시간·예열 30분·예산 100·표본 11·331)은 코드 상수에서 가져오지 않고 시험 파일에 적었다.
- **판정**: **시험 고정 가능(차단 지적 없음)**. 구현 담당은 `loadtest/test/f085-soak-summary.test.mjs`를 고치지 않고, 계획 §3·§4대로 `soak.mjs`의 `soakSummaryOf`·`preflightOf`·`judgeNFR027`·`main`과 `args.mjs`의 JSDoc 위치를 구현해 다섯 시험을 초록불로 만든다.

## 시험 결과

- **구현 담당**: impl 세션 `f08soak-20261216-impl`(deepseek-v4.1-flash), 2026-12-16 02:21~02:31 KST. 바꾼 파일은 `loadtest/runner/soak.mjs`·`loadtest/runner/args.mjs`와 이 계획 파일이다. `loadtest/test/f085-soak-summary.test.mjs`는 고치지 않았다.
- **구현 내용**:
  - `loadtest/runner/soak.mjs`: `soakSummaryOf(summary)`를 더해 k6 `summary.json`의 `metrics` 카운터(`dropped_iterations`·`setup_failed`·`limit_hit`·`http_reqs{phase:main}`·`ws_connections`)를 먼저 읽고 없으면 옛 맨 위 칸을 읽는다. 없는 값은 `null`이고 0은 0으로 남긴다. `preflightOf`는 `summary`를 이 변환으로 읽고, `judgeNFR027`은 `run.summary`가 있으면 `dropped`·`limitHits`·`mainRequests`를 변환해 쓰며 맨 위 유한수가 있으면 그 값을 먼저 쓴다. `limit_hit` 예산 초과로 `판정 못 함`을 낼 때도 이미 만든 `validity`를 함께 돌려준다(문턱·까닭 문구는 그대로). 아래 `main(argv)`는 `preflight`/`judge` 모드로 `--input` JSON과 `--summary` k6 요약 파일을 읽어 두 함수를 실제로 부르고 결과를 JSON으로 찍는다(`preflight`는 `ok:false`면 끝 코드 1, 인자 오류는 2).
  - `loadtest/runner/args.mjs`: `parseSoakCommandArgs`의 JSDoc을 함수 바로 위로 옮기고 `SOAK_MIN_MEMORY_MI` 위에는 상수 설명만 남겼다(IR-04).
- **새 시험(2026-12-16 02:21 KST, 뿌리)**: `node --test --test-reporter=tap loadtest/test/f085-soak-summary.test.mjs` → **5개 중 5 통과**. `F08SS ①`~`⑤` 모두 초록불이다.
- **관련 시험**: `node --test --test-reporter=tap loadtest/test/f085-soak.test.mjs loadtest/test/f085-soak-t1.test.mjs loadtest/test/f085-soak-summary.test.mjs` → **24/24 통과**(`f085-soak` 8/8, `f085-soak-t1` 11/11, `f085-soak-summary` 5/5). `node --test --test-reporter=tap loadtest/test/args090.test.mjs loadtest/test/f048-hot.test.mjs` → **40/40 통과**.
- **문법**: `node --check loadtest/runner/soak.mjs`, `node --check loadtest/runner/args.mjs`, `node --check loadtest/test/f085-soak-summary.test.mjs` 모두 통과.
- **문서**: `python -X utf8 tools/doc-check/check_all.py` → **오류 0, 경고 23**(기존 것) 통과.
- **역할**: 구현 커밋 뒤 `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` → 통과(이 묶음의 plan·test·review·impl 줄이 차례대로 선다).
- **미실행**: Docker·kind·k6로 10분 사전 점검·6시간 soak를 다시 돌리지 않았다. 공식 측정값·판정값은 새로 만들지 않았다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | f08soak-20261216-plan | deepseek-v4.1-flash | 2026-12-16T02:15+09:00 | 2026-12-16T02:18+09:00 |
| test | f08soak-20261216-test | deepseek-v4.1-flash | 2026-12-16T02:18+09:00 | 2026-12-16T02:19+09:00 |
| review | f08soak-20261216-review | deepseek-v4.1-flash | 2026-12-16T02:19+09:00 | 2026-12-16T02:21+09:00 |
| impl | f08soak-20261216-impl | deepseek-v4.1-flash | 2026-12-16T02:21+09:00 | 2026-12-16T02:31+09:00 |
