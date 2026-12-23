# ADR-0422: 예매 제한 승인이 두 곳 반영을 기다리고 처리 기한 뒤 실행 실패가 되며, 반영 실패 경보·남용 표시의 사람 확인 제한·소명 계정 링크 파기를 둔다(2026-12-04)

- **상태**: 채택(2026-12-04, 추천 적용, wave-cs 갈래 감독 결정. 기능 F-06-4(GAT-310) 계획 담당이 썼다. 결정 4(남용 표시)는 단계 줄 GAT-310의 '취소·양도 남용 표시 확인'이 코드 없음으로 끝나 이 묶음에서 한다. 결정 4의 [가정] 값(제한 30일·소명 기한 3일·셈 창 30일)은 정본 '최근 1개월'·'1일 이상'·POL-046 ③에서 가져온 추천 값이고, 소유자가 바꾸면 값만 고친다)
- **관련**: [docs/features/transfer-refund.md](../features/transfer-refund.md) §3.2·§7.1·§7.2(T14~T16)·§7.4·§11(R-T13·R-T34)·§13, [docs/features/queue-admission.md](../features/queue-admission.md) §6 '예매 제한 확인', [docs/features/bot-defense.md](../features/bot-defense.md) §12 'CS 처리 첫 구현'·§15, [docs/observability.md](../observability.md) §5 SEV3 줄, [docs/data.md](../data.md) `approval_request`·`booking_restriction`·`booking_restriction_dispatch`·`appeal_account`·§6 '소명 본문', [ADR-0046](0046-cancel-transfer-refund-approvals.md) 결정 9, [ADR-0364](0364-cs-inbox-business-days-deadlines-and-assignment.md) 결정 1·5·6, [ADR-0415](0415-booking-restriction-dispatch-outbox-and-appeal-account-hold.md), [ADR-0418](0418-step-lines-close-at-target-grade.md), 계획 [docs/review/plans/F-06-4.md](../review/plans/F-06-4.md) '남은 몫 2026-12-04(ADR-0418)'
- **관련 ID**: GAT-310, R-T13, R-T30, R-T34, Q-T59

## 맥락

- 정본은 예매 제한·해제 승인의 Done을 'queue-svc·purchase-svc 두 곳이 모두 반영한 것'으로 정하고, 하나라도 실패하면 작업 워커가 다시 보내며 처리 기한(1영업일) 안에 끝나지 않으면 T15(실행 실패)라고 적는다(transfer-refund §7.2 T14, R-T34 ⑤). ADR-0415 결정 3은 이 기다림을 미뤘고, 지금은 바로 보내기가 실패하면 승인이 곧바로 `FAILED`다.
- ADR-0415 결정 1은 보낼 사본의 다시 보내기 값을 CS 처리함 보낼 호출(bot-defense §12)에서 가져오면서 반영 실패 경보만 두지 않았다. 같은 꼴의 정본은 경보를 둔다: bot-defense §12·§15의 `CS_CASE_DISPATCH_FAILED`(SEV3, 호출마다 한 번, 반영되면 풂), transfer-refund §13의 부정 예매 양도 잠금('잠금 요청 뒤 1분 [가정] 안에 반영되지 않으면 SEV3'), observability §5 SEV3 줄의 '발송 작업 최종 실패 1건 이상'·'설정형 명령 적용 확인 안 됨'. transfer-refund §13에는 예매 제한 집행 행이 없다.
- 계획을 쓰며 찾은 결함: `RESTRICT` 실행이 제한 행과 보낼 사본을 identity-svc `SetRestrictedCiHold`보다 먼저 쓴다. identity가 실패하면 승인은 `FAILED`인데 작업 워커가 10초 안에 두 사본을 ACTIVE로 반영한다. §7.4의 'identity가 먼저 성공해야 하고, 그 뒤에 걸고 알린다'와 어긋난다.
- 단계 줄 첫 머리 '취소·양도 남용 표시와 예매 제한·소명'(FR-061, POL-038 ⑤, ADR-0046 결정 9, 시험 R-T13)은 코드에 없다. ops-svc는 `ABUSE_FLAG` 건을 받지 않는 종류로 넘기고, asyncapi `CaseRequested.kind`에 `ABUSE_FLAG`가 없으며, `booking_restriction.reason_code`는 `FRAUD`만 받고(ops 0037), 승인 업무 `BOOKING_RESTRICTION`은 일반 요청 경로가 거절할 뿐 만들고 실행하는 곳이 없다. 장부의 R-T13은 빈칸이고 맡은 묶음이 없다.
- ADR-0415 결정 3은 `appeal_account` 파기를 '소명 건 보존과 함께 정비 작업이 한다(후속)'로 남겼다. 기한의 근거는 data.md §6 '소명 본문'(처리를 마치고 3년)이고, ops-svc에는 Outbox 릴레이 리더가 도는 정비 반복(packages/platform `MaintenanceTask`)이 있다.

