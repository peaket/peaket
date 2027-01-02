# 변경 동결 달력(`deploy/calendar/`)

승인된 온세일 일정에서 앞으로 7일의 **변경 동결 창**을 계산해 두는 자리다. 정본은 [docs/devops.md](../../docs/devops.md) §8이고, 이 폴더의 JSON은 `freeze-calendar`가 만든다(사람이 고치지 않는다). 기능 F-02-3(OPS-320)의 동결 범위 로컬 구현이며, v1 배포 범위 밖이다(ADR-0373).

## 파일

| 파일 | 무엇 |
| --- | --- |
| `freeze.json` | 계산한 창 목록. `windows[]`(회차·규모·범위·오픈·시작·끝·자동 중단 시각·ArgoCD 창·Karpenter 예산), `deployableHoursNext7d{all,hotpath}`, 28일 오류 예산의 승격 잠금 `budgetLock`(ADR-0717). 10분마다 다시 그린다 |
| `rendered/argocd-windows.json` | AppProject 아홉에 걸 deny 창(UTC 크론·기간·`manualSync: true`). 실제 적용은 `CalendarApplier`(구간 5) |
| `rendered/karpenter-budgets.json` | 모든 NodePool에 걸 중단 예산 `nodes: "0"`. 실제 적용은 `NodePoolBudgetApplier`(구간 5) |
| `rendered/.gitkeep` | 산출물 폴더 자리만 남긴다. JSON 내용은 `.gitignore`로 뺀다 |

- 예산 잠금을 늘리거나 안정성 고침을 허락하는 사람의 결정은 여기가 아니라 `deploy/freeze/promotion-decisions.yaml`에 둔다(ADR-0726, 절차는 docs/runbooks/RB-23.md).
- 봇은 이 폴더 밖을 바꾸지 않는다(docs/devops.md §8.2 '봇 쓰기 범위'). 지난 창은 지우고, 오픈 시각이 7일 뒤보다 먼 회차는 넣지 않는다.
- 일정 파일(`ops-calendar/upcoming-onsales.json`)을 못 읽거나 30분 넘게 낡았으면 파일을 바꾸지 않는다(이미 걸린 창 유지). 이때 30분 경보 `FreezeCalendarStale`이 울리고, 2시간을 넘기면 `freeze-gate`가 운영 승격을 막는다.

## 배포 자리

| 파일 | 무엇 |
| --- | --- |
| `deploy/jobs/freeze-calendar.yaml` | CronJob `freeze-calendar`(10분, UTC). 같은 이미지의 `calendar` 명령을 부른다. **T4 전에는 `suspend: true`** |
| `deploy/jobs/freeze-guard.yaml` | CronJob `freeze-guard`(1분, UTC). 같은 이미지의 `guard` 명령을 부른다. **T4 전에는 `suspend: true`** |
| `deploy/jobs/freeze-rbac.yaml` | ServiceAccount 둘과 가드의 Rollout `get/list/watch/patch` ClusterRole·Binding. 다른 권한은 주지 않는다 |
| `deploy/jobs/freeze-data.yaml` | 가드가 마운트하는 ConfigMap `freeze-calendar-data`(`freeze.json`). 지금은 빈 달력 자리표시자이고, 롤아웃 목록 파일은 T4 전에 두지 않는다(풀면 종료 1) |

- 두 CronJob은 `PEAKET_ENV=prod`·`NODE_OPTIONS=--disable-sigusr1`·관제 풀(`peaket.io/pool=ops`)·`peaket-control`을 쓴다.
- `deploy/jobs`는 `deploy/projects/applicationsets.yaml`의 `peaket-jobs` Application이 `directory.recurse: true`로 적용한다.
- 이미지는 `services/freeze-calendar/Dockerfile`로 만든다(CI의 이미지 잡). `0.1.0`은 자리 표시이고 T4에서 서명된 다이제스트로 고정한다.

## 명령

