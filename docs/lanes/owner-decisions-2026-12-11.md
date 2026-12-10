# 소유자 결정 기록(2026-12-11)

- **무엇**: 2026-12-11 소유자가 내린 결정 다섯과, 이미 실행된 결정 둘(D-1·D-2)을 한 장에 남긴다. 항목 번호는 2026-12-10 목록(`docs/lanes/owner-decisions-2026-12-10.md`)을 그대로 쓴다.
- **바탕**: `develop` `b3407e07e`(R-1002~R-1004). 결정은 2026-12-11 소유자 답이다.
- **경계**: 이 문서는 정본이 아니다. 정본은 `docs/BUILD_ORDER.md`, `docs/release/v1-scope.md`·`docs/release/v1-scope.json`, ADR, 계획 파일이다. 이 문서는 결정과 자리만 가리키고, 정본 반영은 각 갈래가 한다. 비밀·계정 값은 싣지 않는다.
- **읽는 법**: `결정`은 소유자가 고른 것, `다음 걸음`은 결정을 정본·코드에 반영할 일, `소유자 몫`은 소유자만 할 수 있는 일이다.

**한눈에**

| 번호 | 2026-12-11 결정 | 정본 자리 | 다음 걸음 |
| --- | --- | --- | --- |
| E-1 | 다음 열차 CI `48591218168`이 초록불이면 `release/1.0.0`을 자른다. F-02-8을 `frozen-local`에서 `gate`로 올린다. Argo CD 소스를 `main`/릴리스 태그로 바꿀 준비를 한다. | `docs/release/v1-scope.md` §3·§5·§6, `docs/release/v1-scope.json`, ADR-0386 | 릴리스 갈래가 분류를 고치고 `release-scope --check`를 통과시킨다. 가지·태그 푸시는 소유자 |
| A-7 | `lane4-demo`·`ticketing-*`·코드 갈래를 멈추고 R-955의 측정 창을 다시 연다. 로컬 무대는 이미 멈췄다. | `docs/progress-archive.md` R-955, ADR-0446 | 측정 갈래가 R-955의 차례대로 잰다 |
| A-1~A-3 | 10만 원 상한 안에서 AWS T4를 F-02-7 → F-04-19 → F-07-10 순서로 한다. | `docs/progress-archive.md` R-934, `docs/BUILD_ORDER.md` 세 행, 계획 셋 | 각 단계 apply는 소유자 |
| B-1 | F-01-6·F-01-11의 파이프라인 변경·잡 신호는 Pushgateway로 받는다. GitHub는 `stale` 판정에만 쓴다. | `docs/review/plans/F-01-11-close.md` '감독에게' 2, `docs/review/plans/F-01-6.md` '감독에게' 2, `docs/observability.md` §5 | 다음 묶음에서 경보·지표를 만든다 |
| C-1 | F-01-12의 남은 몫은 Sentry → CloudFront `_t/*` → WAF 순서로 한다. | `docs/BUILD_ORDER.md` F-01-12, `docs/review/plans/F-01-12-kind.md`, ADR-0439 | Sentry 실제 전달부터 |
| D-1·D-2 | 따로 없다. F-02-8-kyverno(R-1009)로 이미 실행됐다. | `docs/BUILD_ORDER.md` F-02-8·F-09-11, `docs/PROGRESS.md` R-1009 | 없다 |

## E-1 `release/1.0.0` 자르기·F-02-8 gate 승격·Argo CD 소스

- **결정(2026-12-11)**: 다음 열차 CI `48591218168`이 초록불이면 `release/1.0.0`을 자른다. F-02-8을 `frozen-local`에서 `gate`로 올린다. Argo CD가 읽는 `deploy/` 소스를 `main`/릴리스 태그로 바꿀 준비를 한다. 릴리스 계획과 자르기는 별도 갈래 몫이다.
- **정본**: `docs/release/v1-scope.md` §3(gate 통과 조건)·§5(출시 자르기)·§6(소유자 확인)·§7(표를 고치는 법), `docs/release/v1-scope.json`의 `gates`·`frozen`, ADR-0386 결정 3, `docs/BUILD_ORDER.md` F-02-8 행, `docs/architecture.md` §8.6 '맡기기'.
- **다음 걸음**:
  1. CI `48591218168`의 결과를 확인한다. 빨간불이면 그 고침이 먼저다.
  2. 릴리스 갈래가 F-02-8을 `gate`로 옮긴다. `docs/release/v1-scope.md` §3의 gate 표에 F-02-8 행을 더하고, `v1-scope.json`의 `gates`·`frozen`과 `docs/BUILD_ORDER.md` F-02-8 행을 같은 커밋에서 고친다. §7의 `node tools/ci/release-scope.mjs --check`를 통과시킨다.
  3. F-02-8의 gate 통과 조건은 그 행의 완료 정의에서 옮겨 적는다. 결과 자리에는 kind 리더 교체 증거(R-997)와 CI kind 배선(R-1009)을 남긴다. §3 제목과 §5 1항의 'gate 0개' 문구도 gate 1개에 맞춘다.
  4. `v1.0.0` 태그가 생긴 뒤 Argo CD 소스를 `main`/릴리스 태그로 바꾼다. 전환 전에는 지금처럼 `develop`의 `deploy/`를 읽는다.
