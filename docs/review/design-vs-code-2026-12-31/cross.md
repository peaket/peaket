# 계약·데이터·보안·배포: 설계와 구현의 최종 대조 (2026-12-31)

**결론**

- 남은 차이는 **15건**이다. 높음 3, 중간 5, 낮음 7.
- ① 구매·대기열·결제 서버의 **컨테이너 이미지를 만드는 파일이 없다**(RX-01). 배포 값은 있지만 이대로는 운영에서 판매를 열 수 없다.
- ② 알림 발송 전용 배포가 예매 확정 알림을 맡으면 **보내지도, 다시 하지도 않고 버린다**(RX-02). 구매 서버 주소가 배포 값에 없고 네트워크 허용표도 막는다.
- ③ 보존 기한을 적은 개인정보 표 여섯에 **지우는 일이 없다**(RX-03).
- 계약은 잘 맞는다. 경로마다 견준 권한에 차이가 없었고, 사건·gRPC에서 기능이 빠지는 끊긴 연결은 조사 기록의 하나(RX-06)다.

기준은 커밋 4f4adf881이다. 코드와 문서를 읽기만 했다. 시험, 서버, DB, 클러스터는 돌리지 않았다. 정적 검사 셋(`mesh-policies`, `gateway-routes`, `kafka-acl`의 `--check`)만 돌렸고 모두 통과했다.
심각도: 높음은 돈·권리·개인정보·판매나 입장이 멈춤, 중간은 기능이 설계대로 안 됨, 낮음은 문서만 낡음·글. **RX-01·02·04·05·07은 배포해야 나타난다.** 로컬 서버에서는 보이지 않는다.

## 표 1. 남은 차이