```bash
# 로컬: 일정 파일 하나로 달력 한 번 그리기
PEAKET_FREEZE_SCHEDULE_FILE=./upcoming-onsales.json pnpm --filter @peaket/freeze-calendar start -- calendar
# 운영: S3(ops 버킷)에서 읽기
PEAKET_FREEZE_SCHEDULE_BUCKET=<버킷> PEAKET_FREEZE_SCHEDULE_KEY=ops-calendar/upcoming-onsales.json pnpm --filter @peaket/freeze-calendar start -- calendar
# 가드: 창의 자동 중단 시각(T-45분·T-15분)에 진행 중 롤아웃 중단(로컬은 파일 원천)
PEAKET_FREEZE_ROLLOUTS_FILE=./rollouts.json pnpm --filter @peaket/freeze-calendar start -- guard
# 승격 게이트만 보기
node tools/ci/freeze-gate.mjs --check --env prod --changed deploy/envs/prod/queue-svc.yaml --now 2026-11-24T10:00:00Z
```

## 환경 값

| 이름 | 필수 | 뜻 |
| --- | --- | --- |
| `PEAKET_FREEZE_SCHEDULE_FILE` | 로컬 하나 | 온세일 일정 파일 경로(로컬·시험) |
| `PEAKET_FREEZE_SCHEDULE_BUCKET`·`_KEY` | 운영 | S3 버킷과 키(기본 `ops-calendar/upcoming-onsales.json`) |
| `PEAKET_FREEZE_S3_ENDPOINT` | 아니오 | 로컬 AWS 흉내 서버(moto) 주소 |
| `PEAKET_FREEZE_ROOT` | 아니오 | 산출물을 쓸 저장소 루트(기본 현재 폴더) |
| `PEAKET_FREEZE_CALENDAR_FILE` | 아니오 | `freeze.json` 경로. 달력은 쓰기, 가드는 읽기(기본 `<루트>/deploy/calendar/freeze.json`) |
| `PEAKET_FREEZE_RENDER_DIR` | 아니오 | `rendered/` 경로(기본 `<루트>/deploy/calendar/rendered`). 절대 경로도 받는다 |
| `PEAKET_MIMIR_QUERY_URL` | prod | 28일 오류 예산을 읽는 Mimir 조회 주소(raw 테넌트). prod에서 없으면 시작하지 않는다. 다른 환경에서 비우면 잠금을 적지 않는다 |
| `PEAKET_FREEZE_ROLLOUTS_FILE` | 로컬 가드 | 롤아웃 목록 JSON(운영은 Argo Rollouts API, 구간 5) |
| `PEAKET_ENV` | 아니오 | `local`·`ci`·`demo`·`staging`·`prod`. 다른 값이면 시작하지 않는다 |

## 시험

```bash
pnpm --filter @peaket/freeze-calendar test
node --test tools/ci/freeze-gate.test.mjs
node --test tools/ci/f02-3-t3.test.mjs
```

## 아직 없는 것(구간 5, INF-020)

- S3 일정 파일을 쓰는 ops-svc 쪽 작업과 버킷·KMS·IAM
- ArgoCD AppProject 창·Karpenter NodePool 예산·Argo Rollouts 중단의 실제 어댑터와 서명된 다이제스트
- `freeze.json`을 Git에 올리는 봇. 예산 잠금은 앞 실행의 `freeze.json`에서 상태를 이어 가므로, 그 봇이 앞의 파일도 작업 폴더에 받아 두어야 한다. 그 전에는 Mimir를 읽지 못한 실행이 늘 '모름'으로 잠근다
- `deploy/calendar/freeze.json`을 ConfigMap으로 옮기는 어댑터와 두 CronJob의 `suspend` 해제
- `freeze_*` 지표의 Pushgateway 노출과 실제 Prometheus 계열

Docker·kind 없이 도는 로컬 시험은 계산·렌더·게이트·중단 판정과 배포 매니페스트 계약까지다.