## 결정

### 1. 예매 제한 승인은 두 곳 반영을 기다려 Done이 되고, 처리 기한을 넘기면 실행 실패다

- 대상은 `FRAUD_ACTION`의 `RESTRICT`·`LIFT_RESTRICTION`과 결정 4의 `BOOKING_RESTRICTION`이다. 보낼 사본(ops 0057)이 조립된 경우만이고, 메모리 조립은 지금처럼 직접 부르고 실패하면 `FAILED`다.
- 걸기 차례: 실행 직전 재인증(T13) → identity `SetRestrictedCiHold`(RESTRICTED, 사유 `FRAUD`만) → 성공한 뒤에 제한 행(새 칸 `approval_id`)과 보낼 사본 두 행을 한 트랜잭션에 쓴다 → 바로 보낸다. identity가 실패하면 행과 보낼 사본을 쓰지 않고 `FAILED`다. 대상 계정이 여럿이면 모든 계정의 identity를 먼저 마치고, 하나라도 실패하면 어느 계정의 행·보낼 사본도 쓰지 않는다(시험 리뷰 TR-07 뒤 보탬). 풀기는 지금 차례(identity 풀기 → `LIFTED` 행·보낼 사본) 그대로다.
- 바로 보내기로 두 곳이 그 판 이상 `APPLIED`이면 지금처럼 Done이다. 아니면 승인은 `EXECUTING`에 남고 `approval_request.execution_due_at` = 실행 시작 + 1영업일(ADR-0364 결정 1의 달력)이다. 이때 사건 기록에는 `ACTION_APPROVED`(`approved` 참, `waiting` 참)만 남긴다. 사건의 `ACTIONED`·`REVERSED`, 팬 알림, 라벨, 증거 묶음 자동 생성, 화면용 사본, 결정 4의 건 해결은 Done이 될 때 한다('걸고 알린다').
- 마무리: 보낼 사본 작업 워커가 한 바퀴(10초 [가정]) 끝에 `EXECUTING`인 제한 승인을 `execution_due_at` 차례로 50개 [가정] 본다. 그 승인이 쓴 제한 행(`approval_id`)마다 두 받는 곳 행이 그 판 이상 `APPLIED`이면(더 큰 판이 덮어 반영된 것도 포함) Done으로 바꾸고 미룬 일을 한다. 승인 `DONE`과 사건 상태(`ACTIONED`·`REVERSED`)·결정 4의 건 해결은 한 트랜잭션이고, 팬 알림·라벨·증거 묶음·화면용 사본은 커밋 뒤에 한 번만 해 본다. 그 가운데 실패한 것은 지금 승인 실행과 같이 사건 기록 메모(`NOTICE_FAILED` 등)만 남기고 다시 하지 않는다(알림은 많아야 한 번). 화면용 사본 실패는 Done을 막지 않는다(§7.2 T14, 시험 리뷰 TR-03 뒤 보탬). 아니고 지금이 `execution_due_at` 이상이면 `FAILED`(`close_reason` `EXECUTION_DEADLINE`)이고 승인 업무 실행 실패 건을 연다. 상태는 `EXECUTING`일 때만 바꾸므로(비교 뒤 바꾸기) 두 바퀴나 두 파드가 겹쳐도 한 번이다.
- 곧바로 `FAILED`가 되는 경우(identity `SetRestrictedCiHold` 실패, 보낼 사본이 없는 메모리 조립의 바로 보내기 실패)도 같은 실행 실패 건을 연다(§7.2 T15 '실패 → CS 처리함', 시험 이의 5 뒤 보탬).
- 실행 실패 건(`APPROVAL_EXECUTION_FAILED`)의 category는 승인 종류다. 결과 기한은 건을 연 때 + 1영업일이다(§7.1 표의 '예매 제한·해제는 1영업일'. 원래 처리 기한은 이미 지났으므로 이 건에서 다시 센다). `FRAUD_ACTION` 건은 operator·commander가 보고 commander만 고친다(CS 담당자에게는 없는 건과 같은 404. ADR-0364 결정 5의 `COMMANDER_ROLE_CHANGE`와 같은 나눔이다. 다시 실행할 수 있는 사람이 commander이고 사건 내용을 CS로 넓히지 않으려는 것이다). `BOOKING_RESTRICTION` 건은 CS 건이다.
- 다시 실행(T16): `FAILED`에서 approve를 다시 부르면 그 승인이 쓴 제한 행을 DB에서 읽어 같은 제한 ID·판으로 보낼 사본을 다시 넣고 바로 보낸다. 판은 올리지 않고, 프로세스가 바뀌어도 같다. 그 승인의 제한 행이 없으면(identity 실패로 쓰지 않았으면) 처음 실행과 같이 identity부터 건다(판은 그 계정의 다음 판).
- 다시 실행의 기간(T16 '처리 기한 안', 시험 리뷰 TR-08 뒤 보탬): 그 승인 업무의 만료 시각 `due_at` 전까지다(지금 < `due_at`이면 받고, 정각부터는 409 `approval-not-pending`). 근거: §7.4는 표 취소의 T16 '처리 기한'을 그 종류의 만료 시각(취소 마감, §3.2 표 취소 기한)으로 적었고, 이용 제한 걸기·풀기의 만료 시각은 §3.2의 요청 뒤 5영업일 [가정]이다. 취소 마감은 표 취소에만 걸리고 이용 제한에는 걸리지 않는다(§7.4 '그 뒤에는 이용 제한만 한다'). 실행 처리 기한(1영업일, T14·T15)은 Done을 기다리는 창이고 T16 창과 다르다. 만료 시각이 지난 `FAILED` 승인은 지금 구현(F-04-13 만료 스윕과 approve가 `EXPIRED`로 닫음)대로 두고, 정본 §7.4 'Failed로 끝난다'와 끝 상태 이름이 다른 것은 이 묶음 밖 정리 목록에 둔다. 열린 실행 실패 건은 그때 닫지 않는다(사람이 결과 메모로 닫는다). `execution_due_at`은 다시 실행한 때 + 1영업일이다. Done이면 열린 실패 건을 시스템이 닫는다(ADR-0364 결정 6).
- `FAILED` 뒤에 작업 워커가 사본을 반영해도 승인은 `FAILED`로 둔다. T15 뒤는 승인자의 다시 실행(T16)만 있다.
- 지표: `ops_restriction_executions_total{kind,result}`(kind `FRAUD_ACTION`·`BOOKING_RESTRICTION`, result `done`·`waiting`·`failed`).

