# 작업 계획: FIX-otel-cron-2026-12-09 — 텔레메트리를 켜는 정적 CronJob 넷에 OTEL_SERVICE_NAME을 넣는 계획

- **무엇**: `deploy/jobs/`의 정적 CronJob 가운데 `node --import @peaket/platform/telemetry/register …`로 시작하는 컨테이너 다섯 개에 `OTEL_SERVICE_NAME` 환경 변수가 없어, T4에서 `suspend`를 풀면 시작하자마자 끝나는 결함을 고치는 작업 목록이다. 지금은 `packages/platform/src/telemetry-register.ts` 7~8행이 이 값이 없으면 예외를 던진다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/fix-otel-cron-2026-12-09`, 가지 `fix/otel-cron-2026-12-09`, 기준 `origin/develop` `7a23e497e`. 인계는 `docs/lanes/handoff-2026-12-09.md` §3 lane-sec ②다("배정 등 CronJob 넷에 `OTEL_SERVICE_NAME`이 없어 켜면 시작 때 멈출 것으로 보인다. T4 전에 고친다").
- **묶음 ID와 등급·차례**: `FIX-otel-cron-2026-12-09`. B등급 코드 묶음이다. 운영·배포 정적 매니페스트의 시작 결함이라 B이고, 돈·좌석·대기 순번의 핵심 로직은 건드리지 않는다. 시험 먼저다(계획 → 시험(기준 트리 실패 확인) → 시험 리뷰(고정) → 구현 → 기록). B등급이라 구현 리뷰는 두지 않는다. `Batch-Grade`·`Batch-Kind`·`Batch-Order`는 달지 않는다.
- **정본**: `docs/lanes/handoff-2026-12-09.md` §3 lane-sec ②, `packages/platform/src/telemetry-register.ts` 7~8행(서비스 이름은 필수), `deploy/charts/peaket-service/templates/_helpers.tpl` 130~131행(Deployment가 차트에서 받는 이름), `deploy/jobs/README.md`(T4로 미룬 일과 `peaket-jobs` Application이 이 디렉터리를 그대로 적용한다는 설명), `deploy/workloads/ops-svc/values.yaml` 6행(서비스 이름 `ops-svc`), `docs/architecture.md` §8.6(등급·시험 먼저·역할), `docs/devops.md` §2.2.5(Conventional Commits). 앞선 발견 기록은 `docs/review/plans/F-11-2-t2.md` 177행·269행이다(정본 아님).
- **말 풀이**: '텔레메트리(계측)'는 요청·작업의 추적과 지표를 남기는 일이다. `@peaket/platform/telemetry/register`는 앱 코드보다 먼저 읽혀 OpenTelemetry(OTel) SDK를 켜는 선행 모듈(preload)이다. `OTEL_SERVICE_NAME`은 OTel이 텔레메트리에 붙이는 서비스 이름표다. 'CronJob'은 쿠버네티스가 정해진 시각에 일회 Job을 만드는 자원이고, 여기서는 모두 `suspend: true`라 T4 전에는 만들어지지 않는다. '정적 매니페스트'는 Helm 템플릿을 거치지 않고 Argo CD가 파일 그대로 적용하는 YAML이다. 'T4'는 README의 체크리스트를 마친 뒤 잡을 실제로 켜는 단계다.

## 1. 목표

1. 텔레메트리를 켜는 정적 CronJob 컨테이너 다섯 개에 `OTEL_SERVICE_NAME: ops-svc`를 값으로 넣는다. 대상은 네 파일이다.
   - `deploy/jobs/bot-review-assign.yaml`의 `assign`
   - `deploy/jobs/access-review.yaml`의 `access-review-sweep`
   - `deploy/jobs/access-log-purge.yaml`의 `access-log-purge`
   - `deploy/jobs/security-log-scan.yaml`의 `waf-log-scan`·`cloudtrail-audit-scan`
2. 같은 규칙을 정적으로 지키는 새 시험 파일을 둔다. `deploy/jobs`의 모든 YAML을 해석해 `command` 배열에 `@peaket/platform/telemetry/register`가 든 컨테이너를 찾고, 정확히 다섯 개(네 파일)인지 확인한 뒤, 각 컨테이너의 `OTEL_SERVICE_NAME` 존재·값(`ops-svc`)·중복 없음·`valueFrom` 아님을 단언한다.
3. 나머지 매니페스트 값(일정, `suspend`, 보안 문맥, 기존 환경 변수, 이미지)은 바꾸지 않는다.

## 2. 비목표

- `packages/platform/src/telemetry-register.ts`의 예외를 없애거나 기본값을 넣지 않는다. 이 예외는 서비스 이름 없이 SDK를 켜지 않는다는 계약이다.
- Helm 차트 `_helpers.tpl`·`deploy/workloads/*/values.yaml`·서비스 코드·Dockerfile을 바꾸지 않는다. Deployment는 이미 차트가 이름을 넣어 주므로 이 결함이 없다.
- 정적 CronJob을 Helm 차트로 옮기거나, `suspend`를 풀거나, 이미지 다이제스트를 고정하지 않는다. 그 일은 T4 몫이다.
- `deploy/jobs/freeze-calendar.yaml`·`freeze-guard.yaml`·`research-export-purge.yaml`에는 손대지 않는다. 이 셋은 텔레메트리 선행 모듈을 쓰지 않는다.
- `OTEL_TRACES_EXPORTER`·수집기 주소·`PEAKET_TRACE_INBOUND`를 새로 정하지 않는다. 이 묶음은 시작 예외 하나만 고친다.
- `deploy/jobs/README.md`를 고치지 않는다. `OTEL_SERVICE_NAME`은 이제 매니페스트가 정하는 값이고, README의 T4 목록은 저장소 밖 준비물(이미지 다이제스트·버킷·Pod Identity 등)을 위한 것이다. 값을 README에 옮겨 적으면 정본을 두 곳에 두게 된다. README에는 "T4에서 `suspend`를 풀기 전에 매니페스트의 `OTEL_SERVICE_NAME`을 확인한다" 같은 운영자 행동이 필요 없다. 새 시험이 그 값을 고정한다.
- ADR을 새로 쓰지 않는다. 정본 값을 바꾸지 않는다. 장부(`docs/BUILD_ORDER.md`·`docs/review/ledger/`)에 없는 버그 고침 묶음이므로 시험 ID는 묶음 이름에서 파생한 `FIX-OTEL-CRON`을 쓴다.

## 3. 원인과 증거

### 3.1 다섯 컨테이너가 모두 값을 갖지 않는다

`deploy/jobs`의 YAML을 실제로 해석해 확인했다(2026-12-09, 기준 `7a23e497e`). `command` 배열에 텔레메트리 선행 모듈이 든 컨테이너는 정확히 다섯 개이고, 다섯 모두 `OTEL_SERVICE_NAME`이 없다.

| 파일 | CronJob | 컨테이너 | 이미지 | 명령 줄 | 현재 env에 OTEL 이름 |
| --- | --- | --- | --- | --- | --- |
| `deploy/jobs/bot-review-assign.yaml` | `bot-review-assign` | `assign` | `ghcr.io/peaket/ops-svc:0.1.0`(54행) | 56행 | 없음(58~76행) |
| `deploy/jobs/access-review.yaml` | `access-review-sweep` | `access-review-sweep` | `ghcr.io/peaket/ops-svc:0.1.0`(93행) | 96행 | 없음(97~120행) |
| `deploy/jobs/access-log-purge.yaml` | `access-log-purge` | `access-log-purge` | `ghcr.io/peaket/ops-svc:0.1.0`(78행) | 81행 | 없음(82~93행) |
| `deploy/jobs/security-log-scan.yaml` | `waf-log-scan` | `waf-log-scan` | `ghcr.io/peaket/ops-svc:0.1.0`(243행) | 246행 | 없음(251~266행) |
| `deploy/jobs/security-log-scan.yaml` | `cloudtrail-audit-scan` | `cloudtrail-audit-scan` | `ghcr.io/peaket/ops-svc:0.1.0`(338행) | 341행 | 없음(346~361행) |

- `packages/platform/src/telemetry-register.ts` 7행은 `env.OTEL_SERVICE_NAME`을 읽고, 8행은 값이 없으면 `throw new Error('OTEL_SERVICE_NAME이 없다. 서비스 이름 없이 OTel SDK를 시작하지 않는다')`를 던진다. Node는 `--import` 선행 모듈을 앱 진입점보다 먼저 실행하므로, 이 다섯 잡은 `dist/...js`가 한 줄도 돌기 전에 끝난다.
- 다섯 이미지 모두 `ops-svc` 이미지이고, `deploy/workloads/ops-svc/values.yaml` 6행의 서비스 이름도 `ops-svc`다. 그래서 붙일 값은 `ops-svc` 하나다. (배정 잡을 `ops-svc-bot-review-assign`처럼 따로 부르지 않는다. 차트가 Deployment에 넣는 이름과 같은 이름으로 묶어 ops-svc의 추적·지표에서 한 서비스로 본다.)

### 3.2 Deployment가 멀쩡한 이유

`deploy/charts/peaket-service/templates/_helpers.tpl` 125~131행의 `peaket.commonEnv`가 모든 Deployment 컨테이너에 `OTEL_SERVICE_NAME: {{ include "peaket.name" . }}`를 넣는다. `deploy/workloads/*/values.yaml`은 이 차트를 렌더하므로 이름이 자동으로 붙는다. 반면 `deploy/jobs`는 Helm 릴리스가 아니라 정적 매니페스트다. `deploy/jobs/README.md` 8행에 적힌 대로 `deploy/projects/applicationsets.yaml`의 `peaket-jobs` Application이 `path: deploy/jobs`·`directory.recurse: true`로 이 디렉터리를 그대로 적용하므로, 차트의 공용 env를 받지 못한다. `deploy/envs/local/*.yaml`도 차트에 넘기는 값 파일이라 같은 이유로 멀쩡하다.

### 3.3 범위 밖 정적 작업

- `deploy/jobs/freeze-calendar.yaml` 59행의 명령은 `["node", "/app/dist/main.js"]`이고 `--import`가 없다.
- `deploy/jobs/freeze-guard.yaml` 58행도 `["node", "/app/dist/main.js"]`이고 `--import`가 없다.
- `deploy/jobs/research-export-purge.yaml` 45~51행은 `postgres:18-alpine`의 `/bin/sh -ec`와 `psql`이다. 텔레메트리 선행 모듈을 쓰지 않는다.
- `freeze-data.yaml`·`freeze-rbac.yaml`·`ops-research-purge-secrets.yaml`에는 컨테이너가 없다.

그래서 인계의 "CronJob 넷"은 네 **파일**을 뜻하고, 실제 대상은 네 파일 안의 다섯 **CronJob**·다섯 **컨테이너**다(`security-log-scan.yaml`이 CronJob 둘을 한 파일에 둔다). 이 세 작업은 이 묶음의 시험 대상이 아니며, 값을 더하지 않는다.

## 4. 고칠 방향

각 컨테이너의 `env` 목록에서 `PEAKET_ENV` 바로 다음 줄에 아래 한 줄을 넣는다. 기존 env를 지우거나 이름을 바꾸지 않고, 같은 이름을 두 번 넣지 않는다.

```yaml
- { name: OTEL_SERVICE_NAME, value: ops-svc }
```

| 파일 | 컨테이너 | 넣는 자리(기준 트리) |
| --- | --- | --- |
| `deploy/jobs/bot-review-assign.yaml` | `assign` | 60행 `PEAKET_ENV` 뒤 |
| `deploy/jobs/access-review.yaml` | `access-review-sweep` | 98행 `PEAKET_ENV` 뒤 |
| `deploy/jobs/access-log-purge.yaml` | `access-log-purge` | 83행 `PEAKET_ENV` 뒤 |
| `deploy/jobs/security-log-scan.yaml` | `waf-log-scan` | 252행 `PEAKET_ENV` 뒤 |
| `deploy/jobs/security-log-scan.yaml` | `cloudtrail-audit-scan` | 347행 `PEAKET_ENV` 뒤 |

- 값은 `value:`에 글자로 적는다. `valueFrom`·`configMapKeyRef`·`secretKeyRef`가 아니다. 서비스 이름은 비밀이 아니고, 차트도 같은 방식으로 값을 직접 넣는다.
- 주석은 달지 않는다. 기존 env 줄의 모양을 그대로 따르고, 왜 필요한지는 새 시험 파일 머리 주석과 이 계획이 가리킨다.
- `PEAKET_ENV`는 Kyverno `peaket-pod-baseline`이 직접 env 값으로 보는 값이라 그대로 둔다. `NODE_OPTIONS`·`HOME`·기존 Secret/ConfigMap 참조도 그대로 둔다.
- 구현 뒤 `git diff -- deploy/jobs`가 정확히 다섯 줄 추가인지 확인한다. 같은 이름이 이미 있는 컨테이너에는 더하지 않는다(기준 트리에는 없다).

## 5. 시험 목록

### 5.1 새 시험 파일

새 파일 하나를 둔다: `deploy/workloads/test/jobs-otel-service-name.test.mjs`.

- 기존 `deploy/workloads/test/`는 `node:test`와 루트 `yaml` 패키지로 배포 정적 파일을 읽는 시험을 이미 둔다(`research-export-purge.test.mjs`가 같은 방식이다). 새 파일도 같은 층·같은 도구를 쓴다.
- 기존 `tools/ci/ops-275-t3.test.mjs`·`tools/ci/f09-6-t1.test.mjs`는 이 잡들의 명령·일부 env를 보지만 `OTEL_SERVICE_NAME`은 보지 않는다. 그 파일들에 끼워 넣지 않고 별도 파일로 두어, 이 묶음의 시험 이름과 실패 확인을 한곳에 모은다.
- 파일 머리 주석에 정본(인계 §3 lane-sec ②, `telemetry-register.ts` 7~8행, `_helpers.tpl` 130~131행)과 실행 명령을 적는다.

### 5.2 시험 이름과 단언

시험 이름은 묶음 이름에서 파생한 ID `FIX-OTEL-CRON`과 세부 번호를 단다. 이 묶음은 장부 기능이 아니라서 `tools/ci/trace-check.mjs`의 ID 대조 대상이 아니다.

| 시험 이름 | 무엇을 단언하나 | 기준 트리(고치기 전) |
| --- | --- | --- |
| `FIX-OTEL-CRON ① 텔레메트리를 켜는 CronJob 컨테이너는 네 파일 다섯 개다` | `deploy/jobs/*.yaml`을 모두 해석해 `kind: CronJob`의 `command` 배열에 `@peaket/platform/telemetry/register`가 든 컨테이너를 모은다. 정확히 다섯 개이고, `(파일, CronJob, 컨테이너)` 쌍이 기대 목록과 같다. 파일 수는 넷, CronJob 수는 다섯이다. | 통과(5개를 찾는다). 이 시험이 통과해야 스캔이 0개를 찾고 조용히 통과하는 거짓 통과가 아니다. |
| `FIX-OTEL-CRON ② 다섯 컨테이너 모두 OTEL_SERVICE_NAME을 갖는다` | 다섯 컨테이너마다 `env`에 `name: OTEL_SERVICE_NAME`이 하나 이상 있는지 모아, 빠진 컨테이너 목록이 비었음을 단언한다. | 실패. 다섯 컨테이너 모두 빠져 목록에 다섯 쌍이 찍힌다. |
| `FIX-OTEL-CRON ③ OTEL_SERVICE_NAME 값은 이미지 이름과 같은 ops-svc다` | 다섯 컨테이너의 `OTEL_SERVICE_NAME` 항목이 `valueFrom` 없이 `value: ops-svc`인지, 이미지 저장소 이름(`.../ops-svc`의 마지막 마디)도 `ops-svc`인지 단언한다. | 실패. 다섯 컨테이너 모두 항목이 없어 값이 `undefined`다. |
| `FIX-OTEL-CRON ④ OTEL_SERVICE_NAME은 컨테이너마다 하나이고 valueFrom이 아니다` | 각 컨테이너에서 같은 이름의 env가 2개 이상이면 실패한다. 항목이 있으면 `valueFrom`이 없고 `value`가 비어 있지 않은 문자열인지 본다. | 통과(항목이 없어 중복도 없다). ②가 존재를, ④가 중복·valueFrom을 맡는다. |

- ①은 기대 목록을 코드에 표로 고정한다. 새 텔레메트리 잡이 생기면 ①이 먼저 실패해 "이 시험의 범위가 바뀌었다"고 알린다. 그때 기대 목록과 ②③의 대상이 함께 늘어나므로, 새 잡도 같은 값 규칙을 지키게 된다. 반대로 잡 하나가 사라져도 ①이 실패해 범위를 다시 확인하게 한다(조용한 0개 통과 방지).
- ②③은 ①이 찾은 다섯 컨테이너 전체를 돈다. 따로 제외 목록을 두지 않는다. `freeze-*`·`research-export-purge`는 ①의 대상이 아니므로 ②③에서도 보지 않는다.
- ②③은 첫 실패에서 멈추지 않고 컨테이너마다 문제를 모아 마지막에 한 번에 단언한다. 그래야 기준 트리 실패에서 다섯 컨테이너가 모두 보이고, 구현이 하나를 빠뜨렸을 때 어느 것인지 바로 안다.
- YAML 해석은 `parseAllDocuments`로 모든 문서를 읽고, `doc.errors`가 있으면 그대로 실패시킨다. 문자열 정규식으로 `OTEL_SERVICE_NAME`을 찾는 방식은 쓰지 않는다(주석·다른 문서의 글자에 걸려 거짓 통과할 수 있다).
- 시험은 `deploy/jobs` 디렉터리를 기준으로 파일을 읽고, 파일 순서에 기대지 않도록 `(파일, CronJob, 컨테이너)` 키를 정렬해 견준다. `deploy/jobs` 밖의 매니페스트를 읽지 않는다.
- 이미지 이름은 태그(`:0.1.0`)와 다이제스트(`@sha256:…`) 어느 쪽이어도 저장소의 마지막 마디를 읽도록 `@`·`:` 앞을 자른다. T4에서 다이제스트로 고정해도 ③이 깨지지 않게 한다.

### 5.3 기준 트리 실패와 틀린 구현 표본

기준 트리(계획 커밋)에서 새 시험을 돌리면 4개 중 ①④가 통과하고 ②③이 실패한다. ①이 통과하는 것이 중요하다. ①이 실패하면 경로·YAML 해석이 틀린 것이므로 시험을 먼저 고친다.

B등급 실패 증명은 기준 트리의 실제 결함(다섯 컨테이너 모두 이름 없음)으로 한다. 구현 뒤에는 아래 표본을 잠시 넣어 ②③④가 잡는지 확인하고 파일을 되돌린다(`git status` 깨끗). 표본은 커밋하지 않는다.

| 표본 | 임시로 바꾸는 곳 | 잡아야 하는 시험 |
| --- | --- | --- |
| M1 | 다섯 곳 가운데 한 곳(예 `bot-review-assign`)만 정상으로 넣고 나머지 넷을 비운다 | ②③(빠진 넷) |
| M2 | 다섯 곳 값을 `ops`로 바꾼다 | ③(값 불일치) |
| M3 | 한 곳을 `valueFrom.secretKeyRef`로 바꾼다 | ③④(값 없음·valueFrom) |
| M4 | 한 컨테이너에 같은 env를 두 번 넣는다 | ④(중복) |

### 5.4 명령

```bash
node --test deploy/workloads/test/jobs-otel-service-name.test.mjs
node --test "deploy/workloads/test/*.test.mjs"
```

- 새 파일만 돌리는 명령이 실패 확인의 기준이다. 전체 글롭은 기존 배포 정적 시험과 함께 도는 회귀 확인이다. Docker는 쓰지 않는다.
- `node --test`는 저장소 뿌리에서 실행하고, `yaml`은 루트 `package.json`의 의존성을 쓴다.

## 6. 게이트와 차례

| 차례 | 하는 일 | 남기는 곳·명령 |
| --- | --- | --- |
| 1. 계획 | 이 파일을 쓴다. 시험·배포 YAML·제품 코드는 고치지 않는다. | 이 파일, `docs(plan)` 커밋 |
| 2. 시험 | 새 시험 파일을 쓰고 기준 트리에서 ①②③④를 돌려 `## 실패 확인`을 채운다. 배포 YAML은 고치지 않는다. | `test(deploy)` 커밋, `## 실패 확인` |
| 3. 시험 리뷰 | 시험을 쓰지 않은 다른 세션이 계획·시험 diff·기준 트리 실패를 보고 `### 시험 리뷰`에 판정을 적는다. B등급이라 구현 리뷰는 없다. | `docs(review)` 커밋, `## 리뷰` |
| 4. 구현 | 네 파일 다섯 곳에 env 한 줄씩 넣고 새 시험·전체 글롭을 통과시킨다. 시험 파일은 고치지 않는다. 표본 M1~M4는 확인 뒤 되돌린다. | `fix(deploy)` 커밋, `## 시험 결과` |
| 5. 기록 | 감독이 `docs/PROGRESS.md`·갈래 기록과 R 번호를 정해 기록 커밋을 만든다. R 번호는 그때 정하고 이 계획에 미리 적지 않는다. | `docs(records)` 커밋 |

게이트 명령(각 역할 커밋 뒤):

```bash
node --test deploy/workloads/test/jobs-otel-service-name.test.mjs
node --test "deploy/workloads/test/*.test.mjs"
pnpm lint
python -X utf8 tools/doc-check/check_all.py
node tools/ci/roles-check.mjs --base origin/develop --head HEAD
```

- `roles-check`는 계획 커밋만 있을 때 뒤 역할(시험·리뷰·구현) 커밋이 없어 `구성` 실패가 정상이다. 시험·리뷰·구현 커밋이 쌓인 뒤 초록을 확인한다. `Batch-Grade`가 없으므로 A등급 구현 리뷰 검사는 돌지 않는다.
- Docker·통합 시험은 필요 없다. 이 묶음은 YAML과 `node --test`만 본다.
- `pnpm lint`는 뿌리 ESLint다. 새 시험 파일이 린트 범위 밖이더라도 기존 파일과 같은 모양을 지킨다.

## 실패 확인

2026-12-09, 기준 트리(계획 커밋 `6160e1bc7`, `deploy/jobs` YAML은 고치지 않은 상태)에서 새 시험 파일만 두고 저장소 뿌리에서 돌렸다. 구현 전 트리에서 실제로 실패한 것을 확인한 뒤 시험을 커밋한다(ADR-0281).

| 명령 | 결과 | 실패 까닭 |
| --- | --- | --- |
| `node --test deploy/workloads/test/jobs-otel-service-name.test.mjs` | 4개 중 2 통과·2 실패(①④ 통과, ②③ 실패) | ②는 `OTEL_SERVICE_NAME`이 없는 컨테이너 다섯 쌍을, ③은 같은 다섯 쌍의 값이 `undefined`임을 보고했다: `bot-review-assign.yaml / bot-review-assign / assign`, `access-review.yaml / access-review-sweep / access-review-sweep`, `access-log-purge.yaml / access-log-purge / access-log-purge`, `security-log-scan.yaml / waf-log-scan / waf-log-scan`, `security-log-scan.yaml / cloudtrail-audit-scan / cloudtrail-audit-scan` |
| `node --test "deploy/workloads/test/*.test.mjs"` | 43개 중 41 통과·2 실패 | 새 시험의 ②③만 실패했고 기존 배포 정적 시험 39개는 모두 통과했다(회귀 없음) |

- ①은 다섯 컨테이너를 찾아 통과했고(0개를 찾고 통과하는 거짓 통과가 아니다), ④는 항목이 없어 중복·`valueFrom`이 없으므로 통과했다. 계획 §5.3의 기대와 같다.
- ②③의 실패 까닭은 YAML 파싱 오류·경로 오류가 아니라 실제 결함(다섯 컨테이너 모두 `OTEL_SERVICE_NAME` 없음)이다. 배포 YAML·소스·다른 문서는 고치지 않았다.
- ①이 기준 트리에서 실패하면 시험의 스캔 경로·YAML 해석이 틀린 것이다. 0개를 찾고 통과하는 거짓 통과를 막는 것이 ①이므로, ①이 빨간 이유를 고친 뒤 다시 기준 트리 실패를 본다.
- ②③의 실패 까닭이 "OTEL_SERVICE_NAME 없음"이어야 한다. YAML 파싱 오류·파일 경로 오류로 실패하면 그 까닭을 먼저 고친다.
- 구현 담당은 구현 뒤 M1~M4 표본을 잠시 넣어 ②③④가 각각 잡는지 확인하고 되돌린다. 되돌린 뒤 `git diff -- deploy/jobs`가 다섯 줄 추가만인지 본다.

## 리뷰

### 계획 자체 점검

- 원인은 `telemetry-register.ts` 7~8행, 다섯 컨테이너의 `command`·`env` 줄, 차트 `_helpers.tpl` 130~131행으로 맞춰 봤다. 기준 트리에서 실제로 해석한 결과 다섯 컨테이너 모두 값이 없었다.
- 범위는 `deploy/jobs` 네 파일의 env 다섯 줄과 새 시험 파일 하나다. `freeze-*`·`research-export-purge`가 범위 밖임을 3.3절에 적었다.
- README는 고치지 않는다. 값은 매니페스트가 정하고 새 시험이 고정하며, README의 T4 목록은 저장소 밖 준비물만 다룬다.

### 시험 리뷰

- **받은 것**: 계획 파일 전체, 시험 커밋 `d54e8e3f7`의 `git diff 6160e1bc7..d54e8e3f7`(새 시험 `deploy/workloads/test/jobs-otel-service-name.test.mjs`와 계획의 `## 실패 확인`·담당 표), 새 시험 파일 전체, 정본 `packages/platform/src/telemetry-register.ts` 7~8행·`deploy/charts/peaket-service/templates/_helpers.tpl` 125~131행·`deploy/workloads/ops-svc/values.yaml` 6행·`deploy/jobs/README.md`, CI 글롭 `.github/workflows/tools-check.yml` 87행, 시험 지침 `.claude/skills/peaket-test-antipatterns/SKILL.md`의 TA-C01~C10·TA-V01~V15. 시험 담당의 설명은 받지 않고 바뀐 파일과 실행으로 확인했다.
- **돌린 명령과 결과**(작업 폴더 `D:/ticketpass/.claude/worktrees/fix-otel-cron-2026-12-09`, 2026-12-09 07:46~07:58 KST, Windows·Node v24.18.0):
  - `node --test deploy/workloads/test/jobs-otel-service-name.test.mjs` → **4개 중 2 통과·2 실패**. ①④가 통과하고 ②③이 실패했으며, ②는 빠진 다섯 쌍(`access-log-purge`·`access-review-sweep`·`assign`·`cloudtrail-audit-scan`·`waf-log-scan`)을, ③은 같은 다섯 쌍의 값이 `undefined`임을 보고했다. 계획 `## 실패 확인`과 같다.
  - `node --test "deploy/workloads/test/*.test.mjs"` → **43개 중 41 통과·2 실패**. 실패는 새 시험 ②③뿐이고 기존 배포 정적 시험 39개는 모두 통과했다(회귀 없음). 계획의 43·41·2와 같다.
  - 추적 파일을 고치지 않고 `.tmp-review` **사본**에서 변이를 확인한 뒤 지웠다(`git status` 깨끗). 계획한 다섯 줄을 넣은 사본은 4개 모두 통과했고, 한 컨테이너만 비운 사본은 ②③이, 값 `ops` 사본은 ③이, `valueFrom.secretKeyRef` 사본은 ③④가, 같은 env를 두 번 넣은 사본은 ④가 잡았다. 이미지를 `.../ops-svc@sha256:…`로 바꾼 사본도 4개 모두 통과했다(태그·다이제스트 모두 저장소 마디를 읽는다). YAML 0개·구문 오류·잡 두 개 삭제 사본은 4개 모두 실패해 0개 통과가 없었다.
  - 테스트는 `import.meta.url` 기준 경로와 루트 `yaml` 의존성만 쓰고 Docker·Helm을 부르지 않아, CI 우분투에서도 같은 명령으로 돈다. 이번 실행에서 환경 때문에 실패한 시험은 없었다.
- **지적 표**:

  | 번호 | 심각도 | 파일:줄 | 내용 | 고칠 쪽 |
  | --- | --- | --- | --- | --- |
  | (없음) | - | - | 지적 0건(아래 '확인했으나 문제 없음' 참조) | - |

  지적이 없어 RV 번호를 쓰지 않는다.

**확인했으나 문제 없음**

- **0개 통과를 막는다.** ①이 기대 다섯 쌍(`bot-review-assign`·`access-review`·`access-log-purge`·`security-log-scan` 둘)을 코드에 고정하고, ②③④가 쓰는 `requireScope()`가 개수 5를 다시 단언한다(74~82행). `deploy/jobs`가 비거나 파일·잡 이름이 바뀌면 ①이, 개수가 달라지면 ②③④도 빨개진다. 사본 확인에서 YAML 0개·잡 두 개 삭제 모두 4개가 실패했다.
- **YAML 해석 오류를 삼키지 않는다.** 모든 문서의 `doc.errors`를 단언하고(50~53행), 문자열 정규식으로 env를 찾지 않는다. 구문 오류 사본에서 4개 모두 "YAML 해석 오류"로 실패했고, 기준 트리 실패는 파싱·경로 오류가 아니라 실제 결함(다섯 컨테이너 모두 env 없음)이었다.
- **②③④가 다섯 컨테이너 전체를 돈다.** 제외 목록이 없고, ②③은 첫 실패에서 멈추지 않고 컨테이너마다 문제를 모아 마지막에 한 번에 단언한다(117~144행). ②가 존재를, ③이 값·`valueFrom`·이미지 이름을, ④가 중복·`valueFrom`·빈 값을 맡는다. ③과 ④는 서로 다른 각도라 한쪽이 다른 쪽을 가리지 않는다.
- **이미지 이름 파싱이 태그·다이제스트를 견딘다.** `imageRepository()`가 `@` 앞을 자르고 `/`의 마지막 마디에서 `:` 앞을 읽는다(88~95행). `ghcr.io/peaket/ops-svc:0.1.0`과 `ghcr.io/peaket/ops-svc@sha256:…` 사본이 모두 통과했다. T4에서 다이제스트로 고정해도 ③이 깨지지 않는다.
- **값 `ops-svc`의 근거가 맞다.** 다섯 이미지 이름이 `ops-svc`이고, `deploy/workloads/ops-svc/values.yaml` 6행이 `name: ops-svc`, `_helpers.tpl` 130~131행이 Deployment에 같은 이름을 넣는다. 시험은 값을 소스에서 가져오지 않고 글자로 고정했다.
- **시험 이름·ID·단언이 맞는다.** 네 이름 모두 `FIX-OTEL-CRON ①~④`를 달고 이름이 말하는 것을 실제로 단언한다. `skip`·`.only`·`retry`·고정 대기·`as any`·`as unknown as`·Docker/Helm 의존이 없다. 파일 스코프 캐시(`cached`)는 읽기 전용 스캔 결과라 시험끼리 상태를 바꾸지 않는다.
- **대상 밖 셋을 건드리지 않는다.** `freeze-calendar.yaml`·`freeze-guard.yaml`은 `command`에 선행 모듈이 없고 `research-export-purge.yaml`은 `psql`이라 스캔에 들어오지 않는다. ②③에 별도 제외 목록이 필요 없다.
- **새 잡·새 모양은 ①이 먼저 알린다(의도된 동작).** 새 텔레메트리 잡이 생기면 ①이 실패해 기대 목록과 ②③의 대상을 함께 늘리게 한다(계획 §5.2 101행). 스캔은 계획대로 `deploy/jobs` 바로 아래 `*.yaml`만 읽고, 지금 그 자리에 평면 YAML 다섯 컨테이너가 모두 있다. `.yml`·하위 폴더로 새 잡을 넣는 날에는 시험 범위를 넓혀야 하는데, 현재 계획 범위 밖이라 결함으로 세지 않는다.
- **CI에서 실제로 돈다.** `.github/workflows/tools-check.yml` 87행이 같은 글롭을 저장소 뿌리에서 돌리고, 루트 `yaml`은 설치 단계에서 들어온다. 새 파일은 그 글롭에 들며 건너뛰기 표시가 없다.
- **`## 실패 확인`이 정직하다.** 계획 커밋 `6160e1bc7` 기준 트리에서 돌린 명령·4개 중 2 통과·2 실패·빠진 다섯 쌍을 적었고 내 실행과 같다. 시험 커밋은 `deploy/jobs`를 바꾸지 않았다(`git diff 6160e1bc7..d54e8e3f7 -- deploy/jobs`가 비었다). 계획 §5.3의 기대(①④ 통과, ②③ 실패)와도 같다.

판정: 시험 고정 — 기준 커밋 `d54e8e3f7`

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_da83ffb7affe9rnWX9LzRBnCDD | deepseek-v4.1-flash | 2026-12-09T07:21+09:00 | 2026-12-09T07:40+09:00 |
| test | ses_da83099eaffeUjmrL6ZipZPgov | deepseek-v4.1-flash | 2026-12-09T07:40+09:00 | 2026-12-09T07:43+09:00 |
| review | ses_da82607eaffe1BqLwD4sht3Z2k | deepseek-v4.1-flash | 2026-12-09T07:46+09:00 | 2026-12-09T07:58+09:00 |
| impl | ses_da81fe36effenlXoUhYkjoZnxY | deepseek-v4.1-flash | 2026-12-09T08:00+09:00 | 2026-12-09T08:04+09:00 |

- 뒤 역할(test·review·impl)은 시작할 때 자기 줄을 더한다. 기록(`record`)은 표에 넣지 않는다. 시험·리뷰·구현은 서로 다른 세션이어야 하고, 리뷰 담당은 시험을 쓰지 않는다.

## 시험 결과

2026-12-09, 작업 폴더 `D:/ticketpass/.claude/worktrees/fix-otel-cron-2026-12-09`(가지 `fix/otel-cron-2026-12-09`), Windows·Node v24.18.0에서 돌렸다. 바꾼 것은 `deploy/jobs` 네 파일의 env 다섯 줄뿐이고(추가 5, 삭제 0), 시험 파일·소스·다른 매니페스트는 고치지 않았다.

| 명령 | 결과 |
| --- | --- |
| `node --test deploy/workloads/test/jobs-otel-service-name.test.mjs` | 4개 중 4 통과·0 실패(①②③④ 모두 통과) |
| `node --test "deploy/workloads/test/*.test.mjs"` | 43개 중 43 통과·0 실패(기존 배포 정적 시험 39개 포함, 회귀 없음) |
| `corepack pnpm lint` | 종료 코드 0 |
| `python -X utf8 tools/doc-check/check_all.py` | 오류 0, 경고 17(기존 경고) |

- `git diff -- deploy/jobs`는 네 파일 다섯 줄 추가뿐이다(`bot-review-assign`·`access-review`·`access-log-purge` 각 1줄, `security-log-scan`의 `waf-log-scan`·`cloudtrail-audit-scan` 2줄). 값은 다섯 곳 모두 `ops-svc`다.
- 변이 표본은 추적 파일이 아닌 `.tmp-impl` 사본에서만 돌리고 지웠다(`git status` 깨끗, 사본 미커밋). M1(한 곳만 정상)은 ②③, M2(값 `ops`)는 ③, M3(`valueFrom.secretKeyRef`)는 ③④, M4(같은 env 두 번)는 ④가 잡았다.
- YAML만 바꿨으므로 타입 검사·빌드는 돌리지 않았다(타입 검사 대상 코드 변경 없음).

## 기록과 다음

1. 시험 담당이 `deploy/workloads/test/jobs-otel-service-name.test.mjs`를 쓰고 `## 실패 확인`을 실제 결과로 채운다.
2. 시험 리뷰 담당이 `### 시험 리뷰`에 판정을 적어 시험을 고정한다. B등급이라 구현 리뷰는 없다.
3. 구현 담당이 네 파일 다섯 곳에 `OTEL_SERVICE_NAME: ops-svc`를 넣고 `## 시험 결과`를 채운다.
4. 감독이 기록 커밋에서 `docs/PROGRESS.md`·갈래 기록과 R 번호를 더하고, `roles-check`·`doc-check`·`pnpm lint`를 다시 돌린 뒤 `develop`에 합친다.
5. 합친 뒤 T4에서 `suspend: false`로 바꾸기 전에, 첫 Job 로그에 OTel 시작 오류(`OTEL_SERVICE_NAME이 없다`)가 없고 일회 진입점이 정상 종료 코드로 끝나는지 눈으로 확인한다. 이 묶음은 `suspend`를 풀지 않는다.
