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
- **규칙 돌려 보기(ADR-0701)**: 같은 CLI의 `trial`·`rules` 명령을 쓴다. CLI 경로가 없으면 꺼진 환경과 같다. 끄려면 `PEAKET_FRAUD_RULE_TRIAL`을 `off`로 둔다(비우면 켜짐, 모르는 값이면 꺼짐). 조사 기록의 보존 `PEAKET_INV_KEEP_REDUCED`(비우면 원래 IP 30일·나머지 1년)는 파기 작업, 적재 작업자와 같은 값을 준다(ADR-0700).
- **CLI 자리(2026-12-03, ADR-0403 결정 1)**: 스케줄러가 CLI를 자식 프로세스로 띄우므로 CLI는 ops-svc 컨테이너 안에 있어야 한다. `services/ops-svc/Dockerfile`이 inv-forensics를 함께 빌드해 실행 이미지의 `/opt/inv-forensics`에 굽는다. 운영 값은 `PEAKET_INV_FORENSICS_CLI=/opt/inv-forensics/dist/main.js`다. 이 값은 이미지에 굽지 않고 아래 T4 (1)과 함께 배포 값이 넣는다(구우면 ClickHouse 자격 없이 스케줄러가 저절로 켜진다). 같은 CLI의 단독 이미지 `peaket/inv-forensics`(`services/inv-forensics/Dockerfile`, 기본 명령 `node dist/main.js`, 예: `docker run <이미지> node dist/main.js freeze …`)는 조사 담당자의 일회 재계산·고정 확인과 CI 이미지 빌드 시험용이다. 정적 시험: `node --test tools/ci/inv-forensics-image.test.mjs`.
- **T4로 남긴 것**: (1) 실제 ClickHouse `inv_reader` URL·자격과 `PEAKET_INV_FORENSICS_CLI` 경로 주입(ops-svc 배포 값). (2) 승격 이미지 다이제스트 고정(ops-svc·inv-forensics). (3) 실제 회차로 T+60·1시간·판매 종료 중단 확인.
- **나중에 CronJob으로 나눌 때**: `peaket-jobs` recursive Application이 이 디렉터리를 그대로 적용하므로, 위 T4가 풀리고 일회 실행 진입점(`node dist/... tick`)이 생기면 `suspend: true`로 먼저 넣고 실제 동기화·실행을 확인한 뒤 `suspend`를 푼다. 그때도 `concurrencyPolicy: Forbid`와 `activeDeadlineSeconds`를 둔다.
- **시험**: `services/ops-svc/test/inv-forensics-cli.test.ts`·`investigation-cluster-scheduler.test.ts`가 가짜 spawn·가짜 시계로 CLI 인자·시간 제한·T+60·1시간 판 더하기·자동 재시도·판매 종료 중단을 본다. 실제 ClickHouse·S3·클러스터는 부르지 않는다.

# access-review-sweep — 접속기록 하루 탐지(F-06-5 OPS-275)

접속기록 매일 이상 탐지(FR-064, internal-management-plan §4.2)를 돌리는 CronJob이다. 결정은 [ADR-0405](../../docs/adr/0405-access-review-sources-and-runner.md) 결정 5다.

- 파일: `access-review.yaml`(ConfigMap `access-review-policy`, ExternalSecret `ops-access-review-secrets`, CronJob `access-review-sweep`, 매일 16:00 UTC = 01:00 KST [가정]). 셋 다 `platform` 네임스페이스다.
- 명령: ops-svc 이미지의 일회 진입점 `node --import @peaket/platform/telemetry/register dist/jobs/access-review-sweep.js`(package.json `access-review:sweep`). 끝 코드 0 성공·건너뜀, 1 탐지 실패, 2 설정 오류.
- 결과: ops DB `access_review_run`에 한 줄씩 남는다. 지표 `access_review_*`는 상시 ops-svc 파드가 이 표를 읽어 내고, 경보는 `deploy/platform/observability/alerts/access-review.yaml`이다(26시간 무성공·실패·월말 미완료 SEV3).
- 정책 값: `workSchedule`(근무 일정 JSON, 관리 책임자)과 `allowedCidrs`(허용 IP, 플랫폼 책임자, gw-ops `peaket-ops-allow`의 `cidrs`와 같은 값)은 `<운영 전 지정>`이라 저장소에서는 비어 있다. 비어 있으면 `OFF_HOURS`·`OUTSIDE_IP`를 건너뛰고 실행 기록의 `rules_unconfigured`에 남는다.
- **T4 전에는 `suspend: true`다.** 풀기 전에 할 일: (1) 서명된 ops-svc 이미지 다이제스트로 `image`를 고정한다. (2) Secrets Manager `peaket/ops-access-review/database-url`에 `ops_app` 멤버 로그인 역할의 DSN을 넣는다. (3) `platform` 네임스페이스 → identity-svc 업무 gRPC(`AdminAccountService/ListAdminAccounts`)와 ops DB로 가는 메시·네트워크 허용을 더한다. (4) `deploy/workloads/ops-svc/values.yaml`의 `service.env`에 `PEAKET_ACCESS_REVIEW_RUNNER: cronjob`을 같은 커밋에 넣어 앱 안 하루 타이머를 끈다(겹쳐도 결과는 같지만 일을 두 번 한다). `tools/ci/ops-275-t3.test.mjs`가 이 짝을 본다.
- 정적 시험: `node --test tools/ci/ops-275-t3.test.mjs`.

