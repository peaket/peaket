# F-06-3-settle 계획 — 정산 쪽 넘김 셋(15시 만료·지급 대상 지문·SCR-046 조정 카드)

- **무엇**: 기능 F-06-3(고객·CS·법정, A등급, GAT-290 tail)의 정산 쪽 넘김 셋을 닫는 계획이다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **등급·차례**: A등급(`Batch-Grade: A`). ADR-0372·ADR-0381·ADR-0418의 A 차례를 따른다. **계획 → 시험 → 시험 리뷰(새 세션) → 시험 고정 → 구현 → 게이트 → 구현 리뷰(새 세션) → 지적 반영 → 고친 곳 다시 보기 → 기록.** 이번 작업은 **계획까지만** 하고 시험 담당이 시험을 쓰기 전에 멈춘다.
- **작업 자리**: 워크트리 `D:\ticketpass-opencode-F-06-3-settle`, 가지 `feature/lane2-F-06-3-settle`, 출발 `origin/develop` `34f83b34c`(2026-12-05). 이 계획 커밋은 `docs/review/plans/F-06-3-settle.md`만 바꾼다. 제품 코드·시험·`docs/BUILD_ORDER.md`·장부·기록은 바꾸지 않는다.
- **정본**: `docs/features/settlement.md` §5.1·§9·§10, `docs/features/transfer-refund.md` §7.2, `docs/design/d5-screen-blueprint.md` §7.7, `docs/api/openapi.yaml` `ApprovalRequest`·`PayoutBatch`·`PayoutBatch.approvalDueAt`·`createOpsSettlementAdjustment`, `docs/data.md` `approval_request`·`approval_vote`·`payout_approval`, `docs/review/plans/BAT-625.md` RV-02·RV-05, `docs/review/plans/F-06-3.md` §1.1·§9, `docs/review/plans/F-07-5.md` G-18·G-19, ADR-0060·ADR-0317·ADR-0345·ADR-0400.

## 1. 먼저 확인한 기준 트리

이 작업의 세 항목은 **이미 상당 부분 develop에 들어와 있다.** `freeze/lane2-F-06-3`이 2026-11-29에 develop으로 합쳐졌고(예: `7a5bbc347`, `b33455ce1`, `3df59349c`), 아래 동작과 시험이 지금 트리에 있다. 그러므로 이 계획은 같은 일을 다시 만들지 않고 **남은 계약·경계·증명의 빈칸만** 잡는다.

| 항목 | 지금 있는 것 | 지금 통과하는 시험 | 남은 것(요약) |
| --- | --- | --- | --- |
| 15시 미승인 만료 | `PayoutApprovals.expireDue`가 `PENDING_APPROVAL` 지급 승인과 `PREPARED` 묶음을 15시 뒤 만료한다. `Settlements.expireBatch`가 정산서 결속을 풀고 `EXPIRED`·감사·`PAYOUT_HELD`를 한 트랜잭션에 쓴다. `ApprovalTickJob`이 5분마다 `ApprovalLifecycle.tick`을 부르고, tick이 `payoutExpiry.expireDue`를 부른다 | `approval-expiry-payout.test.ts` 12/12, `settlement-payee-digest-expiry.test.ts` 12/12 | PREPARED 경로의 실패 닫힘, 파트너 알림 대상 해석, DB 통합 증명, 만료 재호출의 첫 답 보존 |
| 지급 대상 지문 | `payee-digest.ts`가 정본 줄을 SHA-256 16진 64자로 만든다. payment가 묶음 생성·승인·실행·자동 전송 직전에 재계산·대조한다. ops가 `payout_approval.payee_digest`에 저장하고 승인에 넘긴다. 콘솔 지급 카드가 지문을 보여 준다 | 위 두 파일 12/12·12/12, 콘솔 27/27 | **`ApprovalRequest` 계약에 `payeeDigest`가 없다.** 생성 타입·Zod에도 없다. `payout_approval`을 공통 승인 표로 합치는 일은 ADR-0345가 GAT-290으로 미뤘다 |
| SCR-046 정산 조정 카드 | `SettlementAdjustmentApprovals`·`ApprovalRouter`·`SettlementAdjustmentCard`가 있고, 목록·상세·승인·반려가 공통 승인 경로로 지난다. 카드는 정산서 ID·조정 금액·근거 메모를 보여 준다 | `settlement-adjustment-approval.int.test.ts`(Docker), 콘솔 `wiring` 27/27 | 카드에 상태 배지가 없고, d5 §7.7이 요구하는 '정산서 금액 항목·상태'와 요청 양식(`[불러오기]`)이 없다. cs_lead용 단건 조회 경로도 openapi에 없다 |

- **계획 단계에서 다시 돌린 시험(2026-12-05, Docker 없음)**: `pnpm --filter @peaket/ops-svc test test/approval-expiry-payout.test.ts` **12/12 통과**, `pnpm --filter @peaket/payment-svc test test/settlement-payee-digest-expiry.test.ts` **12/12 통과**, `node --test src/pages/cs-approvals/model/live.test.mjs src/pages/cs-approvals/ui/wiring.test.mjs` **27/27 통과**. 세 항목의 핵심 동작은 이미 초록불이다.
- **그래서 이 계획의 원칙**: 새 동작을 가장하는 시험을 쓰지 않는다. 이미 있는 동작은 회귀 시험으로 두고, **기준 트리에서 실제로 실패하는 계약·UI·경계 시험만** 새 기능 시험으로 센다. 실패하지 않는 시험을 '새 기능 증명'으로 세지 않는다(architecture §8.6 7).