| 번호 | 심각도 | 설계가 말하는 것 | 코드가 하는 것 | 생기는 일 | 고치는 방법과 크기 |
| --- | --- | --- | --- | --- | --- |
| RX-01 | 높음 | 서비스 이미지 10개를 만든다(docs/devops.md:282) | `queue-svc`·`purchase-svc`·`payment-svc`에 Dockerfile이 없다. 셋을 담는 것은 `services/bundle/Dockerfile`:21~39뿐인데 bundle은 local·ci 전용이다. 배포 값(`deploy/workloads/` 아래 셋의 values.yaml)과 DB 준비 작업은 이 이미지를 전제한다. `rt-pulse`·`freeze-calendar`·`analytics-ingest`·`ops-rt`·`trust-reassess`에도 없다. `deploy/workloads/start-env.yaml`과 쿠버네티스 확인 목록에도 적혀 있지 않다 | 대기열·좌석·결제 서버를 운영에 띄울 수 없다 | `packages/platform/template/Dockerfile`로 셋을 먼저 만들고, 배포 값이 있는 서비스마다 Dockerfile이 있는지 보는 정적 시험을 더한다. 중간 |
| RX-02 | 높음 | `core-notify-sender`도 구매 서버의 `notice-view`를 읽는다(docs/architecture.md:288 REST 행, ADR-0388) | 배포 값에 `PEAKET_PURCHASE_HTTP_URL`이 없다(`deploy/workloads/core-notify-sender/values.yaml`:49~70, 머리 주석의 '더할 것'에도 없음). 허용표도 막는다(`deploy/platform/mesh/port-allow.yaml`:321). 주소가 없으면 읽개가 없고(core-svc/main.ts:398~400), 발송기는 이를 '알림 불허'로 보고 끝낸다(fan-notification-worker.ts:374~380). 입금 기한 안내도 '이미 정리됨'으로 버린다(같은 파일 368~372). 접수 쪽은 같은 경우를 보류한다(notification-intake.ts:627~632) | 이 파드가 맡은 예매 확정 메일·푸시가 나가지 않는다. 억제로 기록되어 다시 보내지도 않는다 | 배포 값에 주소와 내부 토큰, 허용표에 부르는 쪽을 더한다. 읽개가 없으면 억제하지 말고 다시 하게 한다. 작음 |
| RX-03 | 높음 | 기한 뒤 지운다(docs/data.md §6). 끝난 로그인 세션 90일(4568), 현장 스태프 배정과 스캔 기록 속 스태프 ID 1년(4588), 부스 본인확인 대조 1년(4589), 알림 제공자 이벤트 90일(4596), 좌석 홀드 판매 종료 + 90일(4607), 양도 잠금 공연일 + 30일(4625) | 지우는 코드가 없다. identity 정비 일 목록(identity-svc/maintenance-tasks.ts:41~95)은 세션의 기기 이름만 비운다. ticket 정비 일은 파티션뿐이다(ticket-svc/relay-app.ts:47~50). core의 알림 정비에 `notification_provider_event`가 없다(core-svc/maintenance-tasks.ts:158~195). `seat_hold`는 만들기만 한다고 주석에 적었다(purchase-svc/relay-app.ts:441~444). data.md:3880도 '지우지 않는다'여서 4607과 어긋난다. `docs/lanes/unbuilt-2026-12-25.md`에는 다른 둘(U-18, U-23)만 있다 | 계정 ID가 든 기록이 약속한 기한 뒤에도 남는다. 첫 판매 뒤 이르면 30일부터 어긋난다 | 정비 일 여섯을 더하고 파기 기록 목록(`tools/ci/erasure-coverage.json`)에 올린다. 홀드는 core-svc의 판매 종료 시각을 읽어야 한다. '기한이 적힌 표마다 지우는 일이 있나'를 보는 검사도 만든다. 중간 |
| RX-04 | 중간 | `deploy/workloads/start-env.yaml` 머리: 서비스가 읽지만 배포 값에 없는 환경 값과 까닭을 적는다 | 빠진 값이 있다. ① core-svc는 메일·문자·알림톡 제공자가 없으면 시작하지 않는다(notify.module.ts:280~286, config.ts:241~249). ② ops-svc는 감사 체인 KMS 키와 앵커 버킷이 없으면 시작하지 않는다(modules/audit/config.ts:57·101). ③ ops-svc의 실시간 표(rt-wiring.ts:37), 공연 리포트 버킷(reports/wiring.ts:24), 조사 저장소(graph-wiring.ts:56~57) 주소가 없으면 그 화면은 503이다. 검사가 이름을 글자로만 찾아 상수로 감싼 이름을 놓친다(`start-env.test.mjs`의 `demandedEnv`) | 처음 배포할 때 두 서버가 뜨지 않고, 판매 중 잔여석·공연 리포트·파트너 공연 결과·조사 그래프가 503이 된다 | 목록에 더하고 검사가 상수 이름도 찾게 한다. 작음 |
| RX-05 | 중간 | 파트너 웹훅은 `core-webhook-dispatcher` 전용 파드에서만 보내고 그 파드만 바깥 443을 연다(docs/architecture.md:264, ASVS notify 13.2.2·13.2.4, delivery 13.2.4 '적용'). 나가는 통신은 기본 차단이다(docs/infra.md:556) | 그 배포가 없고 웹훅 발송기는 core-svc의 모든 파드에서 돈다(core-svc/main.ts:701~705). 나가는 쪽을 막은 배포 값은 `payment-svc`·`image-worker`·`evidence-collector` 셋뿐이고 core-svc·ops-svc·identity-svc는 열려 있다 | 파트너가 적은 주소로 요청을 보내는 파드가 DB 비밀을 함께 갖는다. 보안 표는 이미 나눴다고 적혀 있다 | 전용 배포와 나가는 허용 목록을 만들거나, 표 셋을 '부분 적용'으로 고치고 까닭을 적는다. 중간 |
| RX-06 | 중간 | `inv-ingest`는 identity-svc `BatchGetInvestigationRefs`로 연락처·기기 가명과 '같은 본인확인을 다른 계정에서 시도한 기록'을 받는다(docs/api/proto/README.md:111, ADR-0395). LCH-240은 끝난 단계로 체크됐다(docs/BUILD_ORDER.md:823) | 실행 조립이 늘 빈 목록을 돌려준다(inv-ingest/main.ts:111~116, 주석 'F-04-12가 붙인다'). 서버 구현과 허용표는 있지만 부르는 곳이 없다 | 본인확인 충돌로 잇는 강한 연결(inv-forensics/cluster.ts:378)이 한 번도 생기지 않아, 그 근거로 묶일 계정이 후보에서 빠진다. 주문의 연락처 연결은 동작한다 | gRPC 연결과 주소 값, 두 서비스를 잇는 통합 시험. 작음 |
| RX-07 | 중간 | 스트림 작업자와 감사·차단 작업을 저마다 배포한다(docs/infra.md:330, devops.md:456~460·526). 계획서 §4는 '설정 파일과 정적 검사까지 이번에 만든다'고 했다 | `ops-rt`·`analytics-ingest`·`inv-ingest`·`trust-reassess`·`alert-issue-relay`의 배포 값이 없고, `audit-anchor`·`verify-audit-chain`·`waf-block-expirer`의 일정이 `deploy/jobs/`에 없다. 쿠버네티스 확인 목록에도 줄이 없다. 운영 콘솔 보고의 RC-02·RC-03과 같은 건이다 | 실시간 잔여석, 분석 원천, 조사 기록이 쌓이지 않는다. 감사 체인이 깨져도 모른다 | RC-02·RC-03에서 함께 고친다. 중간 |
| RX-08 | 중간 | `close-runner`가 식별자 없는 행동 집계를 S3에 하루 한 번 쓰고 1년 둔다(docs/data.md:4573, open-items 96번) | `behavior-aggregate`를 쓰는 코드가 저장소에 없다. 만들지 않은 것 목록에도 없다 | 30일 뒤 행동 신호의 장기 집계가 남지 않는다 | 만들거나 만들지 않은 것 목록에 올린다. 작음 |
| RX-09 | 낮음 | 장르별 랭킹 게시 작업 `ranking-publisher`가 매일 파일을 낸다(docs/features/analytics.md:547~550·1050, devops.md:282·460, openapi.yaml:8127) | 만들지 않는다. BUILD_ORDER:105는 소유자가 만들지 않기로 했다고 적었고(ADR-0418 결정 6), unbuilt U-14는 '데모 전에 만든다'고 적어 서로 다르다 | 홈이 늘 없는 파일을 묻는다 | 한쪽으로 정해 정본과 계약을 고친다. 작음 |
| RX-10 | 낮음 | proto README의 호출 목록은 '있음'으로 적는다(docs/api/proto/README.md:84·87·121·142·154·155). REST 예외는 '하나'라고 한다(architecture.md:288 첫머리) | 서버도 부르는 쪽도 없는 메서드가 열다섯이다: `RecordSaleReviewResult`, `ApplyModeration`, `GetReportedReview`, `RegisterPayoutSeller`, `ApprovePayoutBatch`, `ReclaimTicket`과 `CatalogAdminService`의 아홉(홈 구성 읽기, 아티스트·공연장 찾기·만들기·고치기, 다른 이름). 실제로는 내부 HTTP나 다른 메서드가 한다. `GetFraudCancellation`·`CloseEventRefundWindow`는 서버만 있다 | 계약을 믿고 부르면 '구현 없음'을 받는다 | 메서드를 지우거나 '쓰지 않음'으로 적고 허용표에서 뺀다. 작음 |
| RX-11 | 낮음 | asyncapi가 사건마다 보내고 받는 곳을 적는다 | ① `consumeTicketEvent`(231행)는 양도 알림이 이 토픽을 읽는다고 하나, 실제로 읽는 core 쪽은 취소된 표의 딸린 상품 환급뿐이다(shop/inbound/ticket-ended.handler.ts). 양도 알림은 내부 HTTP로 온다. ② `publishDataAccessed`(254행)에 초대권 목록을 내는 purchase-svc가 없다(reserved-seats/domain/invitation-access.ts:5). ③ `ops.command-events`(135행)에 보내기·받기 항목이 없다 | 읽는 사람이 흐름을 잘못 안다 | 설명 세 줄. 작음 |
| RX-12 | 낮음 | 관제 경로는 openapi에 있어야 한다 | 우선 구매 권리 발급·회수 `POST /v1/ops/priority-grants`와 `…/withdrawals`가 계약에 없다(ops-svc/modules/priority/inbound/priority-grants.controller.ts:42~66). 게이트웨이와 화면에도 없어 바깥에서 닿지 않는다. 실제 발급은 이의 판단에서 안쪽으로 부른다 | 쓰이지 않는 길이 남아 있다 | 지운다. 작음 |
| RX-13 | 낮음 | 상태와 목록 문서가 지금을 말한다 | ① architecture.md §11 ADR 목록이 0614에서 끝나 96개가 없다. ② PROGRESS.md 진행 로그가 2026-12-27에서 끝나 묶음 1~14가 없고 '지금은 로컬 단계'라고 남아 있다. BUILD_ORDER는 Docker 단계다. ③ BUILD_ORDER:766은 `waf-block-expirer` CronJob을 끝난 일로 적었다(RX-07). ④ unbuilt의 U-17은 ADR-0618·0621로 만들었는데 남아 있다. ⑤ CLAUDE.md:13에 없앤 포렌식 앱이 있다(소유자 몫이라고 BUILD_ORDER:199에 적힘) | 다음 사람이 남은 일을 잘못 고른다 | 문서만. 작음 |
| RX-14 | 낮음 | docs/data.md §2 그림이 표마다 칸을 적는다 | DB에만 있고 그림에 없는 칸이 있다. 예: `event_cancellation_request`(1349)의 판단·승인 칸, `compliance_document`(2798)의 파일 칸, `merch_order_item`(2395), `seat_reservation`(1034)의 좌석 이름 칸, `approval_request`(3216). 그림에만 있는 표는 없다 | 표를 문서로 읽을 때 빠진 칸이 있다 | 문서만. 작음 |
| RX-15 | 낮음 | ASVS delivery 14.2.3·15.3.2가 시험 `trace-boundary.test.ts`를 가리킨다(delivery.md:97·114) | 그 파일이 없다. 지금 이름은 `packages/platform/test/trace-boundary-scrub.test.ts`다. 다른 표에서 '적용'인 줄이 가리키는 파일은 모두 있다 | 근거를 찾지 못한다 | 이름만. 작음 |