# access-log-purge — 접속기록 보존 끝 파기(F-06-5 OPS-275 잔여)

`admin_data_access`의 `retain_until`(접근 + 2년)이 지난 행을 감사 사슬을 깨지 않고 지우는 CronJob이다. 설계는 `docs/review/plans/W8-audit2b.md` §6 'T4 설계', 표·역할은 ops 마이그레이션 0056, 정본 서술은 `docs/data.md` '관리 계정 개인정보 열람·내려받기 기록'의 '파기'다.

- 파일: `access-log-purge.yaml`(ExternalSecret `ops-audit-purge-secrets`, CronJob `access-log-purge`, 매일 19:30 UTC = 04:30 KST [가정]). 명령은 ops-svc 이미지의 `dist/jobs/access-log-purge.js`(package.json `access-log:purge`).
- 순서(한 트랜잭션): 체인 `ADMIN_DATA_ACCESS_PURGED` → `admin_data_access_purge` 행 → `admin_data_access` 행 지우기. 커밋 전에 실패하면 아무것도 남지 않고 다음 실행이 다시 한다. 체인 검증은 행이 없으면 파기 기록의 행 해시로 대조한다.
- 역할: DSN의 로그인 역할은 `ops_audit_purge_login`(표 권한 없음)이고 작업이 트랜잭션마다 `SET LOCAL ROLE ops_audit_purge`를 한다. `ops_app`은 `admin_data_access`를 고치거나 지우지 못한다.
- **첫 배포는 드라이런**(`PEAKET_ACCESS_LOG_PURGE_DRY_RUN: "true"`, 대상 수만 센다)이고, **T4 전에는 `suspend: true`다.** 풀기 전에: (1) 서명된 ops-svc 이미지 다이제스트 고정 (2) Secrets Manager `peaket/ops-audit-purge/database-url`에 `ops_audit_purge_login` DSN(비밀번호는 출시 때 정한다) (3) `platform` → ops DB 네트워크 허용. 실제로 지우는 것은 드라이런 결과(`admin_data_access_purge_run.candidates`)를 본 뒤 값을 `"false"`로 바꾸는 별도 커밋이다.
- 지표·경보: 상시 ops-svc 파드가 `admin_data_access_purge_run`을 읽어 `admin_data_access_purge_runs_total{result}`·`admin_data_access_purged_total`·`admin_data_access_purge_last_success_timestamp_seconds`를 낸다. 한 번이라도 성공한 뒤 26시간 넘게 성공이 없으면 SEV2, 실패 실행이 생기면 SEV2(`deploy/platform/observability/alerts/access-review.yaml`). 한 번도 돌지 않은 환경은 울리지 않으므로, 켠 뒤 첫 성공을 눈으로 확인한다.
- 같은 실행이 이어서 기관에 낸 제출 파일(`compliance_document`의 `SUBMISSION_FILE`과 버킷의 파일)을 제공 대장과 같은 기한에 지운다(ops 0107·0108, ADR-0579). 풀기 전에 `PEAKET_COMPLIANCE_BUCKET`을 실제 이름으로 바꾸고, ServiceAccount `access-log-purge`에 그 버킷의 `s3:ListBucketVersions`·`s3:DeleteObjectVersion`만 준다. 시험은 `services/ops-svc/test-int/request-file-purge.int.test.ts`.
- 기관이 보낸 요청서·허가서 원본과 요청 행의 대상자 값도 같은 기한에 이어서 지운다(ops 0109·0118·0119). 버킷에 Object Lock을 걸면 이 파기가 실패한다(docs/infra.md §9 '법정 원본 버킷').
- 신고기관 공문 요청의 원본·대상자 값·제출 파일·제공 대장과 게시물 통보의 공문 원본·조치 결과서는 3년에, 끝난 보전 표시 원장도 3년에 이어서 지운다(ops 0120~0122).
- 같은 실행이 이어서 기관 제공 대장 `provision_ledger`도 지운다(ops 0086): 통신사실확인자료는 제공한 날부터 7년, 통신이용자정보는 1년, 신고기관에 낸 기록은 제출한 때부터 3년. 보전 표시(`retention_hold`, ADR-0586)가 걸린 자료 요청의 줄은 남기고, 지운 줄마다 체인에 `PROVISION_LEDGER_PURGED`를 남긴다. 실패하면 같은 실행 기록 표에 FAILURE가 남아 같은 경보가 울린다. 시험은 `services/ops-svc/test-int/provision-ledger-purge.int.test.ts`.
- 정적 시험: `node --test tools/ci/ops-275-t3.test.mjs`(⑥). DB 시험: `services/ops-svc/test-int/access-log-purge.int.test.ts`.