## 2. 세 조각과 첫 조각

세 항목은 서로 독립적으로 닫을 수 있다. 다만 S2b(`payout_approval` 합치기)는 S1의 payment 내부 사실 조회 모양을 바꾸므로 S1 뒤에 하는 편이 안전하고, S3는 S2a가 노출하는 `payeeDigest`·`ApprovalRequest` 모양을 쓴다.

| 조각 | 범위 | 첫 조각 여부 | 까닭 |
| --- | --- | --- | --- |
| **S2a 지급 대상 지문 계약 노출**(BAT-625 RV-02) | `ApprovalRequest`에 `payeeDigest`를 더하고 생성물·계약 시험을 맞춘다 | **첫 조각** | 가장 작고, 기준 트리에서 결정적으로 실패하는 계약 시험이 있으며, Docker·소유자 결정이 필요 없고, 이름 붙은 위험 RV-02의 마지막 계약 빈칸을 닫는다 |
| S1 15시 만료·09시 PREPARED | PREPARED 실패 닫힘, 파트너 알림 대상, DB 통합, 재호출 답 | 다음 | 돈이 나가는 시각 경계라 위험이 크지만, 핵심 동작은 이미 있고 남은 것은 경계·실패·증명이다 |
| S2b `payout_approval` 합치기 | 지급 승인을 `approval_request`·`approval_vote`로 이관 | 나중, 소유자 결정 필요 | ADR-0345가 이미 GAT-290으로 미뤘고, 기존 행 이관·payment 내부 사실 모양·화면·시험이 함께 움직인다 |
| S3 SCR-046 정산 조정 카드 | 카드 상태·정산서 금액 항목·요청 양식·cs_lead 단건 조회 | 나중 | 서버 조회 경로와 화면 양식이 함께 필요해 S2a보다 크다 |

**첫 조각은 S2a로 정한다.** S2a는 "동작을 새로 만드는 일"이 아니라 "이미 서버가 답하는 값을 계약과 생성물에 올리는 일"이다. A등급 시험 우선 원칙은 지키되, 구현 범위는 계약 한 칸과 생성물로 좁힌다.

## 3. 첫 조각 S2a — 지급 대상 지문 계약 노출

### 3.1 목표와 비목표

- **목표**: `GET /v1/ops/approval-requests/{approvalId}`와 목록이 `PAYOUT_BATCH`에서 이미 싣는 `payeeDigest`를 `ApprovalRequest` 계약·생성 타입·Zod가 알게 한다. 그래야 콘솔 밖의 클라이언트도 같은 값을 읽고, 계약 시험이 서버 응답을 계약으로 검증할 수 있다.
- **비목표**: 지문 계산식·정렬·`NO_PAYEE` 규칙은 바꾸지 않는다. payment의 승인·실행 직전 재대조도 바꾸지 않는다. `payout_approval`을 공통 표로 합치지 않는다(S2b). SCR-049 화면에 지문을 새로 그리지 않는다. `ApprovalRequest.version` 누락은 이 조각이 아니다(§9 열린 질문).

### 3.2 정확한 인터페이스

`docs/api/openapi.yaml`의 `ApprovalRequest.properties`에 한 칸을 더한다.

```
payeeDigest:
  type: [string, "null"]
  description: "PAYOUT_BATCH에만. 정산서별 지급 대상 지문(SHA-256 16진 64자, settlement §5.1). 묶음을 만들 때 payment-svc가 계산하고 승인·실행 직전에 다시 대조한다. 다른 종류는 null이거나 없다."
```

- `required`에 넣지 않는다. 기존 승인 종류의 응답이 이 칸을 싣지 않아도 계약이 깨지지 않게 한다. 생성 타입은 `payeeDigest?: string | null`이 된다.
- `ApprovalRequestInput`에는 더하지 않는다. 클라이언트가 지문을 정하는 값이 아니다.
- `PayoutBatch.payeeDigest`는 이미 있으므로 바꾸지 않는다. `PayoutBatch.approvalDueAt`도 그대로 둔다.
- **생성물**: `packages/contracts`와 `packages/api-client`의 `gen`을 돌린다. 예상 파일은 `packages/contracts/src/gen/openapi/model/approvalRequest.zod.ts`, `packages/contracts/src/gen/openapi/ops.ts`, `packages/api-client/src/gen/model/approvalRequest.ts`, `packages/api-client/src/gen/endpoints/ops/ops.msw.ts`다. 생성 파일은 손으로 고치지 않는다.

### 3.3 시험