## 표 2. 앞선 항목의 지금

이 영역은 앞선 대조표가 없어 비운다.

## 표 3. 확인 못 한 것

| 무엇 | 까닭 |
| --- | --- |
| 배포 값으로 서버가 실제로 뜨는지, 허용표가 새 호출을 실제로 여는지 | 클러스터를 돌리지 않았다. RX-01·02·04는 코드와 값 파일로만 확인했다 |
| `core-svc`와 `core-notify-sender`를 함께 띄웠을 때 어느 쪽이 알림 작업을 얼마나 가져가는지 | 둘 다 같은 작업표를 본다. RX-02는 발송 파드가 맡은 작업에만 생긴다 |
| 경로마다 오류 응답의 상태 번호가 계약과 같은지 | 오류 이름이 계약이나 API 규칙에 있는지만 자동으로 봤다. 없는 것은 웹훅 거절(`provider-webhook-rejected`)과 자료 준비 전(`compliance-document-not-ready`) 둘이고, 계약에 적어야 하는지는 정하지 않았다 |
| 요청·응답 본문의 칸이 계약과 같은지 | 보지 않았다. CI의 계약 검사(D-T38)가 맡는다 |
| 5년·3년 보존 표(주문·결제·티켓·승인 업무·우선 구매 권리·템플릿 이력)의 파기 | 앞의 넷은 U-18·U-23에 '아직 없음'으로 적혀 있다. 우선 구매 권리와 템플릿 이력에도 지우는 코드가 보이지 않지만 기한이 멀어 RX-03에 넣지 않았다 |
| Redis 키의 수명과 data.md §3 | 보지 않았다 |
| ClickHouse 표의 TTL이 운영 DB에 걸렸는지 | SQL 파일 이름만 봤다 |

## 견준 방법

- **경로**: openapi 작업 592개와 `@Controller` 경로 743개를 견줬다. 계약에만 있는 일곱 가운데 여섯은 다른 이름이나 팬 웹 서버에 있고 하나가 RX-09다. 코드에만 있는 바깥 경로는 RX-12와, 외부에 공개하지 않는 경보 중계·비교 기준 서버뿐이다.
- **권한**: `x-peaket-roles`와 `@Roles`가 524개에서 같았다. 다르게 나온 61개를 열어 보니 상수로 적었거나 뒤의 가드가 좁히는 것이라 실제 차이는 없었다. 판매 자격 명단은 처리기 안(`sale-eligibility-lists.ts`:299)에서 파트너 관리자로 좁힌다.
- **사건**: 토픽마다 보내는 코드, 받는 코드, Kafka 권한을 견줬다. 받는 쪽이 없는 토픽은 예약해 둔 `telemetry.rum` 하나다.
- **gRPC**: proto 메서드마다 서버와 부르는 쪽을 찾고 허용표와 견줬다.
- **데이터**: data.md §2의 표 282개와 마이그레이션이 만든 표 328개를 견줬다.