### 2. 반영 실패 경보 `BOOKING_RESTRICTION_DISPATCH_FAILED`(SEV3)

- 보낼 사본 행이 `FAILED`가 되는 때(8번째 실패, 또는 다시 보내지 않는 `INVALID_ARGUMENT`) 운영 경보 `BOOKING_RESTRICTION_DISPATCH_FAILED`(SEV3, source `ops-svc`)를 행마다 한 번 연다. 열쇠는 `booking-restriction-dispatch:{restrictionId}:{target}`이고 행의 새 칸 `failed_alert_key`에 적는다. 세부는 받는 곳·제한 상태·gRPC 상태 이름·시도 수만이다(계정 ID 없음).
- 그 행이 `APPLIED`가 되면(더 큰 판으로 바뀐 뒤여도) 적어 둔 열쇠로 풀고 칸을 비운다. 열린 동안 다시 `FAILED`가 되어도 다시 열지 않는다. `CS_CASE_DISPATCH_FAILED`(bot-defense §12)와 같은 꼴이다.
- 이 결정은 ADR-0415 결정 1의 '반영 실패 경보는 두지 않고 로그로 남긴다'를 바꾼다.
- 운영 확인(transfer-refund §13에 행을 더한다): 확인할 동작 '예매 제한이 두 곳에 반영되고 승인이 끝난다' | 사건·필드 `booking_restriction_dispatch`, `approval_request`(`EXECUTING`·`execution_due_at`), 지표 `ops_booking_restriction_dispatch_total`·`ops_booking_restriction_dispatch_backlog`·`ops_restriction_executions_total`, ops_alert | SLI 처리 기한(1영업일) 안 Done, `FAILED` 행 0 | 패널 관제 'CS 처리함' [가정] | 경보 `BOOKING_RESTRICTION_DISPATCH_FAILED` SEV3(행마다 한 번, 반영되면 풂), 실행 실패 건의 기한 경보(`CS_CASE_DUE_SOON` SEV3·`CS_CASE_OVERDUE` SEV2) | 배포 뒤 확인 시험 계정에 제한을 걸고 purchase-svc를 잠시 막아 `EXECUTING` → Done과 경보 열림·풀림을 본다(R-T34 ⑤).