# security-log-scan — WAF 로그·CloudTrail 보안 감사 스캔(F-09-6 T1, BOT-140)

WAF 로그와 CloudTrail 이벤트를 읽어 창 안 건수를 Pushgateway 지표로 내는 CronJob 둘이다. 결정은 [ADR-0441](../../docs/adr/0441-security-log-detection-scan-and-cloudtrail-alerts.md)이고, 대응 절차는 [RB-42](../../docs/runbooks/RB-42.md)다.

- 파일: `security-log-scan.yaml`(ServiceAccount `security-log-scan`, ConfigMap `security-audit-rules`, CronJob `waf-log-scan` 5분·`cloudtrail-audit-scan` 1분). 셋 다 `platform` 네임스페이스다.
- 명령: ops-svc 이미지의 일회 진입점 `node --import @peaket/platform/telemetry/register dist/jobs/security-log-scan.js`(package.json `security-audit:scan`), `--source=waf|cloudtrail`·`--rules=/etc/peaket/security-audit/rules.json`·`--pushgateway=$(PEAKET_PUSHGATEWAY_URL)`. 끝 코드 0 성공(새 이벤트 0 포함), 1 읽기·밀기 실패, 2 설정·규칙 오류다.
- WAF는 S3 로그만 읽고(ADR-0139 결정 8) CloudTrail은 `LookupEvents`로 계정의 기본 이벤트 기록(90일)만 읽는다. 결과는 Pushgateway 그룹 `job=security-audit`, `source=waf|cloudtrail`로 밀고, 경보 17개는 `deploy/platform/observability/alerts/security-audit.yaml`이 낸다.
- 값: `PEAKET_WAF_LOG_BUCKET`·`PEAKET_WAF_LOG_PREFIX`·`PEAKET_WAF_LOG_REGION`·`PEAKET_CLOUDTRAIL_REGIONS`·`PEAKET_BREAK_GLASS_ROLE_ARN`·`PEAKET_PROTECTED_KMS_KEY_IDS`·`PEAKET_PROTECTED_BUCKET_NAMES`·`PEAKET_OPS_SECURITY_GROUP_IDS`·`PEAKET_PUSHGATEWAY_URL`. 계정 값은 저장소에 두지 않고 환경 값으로만 받는다.
- 규칙 자리 값(`PEAKET_BREAK_GLASS_ROLE_ARN`·`PEAKET_PROTECTED_KMS_KEY_IDS`·`PEAKET_PROTECTED_BUCKET_NAMES`·`PEAKET_OPS_SECURITY_GROUP_IDS`)은 비면 그 규칙만 꺼진다(`security_audit_rule_enabled=0`).
- **필수 설정**은 스캔 공통 `PEAKET_PUSHGATEWAY_URL`, WAF `PEAKET_WAF_LOG_BUCKET`, CloudTrail `PEAKET_CLOUDTRAIL_REGIONS`이다. 없거나 틀리면 일회 진입점이 **끝 코드 2**로 멈춘다. WAF 스캔은 버킷 없이 규칙을 평가하지 않고, CloudTrail 스캔은 지역 목록 없이 시작하지 않는다. `PEAKET_WAF_LOG_PREFIX`·`PEAKET_WAF_LOG_REGION`은 기본값(`""`·`ap-northeast-2`)이 있다.
- **T4 전에는 두 CronJob 모두 `suspend: true`다.** 풀기 전에 할 일: (1) 서명된 ops-svc 이미지 다이제스트로 `image`를 고정한다. (2) WAF 로그 버킷·KMS 키 ARN과 CloudTrail 지역을 넣고 `infra/modules/security-audit`로 IAM 역할·Pod Identity를 만든다(`infra/stacks/staging/security-audit.tf`의 `enable_security_audit`·`enable_security_audit_pod_identity`). (3) Pushgateway를 배포하고 `PEAKET_PUSHGATEWAY_URL`을 실제 주소로 바꾼다. (4) 보호 KMS 키·버킷·ops 보안 그룹·비상 접근 역할 값을 넣는다. (5) 첫 실행 뒤 `security_audit_scan_last_success_timestamp_seconds`와 경보 발생을 눈으로 확인한다.
- 정적 시험: `node --test tools/ci/f09-6-t1.test.mjs`(AWS·Docker 없이).

# alert-hygiene-report — 월간 경보 위생 보고(F-01-11-close, OPS-140)

