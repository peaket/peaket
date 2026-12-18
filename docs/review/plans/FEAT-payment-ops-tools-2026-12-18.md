# 작업 계획: FEAT-payment-ops-tools-2026-12-18 — 운영 콘솔 결제 조회·환불 재전송·원장 정리 도구를 정한다

- **묶음**: `FEAT-payment-ops-tools-2026-12-18`(FR-047, FR-015, FR-058, POL-014, POL-032, POL-038, P-T80, R-T55). **A등급**(돈). 계획 → 시험 → 시험 리뷰 → 구현 → 구현 리뷰(ADR-0381). 소유자 결정 D18-2(2026-12-18, `docs/lanes/owner-decisions-2026-12-18.md`), D18-5(24시간 [가정] 유지).
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/ticket-cancel-refund-1217`, 가지 `feature/payment-ops-tools-2026-12-18`, 기준 `origin/develop` `e726b4893`.
- **출처**: `docs/lanes/owner-decisions-2026-12-18.md` D18-2·D18-5, [RB-19](../../runbooks/RB-19.md), [payment §4.1·§6·§8·§11](../../features/payment.md), [transfer-refund §3.2·§7.2·§11](../../features/transfer-refund.md), [ADR-0474](../../adr/0474-settle-prior-cancel-by-cancellation-id.md), [ADR-0473](../../adr/0473-record-approval-refund-rows-before-calling-payment.md), [ADR-0368](../../adr/0368-settlement-statement-notify-dispute-adjust-flow.md), [ADR-0345](../../adr/0345-payout-batch-approval-lookup-via-ops-internal-http.md).
- **정본**: [docs/adr/0477-payment-ops-tools-two-person-approval.md](../../adr/0477-payment-ops-tools-two-person-approval.md)(이 계획에서 쓴다), docs/features/payment.md §4.1·§6·§8·§10·§11, docs/features/transfer-refund.md §3.2·§7.2·§7.3·§8·§11·§13, docs/runbooks/RB-19.md, docs/architecture.md §3.2·§8.3, docs/security/authz-matrix.md §5.5·§6, docs/data.md, docs/security/asvs/payment.md, docs/api/guidelines.md §8.1.
- **말 풀이**
  - '안 나간 것이 확인된 환불'은 결제사 단건 조회에서 그 취소가 **끝나지 않았고 처리 중도 아니며** 우리 `payment_cancel` 행과 결제 원장의 금액이 서로 맞는 상태다. 환불 재전송 도구는 결제사를 직접 부르지 않고 기존 재시도 루프가 같은 멱등키로 다시 부르게 깨운다(`재장전`).
  - '어긋난 원장 정리'는 결제사에는 성공한 취소가 있는데 payment-svc가 답을 잃어 `payment_cancel`이 `REQUESTED`·`CANCEL_PENDING`·`FAILED`로 남거나 `payment.cancelled_amount`가 결제사 성공 취소 합보다 작은 경우를, 사람이 결제사 원문으로 확인한 뒤 **새로 보내지 않고** 원장과 도메인에 한 번만 적는 일이다.
  - '2인 승인'은 요청자(operator 또는 commander)와 **요청자가 아닌 다른 commander 1명**이 승인하는 것이다. 승인자는 `X-Reauth-Token`(act `APPROVAL`, 패스키 포함)을 내고 서버가 재인증 토큰의 계정·세션·작업 묶음을 확인한다.
  - '열린 요청'은 `PENDING_APPROVAL`·`EXECUTING`·`FAILED` 상태의 결제 도구 승인 업무다. `DONE`·`REJECTED`만 닫힌다.
  - '도메인 서비스'는 티켓 취소 행을 가진 purchase-svc와 굿즈 환급 행을 가진 core-svc다.

## 계획

### 1. 목표와 비목표

- **목표**: 소유자 결정 D18-2대로 출시 전 운영 결제 도구 셋을 운영 콘솔 SCR-046(`/cs/approvals`)에 붙인다.
  1. **결제사 단건 조회 원문 보기(읽기 전용)**: `operator`·`commander`가 주문 ID 또는 결제 ID로 payment-svc를 통해 결제사 단건 조회 원문(가린 JSON)과 정규화한 결제·취소 행·취소 요약·결과 이름표를 본다. 권한 밖 역할은 403, 열람은 감사 체인에 남기고 감사 기록 실패 시 닫힌다. 브라우저 저장소·HTML 주입·캐시를 쓰지 않는다.
  2. **안 나간 것이 확인된 환불 재전송**: payment-svc와 도메인 서비스의 사전 확인을 통과한 경우에만 요청을 만들고, 다른 commander가 재인증 뒤 승인하면 티켓 `order_cancellation` 또는 굿즈 `merch_refund`를 **같은 취소 ID·같은 시도 번호**로 재장전한다. 결제사 호출은 기존 재시도 루프만 한다. 루프는 같은 멱등키·같은 본문으로 보내고 결과 기록을 남긴다.
  3. **어긋난 원장 정리**: 결제사 원문이 성공 취소 합·남은 금액을 확인해 주고 우리 `payment_cancel` 행 금액이 그 차이 안에 드는 경우에만, 다른 commander의 재인증 승인 뒤 payment-svc가 원장·`payment_cancel`을 한 번 보정하고 도메인 서비스가 취소·환급 행과 주문·항목 상태를 확인한다. 결제사에 새 취소를 보내지 않는다.
  4. 공용 승인 업무에 새 종류 `PAYMENT_REFUND_RESEND`·`PAYMENT_LEDGER_CORRECTION`을 더해 2인 승인·재인증·사유·열린 요청 중복 차단·결정적 멱등 키·감사 체인·결과 기록을 한 흐름으로 묶는다. 일반 승인 생성 경로로는 만들지 못한다.
  5. 정본·ADR·계약·마이그레이션·시험 목록을 정하고 구현·시험 담당이 바로 이어 갈 수 있게 한다. 테스트는 Docker 없이 돌 수 있는 메모리·HTTP 대역 시험을 우선한다.
- **비목표**
  - 결제사에 새 취소·환불을 직접 보내는 도구, 새 멱등키/새 취소 ID 발급, 결제사 화면에서 손으로 환불하기를 허용하지 않는다. 도구 2는 기존 재시도만 깨우고 도구 3은 이미 나간 취소를 적는다.
  - 기존 취소·환불·재시도 간격·계좌 다시 받기·회차 취소 일괄 환불·일일 대사·불변식 P7·P8의 규칙은 바꾸지 않는다. 도구가 자동으로 불변식·원장을 고치지 않는다.
  - 가상계좌 입금 결제의 계좌 입력 경로를 바꾸지 않는다. 도구 2는 가상계좌 입금 결제를 대상에서 빼고, 도구 3은 새로 보내지 않으므로 계좌가 필요 없다.
  - 새 역할 값·새 메시 부르는 쪽 쌍·새 콘솔 화면 경로·새 외부 연동 시스템을 만들지 않는다. 새 승인 종류에 만료·상위 알림·요청자 철회·승인 뒤 반려를 두지 않는다.
  - 기존 정산서 수기 조정 양식·카드·배선 시험과 승인 업무 수명주기(일반 승인)의 기존 동작을 바꾸지 않는다.
  - 계획 커밋에서는 제품·시험 코드, 마이그레이션, `docs/api/openapi.yaml`·계약 생성물(`packages/contracts`, `packages/api-client`), 게이트웨이 생성 라우트, 생성 장부(`docs/review/ledger/`)를 고치지 않는다. 계약·구현 변경은 아래 §5.5·§6에 정확히 적는다.

### 2. 재현

- **도구가 없다.** `docs/runbooks/RB-19.md` 44행은 "담당자가 쓸 조회 도구는 아직 없다 [확인 필요]", 63행은 "티켓의 '환급 실패' 건을 다시 보내는 버튼은 아직 없다", 217~219행은 "사람이 안전하게 보낼 도구가 없다 … 원장에 적는 기능은 아직 없어 따로 묶음을 연다"고 적는다. 2026-12-18 기준 이 묶음이 그 도구를 만든다.
- **payment-svc는 원문을 보존하지 않는다.** `adapters/pg/pg-reply.ts`의 `pgRequest`는 응답 본문을 읽어 JSON 객체만 돌려주고 `TossShapedGateway.query`(193~211행)·`PortoneGateway.#foundOf`(430~459행)는 남은 금액과 정규화된 상태만 남긴다. 취소 목록 `cancels[]`·`cancellations[]`의 상태와 금액, 원문 키는 `PaymentGatewayPort` 밖으로 나오지 않는다. `query`는 10초 [가정] 한도를 옵션으로 받고, 차단기·호출 보호기는 `CancelConfirmedPayment`·`PaymentUnknownResolver`가 쓴다.
- **공용 승인에 새 종류를 받을 자리가 없다.** `services/ops-svc/migrations/0019_admin_accounts_and_approvals.sql`의 `approval_request_kind_check`는 `SYSTEM_FAULT_REFUND`…`FRAUD_ACTION`까지 12개만 받는다. `ApprovalRouter`는 지급·계약·역할 변경·정산 조정·부정 예매·일반 수명주기·남용 제한만 나누고, `ApprovalLifecycle`의 `isLifecycleKind`는 일반 승인 종류만 받는다. `payment_ops_action`·`payment_ops_correction`·`order_cancellation_refund_op`·`merch_refund_op` 표는 없다.
- **도메인에 운영 도구용 내부 경로가 없다.** purchase-svc `order_cancellation`은 `REFUND_PENDING`·`refund_failed_at`·`refund_attempt`·`refund_attempts`·`next_refund_at`을 `refund-after-entry.ts`의 `dueRefunds`가 집는다. `refund_failed_at`이 있거나 `event_cancellation_request_id`가 있으면 집지 않는다. core-svc `merch_refund`는 `RETRY_EXHAUSTED` 뒤 `REJECTED`로 남고 `merch_refund_item.resolved_at`이 채워져 자동 재시도가 다시 집지 않는다. 이 행을 같은 시도로 되살리거나 결제사 확인 뒤 `REFUNDED`/`CANCELLED`로 닫는 내부 경로는 없다.
- **콘솔은 조회·요청 양식이 없다.** `apps/console-host/src/pages/cs-approvals/ui/ConnectedPage.tsx`는 승인 목록·상세와 정산서 수기 조정 양식 `SettlementAdjustmentForm`이 전부다. 결제사 원문 조회, 환불 재전송 요청, 원장 정리 요청, 그 승인 카드·재인증 흐름이 없다. `model/live.ts`의 `ApprovalKind`·`KINDS`에 새 종류와 `paymentOps` 칸도 없다.
- **환경 확인**: 이 PC에는 Docker 엔진·CLI가 없다(`docker` 명령 없음, 통합 시험은 `spawnSync docker ENOENT`). 실제 PostgreSQL 통합 시험은 이 계획의 필수 새 단위 시험에서 빼고 §7 끝의 남은 확인으로 적는다. 계획 단계에서는 제품·시험 코드를 쓰지 않았다. 시험 담당이 기준 트리에서 새 시험을 먼저 돌려 실패를 `## 실패 확인`에 적는다.

### 3. 원인

1. **읽기 도구 부재가 '확인하지 못함'을 만든다.** RB-19의 가름표는 결제사 취소 목록의 상태·금액과 우리 행·원장의 합을 견주라고 하지만 payment-svc 포트가 원문 취소 목록을 버려 화면·내부 경로로 낼 수 없다. 그래서 담당자가 결제사 콘솔과 DB를 따로 보며 눈으로 맞춰야 하고, 원문에는 구매자·카드·계좌·연락처·비밀 값이 섞여 있어 그대로 내보내면 개인정보가 콘솔·로그·캐시에 남는다.
2. **사람이 새로 환불하면 기존 멱등키와 겹치지 않는다.** 결제사에서 '안 나감'으로 보여도 새 키로 다시 보내면 결제사가 늦게 처리한 앞 취소와 겹쳐 이중 환급이 난다. 안전한 재전송은 기존 `payment_cancel` 행의 취소 ID·시도 번호·본문을 그대로 다시 보내는 것뿐이고, 그러려면 purchase/core의 도메인 행을 닫힌 실패 표시에서 같은 시도로 되살려 기존 재시도 루프가 집게 해야 한다.
3. **원장 보정은 결제사 확인·원장 잠금·도메인 확인을 한 흐름으로 묶어야 한다.** 결제사 성공 합을 확인하지 않고 `payment_cancel`을 `CANCELED`로 바꾸면 없는 돈을 원장에 더하고, 같은 승인을 두 번 실행하면 `cancelled_amount`가 두 번 는다. 반대로 도메인만 `REFUNDED`로 닫고 원장이 뒤처지면 P7·P8과 재시도 루프가 어긋난다. 결제사 호출과 DB 쓰기를 섞지 않으면서(트랜잭션 안에서 결제사를 부르지 않는다) 한 번만 반영·재시도 멱등을 지킬 저장 표와 승인 대조가 필요하다.
4. **공용 승인의 1인·수명주기 규칙을 그대로 쓸 수 없다.** 일반 승인은 기한·철회·상위 알림·실행기 연결을 전제로 하고, 승인 뒤 반려·재실행 규칙도 다르다. 돈을 움직이는 운영 도구는 요청자 사유, 요청자 아닌 commander의 패스키 재인증 즉시 실행, 열린 요청 중복 차단, `FAILED` 재승인 시 같은 승인 ID 재실행, 원문·사유를 감사에 남기지 않는 규칙이 필요하다. 정산서 수기 조정 승인(`SettlementAdjustmentApprovals`)이 같은 꼴의 선례지만 payment 쪽 승인 사실 확인은 새 종류를 모르므로 별도 내부 사실 경로가 필요하다.

### 4. 판정

