# ADR-0400: 닫힌 주문 과금 CS 건과 통보 조치 결과서

- **상태**: 채택(2026-12-03, 추천 적용). PRF-175(BAT-012)와 LCH-160의 남은 조치 결과서(F-07-11 계획 G-11)를 닫는다. 값은 정본에 없어 정한 [가정]이다.
- **관련**: [docs/features/payment.md](../features/payment.md) §2 '닫힌 주문에 과금', [docs/features/transfer-refund.md](../features/transfer-refund.md) §3.2·§7.1, [docs/features/control-tower.md](../features/control-tower.md) §9 '게시물 차단 및 증적 생성'·C-T16·C-T22, [docs/data.md](../data.md) `cs_case`·`compliance_document`·`charged_closed_order_case`, docs/api/openapi.yaml(`CsCase.kind`, `ComplianceDocument.kind`, `createOpsComplianceNoticeActionReport`), docs/api/asyncapi.yaml·avro(`CaseRequestedKind`), ADR-0106 결정 3, ADR-0355, ADR-0364, [docs/review/plans/BAT-011.md](../review/plans/BAT-011.md) '잔여 2026-12-03', [docs/review/plans/F-07-11.md](../review/plans/F-07-11.md) '잔여 2026-12-03'
- **관련 ID**: PRF-175, BAT-012, LCH-160, P-T39 ②·④, C-T16, C-T22

## 맥락

- 결제 결과가 이미 닫힌 주문(실패·만료·보상)에 '승인'이나 '입금 대기'로 늦게 오면 purchase-svc는 반영하지 않고 보류한다(까닭 `CHARGED_ON_CLOSED_ORDER`, SEV1). 돈은 빠져나갔는데 표가 없는 상태다. 정본(payment §2)은 이 보류를 결제 뒤 미발권(`TICKET_NOT_ISSUED`)과 같은 꼴로 CS 처리함 건에 올리고 '시스템 잘못이 확인된 환불'(ADR-0106 결정 3)로 닫으라고 하지만, 건 종류·기한·보내는 방법은 정하지 않았다.
- `TICKET_NOT_ISSUED`는 purchase-svc가 ops-svc 내부 HTTP(`POST /internal/v1/cs-cases`)로 이미 보내는데, 건 요청 계약(asyncapi·avro `CaseRequestedKind`)에는 없었다.
- 법정 통보로 게시물을 차단하면 '처리 결과를 공문으로 낼 때 쓸 증적 보고서도 자동으로 만든다'(control-tower §9)고 정본이 적고, 시험 C-T16은 '조치 결과서가 정상으로 출력된다', C-T22는 '조치 결과서에 같은 내용 차단으로 나온다'를 본다. 그런데 결과서의 서식은 정본 어디에도 없고, ops-svc 법정 원본 표 `compliance_document`의 종류는 공문 원본·법원 허가서·제출 파일뿐이었다.

## 결정