| 시험 | 파일 | 보는 것 | 기준 트리 |
| --- | --- | --- | --- |
| 계약 스키마 | `packages/contracts/test/approval-payee-digest.test.ts`(새 파일) | `ApprovalRequest.parse`가 `payeeDigest: 'a'.repeat(64)`와 `null`을 받고 값을 보존한다. 63자·대문자·16진 밖은 거른다. `ApprovalRequest.shape.payeeDigest`가 있다 | **실패**: 생성 Zod에 칸이 없어 `shape.payeeDigest`가 `undefined`다 |
| 생성 타입 | `packages/api-client/test/generated.test.ts`(기존 파일에 한 시험) | `ApprovalRequest['payeeDigest']`가 문자열·null·없음 셋을 받는다(`expectTypeOf` 또는 대입) | **실패**: 생성 인터페이스에 칸이 없어 타입 검사가 깨진다 |
| 콘솔 회귀 | `apps/console-host/src/pages/cs-approvals/model/live.test.mjs`(기존) | `kind: 'PAYOUT_BATCH'`이고 `payeeDigest: 'a'.repeat(64)`인 응답을 `approvalViewOf`가 버리지 않는다. `payeeDigestOf`는 64자 소문자 16진만 받는다 | 통과(이미 동작). 새 기능 실패로 세지 않고 회귀 guard로 둔다 |
| 서버 경계 회귀 | `services/ops-svc/test/approval-expiry-payout.test.ts`(기존) | `GET /v1/ops/approval-requests/{id}`·내부 사실 응답이 같은 지문을 싣고 승인에 넘긴다 | 통과(12/12). 계약 칸을 더해도 서버 응답이 그대로인지 본다 |

- 계약 시험은 **런타임 Zod**와 **생성 타입** 두 곳을 본다. 한 곳만 보면 `openapi.yaml`만 고치고 `gen`을 잊은 상태를 잡지 못한다.
- 콘솔 시험은 화면 소스 문자열이 아니라 `approvalViewOf`의 반환 값을 본다. `payeeDigestOf`가 64자 검사를 하는지는 이미 `live.test.mjs`가 본다.
- 서버에 새 경로·새 저장 칸은 없다. 통합 시험(Docker)은 이 조각에 필요 없다.

### 3.4 손댈 파일

- `docs/api/openapi.yaml` — `ApprovalRequest.properties.payeeDigest` 한 칸. 설명은 정본 위치만 가리키고 값을 옮겨 적지 않는다.
- `packages/contracts/src/gen/openapi/model/approvalRequest.zod.ts`, `packages/contracts/src/gen/openapi/ops.ts` — `gen` 생성물.
- `packages/api-client/src/gen/model/approvalRequest.ts`, `packages/api-client/src/gen/endpoints/ops/ops.msw.ts` — `gen` 생성물.
- `packages/contracts/test/approval-payee-digest.test.ts` — 새 계약 시험.
- `packages/api-client/test/generated.test.ts` — 생성 타입 시험 한 건.
- `apps/console-host/src/pages/cs-approvals/model/live.test.mjs` — 회귀 단언 한 건.
- 바꾸지 않는 것: `services/ops-svc`·`services/payment-svc` 제품 코드, 마이그레이션, `docs/BUILD_ORDER.md`, 장부, `docs/features/settlement.md`(정본은 이미 이 값을 설명한다).

### 3.5 게이트

```bash
corepack pnpm --filter @peaket/contracts gen
corepack pnpm --filter @peaket/api-client gen
corepack pnpm --filter @peaket/contracts gen:check
corepack pnpm --filter @peaket/contracts test test/approval-payee-digest.test.ts
corepack pnpm --filter @peaket/api-client test test/generated.test.ts
corepack pnpm --filter @peaket/console-host exec node --test src/pages/cs-approvals/model/live.test.mjs src/pages/cs-approvals/ui/wiring.test.mjs
corepack pnpm exec turbo run typecheck --filter=@peaket/contracts --filter=@peaket/api-client --filter=@peaket/console-host
corepack pnpm lint
python -I -X utf8 tools/doc-check/check_all.py
node tools/ci/ledger.mjs --batch F-06-3 --require
node tools/ci/roles-check.mjs --base 34f83b34c --head HEAD
```

- Docker·kind·k6는 쓰지 않는다.
- `gen:check`는 생성물이 계약과 같은지 본다. `gen`을 돌린 커밋과 `gen:check` 통과가 같은 커밋에 있어야 한다.
- `ledger --require`는 이 조각이 장부 항목을 새로 만들지 않으므로 기준 트리의 24항목 자동 24를 그대로 본다.

## 4. 다음 조각 S1 — 15시 미승인 만료와 09시 PREPARED

첫 조각이 끝난 뒤 S1을 연다. S1은 이미 있는 동작을 다시 만들지 않고 아래 네 빈칸만 닫는다.

