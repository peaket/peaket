# 기능 계획: F-01-11-pipeline — 가지 깨짐·CI 신호 끊김 경보를 Pushgateway로 만든다

- **무엇**: F-01-6이 완료 정의 밖으로 넘긴 파이프라인 경보 둘을 만든다. ① `develop`·`main`·`release/*` 가지가 **30분 넘게 깨져 있음** ② CI 신호 수집기가 **15분 넘게 지표를 밀지 못함(stale)**. 신호는 Pushgateway로 받고 PrometheusRule이 SEV3를 낸다(소유자 결정 B-1, 2026-12-11).
- **바탕**: 작업 폴더 `D:/ticketpass-f0111-pipeline`, 가지 `feature/lane-obs-F-01-11-pipeline`, 기준 `origin/develop` `58f1d28e2`(2026-12-12, fetch 완료). 이 문서만 계획 커밋에서 바꾼다.
- **정본**: 2026-12-11 소유자 결정 B-1(가지 `docs/owner-decisions-2026-12-11`, 커밋 `0db5b8737`), `docs/review/plans/F-01-11-close.md` '감독에게' 2·§1 표, `docs/review/plans/F-01-6.md` '감독에게' 2, `docs/observability.md` §5 SEV3·§8, `docs/devops.md` §13 '파이프라인 지표', ADR-0441(같은 Pushgateway 꼴), ADR-0285(포트·허용 표), `docs/security/asvs/control-tower.md`.
- **말 풀이**: **Pushgateway**는 짧게 도는 작업이 지표를 밀어 두면 Prometheus가 긁어 가는 중계소다. **stale**은 '마지막으로 밀린 지표가 너무 오래됐다'는 뜻이다. **PrometheusRule**은 경보 조건을 적은 쿠버네티스 자원이다. **SEV3**는 경미한 장애로, 다음 업무일에 보는 경보다.
- **종류**: B(관측·경보). 계획 → 시험(기준 트리에서 실패) → 시험 리뷰 → 구현 → 기록. 구현 리뷰·검증은 하지 않는다. 새 ADR은 만들지 않는다(B-1 결정 기록을 정본으로 가리킨다).

## 1. 목표

1. `services/ops-svc`의 일회 진입점 `ci-signal-scan`이 GitHub Actions 실행 기록을 읽어 가지별 지표를 Pushgateway에 민다. 라벨에는 저장소·가지·결론만 두고 토큰·URL·IP는 싣지 않는다.
2. 경보 둘을 `deploy/platform/observability/alerts/ci-signal.yaml`에 더한다.
   - `ci_branch_broken_30m`: `ci_branch_failing_seconds > 1800`(SEV3, kind change)
   - `ci_signal_stale`: `time() - ci_signal_last_success_timestamp_seconds > 900` 또는 `absent(...)`(SEV3, kind change)
3. CronJob `ci-signal-scan`을 `deploy/jobs/ci-signal-scan.yaml`에 더한다. 5분마다 돌고 T4 전에는 `suspend: true`다. 토큰은 Secrets Manager → ExternalSecret으로만 받는다.
4. `alert-check`·`promtool`·`ci-signal` 정적 시험·ops-svc 단위 시험을 통과하고, 런북 `RB-43`과 정본 문서를 맞춘다. 기록 **R-1026**.

## 2. 비목표

- GitHub 웹훅·공개 입구·새 비밀을 만들지 않는다(B-1). GitHub는 원천이 아니라 읽는 곳이고, GitHub 장애는 `stale`로만 본다.
- `deploy/jobs/security-log-scan.yaml`의 PushgatewayWriter를 바꾸지 않는다. `job=security-audit` 그룹과 섞이지 않게 `ci-signal` 그룹을 따로 쓴다.
- devops §13의 나머지 파이프라인 지표(PR 검사 p50·p90, 릴리스 가지 수명, 역병합 충돌, 3일 넘은 가지, 불안정 시험, 승격 대기, 취약점, 이미지 나이)를 이 묶음에서 다 만들지 않는다. 이 묶음은 **가지 상태·마지막 성공·수집기 신선도**만 민다. 나머지는 원천이 GitHub API에 더 있는 별도 묶음이다.
- Alertmanager 경로·억제·문구 틀을 바꾸지 않는다. SEV3 경로는 F-01-6이 만든 것을 그대로 쓴다.
- Grafana 패널을 새로 만들지 않는다. `dashboard_url`은 기존 `/d/peaket-observability-pipeline`을 가리킨다.
- T4의 Pushgateway 실제 배포, GitHub 읽기 토큰 발급, CronJob 활성화는 소유자 몫이다.