### 3. R-T13에 세부 번호를 단다

transfer-refund §11 R-T13 줄을 ①~⑥으로 나눈다(장부가 세부로 읽게): ① 지난 30일 고객 취소 49장인 계정이 1장 더 취소한다(49장에서는 표시 없음, 50장째에 남용 표시 건 하나와 확인 대기 승인 업무 하나, 예매는 그대로) ② `cs_lead`가 확인한다(두 곳 반영 뒤 Done, 입장 확정·주문 생성 403 `booking-restricted`, 화면 사본에 소명 기한) ③ `cs_lead`가 반려한다(제한 없음, 건 해결) ④ `cs_agent`·operator·commander가 확인하려 한다(403) ⑤ 기한 안 소명을 `cs_lead`가 받아들인다(두 곳에서 풀린 뒤 Done, 소명 건 해결) ⑥ 기한이 지난 뒤 소명한다('기한 경과', 풀기 승인 업무 없음).

### 4. 남용 표시와 사람 확인 제한(FR-061, POL-038 ⑤)

- **표시(시스템)**: 원천은 고객 취소 행(`order_cancellation`, reason `USER`)을 가진 purchase-svc다. 셈: 한 취소 C에 대해 같은 결제자의 고객 취소 표 수를 창 (C 시각 − 30 × 24시간, C 시각]에서 센 값이 50 이상이고, 같은 창에서 C 시각보다 앞선 것만 센 값이 50 미만이면 C가 '넘음'이다(49 이하 → 50 이상. 한 번에 여러 장을 취소해 같은 시각이 겹치면 49 → 51도 넘음이고, 그 시각의 취소마다 넘음이라 건 요청이 여럿 가도 ops-svc가 열린 건 하나로 묶는다). 30일 [가정, '최근 1개월'], 정확히 30일 전 취소는 세지 않는다. 무효(`status` `VOIDED`)가 된 취소와 다른 사유(`EVENT_CANCELLED`·`FRAUD` 등)는 세지 않는다. 취소 시각은 `order_cancellation.created_at`이다.
- **보내는 길(시험 리뷰 TR-01 뒤 정함, purchase-svc 마이그레이션 없음)**: 고객 취소 경로(`CancelTicket`)는 표시를 부르지 않는다. 그래서 표시 판정·보내기 실패가 고객 취소 응답을 바꾸지 않고(5xx 없음), 커밋과 보내기 사이에 프로세스가 죽어도 잃을 것이 없다(원천은 이미 커밋된 취소 행이다).
  - purchase-svc 릴레이 프로세스(`relay-app.ts`, Lease 리더 하나)가 10분 [가정]마다 '훑기'를 돈다. 프로세스 안 커서(마지막으로 본 (`created_at`, `id`))부터 고객 취소를 오래된 차례로 한 바퀴 500개 [가정] 읽고(기존 색인 `order_cancellation (status, created_at)`. 커밋이 늦은 행을 건너뛰지 않게 `created_at`이 지금 − 1분 [가정]보다 앞선 것만 읽는다), 읽은 취소마다 위 셈으로 넘음인지 본다(결제자마다 `UserCancellationCounts.countSince`, 결제자의 주문 → 취소 기존 색인). 프로세스가 새로 뜨면 커서는 지금 − 3일 [가정]에서 시작한다.
  - 넘음마다 ops-svc 내부 `POST /internal/v1/cs-cases`로 `ABUSE_FLAG`(sourceId 계정 ID, category `CANCEL_COUNT`, eventKey는 `abuse-flag:{C의 취소 ID}`의 SHA-256 앞 16바이트로 만든 UUID, refund 모듈 `caseEventKey`)를 보낸다. ops-svc는 eventKey를 `cs_case_request`에 한 번만 적으므로(ADR-0364 결정 4) 같은 넘음을 여러 번 보내도 건은 하나다. 그래서 다시 뜬 프로세스가 3일을 다시 훑어 한 번 더 보내도 된다('이미 있음').
  - 보내지 못한 넘음(시간 초과·연결 실패·2xx 밖 답)은 프로세스 안 '다시 보낼 목록'에 두고 다음 바퀴부터 새 취소보다 먼저 같은 eventKey로 보낸다. 넘음의 취소 시각이 3일을 넘기면 목록에서 버리고 `dropped`로 센다. 한 바퀴의 시간 예산과 잇따른 무응답 멈춤은 CS 다시 열기 틀(`CsCaseReopenBudget`, 5초·2번)과 같다.
  - 지표 `purchase_abuse_flag_total{result}`(`sent`·`rejected`·`unreachable`·`dropped`). `unreachable`만 1시간 [가정] 넘게 이어지거나 `dropped`가 1 이상이면 SEV3다(transfer-refund §13에 결정 2와 함께 행을 더한다).