| 빈칸 | 지금 코드 | 닫는 방법 | 기준 트리에서 실패하는 시험 |
| --- | --- | --- | --- |
| PREPARED 만료의 거짓 성공 | `payout-approvals.ts` `expireDue`의 PREPARED 갈래가 `this.d.payments.expireBatch?.(…)`를 부르고, 포트가 없어도 `expired += 1`·파트너 알림·경보를 한다 | `expireBatch`가 없으면 `failed += 1`로 세고 알림·경보를 하지 않는다. PENDING 갈래와 같은 닫힘 | `expireBatch`가 없는 대역으로 PREPARED 묶음을 tick에 걸면 지금은 `{expired:1, failed:0}`+알림, 기대는 `{expired:0, failed:1}`+알림 0 |
| 파트너 알림 대상 | `#promoterOf`가 정산서 첫 한 명만 돌려주고 `PAYOUT_POSTPONED`를 한 번 보낸다. `PayoutApprovalRecord.promoterIds`는 있는데 아무도 채우지 않는다 | **열린 질문**: 한 묶음에 여러 판매자가 있을 때 한 명씩인지, 묶음당 한 번인지 소유자가 정한다. 한 명씩이면 `#promotersOf`가 묶음 상세·정산서 목록에서 유일 판매자 ID를 모아 각각 보낸다 | 두 판매자 정산서가 한 묶음에 있을 때 지금은 한 명에게만 간다. 기대가 '각각'이면 실패, '묶음당 한 번'이면 통과 |
| DB 트랜잭션 증명 | payment `expirePayoutBatchAtomically`·ops `DrizzlePayoutApprovalStore`는 있지만, 만료 전용 PostgreSQL 통합 시험이 없다. 기존 `settlement.int.test.ts`·`payout-approval.int.test.ts`는 만료를 부르지 않는다 | payment `test-int/settlement-expiry.int.test.ts`(새 파일)와 ops `payout-approval.int.test.ts` 확장. Docker 잠금을 잡고 구현 게이트에서 한 번 | 통합 시험이 없어 지금 실패 수를 셀 수 없다. **Docker 의존** |
| 만료 재호출의 첫 답 | payment `expireBatch`가 이미 `EXPIRED`면 호출자가 준 `postponedPayoutDate`를 그대로 돌려준다 | 첫 만료 때 미룬 날짜를 보존해 같은 답을 준다. `payout_batch`에 칸을 더하거나 감사 행에 남긴다. migration 번호는 payment 현재 최대를 구현 때 확인한다 | 같은 묶음을 다른 `postponedPayoutDate`로 두 번 만료하면 지금은 두 번째 날짜가 답이다. 기대는 첫 날짜 |

- **경계 시험**: PREPARED 묶음도 14:59:59.999에는 만료되지 않고 15:00 정각에 만료된다. 지급일이 금요일이면 다음 월요일, 토·일이면 다음 월요일이 다음 영업일이다. 기존 PENDING 시험은 14:59:59.999/15:00을 보지만 PREPARED는 15:00만 본다.
- **비목표**: 은행 공휴일 달력의 출처를 정하지 않는다. 지금 `approvalDueAt`·`nextBusinessDayOf`는 주말만 뺀다(settlement §5.1의 열린 항목). 이 조각은 그 [가정]을 바꾸지 않고 시험 이름에 '주말 기준'을 적는다. 실제 PG 지급·브라우저 확인도 이 조각이 아니다.
- **Docker 의존**: payment 만료 트랜잭션과 ops `payout_approval` 상태·감사는 PostgreSQL 통합 시험으로만 증명한다. 시험 단계에서는 Docker를 쓰지 않고, 구현 게이트에서 잠금을 잡고 돌린다. 실패하면 잠금을 놓고 기록한다.

## 5. 다음 조각 S2b — `payout_approval` 합치기

- **정본 근거**: BAT-625 RV-05, ADR-0345 '검토한 대안'·'되돌릴 조건'이 "GAT-290에서 합친다"고 미뤘다. F-06-3 계획 §9도 "이 기능은 이관하지 않고 `payee_digest`만 더한다"고 적었다.
- **왜 첫 조각이 아닌가**: `payout_approval`의 기존 행을 `approval_request`·`approval_vote`로 옮기는 마이그레이션, payment 내부 `GET /internal/v1/payout-approvals/{approvalId}` 응답 모양, `PayoutApprovals`의 승인·반려·실행, 콘솔 목록의 종류별 분기, 기존 J-T3·J-T31 시험이 함께 움직인다. ADR-0345의 결정 1(내부 HTTP 사실 모양)도 고쳐야 한다.
- **필요한 결정**: 지급 묶음 고유 칸(`batchId`·`pg`·`pgStore`·`payoutDate`·`statementCount`·`payeeDigest`)을 `approval_request`에 어떻게 둘지(별표·JSON·공통 칸), 기존 행 이관과 롤백, 이관 중 이중 읽기/쓰기 여부. 소유자와 ADR 없이 시작하지 않는다.
- **시험**: 옵스 PostgreSQL 이관·승인·만료, payment 승인 대조, J-T3·J-T31 회귀. Docker 필요.
- **이 계획에서는 하지 않는다.** 첫 조각 뒤 소유자가 "지금 합친다"고 정하면 별도 계획을 쓴다.

## 6. 다음 조각 S3 — SCR-046 정산 조정 카드

