# CLEANUP-ops-4: 관제·분석·포렌식·봇 방어 정리 넷째 묶음 (2026-12-25)

작업 가지는 `night4/ops`, 시작점은 `3638006ff`다. 앞 묶음의 기록은 `CLEANUP-ops-2026-12-24.md`에 있다.

## ① 정본이 요구하는데 없던 것

| 무엇 | 고침 |
| --- | --- |
| 적재가 빠져도 마감이 됐다(A-T17) | 마감 실행기가 단계마다 먼저 그 회차의 Kafka 위치를 대조한다(`services/close-runner/src/coverage.ts`). 빈 구간이 있으면 아무것도 만들지 않고 `FAILED`와 '마감 보류: 토픽/파티션 구간'을 남긴다. 다시 적재하면 다음 실행이 이어 간다 |
| 기관 제공 대장을 지우는 작업이 없었다 | 접속기록 파기 잡이 이어서 지운다(ops 0086). 통신이용자정보 1년, 통신사실확인자료 7년이다. `delete_hold_ref`가 있는 줄은 지우지 않는다 |
| 제공 대장의 기한이 1년을 365일로 셌다 | 달력으로 센다. 7년이면 이틀 일찍 지울 뻔했다 |
| dbt에 사건의 짝과 음수 검사가 없었다 | 음수 금액·시간·횟수는 빌드를 실패시킨다. 짝 없는 사건(승인 없는 확정 주문 등)은 토픽마다 실리는 때가 달라 경고로 두고 리포트 '데이터 품질'에 건수를 남긴다 |
| 부정 예매 승인 시드로 만든 승인이 모두 409였다 | 소명 요청이 전달된 기록을 시드에 넣는다. 전달 확인 규칙(ADR-0558)이 들어온 뒤 뒤처진 것이고 기능은 건드리지 않았다 |
| 결정 기록의 글 상한(4,000자)과 제어 문자 지우기가 없었다 | 넘으면 400, 제어 문자는 지우고 저장한다 |

**파기 기록(night5 erasure 갈래)과 잇는 자리.** `ProvisionLedgerPurger`의 `onPurged(tx, ids, atMs)`가 지운 줄의 ID를 같은 트랜잭션에서 준다. 그 갈래가 합쳐지면 이렇게 잇는다.

1. `packages/platform/src/erasure.ts`의 `ERASURE_TARGETS`에 `'ops-svc': { 'provision-ledger': { refKind: 'ROW', steps: [byId('provision_ledger')] } }`를 더한다.
2. `access-log-purge.ts`가 `onPurged`에 `recordErasure(tx, clock, { service: 'ops-svc', target: 'provision-ledger', basis: 'RETENTION_EXPIRED', refs: ids, erasedAt: atMs })`를 건다. 파기 역할 `ops_audit_purge`에 `outbox` 넣기 권한이 필요하다(이행 하나).
3. `erasure-coverage.json`의 `ops-svc`에 `"provision_ledger": "target: provision-ledger"`를 적는다. 잇기 전에는 `gap`이다.

**하지 않은 것.** 자료 요청서(`data_request`)와 제출 파일은 지우지 않는다. 제출 파일의 보관 기간이 정본에 없기 때문이다(data-classification '확인 필요', 법률 검토 wbs 7.4.1). 그래서 control-tower 14.2.7은 닫지 않았다. 보류 표시를 거는 화면도 없다. `command_actor`의 같은 칸과 마찬가지로 지금은 DB에서만 건다.

## ② 작업자의 AWS 권한

night4/gate가 합쳐지면서 역할이 생겼다. 표는 코드가 실제로 읽는 토픽과 견준 것이다.

| 작업자 | Pod Identity 역할에 필요한 것 | MSK 역할에 필요한 읽기 | 지금 선언과 다른 것 |
| --- | --- | --- | --- |
| `analytics-ingest` | 분석 가명 키 `kms:GenerateMac` | 거래·제어: orders, payments, seats, tickets, purchase-sessions, settlements, control.settings. 텔레메트리: queue, purchase, trust-verdicts | `identity.accounts-merged` 읽기가 남는다(코드는 읽지 않는다). `iam-plan.json`의 Pod Identity 동작 목록이 비어 있어 KMS 권한이 안 보인다 |
| `inv-ingest` | ASN 분류표 S3 읽기 | 거래: orders, payments, seats, tickets, purchase-sessions. 텔레메트리: queue, purchase, behavior, trust-verdicts, investigation.requests | 옛 소비자 그룹 이름 `inv-ingest`가 남는다. S3 권한이 안 보인다 |
| `ops-rt` | 없음 | 거래: orders, payments, seats, tickets. 텔레메트리: queue, purchase, trust-verdicts | 없음 |

## ③ ClickHouse의 네임스페이스와 인증서

**네임스페이스는 `data`로 맞추기를 추천한다.** `docs/devops.md` §5.2의 표가 ClickHouse를 `data`에 두고, 자원 할당량(ADR-0078)과 지표 수집 정의도 `data`를 본다. `analytics`를 정한 결정 기록은 찾지 못했다. 배포 주소가 2026-11-21 봇 표본 검토 묶음에서 그 이름으로 처음 들어왔을 뿐이다. 바꿀 곳은 배포 주소 다섯(`ops-svc`, `ops-svc-bot-sample`, `bot-review-assign`, `close-runner`, 접속기록 차트)과 그 차트의 네트워크 정책, Grafana 원천 둘이다. 법정 접속기록 DB는 `clickhouse-access-log.observability`를 쓰므로 따로 정한다. `data`는 메시에 등록돼 있으니 ClickHouse 파드는 메시에서 빼는 표시가 함께 필요하다.