플랫폼 네임스페이스의 CronJob `alert-hygiene-report`가 매달 1일 09:00 KST [가정]에 지난달(KST) 경보 위생 보고를 만들어 운영 이슈 저장소(데모에서는 `peaket/peaket`)의 `alert-hygiene` 라벨 `[경보 위생] YYYY-MM` 이슈로 올린다. 정본은 [docs/observability.md](../../docs/observability.md) §5 '경보 위생 보고'·[docs/features/control-tower.md](../../docs/features/control-tower.md) §8이고, 정적 시험은 `node --test tools/ci/f011c-report.test.mjs`다.

- 파일: `alert-hygiene-report.yaml`(ServiceAccount `alert-hygiene-report`, ExternalSecret `alert-hygiene-report-secrets`, CronJob `alert-hygiene-report`). 셋 다 `platform` 네임스페이스다.
- 명령: ops-svc 이미지의 일회 진입점 `node --import @peaket/platform/telemetry/register dist/jobs/alert-hygiene-report.js`. 끝 코드 0 성공, 1 ops-svc 읽기 경로·GitHub 호출 실패, 2 설정 빠짐이다.
- ops-svc는 이 작업 전용 읽기 전용 경로 `GET /internal/v1/ops-alerts/hygiene?month=YYYY-MM`을 열고, 전용 Bearer(`PEAKET_ALERT_HYGIENE_TOKEN`)가 맞을 때만 그달 집계를 돌려준다. ops-svc는 GitHub 쓰기 토큰을 갖지 않는다.
- **T4 전에는 `suspend: true`다(위생).** 풀기 전에: (1) 서명된 ops-svc 이미지 다이제스트 고정 (2) Secrets Manager `peaket/ops-alert-hygiene/token`·`peaket/github-app/alert-hygiene/*`(앱 ID·설치 ID·개인 키) 채우기 (3) GitHub 앱 설치와 운영 이슈 저장소 정하기 (4) platform → core(ops-svc REST)·GitHub 아웃바운드 메시 허용 (5) 첫 실행 뒤 이슈 본문과 `alert-hygiene` 라벨을 눈으로 확인한다.

# ci-signal-scan — CI 가지 신호 수집(F-01-11-pipeline, OPS-140)

플랫폼 네임스페이스의 CronJob `ci-signal-scan`이 5분마다 GitHub Actions 실행 기록을 읽어 `develop`·`main`·`release/*` 가지 상태와 수집기 신선도를 Pushgateway 그룹 `job=ci-signal`로 민다. 소유자 결정 B-1(2026-12-11)대로 GitHub는 읽기만 하고, GitHub 장애는 마지막 밀기 시각의 `stale` 경보로 본다. 정본은 [docs/observability.md](../../docs/observability.md) §5 SEV3·[docs/devops.md](../../docs/devops.md) §13이고, 경보는 `deploy/platform/observability/alerts/ci-signal.yaml`(`ci_branch_broken_30m`·`ci_signal_stale`), 절차는 [RB-43](../../docs/runbooks/RB-43.md)이다.

- 파일: `ci-signal-scan.yaml`(ServiceAccount `ci-signal-scan`, ExternalSecret `ci-signal-scan-secrets`, CronJob `ci-signal-scan` 5분). 셋 다 `platform` 네임스페이스다.
- 명령: ops-svc 이미지의 일회 진입점 `node --import @peaket/platform/telemetry/register dist/jobs/ci-signal-scan.js`(package.json `ci-signal:scan`). 끝 코드 0 성공, 끝 코드 1 GitHub·Pushgateway 호출 실패, 끝 코드 2 설정 빠짐·꼴 오류다.
- 지표: `ci_branch_failing_seconds`·`ci_branch_last_success_timestamp_seconds`·`ci_branch_last_run_duration_seconds`·`ci_signal_last_success_timestamp_seconds`. 라벨은 `repo`·`branch`(·`conclusion`)뿐이고 토큰·URL·IP는 넣지 않는다.
- 값: `PEAKET_PUSHGATEWAY_URL`(상수), `PEAKET_GITHUB_REPOS`(기본 `peaket/peaket`), `PEAKET_CI_BRANCHES`(기본 `develop,main`), `PEAKET_CI_RELEASE_PREFIXES`(기본 `release/`), `PEAKET_CI_SIGNAL_TOKEN`(Secrets Manager `peaket/ci-signal/github-token`, 읽기 전용 `Actions: read`·`Metadata: read`).
- **T4 전에는 `suspend: true`다.** 풀기 전에: (1) 서명된 ops-svc 이미지 다이제스트 고정 (2) Secrets Manager 토큰 채우기 (3) platform → GitHub(443)·observability(Pushgateway 9091) 아웃바운드 허용 (4) 첫 실행 뒤 `ci_signal_last_success_timestamp_seconds`와 `job=ci-signal` 그룹을 확인한다.
- 정적 시험: `node --test tools/ci/ci-signal.test.mjs`.

# ops-record-export — 운영 명령, CS 건, 단계별 목표 내보내기(ADR-0703, ADR-0726)

