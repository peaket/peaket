# 완성 장부: devops

`tools/ci/ledger.mjs`가 정본에서 다시 쓴다. 손으로 고치지 않는다(상태·등급·사유는 `docs/review/ledger-notes.md`). 원천: `docs/devops.md`. 전체 개수와 이 도구의 한계는 `docs/review/ledger/README.md`에 있다.

| 등급 | 자동 시험 | ID만 | 측정 | 사람 확인 | 미검증 | 다른 단계 | 없앰 | 해당 없음 | 빈칸 | 합계 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| B | 137 | 0 | 3 | 0 | 2 | 3 | 0 | 0 | 1 | 146 |
| 합계 | 137 | 0 | 3 | 0 | 2 | 3 | 0 | 0 | 1 | 146 |

## docs/devops.md

| 항목 | 세부 | 제목 | 판정 기준 앞부분 | 상태 | 등급 | 근거 |
| --- | --- | --- | --- | --- | --- | --- |
| D-T1 | — | 대형 회차(오픈 20:00 KST)가 승인된다 | 10분 안에 `calendar/freeze.json`에 18:30~21:00 창이 생기고, AppProject deny 창(크론이 그날 09:30 UTC… | 자동 시험 | B | 시험: services/freeze-calendar/test/f023-calendar.test.ts |
| D-T2 | — | D-T1 창 안에서 데모가 아닌 운영 승격 PR을 병합하려 한다 | `gitops-check`가 거부하고, ArgoCD 자동 동기화도 막힌다. 코드 저장소의 `develop`·`main` 병합과 출시 태그는 평소대로 된다 | 자동 시험 | B | 시험: tools/ci/freeze-gate.test.mjs |
| D-T3 | — | 대형 회차에서 T-100분에 시작한 카나리(§6.2)가 표본 부족으로… | `freeze-guard`가 카나리를 중단하고, T-30분 점검의 '진행 중 배포 0건'이 통과한다 | 자동 시험 | B | 시험: services/freeze-calendar/test/f023-guard.test.ts |
| D-T4 | — | `freeze-calendar`가 온세일 일정 파일을 읽지 못하거나… | 파일은 그대로다. 30분 뒤 SEV2 경보가 나고, 2시간 뒤 운영 승격이 거부된다 | 자동 시험 | B | 시험: services/freeze-calendar/test/f023-calendar.test.ts, tools/ci/freeze-gate.test.mjs |
| D-T5 | — | 동결 중에 `emergency-change` 라벨과 인시던트 번호가… | 이전 다이제스트로 바꾸는 변경이면 게이트를 통과하고, commander만 수동 동기화할 수 있다. 새 다이제스트를 넣으면 거부된다… | 자동 시험 | B | 시험: tools/ci/freeze-gate.test.mjs |
| D-T6 | — | 서버 오류 2%를 내는 카나리(구간 요청 1,000건, 오류 20건)… | 앞의 것은 분석이 실패해 자동 중단되고 안정판이 100%가 된다. SEV2 경보에는 RB-23 링크가 붙는다. 뒤의 것은 오류 5건 [가정]에 못 미쳐 실패로… | 자동 시험 | B | 시험: deploy/platform/test/f0911-canary.test.mjs |
| D-T7 | — | 분석 구간의 카나리 요청이 200건 미만. 요청이 200~999건인… | 200건 미만이면 판정 불가로 멈추고 사람의 결정을 기다린다. 200~999건이면 p99 대신 p95로 지연을 비교한다. 5% 단계에서는 지연을 비교하지 않아… | 자동 시험 | B | 시험: deploy/platform/test/f0911-canary.test.mjs |
| D-T8 | — | 확장 마이그레이션을 적용한 DB에서 N-1 앱 시험 묶음을 실행한다 | 통과한다. 옛 열을 지우는 축소 마이그레이션을 같은 배포에 넣으면 N-1 시험이 실패해 PR이 막힌다 | 자동 시험 | B | 시험: packages/platform/test-int/migrations.int.test.ts, services/identity-svc/test-int/n1-compat.int.test.ts 외 3곳 |
| D-T9 | — | `-- peaket:no-transaction` 표시가 있는 파일의… | 트랜잭션 밖에서 성공하고 기록 표에 남는다. 표시가 없는 파일에 같은 문장이 있으면 Squawk가 막는다 | 자동 시험 | B | 시험: packages/platform/test/migrations.test.ts, tools/ci/migration-check.test.mjs |
| D-T10 | — | 핫 테이블에 긴 트랜잭션이 열린 상태에서 그 표를 바꾸는 마이그레이션 | 3초 뒤 물러나 5회 다시 시도한 뒤 잡이 실패한다. 롤아웃은 시작되지 않는다. 그동안 핫패스 p99는 변하지 않는다 | 자동 시험 | B | 시험: packages/platform/test-int/migrations.int.test.ts, packages/platform/test/migrations.test.ts |
| D-T11 | — | 서명이나 출처 증명이 없는 이미지 배포 | 스테이징·운영에서는 기동이 거부되고, 데모에서는 위반이 기록된다. 구현(추천 적용 2026-11-20, BAT-085, ADR-0318):… | 자동 시험 | B | 시험: deploy/policies/test/f028k-leader-pod-mark.test.mjs, deploy/policies/test/kyverno-policies.test.mjs 외 1곳 |
| D-T12 | ① | 워크플로가 서드파티 액션을 태그로 참조하거나, 조직 허용 목록에 없는… | ① 저장소의 워크플로 검사(`tools/ci/check-workflows.mjs`)가 PR에서 막는다: 태그·가지·짧은 SHA 참조와, GitHub 소유가… | 자동 시험 | B | 시험: tools/ci/check-workflows.test.mjs |
| D-T12 | ② | 워크플로가 서드파티 액션을 태그로 참조하거나, 조직 허용 목록에 없는… | ② 조직 정책 때문에 워크플로가 실패한다(소유자가 조직 설정을 적용한 뒤 한 번 확인한다). 연결: ADR-0263 결정 10(추천 적용 2026-11-10… | 미검증 | B | BAT-202 · 조직 Actions 정책은 GitHub 조직 설정이라 저장소 시험으로 보지 못한다. 2026-11-10 조직 API에서 `sha_pinning_required: true`·허용 목록을 읽었지만… |
| D-T13 | — | 수정본이 공개된 지 31일째인 높음 등급 취약점이 있는 이미지를… | 승격 PR이 막힌다. 30일 뒤 만료되는 예외 기록이 있으면 통과하고, 예외가 만료되면 다시 막힌다 | 미검증 | B | 새 기능 · 승격 PR이 이미지 취약점 기한을 보지 않는다. `tools/ci/vuln-deadline.mjs`의 보고서를 쓰는 자리가 없다 |
| D-T14 | — | 입장 시간 중 스캐너 새 버전 배포 | 근무 중인 스캐너는 옛 버전을 유지하고, 다음 근무를 준비할 때 새 버전이 적용된다 | 자동 시험 | B | 시험: apps/scanner/test/sw-update.test.ts |
| D-T15 | — | 옛 HTML을 연 탭이 새 배포 뒤 자산을 요청 | 옛 정적 자산이 그대로 응답되고(404 없음), 클라이언트 탐색에서는 `deploymentId`가 달라 페이지 전체를 새로 고친다 | 빈칸 | B | — |
| D-T16 | — | `ttl` 6시간이 지난 스테이징 스택 | 다음 정리 실행 때 삭제된다. 삭제가 실패하면 SEV2 경보가 난다 | 자동 시험 | B | 시험: tools/ci/staging-infra.test.mjs |
| D-T17 | — | 오픈 시각을 수요일 04:10(KST)으로 등록 | 오픈 간격 규칙 검사와 같은 자리에서 거부된다(관리형 유지보수 창) | 자동 시험 | B | 시험: services/core-svc/test/partner-production.http.test.ts, services/core-svc/test/registration.test.ts |
| D-T18 | ① | 로컬 kind에서 파드 하나에 peaket.io/diagnose=hea… | ① 그 파드가 준비 상태를 내리고 진행 중인 요청을 마친다. 그 뒤 진단 보고서와 힙 스냅샷을 증거 저장소(AWS 흉내 서버 moto의 S3)에 올리고 다시… | 자동 시험 | B | 시험: packages/platform/test/diagnose.test.ts, packages/platform/test/evidence-store.test.ts 외 2곳 |
| D-T18 | ② | 로컬 kind에서 파드 하나에 peaket.io/diagnose=hea… | ② `--disable-sigusr1`이 없는 Node 파드는 Kyverno가 거부한다(Kyverno 정책은 BUILD_ORDER BAS-150. … 로 나눈… | 자동 시험 | B | 시험: tools/local/e2e/kyverno.e2e.mjs |
| D-T19 | ① | 서비스 템플릿의 준비 조건에 Redis 호출을 넣은 판과, 정상 판에서… | ① 앞의 판은 템플릿 시험이 실패해 PR이 막힌다. … 로 나누고 | 자동 시험 | B | 시험: packages/platform/test/control.test.ts, packages/platform/test/readiness-deps.test.ts |
| D-T19 | ② | 서비스 템플릿의 준비 조건에 Redis 호출을 넣은 판과, 정상 판에서… | ② 정상 판은 Redis가 멈춰도 준비 상태가 그대로이고 생존 프로브 재시작은 0이다. 요청에는 즉시 실패나 대체 경로로 답한다. … 로 나누고 | 자동 시험 | B | 시험: packages/platform/test-int/probes.int.test.ts |
| D-T19 | ③ | 서비스 템플릿의 준비 조건에 Redis 호출을 넣은 판과, 정상 판에서… | ③이벤트 루프를 2초씩 막아도 준비 상태가 유지되고(준비 프로브 5초·시간 초과 3초·연속 6회 [가정]) Service에서 빠지는 파드는 0이다. … 로… | 자동 시험 | B | 시험: tools/local/chart.test.mjs, tools/local/e2e/probes.e2e.mjs |
| D-T19 | ④ | 서비스 템플릿의 준비 조건에 Redis 호출을 넣은 판과, 정상 판에서… | ④ 같은 시험을 쿠버네티스 기본값(시간 초과 1초·연속 3회)으로 돌리면 빠지는 것을 기록해 값의 근거로 남긴다(측정, 결과… | 측정 | B | BAT-075 · 쿠버네티스 기본 준비 프로브(10초·시간 초과 1초·연속 3회)로 이벤트 루프를 2초씩 막는 비교를 로컬 kind에서 돌려, Service에서 빠진 파드 수와 그 시각을 적는다(판정이 아니라 값의… |
| D-T20 | — | 스트림 작업자 판 올리기: 사건을 계속 보내면서 작업자를 롤링으로… | 새 파드는 커밋한 위치부터 이어 읽고, 판매 좌석·금액 누적이 끊김 없이 정답과 같다(겹친 행은 읽을 때 지운다). 쓰기 성공 전에 커밋한 묶음이 없다 | 다른 단계 | B | INF-020 · 실제 클러스터의 롤링 배포가 필요하다 |
| D-T21 | — | `feature/*` 가지에서 `main`으로 PR을, 같은 가지에서… | `main` PR은 가지 규칙 검사가 실패해 병합되지 않는다. `develop` PR은 스쿼시로 병합된다 | 다른 단계 | B | 구간 5(인프라 구축) · 실제 GitHub 가지 규칙에 PR을 내 본다 |
| D-T22 | — | `release/1.5.0`을 마무리하기 전에 `main`에만 있는… | 병합 결과 트리가 후보 트리와 달라 필수 검사가 실패한다. `main`을 릴리스 가지에 병합하고 새 후보를 데모에서 검증한 뒤에 통과한다 | 자동 시험 | B | 시험: tools/ci/check-merge-tree.test.mjs, tools/ci/release-plan.test.mjs |
| D-T23 | — | `release/1.5.0` 마무리 | `main` 병합 커밋에 `v1.5.0` 태그와 GitHub Release가 생긴다. 운영 승격 PR은 데모에서 검증한 다이제스트로 열린다(다시 빌드 없음)… | 자동 시험 | B | 시험: tools/ci/release-plan.test.mjs |
| D-T24 | — | 사람 계정이 `v1.5.0` 태그를 옮기거나 지우거나… | 규칙 세트가 거부하고 조직 감사 로그에 남는다 | 다른 단계 | B | 구간 5(인프라 구축) · 실제 GitHub 태그 규칙과 조직 감사 로그로 본다 |
| D-T25 | — | `release/1.6.0`이 열려 있는 동안… | `main`에 `v1.5.1` 태그가 붙는다. 역병합 PR의 대상은 `develop`이 아니라 `release/1.6.0`이다 | 자동 시험 | B | 시험: tools/ci/release-plan.test.mjs |
| D-T26 | — | 대형 회차 동결 창 안에서 `hotfix/1.5.2`를 마무리한다 | `main` 병합과 태그는 된다. 운영 승격 PR은 동결 게이트에 막혔다가 창이 끝난 뒤 진행된다 | 자동 시험 | B | 시험: tools/ci/freeze-gate.test.mjs |
| D-T27 | — | 서비스 템플릿에서 우아한 종료를 뺀 판(공용 gRPC 서버가 마감 없이… | 앞의 판은 진행 중이던 호출이 끊겨 템플릿 시험이 실패하고 PR이 막힌다. 정상 판은 그 호출을 성공으로 끝내고 새 호출은 받지 않는다 | 자동 시험 | B | 시험: packages/platform/test-int/shutdown.int.test.ts, packages/platform/test/grpc-server.test.ts |
| D-T28 | — | 운영 오버레이에서 서비스 네임스페이스의 앰비언트 등록 라벨을 지우거나… | gitops-check의 정책 시험이 실패해 PR이 막힌다. 로컬·데모 오버레이의 같은 설정은 통과한다. 구현(추천 적용 2026-11-20, BAT-085… | 자동 시험 | B | 시험: tools/ci/gitops-check.test.mjs |
| D-T29 | ① | 서비스 템플릿의 시작 작업(추천 적용 2026-10-28… | ① 동안은 준비 상태가 아니다. … 은 계속 준비 상태가 아니고, | 자동 시험 | B | 시험: packages/platform/test/control.test.ts |
| D-T29 | ② | 서비스 템플릿의 시작 작업(추천 적용 2026-10-28… | ② 동안은 준비 상태가 아니다. | 자동 시험 | B | 시험: packages/platform/test/control.test.ts |
| D-T29 | ③ | 서비스 템플릿의 시작 작업(추천 적용 2026-10-28… | ③ 동안은 준비 상태가 아니다. | 자동 시험 | B | 시험: packages/platform/test/control.test.ts |
| D-T29 | ④ | 서비스 템플릿의 시작 작업(추천 적용 2026-10-28… | ④는 30초 [가정] 뒤 준비 상태가 되며 SEV2 `control_sync_lagging{kind}`가 뜬다. 준비 프로브는 시작 작업이 켠 표시만 본다… | 자동 시험 | B | 시험: packages/platform/test/control.test.ts |
| D-T30 | — | IAM 코드에서 워크로드의 Pod Identity 역할에… | 다섯 모두 정적 검사가 PR을 막는다. 워크로드마다 MSK 전용 역할 하나와, 그 역할만 맡을 수 있는 Pod Identity 역할의 짝이면 통과한다 | 자동 시험 | B | 시험: deploy/workloads/test/inf020-kafka.test.mjs, tools/ci/data-platform.test.mjs 외 3곳 |
| D-T32 | ① | 공급망 잡 분리(추천 적용 2026-10-28, 기술 검토… | ①은 워크플로 검사(`tools/ci/check-workflows.mjs`)가 PR을 막는다. 빌드 잡의 권한 규칙(그 잡의 `permissions`가… | 자동 시험 | B | 시험: tools/ci/check-workflows.test.mjs |
| D-T32 | ② | 공급망 잡 분리(추천 적용 2026-10-28, 기술 검토… | ② 캐시 금지 규칙은 이 묶음에서 더했다. 빌드 잡에는 `id-token` 권한이 없어 토큰 요청도 실패한다. | 자동 시험 | B | 시험: tools/ci/check-workflows.test.mjs, tools/ci/image-build.test.mjs |
| D-T32 | ③ | 공급망 잡 분리(추천 적용 2026-10-28, 기술 검토… | ③은 `gitops-check`가 인증서의 소스 ref·실행기 종류로 거부하고, 스테이징·운영 입장 정책도 기동을 거부한다. 출시·핫픽스 가지를 GitHub… | 자동 시험 | B | 시험: tools/ci/gitops-check.test.mjs, tools/ci/supply-chain-verify.test.mjs |
| D-T33 | ① | 오버레이별 허용 레지스트리(추천 적용 2026-10-28, 기술 검토… | ①은 통과한다. … 를 보고, `gitops-check`가 같은 값으로 PR을 막는다. | 자동 시험 | B | 시험: deploy/policies/test/kyverno-policies.test.mjs, tools/ci/gitops-check.test.mjs 외 1곳 |
| D-T33 | ② | 오버레이별 허용 레지스트리(추천 적용 2026-10-28, 기술 검토… | ②는 `gitops-check`가 허용 레지스트리 밖이라 PR을 막는다. … 를 보고, `gitops-check`가 같은 값으로 PR을 막는다. | 자동 시험 | B | 시험: deploy/policies/test/kyverno-policies.test.mjs, tools/ci/gitops-check.test.mjs 외 1곳 |
| D-T33 | ③ | 오버레이별 허용 레지스트리(추천 적용 2026-10-28, 기술 검토… | ③은 인증 없이 받는다. 데모 입장 정책(감사 모드)은 GHCR 이미지의 서명·출처도 §4.2와 같은 신원으로 확인해 위반을 0건으로 기록한다. 구현(추천 적용… | 측정 | B | BAT-085 · 로컬 kind가 끌어오기 비밀 없이 공개 GHCR 이미지의 다이제스트를 받는지 잰다(예: Kyverno 이미지). 우리 패키지의 실제 익명 끌어오기는 첫 출시 후보 게시와 패키지 공개 설정(소유자… |
| D-T34 | ① | 저장소 비밀의 교대 사용자 교체(추천 적용 2026-10-28, 기술… | ①은 둘 다 성공한다. | 자동 시험 | B | 시험: packages/platform/test-int/secret-rotation-pgbouncer.int.test.ts, packages/platform/test-int/secret-rotation.int.tes… |
| D-T34 | ② | 저장소 비밀의 교대 사용자 교체(추천 적용 2026-10-28, 기술… | ②는 연결 재시도 안에서 성공하고 실패 수만 남는다. | 자동 시험 | B | 시험: packages/platform/test-int/secret-rotation-pgbouncer.int.test.ts, packages/platform/test-int/secret-rotation.int.tes… |
| D-T34 | ③ | 저장소 비밀의 교대 사용자 교체(추천 적용 2026-10-28, 기술… | ③은 인증이 실패하고 `datastore_auth_failures_total`의 SEV2 경보가 뜬다. 재시작 잡이 교체 사이에 그 파드를 다시 띄운 판에서는… | 자동 시험 | B | 시험: packages/platform/test-int/secret-rotation-pgbouncer.int.test.ts, packages/platform/test-int/secret-rotation.int.tes… |
| D-T35 | ① | 이미지 처리 작업 격리(추천 적용 2026-10-28, 기술 검토… | ①은 `gitops-check` 정책 시험이 막는다. 작업 신원의 IAM 정책에는 격리 버킷 읽기와 파생본 쓰기만 있어 IAM 정적 검사도 다른 권한을 막는다. | 자동 시험 | B | 시험: services/core-svc/test-int/image-worker.int.test.ts, services/core-svc/test/image-worker-config.test.ts |
| D-T35 | ② | 이미지 처리 작업 격리(추천 적용 2026-10-28, 기술 검토… | ②은 `gitops-check` 정책 시험이 막는다. 작업 신원의 IAM 정책에는 격리 버킷 읽기와 파생본 쓰기만 있어 IAM 정적 검사도 다른 권한을 막는다. | 자동 시험 | B | 시험: services/core-svc/test/image-worker-config.test.ts |
| D-T35 | ③ | 이미지 처리 작업 격리(추천 적용 2026-10-28, 기술 검토… | ③은 `gitops-check` 정책 시험이 막는다. 작업 신원의 IAM 정책에는 격리 버킷 읽기와 파생본 쓰기만 있어 IAM 정적 검사도 다른 권한을 막는다. | 자동 시험 | B | 시험: services/core-svc/test/image-worker-config.test.ts |
| D-T35 | ④ | 이미지 처리 작업 격리(추천 적용 2026-10-28, 기술 검토… | ④는 모의 검사기가 `THREATS_FOUND`를 붙여 `MALWARE`로 거절하고, 큰 이미지는 디코딩 전에 `TOO_LARGE`로 거절한다. 두 경우 모두… | 자동 시험 | B | 시험: services/core-svc/test-int/image-store-s3.int.test.ts, services/core-svc/test-int/image-worker.int.test.ts 외 1곳 |
| D-T36 | ① | 메시 포트별 허용 표(추천 적용 2026-10-28, 기술 검토… | ① 연결된다 | 자동 시험 | B | 시험: deploy/platform/mesh/test/mesh-policies.test.mjs, tools/local/e2e/mesh-netpol.e2e.mjs |
| D-T36 | ② | 메시 포트별 허용 표(추천 적용 2026-10-28, 기술 검토… | ② 거부된다 | 자동 시험 | B | 시험: deploy/platform/mesh/test/mesh-policies.test.mjs, tools/local/e2e/mesh-netpol.e2e.mjs |
| D-T36 | ③ | 메시 포트별 허용 표(추천 적용 2026-10-28, 기술 검토… | ③ 연결된다 | 자동 시험 | B | 시험: deploy/platform/mesh/test/mesh-policies.test.mjs, tools/local/e2e/mesh-netpol.e2e.mjs |
| D-T36 | ④ | 메시 포트별 허용 표(추천 적용 2026-10-28, 기술 검토… | ④ 거부된다 | 자동 시험 | B | 시험: deploy/platform/mesh/test/mesh-policies.test.mjs, tools/local/e2e/mesh-netpol.e2e.mjs |
| D-T36 | ⑤ | 메시 포트별 허용 표(추천 적용 2026-10-28, 기술 검토… | ⑤ 연결된다 | 자동 시험 | B | 시험: deploy/platform/mesh/test/mesh-policies.test.mjs, tools/local/e2e/mesh-netpol.e2e.mjs |
| D-T36 | ⑥ | 메시 포트별 허용 표(추천 적용 2026-10-28, 기술 검토… | ⑥ gw-fan은 연결되고 그 밖의 파드는 거부된다 | 자동 시험 | B | 시험: deploy/platform/mesh/test/mesh-policies.test.mjs, tools/local/e2e/mesh-netpol.e2e.mjs |
| D-T36 | ⑦ | 메시 포트별 허용 표(추천 적용 2026-10-28, 기술 검토… | ⑦ 여덟 서비스와 admission-ctrl의 `GetAdminAuthz` 호출은 연결되고 그 밖의 파드는 거부된다(메시 없는 kind에서 '그 밖의 파드'는… | 자동 시험 | B | 시험: deploy/platform/mesh/test/mesh-policies.test.mjs, tools/local/e2e/mesh-netpol.e2e.mjs |
| D-T31 | — | admission-ctrl 롤링의 리더 교체 횟수(추천 적용… | 주석을 단 판은 롤링마다 리더 교체가 보통 1번이고, 2번 넘는 회차가 있으면 그 회차와 이유를 남긴다. 단 적 없는 판은 교체 횟수 분포(최악 3번)를 남겨… | 측정 | B | OPS-440 · 롤링을 20번 해 리더 교체 횟수를 센다 |
| D-T40 | ① | 축소 성능 상대 비교(추천 적용 2026-10-28, 기술 검토… | ①은 실행마다 p99 비율을 남기고, 그 가장 큰 벗어남이 기준값의 근거가 된다. | 자동 시험 | B | 시험: tools/perf-ledger/ledger.test.mjs |
| D-T40 | ② | 축소 성능 상대 비교(추천 적용 2026-10-28, 기술 검토… | ②는 기준값을 넘어 야간 시험이 실패하고 SEV3 알림이 난다. | 자동 시험 | B | 시험: tools/perf-ledger/ledger.test.mjs |
| D-T40 | ③ | 축소 성능 상대 비교(추천 적용 2026-10-28, 기술 검토… | ③은 경고만 남기고 병합·승격을 막지 않는다 | 자동 시험 | B | 시험: tools/perf-ledger/ledger.test.mjs |
| D-T41 | ① | PR 제목 형식(추천 적용 2026-10-28, 기술 검토… | ①은 `branch-policy`가 실패해 병합되지 않는다. | 자동 시험 | B | 시험: tools/ci/branch-policy.test.mjs |
| D-T41 | ② | PR 제목 형식(추천 적용 2026-10-28, 기술 검토… | ②은 `branch-policy`가 실패해 병합되지 않는다. | 자동 시험 | B | 시험: tools/ci/branch-policy.test.mjs |
| D-T41 | ③ | PR 제목 형식(추천 적용 2026-10-28, 기술 검토… | ③은 `branch-policy`가 실패해 병합되지 않는다. | 자동 시험 | B | 시험: tools/ci/branch-policy.test.mjs |
| D-T41 | ④ | PR 제목 형식(추천 적용 2026-10-28, 기술 검토… | ④는 통과하고, 릴리스를 자를 때 버전 계산이 MAJOR를 올린다(운영 출시 전에는 y). | 자동 시험 | B | 시험: tools/ci/branch-policy.test.mjs, tools/ci/release-plan.test.mjs |
| D-T41 | ⑤ | PR 제목 형식(추천 적용 2026-10-28, 기술 검토… | ⑤는 제목을 고친 사건으로 검사가 다시 돌아 통과한다 | 자동 시험 | B | 시험: tools/ci/branch-policy.test.mjs |
| D-T42 | ① | 게이트웨이 라우트 생성과 사전 요청(추천 적용 2026-10-28… | ①는 `gitops-check`의 생성 대조가 실패해 PR이 막힌다(`gitops-check`가 생기기 전에는 `tools-check`, 추천 적용… | 자동 시험 | B | 시험: tools/ci/gateway-routes.test.mjs |
| D-T42 | ② | 게이트웨이 라우트 생성과 사전 요청(추천 적용 2026-10-28… | ②는 `gitops-check`의 생성 대조가 실패해 PR이 막힌다(`gitops-check`가 생기기 전에는 `tools-check`, 추천 적용… | 자동 시험 | B | 시험: tools/ci/gateway-routes.test.mjs |
| D-T42 | ③ | 게이트웨이 라우트 생성과 사전 요청(추천 적용 2026-10-28… | ③은 2xx(200·204, 추천 적용 2026-11-16, BAT-060 리뷰 RV-13)와 `Access-Control-Allow-Origin`(화면 호스트… | 자동 시험 | B | 시험: tools/ci/gateway-routes.test.mjs, tools/local/e2e/gateway-limits.e2e.mjs |
| D-T42 | ④ | 게이트웨이 라우트 생성과 사전 요청(추천 적용 2026-10-28… | ④는 서비스에 닿지 않고 게이트웨이에서 끝난다 | 자동 시험 | B | 시험: tools/local/e2e/gateway-limits.e2e.mjs |
| D-T44 | ① | 마이그레이션 실행 도구 비교(추천 적용 2026-10-28, 기술 검토… | ①은 파일마다 트랜잭션, … 를 모두 채우면 그 도구로 정하고 자체 실행기는 만들지 않는다. 결과는 성능 장부가 아니라 이 표와 ADR-0054 상태 줄에… | 자동 시험 | B | 시험: packages/platform/test/migrations.test.ts |
| D-T44 | ② | 마이그레이션 실행 도구 비교(추천 적용 2026-10-28, 기술 검토… | ②는 트랜잭션 밖에서 끝난다. … 를 모두 채우면 그 도구로 정하고 자체 실행기는 만들지 않는다. 결과는 성능 장부가 아니라 이 표와 ADR-0054 상태 줄에… | 자동 시험 | B | 시험: packages/platform/test-int/migrations.int.test.ts, packages/platform/test/migrations.test.ts |
| D-T44 | ③ | 마이그레이션 실행 도구 비교(추천 적용 2026-10-28, 기술 검토… | ③은 `lock_timeout`에 걸려 다시 시도한 뒤 잡이 실패한다. … 를 모두 채우면 그 도구로 정하고 자체 실행기는 만들지 않는다. 결과는 성능 장부가… | 자동 시험 | B | 시험: packages/platform/test-int/migrations.int.test.ts, packages/platform/test/migrations.test.ts |
| D-T44 | ④ | 마이그레이션 실행 도구 비교(추천 적용 2026-10-28, 기술 검토… | ④는 하나만 돌고 다른 하나는 기다리거나 실패한다. … 를 모두 채우면 그 도구로 정하고 자체 실행기는 만들지 않는다. 결과는 성능 장부가 아니라 이 표와… | 자동 시험 | B | 시험: packages/platform/test-int/migrations.int.test.ts, packages/platform/test/migrations.test.ts |
| D-T44 | ⑤ | 마이그레이션 실행 도구 비교(추천 적용 2026-10-28, 기술 검토… | ⑤는 DDL 역할로만 붙는다. 기성 도구 하나가 … 를 모두 채우면 그 도구로 정하고 자체 실행기는 만들지 않는다. 결과는 성능 장부가 아니라 이 표와… | 자동 시험 | B | 시험: packages/platform/test-int/migrations.int.test.ts, packages/platform/test/migrations.test.ts 외 7곳 |
| D-T43 | ① | 게이트웨이가 만든 오류와 추적 헤더(추천 적용 2026-10-28… | ①은 `application/problem+json` 본문에 `type`·`status`·`title`이 있고 응답 헤더에 `X-Trace-Id`가 있다. | 자동 시험 | B | 시험: deploy/gateways/test/limits-errors.test.mjs, tools/local/e2e/gateway-limits.e2e.mjs |
| D-T43 | ② | 게이트웨이가 만든 오류와 추적 헤더(추천 적용 2026-10-28… | ②는 본문 `traceId`와 헤더 `X-Trace-Id`가 같다. | 자동 시험 | B | 시험: tools/local/e2e/gateway-limits.e2e.mjs |
| D-T43 | ③ | 게이트웨이가 만든 오류와 추적 헤더(추천 적용 2026-10-28… | ③의 응답에는 `X-Trace-Id`가 없다. | 자동 시험 | B | 시험: tools/ci/gateway-routes.test.mjs, tools/local/e2e/gateway-limits.e2e.mjs |
| D-T43 | ④ | 게이트웨이가 만든 오류와 추적 헤더(추천 적용 2026-10-28… | ④는 계정당 전역 한도 429 본문의 trace-id가 그 응답의 `X-Trace-Id`와 같은지와 판 올림에서 깨지는 자리를 기록한다. 되더라도 기본 본문은… | 자동 시험 | B | 시험: tools/local/e2e/gateway-limits.e2e.mjs |
| D-T50 | ① | 전역 레이트 리밋과 웹훅 출발지 한도(추천 적용 2026-11-16… | ① 앞의 60번은 통과하고 61번째는 429·`Retry-After`·`about:blank` Problem이다(두 경로가 한 버킷) | 자동 시험 | B | 시험: deploy/gateways/test/limits-errors.test.mjs, tools/local/e2e/gateway-limits.e2e.mjs 외 1곳 |
| D-T50 | ② | 전역 레이트 리밋과 웹훅 출발지 한도(추천 적용 2026-11-16… | ② 통과한다 | 자동 시험 | B | 시험: tools/local/e2e/gateway-limits.e2e.mjs |
| D-T50 | ③ | 전역 레이트 리밋과 웹훅 출발지 한도(추천 적용 2026-11-16… | ③ 통과하고(열림) 게이트웨이의 `ratelimit.failure_mode_allowed`가 는다 | 자동 시험 | B | 시험: deploy/gateways/test/limits-errors.test.mjs, tools/local/e2e/gateway-limits.e2e.mjs |
| D-T50 | ④ | 전역 레이트 리밋과 웹훅 출발지 한도(추천 적용 2026-11-16… | ④ 정적 시험이 평문 설정을 막고, kind의 레이트 리밋 서비스는 TLS로 붙어 판정한다 | 자동 시험 | B | 시험: deploy/gateways/test/limits-errors.test.mjs, tools/local/e2e/gateway-limits.e2e.mjs |
| D-T50 | ⑤ | 전역 레이트 리밋과 웹훅 출발지 한도(추천 적용 2026-11-16… | ⑤ 전역 한도 정책이 붙지 않는다(정적 시험) | 자동 시험 | B | 시험: deploy/gateways/test/limits-errors.test.mjs |
| D-T50 | ⑥ | 전역 레이트 리밋과 웹훅 출발지 한도(추천 적용 2026-11-16… | ⑥ 한도를 넘은 요청은 429이고 payment-svc에 닿지 않으며, 다른 IP의 요청은 통과한다 | 자동 시험 | B | 시험: deploy/gateways/test/limits-errors.test.mjs, tools/local/e2e/gateway-limits.e2e.mjs |
| D-T50 | ⑦ | 전역 레이트 리밋과 웹훅 출발지 한도(추천 적용 2026-11-16… | ⑦ 601번째는 429다(테넌트당 한도. 게이트웨이가 아니라 서비스 층의 테넌트별 공용 카운터가 판정한다, 소유자 결정 2026-11-16 OPEN[41]… | 자동 시험 | B | 시험: packages/platform/test-int/tenant-rate-limit.int.test.ts, packages/platform/test/tenant-rate-limit.test.ts 외 5곳 |
| D-T38 | — | 서비스를 바꾼 PR에서 계약에 없는 응답 필드를 가진 컨트롤러와… | 두 PR 모두 `contract-check`의 OpenAPI 차이 검사가 실패해 병합되지 않는다. 계약과 같은 판은 통과한다. 운영 이미지에는 문서 경로가 없어… | 자동 시험 | B | 시험: packages/platform/test/contract-sweep.test.ts, packages/platform/test/metrics.test.ts 외 4곳 |
| D-T39 | ① | 스키마 등록 Job(추천 적용 2026-10-28, 기술 검토… | ① : PreSync Job이 실패해 동기화가 멈추고 생산자는 배포되지 않는다. | 자동 시험 | B | 시험: tools/ci/avro-schema.test.mjs |
| D-T39 | ② | 스키마 등록 Job(추천 적용 2026-10-28, 기술 검토… | ② : 주제별 ID가 ConfigMap에 쓰이고, 생산자는 실행 중 레지스트리 호출 0건으로 Outbox 바이트를 만든다. | 자동 시험 | B | 시험: tools/ci/avro-schema.test.mjs |
| D-T39 | ③ | 스키마 등록 Job(추천 적용 2026-10-28, 기술 검토… | ③ : 생산자가 시작하지 않아 카나리가 멈춘다. | 자동 시험 | B | 시험: packages/platform/test/avro.test.ts, packages/platform/test/producer-schemas.test.ts 외 1곳 |
| D-T39 | ④ | 스키마 등록 Job(추천 적용 2026-10-28, 기술 검토… | ④ : 같은 ID가 돌아와 ConfigMap이 그대로다. 정적·단위 시험은 `tools/ci/avro-schema.test.mjs`의 D-T39… | 자동 시험 | B | 시험: tools/ci/avro-schema.test.mjs |
| D-T37 | ① | WAF 규칙표 정적 검사(추천 적용 2026-10-28, 기술 검토… | ① 모두 검사가 실패해 PR이 막힌다. 규칙표와 같은 정상 판은 통과한다 | 자동 시험 | B | 시험: tools/ci/platform-security.test.mjs |
| D-T37 | ② | WAF 규칙표 정적 검사(추천 적용 2026-10-28, 기술 검토… | ② 모두 검사가 실패해 PR이 막힌다. 규칙표와 같은 정상 판은 통과한다 | 자동 시험 | B | 시험: tools/ci/platform-security.test.mjs |
| D-T37 | ③ | WAF 규칙표 정적 검사(추천 적용 2026-10-28, 기술 검토… | ③ 모두 검사가 실패해 PR이 막힌다. 규칙표와 같은 정상 판은 통과한다 | 자동 시험 | B | 시험: tools/ci/platform-security.test.mjs |
| D-T37 | ④ | WAF 규칙표 정적 검사(추천 적용 2026-10-28, 기술 검토… | ④ 모두 검사가 실패해 PR이 막힌다. 규칙표와 같은 정상 판은 통과한다 | 자동 시험 | B | 시험: tools/ci/platform-security.test.mjs |
| D-T37 | ⑤ | WAF 규칙표 정적 검사(추천 적용 2026-10-28, 기술 검토… | ⑤ 모두 검사가 실패해 PR이 막힌다. 규칙표와 같은 정상 판은 통과한다 | 자동 시험 | B | 시험: tools/ci/platform-security.test.mjs |
| D-T45 | ① | Kafka 클라이언트 필수 설정 정적 검사(추천 적용… | ①는 정적 검사가 CI를 실패시켜 PR이 막힌다. | 자동 시험 | B | 시험: tools/ci/check-kafka-settings.test.mjs |
| D-T45 | ② | Kafka 클라이언트 필수 설정 정적 검사(추천 적용… | ②는 정적 검사가 CI를 실패시켜 PR이 막힌다. | 자동 시험 | B | 시험: tools/ci/check-kafka-settings.test.mjs |
| D-T45 | ③ | Kafka 클라이언트 필수 설정 정적 검사(추천 적용… | ③는 정적 검사가 CI를 실패시켜 PR이 막힌다. | 자동 시험 | B | 시험: tools/ci/check-kafka-settings.test.mjs |
| D-T45 | ④ | Kafka 클라이언트 필수 설정 정적 검사(추천 적용… | ④는 정적 검사가 CI를 실패시켜 PR이 막힌다. | 자동 시험 | B | 시험: tools/ci/check-kafka-settings.test.mjs |
| D-T45 | ⑤ | Kafka 클라이언트 필수 설정 정적 검사(추천 적용… | ⑤는 정적 검사가 CI를 실패시켜 PR이 막힌다. | 자동 시험 | B | 시험: tools/ci/check-kafka-settings.test.mjs |
| D-T45 | ⑥ | Kafka 클라이언트 필수 설정 정적 검사(추천 적용… | ⑥은 통과한다 | 자동 시험 | B | 시험: tools/ci/check-kafka-settings.test.mjs |
| D-T46 | ① | MSK 클러스터 설정 정적 검사(추천 적용 2026-10-29… | ①은 검사가 실패해 PR이 막힌다. 거래·제어·텔레메트리가 `unclean.leader.election.enable=false`… | 자동 시험 | B | 시험: tools/ci/staging-infra.test.mjs |
| D-T46 | ② | MSK 클러스터 설정 정적 검사(추천 적용 2026-10-29… | ②은 검사가 실패해 PR이 막힌다. 거래·제어·텔레메트리가 `unclean.leader.election.enable=false`… | 자동 시험 | B | 시험: tools/ci/staging-infra.test.mjs |
| D-T46 | ③ | MSK 클러스터 설정 정적 검사(추천 적용 2026-10-29… | ③은 검사가 실패해 PR이 막힌다. 거래·제어·텔레메트리가 `unclean.leader.election.enable=false`… | 자동 시험 | B | 시험: tools/ci/staging-infra.test.mjs |
| D-T46 | ④ | MSK 클러스터 설정 정적 검사(추천 적용 2026-10-29… | ④는 통과한다 | 자동 시험 | B | 시험: tools/ci/staging-infra.test.mjs |
| D-T47 | ① | 바뀐 범위 고르기(추천 적용 2026-10-30, ADR-0165… | ① 문서 검사만 돌고 `ci-summary`가 통과해 병합할 수 있다(필수 검사가 '대기'로 남지 않는다) | 자동 시험 | B | 시험: tools/ci/changes.test.mjs, tools/ci/ci-summary.test.mjs |
| D-T47 | ② | 바뀐 범위 고르기(추천 적용 2026-10-30, ADR-0165… | ② 플랫폼에 기대는 서비스 전부의 검사가 돈다 | 자동 시험 | B | 시험: tools/ci/changes.test.mjs |
| D-T47 | ③ | 바뀐 범위 고르기(추천 적용 2026-10-30, ADR-0165… | ③ `iac-check`만 돈다 | 자동 시험 | B | 시험: tools/ci/changes.test.mjs |
| D-T47 | ④ | 바뀐 범위 고르기(추천 적용 2026-10-30, ADR-0165… | ④ 전체 검사가 돈다 | 자동 시험 | B | 시험: tools/ci/changes.test.mjs |
| D-T48 | — | 운영 판과의 계약 호환(추천 적용 2026-10-30… | 같은 커밋끼리의 검사는 통과해도, 마지막 출시 태그와 견주는 `oasdiff breaking`·Pact(운영 소비자)와 Avro 호환 검사가 두 PR을 모두… | 자동 시험 | B | 시험: packages/contracts/test/asyncapi-messages.test.ts, tools/ci/contract-breaking.test.mjs |
| D-T49 | ① | 작업 가지 수 경고와 `develop` 병합 방식 주간 점검(추천 적용… | ①은 네 번째 PR의 `branch-policy`가 그 팀의 경고를 남기고 통과한다. | 자동 시험 | B | 시험: tools/ci/branch-watch-cli.test.mjs, tools/ci/branch-watch.test.mjs |
| D-T49 | ② | 작업 가지 수 경고와 `develop` 병합 방식 주간 점검(추천 적용… | ②의 포크 PR은 세지 않는다. | 자동 시험 | B | 시험: tools/ci/branch-watch.test.mjs |
| D-T49 | ③ | 작업 가지 수 경고와 `develop` 병합 방식 주간 점검(추천 적용… | ③은 두 팀에 하나씩 센다. | 자동 시험 | B | 시험: tools/ci/branch-watch.test.mjs |
| D-T49 | ④ | 작업 가지 수 경고와 `develop` 병합 방식 주간 점검(추천 적용… | ④는 주간 점검이 그 커밋을 경고하고 | 자동 시험 | B | 시험: tools/ci/branch-watch-cli.test.mjs, tools/ci/branch-watch.test.mjs |
| D-T49 | ⑤ | 작업 가지 수 경고와 `develop` 병합 방식 주간 점검(추천 적용… | ⑤는 경고하지 않는다. | 자동 시험 | B | 시험: tools/ci/branch-watch-cli.test.mjs, tools/ci/branch-watch.test.mjs |
| D-T49 | ⑥ | 작업 가지 수 경고와 `develop` 병합 방식 주간 점검(추천 적용… | ⑥은 읽지 못했다는 경고만 남기고 PR 검사도 주간 잡도 실패하지 않는다 | 자동 시험 | B | 시험: tools/ci/branch-watch-cli.test.mjs, tools/ci/branch-watch.test.mjs |
| D-T51 | ① | 증거 수집기(추천 적용 2026-11-23, F-01-1 계획… | ① 202로 바로 답하고, 그 대상 이름 아래 한 수집 시각 폴더에 PostgreSQL은 세션 목록(기다리는 세션 포함, 클라이언트 주소 칸 없음, 수집기 자기… | 자동 시험 | B | 시험: services/evidence-collector/test-int/collector.int.test.ts |
| D-T51 | ② | 증거 수집기(추천 적용 2026-11-23, F-01-1 계획… | ② 10분 안의 것은 `throttled`이고 객체가 늘지 않는다. 10분 뒤의 것은 새로 뜬다. 동시 둘은 수집 한 번이다 | 자동 시험 | B | 시험: services/evidence-collector/test/collector.test.ts |
| D-T51 | ③ | 증거 수집기(추천 적용 2026-11-23, F-01-1 계획… | ③ 앞의 셋은 뜨지 않고(`ignored`), 넷째는 `unknown_dependency`, 다섯째·여섯째는 모든 대상을 뜬다 | 자동 시험 | B | 시험: services/evidence-collector/test/collector.test.ts |
| D-T51 | ④ | 증거 수집기(추천 적용 2026-11-23, F-01-1 계획… | ④ 둘 다 401이고 수집이 없으며, 보안 사건 로그 줄(`event` evidence_webhook_rejected, `reason`… | 자동 시험 | B | 시험: services/evidence-collector/test/collector.test.ts |
| D-T51 | ⑤ | 증거 수집기(추천 적용 2026-11-23, F-01-1 계획… | ⑤ 객체 이름은 `evidence-collector/<대상>/<UTC 밀리초 시각>/<파일>` 꼴뿐이고, `manifest.json`에 경보 설명 글이 없다… | 자동 시험 | B | 시험: services/evidence-collector/test-int/collector.int.test.ts |
| D-T51 | ⑥ | 증거 수집기(추천 적용 2026-11-23, F-01-1 계획… | ⑥ 접속할 수 없는 대상은 `failed`이고 `manifest.json`만 올라가며 다른 대상은 그대로 올라간다. 환경 값이 하나라도 없으면 듣기 전에 시작이… | 자동 시험 | B | 시험: services/evidence-collector/test-int/collector.int.test.ts, services/evidence-collector/test/collector.test.ts 외 1곳 |
| D-T52 | ① | 진단 증거 보존 규칙(추천 적용 2026-11-23, F-01-1… | ① 실제 저장소는 0으로 끝난다. `standard`·`hold` 태그 규칙의 지우는 날, 이전 판·남은 조각 지우기 날이 §9 행의 값과 다르거나, 규칙이… | 자동 시험 | B | 시험: tools/ci/evidence-retention.test.mjs |
| D-T52 | ② | 진단 증거 보존 규칙(추천 적용 2026-11-23, F-01-1… | ② 두 요청 모두 보존 태그 `peaket-retention=standard`를 싣고, 바이트 요청의 본문은 넘긴 바이트와 같으며 주소에 객체 이름 밖의 값이… | 자동 시험 | B | 시험: packages/platform/test/evidence-store.test.ts |
| D-T53 | ① | 배포 기록과 DORA 5종(추천 적용 2026-11-23, F-01-6… | ① 다섯 값이 §13 '산출의 첫 구현'대로 나온다(리드타임 중앙값, 서비스별 배포 수, 실패 비율, 회복 시간 중앙값과 미회복 수, 재작업 비율). 주 경계… | 자동 시험 | B | 시험: tools/ci/dora.test.mjs |
| D-T53 | ② | 배포 기록과 DORA 5종(추천 적용 2026-11-23, F-01-6… | ② 비율과 시간은 0이 아니라 '자료 없음'이고 보고 머리에 '데모 환경 기준'이 있다. 운영 환경 배포는 세지 않는다 | 자동 시험 | B | 시험: tools/ci/dora.test.mjs |
| D-T53 | ③ | 배포 기록과 DORA 5종(추천 적용 2026-11-23, F-01-6… | ③과 같은 값이 나온다. API가 실패하면 2로 끝나고 보고를 쓰지 않는다 | 자동 시험 | B | 시험: tools/ci/dora.test.mjs |
| D-T53 | ④ | 배포 기록과 DORA 5종(추천 적용 2026-11-23, F-01-6… | ④ 알림이 GitHub 배포 상태만 쓰고(Grafana 주석 없음) 환경 이름이 `<환경>/<서비스>`다. 데모·운영 ApplicationSet의 앱이 그… | 자동 시험 | B | 시험: tools/ci/dora.test.mjs |
| D-T54 | ① | 평문 Kafka 명시 값 입장 거부(추천 적용 2026-12-05… | ① 세 환경 모두 `PEAKET_KAFKA_AUTH`를 보는 검사가 하나이고 식이 같다. 그 검사는 모든 컨테이너(초기·임시 포함)를 보고, env 칸 없는… | 자동 시험 | B | 시험: deploy/policies/test/kyverno-policies.test.mjs |
| D-T54 | ② | 평문 Kafka 명시 값 입장 거부(추천 적용 2026-12-05… | ② 데모 정책은 평문 명시 데모 파드를 막지 않는다. 사본은 본·초기 컨테이너의 평문 명시를 거부하고(까닭에 `PEAKET_KAFKA_AUTH`), 나머지 셋은… | 자동 시험 | B | 시험: tools/local/e2e/kyverno.e2e.mjs |
| D-T55 | ① | 앱만 되돌릴 때의 마이그레이션 잡(추천 적용 2026-12-14… | ① 성공으로 끝나고 스키마·권한·적용 기록이 그대로이며 로그에 앞선 파일 이름이 남는다 | 자동 시험 | B | 시험: packages/platform/test-int/migrations.int.test.ts, packages/platform/test/migrations.test.ts 외 1곳 |
| D-T55 | ② | 앱만 되돌릴 때의 마이그레이션 잡(추천 적용 2026-12-14… | ② 저마다 `CHECKSUM_DRIFT`·`OUT_OF_ORDER`·`UNKNOWN_APPLIED`로 실패한다 | 자동 시험 | B | 시험: packages/platform/test-int/migrations.int.test.ts, packages/platform/test/migrations.test.ts |
| D-T55 | ③ | 앱만 되돌릴 때의 마이그레이션 잡(추천 적용 2026-12-14… | ③ 앞선 판은 `ROLLBACK_BLOCKED`, 하한을 가진 판은 성공이다 | 자동 시험 | B | 시험: packages/platform/test-int/migrations.int.test.ts, packages/platform/test/migrations.test.ts |
| D-T55 | ④ | 앱만 되돌릴 때의 마이그레이션 잡(추천 적용 2026-12-14… | ④ 둘 다 막고 아무것도 적용하지 않는다 | 자동 시험 | B | 시험: packages/platform/test/migrations.test.ts, tools/ci/migration-check.test.mjs |
| D-T55 | ⑤ | 앱만 되돌릴 때의 마이그레이션 잡(추천 적용 2026-12-14… | ⑤ 다시 올라가고 대기 파일이 없다 | 자동 시험 | B | 시험: packages/platform/test-int/migrations.int.test.ts |
| D-T56 | ① | 파이프라인 지표(추천 적용 2026-12-23, OPS-140… | ① 손으로 센 값과 같다 | 자동 시험 | B | 시험: tools/ci/pipeline-metrics.test.mjs |
| D-T56 | ② | 파이프라인 지표(추천 적용 2026-12-23, OPS-140… | ② 첫 시도의 시간만 세고 취소·진행 중은 뺀다 | 자동 시험 | B | 시험: tools/ci/pipeline-metrics.test.mjs |
| D-T56 | ③ | 파이프라인 지표(추천 적용 2026-12-23, OPS-140… | ③ PR을 연 뒤의 병합 커밋과 지금 충돌만 세고 모르는 것은 따로 센다 | 자동 시험 | B | 시험: tools/ci/pipeline-metrics.test.mjs |
| D-T56 | ④ | 파이프라인 지표(추천 적용 2026-12-23, OPS-140… | ④ 마지막으로 만든 때부터 세고, 정확히 3일은 넘은 것이 아니며, 모르는 것은 따로 센다 | 자동 시험 | B | 시험: tools/ci/pipeline-metrics.test.mjs |
| D-T56 | ⑤ | 파이프라인 지표(추천 적용 2026-12-23, OPS-140… | ⑤ 보고의 환경만 센다 | 자동 시험 | B | 시험: tools/ci/pipeline-metrics.test.mjs |
| D-T56 | ⑥ | 파이프라인 지표(추천 적용 2026-12-23, OPS-140… | ⑥ 유효한 예외를 빼고 겹친 것은 한 번 세며, 못 읽은 곳이 있으면 수를 내지 않는다 | 자동 시험 | B | 시험: tools/ci/pipeline-metrics.test.mjs |
| D-T56 | ⑦ | 파이프라인 지표(추천 적용 2026-12-23, OPS-140… | ⑦ 실행 기록의 권한 거절만 '자료 없음'이고 나머지는 실패한다 | 자동 시험 | B | 시험: tools/ci/pipeline-metrics.test.mjs |
| D-T56 | ⑧ | 파이프라인 지표(추천 적용 2026-12-23, OPS-140… | ⑧ 원천이 없는 셋이 까닭과 함께 '자료 없음'이다 | 자동 시험 | B | 시험: tools/ci/pipeline-metrics.test.mjs |
| D-T56 | ⑨ | 파이프라인 지표(추천 적용 2026-12-23, OPS-140… | ⑨ 취약점 판정이 보고보다 먼저 토큰 없이 돌고 권한이 그대로다 | 자동 시험 | B | 시험: tools/ci/pipeline-metrics.test.mjs |