- **지금 있는 것**: `SettlementAdjustmentApprovals`와 `ApprovalRouter`가 `SETTLEMENT_ADJUSTMENT`를 목록·상세·승인·반려에 잇고, `SettlementAdjustmentCard`가 정산서 ID(`targetRef`)·조정 금액·근거 메모를 보여 준다. 결제사·계좌·계좌 끝 4자리는 싣지 않는다.
- **d5 §7.7이 더 요구하는 것**: ① 카드에 상태(대기·승인·반려·실패·만료)와 1·2인 배지 ② 정산서 ID로 불러온 **그 정산서의 금액 항목·상태만**(정산 계좌·결제사 내부 ID 없음) ③ `[불러오기]`가 부를 cs_lead용 단건 조회 경로 ④ 사유 코드(원장 오류 정정·계약 수수료율 정정·합의한 차감)·금액(±)·근거 메모 요청 양식.
- **빈칸 ①**: `SettlementAdjustmentCard`가 `ApprovalSummary`를 쓰지 않아 상태 배지·기한·닫힌 까닭이 없다. 승인 뒤 `setView`가 `DONE`을 받아도 카드에 상태가 보이지 않는다. `ApprovalSummary`를 쓰거나 같은 칸을 카드에 더한다. `wiring.test.mjs`에 `statusOf(` 단언을 더하면 기준 트리에서 실패한다.
- **빈칸 ②③**: 현재 `ApprovalRequest` 응답에는 정산서 금액 항목이 없고, openapi에도 cs_lead용 정산서 단건 조회가 없다. `GET /v1/ops/settlements/{statementId}/approval-brief`(cs_lead·commander, `{statementId, status, grossAmount, refundAmount, commissionAmount, commissionVat, offsetAmount, payoutAmount}`만, `no-store`)를 새로 두는 안이 가장 작다. payment `Settlements`에 읽기 메서드와 권한 검사를 더하고, ops 컨트롤러가 중계한다. 정산 계좌·`pg`·`pgStore`·결제사 내부 ID·`excludedPayments`는 싣지 않는다.
- **빈칸 ④**: SCR-046에 정산서 ID 칸·`[불러오기]`·사유 코드·금액·근거 메모·`[조정 요청]`을 더하고 생성 클라이언트 `createOpsSettlementAdjustment`를 부른다. 정산서 검색·목록은 두지 않는다(open-items 72). cs_lead만 요청하고, 성공하면 승인 상세로 이동한다.
- **시험**: `apps/console-host/src/pages/cs-approvals/ui/wiring.test.mjs`(상태·사유 코드·`[불러오기]`·생성 호출·`dangerouslySetInnerHTML` 0·저장소 0), `model/live.test.mjs`(금액 항목 해석·모르는 칸 버리기), ops `settlement-adjustment-approval.int.test.ts`(brief 권한·404·no-store), payment 통합(정산서 상태·금액). 브라우저 확인은 구현 뒤 `docs/review/browser-check/`에 남긴다.
- **이 계획에서는 하지 않는다.** S2a 뒤 S3를 열려면 새 조회 경로의 계약과 화면 양식을 먼저 정하고, S2b와의 순서를 소유자와 정한다.

## 실패 확인

계획 단계에서는 새 시험을 쓰지 않았다. 아래는 **기준 트리 코드·생성물에서 직접 확인한 실패 지점**이었고, 2026-12-05 시험 담당이 S2a 시험을 쓴 뒤 실제로 돌려 수를 채웠다. 실패하지 않는 시험을 새 기능 증명으로 세지 않는다(architecture §8.6 7).

| 대상 | 기준 트리에서 확인한 것 | 새 시험의 기대 | 실제 수(시험 담당이 채움) |
| --- | --- | --- | --- |
| `ApprovalRequest.payeeDigest` 계약 | `docs/api/openapi.yaml` `ApprovalRequest`에 칸이 없고, `packages/contracts/src/gen/openapi/model/approvalRequest.zod.ts`·`packages/api-client/src/gen/model/approvalRequest.ts`에도 없다. 서버 `payoutApprovalView`는 `payeeDigest`를 싣는다(`services/ops-svc/src/modules/payouts/domain/payout-approval.ts`) | `ApprovalRequest.shape.payeeDigest`가 있고 64자·null을 받는다. 기준 트리에서는 `undefined`로 **실패** | **4/4 실패**: `parse`가 지문을 버려 `undefined`(64자·null 기대), 63자·대문자·16진 밖은 `safeParse`가 `true`, `shape.payeeDigest`는 `undefined` |
| `ApprovalRequest['payeeDigest']` 타입 | 생성 인터페이스에 칸이 없다 | 타입 시험이 컴파일되지 않아 **실패** | **typecheck 1건 실패**: `test/generated.test.ts(108,33): error TS2339: Property 'payeeDigest' does not exist on type 'ApprovalRequest'`. Vitest는 타입을 지워 `test`는 120/120 통과 |
| 콘솔 지급 카드 회귀 | `approvalViewOf`가 `payeeDigest`를 보존하고 `PayoutBatchCard`가 64자만 그린다. 이미 동작한다 | 통과. 새 기능 실패로 세지 않고 회귀 guard로 둔다 | **13/13 통과**(`live.test.mjs`, 새 guard 1건 포함). 계획 단계 `live`+`wiring`은 27/27 |
| ops 지급 승인 경계 회귀 | `GET /v1/ops/approval-requests/{id}`·내부 사실·승인 전달이 지문을 싣는다. 이미 동작한다 | 통과. 계약 칸을 더해도 서버 응답이 그대로인지 본다 | 12/12(계획 단계. 이번 시험 단계에는 서버 코드를 바꾸지 않아 다시 돌리지 않았다) |
| payment 지문·만료 회귀 | 계산·정렬·`NO_PAYEE`·승인/실행/자동 전송 재대조·만료 트랜잭션이 동작한다 | 통과. 이 조각은 payment를 바꾸지 않는다 | 12/12(계획 단계. 이번 시험 단계에는 다시 돌리지 않았다) |
| S1 PREPARED 거짓 성공(다음 조각) | `payout-approvals.ts` PREPARED 갈래가 `expireBatch?.(…)` 뒤 무조건 `expired += 1`·알림·경보를 한다 | `expireBatch` 없는 대역에서 `{expired:0, failed:1}`·알림 0. 기준 트리는 `{expired:1, failed:0}`·알림 1로 **실패** | S1 시험 단계에서 채움 |
| S3 카드 상태(다음 조각) | `SettlementAdjustmentCard`에 상태 배지가 없다 | `statusOf(`·`DONE` 표시 단언이 **실패** | S3 시험 단계에서 채움 |

