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

시험 리뷰 담당이 커밋 66e6d5484의 시험을 계획·워크플로와 견주고, 저장소 밖 임시 폴더의 일회용 구현(확인 뒤 지움)으로 돌려 봤다.

**확인한 것**

- 구현 전 트리에서 11개 모두 실패하고, §3대로 만든 일회용 구현에서 11개 모두 통과한다(약 36초). 실패 까닭은 '실패 확인' 표와 맞다.
- 같은 일회용 워크플로가 `check-workflows.mjs`(26개)와 D-T8 ⑬·⑬b를 통과한다. 새 기준을 PR 갈래와 `github.event.before` 갈래 사이에 끼우면 ⑦c와 함께 맞는다.
- 일회용 스크립트를 실제 GitHub API에 읽기로 한 번 돌렸더니 `develop`의 마지막으로 끝난 실행(47c59bc93)을 골랐다.
- 권한: `changes`는 재사용 워크플로를 부르지 않는 잡이라 `actions: read`를 잡에만 더해도 다른 잡으로 번지지 않는다.
- 다시 돌리기와 가지: 옛 실행을 다시 돌려도 그보다 새 커밋은 조상이 아니라서 빠진다. `main`의 병합 커밋과 `release/**`의 첫 푸시(실행이 없어 전체)도 맞다.
- 흔들림: 포트는 운영체제가 고르고, 주변의 `GITHUB_*`·`NODE_*`·프록시 값은 지운다. 고정 대기가 없고, 시간 한도 60초는 20초 제한보다 넉넉하다. 실제 포트와 자식 프로세스는 명령줄 도구를 있는 그대로 보려는 것이라 지적하지 않는다. Linux에서는 돌려 보지 않았고 코드로만 봤다.

**지적**

- **RV-01 (중간, 계획)**: §2의 '실패한 실행도 그 변경을 이미 검사했다'가 늘 참은 아니다. 실행 48762362265(9113c7a06)는 `node` 잡이 시간 상한에 걸려 `cancelled`로 끊겼는데 실행 전체의 결론은 `failure`였다. 이런 실행도 기준이 되므로, 끊긴 잡이 못 본 변경은 다음 푸시의 범위에 들지 않는다. 지금(`event.before`)도 같은 빈틈이라 나빠지지는 않고, 실행이 빨간불이라 사람이 볼 수 있어 고정을 막지 않는다. 바라는 고침: 구현 담당이 devops §3.1과 ADR-0331 '남는 위험'에 이 빈틈을 적고, '실패한 실행은 모두 검사했다'고 쓰지 않는다. 잡별 결론까지 보는 일은 다른 묶음으로 정한다.
- **RV-02 (낮음, 계획)**: 기준을 찾지 못하면 범위는 전체가 켜지지만 `migration-check`와 `contract-check`는 `event.before`와 견준다. API가 실패한 바로 그때 밀린 실행이 있었다면 그 실행의 마이그레이션·계약 변경은 N-1·Squawk·깨짐 검사에서 빠지고, 다음 실행의 기준은 이번 실행이 되어 다시 보지 않는다. 목표 2의 '전체를 돈다'가 이 둘에는 맞지 않는다. 바라는 고침: RV-01과 같은 자리에 남는 위험으로 적는다.
- **RV-03 (낮음, 시험)**: CIB ④b는 시간 제한이 20초보다 훨씬 짧아도 통과한다(0.7초로 바꾼 구현이 11개 모두 통과). 너무 짧으면 멀쩡한 API에도 전체를 돌게 된다. 바라는 고침: 시험은 그대로 두고, 구현 담당이 20초를 이름 있는 상수로 둔다.
- **RV-04 (낮음, 시험)**: CIB ⑤의 가짜 응답은 요청한 가지와 상관없이 `head_branch`가 `develop`이다. 응답의 `head_branch`를 한 번 더 확인하는 구현은 실제로는 옳아도 ⑤에서 실패한다(돌려서 확인). 계획 §3.1의 고르기 조건에 없는 확인이므로 시험은 그대로 둔다. 구현 담당은 그 확인을 더하지 않는다.
- **RV-05 (낮음, 시험)**: `workflow_runs` 안의 항목이 `null`처럼 객체가 아닌 경우는 시험이 보지 않는다. 그때 스크립트가 넘어지면 `changes` 잡이 실패하고 전체를 돌아 안전한 쪽이다. 바라는 고침: 구현이 항목을 읽는 곳까지 오류 처리 안에 두어 빈 기준으로 끝낸다.

판정: 높음 0, 중간 1, 낮음 4. 시험을 고정한다.

## 구현 결과

- `tools/ci/ci-base.mjs`를 더하고 `ci.yml`·`contract-check.yml`을 §3.2대로 이었다. 시간 제한은 상수 `API_TIMEOUT_MS`다(RV-03). 응답의 `head_branch`는 보지 않는다(RV-04). 실행 항목을 읽는 곳까지 오류 처리 안이라 꼴이 틀리면 빈 기준으로 끝난다(RV-05).
- 실패 경고에는 오류 글 대신 이름과 코드만 남긴다. 오류 글에 요청 머리(토큰)가 섞일 수 있어서다.
- RV-01·RV-02는 `docs/devops.md` §3.1 1번과 ADR-0331 결정 9에 남는 한계로 적었다. 같은 문서 §3.1 표의 `ci-node.yml` 행과 §3.3의 동시 실행 설명도 옛 기준을 말하고 있어 함께 고쳤다.
- 실제 API 읽기: `develop`, 머리 커밋 3ab50860a에서 47c59bc93을 골랐다(종료 코드 0).

| 확인(2026-12-12, 이 PC) | 결과 |
| --- | --- |
| `ci-base.test.mjs` | 11개 통과 |
| `migration-check.test.mjs` | 37개 통과 |
| `f09-8-t3.test.mjs` | 11개 통과 |
| `mesh-policies.test.mjs`(`tools/ci`와 `deploy/platform/mesh/test` 둘) | 46개 통과 |
| `security-scan-workflow.test.mjs` | 7개 통과 |
| `check-workflows.test.mjs` | 72개 중 71개 통과, 1개 건너뜀 |
| `check-workflows.mjs` | 워크플로 26개 통과 |
| `check_all.py` | 오류 0 |

GitHub 러너에서는 아직 돌지 않았다. 푸시 뒤 첫 `ci` 실행에서 `changes` 잡의 '비교 기준' 줄을 확인한다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ci-push-base-plan | claude-opus-5-5 | 2026-12-12T11:10+09:00 | 2026-12-12T11:25+09:00 |
| test | ci-push-base-test | claude-opus-5-5 | 2026-12-12T11:25:46+09:00 | 2026-12-12T11:34:15+09:00 |
| review | ci-push-base-review | claude-opus-5-5 | 2026-12-12T11:35:24+09:00 | 2026-12-12T11:46:03+09:00 |
| impl | ci-push-base-impl | claude-opus-5-5 | 2026-12-12T11:47:38+09:00 | 2026-12-12T11:53:19+09:00 |

- 뒤 역할(test·review·impl)은 자기 작업 때 이 표에 자기 줄을 더한다.