1. **새 CS 건 종류 `CHARGED_ON_CLOSED_ORDER`**: 대상(`targetRef`)은 주문 ID, `category`는 보류된 과금 사건 종류(`APPROVED`·`AWAITING_DEPOSIT`)다. ops-svc가 받는 종류에 더하고, openapi `CsCase.kind`와 asyncapi·avro `CaseRequestedKind`에 넣는다. 같은 김에 이미 보내던 `TICKET_NOT_ISSUED`도 asyncapi·avro 열거에 더한다(avro는 끝에 더해 옛 읽는 쪽은 `UNRECOGNIZED`로 읽는다).
2. **기한 확인 4시간(벽시계) [가정]**: 미발권과 같다. 돈이 빠진 채 표가 없는 상태라 영업일로 미루지 않는다.
3. **보내는 길은 미발권과 같은 꼴**: 결제 결과 반영이 그 까닭으로 보류할 때 purchase DB `charged_closed_order_case`(0046, 주문 ID 기본 키)에 후보를 한 번 남기고(`ON CONFLICT DO NOTHING`), 발권 실행기 틱 끝이 100건 [가정]까지 ops-svc 내부 HTTP로 연다. 2xx·`accepted: true`를 받은 행만 연 시각을 적고, 실패하면 지표 `purchase_cs_case_open_failures_total{kind="CHARGED_ON_CLOSED_ORDER"}`를 올린 뒤 다음 틱에 다시 보낸다. eventKey는 `CsCase:CHARGED_ON_CLOSED_ORDER:{주문 ID}`의 UUIDv8로 고정해 ops가 한 건으로 모은다. 후보 표 쓰기가 DB 오류면 그대로 던져 소비자가 일시 실패로 다시 한다(후보 없이 보류로 넘어가지 않게).
4. **닫는 길은 기존 '시스템 잘못 환불'**: `POST /v1/ops/cases/{caseId}/system-refund`(cs_lead)가 `CHARGED_ON_CLOSED_ORDER`도 받아, 그 주문의 남은 환급액(purchase 승인 근거 `refundableAmount`, 주문 항목 합계 − 이미 환급한 몫)으로 `SYSTEM_FAULT_REFUND` 승인 업무를 만든다. 사유 코드는 건 종류다. 실행은 지금처럼 승인 뒤 purchase-svc `ApprovalRefunds`가 한다. 다시 발권은 이 종류에 없다(409).
5. **통보 조치 결과서는 `compliance_document.kind = TAKEDOWN_REPORT`**: 서버가 만드는 CSV(UTF-8)이고, 서버가 만든 파일이라 `scanStatus = CLEAN`이다(제출 파일과 같다). 통보 상세(FULL)의 `documents`에 실리고 기존 `GET /v1/ops/compliance/documents/{documentId}`로 받는다(operator·commander, 첨부, 내려받기 감사). ops 0053이 종류 검사를 넓힌다.
6. **결과서 칸**: `구분,통보 ID,조치 ID,조치 종류,대상 게시물 ID,조치 시각,복원 시각,처리자,내용 지문`. 행은 `통보`(RECEIVED, 접수 시각), `통보 조치`(ops 차단·철회 한 건: 조치 ID·종류·시각·처리 관리 계정), `게시물 조치`(core 내부 결과 조회의 후기 하나: NOTICE·SAME_CONTENT, 가린 시각, 복원 시각, 내용 지문. 처리자는 NOTICE면 차단한 관리 계정, SAME_CONTENT면 `SYSTEM`)다. 파일 SHA-256은 문서 메타데이터에 남는다. 기관 이름·요약·사유·후기 본문·작성자는 싣지 않는다. 칸 값이 `=`·`+`·`-`·`@`·탭·CR·널로 시작하면 작은따옴표를 붙인다.
7. **만드는 때**: 차단·철회가 커밋된 뒤 자동으로 한 번 만들고(문서 ID는 `takedown-report:{통보}:action:{조치}`의 UUIDv8), 실패해도 차단·철회를 되돌리지 않는다. 같은 내용 자동 숨김은 차단 뒤에도 생기므로 `POST /v1/ops/compliance/notices/{noticeId}/action-reports`(operator·commander, Idempotency-Key 필수, 문서 ID는 `takedown-report:{통보}:{계정}:{키}`의 UUIDv8)로 지금 상태의 결과서를 다시 만든다. 아직 차단하지 않은 통보는 409, core 결과 조회 실패는 503 `compliance-core-unavailable`이다.

## 결과

- 닫힌 주문 과금이 SEV1 로그로만 남지 않고 CS 처리함에서 4시간 안에 확인되며, 환불은 기존 승인 업무·실행기를 그대로 탄다. `CHARGED_ON_CLOSED_ORDER` 금액은 주문 항목 합계라서, 늦게 온 과금 금액이 주문 금액과 다르면(금액 대조보다 닫힌 주문 검사가 먼저다) 결제사 취소가 실패할 수 있다. 그때는 실행 실패 건(ADR-0364 결정 6)으로 사람이 본다.
- 결과서가 법정 서식이 아니라 내부 증적 CSV다. 문화체육관광부 고시나 기관이 서식을 정하면 형식을 바꾼다(PDF는 한글 글꼴을 품은 생성기가 생길 때).
- 숨김 지문(`review_hidden_fingerprint`)은 정본이 통보 철회 때 지우라고만 하고 시간 기준 정리를 요구하지 않는다. 철회 때 정리는 core-svc review가 이미 한다. 이 결정은 지문 정리를 바꾸지 않는다.

## 대안

- **닫힌 주문 과금을 자동 환불**: 좌석이 이미 다른 사람에게 갔을 수 있고, ADR-0106은 결제 취소를 회차 취소 확정이나 CS 확인 뒤로만 한정했다. 채택하지 않는다.
- **결과서를 원본처럼 올리게 하기**: 정본은 '자동으로 만든다'고 적는다. 사람이 만든 파일은 같은 내용 차단을 빠뜨릴 수 있다. 채택하지 않는다.