| 번호 | 판정 | 근거·경계 |
| --- | --- | --- |
| 1 공용 승인 재사용 | **한다.** `approval_request`에 새 종류 둘을 더하고 ops DB `payment_ops_action`에 도구 값을 둔다. `payment_ops_action` 열린 요청 부분 유일 인덱스는 같은 취소 행(도메인·대상·취소 ID·시도)에 열린 요청 하나만 허용한다. | D18-2, POL-038, ADR-0477 결정 1. 일반 `POST /v1/ops/approval-requests`는 새 종류를 422로 거절한다. |
| 2 원문 조회 | **읽기 전용, 2인 승인 없음.** `operator`·`commander`만, `no-store`, 감사 `PAYMENT_TOOL_LOOKUP_VIEWED` 실패 시 닫힘, 200 파싱 JSON만 재귀 가림·32KiB 상한. | D18-2는 돈을 움직이는 도구 둘에만 2인 승인+재인증을 요구한다. 개인정보 가림·권한·감사로 읽기 위험을 줄인다. |
| 3 환불 재전송 | **기존 재시도 재장전.** 도구는 결제사를 부르지 않는다. payment 사전 확인 + 도메인 사전 확인, 승인 직전 재확인, 같은 취소 ID·같은 시도·같은 본문만. 대상은 `payment_cancel` `REQUESTED`·24시간 [가정] 이상·가상계좌 입금 아님·다른 진행 중/같은 사슬 `CANCELED` 없음·결제사 `FOUND`·`known`·`pending` 거짓·금액 일치. | RB-19, ADR-0474, D18-5. `DONE`은 `REARMED`(대기열) 뜻이며 최종 결제사 결과는 도구 1·대사·원장으로 본다. |
| 4 원장 정리 | **결제사 확인 뒤 원장 먼저, 도메인 나중.** 행위자가 결제사 원문에서 고른 시도 번호(0~3)를 명시한다. payment-svc가 ops 승인 사실을 대조하고 한 트랜잭션에서 `payment_cancel` `CANCELED`+`cancelled_amount` 한 번+`payment_ops_correction`, 이어서 도메인 서비스가 한 트랜잭션에서 `REFUNDED`/`CANCELLED`+주문·항목·Outbox·op 표를 쓴다. | ADR-0477 결정 4. 결제사 pending·모름·불일치·모호한 시도는 거절한다. 서비스 사이 원자적 2PC를 만들지 않고 같은 승인 ID의 저장 결과 재사용으로 재시도 멱등을 지킨다. |
| 5 실패·재승인 | **실패는 `FAILED`+안전한 이름표, 재승인은 새 투표 없이.** 실패 뒤 원인을 고치고 다른 commander가 `APPROVAL` 재인증으로 다시 승인하면 같은 승인 ID로 다시 실행한다. `DONE` 재승인은 409다. | ADR-0368·ADR-0477 결정 1. 도메인 확인만 실패한 경우 payment-svc가 저장 결과를 돌려주어 원장을 두 번 더하지 않는다. |
| 6 테스트 | **Docker 없이 도는 메모리·HTTP 대역 시험을 먼저 고정한다.** 게이트웨이 fetch 대역, ops/cs HTTP 대역, 각 서비스 메모리 저장소·기존 `MemoryMerchOrders`·test-local fake로 배선·검증·멱등·권한·감사를 본다. 실제 PostgreSQL 제약·동시성은 남은 확인으로 적는다. | 이 환경에 Docker가 없다. 기존 계획 `FIX-invariant-p7-refund-2026-12-18`과 같은 한계 기록 방식. |

### 5. 설계

#### 5.1 공용 승인 업무와 콘솔

- **종류·표**
  - `approval_request.kind`에 `PAYMENT_REFUND_RESEND`, `PAYMENT_LEDGER_CORRECTION`을 더한다. 기존 12종은 그대로 둔다. `requested_by`는 요청 관리 계정 ID, `requester_role`은 `operator|commander`, `required_approvals=2`, `status=PENDING_APPROVAL`, `due_at=NULL`, `target_ref=targetId`, `amount=amount`, `reason_code=REFUND_RESEND|RECORD_PG_REFUND`, `reason_text=요청 사유`로 만든다. `approval_vote`는 승인 시에만 한 행 쓴다(요청자 아닌 commander, DB CHECK `approver_id <> requester_id`).
  - ops DB `payment_ops_action`: `approval_id uuid PK`, `action text CHECK IN ('REFUND_RESEND','RECORD_PG_REFUND')`, `domain text CHECK IN ('TICKET','GOODS')`, `target_id uuid`, `order_id uuid`, `cancellation_id text`, `attempt smallint CHECK 0~3`, `amount int CHECK >0`, `pg text CHECK IN ('TOSS','PORTONE','SIMULATOR')`, `status text CHECK IN ('PENDING_APPROVAL','EXECUTING','DONE','FAILED','REJECTED')`, `precheck jsonb NOT NULL`, `result jsonb`, `result_code text`, `created_at timestamptz`, `updated_at timestamptz`, `executed_at timestamptz`. 부분 유일 인덱스 `payment_ops_action_open_uq ON payment_ops_action (domain, target_id, cancellation_id, attempt) WHERE status IN ('PENDING_APPROVAL','EXECUTING','FAILED')`. `ops_app`에 `SELECT, INSERT, UPDATE`만 준다.
  - `target_id`는 티켓이면 `order_cancellation.id`, 굿즈이면 사슬 끝 `merch_refund.id`다. 티켓은 `cancellation_id = target_id`(소문자 UUID)와 시도 번호가 행의 `refund_attempt`와 같은지 본다. 굿즈는 `cancellation_id`가 사슬 첫 `merch_refund.id`, `target_id`가 사슬 끝이다. 도구 2는 `attempt`가 도메인 현재 시도(티켓 `refund_attempt`, 굿즈 사슬 깊이)와 같아야 하고, 도구 3은 결제사 원문에서 고른 0~3 시도면 된다.
- **권한·가시성**
  - 요청·조회 새 경로는 `@Roles(['operator','commander'])`. `cs_agent`·`cs_lead`·`viewer`는 403이다. 승인·반려는 기존 `/v1/ops/approval-requests/{approvalId}/approvals`·`/rejections`(컨트롤러 역할 `commander`,`cs_lead`)를 쓰되 도메인이 `commander`만 허용하고 `cs_lead`는 403 `approval-role-required`로 거절한다.
  - 승인 업무 목록·상세에서 결제 도구 승인은 `requested_by === actor.accountId` 또는 `actor.role === 'commander'`인 경우만 보인다(정산서 수기 조정과 같은 규칙). 다른 operator·`cs_*`·viewer에게 상세는 404, 목록에서는 빠진다.
  - `ApprovalRouter`에 `PaymentOpsApprovals` 선택 의존을 더해 `list`·`get`·`approve`·`reject`에서 종류를 가른다. `withdraw`는 두지 않는다(기존처럼 404). `tick`은 건드리지 않는다(만료·상위 알림 없음). `ApprovalLifecycle`·`isLifecycleKind`는 바꾸지 않아 일반 생성 경로는 새 종류를 422 `approval-kind-not-allowed`로 거절한다.
- **요청 만들기**
  - `POST /v1/ops/payment-tools/refund-resends`, `POST /v1/ops/payment-tools/ledger-corrections`: `Idempotency-Key` 필수(플랫폼 `parseIdempotencyKey`, 없거나 틀리면 400 `idempotency-key-invalid`). 본문은 `{ domain, targetId, orderId, cancellationId, attempt, amount, reason }`(모르는 칸 400, `reason` 1~2000자 필수, `attempt` 0~3 정수, `amount` 양의 정수, UUID 칸 소문자 UUID). `reason`은 trim 뒤 빈 글이면 400/422로 거절한다.
  - 승인 ID는 `sha256('payment-refund-resend:'+accountId+':'+idempotencyKey)` 또는 `'payment-ledger-correction:'+accountId+':'+idempotencyKey`의 앞 16바이트를 UUIDv8 꼴로 만든다(정산서 수기 조정 `settlementAdjustmentApprovalId`와 같은 꼴). 같은 계정·키·같은 본문이면 기존 승인 업무를 그대로 202로 돌려준다. 본문의 대상·금액·사유가 하나라도 다르면 422 `idempotency-key-reused`.
  - 새 요청이면 payment-svc 사전 확인(`POST /internal/v1/payment-tools/refund-resend-checks` 또는 `/ledger-correction-checks`)과 도메인 사전 확인(`POST /internal/v1/refund-ops/cancellations/{cancellationId}/refund-checks` 또는 `/internal/v1/shop/refund-ops/merch-refunds/{refundId}/refund-checks`)을 차례로 부른다. 둘 다 `eligible:true`일 때만 사전 확인 스냅숏(`precheck`: 정규화한 결제·행·결제사 요약·도메인 요약, 원문 없음)을 만들고 `approval_request`·`payment_ops_action`·감사 `PAYMENT_OPS_REQUESTED`를 한 트랜잭션에 넣는다. 어느 쪽이 `eligible:false`이면 승인 업무를 만들지 않고 422 `payment-ops-precheck-failed`(안전한 까닭 이름표를 detail에)로 답한다. 사전 확인 호출이 실패하면 503 `dependency-unavailable`로 닫고 승인 업무를 만들지 않는다.
  - `payment_ops_action` 부분 유일 인덱스(또는 메모리 저장소 같은 검사)에 걸리면 409 `payment-ops-request-open`. 같은 승인 ID가 먼저 들어온 경합은 기존 행을 읽어 같은 본문이면 그 행을, 다르면 422를 돌려준다.
- **승인·반려·실행**
  - `approve`는 `PENDING_APPROVAL`·`FAILED`·`EXECUTING`에만 허용한다(`DONE`·`REJECTED` 409 `approval-not-pending`). 요청자 본인이면 403 `approval-self-not-allowed`, `commander`가 아니면 403 `approval-role-required`. `AdminReauth`/`ApprovalReauthVerifier`로 `X-Reauth-Token`을 `{sessionId: actor.sessionId, act: 'APPROVAL'}`로 확인하고 토큰 계정이 actor와 다르면 403 `reauth-required`, 확인기·jti 장애는 503 `reauth-unavailable`(기존 `JwksApprovalVerifier`가 패스키 포함을 강제한다).
  - `PENDING_APPROVAL`: 승인 투표(`approval_vote` 한 행)·`approval_request` `EXECUTING`·`payment_ops_action` `EXECUTING`·감사 `PAYMENT_OPS_EXECUTING`을 한 저장소 트랜잭션에 쓴다(버전 조건부, 동시 승인 하나만). `FAILED`: 새 투표 없이 `EXECUTING`으로 돌리고 `closeReason`을 비우며 감사 `PAYMENT_OPS_EXECUTING`(`retried:true`)을 쓴다. `EXECUTING` 재진입은 새 투표·상태 변경 없이 실행만 다시 부른다. `DONE`·`REJECTED` 반려는 받지 않는다.
  - 실행은 승인 직전 상태를 다시 확인한다. 도구 2는 payment 사전 확인 재실행 → 도메인 사전 확인 재실행 → 도메인 `refund-resends` 실행(티켓·굿즈). 도구 3은 도메인 사전 확인 재실행 → payment `ledger-corrections` 실행(내부에서 ops 승인 사실 대조+결제사 원문 재확인+원장 보정) → 도메인 `refund-confirmations` 실행. 어느 단계든 `eligible:false`·4xx·저장 결과 없음 같은 확정 실패는 `FAILED`와 안전한 `resultCode`로 저장하고 감사 `PAYMENT_OPS_FAILED`를 남긴 뒤 `paymentOps`에 결과를 실은 승인 보기를 돌려준다. 연결 실패·시간 초과로 결과를 모르면 `FAILED`(`resultCode='RESULT_UNKNOWN'`)로 남기고 같은 승인 재승인으로 재시도한다. 각 실행 서비스의 승인 ID 멱등 때문에 재시도는 돈·원장·도메인을 두 번 바꾸지 않는다.
  - 성공하면 `approval_request` `DONE`·`executed_at`·`result`·`result_code=null`·감사 `PAYMENT_OPS_APPROVED`를 한 트랜잭션에 쓴다. 동시에 다른 요청이 먼저 `DONE`으로 만들었으면 다시 읽어 그 결과를 돌려주고, 아니면 409 `approval-conflict`다. 실행 응답 뒤 `DONE` 저장만 실패해 `EXECUTING`이 남아도 같은 승인을 다시 승인하면 각 서비스의 저장 결과로 안전하게 끝난다.
  - `reject`는 `PENDING_APPROVAL`에서만, 요청자가 아닌 `commander`가 사유(trim 1~2000자)를 적어 `REJECTED`·`closeReason=사유`·`payment_ops_action.status=REJECTED`·감사 `PAYMENT_OPS_REJECTED`를 쓴다. `EXECUTING`·`FAILED`·`DONE`·`REJECTED`는 409다.
  - 감사 payload는 `{approvalId, action, domain, targetId, orderId, cancellationId, attempt, amount, pg, requesterId/approverId, status, resultCode?, reasonLength?, retried?}`만 싣는다. 요청 사유 글·결제사 원문·계좌·이메일·전화·카드·비밀 값은 감사에 싣지 않는다.
- **공개 승인 보기(`ApprovalRequest.paymentOps`)**
  - 새 종류 상세에만 `paymentOps: { action, domain, targetId, orderId, cancellationId, attempt, amount, pg, precheck, result, resultCode, executedAt }`를 싣고 다른 종류는 `null` 또는 생략한다. `closeReason`은 `FAILED`의 안전한 이름표, `REJECTED`의 반려 사유다. 목록·상세 응답은 `Cache-Control: no-store`(기존 컨트롤러 헤더).
- **payment-svc가 읽는 승인 사실**
  - ops-svc 내부 `GET /internal/v1/payment-ops-actions/{approvalId}`(`InternalTokenGuard`, `no-store`): 결제 도구 승인만 200으로 `{approvalId, kind, action, domain, targetId, orderId, cancellationId, attempt, amount, pg, status, requiredApprovals, requestedBy, approvals, approvedBy, approvedAt, resultCode}`를 돌려준다. 없거나 다른 종류면 404. 사유 글·precheck 원문·개인정보는 싣지 않는다. payment-svc는 `HttpPaymentOpsApprovalVerifier`(기존 `HttpAdjustmentApprovalVerifier` 꼴, 한도 3초 [가정], 5xx·시간 초과·모양 위반 503 닫힘, 404는 undefined→409)로 이 경로를 읽고 `kind=PAYMENT_LEDGER_CORRECTION`·`action=RECORD_PG_REFUND`·`status=EXECUTING`·`requiredApprovals=2`·`approvals`가 1명 이상이고 요청자 아닌 commander인지·대상·금액·시도가 맞는지 대조한다.