- **소유자 몫**: `release/1.0.0` 가지와 `v1.0.0` 태그 푸시, Argo CD 소스 변경 승인.
- **주의**: gate 승격은 출시 계약을 바꾸는 일이라 세 파일을 함께 고쳐야 한다(§7). 이 문서는 gate 조건 문구를 새로 만들지 않는다.

## A-7 F-08 측정 창 재개

- **결정(2026-12-11)**: `lane4-demo`·`ticketing-*`·코드 갈래 셋을 멈추고 R-955의 측정 창을 다시 연다. 로컬 무대(`lane4-demo`·`ticketing-*`)는 이미 멈췄다(소유자 확인). 코드 갈래 셋은 멈춤 파일로 쉬게 한다.
- **정본**: `docs/progress-archive.md` R-955, ADR-0446, `docs/BUILD_ORDER.md` F-08-1·F-08-2·F-08-5·F-08-8 행, `docs/review/plans/F-08-1.md`.
- **다음 걸음**: R-955의 차례를 그대로 따른다.
  1. 호스트가 빈 상태인지 확인한다. R-955의 무효 조건(호스트 CPU p95가 높거나 가용 RAM이 모자람)에 걸리면 창을 잡지 않는다.
  2. 하네스 고침 둘(F-05-9 대역 API 큐 비움 보고 길, F-04-8 하네스 세그폴트)과 하네스 점검.
  3. F-05-9 O-T40 3회 → F-04-8 S4 → F-08-1(ADR-0446의 미리 받은 캐시 기준) → kind 행(F-08-4·8·2·9·10·12·13·6) → F-08-5 장시간.
- **소유자 몫**: 정지 확인은 끝났다. 측정 창 시작과 차례는 측정 갈래가 맡는다. 소유자 기기가 필요한 F-04-18 화면 낭독기 확인은 A-5에 남아 있다.
- **주의**: v1 수치 주장은 계속 제외한다(R-955). 측정 결과는 `docs/review/measurements/`와 성능 장부에 남긴다.

## A-1~A-3 AWS T4 순서 승인

- **결정(2026-12-11)**: 10만 원 상한(R-934) 안에서 AWS T4를 다음 순서로 한다.
  1. **F-02-7** — 실제 KMS·S3 Object Lock·비상 Job·CloudTrail.
  2. **F-04-19** — 연구 내보내기(실제 ClickHouse 읽기 사용자·Arrow→IPC·`ops-research` 배포/IAM).
  3. **F-07-10** — 이미지 S3·IRSA.
- **정본**: 2026-12-06 비용 상한 `docs/progress-archive.md` R-934, `docs/BUILD_ORDER.md` F-02-7·F-04-19·F-07-10 행, `docs/review/plans/F-02-7-local.md` §11, `docs/review/plans/F-02-7-t3.md`, `docs/review/plans/F-04-19.md` §13, `docs/review/plans/F-07-10.md` '남은 T2·T4', `docs/release/v1-scope.md` §6.
- **범위**:
  - F-02-7: 네 몫(KMS 키·역할, Object Lock 앵커 버킷, 비상 Job, CloudTrail 대조)을 계획 §11과 T3 계획의 값으로 한다.
  - F-04-19: 연구 내보내기 경로까지다. S3 `an_intake`·dbt·지표 32 카드는 계획 §13이 데이터 갈래로 넘겼다. 1/10 측정은 별도 갈래에서 했다(R-1007, 이 바탕에는 미합쳐짐).
  - F-07-10: 이미지 S3·IRSA·relay 환경 값까지다. CDN·서명·캐시 정책은 이번 결정에 없다.
- **다음 걸음**:
  1. 소유자가 계정·리전·자격 증명을 준비하고 apply한다. 계정 값·키는 `docs/security/secrets-and-keys.md`의 자리와 배포 값으로만 가리킨다.
  2. 각 단계는 앞 단계의 apply·확인 뒤에 시작한다. T4 결과와 비용은 해당 행·계획에 남긴다.
  3. v1 계약 밖이므로 `release/1.0.0`의 분류는 바꾸지 않는다(§6).