- asyncapi `CaseRequested.kind`에 `ABUSE_FLAG`를 더한다. 원천이 취소 행을 가진 purchase-svc라서 ASVS 2.3.2 줄의 위치(`ops-svc`·`ticket-svc`)를 `purchase-svc`·`ops-svc`로 고친다. '재판매 목적의 반복 구매·취소'와 '같은 꼴의 반복 양도'는 정본에 셀 수 있는 기준이 없어 시스템 표시로 하지 않는다(남는 한계).
- **건과 확인 요청**: ops-svc가 `ABUSE_FLAG`를 받는 종류에 더한다(확인 1영업일, §7.1 표). 건을 처음 여는 같은 처리에서 승인 업무 `BOOKING_RESTRICTION`(target_ref 그 건 ID, reason_code `ABUSE_FLAG`, 요청자 시스템, 승인 `cs_lead` 1인, 만료 요청 + 5영업일 [가정, POL-038 공통])을 만든다(§3.2 '요청: 시스템 표시, 승인: cs_lead 확인'). 같은 계정의 새 표시는 열린 건으로 묶인다(열린 건의 (종류, 대상) 하나). 그 계정에 끝나지 않은 ACTIVE 제한(사유 `ABUSE`·`FRAUD` 모두)이 이미 있으면 건은 열되 확인 승인 업무를 만들지 않고, 시스템이 결과 메모 '이미 예매 제한 중이라 확인 요청을 만들지 않음'으로 바로 해결한다. 계정 단위 사본은 판이 큰 하나만 따르므로 새 `ABUSE` 제한이 더 긴 `FRAUD` 제한을 덮어 줄이지 않게 하려는 것이다(결정 7 뒤로는 사본이 줄지 않지만, 겹친 제한과 소명 길을 늘리지 않으려 이 규칙은 그대로 둔다). 실행 때도 같은 검사를 다시 하고, 그새 생긴 ACTIVE 제한이 있으면 새 제한을 쓰지 않고 승인을 `DONE`(실행 실패가 아님)으로 끝내며 건을 같은 메모로 해결한다(시험 리뷰 TR-09 ③ 뒤 보탬).
- **확인(걸기)**: `cs_lead`가 기존 승인 경로(`POST /v1/ops/approval-requests/{approvalId}/approvals`, 재인증)로 승인하면 결정 1대로 실행한다. `booking_restriction`은 reason_code `ABUSE`, `fraud_case_id` 비움, `confirmed_by` 승인한 `cs_lead`, `ends_at` 실행 + 30일 [가정], `appeal_due_at` 실행 + 3일 [가정, '1일 이상'. POL-046 ③과 같은 값]이다. Done이 되면 화면용 사본(`SetBookingRestrictionView`, 사유·소명 기한)을 보내고 남용 표시 건을 시스템이 해결한다. `cs_agent`·operator·commander는 403 `approval-role-required`다. 반려도 `cs_lead`만 한다(openapi 반려 경로는 commander도 받지만 `BOOKING_RESTRICTION`의 승인 역할이 `cs_lead`라 commander 반려는 403 `approval-role-required`, 시험 리뷰 TR-09 ⑤ 뒤 보탬). 반려 사유가 없거나 비면 openapi 반려 경로대로 400이다. 반려면 제한 없이 건을 시스템이 해결한다. 만료되면 건은 열린 채 남는다. 새 공개 경로는 두지 않는다.
- **소명(풀기)**: 팬이 `POST /v1/appeals` kind `RESTRICTION`으로 낸 글은 지금처럼 core-svc가 ops 내부 `…/by-restriction/{restrictionId}/appeals`로 대조한다. 사유가 `ABUSE`면 계정 링크를 먼저 적고(ADR-0415 결정 2), 계정이 다르면 404, 그 제한이 이미 `LIFTED`·`EXPIRED`이거나 끝 시각이 지났으면 `INVALID`('대상 아님', 풀 제한이 없다), `appeal_due_at`이 지났으면 `EXPIRED`('기한 경과'), 기한 안이면 `SUBMITTED`이고(이 차례로 본다, 시험 리뷰 TR-09 ④ 뒤 보탬) 그 소명에 풀기 승인 업무 `BOOKING_RESTRICTION`(target_ref 소명 ID, reason_code `APPEAL`, 승인 `cs_lead` 1인)을 하나 만든다. `cs_lead`가 승인하면(소명 인정) 그 계정의 ACTIVE `ABUSE` 제한을 `LIFTED`(판 +1)로 결정 1대로 풀고, Done이 되면 화면용 사본을 `LIFTED`로 보내고 소명 건(`APPEAL`)을 시스템이 해결한다(병합 막기 CLOSE가 따라간다). 반려(소명 불인정)면 제한을 두고 소명 건을 해결한다. 풀기 승인 업무가 만료되면(요청 + 5영업일 [가정]) 제한은 그대로이고 소명 건은 열린 채 남아 기한 경보(결과 3영업일이 먼저 온다)로 드러난다. 시스템은 같은 소명에 풀기 승인 업무를 다시 만들지 않고, `cs_lead`가 결과 메모로 건을 닫는다(시험 리뷰 TR-09 ② 뒤 보탬).
- 남용 제한의 이메일·푸시 알림(notify §4.5의 '예매 제한과 소명 기한')은 core notify에 종류가 없어 이번에 보내지 않는다. 안내는 화면용 사본(SCR-002·017·042의 '예매 제한 중'과 소명 기한)으로 한다(남는 한계).