- **시험 단계에서 실행한 명령과 수(2026-12-05, Docker 없음)**: contracts `test test/approval-payee-digest.test.ts` **4/4 실패**(위 사유), contracts `typecheck` **0오류**, api-client `test` **120/120 통과**, api-client `typecheck` **1오류**(TS2339), console `node --test src/pages/cs-approvals/model/live.test.mjs` **13/13 통과**, `python -I -X utf8 tools/doc-check/check_all.py` **오류 0·경고 13**. 실행조차 안 된 공허한 실패는 없다.
- **첫 조각의 실패는 계약 한 곳**이다. 서버 동작은 이미 있으므로 "계약 시험이 실패한다"를 새 기능 실패로 정확히 적고, 서버 동작 시험을 새 기능 실패로 부풀리지 않는다.
- **구현에 넘기는 주의**: §3.2의 openapi 스니펫에는 `pattern`이 없지만 §3.3과 새 계약 시험은 63자·대문자·16진 밖을 거른다. 구현은 `payeeDigest`에 `pattern: '^[0-9a-f]{64}$'`를 함께 넣어야 하고, 이 칸은 `required`에 넣지 않는다.
- Docker·kind·k6는 이 계획·시험 단계에서 쓰지 않았다. S1의 DB 통합과 S3의 브라우저 확인은 해당 조각의 구현 게이트로 미룬다.

## 리뷰

### 계획 자체 점검

| 항목 | 판정 | 근거 |
| --- | --- | --- |
| 세 항목을 이미 있는 것과 남은 것으로 나눴는가 | 통과 | §1·§2·§3. 이미 통과하는 시험을 새 기능 실패로 세지 않는다 |
| 첫 조각이 가장 작고 독립적인가 | 통과 | S2a는 openapi 한 칸+생성물+계약 시험이다. Docker·소유자 결정·서버 코드가 없다 |
| 기준 트리에서 실제로 실패하는가 | 통과(계약) | `ApprovalRequest` Zod·생성 타입에 `payeeDigest`가 없다. 실행 수는 시험 담당이 채운다 |
| A등급 역할을 지키는가 | 통과(계획) | 계획·시험·시험 리뷰·구현·구현 리뷰를 다른 세션으로 둔다. 이 커밋은 계획만 한다 |
| 정본 값을 옮겨 적지 않았는가 | 통과 | 값은 `docs/features/settlement.md` §5.1과 openapi 설명 위치만 가리킨다 |
| `payout_approval` 합치기를 몰래 넣지 않았는가 | 통과 | S2b로 분리하고 ADR-0345·소유자 결정을 조건으로 적었다 |

### 시험 리뷰

시험 리뷰 담당(opencode-f063-settle-test-review, 시험 작성자와 다른 세션)이 시험 커밋 `7b725e5cd`을 계획 §3과 정본(`docs/features/settlement.md` §5.1·§9, `docs/api/openapi.yaml` `ApprovalRequest`, `docs/review/plans/BAT-625.md` RV-02)에 대조했다(2026-12-05). **지적 0건, 시험을 고정한다.**

확인한 것:

- **계약 시험**(`packages/contracts/test/approval-payee-digest.test.ts`, 4건): 기준 트리에서 4/4가 계약 빈칸 때문에 실패한다. 64자 지문은 `parse`가 칸을 몰라 `undefined`로 버리고, `null`도 `undefined`가 되며, 63자·대문자·16진 밖은 `safeParse`가 `true`이고, `shape.payeeDigest`는 `undefined`다. 잘못된 import·필수 칸 누락 같은 시험 버그로 실패하는 것이 아니다. 시험은 계획 §3.3의 64자 소문자 16진·`null`·칸 없음·`shape` 확인을 그대로 보고, 65자까지 거르는 것은 `pattern: '^[0-9a-f]{64}$'`를 요구하는 계획의 구현 주의와 맞는다.
- **생성 타입 시험**(`packages/api-client/test/generated.test.ts`): `tsc --noEmit`이 `test/generated.test.ts(108,33): error TS2339: Property 'payeeDigest' does not exist on type 'ApprovalRequest'`로 실패한다. 계약 생성물의 빈칸이지 시험 오류가 아니다. `ApprovalRequest['payeeDigest'][]` 대입은 `string | null | undefined`를 요구해 계획 §3.2의 `payeeDigest?: string | null`과 맞고, 런타임에는 타입이 지워져 초록불이다. Zod 계약 시험과 역할이 겹치지 않는다.
- **콘솔 회귀**(`apps/console-host/src/pages/cs-approvals/model/live.test.mjs`): 새 guard 1건이 `approvalViewOf`의 `PAYOUT_BATCH` 지문 보존과 `payeeDigestOf`의 64자 소문자 16진 판정을 본다. 이미 동작하므로 새 기능 실패가 아니라 회귀 guard다. 계획 §3.3과 같다.
- **서버·제품 코드 0**: 시험 커밋 `7b725e5cd`은 위 시험 셋과 이 계획 파일만 바꿨다. `services/`·`apps/` 제품 코드, 마이그레이션, `docs/api/openapi.yaml`, 생성물은 바꾸지 않았다. 시험이 서버 동작을 고치지 않았다는 계획의 판정 기준을 만족한다.
- **과잉 제약 없음**: 64자 소문자 16진·`null`·칸 없음·패턴 거절은 계획 §3.2·§3.3과 `## 실패 확인`의 구현 주의 안이다. Zod 내부 구현·오류 문구·정렬·지문 계산식은 보지 않는다(계산식은 payment 시험 몫).
- **실행 결과(2026-12-05, Docker 없음)**: contracts `test test/approval-payee-digest.test.ts` **4/4 실패**, contracts `typecheck` **0오류**, api-client `test` **120/120 통과**, api-client `typecheck` **1오류(TS2339)**, console `node --test .../live.test.mjs` **13/13 통과**, `python -I -X utf8 tools/doc-check/check_all.py` **오류 0·경고 13 통과**. 계획의 `## 실패 확인` 수와 같다.