- **소유자 몫**: 계정·리전·자격 증명, Terraform apply, 되돌리기 어려운 자원(KMS·Object Lock) 생성 확인.
- **주의**: 이 순서는 F-02-6·F-01-12의 CloudFront·WAF를 포함하지 않는다. 그 자원은 C-1의 차례와 별도 승인을 따른다.

## B-1 파이프라인 경보 원천 — Pushgateway

- **결정(2026-12-11)**: F-01-6·F-01-11의 남은 파이프라인 변경·잡 신호는 Pushgateway(Prometheus에 지표를 밀어 넣는 중계)로 받는다. CI 작업이 지표를 밀고 PrometheusRule이 SEV3를 낸다. GitHub는 원천이 아니라 `stale` 판정에만 쓴다.
- **정본**: `docs/review/plans/F-01-11-close.md` '감독에게' 2, `docs/review/plans/F-01-6.md` '감독에게' 2, `docs/observability.md` §5, ADR-0441, `docs/BUILD_ORDER.md` F-01-11 비고.
- **다음 걸음**: 다음 묶음에서 ① `develop`·`main`·릴리스 가지 30분 깨짐 신호, ② 파이프라인 지표, ③ 마지막 밀기 시각이 늦은 `stale` 규칙을 Pushgateway 밀기와 PrometheusRule로 만든다. 경보의 `runbook_url`·`dashboard_url`은 `alert-check`가 검사한다. GitHub로 들어오는 새 공개 입구·비밀은 만들지 않는다.
- **닫히는 것**: F-01-6이 완료 정의 밖으로 뺀 파이프라인 경보와 F-01-11의 파이프라인 지표가 막히지 않는다. F-01-11 행은 그 뒤 OPS-140 줄을 판정한다.
- **소유자 몫**: 없다. Pushgateway 실제 배포가 T4에 걸리면 환경 값은 배포 몫이다.

## C-1 F-01-12 화면 텔레메트리 T4 순서

- **결정(2026-12-11)**: F-01-12의 남은 T4·소유자 몫을 Sentry → CloudFront `_t/*` → WAF 순서로 한다.
- **정본**: `docs/BUILD_ORDER.md` F-01-12 행, `docs/review/plans/F-01-12-kind.md` 'T4/소유자 몫', ADR-0439, ADR-0356 결정 6, `docs/observability.md` §11.
- **다음 걸음**:
  1. Sentry 실제 전달부터 한다. 관리형 Sentry의 계정·DSN은 소유자 몫이고, 화면 사건이 수집기까지 오는지 확인한다.
  2. CloudFront 화면 배포 넷의 `/_t/*`를 캐시 없이 원본으로 보내는 설정을 정한다. 원본 확인 값은 F-09-4 원본 정책과 함께 정한다(이번 결정 아님).
  3. WAF(웹 방화벽)의 IP당 제한은 실제 트래픽을 본 뒤 마지막에 보정한다.
- **소유자 몫**: Sentry 계정·DSN, CloudFront·WAF 실제 자원을 만들 AWS 계정·비용 확인. 이 자원들은 A-1~A-3의 순서에 들어가지 않았다.
- **남는 것**: F-01-12 행은 `일부 완료`다. K5 시험 고침·CI kind 1회·mesh-netpol 확인은 소유자 결정이 아니라 F-01-12 후속이다.

## D-1·D-2 F-02-8 Kyverno·CI kind — 이미 실행됨

- **결정(2026-12-11)**: 따로 없다. 2026-12-10 목록의 D-1·D-2는 F-02-8-kyverno(R-1009)로 실행됐다. ① 다섯째 Kyverno 정책 `peaket-leader-pod-mark`가 admission-ctrl 서비스 계정의 파드 UPDATE를 `role`·`pod-deletion-cost`로 좁히고, ② `peaket-image-admission`의 UPDATE 범위를 이미지가 바뀔 때로 좁히며, ③ `ci-kind.yml`에 f028 리더 교체 단계를 배선하고, ④ RV-04가 exec 경로가 아니면 실패한다.
- **정본**: `docs/BUILD_ORDER.md` F-02-8·F-09-11 행, `docs/PROGRESS.md` R-1009, `docs/lanes/lane6-cleanup.md`, `docs/security/asvs/queue-admission.md` 13.2.2, `docs/review/plans/F-02-8.md`.
- **상태**: F-02-8은 `완료`, F-09-11은 `일부 완료`다. F-09-11에는 20회 롤링·`pod-deletion-cost` 유무 비교·serving 측정이 남아 있다.
- **기록 위치**: R-1009 기록 커밋 `00bc53be8`은 가지 `feature/lane-obs-F-02-8-kyverno`에 있다. 이 문서 바탕 `b3407e07e`에는 아직 합쳐지지 않았다.
- **다음 걸음**: 없다. E-1의 F-02-8 gate 승격이 이 증거를 쓴다.