**인증서는 cert-manager의 사설 CA 발급자를 추천한다.** 스캐너 기기 인증서가 이미 그 방식이다(`docs/infra.md` '인증서 라이프사이클', ADR-0051). 저장소용 CA를 따로 두고, 부르는 쪽에는 CA 공개 인증서만 넣어 `NODE_EXTRA_CA_CERTS`로 믿게 한다. 메시의 CA는 신원 확인용이라 같이 쓰지 않는다.

## ④ 장부

이번에 14개를 닫아 68개에서 54개가 남았다. 관제 31, 분석 15, 포렌식 1, 봇 방어 1, 고객 지원 6이다.

| 남은 시나리오 | 까닭 |
| --- | --- |
| C-T1·2·14·48, C-T18, FX-T6, A-T10·14 | 측정이나 Game Day |
| C-T11 | 자동 감축을 감사 기록에 남기는 코드가 없다. 지표와 로그만 있다 |
| C-T10 ①, C-T52 | Degraded 후보 추천 기능이 없다. 화면 견본만 있다. C-T10 ①의 나머지(자동 조정이 멈춤)는 시험이 있다 |
| C-T30 ②, C-T33, C-T34 | 새 오류 수 위젯, 명령 효과 줄의 원천, 인시던트 선언 할 일과 초안이 없다 |
| C-T44 ④ | 28일 예산으로 거는 배포 잠금이 없다. 경보만 있다 |
| C-T47 ②③⑤, C-T58 ①~⑥, A-T19 | 데모 막대, WAF 권한 정책, 골드 파일 보관이 없다 |
| B-T7 ① | 분류표를 S3에서 읽지 않는다. 두 서비스가 파일을 읽는다 |
| C-T63 ① | 조사 열람을 접속기록 표에 남길지의 소유자 결정을 기다린다(앞 묶음 ⑤의 2번) |
| C-T68 ③ | 만료를 요청자와 승인자에게 알리는 코드가 없다 |
| A-T2, A-T18 | 파이썬 통합 시험이 일부를 본다. 장부는 파이썬 시험을 읽지 않는다 |
| C-T15·19 ④·25 ②·26, C-T44 ③⑤ | 관측 스택·Argo·여러 서비스를 함께 띄워야 한다 |

여러 서비스 시나리오는 f021·f022 무대를 다시 쓸 수 있는지 하나씩 보았다. 받는 쪽 기능이 없거나(위 표) Argo·관측 스택이 필요해, 이번에 그 무대로 닫은 것은 없다.

## ⑤ 소유자가 정할 것

**다시 적재할 수 없는 빈 구간이 있으면 마감을 얼마나 막을까.** Kafka는 7일만 보관한다. 7일이 지난 뒤 발견한 빈 구간은 채울 수 없어, 지금은 그 회차의 마감이 최대 80일 멈춘다. 정본은 '보류'만 정했다. 추천은 7일이 지난 구간은 마감을 하되 리포트 '데이터 품질'에 빠진 구간을 실패로 남기고 판매 지표 판정을 보류하는 것이다. 바꿀 곳은 `coverage.ts`와 `runner.ts` 두 파일이고 규모는 작다.

## ⑥ 돌린 검사

| 검사 | 결과 |
| --- | --- |
| 앞 묶음이 돌리지 못한 통합 시험 | 모두 통과했다. 둘은 처음에 빨강이라 고쳤다(①의 시드, 품질 줄이 하나 늘어난 `test_report_views`의 기대값). ops-svc 24파일, core-svc·inv-ingest·trust-svc·platform 하나씩, 파이썬 `test_dbt_models`·`test_report_views`. f021·f022는 감독이 돌리므로 `f021-control-ledger`만 돌렸다 |
| 새 통합 시험 | `provision-ledger-purge` 5개, `test_close_coverage` 3개 통과 |
| 닿은 통합 시험 | `test_close_runner`, `test_metrics_rules`, trust-svc `device-key`, purchase-svc `start-payment` 통과 |
| 단위 시험 | ops-svc 닿는 시험, close-runner 전체 40개, inv-forensics 전체 39개, `tools/ci`의 데이터 길·장부·CronJob 시험 통과 |
| 타입 검사, 뿌리 `pnpm lint` | 오류 없음 |
| 문서 점검 | 이 묶음의 글에는 오류가 없다. 남은 오류는 아직 합쳐지지 않은 ADR 번호 여덟과, 소명 안내 갈래가 고친 `docs/api/openapi.yaml`의 셋이다(작업 이름 규칙 하나, 오류 이름 `appeal-notice-not-delivered`가 목록에 없음 둘) |

통합 시험은 자리를 먼저 얻고 그 안에서 Docker 잠금을 5분까지 기다리게 바꿨다. 한 자리는 14분을 넘지 않는다. ops-svc 단위 시험 전체는 이번에 다시 돌리지 않았다.

