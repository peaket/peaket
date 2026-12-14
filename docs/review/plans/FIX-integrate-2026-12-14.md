# 작업 계획: FIX-integrate-2026-12-14 — 통합 가지에서 낡은 시험 기대 둘을 맞춘다

- **묶음**: FIX-integrate-2026-12-14(시험만, `Batch-Kind: test-only`, INF-010). 통합 가지 `integrate/2026-12-14-r2`에 BOT-080-t1과 F-01-12-sentry를 올린 뒤 `tools/ci` 시험 두 개가 빨갛다. 제품과 검사 도구는 옳고, 시험이 적어 둔 저장소의 지금 모습이 낡았다.
- **바탕·차례**: 기준 `origin/develop` = `f30ca04da` 위 통합 가지. 차례는 계획 → 시험 → 시험 리뷰이고 구현 커밋은 없다(`docs/architecture.md` §8.6 '시험만 기능').
- **정본**: `docs/observability.md` §5(경보), `docs/devops.md`의 '설정이 기대는 최소 판', `docs/verification.md` V-T39 ③.
- **말 풀이**: '잠금 파일'은 설치할 패키지의 정확한 판을 적은 `pnpm-lock.yaml`, '경보 수 시험'은 저장소의 경보 규칙 수를 정확한 숫자로 견주는 시험이다.

## 목표

1. `F0410P ③`이 BOT-080-t1이 더한 규칙 파일 하나(`deploy/platform/observability/alerts/bot-review.yaml`)까지 정확한 수로 본다: 규칙 파일 21, 묶음 41, 경보 141, 규칙 시험 파일 14.
2. `V-T39 ③`의 실제 저장소 단언이 F-01-12-sentry가 더한 브라우저 SDK까지 본다: Sentry 줄에 `@sentry/core@`와 `@sentry/browser@`가 함께 있다.

## 비목표

- 제품 코드, 경보 규칙, 검사 도구(`tools/ci/alert-check.mjs`·`tools/ci/min-versions.mjs`), 최소 판 값을 고치지 않는다.
- 단언을 느슨하게 하지 않는다. 경보 수는 범위나 정규식 숫자 꼴(`\d+`)로 바꾸지 않고 정확한 수로 두고, Sentry 단언은 있던 `@sentry/core@` 확인을 지우지 않는다.
- `skip`·`only`·재시도를 쓰지 않는다.

## 원인

| 시험 | 낡은 기대 | 지금 모습 | 까닭 |
| --- | --- | --- | --- |
| `tools/ci/alert-check.test.mjs` `F0410P ③` | 파일 20·묶음 40·경보 140 | 파일 21·묶음 41·경보 141 | BOT-080-t1이 `bot_sample_ingest_lag_high`를 새 파일로 더했다. 그 가지가 갈라질 때는 이 시험이 없었다 |
| `tools/ci/min-versions.test.mjs` `V-T39 ③ 최소 판 줄이나 잠금 파일을…` | Sentry 줄이 `@sentry/core@`로 시작 | `@sentry/browser-utils@11.15.0, @sentry/browser@11.15.0, @sentry/core@11.15.0, …`(이름 차례) | F-01-12-sentry가 `@sentry/browser`를 더했다. 도구는 0으로 통과하고, 판은 모두 11.15.0으로 같다 |

## 시험 계획

- 손댈 파일: `tools/ci/alert-check.test.mjs`(F0410P ③의 주석·이름·정규식 숫자), `tools/ci/min-versions.test.mjs`(실제 저장소 단언 한 곳).
- 시험 이름의 ID(`F0410P ③`, `V-T39 ③`)는 그대로 둔다. 장부와 대조 스크립트가 그 이름으로 찾는다.
- 실패 확인: 고치기 전 두 시험이 위 '원인' 표대로 실패하는 것, 그리고 고친 뒤에도 단언이 살아 있는 것(경보 하나를 잠깐 빼면 `F0410P ③`이 실패하고, `@sentry/browser`를 기대에서 어긋나게 하면 실패)을 본다. 잠깐 바꾼 것은 커밋하지 않는다.
- 게이트: `node --test tools/ci/alert-check.test.mjs tools/ci/min-versions.test.mjs`, `node tools/ci/alert-check.mjs`, `node tools/ci/min-versions.mjs`, 문서 점검, 역할 확인.