## 남은 소유자 결정

2026-12-10 목록 가운데 이번 라운드에서 정하지 않은 것이다. 값을 새로 만들지 않고 자리만 가리킨다.

| 번호 | 남은 결정 | 정본 자리 | 소유자 몫 |
| --- | --- | --- | --- |
| A-4 | F-04-10의 모르는 JSON 칸 처리(거절·보존·무시). 실제 MSK·S3/IAM·1,000만 행 측정은 T4로 남아 있다. 파티션 단위 경보는 R-1005 갈래에서 구현했다(이 바탕에는 미합쳐짐). | `docs/BUILD_ORDER.md` F-04-10, `docs/review/plans/F-04-10.md` §14.5·§15.5 | 모르는 칸의 방향 |
| A-5 | F-04-18의 기준 기기 GPU·30k 세션 측정, 화면 낭독기 확인 | `docs/BUILD_ORDER.md` F-04-18, `docs/review/plans/F-04-18.md` '남은 위험' | 측정 기기·GPU 기준, 낭독기 확인 |
| A-6 | F-05-11의 ticket-svc Outbox relay 배포, 실제 Kafka 왕복, §8 브라우저 무대. R-T5 측정은 별도 갈래에서 했다(이 바탕에는 미합쳐짐). | `docs/BUILD_ORDER.md` F-05-11, `docs/review/plans/F-05-11.md` 'T1 R-T5 k6 준비' | relay·Kafka·브라우저를 할 시점과 묶음 |
| E-2 | SEG-040 구간 4 마무리(시연·해설서·소유자 목록·빈 칸·기록) | `docs/BUILD_ORDER.md` SEG-040 줄, ADR-0189 결정 5, ADR-0252 | 지금 닫을지, 해설서를 언제 맞출지 |

### F. 작은 후속

2026-12-10 F 목록 가운데 남은 것이다. 소유자 결정이라기보다 담당·시점 확인이다. F-2(RV-04)와 F-7(`migration-check` 정규식)은 R-1006·R-1009로 닫혔고, F-3(`RBK-BUCKET` Sid 묶기)은 R-1006에서 `iac-check`가 Sid별 집합을 보게 되어 시험 쪽이 닫혔다.

| 번호 | 항목 | 남은 것 | 정본 자리 |
| --- | --- | --- | --- |
| F-1 | `FIXCIOW ①` | ops-svc `devDependencies`의 `@peaket/onsale-window` 중복 선언 정리. 시험은 R-1006에서 `dependencies`를 받게 고쳤다. | R-1006 기록 |
| F-4 | purchase V-T40 흔들림 | `payment-model.int.test.ts` V-T40 경합 흔들림. 다음 purchase CI 실패 때 증거를 모아 가른다(시험 약화 금지). | `docs/lanes/lane2-cleanup.md` BAT-171 줄 |
| F-5 | 0064 체크섬 표류 | 0064를 `no-transaction`·동시 색인으로 바꿔 이미 적용한 DB는 `CHECKSUM_DRIFT`로 멈춘다. 오래 산 DB가 있으면 소유자가 재생성할지 정한다. | `docs/review/plans/FIX-train3-2026-12-10.md` §4.1·'감독에게' 2 |
| F-6 | F-01-12 kind e2e | e2e가 첫 `metrics-port` 서비스를 골라 다른 컨트롤러 지표를 볼 수 있다. 이름·라벨로 고르게 고친다. | R-996 기록, `docs/BUILD_ORDER.md` F-01-11 비고 |

## 정본에 반영하는 법

- 이 문서는 기록이다. 정본은 `docs/BUILD_ORDER.md`, `docs/release/v1-scope.md`·`docs/release/v1-scope.json`, ADR, 계획 파일이다.
- E-1의 분류 변경은 릴리스 갈래가 §7대로 세 파일을 같은 커밋에서 고친다. A-1~A-3의 T4 결과는 해당 행·계획·필요한 ADR에 남긴다. B-1·C-1은 다음 묶음의 계획·구현 기록에 남긴다.
- 새 값·계정·키는 `docs/security/secrets-and-keys.md`의 자리와 배포 값으로만 가리킨다. 이 문서에는 싣지 않는다.