- **콘솔(SCR-046 재사용)**
  - 새 경로 없이 `/cs/approvals`와 `/cs/approvals/:approvalId`를 그대로 쓴다. 목록 화면에 `PaymentToolsPanel`(역할 `operator`·`commander`일 때만 렌더)을 둔다. 도구 1 조회 양식(주문 ID 또는 결제 ID), 도구 2·3 요청 양식(domain, targetId, orderId, cancellationId, attempt, amount, reason). 요청 초안이 같으면 기존 `submissionKeyOf` 꼴로 같은 `Idempotency-Key`를 재사용하고 초안이 바뀌면 새 키를 만든다. 성공 응답을 읽지 못하면 "요청은 접수됐을 수 있습니다. 목록을 새로 고쳐 확인해 주세요."를 보이고 다시 제출하지 않는다. 성공하면 `/cs/approvals/{approvalId}`로 이동하거나 그 승인 ID를 보인다.
  - 도구 1 결과는 정규화 결제·취소 행·결과 이름표와 가린 원문 `<pre>{JSON.stringify(raw, null, 2)}</pre>`로 글자 노드만 그린다. `dangerouslySetInnerHTML`·`innerHTML`·`fetch`·`XMLHttpRequest`·`localStorage`·`sessionStorage`·`indexedDB`를 쓰지 않는다. 원문이 32KiB 상한으로 잘렸으면 "원문이 커서 요약만 표시합니다"를 보인다. 조회 결과는 입력을 바꾸면 지운다.
  - 상세 `PaymentOpsCard`는 종류·상태·대상·금액·사유·사전 확인 요약·결과·결과 이름표·`closeReason`·실행 시각만 보인다. 원문 JSON·계좌·연락처·카드 칸을 그리지 않고 철회 버튼을 두지 않는다. `ConnectedPage`의 `approve`·`reject`가 결제 도구 승인이면 기존 `ReauthDialog act="APPROVAL"`로 받은 토큰을 `X-Reauth-Token`에 싣고, 반려는 사유 필수로 보낸다. 목록·상세에서 요청자·commander 밖 역할은 동작을 숨긴다(서버 403·404가 정본).
  - `model/payment-tools.ts`: 응답 파싱(안전 필드만), 입력 검증, `submissionKeyOf` 재사용, 오류 이름표→문구 매핑(`payment-ops-request-open`, `payment-ops-precheck-failed`, `idempotency-key-reused`, `reauth-required`, `approval-self-not-allowed`, `approval-role-required`, `dependency-unavailable`), 승인 동작 계산(`paymentOpsActionsOf`: 승인은 `commander`·요청자 아님·`PENDING_APPROVAL|FAILED|EXECUTING`, 반려는 같은 조건에 `PENDING_APPROVAL`만, 철회 항상 거짓). `model/live.ts`에 `PAYMENT_REFUND_RESEND`·`PAYMENT_LEDGER_CORRECTION` 종류·라벨과 `paymentOps` 파싱을 더한다.

#### 5.2 도구 1: 결제사 단건 조회 원문 보기

- **포트·어댑터**
  - `PaymentGatewayPort`에 선택 메서드 `rawQuery?(paymentRef: string, options?: { timeoutMs?: number }): Promise<PgRawLookupResult>`를 더한다(없는 어댑터는 호출자가 `UNAVAILABLE`). `PgRawLookupResult`는 `{ outcome: 'FOUND'|'NOT_FOUND'|'UNAVAILABLE', raw?: Record<string, unknown>, statusNormalized?: QueryStatus, totalAmount?: number, balanceAmount?: number, cancelSummary: { known: boolean; successfulAmounts: readonly number[]; pending: boolean } }`다. `raw`는 200이고 JSON 객체이며 결제 참조가 요청과 같을 때만 싣는다(다른 결제의 답·배열·스칼라·비-JSON은 `UNAVAILABLE`, raw 없음). 시간 초과 [가정 10초]는 옵션 `timeoutMs`를 어댑터 읽기 한도 안에서 min으로 쓴다.
  - `pg-reply.ts`의 `pgRequest`가 본문 글(`text`)과 JSON(`json`)을 함께 돌려주도록 넓혀 `TossShapedGateway`·`PortoneGateway`가 기존 `query`·`rawQuery`에서 응답을 두 번 읽지 않게 한다. 기존 `query`의 정규화 결과·실패 규칙·기존 시험은 바꾸지 않는다.
  - Toss 모양(시뮬레이터 포함) 취소 요약: `cancels` 배열이 있으면 각 항목의 `cancelAmount`가 유한 수이고 `cancelStatus`가 문자열이어야 하며 `successfulAmounts`는 `cancelStatus === 'DONE'`인 금액, `pending`은 `DONE`이 아닌 항목이 하나라도 있으면 참이다. `cancels`가 없고 `status==='DONE'`이며 `totalAmount===balanceAmount`이면 빈 목록·`known:true`·`pending:false`로 본다. 그 밖 모양이거나 금액 칸이 없으면 `known:false`·`pending:true`로 둔다.
  - 포트원 취소 요약: `cancellations` 배열이 있으면 각 항목의 `status`가 문자열이고 `totalAmount`가 유한 수여야 하며 `successfulAmounts`는 `status==='SUCCEEDED'` 금액, `pending`은 `SUCCEEDED`·`FAILED`가 아닌 항목이 하나라도 있으면 참이다. `cancellations`가 없고 `status==='PAID'`이며 `amount.cancelled===0`이면 빈 목록·`known:true`·`pending:false`다. 그 밖 모양·금액 칸 누락은 `known:false`·`pending:true`다. `totalAmount=amount.total`, `balanceAmount=amount.paid-amount.cancelled`(기존 조회와 같은 식).
- **payment-svc 내부 동작**
  - 새 `GetPaymentPgLookup`/`PaymentTools` 유스케이스가 payment DB에서 `orderId` 또는 `paymentId`로 결제와 `payment_cancel` 행(멱등키·시도·금액·상태·생성/취소 시각·실패 까닭·기대 잔액)을 읽는다. 결제가 없으면 404 `not-found`. 있으면 `pg_payment_ref`로 어댑터 `rawQuery`를 부른다. 어댑터가 없거나 `rawQuery`가 없거나 `pg_payment_ref`가 비었으면 `UNAVAILABLE`. 호출 전 `PgCallGuards.of(pg)`로 차단기 열림/조회 허용 불가를 보면 호출하지 않고 `CIRCUIT_OPEN`. 호출은 `guard.run`·기존 `kind:'query'`로 보호하고 실패 결과는 기존 서킷 규칙에 맡긴다. 응답 `lookup`에 outcome·정규화 상태·금액·취소 요약·가린 원문을 싣는다.
  - 가림·상한 함수는 payment-svc 도메인 순수 함수로 둔다. 객체 키를 소문자로 바꿔 `account`·`customer`·`buyer`·`purchaser`·`card`·`email`·`phone`·`mobile`·`holder`·`remittee`·`owner`·`secret`·`token`·`password` 가운데 하나라도 포함하면 값 전체를 `"[REDACTED]"`로 바꾼다. 배열·중첩 객체는 재귀한다. 가린 결과를 JSON 직렬화한 UTF-8 바이트가 32KiB [가정]를 넘으면 `raw`를 빼고 `rawTruncated:true`로 한다(정규화 요약은 그대로).
- **ops-svc 경로와 감사**
  - 공개 `GET /v1/ops/payment-tools/pg-lookups?orderId=…` 또는 `?paymentId=…`(정확히 하나, 둘 다/없음 400 `invalid-query`, UUID 모양 검사). `@Roles(['operator','commander'])`. payment-svc 내부 `GET /internal/v1/payment-tools/pg-lookups`(내부 토큰+`x-peaket-caller: ops-svc`, 한도 15초 [가정], `no-store`)를 부른다. 성공 응답을 받은 뒤 감사 체인에 `PAYMENT_TOOL_LOOKUP_VIEWED`(`recordId`=paymentId 또는 orderId, payload `actorId, actorRole, paymentId, orderId, outcome, rawPresent, rawTruncated`)를 append한다. append가 실패하면 원문·요약을 돌려주지 않고 503 `dependency-unavailable`로 닫는다. 응답 헤더 `Cache-Control: no-store`. `cs_agent`·`cs_lead`·`viewer`는 경로 가드에서 403이다.
  - 감사·응답·로그에 원문을 싣지 않는다. 원문은 응답의 `lookup.raw`(가림·상한 뒤)에만 있고 승인 업무·DB·브라우저 저장소에 저장하지 않는다.

#### 5.3 도구 2: 안 나간 것이 확인된 환불 재전송

- **payment-svc 사전 확인** `POST /internal/v1/payment-tools/refund-resend-checks` (본문 `{action:'REFUND_RESEND', domain, targetId, orderId, cancellationId, attempt, amount}`, 내부 토큰+`x-peaket-caller: ops-svc`). 먼저 입력을 400으로 검사하고, 결제·취소 행을 읽어 다음을 모두 만족해야 `eligible:true`다. 아니면 200 `{eligible:false, code}`(안전한 이름표)와 정규화 사실을 돌려준다.
  - 결제가 있고 상태가 `APPROVED`·`PARTIAL_CANCELED`이며 가상계좌 입금 결제가 아니다(`AWAITING_DEPOSIT` 수출 사건이 있고 승인·부분취소·전액취소 상태인 결제를 가상계좌 입금으로 본다, `GetPayment.virtual_account_paid`와 같은 판정).
  - 대상 `payment_cancel` 행이 `(cancellationId, attempt)` 멱등키(`cancel-{id}` 또는 `cancel-{id}-a{n}`)로 있고 금액이 `amount`와 같으며 상태가 정확히 `REQUESTED`다.
  - 만든 지 24시간 [가정] 이상 지났다(`now - createdAt >= 24h`; 24시간 − 1ms는 거절).
  - 같은 취소 사슬에 다른 시도 행이 없고 `CANCELED`가 없으며, 같은 결제에 대상 말고 진행 중(`REQUESTED`·`CANCEL_PENDING`) 행이 없다.
  - `payment.amount - payment.cancelled_amount === target.expected_balance`다.
  - 결제사 원문 조회가 `FOUND`이고 `cancelSummary.known && !cancelSummary.pending`, 성공 취소 금액 합 `sum(successfulAmounts) === payment.cancelled_amount`, 결제사 남은 금액 `balanceAmount === payment.amount - payment.cancelled_amount`, 원문 주문 참조가 `orderId`와 결제 참조가 `payment.pg_payment_ref`와 같다. `CIRCUIT_OPEN`·`UNAVAILABLE`·`NOT_FOUND`·모양 모름·pending·합/잔액/참조 불일치는 거절이다.
  - 거절 이름표 예: `PAYMENT_NOT_FOUND`·`PAYMENT_STATE`·`VIRTUAL_ACCOUNT_PAID`·`CANCEL_ROW_MISSING`·`CANCEL_STATUS`·`CANCEL_AMOUNT_MISMATCH`·`CANCEL_TOO_RECENT`·`CANCEL_CHAIN_BUSY`·`CANCEL_IN_PROGRESS`·`EXPECTED_BALANCE_MISMATCH`·`PG_NOT_FOUND`·`PG_CIRCUIT_OPEN`·`PG_UNAVAILABLE`·`PG_CANCEL_UNKNOWN`·`PG_CANCEL_PENDING`·`PG_CANCEL_SUM_MISMATCH`·`PG_BALANCE_MISMATCH`·`PG_REF_MISMATCH`.
- **도메인 사전 확인·실행**
  - purchase-svc 내부 `POST /internal/v1/refund-ops/cancellations/{cancellationId}/refund-checks`·`/refund-resends`(내부 토큰+`x-peaket-caller: ops-svc`, 한도 10초 [가정]). 티켓 조건: 행이 있고 `orderId`·`amount`가 맞으며 `targetId=cancellationId`이고 `attempt = refund_attempt`, 상태 `REFUND_PENDING`, `refund_failed_at` 있음, `refund_account_required_at`·`entry_recorded_at`·`event_cancellation_request_id`가 비어 있다. `refund-resends`는 주문 행 → `order_cancellation` 행 잠금 순서로 트랜잭션을 열고 같은 조건을 다시 본 뒤 `order_cancellation_refund_op(approval_id, kind='REFUND_RESEND')`를 쓴다. 같은 승인 ID가 이미 있으면 대상·금액이 같을 때 저장 결과를 돌려주고 다르면 409. 행을 `REFUND_PENDING` 그대로 두고 `refund_failed_at=null`·`refund_failed_opened_at=null`·`refund_account_required_at=null`·`refund_attempts=0`·`next_refund_at=now`로 쓴다. `refund_attempt`·`refund_last_error`는 그대로 둔다. 결제사를 부르지 않는다. 결과 `{outcome:'REARMED', kind:'REFUND_RESEND', cancellationId, orderId, amount, paymentAttempt:attempt, refundAttempt, requeuedAt}`.
  - core-svc 내부 `POST /internal/v1/shop/refund-ops/merch-refunds/{refundId}/refund-checks`·`/refund-resends`(내부 토큰+`x-peaket-caller: ops-svc`, 한도 10초 [가정]). 굿즈 조건: 주문 `FOR UPDATE` 잠금 안에서 대상 `merch_refund`가 사슬 끝(자기를 `replaces_refund_id`로 가리키는 행 없음)이며 `orderId`·`amount`·사슬 첫 ID `cancellationId`·사슬 깊이 `attempt`가 맞고, 상태 `REJECTED`·`fail_reason`이 `RETRY_EXHAUSTED|PG_REJECTED`·`account_required_at` 비어 있고, 그 사슬에 `CANCELLED`·진행 중(`REQUESTED`·`CANCEL_PENDING`)이 없으며, 같은 항목을 만지는 다른 환급 사슬이 없고, 그 항목에 활성 `merch_refund_item`(`resolved_at IS NULL`) 자리가 없다. `refund-resends`는 `merch_refund_op(approval_id, kind='REFUND_RESEND')`를 쓰고 사슬 끝 행을 `REQUESTED`·`attempts=0`·`fail_reason=null`·`account_required_at=null`·`next_at=now`·`alerted=false`로 살리며 대상 항목의 `merch_refund_item` 행을 `resolved_at=null`로 다시 잡는다(부분 유일 위반은 409 `merch-cancel-not-allowed`). 결제사를 부르지 않는다. 결과 `{outcome:'REARMED', kind:'REFUND_RESEND', refundId, cancellationId, orderId, amount, attempt, requeuedAt}`.
  - 두 도메인 모두 `refund-checks`는 같은 조건을 읽기 전용으로 보고 `{eligible, code?, targetId, orderId, amount, cancellationId, attempt}`를 돌려준다. 도메인 코드 예: `CANCELLATION_NOT_FOUND`·`REFUND_NOT_FOUND`·`REFUND_STATE`·`EVENT_OWNED`·`ENTRY_RECORDED`·`ACCOUNT_REQUIRED`·`AMOUNT_MISMATCH`·`ATTEMPT_MISMATCH`·`REFUND_CHAIN_CONFLICT`·`REFUND_SLOT_CONFLICT`.
