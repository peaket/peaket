# research-export-purge

F-04-19 연구 내보내기 거절·경보 메타데이터(`research_export_denial`)를 **90일 보존**한 뒤 지우는 일일 CronJob이다.
소유자 결정(2026-11-27): `ops_app`에는 `research_export_denial` DELETE를 주지 않고, 전용 `ops_research_purger`만 함수를 실행한다.

## 적용
- 파일: `deploy/jobs/research-export-purge.yaml` (CronJob `research-export-purge`, 매일 04:15 UTC), `deploy/jobs/ops-research-purge-secrets.yaml`(ExternalSecret).
- 이 디렉터리는 Helm 릴리스가 아니라 정적 매니페스트다. `deploy/projects/applicationsets.yaml`의 `peaket-jobs` Application이 `path: deploy/jobs`·`directory.recurse: true`로 이 디렉터리를 적용한다.
- `concurrencyPolicy: Forbid`, `backoffLimit: 2`, `activeDeadlineSeconds: 300`, `successfulJobsHistoryLimit: 3`.

## Secret·로그인 역할
- `ops-research-purge-secrets` ExternalSecret이 `peaket-secrets` ClusterSecretStore의 `peaket/research-purge/database-url`을 읽어 `ops-research-purge-secrets` Secret을 만든다. Pod는 그 Secret의 `PEAKET_RESEARCH_PURGE_DATABASE_URL` 키만 받는다. DSN을 env·Git에 직접 넣지 않는다.
- DSN의 로그인 역할은 `ops_research_purge_login`이다. 0041이 `GRANT ops_research_purger TO ops_research_purge_login`과 스키마 USAGE를 주며, 로그인 역할에는 표 권한을 주지 않는다. Job은 `SET ROLE ops_research_purger` 뒤 `SELECT public.research_export_denial_purge();`를 실행한다.
- `ops_app`은 이 Job에 쓰지 않는다. 0041이 PUBLIC·`ops_app`의 함수 EXECUTE와 `research_export_denial` DELETE를 회수한다.

## 이미지 다이제스트
- 동결 로컬은 `postgres:18-alpine` 태그를 쓴다.
- 승격할 때는 `docker buildx imagetools inspect postgres:18-alpine --format '{{json .Manifest.Digest}}'`로 다이제스트를 확인하고, 매니페스트의 `image`를 `postgres@sha256:<digest>`로 바꾼 승격 PR을 만든다. `gitops-check`는 staging·prod 값의 태그를 거부하므로 태그를 남기지 않는다.
- 확인한 다이제스트와 승격 커밋을 `docs/review/measurements/` 또는 승격 PR 본문에 남긴다.

## 함수 소유자 확인(0041과 함께)
`SECURITY DEFINER` 함수는 소유자의 권한으로 `research_export_denial`을 지운다. 소유자에게 DELETE가 없으면 Job은 `permission denied`로 실패한다.

```sql
-- 함수 소유자
SELECT pg_get_userbyid(p.proowner) AS owner
FROM pg_proc p
WHERE p.oid = 'public.research_export_denial_purge()'::regprocedure;

-- 소유자가 research_export_denial DELETE를 갖는지
SELECT has_table_privilege(
  (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid = 'public.research_export_denial_purge()'::regprocedure),
  'public.research_export_denial',
  'DELETE'
);
```

0041은 함수를 만든 직후 같은 확인을 `DO` 블록으로 한 번 한다. 마이그레이션 역할이 DELETE를 잃었거나 함수 소유자를 바꿔야 하면, 출시 전에 전용 owner 역할(예: `ops_research_purge_owner`)을 만들고 다음을 적용한다.

```sql
-- 전용 owner 역할이 research_export_denial DELETE를 갖는다는 전제
ALTER FUNCTION public.research_export_denial_purge() OWNER TO ops_research_purge_owner;
```

이 owner 역할은 로그인하지 않고(`NOLOGIN`), 함수 소유권만 갖는다. `ops_research_purger`는 여전히 함수 EXECUTE만 갖는다.

## 확인
- 성공: Job 로그에 `research_export_denial_purge`가 돌려준 삭제 행 수가 한 줄로 남는다.
- 실패: `permission denied`면 함수 소유자 DELETE·`SET ROLE` 멤버십을, `function ... does not exist`면 0041 적용 여부를 본다.

# freeze-calendar·freeze-guard (F-02-3)

변경 동결 달력(F-02-3, OPS-320)의 배포 자리다. 정본은 [docs/devops.md](../../docs/devops.md) §8.1·§8.2이고, 산출물 경로는 [deploy/calendar/README.md](../calendar/README.md)다.