## 더한 범위(2026-12-14, Docker 통합 시험에서 나온 것)

Docker 자리를 얻어 `services/ops-svc/test-int/bot-review.int.test.ts`를 돌리자 8개 중 2개가 실패했다. BOT-080-t1이 표본 검토의 두 묶음(`PASSED_SAMPLE`·`HUMAN_BASELINE`) 모두에서 `BOT` 판정에 근거를 요구하게 바꿨는데, 그 가지는 Docker가 없어 이 통합 시험을 고치지도 돌리지도 않았다.

| 시험 | 낡은 요청 | 지금 답 |
| --- | --- | --- |
| `FR-049 같은 표본에 두 검토자가 동시에 오면…`(264줄) | 둘째 검토자가 근거 없이 `{ verdict: 'BOT' }` | 409가 아니라 422(근거 없음)라 경합을 보지 못한다 |
| `FR-049 진행은 실제 판정 행을 세고…`(285줄) | 근거 없이 `{ verdict: 'BOT' }` | 200이 아니라 422 |

- 고침: 두 요청에 근거(`evidenceKinds`)를 넣어 원래 보려던 것(409·판정 행 하나·진행 집계)을 그대로 본다. 기대 값은 바꾸지 않는다.
- 빈칸 채우기: 실제 PostgreSQL에서 근거 없는 `PASSED_SAMPLE` `BOT`이 422이고 판정 행을 남기지 않는지 보는 단언을 더한다. 지금은 `HUMAN_BASELINE`만 본다.
- 확인: `pnpm --filter @peaket/ops-svc test:integration test-int/bot-review.int.test.ts`(Docker 자리를 잡고). 제품 코드는 고치지 않는다.

## 실패 확인

**고치기 전**(통합 가지 `f43ab733f`, `node --test tools/ci/alert-check.test.mjs tools/ci/min-versions.test.mjs`): 18개 가운데 16 통과·2 실패, 끝 코드 1. 실패한 둘은 '원인' 표 그대로다.

| 시험 | 기대 | 실제 출력 |
| --- | --- | --- |
| `F0410P ③` | `규칙 파일 20개(묶음 40개, 경보 140개)·규칙 시험 파일 14개 통과` | `규칙 파일 21개(묶음 41개, 경보 141개)·규칙 시험 파일 14개 통과` |
| `V-T39 ③ 최소 판 줄이나 잠금 파일을…` | `10.57.0 이상: @sentry/core@` | `10.57.0 이상: @sentry/browser-utils@11.15.0, @sentry/browser@11.15.0, @sentry/core@11.15.0, …` |

**고친 뒤**: 같은 명령이 18 통과·0 실패·건너뜀 0. `node tools/ci/alert-check.mjs`는 끝 코드 0(파일 21·묶음 41·경보 141·시험 파일 14), `node tools/ci/min-versions.mjs`는 끝 코드 0이다.

**단언이 살아 있는지**: 저장소 파일은 바꾸지 않고, 추적 파일을 임시 폴더에 복사해 그 사본에서 고친 시험을 `--test-name-pattern`으로 하나씩 돌렸다. 바꾸지 않은 사본과 끝에 되돌린 사본에서는 두 시험이 모두 통과했다.

| 사본에서 바꾼 것 | 돌린 시험 | 결과 |
| --- | --- | --- |
| `alerts/realtime-gw.yaml`의 경보 `realtime_gw_degraded` 하나를 뺌 | `F0410P ③` | 실패(파일 21·묶음 41·경보 140) |
| `alerts/bot-review.yaml`을 통째로 뺌 | `F0410P ③` | 실패(파일 20·묶음 40·경보 140) |
| 잠금 파일에서 `@sentry/browser` 항목만 뺌(`@sentry/browser-utils`는 남김) | `V-T39 ③` | 실패(`@sentry/browser@` 단언) |
| 잠금 파일에서 `@sentry/core` 항목만 뺌 | `V-T39 ③` | 실패(`@sentry/core@` 단언) |