최종 판정: **통과(지적 0)**. 시험 커밋 `7b725e5cd`을 고정하고 구현 담당이 §3.2의 `payeeDigest` 한 칸과 두 패키지 `gen` 생성물을 더한다. 구현은 이 칸을 `required`에 넣지 않고 `pattern: '^[0-9a-f]{64}$'`를 함께 넣어야 새 계약 시험이 초록불이 된다.

### 구현 리뷰

- 2026-12-05 새 세션(`opencode-f063-settle-impl-review`, deepseek-v4.1-flash)이 구현 커밋 `ce0fe6919`을 계획 §3, 정본(`docs/features/settlement.md` §5.1·§9, `docs/api/openapi.yaml` `ApprovalRequest`, `docs/review/plans/BAT-625.md` RV-02)에 대조했다. 구현·시험을 맡지 않았고, 코드·시험은 고치지 않았다. **지적 0건.**
- **바뀐 파일**: 8개다. `docs/api/openapi.yaml`의 `ApprovalRequest.properties.payeeDigest` 한 칸과 두 패키지 생성물 7개다. `services/`·`apps/` 제품 코드, 마이그레이션, 시험, `docs/BUILD_ORDER.md`·장부·기록은 바뀌지 않았다. `git diff --name-only e20aaa44b..ce0fe6919 -- '*test*'`가 비어 있어 시험 고정점 뒤 시험 변경도 없다.
- **계약**: openapi를 파싱해 `ApprovalRequest.required`가 없고(칸은 선택), `payeeDigest`가 `type: [string, "null"]`·`pattern: '^[0-9a-f]{64}$'`·설명을 갖는 것을 확인했다. `ApprovalRequestInput`에는 칸이 없고, `PayoutBatch.payeeDigest`·`approvalDueAt`도 바뀌지 않았다. 생성 타입은 `payeeDigest?: string | null`, Zod는 `zod.string().regex(approvalRequestPayeeDigestRegExp).nullish()`다. 64자 소문자 16진·null·없음 셋을 받고, 63자·대문자·16진 밖·65자를 거른다.
- **생성물 일관성**: 계획이 예상한 네 파일 밖에 `packages/contracts/src/gen/openapi/investigations.ts`·`.../model/approvalRequestPage.zod.ts`·`packages/api-client/src/gen/endpoints/investigations/investigations.msw.ts`도 바뀌었다. `ApprovalRequest`가 부정 예매 조치 응답과 승인 목록 항목에 그대로 들어가므로 다시 만든 결과이고, 손으로 고친 흔적은 없다. `ops.msw.ts`의 승인 응답 mock 9개와 `investigations.msw.ts`의 1개가 모두 `payeeDigest`를 싣는다. 두 패키지 `gen:check`가 "생성물이 계약과 같다"로 통과했다.
- **게이트(2026-12-05, Docker·kind·k6 없음)**: contracts `test` **14파일 55/55**, contracts `typecheck` **통과**, api-client `test` **10파일 120/120**, api-client `typecheck` **통과**, contracts·api-client `gen:check` **통과**, console `live`+`wiring` **28/28**, turbo typecheck(contracts·api-client·console-host) **10/10**, `pnpm lint` **통과**, doc-check **오류 0·경고 13**, ledger `--batch F-06-3 --require` **항목 24·자동 24·빈칸 0 통과**, ops 경계 회귀 `approval-expiry-payout.test.ts` **12/12**. `roles-check`는 이 리뷰 커밋 전이라 `Review-Of: impl`이 없다고 실패했고, 이 커밋을 더한 뒤 다시 돌려 **통과**를 확인했다.
- **확인했으나 문제 없음**: 서버 `payoutApprovalView`는 이미 `PAYOUT_BATCH`에 `payeeDigest`를 싣고(`services/ops-svc/src/modules/payouts/application/payout-approvals.ts`), 계약은 그 값을 선택 칸으로 받는다. 서버 응답이 지문을 싣던 동안 계약에만 칸이 없었으므로 이번 변경은 서버 동작을 바꾸지 않는다.
- **남은 위험**: S2a는 `ApprovalRequest` 계약 한 칸만 닫는다. 15시 만료(S1)·`payout_approval` 합치기(S2b)·SCR-046 카드(S3)는 열려 있으므로 `docs/BUILD_ORDER.md` F-06-3·GAT-290 줄은 닫지 않는다. `ApprovalRequest.version` 누락도 이 조각 밖이다(계획 '열린 질문·막는 것' 4).
- **판정: 통과(지적 0).** 구현 커밋 `ce0fe6919`을 기록 단계로 넘겨도 된다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | opencode-f063-settle-plan | deepseek-v4.1-flash | 2026-12-05T21:20+09:00 | 2026-12-05T21:50+09:00 |
| test | opencode-f063-settle-test | deepseek-v4.1-flash | 2026-12-05T21:50+09:00 | 2026-12-05T21:59+09:00 |
| review | opencode-f063-settle-test-review | deepseek-v4.1-flash | 2026-12-05T22:00+09:00 | 2026-12-05T22:08+09:00 |
| impl | opencode-f063-settle-impl | deepseek-v4.1-flash | 2026-12-06T00:00+09:00 | 2026-12-06T01:00+09:00 |
| review | opencode-f063-settle-impl-review | deepseek-v4.1-flash | 2026-12-05T22:20+09:00 | 2026-12-05T22:30+09:00 |