### 5. 소명 계정 링크(`appeal_account`) 파기

- ops-svc 정비 반복(Outbox 릴레이 리더의 `MaintenanceTask` `appeal-account-purge`, 하루 한 번)이 지운다: 그 소명 ID의 소명 건(`APPEAL`, `target_ref`)이 해결되고 `resolved_at` + 3년이 지난 링크, 소명 건이 없는 링크는 `created_at` + 3년이 지난 것. 열린 소명 건의 링크는 지우지 않는다. 3년은 data.md §6 '소명 본문'(처리를 마치고 3년)과 같은 기준이고 PostgreSQL `interval '3 years'`로 센다. 1만 건 [가정]씩 나눠 지운다.
- 지표는 정비 일 공통(`maintenance_task_last_success_timestamp_seconds{task}`·`maintenance_task_failures_total{task}`)이고, 이틀 [가정] 성공이 없으면 SEV3다(queue-admission 판매 자격 명단 파기와 같은 꼴).
- 소명 건(`cs_case`)과 승인 업무 기록 자체의 3년 보존·파기는 이 결정 밖이다.

### 6. 마이그레이션 ops 0060

`approval_request.execution_due_at`(부분 인덱스 `WHERE status = 'EXECUTING'`), `booking_restriction.approval_id`(인덱스)와 reason_code 검사 `('FRAUD','ABUSE')`, `booking_restriction_dispatch.failed_alert_key`. `close_reason`·경보 종류에 검사나 열거가 있으면 `EXECUTION_DEADLINE`·`BOOKING_RESTRICTION_DISPATCH_FAILED`를 더한다.

### 7. 겹친 제한의 계정 사본: ops DB의 끝나지 않은 ACTIVE 제한 가운데 끝이 가장 늦은 하나를 계정의 가장 큰 판으로 늘 보낸다(구현 리뷰 IR-02 뒤 보탬, 2026-12-04)