Sentry 단언은 패키지마다 하나씩 둘로 나눴다. 도구가 이름 차례로 찍어서 앞자리는 고정하지 않고, 같은 줄 안에 그 이름 바로 뒤로 `@숫자`가 오는지 본다. 그래서 `browser-utils`가 `browser`를 대신하지 못한다.

### 더한 범위(표본 검토 통합 시험)

**고치기 전**(통합 담당이 Docker 자리에서 본 것): `services/ops-svc/test-int/bot-review.int.test.ts` 8개 가운데 2 실패. 동시 판정 시험(267줄)은 409 기대에 422, 진행 집계 시험(285줄)은 200 기대에 422다.

**고친 것**: 두 요청에 `evidenceKinds: ['CONFIRMED_SIGNAL']`을 넣었다. 기대 값은 그대로다. 시험 하나를 더했다: 근거 없는 `PASSED_SAMPLE` `BOT`은 422 `bot-review-evidence-required`이고 판정 행 0개, 라벨 호출 없음, 표본 상태 `PENDING`, 선점 칸은 빈 채다. 같은 표본을 뒤의 진행 시험이 근거와 함께 `BOT`으로 판정해 200을 받고, 집계(판정 3개·놓친 봇 비율 0.5)도 전과 같다.

**고친 뒤**: `corepack pnpm --filter @peaket/ops-svc test:integration test-int/bot-review.int.test.ts` 9 통과·0 실패·건너뜀 0(PostgreSQL 18 컨테이너). ops-svc `typecheck` 통과.

**단언이 살아 있는지**: 저장소 밖의 Vitest 설정으로 `record-judgement.ts`의 조건을 메모리에서만 옛 규칙(`HUMAN_BASELINE`만 근거를 요구)으로 바꿔 돌렸다. 9개 가운데 2 실패다. 더한 시험이 422 기대에 200을 받았고, 그 요청이 표본을 이미 판정해 버려 진행 시험도 200 기대에 409를 받았다. 저장소 파일은 바꾸지 않았고 남은 시험 컨테이너는 없다.

### 경보 수 다시 맞춤(`integrate/2026-12-14-r4`)

**고치기 전**: F-06-3-ir02-impl이 `alerts/payout-expiry.yaml`(파일 1·묶음 1·경보 1)과 규칙 시험 파일 하나를 더해 `F0410P ③`이 실패했다. 기대는 파일 21·묶음 41·경보 142·시험 파일 15, 실제는 22·42·143·16이다. YAML을 따로 읽어 센 값도 22·42·143·16으로 같다.

**고친 뒤**: 이름·주석·정규식을 22·42·143·16으로 맞췄다. `node --test tools/ci/alert-check.test.mjs` 13 통과·0 실패·건너뜀 0, `node tools/ci/alert-check.mjs` 끝 코드 0. 임시 사본에서 `payout-expiry.test.yaml`을 빼면 시험 파일 15로, `payout-expiry.yaml`을 빼면 검사 도구가 끝 코드 1을 내어 시험이 실패한다.

## 리뷰

### 시험 리뷰

**본 것**: 이 계획, 시험 커밋 `9b8adfe5b`의 시험 두 파일, 검사 도구 `tools/ci/min-versions.mjs`, `docs/verification.md` V-T39 ③, `docs/devops.md` §4.4 '설정이 기대는 최소 판', `docs/observability.md` §5 '스트림 작업자 신호', 바탕 `f30ca04da`와 견준 경보 폴더·잠금 파일 차이. 시험 커밋이 바꾼 파일은 시험 둘과 이 계획뿐이고, 검사 도구와 최소 판 값은 바탕과 같다.

**실행**

- `node --test tools/ci/alert-check.test.mjs tools/ci/min-versions.test.mjs`: 18 통과·0 실패·건너뜀 0.
- `node tools/ci/alert-check.mjs`: 파일 21·묶음 41·경보 141·시험 파일 14. 도구를 거치지 않고 YAML을 직접 세어도 같다(`rules` 6·`alerts` 14·`mimir/rules` 1, 묶음 9+31+1, 경보 15+126+0).
- `node tools/ci/min-versions.mjs`: 통과. Sentry 여섯 패키지가 모두 11.15.0이다.
- `python tools/doc-check/check_all.py`: 오류 0.