- **기존 재시도 루프가 실제 전송을 한다.** 티켓은 `cancellation-refund-retry`(`RefundAfterEntry.run`)가 `dueRefunds`에서 `next_refund_at <= now`인 `REFUND_PENDING` 행을 집어 `payment.cancel({cancellationId, orderId, amount, reason, refundAttempt})`를 같은 시도 번호로 부른다. 굿즈는 `USER_CANCEL`·`RETURN`이면 `MerchRefundRetry.tick`, `UNCLAIMED`이면 `MerchUnclaimed.retry`가 `firstRefundId ?? refundId`·`refundAttempt`로 같은 멱등키를 부른다. payment-svc `CancelConfirmedPayment`는 기존 `REQUESTED` 행을 찾아 같은 본문으로 보내거나 3시간 뒤 조회 대조를 한다(새 키 없음). 승인 결과 `DONE`은 `REARMED`이고 결제사 최종 결과는 도구 1·대사·원장으로 확인한다. 재시도가 다시 소진되면 기존처럼 CS '환급 실패' 또는 `merch-refund-retry-exhausted`로 돌아간다.

#### 5.4 도구 3: 어긋난 원장 정리

- **payment-svc 사전 확인** `POST /internal/v1/payment-tools/ledger-correction-checks` (본문 `{action:'RECORD_PG_REFUND', domain, targetId, orderId, cancellationId, attempt, amount}`). 조건:
  - 결제가 있고 상태가 `APPROVED`·`PARTIAL_CANCELED`다(`CANCELED`·`FAILED` 등 거절). 가상계좌 입금 결제도 막지 않는다.
  - 대상 `payment_cancel` 행이 `(cancellationId, attempt)` 멱등키로 있고 금액이 `amount`와 같으며 상태가 `REQUESTED`·`CANCEL_PENDING`·`FAILED` 가운데 하나다(`CANCELED` 거절). 같은 취소 사슬에 `CANCELED`가 없고, 같은 결제에 대상 말고 다른 진행 중(`REQUESTED`·`CANCEL_PENDING`) 행이 없다.
  - 결제사 원문 조회가 `FOUND`이고 `cancelSummary.known && !cancelSummary.pending`, 성공 취소 금액 합 `pgCanceledTotal = sum(successfulAmounts)`가 `payment.cancelled_amount`보다 크고(`gapBefore > 0`), `payment.cancelled_amount + row.amount <= pgCanceledTotal`, `row.amount <= payment.amount - payment.cancelled_amount`, 결제사 남은 금액 `balanceAmount === payment.amount - pgCanceledTotal`, 원문 주문/결제 참조가 `orderId`·`payment.pg_payment_ref`와 같다.
  - 거절 코드 예: `PAYMENT_NOT_FOUND`·`PAYMENT_STATE`·`CANCEL_ROW_MISSING`·`CANCEL_ALREADY_CANCELED`·`CANCEL_AMOUNT_MISMATCH`·`CANCEL_CHAIN_BUSY`·`CANCEL_IN_PROGRESS`·`LEDGER_ALREADY_MATCHES`·`PG_BELOW_LEDGER`·`GAP_TOO_SMALL`·`ROW_EXCEEDS_REMAINING`·`PG_CANCEL_UNKNOWN`·`PG_CANCEL_PENDING`·`PG_BALANCE_MISMATCH`·`PG_REF_MISMATCH`·`PG_CIRCUIT_OPEN`·`PG_UNAVAILABLE`·`PG_NOT_FOUND`.
- **도메인 사전 확인** purchase/core의 `refund-checks`에 `action:'RECORD_PG_REFUND'`를 보낸다. 티켓은 도구 2와 같은 도메인 조건(`REFUND_PENDING`·`refund_failed_at` 있음·계좌 대기/이상 표시/회차 취소 아님·금액 일치, 대상 `targetId=cancellationId`). 시도 번호는 0~3이면 되고 행의 현재 `refund_attempt`와 달라도 된다(닫힌 시도가 늦게 처리된 경우). 굿즈는 대상이 사슬 끝 `merch_refund`이고 `orderId`·`amount`·사슬 첫 ID `cancellationId`가 맞으며 상태 `REJECTED`·`fail_reason`이 `RETRY_EXHAUSTED|PG_REJECTED`·`account_required_at` 빔, 사슬에 `CANCELLED`·진행 중 없음, 같은 항목을 만지는 다른 사슬 없음, 활성 `merch_refund_item` 자리 없음, 대상 항목 상태가 `READY` 또는 `CANCELLED`다. 시도 번호는 0~3이면 된다. 도메인 확인을 payment 원장 보정보다 먼저 불러 도메인이 맞지 않으면 원장을 건드리지 않는다.
- **payment-svc 원장 보정 실행** `POST /internal/v1/payment-tools/ledger-corrections` (본문 `{approvalId, domain, targetId, orderId, cancellationId, attempt, amount}`, 내부 토큰+`x-peaket-caller: ops-svc`).
  1. `HttpPaymentOpsApprovalVerifier`로 ops 승인 사실을 확인한다(§5.1). 404는 409 `payment-ops-approval-not-found`, 종류·상태·2인·요청자≠승인자·대상·금액·시도 불일치는 409 `payment-ops-approval-mismatch`, 확인기 장애 503.
  2. 같은 `approvalId`의 `payment_ops_correction` 행이 있으면 요청 필드가 저장 값과 같은지 보고 같으면 저장 결과를 그대로 200으로 돌려준다(다르면 409). 없으면 위 사전 확인을 결제사 원문까지 포함해 다시 한다. `eligible:false`면 409 `payment-ops-precheck-failed`(까닭 이름표).
  3. 결제 행 `FOR UPDATE` → 대상 `payment_cancel` 행 잠금 → 같은 조건 재확인(결제 상태, 행 상태 비-`CANCELED`, 금액, 같은 사슬 `CANCELED` 없음, 다른 진행 중 없음, `cancelled_amount + row.amount <= amount`, `cancelled_amount + row.amount <= pgCanceledTotal`, `cancelled_amount < pgCanceledTotal`) → `payment_ops_correction`(approval_id PK, domain, target_id, order_id, payment_id, cancellation_id, attempt, amount, pg, result, created_at, corrected_at, `UNIQUE (payment_id, cancellation_id, attempt)`) 넣기 → `payment_cancel`을 `CANCELED`·`fail_reason=null`·`canceled_at=now`로 → `payment.cancelled_amount = cancelled_amount + row.amount`, 상태는 누적액이 `amount` 이상이면 `CANCELED` 아니면 `PARTIAL_CANCELED`, `status_changed_at=now`. `#applyCancelRows`와 같은 트랜잭션·잠금 규칙을 쓴다. 새 `payment_event`·Outbox는 만들지 않는다(기존 취소 성공 반영과 같은 꼴).
  4. 트랜잭션 안에서 승인 ID 경합(유일 위반)은 기존 행을 읽어 같은 필드면 저장 결과, 다르면 409 `payment-ops-correction-conflict`; `(payment_id, cancellation_id, attempt)` 경합은 409 `payment-ops-already-recorded`. 저장 결과 `{outcome:'RECORDED', approvalId, paymentId, orderId, cancellationId, attempt, targetId, amount, paymentStatus, cancelledAmount, rowStatus:'CANCELED', recordedAt}`.
- **도메인 확인 실행**
  - purchase-svc `POST /internal/v1/refund-ops/cancellations/{cancellationId}/refund-confirmations` (본문 `{approvalId, requestedBy, approvedBy, orderId, amount, attempt}`). 주문 행 → `order_cancellation` 행 잠금 순서. 기존 `order_cancellation_refund_op`가 있으면 같은 kind(`REFUND_CONFIRM`)·대상·금액이면 저장 결과, 다르면 409. 행이 이미 `REFUNDED`이고 금액이 같으면 결과 `{outcome:'ALREADY_REFUNDED'}`로 op 행만 남기고 200(다른 경로가 먼저 끝낸 경합). 아니면 조건(`REFUND_PENDING`·`refund_failed_at` 있음·`refund_account_required_at`·`entry_recorded_at`·`event_cancellation_request_id` 빔·금액 일치)을 확인하고 `order_cancellation_refund_op(kind='REFUND_CONFIRM')`를 쓰며 `updateStatus`와 같은 한 트랜잭션에서 행을 `REFUNDED`로, `refund_failed_at`·`refund_failed_opened_at`·`next_refund_at`을 비우고, `approval_refund` 상태를 맞추고, 주문 T23·T24(`refundAmount` 포함)와 Outbox를 쓴다(재량 면제·이벤트 항목 등 기존 helper 규칙 유지). ticket-svc·payment-svc를 부르지 않는다. 결과 `{outcome:'REFUNDED', kind:'REFUND_CONFIRM', cancellationId, orderId, amount, attempt, orderStatus}`.
  - core-svc `POST /internal/v1/shop/refund-ops/merch-refunds/{refundId}/refund-confirmations` (본문 `{approvalId, requestedBy, approvedBy, orderId, cancellationId, amount, attempt}`). 주문 행 `FOR UPDATE` 잠금 안에서 기존 `merch_refund_op` 있으면 같은 kind(`REFUND_CONFIRM`)·대상·금액이면 저장 결과, 다르면 409. 대상이 사슬 끝이고 위 도메인 조건(`REJECTED`·`RETRY_EXHAUSTED|PG_REJECTED`·사슬/다른 사슬/활성 자리 조건·항목 `READY|CANCELLED`)을 만족해야 한다. 사슬 끝 `merch_refund`를 `CANCELLED`·`next_at=null`·`fail_reason=null`·`updated_at=now`로, 대상 항목을 `REFUNDED`·`refunded_amount=quantity*unit_amount`로(UNCLAIMED는 `CANCELLED` 항목만, 그 밖은 `READY|CANCELLED`를 `cancel_reason='USER_CANCEL'`로, 기존 `refundResult` 성공 갈래와 같은 규칙), `merch_refund_item`의 `resolved_at`을 채우고, `merch_refund_op(kind='REFUND_CONFIRM')`를 한 트랜잭션에 쓴다. payment-svc를 부르지 않는다. 결과 `{outcome:'REFUNDED', kind:'REFUND_CONFIRM', refundId, cancellationId, orderId, amount, attempt, itemIds}`. 다음 `MerchRefundRetry`·`MerchUnclaimed`은 `CANCELLED` 행을 집지 않는다.
- **도구 3 실행 차례와 실패** ops `PaymentOpsApprovals` 승인 실행은 도메인 사전 확인 → payment `ledger-corrections` → 도메인 확인 순서다. payment 보정이 끝났는데 도메인 확인이 실패하면 승인은 `FAILED`, `resultCode`는 도메인 실패 이름표, `result`에 payment 결과(`RECORDED`)와 실패 단계를 남긴다. 다시 승인하면 payment는 같은 `approvalId` 저장 결과를 돌려주어 원장을 두 번 더하지 않고 도메인 확인만 다시 부른다. 반대로 payment 보정 전 실패(사전 확인 불일치·payment 응답 거절)는 도메인을 건드리지 않는다.

#### 5.5 데이터·계약·정본·배포

- **마이그레이션(구현 단계, 계획 커밋 아님)**
  - ops `services/ops-svc/migrations/0070_payment_ops_tools.sql`: `approval_request_kind_check`를 기존 12종+두 새 종류로 다시 걸고 `payment_ops_action` 표·부분 유일 인덱스·`ops_app` 권한을 만든다.
  - payment `services/payment-svc/migrations/0044_payment_ops_correction.sql`(+ `migrations/meta/_journal.json`·`0044_snapshot.json`): `payment_ops_correction` 표·`payment_app` 권한·`UNIQUE (payment_id, cancellation_id, attempt)`. Drizzle schema(`modules/payment/adapters/db/schema.ts`)를 먼저 고치고 `corepack pnpm --filter @peaket/payment-svc db:generate --name payment_ops_correction`으로 생성물을 만든다.
  - purchase `services/purchase-svc/migrations/0051_refund_ops.sql`(+ meta journal/snapshot): `order_cancellation_refund_op`(approval_id PK, kind `REFUND_RESEND|REFUND_CONFIRM`, cancellation_id, order_id, amount, attempt, requested_by, approved_by, result jsonb, created_at)과 `purchase_app` 권한. Drizzle schema(`modules/refund/adapters/db/schema.ts`) 수정 뒤 `corepack pnpm --filter @peaket/purchase-svc db:generate --name refund_ops`.
  - core `services/core-svc/migrations/0085_merch_refund_ops.sql`(+ meta journal/snapshot): `merch_refund_op`(approval_id PK, kind `REFUND_RESEND|REFUND_CONFIRM`, refund_id, order_id, cancellation_id, amount, attempt, requested_by, approved_by, result jsonb, created_at)과 `core_app` 권한·RLS 정책(기존 `merch_refund` 표와 같은 꼴, `core_partner`·`core_ops` 권한 없음). Drizzle schema(`modules/shop/adapters/db/schema.ts`) 수정 뒤 `corepack pnpm --filter @peaket/core-svc db:generate --name merch_refund_ops`.
  - 마이그레이션은 모두 더하기만 하고 기존 행·표를 바꾸지 않는다. `tools/ci/migration-check.mjs check`와 `db/roles.sql` 검사를 통과해야 한다. 실제 PostgreSQL 적용·제약·동시성 시험은 Docker가 있는 환경의 남은 확인이다.