- **A등급 역할 분리**: 계획·시험을 같은 세션이 맡지 않는다(TR-21 교훈). 시험 리뷰와 구현 리뷰는 각각 독립 세션이다. 위 시각은 계획 시점의 예상이고, 각 담당이 자기 줄을 실제 시각으로 고친다. 세션 ID도 감독이 실제 값으로 바꾼다.
- **A등급 시험 리뷰**: 이 시험 커밋은 `Role: test`이고, 시험 리뷰는 별도 세션이 `Review-Of: test` 커밋으로 남긴다. 계획·시험·리뷰를 같은 세션이 맡지 않는다.
- **첫 조각 시험 파일**: `packages/contracts/test/approval-payee-digest.test.ts`(새 파일, 3~4개), `packages/api-client/test/generated.test.ts`(1개), `apps/console-host/src/pages/cs-approvals/model/live.test.mjs`(1개). 서버·Docker 시험은 없다.
- **첫 조각 구현 범위**: `docs/api/openapi.yaml` 한 칸, `packages/contracts`·`packages/api-client` 생성물. 서비스 코드·마이그레이션 0.
- **게이트**: §3.5의 명령. Docker·kind·k6 없음. `gen:check`·typecheck·lint·doc-check·ledger·roles-check.

## 열린 질문·막는 것

1. **`payout_approval` 합치기(S2b)**: ADR-0345가 GAT-290으로 미뤘고, 기존 행 이관·payment 내부 사실 모양·화면·시험이 함께 움직인다. 소유자 결정과 ADR 개정 없이 시작하지 않는다.
2. **15시 만료의 파트너 알림(S1)**: 한 묶음에 여러 판매자가 있을 때 `PAYOUT_POSTPONED`를 판매자마다 보낼지, 묶음당 한 번 보낼지 정본이 한 문장으로 닫히지 않는다. `PayoutApprovalRecord.promoterIds`가 있는데 채우는 코드가 없어 구현 의도가 불분명하다. 소유자 확인이 필요하다.
3. **은행 공휴일 달력(S1)**: `approvalDueAt`·`nextBusinessDayOf`는 주말만 뺀다. settlement §5.1이 은행 영업일 달력의 출처를 열린 항목으로 두므로, 이 계획은 [가정]을 바꾸지 않는다.
4. **`ApprovalRequest.version` 누락(S2a 밖)**: 콘솔은 ETag/`version`을 읽지만 `ApprovalRequest` 계약에는 `version`이 없다. `payeeDigest`와 같은 종류의 계약 빈칸이므로 별도 정리 항목으로 남긴다.
5. **SCR-046 정산서 단건 조회(S3)**: d5 §7.7이 "openapi에 아직 없다"고 적은 cs_lead용 경로를 새로 만들지, 기존 `statementDispute` 모양을 재사용할지 정해야 한다. 정산 계좌·결제사 ID를 싣지 않는 경계가 핵심이다.
6. **실제 PG·브라우저·Docker**: 이 계획은 셋 다 하지 않는다. S1의 DB 통합은 구현 게이트에서 Docker 잠금을 잡고, S3의 화면은 브라우저 확인으로 남긴다. 실제 결제사 지급은 T4(별도)다.

## 기록과 다음

- 이 커밋: `docs(plan): F-06-3-settle — 정산 잔여 셋 계획 (F-06-3, GAT-290)`.
- 트레일러: `Role: plan`, `Batch-Grade: A`, `Agent-Session: opencode-f063-settle-plan`, `Agent-Model: deepseek-v4.1-flash`, `Batch: F-06-3-settle`, `Batch-Order: test-first`.
- 다음: 시험 담당이 S2a 시험을 쓰고, 시험 리뷰가 계약 실패가 맞는지 본 뒤 시험을 고정한다. 구현은 그 뒤에 openapi 한 칸과 생성물만 바꾼다. S1·S2b·S3는 각자의 조각으로 남긴다.