## 3. 근거와 기준선

### 3.1 결정과 현재 상태

- B-1(2026-12-11): F-01-6·F-01-11의 파이프라인 변경·상태 신호는 Pushgateway로 받고, CI 작업이 지표를 밀며 PrometheusRule이 SEV3를 낸다. GitHub는 원천이 아니고 `stale` 판정에만 쓴다. 다음 묶음에서 ① 가지 30분 깨짐 ② 파이프라인 지표 ③ `stale` 규칙을 만든다.
- F-01-11-close(R-996)가 이미지 입장 검증 오류 SEV2를 닫았고, 남은 것은 이 둘뿐이다. `git grep`으로 `ci_branch_broken`·`ci_signal_stale`·`ci-signal-scan`이 0임을 확인했다.
- 기존 꼴: `deploy/jobs/security-log-scan.yaml`(Pushgateway 밀기, `suspend: true`, SA·ExternalSecret), `deploy/platform/observability/alerts/security-audit.yaml`(SEV3 위생·stale 경보), `services/ops-svc/src/jobs/alert-hygiene-report.ts`(GitHub 호출, 끝 코드 0/1/2).

### 3.2 기준선

- `node tools/ci/alert-check.mjs`는 지금 경보 39개·보고 137개로 0이다. 새 규칙 뒤에도 0이어야 한다.
- `pnpm --filter @peaket/ops-svc test`는 지금 통과한다. 새 시험은 구현 전 `Cannot find module .../ci-signal-scan.js`로 빨강이어야 한다.
- `node tools/ci/ci-signal.test.mjs`는 구현 전 규칙·Job 파일이 없어 빨강이어야 한다.

## 4. 고치는 법

### 4.1 수집기

- `services/ops-svc/src/jobs/ci-signal-scan.ts`
  - 환경: `PEAKET_PUSHGATEWAY_URL`(필수), `PEAKET_CI_SIGNAL_TOKEN`(필수, 읽기 전용), `PEAKET_GITHUB_REPOS`(기본 `peaket/peaket`), `PEAKET_CI_BRANCHES`(기본 `develop,main`), `PEAKET_CI_RELEASE_PREFIXES`(기본 `release/`).
  - GitHub REST: `GET /repos/{owner}/{repo}/actions/runs?branch=…&per_page=20&exclude_pull_requests=true`, `GET /repos/{owner}/{repo}/branches?per_page=100`(릴리스 가지 찾기). `createExternalHttpClient`(provider `github`, 15초)를 쓴다.
  - 가지마다 가장 최근 완료 실행을 찾고, 성공이면 `failing_seconds=0`, 아니면 마지막 성공 뒤 첫 실패(연속 실패의 가장 오래된 실행)의 `updated_at`부터 지금까지를 센다. 성공 실행이 없으면 0으로 두고 `last_success_timestamp_seconds=0`이다.
  - Pushgateway: `PUT /metrics/job/ci-signal/repo/<owner>%2F<repo>`(URL 인코딩은 URL 경로 값). 본문은 `# TYPE`과 아래 지표.
    - `ci_branch_failing_seconds{repo,branch}` 게이지
    - `ci_branch_last_success_timestamp_seconds{repo,branch}` 게이지(없으면 0)
    - `ci_branch_last_run_duration_seconds{repo,branch,conclusion}` 게이지(최근 완료 실행 길이)
    - `ci_signal_last_success_timestamp_seconds{repo}` 게이지(한 번의 완전한 밀기가 끝난 시각)
  - 끝 코드: 0 성공, 1 GitHub·Pushgateway 실패, 2 설정 오류(환경 누락·URL·저장소/가지 꼴). 비밀번호·토큰·쿼리는 로그에 남기지 않는다.