- **OpenAPI·계약 생성물(구현·계약 담당, 계획 커밋에서는 고치지 않음)**
  - `docs/api/openapi.yaml`에 태그 `ops` 경로 셋을 더한다: `GET /v1/ops/payment-tools/pg-lookups`(`operationId: getOpsPaymentToolPgLookup`, 쿼리 `orderId`·`paymentId` 선택, 200 `PaymentPgLookup`, `Cache-Control: no-store` 생성 metadata), `POST /v1/ops/payment-tools/refund-resends`(`createOpsPaymentRefundResend`, 본문 `PaymentRefundResendRequest`, 202 `ApprovalRequest`), `POST /v1/ops/payment-tools/ledger-corrections`(`createOpsPaymentLedgerCorrection`, 본문 `PaymentLedgerCorrectionRequest`, 202 `ApprovalRequest`). 셋 다 `x-peaket-roles: [operator, commander]`, ops 쿠키 보안, `Idempotency-Key` 머리(요청 둘), Problem 응답(400 `invalid-query|invalid-body|idempotency-key-invalid`, 403, 404 `not-found`, 409 `payment-ops-request-open`, 422 `payment-ops-precheck-failed|idempotency-key-reused`, 503 `dependency-unavailable`). `ApprovalRequest.kind` 열거에 새 두 종류, `ApprovalRequest.paymentOps`(nullable object)와 `PaymentPgLookup`·`PaymentPgLookupPayment`·`PaymentPgCancelRow`·`PaymentPgCancelSummary`·`PaymentRefundResendRequest`·`PaymentLedgerCorrectionRequest`·`PaymentOpsDetails`·`PaymentOpsPrecheck`·`PaymentOpsResult` 스키마를 더한다. 일반 생성 `ApprovalRequestInput.kind`(그리고 `/v1/ops/approval-requests` 요청 스키마 enum)는 기존 12종 그대로 둔다.
  - `deploy/gateways/routes/gw-ops.yaml`의 ops-api 규칙에 `/v1/ops/payment-tools` PathPrefix를 더하고 `node tools/ci/gateway-routes.mjs --write`로 `deploy/gateways/gw-ops.routes.yaml`을 다시 만든다(인증 종류는 ops 토큰). 그 밖의 게이트웨이·메시 `port-allow.yaml`은 바꾸지 않는다(기존 쌍이 이미 허용).
  - `corepack pnpm --filter @peaket/contracts gen`과 `corepack pnpm --filter @peaket/api-client gen`을 실행해 생성물을 함께 커밋한다(생성 파일은 생성기로만 고친다). `corepack pnpm --filter @peaket/contracts gen:check`, `corepack pnpm --filter @peaket/api-client test`로 맞춘다.
  - 내부 HTTP 경로(공개 openapi 아님): payment-svc `GET /internal/v1/payment-tools/pg-lookups`, `POST /internal/v1/payment-tools/refund-resend-checks`, `POST /internal/v1/payment-tools/ledger-correction-checks`, `POST /internal/v1/payment-tools/ledger-corrections`; purchase-svc `POST /internal/v1/refund-ops/cancellations/{cancellationId}/refund-checks|refund-resends|refund-confirmations`; core-svc `POST /internal/v1/shop/refund-ops/merch-refunds/{refundId}/refund-checks|refund-resends|refund-confirmations`; ops-svc `GET /internal/v1/payment-ops-actions/{approvalId}`. 모두 내부 토큰 가드, ops-svc가 부르는 경로는 `x-peaket-caller: ops-svc`, `no-store` 응답 원칙.
- **정본·ADR(계획 커밋 포함)**
  - 새 ADR `docs/adr/0477-payment-ops-tools-two-person-approval.md`(이 계획에서 쓴다): 공용 승인·도구 셋·실행 차례·안전 경계·대안.
  - `docs/features/payment.md`: §4.1에 운영 결제 도구 셋과 공용 승인 규칙, §6에 가상계좌 경계, §8에 원장 정리와 대사·P7·P8 관계, §10에 새 표·도구 API·SCR-046 패널, §11에 `P-T80` 행.
  - `docs/features/transfer-refund.md`: §3.2 승인 종류 표에 두 종류, §7.2에 운영 도구 승인 수명주기(만료·철회 없음, 재승인 규칙), §7.3 권한, §8 감사 행, §11 `R-T55` 행, §13 운영 확인 행.
  - `docs/runbooks/RB-19.md`: 결제사 원문 조회 도구 사용과 확인 불가 처리, 환불 재전송 도구 절차(티켓·굿즈), 원장 정리 도구 절차와 쓸 수 없을 때 에스컬레이션, 도구 절차 개요.
  - `docs/architecture.md`: §3.2 REST 행에 새 내부 HTTP 경로와 이미 허용된 쌍임을 보충, §8.3 공통 보안 표에 운영 결제 도구 행(2인 승인·재인증·감사·멱등·결과·가림·닫힌 열람).
  - `docs/security/authz-matrix.md`: §5.5에 운영 결제 도구 역할 규칙 각주, §6 재인증·2인 승인 묶음 표에 행, §8 남는 위험에 원문 키 목록 의존·가림 한계.
  - `docs/security/asvs/payment.md`: V2.2.1·2.3.3·2.3.4, V8.2.1·8.2.3, V14.2.2·14.3.3, V15.3.1, V16.2.5·16.3.3 행의 구현 위치에 도구 통제와 P-T80·R-T55를 더하고 문서 상태 줄에 2026-12-18 D18-2 검토를 적는다.
  - `docs/security/asvs/transfer-refund.md`: 2.3.3·2.3.4, 8.2.1·8.2.3, 14.2.2·14.3.3, 16.2.5·16.3.3 행의 구현 위치에 같은 도구 통제를 보충한다(P-T80·R-T55).
  - `docs/data.md`: `approval_request.kind` 설명에 새 두 종류, 새 표 네 개(`payment_ops_action`·`payment_ops_correction`·`order_cancellation_refund_op`·`merch_refund_op`)의 칸·제약·인덱스·권한·보존(원문·개인정보 없음), `payment_cancel`·`merch_refund` 설명에 도구가 쓰는 상태 전이 보충.
  - `docs/api/guidelines.md` §8.1에 내부 HTTP 실패·무게 세 줄(ops↔payment 결제 도구, ops→purchase/core 환불 도구, payment→ops 결제 도구 승인 사실; 한도 15초·10초·3초 [가정], 503·409 닫힘, 원문 비저장).
  - `docs/adr/0285-mesh-port-allow-source-generated-policies.md` 결정 9 내부 HTTP 표의 기존 네 쌍에 새 경로를 보충한다(새 쌍·원천 변경 없음).
- **운영 배포 값(구현 단계)**
  - `deploy/workloads/ops-svc/values.yaml`의 `service.env`에 `PEAKET_PAYMENT_HTTP_URL: http://payment-svc:8080`을 더한다(새 `PaymentToolsClient`가 쓴다; 기존 지급·정산 HTTP 클라이언트도 같은 이름을 쓴다). `deploy/workloads/payment-svc/values.yaml`의 `service.env`에 `PEAKET_OPS_HTTP_URL: http://ops-svc:8080`을 더한다(새 승인 사실 확인기가 쓰며, relay에는 필요 없어 최상위 env에 두지 않는다). `PEAKET_INTERNAL_TOKEN`은 기존 Secret(`ops-svc-secrets`·`payment-svc-secrets`)에서 온다.
  - `deploy/envs/prod`는 저장소에 아직 값 파일이 없다. 출시 때 운영 격리 값 파일이 `service.env`를 덮어쓰면 두 URL을 함께 넣어야 한다는 것을 ADR-0477 결과와 RB-19/배포 확인에 남긴다. 이 묶음은 저장소에 없는 운영 값 파일을 만들지 않는다.

#### 5.6 손대지 않는 것

- `PaymentGatewayPort.query`·`confirm`·`cancel`·`listTransactions`·`parseWebhook`의 기존 계약과 동작, `CancelConfirmedPayment`·`DrizzleConfirmJobs.#applyCancelRows`의 기존 취소·재시도 규칙, `PaymentReconciliation`·불변식 검사기·일일 대사 실행기.
- `RefundAfterEntry`·`cancellation-refund-retry`·`MerchRefundRetry`·`MerchUnclaimed`의 간격·대상 선택·멱등키 규칙. 도구는 행 상태만 되살리거나 확인할 뿐 루프에 새 분기를 넣지 않는다.
- 정산서 수기 조정 승인(`SettlementAdjustmentApprovals`·`SettlementAdjustmentForm`·`SettlementAdjustmentCard`), 일반 승인 수명주기·계약 승인·지급 승인·부정 예매 승인. `ApprovalRouter`의 기존 분기 순서를 깨지 않게 결제 도구 분기를 더한다.
- 기존 권한 값·`x-peaket-roles` 값 목록·`docs/api/guidelines.md` §10의 URI 규칙·메시 `deploy/platform/mesh/port-allow.yaml`(기존 쌍)·게이트웨이의 다른 라우트·정책.
- `docs/lanes/`·생성 장부(`docs/review/ledger/`)·`docs/PROGRESS.md`·`docs/BUILD_ORDER.md`는 계획 커밋에서 건드리지 않는다. 기록 담당이 시험·구현 뒤 장부를 맞춘다.

### 6. 손댈 파일

| 파일 | 고침 | 역할 |
| --- | --- | --- |
| `docs/review/plans/FEAT-payment-ops-tools-2026-12-18.md` | 이 계획(§1~§8, 실패 확인·시험 결과·리뷰·담당 표 자리) | plan |
| `docs/adr/0477-payment-ops-tools-two-person-approval.md` | 새 ADR(공용 승인·도구 셋·실행 차례·안전 경계) | plan |
| `docs/features/payment.md` | §4.1 도구 규칙, §6 가상계좌 경계, §8 원장 정리, §10 표·API·UI, §11 P-T80 | plan |
| `docs/features/transfer-refund.md` | §3.2 승인 종류, §7.2 수명주기, §7.3 권한, §8 감사, §11 R-T55, §13 운영 확인 | plan |
| `docs/runbooks/RB-19.md` | 도구 셋 절차와 에스컬레이션(기존 '도구 없음' 문장 대체) | plan |
| `docs/architecture.md` | §3.2 내부 HTTP 경로 보충, §8.3 운영 결제 도구 보안 행 | plan |
| `docs/security/authz-matrix.md` | §5.5 각주, §6 2인 승인 행, §8 남는 위험 | plan |
| `docs/security/asvs/payment.md` | V2·V8·V14·V15·V16 관련 행 구현 위치, 상태 줄 | plan |
| `docs/security/asvs/transfer-refund.md` | V2.3.3·2.3.4, V8.2.1·8.2.3, V14.2.2·14.3.3, V16.2.5·16.3.3 관련 행 구현 위치 보충 | plan |
| `docs/data.md` | `approval_request.kind`, 새 표 네 개 설명, `payment_cancel`·`merch_refund` 보충 | plan |
| `docs/api/guidelines.md` | §8.1 내부 HTTP 실패·무게 행 셋 | plan |
| `docs/adr/0285-mesh-port-allow-source-generated-policies.md` | 결정 9 기존 네 쌍에 새 경로 보충 | plan |
| `docs/api/openapi.yaml` | 새 ops 작업 셋·스키마·`ApprovalRequest.kind`/`paymentOps`(일반 `ApprovalRequestInput` 불변) | impl |
| `packages/contracts/src/gen/**`, `packages/api-client/src/gen/**` | `gen`으로 다시 만든 계약·클라이언트(손 편집 금지) | impl |
| `deploy/gateways/routes/gw-ops.yaml`, `deploy/gateways/gw-ops.routes.yaml` | PathPrefix `/v1/ops/payment-tools` 원천과 `gateway-routes.mjs --write` 생성물 | impl |
| `services/ops-svc/migrations/0070_payment_ops_tools.sql`, `services/ops-svc/src/modules/approvals/domain/{approval.ts,ports.ts,payment-ops.ts(새)}`, `application/payment-ops-approvals.ts`(새), `application/approval-router.ts`, `adapters/{memory-store.ts,db/drizzle-store.ts,db/schema.ts,http-payment-tools.ts(새)}`, `inbound/{approvals.controller.ts,payment-tools.controller.ts(새),internal-approvals.controller.ts 또는 internal-payment-ops.controller.ts(새)}`, `approvals.module.ts`, `index.ts`, `src/main.ts` | `PaymentOpsApprovals`·저장소·HTTP 클라이언트·라우터/컨트롤러 배선, `PEAKET_PAYMENT_HTTP_URL`·`PEAKET_INTERNAL_TOKEN` 조립 | impl |
| `services/payment-svc/src/modules/payment/domain/{payment-gateway.ts,payment-tool.ts(새),ports.ts}`, `adapters/pg/{pg-reply.ts,toss-shaped.ts,portone-gateway.ts,simulator-gateway.ts}`, `application/payment-tools.ts`(새), `application/payment-ops-approval-verifier.ts`(또는 `adapters/http-payment-ops-approval-verifier.ts` 새), `adapters/db/{schema.ts,drizzle-confirm-jobs.ts}`, `inbound/internal-payment-tools.controller.ts`(새), `payment.module.ts`/`server.ts`, `src/start.ts` | `rawQuery`·가림·사전 확인 셋·원장 보정·approval verifier·내부 경로 | impl |
| `services/payment-svc/migrations/0044_payment_ops_correction.sql`(+ `migrations/meta/_journal.json`, `0044_snapshot.json`), `services/payment-svc/src/modules/payment/adapters/db/schema.ts` | `payment_ops_correction` 표·Drizzle schema·생성 meta | impl |
| `services/purchase-svc/src/modules/refund/domain/{refund-ops.ts(새),ports.ts}`, `application/refund-ops.ts`(새), `adapters/{memory-refund-ops.ts(새),db/drizzle-cancellation.ts,db/schema.ts}`, `inbound/internal-refund-ops.controller.ts`(새), `refund.module.ts`, `src/start.ts`/`src/app.module.ts` | 도메인 확인·재장전·확인 실행·저장소·내부 경로 배선 | impl |
| `services/purchase-svc/migrations/0051_refund_ops.sql`(+ meta journal/snapshot), `services/purchase-svc/src/modules/refund/adapters/db/schema.ts` | `order_cancellation_refund_op` 표·Drizzle schema·meta | impl |
| `services/core-svc/src/modules/shop/domain/{merch-refund-ops.ts(새),merch-ports.ts,merch-order.ts}`, `application/shop-refund-ops.ts`(새), `adapters/{memory-merch-orders.ts,db/drizzle-merch-orders.ts,db/schema.ts}`, `inbound/internal-merch-refund-ops.controller.ts`(새), `shop.module.ts`, `src/main.ts`/`src/app.module.ts` | 굿즈 확인·재장전·확인 실행·저장소·내부 경로 배선 | impl |
| `services/core-svc/migrations/0085_merch_refund_ops.sql`(+ meta journal/snapshot), `services/core-svc/src/modules/shop/adapters/db/schema.ts` | `merch_refund_op` 표·Drizzle schema·meta | impl |
| `deploy/workloads/ops-svc/values.yaml`, `deploy/workloads/payment-svc/values.yaml` | `PEAKET_PAYMENT_HTTP_URL`·`PEAKET_OPS_HTTP_URL` service.env | impl |
| `apps/console-host/src/pages/cs-approvals/model/{payment-tools.ts(새),live.ts}`, `ui/{PaymentToolsPanel.tsx(새),PaymentOpsCard.tsx(새),ConnectedPage.tsx,cards.tsx}` | 도구 패널·승인 카드·재인증·모델 파싱 | impl |
| `services/payment-svc/test/{payment-tools-raw-lookup.test.ts,payment-tools.test.ts}`(새) | P-T80 ①·②·⑦·⑩·⑪·⑯ 중 payment 몫 | test |
| `services/ops-svc/test/payment-tools.test.ts`(새) | P-T80 ③~⑥·⑭·⑮ | test |
| `services/purchase-svc/test/refund-ops.test.ts`(새) | P-T80 ⑧·⑫ | test |
| `services/core-svc/test/merch-refund-ops.test.ts`(새) | P-T80 ⑨·⑬ | test |
| `apps/console-host/src/pages/cs-approvals/model/payment-tools.test.mjs`(새), `ui/payment-tools-wiring.test.mjs`(새) | R-T55 ①~⑤ | test |