- **맥락**: 남용 제한(`ABUSE`)이 생겨 한 계정에 사유가 다른 제한이 겹치는 일이 흔해졌다(남용 제한 위에 `FRAUD` 제한). 지금은 풀기가 그 행의 판 + 1이고 10분 다시 세우기는 '판이 가장 큰 ACTIVE 행'만 넣어, `FRAUD`를 풀면 남은 남용 제한이 ops DB엔 ACTIVE인데 사본은 `LIFTED`가 된다. 남용을 풀 때도 같은 판의 반영 대기 `FRAUD` 사본을 `LIFTED`가 갈아 끼운다. 걸기의 활성 검사와 `restrictAbuse`도 한 트랜잭션이 아니다. ADR-0415 '남는 한계'의 '같은 계정에 제한이 둘이면 사본은 판이 큰 하나만 따른다'는 겹침이 드물 때의 한계였고, 감독 결정(2026-12-04)으로 더 받아들이지 않는다.
- **근거**: queue-admission §6 '상태를 두는 곳'(정본은 ops DB `booking_restriction`, 두 서비스는 자기 저장소에 사본을 둔다, 입장 확정은 ACTIVE이고 끝 시각 전이면 403), data.md `booking_restriction.version`('계정마다 늘어나기만 한다')과 queue.proto `SetBookingRestrictionRequest.version`(사본이 계정마다 하나라 판도 계정마다 늘어나기만 한다), transfer-refund §7.4 '이용 제한'(기록·화면·기간과 집행은 남용 제한과 같다). 사본은 계정에 하나뿐이므로 '정본과 같은 사본'은 '그 계정이 지금 막혀 있어야 하는 마지막 시각까지 막는 하나'다.
- **판은 계정 안에서 한 줄**: 한 계정의 제한 행을 쓰는 모든 일(사유와 상관없이 걸기·늘리기·다시 걸기·풀기)은 그 계정의 트랜잭션 잠금(`pg_advisory_xact_lock`, 열쇠는 계정 ID에서 만든 값. 행이 아직 없는 계정의 첫 걸기 둘이 겹쳐도 차례가 선다) 안에서 그 행의 판을 '그 계정 모든 행의 가장 큰 판 + 1'로 쓴다. 풀기도 '행 판 + 1'이 아니라 '계정 최대 판 + 1'이다(ADR-0415 결정 1의 '판 +1'을 바꾼다). identity에 미리 싣는 판(`previewVersion`)도 같은 값을 미리 본다. 미리 본 뒤 쓰기 전에 다른 쓰기가 끼어들면 행 판은 max(계정 최대 판 + 1, 미리 본 판)이다(겹치지 않으면 두 값이 같다).
- **잠금 열쇠(시험 리뷰 TR-14 뒤 보탬)**: ops-svc의 기존 규칙(`hashtextextended('ops.<이름공간>:<ID>', 0)`, 예 `ops.demand-forecast:{eventId}`)을 따라 열쇠 글은 `ops.booking-restriction:{계정 ID 소문자}`이고, 잠금은 `select pg_advisory_xact_lock(hashtextextended(<열쇠 글>, 0))`(bigint 열쇠 하나 꼴)이다. 이름공간 글이 달라 다른 ops 잠금과 겹치지 않는다. 계정 제한 행을 쓰는 트랜잭션(걸기·늘리기·다시 걸기·풀기·`restrictAbuse`·`liftRestriction`·`requeue`)은 이 잠금을 첫 문장으로 잡고, 그 뒤에 계정 행을 읽는다. 10분 다시 세우기(`rearmActive`)는 제한 행을 쓰지 않아 잠그지 않는다(보낼 사본의 판 비교 `d.version <= excluded.version`이 늦은 작은 판을 막는다). 공개 이름은 investigations 모듈 공개 면(`index.ts`)의 상수 `BOOKING_RESTRICTION_LOCK_NAMESPACE`(`'ops.booking-restriction'`)와 함수 `bookingRestrictionLockKey(accountId)`(열쇠 글을 돌려준다)다. 메모리 저장소는 같은 뜻으로 계정마다 쓰기를 차례대로 하고(약속 사슬), 시험용으로 `holdAccountLock(accountId)`(그 계정 잠금을 잡고 놓기 함수를 돌려준다)를 연다.
- **사본에 싣는 것**: 같은 트랜잭션에서 쓰기 뒤의 '효력 제한'을 고른다: 그 계정의 `status = 'ACTIVE'`이고 `ends_at` > 지금(앱 시계. 끝이 지금과 같은 행은 끝난 것이다 — queue-admission §6 '끝 시각 전이면 403', Q-T59 ④, 시험 리뷰 TR-15 뒤 보탬)인 행 가운데 `ends_at`이 가장 늦은 것, 같으면 사유 `FRAUD`(풀기에 2인 승인·CI 보관이 걸린 쪽), 그다음 판이 큰 것. 보낼 사본 두 행에는 효력 제한이 있으면 그 제한 ID·`ACTIVE`·그 끝 시각, 없으면 방금 쓴 행의 ID·`LIFTED`·지금을 싣고, 판은 늘 방금 쓴 행의 판(= 계정 최대 판)이다. 받는 쪽은 판이 클 때만 바꾸므로 겹친 둘 가운데 하나를 풀면 남은 쪽이 더 큰 판으로 다시 선다. 그래서 '두 곳이 그 승인의 행 판 이상 `APPLIED`면 Done'(결정 1)은 그대로이고, 남은 제한이 있는 풀기의 Done은 '풀린 제한이 사본에서 빠지고 남은 제한이 섰다'는 뜻이다.
- **10분 다시 세우기**: ACTIVE이고 끝나지 않은 행이 있는 계정마다 위 효력 제한을 그 계정의 가장 큰 판(올리지 않음)으로 넣는다. 반영된 행은 같은 판으로 다시 보내고(받는 쪽은 그대로), 남은 제한 아래의 작은 판으로 사본을 되돌리는 일은 없다.
- **다시 실행(T16)의 다시 넣기**(`requeue`): 그 승인의 행을 다시 쓰지 않고, 계정의 지금 효력 제한(없으면 그 행의 `LIFTED`)을 계정 최대 판으로 다시 넣는다(판을 올리지 않는다).
- **남용 제한 걸기(`restrictAbuse`)**: 같은 계정 잠금 안에서 끝나지 않은 ACTIVE 행(끝 > 지금)이 있는지 보고, 있으면 쓰지 않는다. 끝이 지났는데 `status`만 ACTIVE인 행은 막지 않는다(결정 4의 '실행 때도 같은 검사'를 한 트랜잭션으로. 승인은 `DONE`·건 메모는 결정 4 그대로). 사유 `FRAUD` 걸기는 남용 제한이 있어도 막지 않는다(더 무거운 조치이고, 사본은 위 규칙으로 끝이 늦은 쪽을 따른다).
- **화면용 사본**(`SetBookingRestrictionView`): 집행 사본과 같은 효력 제한·같은 판을 싣는다(제한 ID·사유·시작·끝·소명 기한은 그 제한 행의 값). 남은 효력 제한이 없으면 방금 쓴 행의 `LIFTED`(그 행의 ID·사유·그 판)다. 경로와 상관없이 같다: `FRAUD` 걸기·풀기, 남용 확인, 남용 소명 인정(`AbuseRestrictions`의 풀기)도 모두 그 승인이 Done이 될 때 이 규칙으로 보낸다(시험 리뷰 TR-17 뒤 보탬). 화면과 입장 확정이 서로 다른 제한을 말하지 않게 하려는 것이다. 보내는 때는 지금처럼 승인이 끝날 때 한 번(집행을 기다리게 하지 않는다)이다.
- **마이그레이션**: 없다(잠금은 실행 중 잠금이고 칸을 더하지 않는다). 같은 계정·같은 판의 행이 둘 생기지 않는지는 시험이 본다(이미 있는 로컬 자료에 겹친 판이 있을 수 있어 고유 색인은 두지 않는다).
- **남는 한계**: 겹친 동안 화면은 효력 제한 하나만 보이므로, 가려진 제한의 소명 기한은 화면에 없다. 가려진 쪽이 나중에 효력 제한이 되어도 그 소명 기한은 늘리지 않는다(팬은 고객 문의로 낼 수 있다). 겹침은 결정 4의 막기로 '남용 제한 위에 `FRAUD`'에서만 생긴다.

