# 작업 계획: FIX-ci-push-base — 푸시 CI의 비교 기준을 마지막으로 끝난 실행의 커밋으로 바꾼다

- **묶음**: FIX-ci-push-base(B등급 CI 고침, INF-010). 소유자 결정 2026-12-12 "네, 기준 고치기".
- **바탕**: 가지 `fix/ci-push-base-2026-12-12`, 기준 `origin/develop` `063406a45`.
- **정본**: `docs/devops.md` §3.1, `docs/architecture.md` §8.6, ADR-0331 결정 9 '바꿈'(2026-12-12).
- **말 풀이**: **비교 기준**은 이번에 바뀐 파일을 고르려고 견주는 앞 커밋이다. **밀린 실행**은 같은 가지의 앞 실행을 기다리다가 더 새 푸시가 와서 GitHub가 시작도 전에 취소한 실행이다.

## 1. 문제

- `ci.yml`은 푸시에서 `github.event.before`(바로 앞 푸시)와 견줘 범위를 고른다. 같은 가지의 실행은 한 번에 하나만 돌고, 기다리는 실행은 새 푸시가 오면 취소된다.
- 그래서 A(끝남) → B(밀려 취소) → C로 푸시하면 C는 B..C만 본다. B가 바꾼 파일은 아무 실행도 검사하지 않는다.
- 2026-12-05~12-11 취소된 푸시 실행 12개를 보니 8개가 잡을 하나도 돌리지 못했다. develop 푸시마다 늘 돌던 kind 잡도 R-1029부터 범위를 보므로 이 빈틈의 영향이 커졌다.

## 2. 목표와 비목표

1. 푸시의 비교 기준은 **같은 가지에서 끝까지 돈 마지막 `ci` 푸시 실행의 커밋**이다.
2. 그 커밋을 찾지 못하면 범위 고르기는 전체를 돈다(devops §3.1 2번 '범위를 고르지 못하면 전체를 돈다').
3. `changes`·`node`·`migration-check`·`contract-check`가 같은 기준을 쓴다.

비목표: PR의 기준, 동시 실행 규칙(`concurrency`), 실패한 실행의 변경을 다시 돌리는 일(실패한 실행도 그 변경을 이미 검사했다), 워크플로 밖의 도구.

## 3. 고침

### 3.1 새 스크립트 `tools/ci/ci-base.mjs`

공개 인터페이스(시험은 이것만 쓴다):

- 명령줄: `node tools/ci/ci-base.mjs --head <커밋>`. 작업 폴더의 git 이력을 읽는다.
- 환경 변수: `GITHUB_API_URL`(없으면 `https://api.github.com`), `GITHUB_REPOSITORY`, `GITHUB_REF_NAME`(가지 이름), `GITHUB_TOKEN`(있으면 `Authorization: Bearer`), `GITHUB_OUTPUT`.
- 요청: `GET {API}/repos/{저장소}/actions/workflows/ci.yml/runs?branch=<가지>&event=push&status=completed&per_page=100` 한 번. 가지 이름은 URL 인코딩한다(`release/1.0` 같은 이름).
- 고르기: 응답 `workflow_runs`를 받은 차례(새것 먼저)로 보며 아래를 모두 만족하는 첫 실행의 `head_sha`다.
  - `conclusion`이 `success` 또는 `failure`다. `cancelled`·`timed_out`·`skipped`·`startup_failure` 등은 건너뛴다.
  - `head_sha`가 40자리 16진수이고, 머리 커밋과 다르며, 머리 커밋의 조상이다(`git merge-base --is-ancestor`). 이력에 없는 커밋(강제 푸시 뒤)은 건너뛴다.
- 출력: `GITHUB_OUTPUT`에 `base=<40자리>` 한 줄. 찾지 못했거나 API가 실패하면(2xx가 아님, 시간 초과 20초, 꼴이 다름) `base=`(빈 값)과 표준 출력의 `::warning::` 한 줄이다. 두 경우 모두 종료 코드 0이다.
- 쓰는 법 오류(`--head` 없음, `GITHUB_REPOSITORY`·`GITHUB_REF_NAME` 없음)는 종료 코드 2다.

### 3.2 워크플로