### 7. 시험 목록

새 시험은 모두 Docker 없이 도는 단위·메모리·HTTP 대역 시험으로 쓴다. 실제 PostgreSQL 통합 시험은 새로 만들지 않고 §7.3의 남은 확인으로 둔다. 새 시험 이름은 `P-T80 ① …`~`P-T80 ⑯ …`, `R-T55 ① …`~`R-T55 ⑤ …` 꼴로 시작해 장부가 feature 표의 세부 번호와 맞추게 한다. 기준 트리에서는 새 파일·새 모듈·새 타입이 없어 시험 파일 로딩 또는 모듈 없음으로 실패해야 한다.

#### 7.1 P-T80 — 결제 도구(백엔드·서비스)

| 이름 | 파일 | 단언 | 정본 | 기준 트리(구현 전) |
| --- | --- | --- | --- | --- |
| `P-T80 ① 결제사 원문 조회 어댑터는 200 JSON만 보존하고 취소 요약·없음·실패를 가른다` | `services/payment-svc/test/payment-tools-raw-lookup.test.ts` | 토스 모양·시뮬레이터·포트원 어댑터에 fetch 대역·fakeClock. 200 JSON이면 `outcome='FOUND'`, `raw`가 응답 객체와 같고 `totalAmount`·`balanceAmount`·`statusNormalized`를 읽는다. 토스 `cancels`에 `DONE` 금액 둘과 비-`DONE` 하나가 섞이면 `successfulAmounts` 둘·`pending=true`; `DONE`·`totalAmount===balanceAmount`·`cancels` 없음은 `known=true`·`pending=false`; 포트원 `SUCCEEDED`/`REQUESTED`/`FAILED`도 같은 규칙이고 없으면 `PAID`·`cancelled=0`만 known이다. 정해진 코드 404는 `NOT_FOUND`, 다른 404·500·429·연결 실패·시간 초과·JSON 아님·다른 결제 참조 응답은 `UNAVAILABLE`이고 raw가 없다. `timeoutMs:10000`이 어댑터 한도 안에서 전달된다 | payment §4.1, ADR-0477 결정 2 | 실패(파일·`rawQuery` 없음) |
| `P-T80 ② 원문은 민감 키를 재귀적으로 가리고 32KiB를 넘으면 원문을 뺀다` | `services/payment-svc/test/payment-tools.test.ts` | 가림 함수·조회 유스케이스에 중첩 객체·배열을 넣는다. 대소문자·부분 일치 키 `customerKey`·`buyer`·`purchaser`·`card`·`email`·`phone`·`mobile`·`accountNumber`·`accountNo`·`refundAccount`·`refundReceiveAccount`·`holderName`·`remitteeName`·`ownerName`·`secret`·`paymentToken`·`password` 값이 모두 `"[REDACTED]"`이고 `orderId`·`paymentKey`·`status`·`totalAmount`·`cancels[].cancelAmount`는 남는다. 가린 JSON이 32,768바이트를 넘으면 `lookup.raw`가 없고 `rawTruncated=true`, 32,768바이트 이하면 `raw`가 있고 `rawTruncated=false`다. 200이 아닌 비JSON 응답은 원문 글 자체가 응답에 없다. 정규화 결제·취소 행·취소 요약은 그대로 돌려준다 | payment §4.1, ADR-0477 결정 2·7 | 실패(파일 없음) |
| `P-T80 ③ 운영 콘솔 원문 조회는 역할을 제한하고 열람을 감사하며 감사 실패 시 닫힌다` | `services/ops-svc/test/payment-tools.test.ts` | ops HTTP 대역(payment 내부 조회 fake). operator·commander는 200 `PaymentPgLookup`과 `Cache-Control: no-store`; `cs_agent`·`cs_lead`·`viewer`는 403과 payment 호출 0. 감사 체인에 `PAYMENT_TOOL_LOOKUP_VIEWED` 한 줄(actorId·actorRole·paymentId/orderId·outcome·rawPresent·rawTruncated만, 원문 문자열·전화/메일/계좌/카드 없음)이 남는다. 감사 append가 던지면 503 `dependency-unavailable`이고 응답 본문에 원문·요약이 없다. payment가 `CIRCUIT_OPEN`·`UNAVAILABLE`·`NOT_FOUND`를 주면 그 outcome을 그대로 싣는다. 쿼리 두 개/없음·UUID 아님은 400 `invalid-query`이고 payment 호출 0 | payment §4.1, ADR-0477 결정 2·7 | 실패(파일 없음) |
| `P-T80 ④ 도구 요청은 멱등 키·열린 요청 중복·사전 확인·역할 규칙으로 승인 업무를 만든다` | `services/ops-svc/test/payment-tools.test.ts` | operator·commander가 `POST /v1/ops/payment-tools/refund-resends`·`/ledger-corrections`에 `Idempotency-Key`와 본문을 보낸다. 같은 계정·키·같은 본문 두 번은 같은 `approvalId`(UUIDv8)와 같은 202 보기를 돌려주고 행은 하나다. 같은 키·reason/금액/대상 중 하나를 바꾸면 422 `idempotency-key-reused`. 키 없음·빈 키는 400 `idempotency-key-invalid`. 다른 키로 같은 취소 행에 두 번째 요청하면 409 `payment-ops-request-open`. payment 또는 도메인 `eligible:false`면 422 `payment-ops-precheck-failed`이고 승인 업무·action 행이 없다. cs/viewer는 403, 일반 `POST /v1/ops/approval-requests`에 새 종류를 보내면 422 `approval-kind-not-allowed`다. 새 승인 보기는 `requiredApprovals=2`, `dueAt=null`, `status='PENDING_APPROVAL'`, `paymentOps.action/domain/targetId/orderId/cancellationId/attempt/amount/pg/precheck`를 싣는다 | payment §4.1, transfer-refund §3.2·§7.2, ADR-0477 결정 1 | 실패(파일 없음) |
| `P-T80 ⑤ 승인은 요청자 아닌 commander가 패스키 재인증으로만 하고 반려·철회는 제한된다` | `services/ops-svc/test/payment-tools.test.ts` | 요청자·다른 operator·`cs_lead` 승인은 403(`approval-self-not-allowed`/`approval-role-required`), commander라도 재인증 토큰 없음·틀림·세션 불일치·다른 계정은 403 `reauth-required`, 확인기 장애는 503 `reauth-unavailable`이며 행·투표·실행 호출이 없다. 패스키 포함 유효 토큰이면 vote 1·approval `EXECUTING`·action `EXECUTING`·감사 `PAYMENT_OPS_EXECUTING`이 함께 저장되고 실행기가 불린다. 반려는 commander·요청자 아님·`PENDING_APPROVAL`에서만 사유(빈 글 거절)와 함께 200 `REJECTED`·감사 `PAYMENT_OPS_REJECTED`; `EXECUTING`·`FAILED`·`DONE` 반려는 409. 철회 경로는 404다. `requestedBy`/commander 밖에는 목록에 안 보이고 상세는 404다 | transfer-refund §7.2, authz-matrix §6, ADR-0477 결정 1 | 실패(파일 없음) |
| `P-T80 ⑥ 승인 실행 결과·재승인은 같은 승인 ID로 멱등이고 실패 이름표만 남긴다` | `services/ops-svc/test/payment-tools.test.ts` | 실행 success면 `DONE`·`executedAt`·`result`·감사 `PAYMENT_OPS_APPROVED`, `approve` 응답 보기에 결과가 실린다. 실행 실패(도메인 409·payment 4xx·연결 시간 초과)면 `FAILED`·`closeReason=resultCode`(안전한 이름표)·`result.outcome='FAILED'`·감사 `PAYMENT_OPS_FAILED`이고 응답 보기로 결과를 읽는다. `FAILED`를 다른 commander가 재인증해 다시 승인하면 새 vote 0·같은 승인 ID로 실행기 재호출, 성공하면 `DONE`; `EXECUTING` 재진입도 새 vote 없이 실행만 다시 부른다. `DONE` 재승인은 409 `approval-not-pending`. 실행기가 두 번 불려도 결과·원장·도메인은 한 번만 바뀐다(서비스 fake의 멱등 응답). 감사에 사유 글·원문·계좌·전화·메일·카드가 0건이다 | transfer-refund §7.2, ADR-0477 결정 1·5·7 | 실패(파일 없음) |
| `P-T80 ⑦ 환불 재전송 payment 사전 확인은 안전한 REQUESTED 행만 통과시킨다` | `services/payment-svc/test/payment-tools.test.ts` | 메모리 결제·취소 저장 fake와 게이트웨이 fake. 유효 조건(결제 `APPROVED`/`PARTIAL_CANCELED`·비가상계좌·`payment_cancel` `REQUESTED`·24시간 정각·같은 사슬 다른 시도/`CANCELED` 없음·다른 진행 중 없음·기대 잔액 일치·결제사 `FOUND`·known·pending 거짓·성공 합=원장·잔액 일치·참조 일치)은 `eligible:true`와 정규화 사실을 준다. 24시간−1ms, 상태 `FAILED`/`CANCEL_PENDING`/`CANCELED`, 금액 불일치, 결제 상태 `FAILED`/`UNKNOWN`/`CANCELED`, 가상계좌 입금, 같은 사슬 다른 시도/`CANCELED`, 다른 진행 중, 기대 잔액 불일치, 결제사 `NOT_FOUND`/`CIRCUIT_OPEN`/`UNAVAILABLE`/known 거짓/pending 참/성공 합 불일치/잔액 불일치/참조 불일치는 각각 `eligible:false`와 안전한 코드다 | payment §4.1, ADR-0477 결정 3 | 실패(파일 없음) |
| `P-T80 ⑧ 티켓 환불 재전송은 같은 시도로 깨우고 기존 실행기가 같은 키로 보내게 한다` | `services/purchase-svc/test/refund-ops.test.ts` | purchase HTTP 내부 경로 + `RefundOpsStore` 메모리 fake. 유효 `REFUND_PENDING`·`refund_failed_at` 있음·비회차/비이상/비계좌 대기 행에 `refund-resends` 하면 op 행 `REFUND_RESEND`가 생기고 `refund_failed_at`·`refund_failed_opened_at`·`refund_account_required_at`이 비고 `refund_attempts=0`·`next_refund_at=now`·`refund_attempt` 유지다. 도구 실행 안에서 payment 호출 0. 이어 실제 `RefundAfterEntry.run` 틱이 그 행을 집어 같은 `cancellationId`·같은 `refundAttempt`·같은 금액으로 payment fake를 부르고 `CANCELLED`면 `REFUNDED`로 끝난다. 같은 `approvalId` 두 번은 저장 결과를 돌려주고 상태·요청 수가 늘지 않는다. 회차 취소 행·이상 표시·계좌 대기·시도 불일치·금액 불일치는 `eligible:false`, 확인·실행 경로 409다. 내부 토큰·`x-peaket-caller` 불일치는 401/403이고 쓰기 0이다 | payment §4.1, transfer-refund §3.1, ADR-0477 결정 3 | 실패(파일 없음) |
| `P-T80 ⑨ 굿즈 환불 재전송은 사슬 끝을 되살리고 두 재시도 루프가 같은 첫 ID·시도로 보내게 한다` | `services/core-svc/test/merch-refund-ops.test.ts` | core HTTP 내부 경로 + `MemoryShopOrderStore` fake. `USER_CANCEL`·`RETRY_EXHAUSTED` 사슬 끝과 `UNCLAIMED`·`PG_REJECTED`(결제사 조건은 payment fake가 이미 통과) 대상에 `refund-resends` 하면 `merch_refund`가 `REQUESTED`·`attempts=0`·`fail_reason=null`·`next_at=now`·`account_required_at=null`이고 `merch_refund_item.resolved_at=null` 자리를 다시 잡는다. 이어 `MerchRefundRetry.tick`(USER_CANCEL)·`MerchUnclaimed.retry`(UNCLAIMED)가 사슬 첫 ID·깊이 시도 번호·금액으로 payment fake를 한 번 부른다. 같은 `approvalId` 두 번은 저장 결과이고 변화 0. 같은 항목의 다른 사슬·활성 자리, 사슬의 `CANCELLED`/진행 중, `account_required_at` 있음, 사슬 끝 아님, 시도·금액·첫 ID·주문 불일치는 `eligible:false`/409이고 payment 호출 0이다 | payment §4.1, transfer-refund §7.2, ADR-0477 결정 3 | 실패(파일 없음) |
| `P-T80 ⑩ 원장 정리 payment 사전 확인은 결제사 확인 금액과 행 금액의 차이 안에서만 통과한다` | `services/payment-svc/test/payment-tools.test.ts` | 메모리 저장 fake·게이트웨이 fake. 대상 행 `REQUESTED`/`CANCEL_PENDING`/`FAILED`(닫힌 시도 포함)와 비-`CANCELED` 결제, 결제사 성공 합 > 원장, `원장+행 금액 <= 결제사 합`, `행 금액 <= 결제 금액−원장`, `잔액 = 결제 금액−합`, 참조 일치·known·pending 거짓이면 `eligible:true`(가상계좌 입금도 통과). 원장=결제사 합(`LEDGER_ALREADY_MATCHES`), 결제사 합<원장, `원장+행 금액>결제사 합`, `행 금액>남은 금액`, 행 `CANCELED`, 같은 사슬 `CANCELED`, 다른 진행 중, 금액 불일치, 결제 상태 `CANCELED`/`FAILED`, 결제사 pending·known 거짓·잔액 불일치·참조 불일치·`CIRCUIT_OPEN`/`UNAVAILABLE`/`NOT_FOUND`는 각각 거절 코드다. 같은 결제에 행 둘이면 명시한 시도 번호의 행만 고른다 | payment §4.1·§8, ADR-0477 결정 4 | 실패(파일 없음) |
| `P-T80 ⑪ payment 원장 보정은 ops 승인 사실을 대조하고 한 번만 원장을 고친다` | `services/payment-svc/test/payment-tools.test.ts` | ops 승인 사실 fetch fake(3초 한도·no-store)와 메모리 저장 fake. `kind=PAYMENT_LEDGER_CORRECTION`·`action=RECORD_PG_REFUND`·`status=EXECUTING`·`requiredApprovals=2`·요청자 아닌 commander 1명·대상·주문·취소 ID·시도·금액 일치일 때만 실행한다. 404→409, 상태/종류/대상/금액/2인 불일치→409, 확인기 503·모양 위반→503이고 저장 변화 0. 성공하면 대상 행 `CANCELED`·`fail_reason=null`·`canceled_at` 있고 `payment.cancelled_amount`가 한 번 늘고 상태가 `PARTIAL_CANCELED` 또는 `CANCELED`이며 `payment_ops_correction` 행이 생긴다. 같은 `approvalId` 재호출은 저장 결과를 돌려주고 누적액·행 수가 그대로다. 같은 승인 ID 다른 금액은 409, 다른 승인 ID로 이미 `CANCELED`인 행을 또 하거나 중복 차감이면 409다. 결제사를 새로 부르지 않는다(게이트웨이 원문 조회만) | payment §4.1·§8, ADR-0477 결정 4·5 | 실패(파일 없음) |
| `P-T80 ⑫ 티켓 원장 확인은 한 트랜잭션에서 행·주문·승인 환급·Outbox를 맞춘다` | `services/purchase-svc/test/refund-ops.test.ts` | 메모리 `RefundOpsStore`/HTTP. 유효 `REFUND_PENDING`·`refund_failed_at` 있음·비회차/비이상/비계좌 대기 행에 `refund-confirmations` 하면 `order_cancellation_refund_op(kind='REFUND_CONFIRM')`가 생기고 행 `REFUNDED`·실패 표시 비움·`approval_refund` 상태 맞춤·주문이 부분 취소면 `PARTIALLY_REFUNDED`(T23·T25), 전체면 `REFUNDED`(T23·T24)와 `refundAmount` 있는 Outbox, `event_refund_item` 규칙이 한 트랜잭션 결과와 같다. payment/ticket 호출 0. 같은 `approvalId` 두 번은 저장 결과이고 쓰기 0, 다른 kind/금액은 409, 이미 `REFUNDED` 같은 금액은 `ALREADY_REFUNDED`로 op만 남긴다. 상태·금액·회차/이상/계좌 대기 조건 불일치는 `eligible:false`/409다 | payment §4.1·§8, transfer-refund §3.1, ADR-0477 결정 4 | 실패(파일 없음) |
| `P-T80 ⑬ 굿즈 원장 확인은 사슬 끝과 항목을 환급 완료로 닫고 다시 집히지 않게 한다` | `services/core-svc/test/merch-refund-ops.test.ts` | 메모리 `MemoryShopOrderStore`/HTTP. `UNCLAIMED`와 `USER_CANCEL`/`RETURN`의 `REJECTED`(`RETRY_EXHAUSTED`/`PG_REJECTED`) 사슬 끝에 `refund-confirmations` 하면 `merch_refund`가 `CANCELLED`·`fail_reason=null`·`next_at=null`, 항목이 `REFUNDED`·`refunded_amount=quantity*unit_amount`, `merch_refund_item.resolved_at` 채움, `merch_refund_op(kind='REFUND_CONFIRM')` 저장, payment 호출 0. 이어 두 재시도 루프가 그 행을 집지 않는다. 같은 `approvalId` 두 번은 저장 결과이고 쓰기 0, 다른 kind/금액 409. 사슬 끝 아님·다른 사슬·활성 자리·사슬 `CANCELLED`/진행 중/모름·항목 상태·금액·첫 ID 불일치는 `eligible:false`/409다 | payment §4.1·§8, ADR-0477 결정 4 | 실패(파일 없음) |
| `P-T80 ⑭ 도구 승인 실행은 정해진 차례로 사전 확인하고 구간마다 멱등이다` | `services/ops-svc/test/payment-tools.test.ts` | ops 메모리 저장·HTTP fake. 요청 때 payment·도메인 checks를 부르고 승인 실행 때 다시 부른다. 도구 2 성공은 payment check 재실행→도메인 check 재실행→도메인 `refund-resends` 1회, payment `ledger-corrections`·결제사 직접 호출 0이다. 도구 3은 도메인 check→payment `ledger-corrections`→도메인 `refund-confirmations` 차례로 불린다. 성공 결과 `DONE`과 `paymentOps.result`에 두 서비스의 정규화 결과가 실린다. 같은 보기로 다시 승인하면 `DONE` 거절 409다 | payment §4.1, ADR-0477 결정 3·4 | 실패(파일 없음) |
| `P-T80 ⑮ 원장 정리 실행 실패는 앞 단계를 건드리지 않고 재승인으로 저장 결과를 재사용한다` | `services/ops-svc/test/payment-tools.test.ts` | ⑴ 도메인 check `eligible:false`면 payment `ledger-corrections` 0회·approval `FAILED`·도메인 쓰기 0. ⑵ payment 보정이 409면 도메인 `refund-confirmations` 0회·`FAILED`. ⑶ payment 보정은 성공했는데 도메인 확인이 실패하면 approval `FAILED`·`result`에 payment `RECORDED` 포함, 원장은 한 번만 바뀌었다. 다시 commander가 재인증 승인하면 payment를 다시 불러 저장된 `RECORDED`를 받고 도메인 확인만 다시 해 `DONE`·원장 추가 0·도메인 한 번 반영. 감사 `PAYMENT_OPS_FAILED` 뒤 `PAYMENT_OPS_APPROVED` 차례가 남는다 | payment §4.1·§8, ADR-0477 결정 4·5 | 실패(파일 없음) |
| `P-T80 ⑯ 승인 사전 확인·결과·감사·로그에는 결제사 원문과 개인정보가 남지 않는다` | `services/ops-svc/test/payment-tools.test.ts`, `services/payment-svc/test/payment-tools.test.ts` | 결제사 원문에 카드·전화·메일·계좌·비밀 값을 넣은 응답으로 요청→승인→실행→실패를 돌린다. `paymentOps.precheck`·`paymentOps.result`·`payment_ops_action` 행·감사 체인 모든 줄·payment/ops 정규 로그 문자열에 그 값과 `"raw"` 원문 본문이 0건이고 대상 ID·금액·안전한 코드만 있다. 승인 상세의 `reasonText`에는 요청 사유가 있지만 감사 payload에는 `reasonLength`만 있고 글은 없다. `requestedBy`·commander만 상세를 보고 다른 operator·`cs_*`·viewer는 404/403이다 | ADR-0477 결정 1·2·7, authz-matrix §6 | 실패(파일 없음) |
| 회귀: 기존 결제 취소·환불·정산 승인 시험 | `services/payment-svc/test/{cancel-confirmed-payment-attempt.test.ts,settlement-adjustment.test.ts,settlement-approval-verification.test.ts}`, `services/ops-svc/test/{settlement-adjustment-approval.test.ts,approval-visibility.test.ts}`, `services/core-svc/test/{merch-refund-retry.test.ts,merch-prior-refund.test.ts}`, `services/purchase-svc/test/{refund-account-not-sent.test.ts,approval-refund-order.test.ts}` | 기존 시험 이름·단언을 바꾸지 않고 모두 통과한다. `P-T76`·`P-T79`·`P-T64`·`P-T32`의 기존 규칙과 정산서 수기 조정 승인·가시성이 그대로다 | payment §11, transfer-refund §11, ADR-0477 | 통과(기준 트리, 회귀) |