- 파일: `freeze-calendar.yaml`(CronJob 10분), `freeze-guard.yaml`(CronJob 1분), `freeze-rbac.yaml`(ServiceAccount 둘·Rollout 읽기/중단 ClusterRole), `freeze-data.yaml`(가드가 마운트하는 달력 ConfigMap).
- 두 CronJob은 같은 이미지의 `calendar`·`guard` 명령을 부르고 `PEAKET_ENV=prod`·`NODE_OPTIONS=--disable-sigusr1`·관제 풀(`peaket.io/pool=ops`)·`peaket-control`을 쓴다.
- **T4(INF-020) 전에는 둘 다 `suspend: true`다.** 실제 S3·ArgoCD·Karpenter·Argo Rollouts 어댑터와 서명된 이미지 다이제스트가 준비되면 `suspend`를 풀고 `freeze-calendar-data`를 실제 달력으로 채운다.
- 정적 시험: `node --test tools/ci/f02-3-t3.test.mjs`.

# 후보 계산 스케줄러 — CronJob을 두지 않는다(F-04-19, 2026-12-03)

F-04-19의 후보 계산 스케줄러는 `ops-svc` 프로세스 안의 1시간 타이머(`startFraudClusterCandidateSweep`)로 돈다. 그래서 이 디렉터리에 별도 CronJob을 만들지 않는다.

- **동작**: `PEAKET_INV_FORENSICS_CLI`(inv-forensics `dist/main.js` 경로)와 `PEAKET_CORE_HTTP_URL`이 모두 있을 때만 켠다. T+60분에 판 1, 판매 종료(공연 시작 24시간 전)까지 1시간마다 판을 더하고, 판마다 `FraudClusterRunService.runOnce`가 후보 계산을 한다. 판매 종료 뒤에는 새 판을 만들지 않는다.
- **왜 CronJob이 아닌가**: 판을 더하는 주기가 회차의 판매 시작·종료에 붙어 있어 고정 cron으로 표현하기 어렵고, `peaket-jobs`의 CronJob은 ops-svc와 별도 파드라 스케줄러의 진행 중 잠금·마지막 판 기억을 공유하지 못한다. in-process 타이머가 같은 `FraudClusterRunService`·저장소를 쓴다.
- **CLI 자리(2026-12-03, ADR-0403 결정 1)**: 스케줄러가 CLI를 자식 프로세스로 띄우므로 CLI는 ops-svc 컨테이너 안에 있어야 한다. `services/ops-svc/Dockerfile`이 inv-forensics를 함께 빌드해 실행 이미지의 `/opt/inv-forensics`에 굽는다. 운영 값은 `PEAKET_INV_FORENSICS_CLI=/opt/inv-forensics/dist/main.js`다. 이 값은 이미지에 굽지 않고 아래 T4 (1)과 함께 배포 값이 넣는다(구우면 ClickHouse 자격 없이 스케줄러가 저절로 켜진다). 같은 CLI의 단독 이미지 `peaket/inv-forensics`(`services/inv-forensics/Dockerfile`, 기본 명령 `node dist/main.js`, 예: `docker run <이미지> node dist/main.js freeze …`)는 조사 담당자의 일회 재계산·고정 확인과 CI 이미지 빌드 시험용이다. 정적 시험: `node --test tools/ci/inv-forensics-image.test.mjs`.
- **T4로 남긴 것**: (1) 실제 ClickHouse `inv_reader` URL·자격과 `PEAKET_INV_FORENSICS_CLI` 경로 주입(ops-svc 배포 값). (2) 승격 이미지 다이제스트 고정(ops-svc·inv-forensics). (3) 실제 회차로 T+60·1시간·판매 종료 중단 확인.
- **나중에 CronJob으로 나눌 때**: `peaket-jobs` recursive Application이 이 디렉터리를 그대로 적용하므로, 위 T4가 풀리고 일회 실행 진입점(`node dist/... tick`)이 생기면 `suspend: true`로 먼저 넣고 실제 동기화·실행을 확인한 뒤 `suspend`를 푼다. 그때도 `concurrencyPolicy: Forbid`와 `activeDeadlineSeconds`를 둔다.
- **시험**: `services/ops-svc/test/inv-forensics-cli.test.ts`·`investigation-cluster-scheduler.test.ts`가 가짜 spawn·가짜 시계로 CLI 인자·시간 제한·T+60·1시간 판 더하기·자동 재시도·판매 종료 중단을 본다. 실제 ClickHouse·S3·클러스터는 부르지 않는다.