- `ci.yml` `changes` 잡: 잡 권한 `contents: read`·`actions: read`, 출력 `base`, 범위 단계 앞에 `id: base` 단계(`if: github.event_name == 'push'`, `GITHUB_TOKEN: ${{ github.token }}`, 머리 커밋은 환경 변수로 넘긴다).
- 범위 단계의 `BASE_SHA`는 PR이면 지금 그대로, 푸시면 `steps.base.outputs.base`다. 푸시에서 `github.event.before`로 물러서지 않는다(비면 전체를 돈다).
- `node`·`migration-check`의 `with.base`(둘은 같은 식이어야 한다, D-T8 ⑬): PR은 `origin/develop`, 푸시는 `needs.changes.outputs.base`, 비면 지금의 `github.event.before` → `origin/develop` 차례를 그대로 둔다(빈 기준으로 마이그레이션 0개를 보고 통과하는 일을 막는다).
- `contract-check.yml`: `workflow_call` 입력 `base`(문자열, 필수 아님)를 받아 `BEFORE`에 `inputs.base || github.event.before`를 넣는다. `ci.yml`은 `with.base: ${{ needs.changes.outputs.base }}`를 넘긴다.

### 3.3 정본

`docs/devops.md` §3.1의 1번에 푸시의 비교 기준을 적고, ADR-0331 결정 9 '바꿈'의 '남는 위험'에서 닫힌 부분을 고친다. `tools/ci/README.md`에 새 스크립트 행을 더한다.

## 4. 시험 계획

새 파일 `tools/ci/ci-base.test.mjs`. 실제 임시 git 저장소와 `127.0.0.1` 가짜 HTTP 서버로 스크립트를 프로세스로 띄운다.

| ID | 무엇을 보나 |
| --- | --- |
| CIB ① | A(success) → B(cancelled) → C: C의 기준은 A다. 이어서 그 기준을 `changes.mjs`에 주면 B만 바꾼 범위도 켜진다 |
| CIB ② | `failure`로 끝난 실행은 기준이 된다. `timed_out`·`skipped`·`startup_failure`는 건너뛴다 |
| CIB ③ | 머리 커밋과 같은 실행, 조상이 아닌 실행, 이력에 없는 커밋, 꼴이 틀린 `head_sha`는 건너뛴다 |
| CIB ④ | 맞는 실행이 없거나 HTTP 500·JSON 아님·`workflow_runs` 없음이면 `base=`와 경고 한 줄, 종료 코드 0 |
| CIB ⑤ | 요청 경로·쿼리(가지 이름 인코딩 포함)와 토큰 머리가 맞고, 토큰이 없으면 머리를 보내지 않는다. 토큰을 출력하지 않는다 |
| CIB ⑥ | 쓰는 법 오류는 종료 코드 2 |
| CIB ⑦ | `ci.yml`·`contract-check.yml`이 §3.2대로 이어진다(권한, 단계 차례와 조건, 출력, 네 곳의 기준, 푸시 범위가 `event.before`로 물러서지 않음) |

## 5. 위험

- API가 막히면 푸시 CI가 전체를 돈다(약 1시간). 빠뜨리는 것보다 낫다.
- 밀린 푸시가 이어지면 다음 실행의 범위가 그만큼 넓어진다. 의도한 동작이다.
- `failure` 실행이 기준이 되므로, 깨진 범위를 건드리지 않은 다음 푸시는 초록일 수 있다. 지금도 같고 이 묶음에서 바꾸지 않는다.

## 실패 확인

`node --test tools/ci/ci-base.test.mjs`(구현 전 트리, 2026-12-12): 11개 모두 실패, 건너뜀 0.

| 시험 | 실패한 까닭 |
| --- | --- |
| CIB ①~⑥, ④b | `tools/ci/ci-base.mjs`가 없어 자식 프로세스가 `MODULE_NOT_FOUND`, 종료 코드 1로 끝난다(기대 0, ⑥은 2) |
| CIB ⑦ | `changes` 잡에 권한 칸이 없다 |
| CIB ⑦b | 푸시 범위의 기준이 고른 기준이 아니라 `github.event.before`다 |
| CIB ⑦c | 푸시의 `node` 기준이 `github.event.before`다 |
| CIB ⑦d | `ci.yml`이 `contract-check`에 `base`를 넘기지 않는다 |

저장소 밖 임시 폴더의 일회용 구현(커밋하지 않음)에서는 11개 모두 통과했다(약 36초, 그중 20초는 ④b의 API 시간 초과). 그 구현을 한 곳씩 틀리게 바꾼 10가지(취소도 기준, `success`만, 조상·머리 커밋·꼴·HTTP 상태 안 봄, 인코딩 없음, 푸시 범위가 `event.before`로 물러섬, 기준 단계가 늘 돎, `node` 기준의 물러섬 없음)는 모두 실패로 잡혔다.

## 리뷰

### 시험 리뷰

시험 리뷰 담당이 적는다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ci-push-base-plan | claude-opus-5-5 | 2026-12-12T11:10+09:00 | 2026-12-12T11:25+09:00 |
| test | ci-push-base-test | claude-opus-5-5 | 2026-12-12T11:25:46+09:00 | 2026-12-12T11:34:15+09:00 |

- 뒤 역할(test·review·impl)은 자기 작업 때 이 표에 자기 줄을 더한다.