#### 7.2 R-T55 — 운영 콘솔과 생성 클라이언트

| 이름 | 파일 | 단언 | 정본 | 기준 트리(구현 전) |
| --- | --- | --- | --- | --- |
| `R-T55 ① 결제 도구 모델은 응답·입력·멱등 키·오류·승인 동작을 안전하게 해석한다` | `apps/console-host/src/pages/cs-approvals/model/payment-tools.test.mjs` | `payment-tools.ts`가 조회 응답에서 `payment`·`cancellations`·`lookup.outcome/raw/rawTruncated/cancelSummary`만 남기고 모르는 칸·원문 밖 개인정보 칸을 버린다. 요청 초안의 domain enum, UUID, 시도 0~3, 양의 정수 금액, 1~2000자 사유를 검사하고 틀린 칸 이름을 돌려준다. 같은 초안이면 `submissionKeyOf`가 같은 키, 초안이 바뀌면 새 키다. 오류 이름표 `payment-ops-request-open`·`payment-ops-precheck-failed`·`idempotency-key-reused`·`reauth-required`·`approval-self-not-allowed`·`approval-role-required`·`dependency-unavailable`를 사람 문구와 `reload` 여부로 매핑한다. `paymentOpsActionsOf`는 commander·요청자 아님에 `PENDING_APPROVAL`은 승인·반려 참, `FAILED`·`EXECUTING`은 승인만 참, `DONE`·`REJECTED`는 둘 다 거짓, 철회는 늘 거짓이다 | payment §4.1, transfer-refund §7.2, ADR-0477 결정 1·6 | 실패(모듈 없음) |
| `R-T55 ② 승인 보기 파서는 새 종류·paymentOps를 읽고 기존 종류를 그대로 둔다` | `apps/console-host/src/pages/cs-approvals/model/payment-tools.test.mjs` | `model/live.ts`의 `approvalViewOf`가 `PAYMENT_REFUND_RESEND`·`PAYMENT_LEDGER_CORRECTION`을 종류 라벨과 함께 통과시키고 `paymentOps`(action·domain·targetId·orderId·cancellationId·attempt·amount·pg·precheck·result·resultCode·executedAt)를 정규화해 읽는다. 원문·카드·계좌·전화·메일 키가 섞여도 버린다. 다른 종류의 `paymentOps`는 null이고 기존 종류·상태·`canApprove`·`version`·`approvalPageOf` 동작은 그대로다. 두 새 종류는 `canAct`의 기존 동작을 바꾸지 않고 카드 모델이 따로 계산한다 | transfer-refund §7.2, ADR-0477 결정 1·6 | 실패(모듈 없음) |
| `R-T55 ③ 목록 도구 패널은 생성 클라이언트만 쓰고 역할에 맞게 보이며 원문을 글자로만 그린다` | `apps/console-host/src/pages/cs-approvals/ui/payment-tools-wiring.test.mjs` | `PaymentToolsPanel` 원문을 읽어 생성 `getOpsPaymentToolPgLookup`·`createOpsPaymentRefundResend`·`createOpsPaymentLedgerCorrection`만 쓰고 `fetch(`·`XMLHttpRequest`·`EventSource`·`WebSocket`·`dangerouslySetInnerHTML`·`innerHTML`·`localStorage`·`sessionStorage`·`indexedDB`가 없다. 조회 입력(주문/결제 ID), 요청 양식 여섯 칸+사유, `submissionKeyOf`, `'Idempotency-Key'`, `[환불 재전송 요청]`/`[원장 정리 요청]` 문구, `navigate('/cs/approvals/' + …)` 또는 `/cs/approvals/${…}` 이동, 접수 불확실 안내가 있다. 원문은 `<pre>`의 글자 자식으로 그린다. `ConnectedPage`가 목록에서 `actor.role === 'operator' || actor.role === 'commander'`일 때만 패널을 그리고 `cs_agent`·`cs_lead`·`viewer`에는 그리지 않는다 | payment §4.1, ADR-0477 결정 6 | 실패(파일 없음) |
| `R-T55 ④ 상세 카드와 재인증·반려·철회 숨김 배선이 기존 정산 조정과 함께 맞는다` | `apps/console-host/src/pages/cs-approvals/ui/payment-tools-wiring.test.mjs` | `PaymentOpsCard`에 종류·상태·대상·금액·사유·사전 확인 요약·결과·결과 코드·실행 시각을 그리는 표시가 있고 원문·카드·계좌·전화·메일 칸과 `dangerouslySetInnerHTML`·철회 버튼이 없다. `ConnectedPage`가 두 새 종류를 `SETTLEMENT_ADJUSTMENT`와 구분해 `ReauthDialog act="APPROVAL"` 토큰을 `X-Reauth-Token`으로 보내고, 반려는 사유 필수, `paymentOpsActionsOf`로 승인·반려 가능 여부를 가리며 `FAILED`/`EXECUTING` 재승인과 `DONE` 거절을 안내한다. 기존 `settlement-adjustment-wiring.test.mjs`와 `wiring.test.mjs`의 문장·AST 단언이 바뀌지 않고 통과한다 | payment §4.1, ADR-0477 결정 6 | 실패(파일 없음) |
| `R-T55 ⑤ 생성 ops 클라이언트와 계약 모델에 새 작업·종류·paymentOps가 있다` | `apps/console-host/src/pages/cs-approvals/ui/payment-tools-wiring.test.mjs` | `packages/api-client/src/gen/endpoints/ops/ops.ts`에 `getOpsPaymentToolPgLookup`·`createOpsPaymentRefundResend`·`createOpsPaymentLedgerCorrection`이 있고 `gen/operations.ts`의 항목이 각각 GET `/v1/ops/payment-tools/pg-lookups`·POST `/v1/ops/payment-tools/refund-resends`·POST `/v1/ops/payment-tools/ledger-corrections`, host `ops-api`, cookie true, 조회는 cache `no-store`다. ApprovalRequest 생성 모델에 새 두 종류와 `paymentOps` 칸이 있고 조회·요청·결과 모델 파일이 있다. `corepack pnpm --filter @peaket/console-host typecheck`와 `packages/api-client` 시험이 통과한다 | payment §11, ADR-0477 결정 5·6 | 실패(생성 파일 없음) |

#### 7.3 남은 확인(Docker가 있는 환경)