## 하지 않는 것

- Q-T59 ⑦ 로컬 부하(T2, 이번 갈래는 측정하지 않음), data.md ERD ⑦ 그림 손보기, 실제 본인확인·실기기(T4).
- 현장 확인 '부정 의심'을 남용 표시로 넘기는 사람 경로(d5 §7.6. 2026-12-23 ADR-0532가 만들었다), 관제 콘솔 화면(SCR-045 남용 표시 상세, SCR-046 `BOOKING_RESTRICTION` 버튼), 반복 구매·취소·반복 양도 기준.

## 결과

- 정본 반영(구현 커밋 묶음에서): transfer-refund §7.2 T14 아래 '첫 구현' 한 줄, §7.1 표 '남용 표시'와 '소명이 들어오는 길'의 남용 제한 줄, §7.4 이용 제한 문단 한 줄(identity 먼저), §11 R-T13 세부 번호(결정 3), §13 새 행(결정 2와 결정 4의 남용 표시 훑기). queue-admission §6 '보낼 사본의 첫 구현'의 '후속' 문장. data.md 결정 6의 칸, `appeal_account` 파기 문장. asyncapi `CaseRequested.kind`(생성물 `packages/contracts`·`packages/api-client` gen). ADR-0415 결정 1·3 끝에 'ADR-0422가 바꿈' 한 줄과 '남는 한계'의 겹친 제한 문장(결정 7). 결정 7: data.md `booking_restriction.version`(풀기도 계정 최대 판 + 1)·§5.1 '예매 제한 보낼 사본' 행(다시 세우기의 효력 제한 고르기), queue-admission §6 '사본을 잃었을 때'·'보낼 사본의 첫 구현', transfer-refund §7.4 '이용 제한' 한 줄. security/asvs/transfer-refund.md 2.3.2 위치.
- 남는 한계: 처리 기한을 넘겨 `FAILED`가 된 승인은 사본이 나중에 반영돼도 commander가 다시 승인해야 Done이다. 남용 표시는 고객 취소 수 하나만 시스템이 센다. 남용 제한 알림은 화면 사본뿐이다. 제한 기간 30일과 소명 기한 3일은 [가정]이다.