회차마다 운영 명령의 사건, 회차를 아는 CS 건, 판매 시작 시간대의 단계별 요청과 실패를 분석 수집 버킷에 쓰는 CronJob이다. 정본은 [docs/features/analytics.md](../../docs/features/analytics.md) §3.2다.

- 파일: `ops-record-export.yaml`(ServiceAccount와 CronJob `ops-record-export`, 30분마다 [가정]). R0 마감(판매 시작 90분 뒤) 전에 한 번은 돈다.
- 명령: `node --import @peaket/platform/telemetry/register dist/jobs/ops-record-export.js`(package.json `ops-record:export`). 끝 코드 0 성공, 1 실패한 회차가 있음, 2 설정 오류.
- 결과: `ops-command/<회차 ID>-<내용 해시>.jsonl`, `ops-case/<회차 ID>-<내용 해시>.jsonl`, `ops-slo/<회차 ID>-<내용 해시>.jsonl`. 사유 글, 계정, 대상 번호는 없다.
- **T4 전에는 `suspend: true`다.** 푸는 조건은 아래 fraud-summary-export와 같고, 쓰기 역할은 `ops-command/*`·`ops-case/*`·`ops-slo/*`의 `s3:PutObject`만 준다. 이 파드에서 core-svc와 observability의 Prometheus로 나가는 통신도 열어야 단계별 목표가 나온다.
- 정적 시험: `node --test tools/ci/ops-record-export-cronjob.test.mjs`. 끝에서 끝까지: `services/ops-svc/test-int/incidents.int.test.ts`.

# fraud-summary-export — 부정 예매 요약 내보내기(LCH-330)

부정 예매 사건을 회차 × 사유 범주의 수로 줄여 분석 수집 버킷에 쓰는 CronJob이다. 정본은 [docs/features/analytics.md](../../docs/features/analytics.md) §3.2, 결정은 [ADR-0526](../../docs/adr/0526-research-export-silver-mapping-and-fraud-summary-producer.md)이다.

- 파일: `fraud-summary-export.yaml`(ServiceAccount와 CronJob `fraud-summary-export`, 매일 00:00 UTC = 09:00 KST [가정]). R3 마감(영업일 10:00 KST) 전에 끝나야 그날 마감에 쓰인다.
- 명령: ops-svc 이미지의 일회 진입점 `node --import @peaket/platform/telemetry/register dist/jobs/fraud-summary-export.js`(package.json `fraud-summary:export`). 끝 코드 0 성공(쓸 회차 0 포함), 1 읽기·쓰기 실패가 하나라도 있음, 2 설정 오류.
- 결과: `ops-fraud-summary/<회차 ID>-<실행 시각>.jsonl`. 계정·사건 ID는 없다. 같은 날 다시 돌려도 staging이 가장 늦은 줄 하나만 쓴다(ADR-0470 결정 3).
- 값: `PEAKET_ANALYTICS_INTAKE_BUCKET`(운영)과 `PEAKET_ANALYTICS_INTAKE_DIR`(local) 가운데 꼭 하나. `PEAKET_DATABASE_URL`은 Secret `ops-svc-secrets`에서 받는다.
- **T4 전에는 `suspend: true`다.** 풀기 전에: (1) 서명된 ops-svc 이미지 다이제스트 고정 (2) 버킷 `peaket-analytics-intake`와, 이 서비스 계정에 `ops-fraud-summary/*`의 `s3:PutObject`만 주는 Pod Identity 역할 (3) ops DB·S3 네트워크 허용 (4) 버킷을 읽는 마감 실행기의 배포(아래 'close-runner').
- 정적 시험: `node --test tools/ci/fraud-summary-export-cronjob.test.mjs`. 끝에서 끝까지: `services/ops-svc/test-int/fraud-summary-export.int.test.ts`.

# close-runner — 분석 마감 실행기 (OPS-240, LCH-330)

`data` 네임스페이스의 CronJob `close-runner`가 10분마다 [가정] 수집 버킷의 새 파일을 브론즈에 싣고, 예정이 지난 회차의 마감 단계(R0~R3)와 매일 쌓기를 dbt로 처리한다. 정본은 [docs/features/analytics.md](../../docs/features/analytics.md) §3.2·§4이고, 결정은 [ADR-0526](../../docs/adr/0526-research-export-silver-mapping-and-fraud-summary-producer.md) 11~15다.

- 파일: `deploy/jobs-data/close-runner.yaml`(ServiceAccount, ExternalSecret `close-runner-secrets`, CronJob). 이 폴더와 나눈 까닭은 배포하는 프로젝트가 달라서다. `peaket-jobs-data` Application(data 프로젝트)이 적용하고, 그 폴더가 든 출시 태그로 `targetRevision`을 올릴 때 처음 적용된다.
- 이미지: `services/close-runner/Dockerfile`. dbt(`data/uv.lock`)와 모델(`data/`)을 함께 담는다. 뿌리 파일 시스템은 읽기 전용이고 dbt는 `/tmp`에만 쓴다.
- 끝 코드: 0 성공, 1 수집·마감 실패(다음 실행이 다시 한다), 2 설정 오류. 버킷이 답하지 않으면 마감을 시작하지 않는다.