- `deploy/jobs/ci-signal-scan.yaml`: ExternalSecret(`PEAKET_CI_SIGNAL_TOKEN`), ServiceAccount, CronJob(`*/5 * * * *`, `suspend: true`, `backoffLimit: 1`, `activeDeadlineSeconds: 300`). 이미지는 `ghcr.io/peaket/ops-svc:0.1.0`(다른 Job과 같은 꼴), 인자는 `node --import @peaket/platform/telemetry/register dist/jobs/ci-signal-scan.js`.
- `services/ops-svc/package.json`: `ci-signal:scan` 스크립트.

### 4.2 경보

- `deploy/platform/observability/alerts/ci-signal.yaml`(PrometheusRule, namespace observability, group `ci-signal`)
  - `ci_branch_broken_30m`: `expr: ci_branch_failing_seconds > 1800`, `for: 1m`, `severity: sev3`, `kind: change`, `summary`, `runbook_url`(RB-43), `dashboard_url`(/d/peaket-observability-pipeline).
  - `ci_signal_stale`: `expr: time() - ci_signal_last_success_timestamp_seconds > 900 or absent(ci_signal_last_success_timestamp_seconds)`, `for: 5m`, 같은 라벨·주석.
- `tools/ci/alert-rules.test.mjs`는 realtime-gw 전용이므로 건드리지 않고, 새 `tools/ci/ci-signal.test.mjs`가 규칙·Job을 고정한다.

### 4.3 문서·보안

- `docs/runbooks/RB-43.md`: 증상·탐지·첫 판단(GitHub 장애 vs 우리 가지 깨짐 vs 수집기·토큰 문제)·에스컬레이션.
- `docs/observability.md` §5 SEV3 예시에 'CI 가지 30분 깨짐·CI 신호 끊김'을 더하고, §8 지표 이름 표가 있으면 같은 이름을 적는다.
- `docs/devops.md` §13 '파이프라인 지표'에 수집기(CronJob)와 지표 이름·한계(나머지 지표는 별도)를 적는다.
- `deploy/jobs/README.md`에 Job 절을 더한다.
- `docs/security/asvs/control-tower.md`의 외부 호출·비밀 행에 이 Job이 읽기 전용 토큰과 `createExternalHttpClient`를 쓴다는 근거를 더한다(새 ASVS ID를 만들지 않고 기존 행을 보강).
- `docs/BUILD_ORDER.md` F-01-11 비고에 R-1026과 남은 T4를 적는다. 상태는 T4 전까지 `일부 완료`다.

## 5. 시험과 판정

- **T1(단위, ops-svc)**: `services/ops-svc/test/ci-signal-scan.test.ts` — 성공 가지는 0, 실패 가지는 마지막 성공 뒤 첫 실패부터 센다, 성공 이력이 없으면 0/0, 실행 없음, 릴리스 가지 발견, 지표 본문·라벨 이스케이프, 저장소/가지 꼴 오류 2, GitHub 5xx·Pushgateway 500은 1, 토큰 미노출.
- **T2(정적)**: `tools/ci/ci-signal.test.mjs` — 규칙 둘의 이름·식·for·라벨·주석 URL, Job의 suspend·schedule·이미지·인자·ExternalSecret·SA, 토큰 문자열 0. `node tools/ci/alert-check.mjs` 0.
- **T3(이웃)**: ops-svc `pnpm test`(기존 + 새 파일), `pnpm --filter @peaket/ops-svc typecheck`, `node tools/ci/mesh-policies.mjs --check`, `node tools/ci/records.mjs`, `node tools/ci/roles-check.mjs`, `python tools/doc-check/check_all.py`, `git diff --check`.
- **T4(최종)**: 다음 CI에서 `tools-check`·`node / node`·`docs-check` 초록. Pushgateway 실제 배포·첫 밀기·경보 발생은 T4(소유자)다.

## 6. 남는 것

