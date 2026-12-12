# tools/ci — CI가 부르는 점검 스크립트

공용 CI의 판단은 모두 이 폴더의 스크립트가 합니다. 워크플로(`.github/workflows/`)는 이 스크립트를 부르기만 합니다. 그래서 원격 저장소 없이도 로컬에서 같은 판단을 시험할 수 있습니다(docs/devops.md §3.1, openspec 변경 `add-ci-foundation`). 모두 의존성 없는 Node 스크립트이고 Node 24에서 돌립니다.

| 스크립트 | 하는 일 | 부르는 곳 |
| --- | --- | --- |
| `changes.mjs` | 바뀐 파일로 검사 범위(`docs`, `contracts`, `js`, `js_all`, `data`, `infra`, `deploy`, `gitops`, `loadtest`, `tools`, `ci`, `kind`, `image`, `specs`, `specs_full`)를 고릅니다. `specs`는 명세(`specs/`)·검사 도구(`tools/spec-check/`)·`spec-check.yml`이 바뀌었을 때, `specs_full`은 검사 목록 `specs/specs.json`이 적은 관련 ADR이 바뀌었을 때입니다(규칙 모델 검사, wbs 0.9.1). `kind`는 로컬 클러스터 정의·공용 차트·`tools/local`과, 서비스 이미지에 드는 것 전부(`packages/platform`·`packages/config`·작업 공간 파일 `package.json`·잠금 파일, v0 배포의 `services/v0-monolith`·`services/pg-simulator`·`services/payment-svc`·`deploy/envs/local`·`tools/ci/verify-native-binding.mjs`)가 바뀌었을 때입니다(무거운 잡이라 화면·문서 변경에는 고르지 않습니다). `gitops`는 `deploy/`와 `gitops-check`·`supply-chain-verify`·`kyverno-policies` 도구가 바뀌었을 때입니다(BUILD_ORDER BAS-150·BAT-085). `deploy/policies/`는 Kyverno 입장 시험을 위해 `kind`도 고릅니다. `image`는 이미지가 있는 배포 단위와 그 Dockerfile이 담는 패키지, 작업 공간 파일, `.dockerignore`·`.nvmrc`, `build-image.yml`과 그 스크립트가 바뀌었을 때입니다(이미지 빌드 시험, docs/devops.md §3.2). 비교 기준이 없거나 git이 실패하면 전체를 고릅니다(D-T47) | `ci.yml`의 `changes` |
| `ci-base.mjs` | 가지 푸시의 비교 기준(바뀐 파일을 고르려고 견주는 앞 커밋)을 고릅니다(§3.1 1번, 시험 CIB ①~⑦). GitHub API로 실행 목록을 한 번 읽어, 같은 가지에서 `success`나 `failure`로 끝난 마지막 `ci.yml` 푸시 실행의 커밋을 냅니다. 취소된 실행, 머리 커밋과 그 조상이 아닌 커밋은 건너뜁니다. 찾지 못하거나 API를 읽지 못하면(제한 20초) 빈 값과 경고 한 줄을 내고 0으로 끝나며, 그러면 `changes.mjs`가 전체를 고릅니다. 토큰의 `contents: read`·`actions: read`만 씁니다 | `ci.yml`(`changes`, 푸시에서만) |
| `ci-summary.mjs` | 앞선 잡이 하나라도 실패하거나 취소되면 실패합니다. 건너뛴 잡은 실패가 아닙니다 | `ci.yml`의 `ci-summary`(필수 검사) |
| `fork-guard.mjs` | 비밀이 필요한 단계의 포크 PR 건너뛰기 표시(§4.5, 기술 검토 낮음-010). 포크에서 온 PR이면 출력 `run=false`와 '포크 PR 건너뜀' 알림·잡 요약 줄을 남기고 실패하지 않습니다. 조직 안 PR·푸시에서 비밀이 빠졌으면 실패합니다. 비밀 값은 읽지 않고 있는지만 봅니다. 지금 PR에서 비밀을 쓰는 단계는 없습니다(로컬·CI의 AWS 흉내는 계정이 없습니다) | 비밀이 필요한 단계(앞으로) |
| `branch-policy.mjs` | 가지 쌍, PR 제목 형식, 빌드 절차 변경 PR에 다른 경로가 섞였는지를 봅니다. 같은 저장소의 릴리스·핫픽스·역병합 PR은 보호 가지에 아직 없는 새 커밋이 바꾼 파일만 섞임 검사를 합니다(이미 병합된 변경을 옮길 뿐입니다). 포크 PR은 바뀐 파일 전부를 봅니다. 작업 가지가 3일을 넘기면 경고합니다(§2.2.6, D-T41) | `branch-policy.yml`(필수 검사) |
| `branch-watch.mjs` | 경고만 하는 가지 점검 둘(§2.2.1·§2.2.6, D-T49). `count`는 작업 가지 PR마다 같은 저장소에서 열린 작업 가지 PR(`feature/*`·`bugfix/*`, 포크 제외)과 그 바뀐 파일을 GitHub API로 읽어 대상 가지(`origin/<대상>`)의 `.github/CODEOWNERS` 주인 팀마다 세고, 이번 PR의 팀 가운데 3개를 넘는 팀을 경고합니다. API를 읽지 못하면 그 사실만 경고합니다. `weekly`는 지난 8일 `origin/develop` 첫 부모 이력의 병합 커밋마다 들어온 가지(병합 PR의 머리 가지, 없으면 커밋 제목)를 보고 `release/*`·`hotfix/*`·`merge/*`가 아니면 경고하고 잡 요약에 표를 남깁니다. 둘 다 토큰의 `contents: read`·`pull-requests: read`만 씁니다 | `branch-policy.yml`(`count`), `branch-weekly.yml`(`weekly`) |
| `conventional.mjs` | Conventional Commits 제목 규칙(허용 종류, 형식, 호환을 깨는 표시). PR 제목 검사와 버전 계산이 함께 씁니다 | `branch-policy.mjs`, `release-plan.mjs` |
| `release-plan.mjs` | 릴리스·핫픽스 계획. `start`는 다음 판(SemVer, 0.y.z 규칙)·변경 기록·바뀐 배포 단위·버전을 올린 `package.json`을, `finish`는 태그·후보·역병합 대상과 `merge/*` 가지 이름을, `verify`는 `main` 병합 커밋의 두 번째 부모와 트리를 봅니다(§2.2.2~§2.2.5, D-T22·D-T23·D-T25·D-T41 ④) | `release.yml` |
| `contract-breaking.mjs` | 계약 깨짐 검사(docs/api/guidelines.md §1, D-T48). PR의 openapi·asyncapi를 대상 가지와 마지막 출시 태그(`vX.Y.Z` 최대)의 것과 견줍니다. OpenAPI는 `oasdiff breaking --fail-on ERR`, AsyncAPI는 채널·작업을 `asyncapi diff -t breaking`이, 메시지 본문을 oasdiff가 봅니다(본문은 `packages/contracts/scripts/asyncapi-messages.mjs`가 메시지마다 읽기 작업을 붙인 OpenAPI로 바꿉니다. AsyncAPI CLI 6.2.2는 3.0 본문 변경을 분류하지 않습니다). 수준·예외 파일은 `docs/api/breaking/`이고, 예외에는 이유가 있어야 하며 늘어나면 PR에 `breaking-approved` 라벨이 있어야 합니다(라벨은 사건 파일에서 읽습니다). `services`는 서비스 OpenAPI 차이(D-T38)이고 본체는 `service-openapi.mjs`입니다 | `contract-check.yml` |
| `service-openapi.mjs` | 서비스 OpenAPI 차이(D-T38). `services/<이름>/package.json`에 `openapi:emit`이 있는 서비스마다 문서를 뽑아(`pnpm --dir services/<이름> run openapi:emit`, 환경 변수 `OPENAPI_OUT`), `peaket.contractOperations`에 적은 계약 작업만 경로·메서드·매개변수·요청과 응답 본문의 모양으로 `docs/api/openapi.yaml`과 견줍니다. 목록이 없거나 문서를 못 만들면 실패합니다(규칙은 docs/devops.md §3.1 `contract-check.yml` 행). 계약 YAML은 계약 패키지의 `yaml`로 읽어 작업 공간 설치가 필요하고, 시험은 JSON 계약으로 설치 없이 돕니다 | `contract-breaking.mjs services` |
| `release-tags.mjs` | 출시 태그 규칙(`vX.Y.Z`)과 SemVer 정렬. `release-plan.mjs`와 `contract-breaking.mjs`가 함께 씁니다 | 스크립트 |
| `check-merge-tree.mjs` | 후보를 대상에 병합한 결과 트리가 후보의 트리와 같은지 봅니다(§2.2.4, D-T22) | `merge-tree.yml`(`main` 필수 검사) |
| `check-workflows.mjs` | 워크플로 규칙: 액션 SHA 고정, `pull_request_target` 금지, 맨 위 `permissions:`, 사용자 입력을 식에 쓰지 않기, 체크아웃의 `persist-credentials: false`, 잡마다 `timeout-minutes`(§4.5). `build-image.yml`의 빌드 잡은 잡 권한이 `contents: read`뿐이고 레지스트리 로그인·푸시·서명·출처 증명 단계·캐시 복원(`actions/cache(/|@)`·`cache-from`·`cache-to`·`--cache-from`·`--cache-to`·`--mount=type=cache`·`cache-mode`)이 없어야 합니다(D-T32 ①②). GitHub 소유(`actions/`·`github/`)가 아닌 액션은 조직 허용 목록 `infra/stacks/global/github/variables.tf`의 `actions_patterns_allowed` 기본값의 꼴에 맞아야 하고, 그 목록을 읽지 못하면 실패합니다(D-T12 ①, `--allowlist`로 다른 파일을 줄 수 있습니다). 같은 저장소의 재사용 워크플로를 부르는 잡은 부른 워크플로의 모든 잡 권한이 부르는 잡이 준 권한 안이어야 합니다(규칙 10, 적지 않은 것은 none, none < read < write. 넘으면 GitHub이 실행을 시작하지 않습니다) | `tools-check.yml` |
| `image-build.mjs` | 이미지 빌드 잡의 본체(§3.1 `build-image.yml` ①). 플랫폼 하나를 BuildKit(`docker-container` 빌더, 이미지 다이제스트 고정)으로 빌드해 OCI 묶음과 다이제스트를 만들고(`--provenance=false --sbom=false`, 푸시 없음), 같은 이미지를 실어 네트워크 없이 스모크합니다. `GITHUB_REF`가 `refs/heads/release/*`·`hotfix/*`이면 OCI 빌드와 스모크 다시 빌드 둘 다 `--no-cache`를 붙입니다(D-T32 ②) | `build-image.yml` |
| `image-smoke.mjs` | 이미지 안에서 그 이미지의 node로 돕니다. 이미지 사용자로는 플랫폼·아키텍처가 맞는지와 네이티브 모듈(`.node`)이 모두 열리는지(arm64 러너 스모크), 루트로 따로(`--scm`) 이미지 안 전체에 소스 관리 메타데이터(`.git`·`.svn`·`.hg`·`.bzr`·`CVS`)가 없는지 봅니다(ASVS 13.4.1, 맨 위 `/proc`·`/sys`·`/dev`는 보지 않고 심볼릭 링크는 따라가지 않습니다, ADR-0263 결정 9·13) | `image-build.mjs` |
| `verify-native-binding.mjs` | 미리 빌드한 Kafka 바인딩 대조(§4.4, ADR-0176 결정 5). 설치가 끝난 파일 묶음에서 그 패키지를 찾아 고정 표의 다이제스트로 다시 받은 묶음을 견주고, 묶음과 설치된 `build/` 파일이 같은지 봅니다. 판을 올리면 고정 표부터 고칩니다 | 이미지 Dockerfile의 빌드 단계 |
| `check-codeowners.mjs` | `.github/CODEOWNERS`의 팀이 `teams.json`에 있는지, 첫 줄이 `*`인지, 같은 경로가 두 번 없는지 봅니다(§2.3) | `tools-check.yml` |
| `observability-config.mjs` | 관측 설정 정적 검사(ADR-0356 결정 2·3, V-T47 ④⑤). `--check`가 `deploy/platform/observability/`의 Grafana 원천(`grafana/access.yaml`: 조직 기본·제한 하나씩, 팀이 `teams.json`과 같음), 데이터 소스(`grafana/provisioning/datasources*.yaml`: 항목마다 `orgId`, PostgreSQL 쿼리 문장은 제한 조직에만, 제한 조직 밖 데이터 소스·대시보드가 그 uid를 가리키지 않음), 대시보드 공급자(`grafana/provisioning/dashboards.yaml`: 폴더마다 하나, 조직·제목·uid가 `access.yaml`과 같음, `allowUiUpdates: false`, 경로가 `deploy/local/dashboards/<폴더 uid>/`이고 대시보드가 있음), Mimir 보존(`mimir/runtime-overrides.yaml`: 테넌트 `raw`·`agg5m`이 docs/observability.md §9 보존 표 '시계열 메트릭' 행과 같음, 개월은 31일), 원격 쓰기(`prometheus/remote-write.yaml`: 테넌트 하나씩, `raw`는 거르지 않고 `agg5m`은 `agg5m:` 앞머리만), `agg5m:` 기록 규칙이 모두 5분 묶음 안인지 봅니다. 위반은 `막음: <파일>: <까닭>`으로 모두 찍고 1, 인자·읽기 오류는 2입니다 | `tools-check.yml` |
| `collector-config.mjs` | 수집기 2단 설정 생성기·정적 검사(V-T49 ①②, docs/observability.md §1 '설정 원천과 로컬 확인', F-01-3). `--write`가 `deploy/platform/observability/collector/generated/`의 꼬리 표본 정책(openapi의 `x-peaket-trace-rare`와 §1 크기 값)과 2차 마스킹 문장(`packages/platform/src/pii-patterns.json`)을 만들고, `--check`가 그 생성 대조와 운영 판 셋(`agent`·`gateway`·`cluster.yaml`)의 §1 규칙(게이트웨이 로그 파이프라인의 `transform/loki-labels`가 자원 속성에서 Loki 라벨 넷을 다는지, F-01-9)을 봅니다. 위반은 `막음: <파일>: <까닭>`으로 모두 찍고 1, 인자·읽기 오류는 2입니다 | `tools-check.yml` |
| `access-log-config.mjs` | 법정 접속기록 갈래·access_log 표·권한·하루 사본·조사 사본 정적 검사(기능 F-01-8, OPS-070, V-T21~V-T23·Q-T61 ①~④, docs/observability.md §5·§7, docs/infra.md §6). `deploy/platform/observability/collector/access-log.yaml`의 수신기 넷(법정 둘·조사·일반)과 읽은 위치, ClickHouse 디스크 큐·끝없는 재시도, Kafka zstd·버리기, 조사 경로·조사 칸 지우기, `data/clickhouse/access-log/`의 표·TTL·사용자 넷·행 정책, `access-log/jobs.yaml`의 5분 대조·03:30 앵커·04:00 사본·P3M7D·Object Lock, `alerts/access-log.yaml`의 법정 신호 다섯, identity 접속기록 줄의 칸·`seq`, 분석 적재의 조사 토픽 미구독을 정본 값과 견줍니다. 위반은 `막음: <파일>: <까닭>`으로 모두 찍고 1, 인자·읽기 오류는 2입니다 | `tools-check.yml` |
| `f01-8-t3.test.mjs` | F-01-8 배포 직전 준비(T3, OPS-070) 정적·실행 시험. Helm 차트(`deploy/platform/observability/access-log/chart/`)를 렌더해 CronJob 셋·복원 Job·KST·관측 풀·보안 설정을 보고, 차트 값이 `jobs.yaml`·`retention.yaml`과 같은지, `--copy`가 Object Lock 머리·`Content-MD5`를 보내는지, `--restore`가 SHA 불일치를 종료 1로 끝내는지, Terraform Object Lock 버킷 정책·IAM 역할·`al_export` 읽기 사용자가 있는지 본다. Docker·AWS 없이 돈다 | `tools-check.yml` |
| `f01-9-t3.test.mjs` | F-01-9 배포 직전 준비(T3, OPS-080) 정적 시험. Loki·Tempo·Grafana Application의 차트 판·값 경로를 고정하고, 값이 `loki/config.yaml`·`tempo/config.yaml`의 복제·버킷·보존·한도·Kafka·Mimir 연결과 같은지, Grafana 데이터 소스가 `datasources-platform.yaml`과 같은지, 보존 값이 §9와 맞는지 본다 | `tools-check.yml` |
| `f09-4-t3.test.mjs` | F-09-4 배포 직전 준비(T3, HOT-440·HOT-450) 정적·렌더 시험. PgBouncer 차트(`deploy/platform/pgbouncer/`)를 `helm template`으로 렌더해 DB 여섯의 Deployment·Service·PDB·ConfigMap·ExternalSecret, 복제 3·PDB 2, `auth_file` SCRAM·transaction 풀링·정본 타임아웃, `verify-full` CA·클라이언트 TLS, 1분마다 다시 읽는 사용자 목록을 본다. 차트 값이 `deploy/data/peaket-data.yaml`과 같은지, MSK IAM 정책 연결·세션 이름 출력, CloudFront 원본 요청 정책·WAF 로그 필터·HSTS 재정의, db-secrets 모듈의 30일·04:00 KST 교체 일정, 런북·음성 검사(교체 주기)를 본다. Docker·AWS 없이 돈다(실제 PgBouncer 통합은 `packages/platform/test-int/secret-rotation-pgbouncer.int.test.ts`) | `tools-check.yml` |
| `f09-8-t3.test.mjs` | F-09-8 배포 직전 준비(T3) 정적 시험. DAST 야간 워크플로가 Linux 실행기에서 ZAP 기준선을 돌리고 결과 없음·모르는 `riskcode`·미끼 실패를 닫힘 실패로 끝내는지(`dast-gate`→`scan-gate`, ZAP 다이제스트 고정, 30일 산출물) 본다. 야간 성능의 전용 러너 변수 `PEAKET_PERF_RUNNER`·시간 상한과 `--deadline-s` 관계·캐시 없음·30일 산출물, `ci.yml`의 `PEAKET_KIND_IN_CI` 조건과 `ci-kind.yml`의 실패 진단·`always()` 정리, F-01-5 로컬 Prometheus `rule_files`가 같은 ConfigMap의 `rules.yaml`을 싣고 그 규칙이 원천 `deploy/platform/observability/rules/slo-onsale.yaml`과 같은지 본다. 클러스터·Docker·AWS 없이 돈다(실제 ZAP·성능 실행은 T4) | `tools-check.yml` |
| `f09-6-t1.test.mjs` | F-09-6 T1(WAF 로그·CloudTrail 보안 감사 규칙) 정적 시험. 보안 감사 IAM 모듈의 최소 권한(S3 읽기·`cloudtrail:LookupEvents` 지역 조건·KMS 복호화)·Pod Identity 자리, 규칙 파일과 ConfigMap의 14규칙, `suspend: true`인 CronJob 둘(5분·1분)과 환경 값 자리, 스테이징 모듈 호출(`enable_security_audit` 기본 false), 경보 17개, RB-42·정본 지표·허용 라벨 `webacl`을 본다. AWS·Terraform·Docker 없이 돈다(실제 WAF 로그·CloudTrail 이벤트는 T4) | `tools-check.yml` |
| `access-log-retention.mjs` | 접속기록 보존 만료 파기 정적 검사·순수 계산(기능 F-02-4, OPS-330, ASVS 14.1.2·14.2.4·16.1.1·16.4.2·16.4.3). 3개월 컷오프(월말·윤달)·2년 관리 계정 보존·7일 백업·40일 다시 적용·`P3M7D`, 파기 사용자 `al_purger`의 권한(행 SELECT 금지), `retention.yaml`, 감사 접수 종류, 경보·지표가 정본과 어긋나면 1입니다. `--plan --today <날짜> --partitions <csv>`는 지울 날짜·남길 날짜를 JSON으로 냅니다 | `tools-check.yml` |
| `prom-rules.mjs` | Prometheus 규칙 검사·합성 시계열 시험 실행기(기능 F-01-5, V-T51 ⑧, docs/verification.md §2.7). `check`가 `deploy/platform/observability/`의 규칙 파일(`rules/`·`alerts/`의 PrometheusRule은 spec을 꺼내서, `mimir/rules/`는 그대로)마다 `promtool check rules`를, `test`가 `test/*.test.yaml`마다 `promtool test rules`를 부릅니다(rule_files는 저장소 뿌리 기준, 실패한 시험 묶음 이름을 `--junit` 결과에서 읽어 찍음). promtool은 `PEAKET_PROMTOOL`이 없으면 `deploy/local/observability.yaml`의 고정 prom/prometheus 이미지를 Docker로 띄웁니다. 끝 코드 0, 1(`막음: <파일>: <까닭>`), 2(인자 오류·파일 없음·시험 0개·도구 없음) | `tools-check.yml`의 `slo-rules` |
| `alert-check.mjs` | 경보 규칙 검사(기능 F-01-7, OPS-130, V-T16·V-T20 ①~③·V-T54 ①②, docs/observability.md §4 '검사 방법'·§5 '경보 규칙 검사'). `deploy/platform/observability/`의 규칙 파일·규칙 시험 파일·설정 `alert-check.yaml`·Alertmanager 설정을 읽어, 경보의 주석과 `severity`·`kind` 값, 이용자 식별값(라벨 이름·`by`/`without`·`$labels`·2차 마스킹 꼴), 간격 규칙 셋(창과 긁기 간격, `INPUT_STALE_MS`, 규칙 시험의 입력·평가 간격과 예외 목록), 지연 히스토그램 칸(규칙의 `le`·`packages/platform/src/metrics.ts`·`deploy/gateways/`의 Envoy 설정), Alertmanager 묶음 값과 억제를 봅니다. 칸 목록·허용 라벨·`kind`·`severity` 목록은 정본 글에서 읽습니다. 끝 코드 0, 1(`막음: <파일>: <이름>: <까닭>`), 2(인자 오류·파일 없음·규칙 파일 0개·정본 목록이나 상수를 못 읽음) | 시험은 `tools-check.yml`의 tools. 명령 단계는 Alertmanager 설정(F-01-6)이 합쳐진 뒤 붙인다 |
| `evidence-retention.mjs` | 진단 증거 보존 규칙 정적 검사(기능 F-01-1, D-T52 ①, ADR-0070 결정 1). `--check`가 수명 주기 규칙 원천 `infra/modules/evidence-bucket/lifecycle.json`(S3 `PutBucketLifecycleConfiguration`의 JSON 꼴)을 docs/observability.md §9 보존 표 '진단 증거' 행과 견줍니다: 보존 태그 standard·hold 규칙이 하나씩 켜져 있고 그 태그만 걸러 §9의 보존·연장 일수에 지우는지, 빈 앞머리 정리 규칙이 이전 판·끝나지 않은 여러 조각 올리기를 §9의 일수에 지우고 남은 삭제 표시를 치우는지, 다른 저장 등급으로 옮기는 규칙과 그 셋 밖의 규칙이 없는지 봅니다. 값은 §9 행에서 읽습니다(`readRetentionPolicy`·`checkEvidenceRetention`을 내보냅니다). 어긋남은 `막음: <파일>: <까닭>`으로 모두 찍고 1, 인자 오류·§9 행이나 원천을 읽지 못하면 2입니다 | `tools-check.yml` |
| `observability-stores.mjs` | 관측 저장소·exporter·신호 연결 설정 정적 검사와 로컬 판 겹치기(기능 F-01-4, V-T50 ①②⑥, docs/observability.md §1 '관측 저장소 설정 원천과 로컬 확인'). `--check`가 `deploy/platform/observability/`의 Mimir·Loki·Tempo 운영 판(복제 수·영역 인식, Loki 보존·한도 넷·인증 끔·OTLP 색인 라벨 넷, Tempo 보존·관측 전용 Kafka 변수·서비스 그래프 처리기·Mimir `raw` 원격 쓰기 하나, 운영 판에 메모리 링·복제 1·파일 저장소가 없음), 로컬 판이 한도·라벨·보존을 덮지 않는지, exporter 인자(`exporters/postgres-exporter.yaml`·`yace.yaml`), Grafana 연결(exemplar → Tempo, 서비스 지도 → Mimir `raw`, 노드 그래프, Tempo → Pyroscope, Loki traceId 파생 필드 → Tempo, Tempo → Loki, 같은 조직)을 §1·§2·§7·§8·§9와 ADR-0125 결정 4의 값과 견줍니다. `--render <loki\|tempo>`는 운영 판 위에 로컬 판을 겹친 YAML을 냅니다(표는 깊게 합치고 목록·값은 로컬 판이 바꾸며 null은 그 키를 지운다). `checkObservabilityStores`·`renderLocalConfig`를 내보냅니다. 위반은 `막음: <파일>: <까닭>`으로 모두 찍고 1, 인자·읽기·YAML 오류는 2입니다 | `tools-check.yml`, 플랫폼 통합 시험 |
| `dora.mjs` | 배포 기록을 DORA 5종(배포 빈도·리드타임·변경 실패율·복구 시간·재작업률)으로 바꿉니다(기능 F-01-6, D-T53 ①~③). `--input <기록.json>` 또는 `--from-github --repo <owner/name>`과 `--week <월요일>`을 받고, `--out`이 있으면 `dora-<주>.json`·`.md`를 씁니다. 값이 없으면 0이 아니라 `자료 없음`이고, GitHub 호출이 실패하면 파일을 쓰지 않고 2입니다. `computeDora`·`renderMarkdown`·`fetchDoraRecords`를 내보냅니다 | `dora-weekly.yml`, `tools/ci/*.test.mjs` |
| `alertmanager-config.test.mjs` | Alertmanager 설정 원천(`deploy/platform/observability/alertmanager/`)과 데드맨 규칙(`rules/watchdog.yaml`)의 정적 시험입니다(기능 F-01-6, V-T53 ②③⑤). 받는 곳 여섯(F-01-11-s5가 ops-svc를 더함)·비밀 파일 아홉·글 주소 0·경로 차례(ops-svc 경로는 OPS-140-S5-C1), Watchdog의 `severity: none`·`kind: control`·30초, Slack 문구 틀이 정한 라벨·주석만 싣는지 봅니다 | `tools-check.yml`(tools 잡), 플랫폼 통합 시험 |
| `min-versions.mjs` | 설정이 기대는 최소 판(docs/devops.md §4.4, ADR-0356 결정 5, V-T39 ③). §4.4 그 항목 줄마다 첫 '<판> 이상'을 최소 판으로 읽고(판을 스크립트에 적지 않는다), Sentry는 잠금 파일의 `@sentry/*` SDK 패키지(따로 판을 매기는 `@sentry/conventions`·CLI·번들러 플러그인은 뺌)가 모두 최소 판 이상이고 서로 같은지, PgBouncer는 `deploy/`·`tools/local/`의 이미지 줄 이름표가 최소 판 이상인지 봅니다. 판은 숫자 마디로 견줍니다(`compareVersions`). 위반은 모두 찍고 1, 정본 줄·잠금 파일을 읽지 못하거나 볼 방법이 없는 항목은 2입니다 | `tools-check.yml` |
| `platform-security.mjs` | 플랫폼 보안 설정 정적 검사(기능 F-09-4, D-T30·D-T34·D-T37·SR-T11 ②·ASVS 3.4.1·3.4.3·3.4.4·3.4.6·13.3.4). `kms`·`iam`·`edge`·`secrets`·`t3`·`all` 하위 명령이 `infra/modules/{kms,msk-iam,cloudfront-waf,db-secrets}/`의 계획 JSON(키 종류·다중 리전·교체·주체, MSK 역할·신뢰·토픽/그룹, 배포 여덟·WAF 규칙 순서·응답 헤더·캐시 키·TLS·무효화, 교대 사용자·30일 교체 일정)과 PgBouncer 차트 값·런북을 보고, `all`은 HCL 리소스 이름과 `iac-check.yml`의 네 모듈 validate 연결까지 봅니다. 위반은 `막음: <파일>: <규칙>: <까닭>`으로 모두 찍고 1, 인자·계획·정본 읽기 오류는 2입니다 | `tools-check.yml` |
| `check-workspace-protocol.mjs` | `@peaket/*`을 `workspace:` 밖의 판으로 적은 곳을 막습니다(§4.4) | `tools-check.yml` |
| `asvs-report.mjs` | ASVS 추적 시험 태그 수집 리포트(docs/architecture.md §8.2 4번, BUILD_ORDER BOT-160). 시험 이름의 `[ASVS v5.0.0-x.y.z]` 태그(대괄호 없는 꼴도 읽되 '꼴이 다른 태그'로 알린다)를 시험 보고서(vitest JSON, JUnit XML)와 원본(`--scan` 폴더의 `*.test.*`·`*.spec.*`·`*-cases.*`. `tools/ci` 아래에서 첫 줄이 `// asvs-report: ignore`인 파일(도구 자신의 시험 자료)은 건너뛴다)에서 모아 ASVS 추적 표(docs/security/asvs/*.md)의 적용·부분 적용 행마다 통과·실패·미실행(원본에 태그가 있으나 이번 보고서에 없음)·태그 없음(태그 시험이 없음)·설계 검사(구현 위치 칸에 `(운영 설계만)`이 있는 행: 통과로 세지 않는다, §8.2 4번)를 내고, 문서마다 요약 표와 실패한 태그 시험, 표에 없는 ID의 태그를 markdown(`--summary`, GitHub 작업 요약에 덧붙인다)과 JSON(`--json`)으로 낸다. 표의 '테스트 결과' 칸은 고치지 않는다. 실패한 태그 시험이 있으면 종료 코드 1, `--strict`면 표에 없는 ID의 태그도 1이다. 뿌리 `pnpm asvs:report`는 `services`·`packages`·`apps`·`tools`·`loadtest`를 훑는다. CI는 ci-node 끝에서 시험 보고서를 모아 작업 요약에 쓴다(BOT-162: vitest는 `packages/config/vitest/report.mjs`가 `PEAKET_TEST_REPORT`로, `node --test`는 `NODE_OPTIONS`의 JUnit 리포터로 보고서를 남긴다) | 단계를 끝낼 때, 보안 판정 검토 때 |
| `test-reports.mjs` | 시험 보고서 읽기(vitest JSON, JUnit XML). `trace-check.mjs`·`asvs-report.mjs`가 같이 쓴다 | — |
| `trace-check.mjs` | 정본 ID 대조(docs/architecture.md §8.6의 5단계, ADR-0178). 범위 목록의 시험 ID마다 이름에 그 ID를 단 시험이 통과했는지 시험 보고서(vitest JSON, JUnit XML)로 봅니다. `X-T12`·`FR-073` 꼴은 가운데 `-`를 빼고 적은 이름(`FR073_…`)도 맞고, `S-T2`는 `S-T27`에 걸리지 않습니다. 통과한 시험이 없는 ID가 있으면 종료 코드 1입니다. ID는 시험 이름 자체에 답니다(`node --test`의 JUnit 보고서는 `describe` 이름을 싣지 않습니다). 같은 ID에 통과와 실패가 섞이면 통과로 세므로, 시험 실행 자체가 통과했는지는 따로 봅니다 | 단계를 끝낼 때(docs/PROGRESS.md 턴 규칙) |
| `records.mjs` | 공용 기록 표 맞추기(ADR-0190 결정 3). 커밋 본문의 정합 점검 행(`정합 점검:`으로 시작하는 R 행)과 BUILD_ORDER 체크로 docs/review/consistency-review.md R 표, docs/00-summary.md §4, docs/wbs/wbs.md·wbs.csv 상태 칸을 맞춥니다. `--check`는 고칠 것이 있으면 1, 읽기·실행 오류는 2, `--next-r`는 다른 갈래의 작업 가지까지 본 다음 R 번호. 기록 크기도 봅니다(ADR-0283 결정 1): docs/PROGRESS.md와 docs/lanes/lane1.md·lane2.md·lane3.md·lane4.md·lane5.md가 40,960바이트(줄 끝을 LF로 바꾼 UTF-8 바이트 수)를 넘으면 `--check`는 그 파일을 알리고 1, 맞추기는 경고만 찍습니다(정리 목록 `lane*-cleanup.md`·감독 기록 `coord.md`·보관 파일은 보지 않습니다). 지난 커밋의 잘못된 행과 겹친 번호는 경고하고 건너뜁니다. 갈래 1(루프)만 돌립니다 | 루프 턴(손으로) |
| `ledger.mjs` | 완성 장부(ADR-0256 결정 2, docs/architecture.md §8.6). 정본의 시험 시나리오 표 판정 기준을 ①②③ 단위로 나눈 항목, 시나리오가 가리키지 않는 FR·NFR·POL, ASVS 추적 표의 행마다 상태 하나(자동 시험·ID만·측정·사람 확인·미검증·다른 단계·없앰·해당 없음·빈칸)와 등급(A·B·C)을 정해 `docs/review/ledger/`에 씁니다. 자동 시험은 시험 이름에 ID와 바로 뒤 세부 번호(`S-T23 ①`)가 함께 있는 것이고, 손으로 정하는 상태·등급은 `docs/review/ledger-notes.md`에서 읽습니다. `--check`는 고칠 것이 있으면 1, `--scope`·`--batch <묶음> --require`는 범위에 빈칸이나 ID만이 있으면 1, notes·범위·인자 오류는 2. 시험 통과 여부는 보지 않습니다(`trace-check.mjs` 몫). 첫 줄이 `// asvs-report: ignore`인 `tools/ci` 아래 파일은 건너뜁니다 | 묶음을 끝낼 때(`--batch <묶음> --require`), 장부를 고칠 때 |
| `brief.mjs` | 묶음 지시서(ADR-0256 결정 9, docs/architecture.md §8.6 묶음 절차 1). `--batch <묶음>`이면 묶음 표 행, 단계 줄 원문, 장부 범위의 판정 항목, 묶음 ID가 나오는 정본 자리(문서:줄과 가까운 제목), 코드 자리, 닿을 CI 잡, 자주 놓친 결함, 읽기 규칙을 한 장(6만 자 안)으로 뽑는다. 정본에서 그때마다 뽑으므로 사본이 아니다. `--out <파일>`로 저장소 밖에 쓰고 담당에게 그 경로를 준다. 끝 코드 0·2 |
| `roles-check.mjs` | 합치기 전 역할 확인(ADR-0270 결정 5, docs/architecture.md §8.6의 4 '역할 나누기', 계획 `docs/review/plans/W7-L1-roles-check.md`). `--base`(기본 `origin/develop`)..`--head`(기본 `HEAD`) 범위의 커밋마다 마지막 꼬리말 덩이의 `Batch`·`Role`·`Agent-Session`(리뷰 반영은 `Fix-By: test|impl`과 지적마다 `Finding`)을 읽고, 합치기 커밋이 없는지, 묶음마다 역할의 차례(ADR-0372 결정 5, 계획 `docs/review/plans/FIX-roles-tdd.md`: 시험 먼저 코드 묶음은 계획 → 시험 → 리뷰 → 구현이고 검증은 없어도 되며 있으면 첫 구현 뒤, 리뷰와 검증 사이는 보지 않고 마지막 검증은 마지막 코드 고침 뒤, 시험 파일을 바꾼 마지막 시험 쪽 커밋 뒤에는 센 리뷰 커밋이 있어야 함(시험 고정), 문서 묶음은 계획 → 작성 → 리뷰, 리뷰 반영은 지적마다 시험 쪽이 먼저)와 구성, 구현 쪽 커밋이 시험 파일(`*.test.*`·`*.spec.*`·`test_*.py`·`test/`·`test-int/`·`test-sim/`·`__tests__/`·`e2e/`)을 바꾸지 않았는지, 코드를 쓰지 않는 역할(plan·review·verify·record·doc)이 허용 목록(`docs/` 아래와, 코드 경로 `apps/`·`services/`·`packages/`·`data/`·`infra/`·`tools/`·`.github/` 밖의 `.md`) 밖을 바꾸지 않았는지, 세션 하나가 역할 하나만 맡았는지, 머리 커밋의 계획 파일에 절('실패 확인'·'담당 표'는 늘, '리뷰'는 리뷰 커밋이 있거나 시험 먼저 코드·시험만 묶음이면, '검증'은 검증 커밋이 있으면)과 담당 표가 있는지, review·verify 커밋이 그 묶음 계획 파일의 자기 절('리뷰'·'검증')을 첫 부모보다 바꿨는지(빈 줄·줄 끝 공백만 바꾼 것은 안 바꾼 것, 세지 않는 커밋은 구성·차례에서 없는 것으로 봅니다) 봅니다. 위반을 모두 찍고 1, 인자·git 오류와 빈 범위는 2입니다. `Role: record`만 있는 묶음은 계획 파일을 보지 않습니다. 제품 코드 없이 시험만 고치는 묶음은 plan 커밋 하나가 꼬리말 `Batch-Kind: test-only`로 밝히고(종류 `시험만`, 계획 `docs/review/plans/W7-L1-roles-testonly.md`), 구현 없이 계획·시험·리뷰 커밋으로 꾸리며(검증은 없어도 되고 있으면 마지막 검증은 시험 파일을 고친 마지막 시험 쪽 커밋 뒤, 시험 고정도 봄) 그 묶음의 시험 쪽 커밋은 시험 파일과 문서 경로만 바꿉니다. 구현을 먼저 하고 독립 시험 담당이 뒤에 시험을 쓰는 코드 묶음(정방향 묶음, ADR-0281 결정 5)은 plan 커밋 하나 이상이 꼬리말 `Batch-Order: impl-first`로 밝히고(첫 impl·test 커밋보다 앞에서, 시험만·문서 묶음에는 달지 않음, 종류 `코드(정방향)`, 계획 `docs/review/plans/W8-L1-roles-implfirst.md`), 계획·시험·구현 커밋이면 되며(리뷰·검증은 없어도 되고 시험 고정은 보지 않음), 첫 시험과 첫 구현 사이 차례를 보지 않는 대신 리뷰·검증이 있으면 첫 리뷰·검증이 첫 시험·구현 뒤인지와 시험 쪽 커밋(test, `Fix-By: test`)이 시험 파일과 문서 경로만 바꾸는지 봅니다. `Batch-Order` 값은 `impl-first`·`test-first`(꼬리말 없음과 같음) 둘이고 그 묶음에서 이 꼬리말을 단 마지막 plan 커밋의 값이 차례이며, 정방향에서 시험 먼저로 바꾸는 plan 커밋도 첫 시험·구현 커밋보다 앞서야 합니다. A등급 구현 리뷰(ADR-0381, 계획 `docs/review/plans/FIX-roles-agrade.md`)는 `--base` 커밋의 `docs/lanes/coord.md`에 펜스 밖 줄 `- ADR-0381 적용 시각: <오프셋이 붙은 시각>`이 있을 때만 봅니다(줄이 둘 이상이거나 시각을 읽지 못하면 2, 줄이 없으면 지금과 같음). 범위 안 첫 plan 커밋의 작성 시각(`%aI`)이 그 시각과 같거나 뒤인 묶음만 꼬리말 `Batch-Grade`(plan 커밋에만 하나, 값 `A`, 시험만·문서 묶음에는 달지 않음)와 `Review-Of`(review 커밋에만 하나, 값 `test`·`impl`)의 꼴을 보고, `Batch-Grade: A`를 단 코드 묶음(종류 `코드(A)`·`코드(정방향·A)`)은 등급을 단 뒤의 review 커밋마다 `Review-Of`가 있는지, `Review-Of` 커밋이 계획 파일 '리뷰' 절 아래 자기 하위 절(`### 시험 리뷰`·`### 구현 리뷰`)을 바꿨는지, 센 `Review-Of: impl` 커밋이 있고 첫 구현 뒤·마지막 코드 고침 뒤에 오는지, 시험 고정을 시험 리뷰로 채웠는지, 구현 리뷰 뒤의 구현 커밋 본문에 `IR-NN 시험 없음: <까닭>` 줄과 '구현 리뷰' 하위 절의 같은 지적 줄이 있는지, 시험 리뷰와 구현 리뷰를 같은 세션이 맡지 않았는지, 머리 계획 파일의 하위 절이 차 있고 '구현 리뷰'에 '판정' 줄이 있는지 봅니다 | 감독이 합치기 전에 손으로 |
| `vuln-deadline.mjs` | 취약점 조치 기한과 예외 만료 판정(docs/devops.md §4.4 '조치 기한 판정', BUILD_ORDER BAS-010 ①, ADR-0259 결정 10). pnpm 내장 의존성 검사(`pnpm audit --json`)·라이선스 검사(`pnpm licenses list --json`) 결과와 예외 파일 `vuln-exceptions.json`을 읽어, 유효한 예외가 없는 치명·높음이면 실패하고 중간 이하는 알림만 남깁니다. 검사 결과를 읽지 못하거나 형식이 틀리면 막고, pnpm `auditConfig`의 무시 설정이 있어도 막습니다 | `security-scan.yml` |
| `scan-tools.mjs` | 외부 보안 검사 도구의 고정 표(gitleaks 판·주소·SHA-256, Trivy 이미지 다이제스트)와 실행(docs/devops.md §4.4 '외부 보안 검사 게이트', ADR-0263 결정 1·2·7). `fetch-gitleaks`는 GitHub 릴리스 묶음을 받아 SHA-256이 맞을 때만 실행 파일 하나를 꺼내고(받아 둔 묶음도 다시 잽니다), `gitleaks`는 설정(`gitleaks.toml`)·무시 목록(`gitleaks-ignore`)의 꼴(허용 블록의 `targetRules`, `^…$`로 묶은 좁은 값 꼴, 8자 이상 `stopwords`)을 본 뒤 실행 때 만든 미끼 비밀을 먼저 찾게 하고 못 찾으면 이력을 보지 않고 끝내며, 찾으면 지금 커밋에서 닿는 전체 이력(`--all-refs`면 모든 가지·태그)을 병합 커밋의 차이(`-m`)까지 가려(`--redact`) SARIF로 냅니다. `trivy-config`·`trivy-image`는 다이제스트 고정 Trivy(GHCR)를 `docker run --network none`으로 띄워 IaC 설정 검사·이미지 비밀 검사만 합니다(검사 규칙·취약점 자료를 받지 않습니다). 두 검사 모두 실행 때 만든 미끼(높음이 나와야 할 Dockerfile·Terraform·값 파일로만 그려지는 작은 차트, 내장 허용 경로 아래 것까지 가짜 비밀을 담은 작은 이미지 묶음)를 같은 인자로 먼저 돌려 못 찾으면 대상을 보지 않고 끝내고, 설정 검사는 대상 안의 줄 안 무시 주석(`trivy:ignore`·`tfsec:ignore`)을 막으며 공용 차트를 CI 값 파일(`trivy-chart-values.yaml`)로도, 함께 켤 수 없는 HPA·KEDA 때문에 그 위에 `trivy-chart-values-keda.yaml`을 덧씌워 한 번 더 그립니다. 판정은 하지 않습니다 | `security-scan.yml`(`secrets`·`iac-config`), `build-image.yml`(`build`) |
| `scan-gate.mjs` | 외부 보안 검사 판정(ADR-0263 결정 4·5, ASVS 13.3.1·15.3.6·16.5.3). gitleaks·CodeQL·Trivy의 SARIF를 읽어 비밀은 하나라도, CodeQL·Trivy 설정 검사는 보안 등급 7.0 이상과 CodeQL 프로토타입 오염 쿼리 셋을 막고 나머지는 알림만 남깁니다. 그 쿼리 셋이 돈 흔적이 없거나, 결과 파일이 없거나 틀리거나, gitleaks가 누출 아닌 까닭으로 끝나면 막습니다. 예외는 `scan-exceptions.json`(도구·규칙·경로·사유·이슈·맞을 결과 수 `count`·만든 날·만료일, 만료 30일 [가정])뿐이고 비밀 검사 결과는 예외로 풀지 않습니다. 설계로 받아들인 결과(IaC 설정 검사만)는 같은 파일에 이슈 대신 근거 ADR(`adr`, `docs/adr`의 그 파일 본문에 그 규칙 ID가 있어야 합니다)과 다시 볼 날(`reviewOn`, 1년 [가정] 안)을 적은 줄로 두고, 알림 줄에 '받아들인 결과 ADR-…(다시 볼 날 …)'로 남깁니다(ADR-0263 결정 12·13). 한 줄에 `count`보다 많은 결과가 맞으면 막고, 쓰이지 않는 줄은 푸시·예약 실행에서 막고 PR(`--event pull_request`)에서는 알림만 남깁니다. 보고서·잡 요약에는 규칙·파일·줄(·커밋)만 적습니다 | `security-scan.yml`, `build-image.yml` |
| `check-repo-visibility.mjs` | 봇 저장소 `peaket-bots`가 `infra/stacks/global/github/repositories.tf`에서 글자 그대로 `visibility = "private"`인지 봅니다(POL-026, ADR-0263 결정 13). 저장소 리소스의 visibility가 맵 값(each.value.visibility)을 그대로 쓰는지도 봅니다. 공개 모노레포(GIT-0001)를 받아들인 결과로 두는 대신 따로 막습니다 | `security-scan.yml`(`iac-config`) |
| `entry.mjs` | 판정 도구의 직접 실행 판별(실제 경로로 견줌). 이름은 같은데 경로가 맞지 않으면 통과가 아니라 실패로 끝냅니다(ADR-0263 결정 13 ⑦) | `scan-gate.mjs`·`scan-tools.mjs`·`vuln-deadline.mjs`·`check-repo-visibility.mjs`·`kyverno-policies.mjs`·`gitops-check.mjs`·`supply-chain-verify.mjs` |
| `check-lint-disables.mjs` | 보안 린트 규칙(`peaket-web/*`·`peaket-service/*`)이나 모든 규칙을 끄는 `eslint-disable` 주석을 찾아 거절합니다. 이름을 단 예외는 `lint-disable-exceptions.json`(파일·까닭)에만 둡니다(디자인 캔버스 보드 파일 54곳). docs/devops.md §4.4, BUILD_ORDER BAS-010 ①, ADR-0259 결정 12 | `ci.yml`의 `lint-guard` |
| `check-docker-timeouts.mjs` | Docker 호출 시간 제한 점검(ADR-0283 결정 4). git이 추적하는 `apps/`·`services/`·`packages/`의 시험 파일(`*.test.*`·`*.spec.*`이거나 `test/`·`test-int/`·`test-sim/`·`__tests__/`·`e2e/` 아래)에서 첫 인자가 `docker`인 `execFileSync`·`execFile`·`spawnSync`·`spawn`·`execSync`·`exec` 호출마다 옵션에 `timeout`이 1~300,000(ms) 정수 숫자로 바로 적혀 있는지 봅니다. 엔진이 멈추면 시험이 몇 시간이 아니라 5분 안에 실패하게 하려는 것입니다. 문제를 모두 찍고 1, Docker 호출을 하나도 찾지 못해도 1, 인자·git 오류는 2입니다. `tools/`·`loadtest/`는 보지 않습니다 | `tools-check.yml` |
| `mesh-policies.mjs` | 메시 포트별 허용 정책 생성기(D-T36, ADR-0285, BUILD_ORDER HOT-420). 원천 `deploy/platform/mesh/port-allow.yaml`, `deploy/gateways/` 맨 위 YAML의 라우트 백엔드와 공개키 묶음 주소, `docs/api/proto`의 서비스·메서드로 `deploy/platform/mesh/policies.yaml`(운영 오버레이: 노드 프록시·웨이포인트 인가 정책, 웨이포인트, 업무 gRPC Service)과 `meshless-networkpolicies.yaml`(메시 없는 실행의 NetworkPolicy)을 만듭니다. `--write`는 쓰고 `--check`는 견줍니다. 다르거나 원천이 라우트·proto·배포 단위 값과 어긋나면 `막음: <파일>: <까닭>`을 모두 찍고 1, 인자 오류는 2입니다. 워크로드·라우트·proto를 하나도 읽지 못해도 1입니다 | `tools-check.yml` |
| `kyverno-policies.mjs` | Kyverno CEL 정책 생성기(BUILD_ORDER BAS-150·BAT-085, ADR-0318). 원천 `deploy/policies/kyverno/policy-values.yaml`에서 환경별 `envs/{demo,staging,prod}/policies.yaml`(서명·출처·다이제스트 `ImageValidatingPolicy`, 허용 레지스트리·파드 기준·핫패스 배치 `ValidatingPolicy`)을 만듭니다. `--write`는 쓰고 `--check`는 견줍니다. 손 고침, 미해결 자리 표시(`<ECR_ACCOUNT>`), 환경 누락·중복, 접두사 끝 `/` 누락, 글롭(`*`), 시스템 네임스페이스 혼입이면 1, 인자 오류는 2입니다. ECR 계정은 4-4-4 표기를 받아 12자리로 바꾸고 `{ecr}` 자리에 넣습니다 | `tools-check.yml`, `gitops-check.yml`(시험) |
| `gitops-check.mjs` | 배포 상태 정적 검사(BUILD_ORDER BAS-150·BAT-085, ADR-0319). 최종 오버레이(환경 값이 있으면 Helm, 없으면 배포 단위 값), 운영 메시 필수(D-T28), 환경별 허용 레지스트리(D-T33), 배포 값의 이미지 다이제스트(태그 금지), 승격 값의 서명·출처 증명(D-T32 ③)을 봅니다. `--check [--root] [--env] [--image]`이고 값이 없으면 '아직 승격 없음'을 남기고 건너뜁니다. 출력은 검사마다 `ok`·`skip`·`fail` 한 줄과 요약입니다. 실패가 있으면 1, 인자 오류는 2 | `gitops-check.yml` |
| `supply-chain-verify.mjs` | 이미지 서명·SLSA v1 출처 증명 판정(BUILD_ORDER BAS-150·BAT-085, ADR-0319). cosign 신원 정규식을 앞에서 앵커하고, 출처 증명의 `predicateType`·`buildType`·`workflow.repository`·`.path`·`.ref`·`runner_environment`를 봅니다. 증명에 `runner_environment`가 없으면 인증서의 Fulcio 확장 1.3.6.1.4.1.57264.1.11을 작은 DER 파서로 읽고, 둘 다 없으면 닫힘 실패입니다. `--attestation <파일>`이면 cosign을 부르지 않고 그 증명만 봅니다. 고정물은 `tools/ci/fixtures/`(개인 키 없음) | `gitops-check.mjs`, 손 실행 |
| `git-fixture.mjs` | 시험용 임시 git 저장소. 시험만 씁니다 | `*.test.mjs` |

## 로컬에서 돌리기

저장소 뿌리에서 실행합니다.

```bash
node --test "tools/ci/*.test.mjs"
```

```bash
node tools/ci/changes.mjs --base develop
```

```bash
GITHUB_REPOSITORY=peaket/peaket GITHUB_REF_NAME=develop node tools/ci/ci-base.mjs --head "$(git rev-parse HEAD)"
```

```bash
node tools/ci/check-workflows.mjs
```

```bash
node tools/ci/kyverno-policies.mjs --check
node tools/ci/gitops-check.mjs --check
```

외부 보안 검사 판정은 결과 파일만 있으면 로컬에서도 돕니다(gitleaks·CodeQL은 이 PC에서 돌리지 않고 CI가 냅니다, ADR-0263 결정 11).

```bash
node tools/ci/scan-tools.mjs trivy-config --out out/trivy-config
node tools/ci/scan-gate.mjs --tool trivy-config --sarif out/trivy-config
```

```bash
node tools/ci/check-codeowners.mjs
```

```bash
node tools/ci/check-workspace-protocol.mjs
```

```bash
node tools/ci/check-merge-tree.mjs --target main --candidate HEAD
```

```bash
node tools/ci/release-plan.mjs start --kind release --from develop
```

`release-plan.mjs`는 원격 가지를 `origin/…`으로 읽습니다(`finish`의 후보, 열린 `release/*`·`hotfix/*`). 결과는 `GITHUB_OUTPUT`이 있으면 그 파일에, 없으면 JSON으로 표준 출력에 냅니다. `--notes 파일`을 주면 변경 기록을, `--package-json 파일`을 주면 버전을 올린 `package.json`을 그 파일에 씁니다.

`branch-watch.mjs`는 GitHub API를 부릅니다. 로컬에서는 `GITHUB_REPOSITORY=peaket/peaket`과 읽기 토큰 `GITHUB_TOKEN`(공개 저장소는 없어도 되지만 호출 한도가 낮습니다)을 주고 `node tools/ci/branch-watch.mjs weekly`처럼 돌립니다. `count`는 PR 사건 파일도 읽습니다(`pull_request.number`, `head.ref`, `head.repo.full_name`, `base.ref`. `head.repo`가 없으면 포크로 보고 세지 않습니다). API 주소는 `GITHUB_API_URL`(없으면 `https://api.github.com`)입니다.

`branch-policy.mjs`는 GitHub가 주는 PR 사건 파일을 읽습니다. 로컬에서는 같은 모양의 JSON(`pull_request.title`, `body`, `head.ref`, `head.sha`, `base.ref`, `base.sha`)을 만들어 `GITHUB_EVENT_PATH`로 넘깁니다. `ci-summary.mjs`는 잡 결과를 `NEEDS` 환경 변수(JSON)로 받습니다.

- `node --test`에는 폴더가 아니라 따옴표로 감싼 글롭을 줍니다. Node 24는 폴더 이름을 파일로 읽습니다.
- 시험은 운영체제의 임시 폴더에 git 저장소를 만들고, 시험 프로세스가 끝날 때 지웁니다. 시험 시간은 1분 안팎입니다.

### 계약 깨짐 검사(`contract-breaking.mjs`)

도구는 판과 다이제스트를 고정한 공식 이미지(`tufin/oasdiff` v1.34.1, `asyncapi/cli` 6.2.2)를 `docker run --rm --network none`으로 부릅니다. 그래서 Docker가 있어야 하고(개발 PC는 Docker Desktop), 메시지 본문 변환이 `packages/contracts`의 `yaml`을 쓰므로 `pnpm install` 뒤에 돌립니다. 네트워크를 끊는 까닭은 AsyncAPI CLI가 실행 기록을 밖으로 보내려 하기 때문입니다. 이미지 판을 올릴 때는 `IMAGES`의 다이제스트를 Docker Hub에서 확인한 값으로 바꾸고 게시 뒤 3일을 기다립니다(docs/devops.md §4.4).

```bash
node tools/ci/contract-breaking.mjs --target develop --pull-request --labels '[]'
node tools/ci/contract-breaking.mjs services
```

알림(건너뛴 기준), `::warning`(oasdiff WARN), 실패를 차례로 찍고, 실패가 있으면 1로 끝납니다.

### 마이그레이션·릴리스 플래그 검사(F-09-2)

| 스크립트 | 하는 일 | 설정 |
| --- | --- | --- |
| `migration-check.mjs` | 마이그레이션 파일 이름·번호·journal·첫 줄 `-- peaket:no-transaction` 표시, N-1 축소 변경, 서비스별 `db/roles.sql`, Squawk를 본다. `check`·`squawk`·`n1`·`roles`·`all`. | Squawk 설정 `tools/ci/squawk.toml`, 예외 `tools/ci/squawk-exceptions.json`. 실행 파일은 `PEAKET_SQUAWK` 또는 `--squawk`로 받는다. 없거나 결과를 읽지 못하면 끝 코드 2다. |
| `release-flags.mjs` | flagd 파일 모드 정의의 소유자·만료일·기본 꺼짐과 환경별 중복, 로컬 한정(출시 환경 금지), JSON과 ConfigMap 매니페스트 일치를 본다. 만료는 경고만 한다. | `deploy/envs/<환경>/flags/peaket.json`과 같은 폴더의 `configmap.yaml`. |

```bash
node tools/ci/migration-check.mjs check
node tools/ci/migration-check.mjs roles
node tools/ci/migration-check.mjs n1 --base origin/develop
PEAKET_SQUAWK=<squawk 실행 파일> node tools/ci/migration-check.mjs squawk --base origin/develop
node tools/ci/release-flags.mjs --check --local-only
```

- Squawk는 `--reporter json` 결과의 `rule_name`을 읽고, 읽지 못하면 통과로 세지 않는다.
- `.github/workflows/migration-check.yml`은 Squawk 이미지를 다이제스트로 고정해 실행 파일만 꺼내 쓴다.
- 배포 직전 준비의 정적 시험은 `node --test tools/ci/f09-2-t3.test.mjs`·`node --test tools/ci/f09-4-t3.test.mjs`다.