| 값 | 뜻 |
| --- | --- |
| `PEAKET_CLOSE_INTAKE_BUCKET` | 수집 버킷 `peaket-analytics-intake`. local·ci 밖에서 없으면 끝 코드 2로 멈춘다. 폴더 `PEAKET_CLOSE_INTAKE_DIR`은 local용이고 버킷과 함께 줄 수 없다 |
| `PEAKET_CLOSE_AGGREGATE_BUCKET` | 행동 신호의 하루 집계(Parquet)를 쓰는 버킷 `peaket-analytics`. 없으면 집계만 쓰지 않고 로그 `behavior-aggregate-off`를 남긴다. 역할에 `behavior-aggregate/*`의 읽기·쓰기와 그 접두사의 목록 권한, 버킷에 그 접두사의 1년 수명 규칙이 있어야 한다 |
| `PEAKET_CLOSE_ARCHIVE_BUCKET` | 끝난 회차의 골드를 오래 두는 버킷 `peaket-analytics-archive`(ADR-0726 결정 4). local·ci 밖에서 없으면 끝 코드 2로 멈춘다. 폴더 `PEAKET_CLOSE_ARCHIVE_DIR`은 local용이다. 역할에 `gold/*`·`manifest/*`의 `s3:GetObject`·`s3:PutObject`와 버킷의 `s3:ListBucket`(없는 파일을 404로 받는 데 필요하다)이 있어야 하고, 지우기는 주지 않는다 |
| `PEAKET_ANALYTICS_CLICKHOUSE_USER`·`_PASSWORD` | 마감 사용자 `an_transform`. 브론즈 쓰기 권한이 없다 |
| `PEAKET_CLOSE_INTAKE_CLICKHOUSE_USER`·`_PASSWORD` | 브론즈에 싣는 사용자 `an_intake` |
| `PEAKET_OPS_HTTP_URL`·`PEAKET_INTERNAL_TOKEN` | ops-svc 가명정보 처리 기록 경로. 메시 허용은 `deploy/platform/mesh/port-allow.yaml`의 `close-runner`다 |
| `PEAKET_HOLIDAY_CALENDAR_FILE` | 공휴일 달력. ConfigMap `peaket-holiday-calendar`의 `holidays.json`(ops-svc·purchase-svc와 같은 꼴) |
| Pod Identity 역할 | 읽기만: `ref-event/*`·`ref-seat-map/*`·`ref-reserved-seat/*`·`ops-forecast/*`·`ops-fraud-summary/*`·`ops-command/*`·`ops-case/*`·`ops-slo/*`의 `s3:GetObject`와, 같은 접두사 조건을 건 `s3:ListBucket`. 쓰기·지우기는 주지 않는다 |

- **T4 전에는 `suspend: true`다.** 풀기 전에: (1) 서명된 close-runner 이미지 다이제스트 고정 (2) 위 표의 Pod Identity 역할 (3) Secrets Manager `peaket/close-runner/an-transform-password`·`an-intake-password`·`internal-token` 채우기 (4) `data` 네임스페이스에 ConfigMap `peaket-holiday-calendar` 만들기 (5) ClickHouse에 `data/clickhouse/`의 표와 사용자 적용 (6) ClickHouse·S3 네트워크 허용 (7) 첫 실행 뒤 `gold.close_run_log`와 끝 코드 확인.
- 정적 시험: `node --test tools/ci/close-runner-deploy.test.mjs`. 끝에서 끝까지: `data/tests_int/test_close_runner.py`(이미지로 돌리려면 `PEAKET_CLOSE_RUNNER_IMAGE`에 이미지 이름을 준다).

# inv-partition-purge — 조사 저장소 보존 끝 파기(ST-T24)

부정 예매 조사 저장소(ClickHouse `inv`, 원문 IP가 있다)의 보존을 지키는 CronJob이다. 공연일 + 30일이 지난 회차는 원래 IP를 바꾼 값으로 줄이고 행동 요약을 지우며, + 1년이 지난 회차는 남은 표까지 지운다(ADR-0668·0700). `PEAKET_INV_KEEP_REDUCED`를 `off`로 두면 30일에 모두 지운다. 정본은 [docs/features/forensic-replay.md](../../docs/features/forensic-replay.md) §6.7.1, 권한은 [docs/data.md](../../docs/data.md) '부정 예매 사후 조사의 표'다.