**까닭이 저장소 변화인지**: 임시 폴더 사본에서 옛 시험을 돌렸다. `bot-review.yaml`만 빼면 옛 `F0410P ③`이 통과하고, 잠금 파일만 바탕 것으로 돌리면 옛 `V-T39 ③`이 통과한다. 둘 다 지금 트리에서는 실패한다. 그러니 원인은 '원인' 표의 두 변화뿐이다. 바탕부터 지금까지 경보 폴더와 잠금 파일을 바꾼 커밋도 `ad7fc1297`(BOT-080-t1)과 `64f962f0a`(F-01-12-sentry) 하나씩이다.

**단언이 약해지지 않았는지**: 시험 담당의 변이와 다른 것으로 사본에서 봤다.

| 사본에서 바꾼 것 | 새 시험 결과 |
| --- | --- |
| 경보 하나를 더함 | `F0410P ③` 실패(경보 142) |
| 규칙 시험 파일 하나를 뺌 | `F0410P ③` 실패(시험 파일 13) |
| 잠금 파일을 바탕 것으로 돌림(브라우저 SDK 없음) | `V-T39 ③` 실패(`@sentry/browser@` 단언) |
| `@sentry/browser` 판만 11.14.0 | `V-T39 ③` 실패(끝 코드 1, 판이 서로 다름) |
| `@sentry/browser`를 `@sentry/browserx`로, `@sentry/core`를 `@sentry/corex`로(따로) | `V-T39 ③` 둘 다 실패 |
| 바꾸지 않음, 끝에 되돌림 | 둘 다 통과 |

경보 수는 네 숫자 모두 정확한 값 그대로다. Sentry 단언은 `core`가 맨 앞이라는 조건만 없앴다. 이 차례는 정본이 정한 것이 아니라 도구의 찍는 차례였고, 대신 브라우저 SDK 확인이 늘었다. 정본 ③이 막으라고 한 두 경우(낮은 판, 브라우저·서버의 다른 판)를 보는 시험은 손대지 않았다. `skip`·`only`·재시도는 없고 시험 ID도 그대로다.

**지적**: 없음.

**범위 밖 참고**(이 묶음의 판정과 무관): `docs/observability.md` §5와 `docs/streaming.md`는 소비 밀림이 10분 동안 '계속 늘어남'을 SEV3로 적는데, `bot_sample_ingest_lag_high`의 식은 '0보다 큰 채 10분'이다. 경보 수에는 영향이 없다. BOT-080의 남은 단계에서 식과 정본 가운데 하나를 맞추면 된다.

**판정**: 시험 고정.

#### 더한 범위(표본 검토 통합 시험)

**본 것**: 시험 커밋 `01c03505f`의 `services/ops-svc/test-int/bot-review.int.test.ts`, 제품 `bot-review`의 `application/record-judgement.ts`·`domain/bot-review.ts`·저장소 어댑터, `docs/api/openapi.yaml`의 판정 기록 경로, 바탕 `f30ca04da`와 견준 차이. 커밋이 바꾼 파일은 이 시험과 이 계획뿐이다.

**실행**: ops-svc `tsc --noEmit`(`test-int` 포함) 끝 코드 0, 문서 점검 오류 0. 통합 시험은 다시 돌리지 않았다(Docker를 쓰지 않음). 9/9 통과와 옛 규칙 변이의 2 실패는 시험 담당의 기록이고, 아래는 코드를 읽어 확인한 것이다.