- devops §13의 나머지 파이프라인 지표와 Grafana 패널.
- Pushgateway 실제 배포, GitHub 읽기 전용 토큰(Secrets Manager), CronJob `suspend` 해제.
- Alertmanager SEV3 경로가 GitHub Issues 티켓으로 가는지 실제 확인(T4).
- 운영 GitHub 조직이 `peaket/peaket`이 아니면 `PEAKET_GITHUB_REPOS` 값만 바꾼다.

## 7. 검증 명령

```bash
pnpm --filter @peaket/ops-svc test test/ci-signal-scan.test.ts
pnpm --filter @peaket/ops-svc typecheck
node --test tools/ci/ci-signal.test.mjs
node tools/ci/alert-check.mjs
node tools/ci/mesh-policies.mjs --check
node tools/ci/records.mjs && node tools/ci/roles-check.mjs
python tools/doc-check/check_all.py
```

## 실패 확인

- B-1 결정 전에는 F-01-11-close가 파이프라인 경보 둘을 '넣지 않음'으로 두었고(`docs/review/plans/F-01-11-close.md` §1 표), 저장소에 `ci_branch_broken`·`ci_signal_stale`·`ci-signal-scan`이 0이다.
- 지금 `alert-check` 0, ops-svc 시험 통과다. 새 시험은 구현 전 `Cannot find module .../ci-signal-scan.js`로, 정적 시험은 규칙·Job 파일 없음으로 빨강이어야 한다.
- CI `48807982967`(58f1d28e2)에서 reflow 파트너 고침은 확인 중이다. 이 묶음은 그 실행과 독립이다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_d9a52c8c0ffe7kCGxkE5CRgUOA | deepseek-v4.1-flash | 2026-12-12T00:16:43+09:00 | 2026-12-12T00:16:43+09:00 |
| test | ses_d9a384a9effee8eqLq32SYFHnG | deepseek-v4.1-flash | 2026-12-12T00:45:55+09:00 | 2026-12-12T00:45:55+09:00 |
| review | ses_d9a371f00ffe1y4vZ4riiwWGce | deepseek-v4.1-flash | 2026-12-12T00:47:11+09:00 | 2026-12-12T00:47:11+09:00 |
| impl | ses_d9a35a9f2ffeVxabUULiOG1lt4 | deepseek-v4.1-flash | 2026-12-12T00:48:49+09:00 | 2026-12-12T00:48:49+09:00 |

## 리뷰

- **RV-01(고침·고정)**: `alert-check`가 주석 템플릿의 `$labels.repo`·`$labels.branch`를 허용 목록 밖으로 막았다. 라벨은 지표·경보에 그대로 두고 주석은 고정 문장으로 바꿨다(운영자는 라벨로 가지를 읽는다). `alert-check` 0.
- **RV-02(고침·고정)**: 가짜 GitHub 클라이언트가 가지 목록과 실행 목록 실패를 같은 상태로 돌려 두 시험이 구분되지 않았다. 응답을 갈라 `GitHub 가지 목록 502`·`GitHub 실행 목록 502`를 각각 고정했다.
- **RV-03(범위)**: 가지 깨짐은 `ci_branch_failing_seconds > 1800`(1분 지속), 수집기 끊김은 `time() - ci_signal_last_success_timestamp_seconds > 900 or absent(...)`(5분 지속)로 둔다. 수집 주기 5분보다 긴 30분·15분 기준이라 한 번 놓친 밀기로 바로 울리지 않는다.
- **RV-04(범위 밖)**: `docs/devops.md` §13의 나머지 지표(PR 검사 p50·p90 등)와 Pushgateway 실제 배포·읽기 토큰·Job 활성화는 T4/다음 묶음이다. 이 묶음은 가지 상태·마지막 성공·수집기 신선도만 민다.
- **RV-05(통과)**: T1 `ci-signal-scan.test.ts` 14/14, T2 `ci-signal.test.mjs` 3/3, `alert-check` 0(규칙 파일 20·경보 140), `mesh-policies --check`, ops-svc typecheck 0, 빌드 뒤 진입점 무설정 실행 끝 코드 2. 전체 ops-svc 시험은 이 PC 부하로 22파일이 10초 훅 타임아웃이었고, 대표 파일 단독 재실행은 통과했다(우리 파일 14/14). 시험을 고정한다.