- 파일: `inv-partition-purge.yaml`(ExternalSecret `inv-partition-purge-secrets`, CronJob, 매일 20:00 UTC = 05:00 KST [가정]).
- 명령: ops-svc 이미지에 함께 구운 `/opt/inv-ingest`의 `dist/purge-job.js`(package.json `purge`). 적재 작업자의 Kafka 설정은 받지 않는다. 지우기 전에 core-svc의 지금 공연일로 기한을 맞춘다(ADR-0627). 끝 코드 0 성공, 2 설정 오류, 3 줄이거나 지우지 못했거나, 고정한 판의 해시가 맞지 않거나, 남은 회차나 공연일을 확인하지 못한 회차가 있음(지표를 보내지 못한 것 포함).
- 결과: 로그 줄 `ops_event`(`INV_REDUCE`·`INV_PARTITION_PURGE`), ops DB `erasure_record` 한 줄과 `fraud_snapshot`의 줄인 해시, 지표 셋. 경보는 `deploy/platform/observability/alerts/fraud-retention.yaml`이다.
- **T4 전에는 `suspend: true`다.** 풀기 전에: (1) 서명된 ops-svc 이미지 다이제스트 고정 (2) Secrets Manager `peaket/inv-partition-purge/clickhouse-password`(`inv_purger`), `reducer-clickhouse-password`(`inv_reducer`), `ops-database-url`(로그인 역할 `ops_purge_writer_login`의 멤버), `internal-token`(core-svc의 `PEAKET_INTERNAL_TOKEN`과 같은 값) 채우기 (3) platform → ClickHouse(8443)·core-svc(8080)·ops DB·Pushgateway(9091) 네트워크 허용 (4) 손으로 한 번 띄워 끝 코드 0과 지표를 확인한다. 조사 적재를 켜는 배포와 함께 풀어야 한다: 적재만 돌면 원문 IP가 TTL(공연일 + 60일)까지 남는다. 보존 설정을 바꿀 때는 이 작업, ops-svc, inv-ingest 작업자에 같은 값을 준다.
- 시험: `services/inv-ingest/test/purge-job.test.ts`·`reduce.test.ts`, 실제 ClickHouse `services/inv-ingest/test-int/inv-ingest.int.test.ts` ST-T24 ⑧, 실제 PostgreSQL `services/ops-svc/test-int/fraud-retention.int.test.ts` ST-T24 ⑲.

# audit-anchor — 감사 기록의 공개 확인 지점(ADR-0075·0348)

감사 기록을 묶어 서명한 확인 지점을 만들고 공개 버킷과 앵커 버킷에 올리는 CronJob이다. 정본은 [docs/features/control-tower.md](../../docs/features/control-tower.md) §7 '공개 앵커'다.

- 파일: `audit-anchor.yaml`(ExternalSecret `audit-anchor-secrets`, ServiceAccount, CronJob, 5분마다 [가정]). 명령은 ops-svc 이미지의 `dist/jobs/audit-anchor.js`(package.json `audit:anchor`).
- 끝 코드: 0 성공(다른 실행이 돌고 있어 건너뛴 것 포함), 1 이미 공개한 것과 어긋남(SEV2로 다룬다), 2 설정 오류.
- **T4 전에는 `suspend: true`다.** 풀기 전에: (1) 서명된 ops-svc 이미지 다이제스트 고정 (2) 감사 체크포인트 서명 키(ECDSA P-256)와 그 키의 `kms:Sign`·`kms:GetPublicKey`만 가진 Pod Identity 역할 (3) 서로 다른 버킷 둘(공개 게시, 감사 앵커)과 이름 (4) 공개 시각 증명 캘린더 주소를 정해 `PEAKET_OTS_CALENDAR_URLS`에 넣기 (5) Secrets Manager `peaket/audit-anchor/ops-database-url`(`ops_audit_anchor`의 멤버)·`internal-token` (6) platform → core-svc(8080)·ops DB·KMS·S3·캘린더(443) 허용.

# verify-audit-chain — 감사 기록이 바뀌지 않았는지 확인(ADR-0341 결정 6)

감사 기록의 이음을 1시간마다 다시 계산해 보는 CronJob이다. 정본은 control-tower §7 '감사 체인 mac의 첫 구현'이다.

- 파일: `verify-audit-chain.yaml`(ExternalSecret `verify-audit-chain-secrets`, ServiceAccount, CronJob, 매시 7분 [가정]). 명령은 `dist/jobs/verify-audit-chain.js`(package.json `audit:verify`).
- 끝 코드: 0 맞음, 1 어긋남(작업이 SEV2 `audit-chain-mismatch`를 낸다), 2 확인하지 못함.
- **T4 전에는 `suspend: true`다.** 풀기 전에: (1) 이미지 다이제스트 (2) ops-svc와 같은 감사 체인 키·복제 리전·앵커 버킷 값 (3) 두 리전의 `kms:VerifyMac`과 앵커 버킷 읽기만 가진 Pod Identity 역할. 새 값을 만드는 `GenerateMac`은 주지 않는다 (4) Secrets Manager `peaket/verify-audit-chain/ops-database-url`(`ops_app`의 멤버) (5) platform → ops DB·KMS·S3 허용.

# waf-block-expirer — 기한이 지난 차단 풀기(ADR-0162·0349)