- **원인이 맞다**: 근거 검사 조건이 `HUMAN_BASELINE`의 `BOT`에서 모든 새 `BOT`으로 바뀐 커밋은 `ad7fc1297`(BOT-080-t1)이다. 계약도 '표본 종류와 상관없이 BOT이면 하나 이상, 없으면 422'로 같다.
- **동시 판정(409)**: 근거 검사가 선점보다 먼저라, 근거가 없으면 경합까지 가지 못한다. 근거를 넣어 원래 경로로 돌아왔다. 409, 라벨 호출 한 번, `HUMAN` 판정 행 하나, 빈 선점 칸 단언은 그대로다.
- **진행 집계**: 판정 3개, 놓친 봇 비율 0.5, 구간 아래 값은 그대로다. 근거 종류는 집계에 들어가지 않는다.
- **더한 422 시험**: 오류 이름까지 정확히 보고, 판정 행 0개·라벨 호출 수 그대로·`PENDING`·빈 선점 칸을 실제 표에서 본다. 이 검사는 선점·라벨·기록보다 앞에서 끝나므로 제품 순서와 맞다. 표본마다 판정 사건 키가 달라 앞 판정 재사용(근거 검사를 건너뛰는 길)으로 새지도 않는다.
- **뒤 시험에 주는 영향**: 없다. 상태를 바꾸지 않고 멱등 키도 요청마다 새로 만든다. 같은 표본을 뒤의 진행 시험이 판정해 200을 받는다.

**지적**: 없음.

**참고**(고정과 무관): 두 배치에 같은 세션이 든 경우의 앞 판정 재사용(`findSessionJudgement`)은 실제 PostgreSQL 시험이 아직 없다. BOT-080-t1 계획이 CI/T2 몫으로 남긴 것이며, 이번 9/9 통과가 그 확인을 대신하지 않는다. 시험 파일 머리 주석의 'HUMAN_BASELINE 근거 422'는 다음에 이 파일을 고칠 때 두 표본 종류로 넓히면 된다.

**판정**: 시험 고정.

#### 경보 수 다시 맞춤(`integrate/2026-12-14-r4`)

**본 것**: 시험 커밋 `a05882360`의 `F0410P ③`. 커밋한 YAML을 검사 도구 없이 직접 세어, 앞서 고정한 `da887c096`과 견줬다.

| 세는 것 | 앞 | 지금 | 더해진 것 |
| --- | --- | --- | --- |
| 규칙 파일 | 21 | 22 | `alerts/payout-expiry.yaml` |
| 묶음 | 41 | 42 | `payout-expiry` |
| 경보 | 141 | 143 | `bot_sample_ingest_metrics_missing`(F-11-2-bot-sample-metrics), `payout_expiry_attempt_stuck`(F-06-3-ir02-impl) |
| 규칙 시험 파일 | 14 | 16 | `bot-review.test.yaml`, `payout-expiry.test.yaml` |

빠진 파일·묶음·경보는 없다. 그러니 하나가 빠지고 다른 하나가 들어와 수만 맞은 것이 아니다.

**단언**: 네 숫자 모두 정확한 값이고 정규식의 꼴은 그대로다. 막힘 0건과 끝 코드 0 확인도 그대로이며, `alert-check.mjs`는 바뀌지 않았다.

**실행**: `F0410P ③`만 돌려 1 통과·0 실패·건너뜀 0, `node tools/ci/alert-check.mjs`는 22·42·143·16으로 통과. 통합 담당이 같은 트리에서 시험을 돌리는 중이라 전체 문서 점검은 하지 않았다.

**지적**: 없음.

**판정**: 시험 고정.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | integrate-2026-12-14-r2-plan | claude-opus-5-5 | 2026-12-14T10:44+09:00 | 2026-12-14T10:48+09:00 |
| test | integrate-2026-12-14-r2-test | claude-opus-5-5 | 2026-12-14T10:47+09:00 | 2026-12-14T10:56+09:00 |
| review | integrate-2026-12-14-r2-review | claude-opus-5-5 | 2026-12-14T11:01+09:00 | 2026-12-14T11:11+09:00 |
| test | integrate-2026-12-14-r2-test | claude-opus-5-5 | 2026-12-14T13:16+09:00 | 2026-12-14T14:10+09:00 |
| review | integrate-2026-12-14-r2-review | claude-opus-5-5 | 2026-12-14T14:13+09:00 | 2026-12-14T14:15+09:00 |
| test | integrate-2026-12-14-r2-test | claude-opus-5-5 | 2026-12-14T19:47+09:00 | 2026-12-14T19:53+09:00 |
| review | integrate-2026-12-14-r2-review | claude-opus-5-5 | 2026-12-14T20:00+09:00 | 2026-12-14T20:01+09:00 |