- 실제 PostgreSQL에 네 마이그레이션을 적용해 `approval_request_kind_check`의 새 두 종류, `payment_ops_action_open_uq` 부분 유일, `payment_ops_correction`의 `(payment_id, cancellation_id, attempt)` 유일, 도메인 op 표 PK와 권한(RLS 포함)을 확인한다.
- 동시에 같은 승인을 승인 두 번·실행 두 번, 같은 취소 행에 다른 키 요청 두 번, 같은 `approvalId`로 payment 원장 보정 두 번을 넣어 한 번만 반영되는지 실제 PostgreSQL 잠금·버전 조건부로 확인한다.
- ops-svc·payment-svc·purchase-svc·core-svc 기존 통합 시험 전체와 새 내부 경로를 띄우는 통합 확인을 돌린다. 이 PC에서는 Docker가 없어 돌리지 못하며, 시험 담당이 `## 실패 확인`에 그 사실을 적는다.

### 8. 명령

```bash
# 시험 담당·구현 담당: 새 시험(모두 Docker 없이 실행)
corepack pnpm --filter @peaket/payment-svc test test/payment-tools-raw-lookup.test.ts test/payment-tools.test.ts
corepack pnpm --filter @peaket/ops-svc test test/payment-tools.test.ts
corepack pnpm --filter @peaket/purchase-svc test test/refund-ops.test.ts
corepack pnpm --filter @peaket/core-svc test test/merch-refund-ops.test.ts
corepack pnpm --filter @peaket/console-host exec node --test src/pages/cs-approvals/model/payment-tools.test.mjs src/pages/cs-approvals/ui/payment-tools-wiring.test.mjs

# 기존 회귀(계획 단계에서도 기준 트리 확인)
corepack pnpm --filter @peaket/payment-svc test test/cancel-confirmed-payment-attempt.test.ts test/settlement-adjustment.test.ts test/settlement-approval-verification.test.ts
corepack pnpm --filter @peaket/ops-svc test test/settlement-adjustment-approval.test.ts test/approval-visibility.test.ts
corepack pnpm --filter @peaket/core-svc test test/merch-refund-retry.test.ts test/merch-prior-refund.test.ts
corepack pnpm --filter @peaket/purchase-svc test test/refund-account-not-sent.test.ts test/approval-refund-order.test.ts

# 구현 담당: 계약·생성물·마이그레이션·게이트웨이
corepack pnpm --filter @peaket/contracts gen
corepack pnpm --filter @peaket/contracts gen:check
corepack pnpm --filter @peaket/api-client gen
corepack pnpm --filter @peaket/api-client test
node tools/ci/gateway-routes.mjs --write
corepack pnpm --filter @peaket/payment-svc db:generate --name payment_ops_correction
corepack pnpm --filter @peaket/purchase-svc db:generate --name refund_ops
corepack pnpm --filter @peaket/core-svc db:generate --name merch_refund_ops
node tools/ci/migration-check.mjs check

# 정적·전체 검사(구현 담당)
corepack pnpm exec turbo run typecheck --filter=@peaket/payment-svc --filter=@peaket/ops-svc --filter=@peaket/purchase-svc --filter=@peaket/core-svc --filter=@peaket/console-host
corepack pnpm lint
node --test "deploy/workloads/test/*.test.mjs"
python tools/doc-check/check_all.py
node tools/ci/roles-check.mjs --base origin/develop --head HEAD
node tools/ci/ledger.mjs --check
git diff --check
```

시험 담당은 기준 트리에서 새 시험 명령을 먼저 돌려 파일·모듈 없음 실패와 기존 회귀 통과를 확인하고 `## 실패 확인`에 실패 시험 이름·기대값·실제값과 Docker 없음을 적는다. 구현 담당은 고친 뒤 위 명령을 모두 돌리고 `## 시험 결과`에 결과를 적는다. 계약·생성물·게이트웨이 생성 파일은 생성기로만 만들고, `docs/review/ledger/`는 기록 담당이 `node tools/ci/ledger.mjs`로 다시 만든다. 계획 단계에서는 `python tools/doc-check/check_all.py`와 `git diff --check`를 돌린다(Docker·제품·계약 코드 없음).

## 실패 확인

기준 트리(`2758fbb02`, 새 시험 파일만 추가)에서 새 시험을 먼저 돌렸다. 모두 계획대로 구현 전이라 실패했고, 기존 회귀는 모두 통과했다. Docker가 없어 통합 시험은 돌리지 못했다.

- **기준 트리 새 시험 실패(2026-12-18)**
  - `corepack pnpm --filter @peaket/payment-svc test test/payment-tools-raw-lookup.test.ts`: **18개 중 17개 실패·1개 통과**. 실패는 `TypeError: gw.rawQuery is not a function`(기대: `rawQuery`가 200 JSON 원문과 취소 요약을 돌려줌, 실제: 메서드 없음)이다. 통과 1개는 기존 `query` 정규화 회귀다.
  - `corepack pnpm --filter @peaket/payment-svc test test/payment-tools.test.ts`: **57개 모두 실패**. `TypeError: redactPgRaw is not a function`(기대: 가림 함수, 실제: `server.ts`가 아직 내보내지 않음), `PG_RAW_MAX_BYTES`가 `undefined`(기대: 32768), `TypeError: PaymentTools is not a constructor`, `TypeError: HttpPaymentOpsApprovalVerifier is not a constructor`(payment-tools 유스케이스·승인 사실 확인기 없음).
  - `corepack pnpm --filter @peaket/ops-svc test test/payment-tools.test.ts`: **22개 모두 실패**. `TypeError: MemoryPaymentOpsStore is not a constructor`(결제 도구 승인 저장소·라우터 분기·경로·내부 사실 경로 없음).
  - `corepack pnpm --filter @peaket/purchase-svc test test/refund-ops.test.ts`: **22개 모두 실패**. `TypeError: MemoryRefundOpsStore is not a constructor`(환불 도구 저장소·내부 경로 없음).
  - `corepack pnpm --filter @peaket/core-svc exec vitest run test/merch-refund-ops.test.ts`: **31개 모두 실패**. `POST /internal/v1/shop/refund-ops/merch-refunds/{refundId}/refund-checks|refund-resends|refund-confirmations`가 모두 404(`{"type":"about:blank","title":"Not Found","status":404}`), `MemoryShopOrderStore.refundOps` 표 없음. 참고: 계획의 `corepack pnpm --filter @peaket/core-svc test test/merch-refund-ops.test.ts`는 core-svc의 `test` 스크립트(`vitest run && node --test "test/migration-*.test.ts"`) 탓에 인자가 뒤 명령에 붙어 전체 시험을 돌린다. 대상 시험은 `exec vitest run`으로 따로 돌렸고, 이 작업 폴더에는 `packages/search-normalize/dist`가 없어 먼저 `corepack pnpm --filter @peaket/search-normalize build`로 의존 패키지를 만들었다(무시된 빌드 산출물이고 커밋하지 않는다). 그 전 전체 실행은 `Failed to resolve entry for package "@peaket/search-normalize"`로 174개 파일이 실패했다.
  - `corepack pnpm --filter @peaket/console-host exec node --test src/pages/cs-approvals/model/payment-tools.test.mjs src/pages/cs-approvals/ui/payment-tools-wiring.test.mjs`: **8개 실패**. `payment-tools.test.mjs`는 `ERR_MODULE_NOT_FOUND`(기대: `model/payment-tools.ts`, 실제: 파일 없음)로 파일을 싣지 못했고, `payment-tools-wiring.test.mjs`의 7개는 `PaymentToolsPanel.tsx`·`PaymentOpsCard.tsx`·`ConnectedPage.tsx`의 새 종류/분기·`model/payment-tools.ts`·생성 `getOpsPaymentToolPgLookup`/`createOpsPaymentRefundResend`/`createOpsPaymentLedgerCorrection`·operations 메타데이터·`ApprovalRequest` 생성 모델(`PAYMENT_REFUND_RESEND`/`PAYMENT_LEDGER_CORRECTION`/`paymentOps`)이 없어 실패했다.
- **기준 트리 기존 회귀 통과(새 시험 파일은 기존 시험을 바꾸지 않았다)**
  - `corepack pnpm --filter @peaket/payment-svc test test/cancel-confirmed-payment-attempt.test.ts test/settlement-adjustment.test.ts test/settlement-approval-verification.test.ts`: 3파일 78개 통과.
  - `corepack pnpm --filter @peaket/ops-svc test test/settlement-adjustment-approval.test.ts test/approval-visibility.test.ts`: 2파일 25개 통과.
  - `corepack pnpm --filter @peaket/core-svc exec vitest run test/merch-refund-retry.test.ts test/merch-prior-refund.test.ts`: 2파일 101개 통과.
  - `corepack pnpm --filter @peaket/purchase-svc test test/refund-account-not-sent.test.ts test/approval-refund-order.test.ts`: 2파일 29개 통과.
  - `corepack pnpm --filter @peaket/console-host exec node --test src/pages/cs-approvals/model/settlement-adjustment.test.mjs src/pages/cs-approvals/model/live.test.mjs src/pages/cs-approvals/ui/settlement-adjustment-wiring.test.mjs src/pages/cs-approvals/ui/wiring.test.mjs`: 56개 통과(정산서 수기 조정 배선 시험 문장·AST 단언 무변경).
- **Docker 없음**: `docker --version`은 `'docker' ... CommandNotFoundException`이다. §7.3 실제 PostgreSQL 마이그레이션·동시성·통합 시험은 이 환경에서 돌리지 못해 남은 확인으로 둔다.
- **시험이 기대하는 새 이름·계약(구현 담당이 맞춘다; 세부 인자·본문은 각 시험 머리 주석이 정본)**
  - payment-svc: `src/modules/payment/server.ts`가 `PaymentTools`(메서드 `getPgLookup`·`refundResendCheck`·`ledgerCorrectionCheck`·`recordLedgerCorrection`, 생성 인자 `{store, gateways, guards, clock, approvalVerifier, log?}`), `redactPgRaw(raw)→{raw?, rawTruncated}`·`REDACTED_VALUE`·`PG_RAW_MAX_BYTES=32768`, `HttpPaymentOpsApprovalVerifier(baseUrl, token?, fetch?, timeoutCapMs=3000)`를 내보낸다. `PaymentTools`의 저장소 포트는 시험 fake가 구현한 `readPayment`·`listCancelRows`·`findCorrection`·`findCorrectionByAttempt`·`recordCorrection`이다. 내부 JSON 조회 보기는 `{payment, cancellations, lookup}`이고 `lookup`은 `outcome`·`statusNormalized`·`totalAmount`·`balanceAmount`·`cancelSummary`·`raw`·`rawTruncated`를 싣는다. 게이트웨이 `rawQuery`는 Toss 모양 응답의 `paymentKey`/포트원 `id`가 요청 참조와 다르면 `UNAVAILABLE`이다.
  - ops-svc: `MemoryPaymentOpsStore(audit)`가 공개 표 `rows`(승인 업무)·`actions`(payment_ops_action)·`votes`를 갖고, `ApprovalsModuleDeps`가 시험 주입 칸 `paymentOpsStore`·`paymentTools`(fake 메서드 `lookup`·`refundResendCheck`·`ledgerCorrectionCheck`·`ledgerCorrection`)·`refundOps`(fake 메서드 `check`·`resend`·`confirm`)를 받는다. 승인 실행 실패(도메인 409·payment 409·연결 실패)는 200 승인 보기 `FAILED`로 돌려주고 `paymentOps.result`는 `{outcome:'DONE'|'FAILED', payment, domain, code?}` 꼴로 두 서비스의 정규화 결과를 싣는다. `paymentOps.precheck`는 `{payment, domain}` 꼴이고 fake가 섞어 보낸 `raw`·개인정보 키는 저장 전에 버린다. `MemoryPaymentOpsStore` 행은 시험 머리 주석의 공개 칸을 그대로 노출한다.
  - purchase-svc: `src/modules/refund/index.ts`가 `MemoryRefundOpsStore`를 내보내고(공개 표 `orders`·`cancellations`·`ops`·`approvalRefunds`·`outbox`·`eventRefundItems`, 행 칸은 시험 머리 주석), `RefundModuleDeps`가 `refundOpsStore`를 받는다. 내부 경로 본문은 checks `{action, domain, targetId, orderId, cancellationId, attempt, amount}`, resends `{approvalId, orderId, cancellationId, attempt, amount}`, confirmations `{approvalId, requestedBy, approvedBy, orderId, amount, attempt}`다.
  - core-svc: `MemoryShopOrderStore.refundOps`(Map, 키 `approvalId`)를 두고 내부 경로 checks·resends·confirmations 본문은 purchase와 같은 꼴에 `domain:'GOODS'`·`targetId:refundId`·`cancellationId`가 사슬 첫 ID다.
  - console-host: `model/payment-tools.ts`가 `paymentLookupOf`·`paymentToolDraftOf`·`paymentToolDraftKey`·`paymentToolProblemOf`·`paymentOpsActionsOf`를 내보내고, `model/live.ts`의 `approvalViewOf`가 새 두 종류와 `paymentOps`(안전한 칸만)를 읽는다. `PaymentToolsPanel.tsx`·`PaymentOpsCard.tsx`를 새로 두고 `ConnectedPage.tsx`에 역할 게이트·`ReauthDialog act="APPROVAL"`·`X-Reauth-Token`·반려 사유 필수·철회 숨김을 배선한다.
  - 계획이 열어 둔 세부(실패 승인 응답 200 보기, `paymentOps.result`의 `{outcome, payment, domain}` 꼴, 도메인 check 응답의 `targetId` 칸)는 시험이 위와 같이 고정했다. 시험 리뷰에서 정본과 어긋나면 고친다.

## 시험 결과

구현 담당이 고친 뒤 §8 명령 결과를 이 절에 적는다.

## 리뷰

### 시험 리뷰

**판정:** 시험 리뷰 담당이 시험 파일·계획·표를 대조한 판정과 고침 필요 사항을 이 절에 적는다.

### 구현 리뷰

**판정:** 구현 리뷰 담당이 제품 코드·마이그레이션·계약 생성물·콘솔·정본을 대조한 판정과 고침 필요 사항을 이 절에 적는다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | payment-ops-1218-plan | deepseek-v4.1-flash | 2026-12-18T08:05+09:00 | 2026-12-18T09:08+09:00 |
| test | payment-ops-1218-test | deepseek-v4.1-flash | 2026-12-18T09:09+09:00 | 2026-12-18T09:59+09:00 |