관제 명령 4가 건 IP 대역 차단 가운데 기한이 지난 것을 푸는 CronJob이다. 정본은 control-tower §5 'AWS WAF API' 행이다. ops-svc가 멈춰도 돈다.

- 파일: `waf-block-expirer.yaml`(ExternalSecret `waf-block-expirer-secrets`, ServiceAccount, CronJob, 1분마다 [가정]). 명령은 `dist/jobs/waf-block-expirer.js`(package.json `waf:expire`).
- 끝 코드: 0 성공(풀 것 없음 포함), 1 이번 실행 실패(다음 실행이 다시 한다), 2 설정 오류.
- **T4 전에는 `suspend: true`다.** 풀기 전에: (1) 이미지 다이제스트 (2) `infra/modules/ops-edge-control` 적용과 출력 `waf_ipset_v4`·`waf_ipset_v6`을 이 작업과 ops-svc 값에 넣기 (3) Pod Identity 연결 (4) Secrets Manager `peaket/waf-block-expirer/ops-database-url`(`waf_block_expirer`의 멤버) (5) platform → ops DB·WAF API(공인 443) 허용.
- 셋의 경보는 `deploy/platform/observability/alerts/control-jobs.yaml`, 정적 시험은 `node --test tools/ci/control-cronjobs.test.mjs`다.

# inv-event-dates — 조사 적재기의 공연일 목록(ADR-0729)

조사 적재기 `inv-ingest`가 읽는 ConfigMap `inv-event-dates`(회차 → 공연일)를 10분마다 회차 일정으로 다시 쓰는 CronJob이다. 목록에 없는 회차의 조사 기록은 쌓이지 않는다.

- 파일: `deploy/jobs-trust/inv-event-dates.yaml`. ConfigMap을 붙이는 파드와 같은 `trust` 네임스페이스에 있어야 해서 이 폴더와 나눴다(Application `peaket-jobs-trust`).
- 명령: ops-svc 이미지에 함께 구운 `/opt/inv-ingest`의 `dist/event-dates-job.js`(package.json `event-dates`). 끝 코드 0 성공, 2 설정 오류, 3 core-svc를 읽지 못했거나 ConfigMap을 고치지 못함(앞 목록이 남는다).
- 경보: `inv_event_dates_stale`(`deploy/platform/observability/alerts/control-jobs.yaml`).
- **T4 전에는 `suspend: true`다.** 풀기 전에: (1) 서명된 ops-svc 이미지 다이제스트 고정 (2) Secrets Manager `peaket/inv-event-dates/internal-token`(core-svc의 `PEAKET_INTERNAL_TOKEN`과 같은 값) 채우기 (3) 손으로 한 번 띄워 끝 코드 0과 ConfigMap의 `event-dates.json` 칸을 확인하기. 그다음 `inv-ingest`를 켠다.
- 시험: `services/inv-ingest/test/event-dates-job.test.ts`·`event-dates.test.ts`.

# asn-table-build — 데이터센터·프록시 번호 표 만들기(ADR-0726)

하루 한 번 인터넷 사업자 번호(ASN) 목록 둘을 받아 분류표 한 판을 쓰는 CronJob이다. trust-svc와 queue-svc가 시작할 때와 1시간마다 읽는다. 정본은 [docs/features/bot-defense.md](../../docs/features/bot-defense.md) §3.1이다.

- 파일: `asn-table-build.yaml`(ServiceAccount와 CronJob, 매일 03:00 KST [가정]).
- 명령: `node --import @peaket/platform/telemetry/register dist/jobs/asn-table-build.js`(trust-svc package.json `asn-table:build`). 끝 코드 0 새 판을 씀, 1 목록을 쓸 수 없어 앞 판을 둠, 2 설정 오류.
- 결과: `asn-table/<날짜>.json`과 `asn-table/latest.json`. 잘못된 판은 날짜 판을 `latest.json`으로 복사해 되돌린다.
- 목록의 크기가 앞 판보다 절반 넘게 바뀌면 쓰지 않는다. 확인하고 받아들일 때만 `--accept-large-change`를 붙여 손으로 한 번 돌린다.
- **T4 전에는 `suspend: true`다.** 풀기 전에: (1) 쓸 공개 목록과 이용 조건 확인 (2) 버킷과 쓰기 역할(`asn-table/*`의 `s3:GetObject`·`s3:PutObject`) (3) 두 서비스의 읽기 역할과 `PEAKET_ASN_TABLE_BUCKET` (4) 목록 주소로 나가는 통신.
- 로컬: `PEAKET_ASN_HOSTING_LIST`와 `PEAKET_ASN_PROXY_LIST`에 파일을, `PEAKET_ASN_TABLE_FILE`에 쓸 파일을 준다.
- 정적 시험: `node --test tools/ci/asn-table-build-cronjob.test.mjs`. 만드는 규칙: `services/trust-svc/test/asn-table-build.test.ts`.
