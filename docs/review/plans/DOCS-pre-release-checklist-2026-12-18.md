# 작업 계획: DOCS-pre-release-checklist-2026-12-18 — 출시 전 운영 확인 체크리스트 문서 작업을 정한다

- **묶음**: `DOCS-pre-release-checklist-2026-12-18`(문서 묶음). 소유자 결정 D18-5를 마무리하고, 2026-12-18 소유자 결정 D18-1~D18-4의 출시 전 운영 확인 항목까지 한 문서에 모은다. 계획 → 문서 → 리뷰 차례의 문서 묶음이며 코드·시험·OpenAPI는 바꾸지 않는다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/ticket-cancel-refund-1217`, 가지 `docs/pre-release-checklist-2026-12-18`, 기준 `origin/develop` `85783f039`(R-1132).
- **정본·근거**: `docs/lanes/owner-decisions-2026-12-18.md` D18-1~D18-5, `docs/lanes/lane2-cleanup.md` '출시 전에 소유자에게 다시 물을 것' 5번, `docs/runbooks/RB-19.md` '결제사 취소가 나갔는지 가르기'(24~65행), `docs/features/payment.md` §4.1·§6·§8·§12, [ADR-0476](../../adr/0476-payment-reconciliation-onsale-calendar-source.md), [ADR-0477](../../adr/0477-payment-ops-tools-two-person-approval.md), `docs/review/plans/FIX-invariant-p7-refund-2026-12-18.md`, `docs/review/plans/FIX-reconciled-ledger-double-2026-12-18.md`, `docs/review/plans/FIX-daily-reconciliation-prod-2026-12-18.md`, `docs/review/plans/FEAT-payment-ops-tools-2026-12-18.md`.
- **말 풀이**: '출시 전 운영 확인 체크리스트'는 실제 운영 환경·실제 결제사 가맹 계정·실제 운영자 계정이 생긴 뒤 출시 전에 사람이 확인해야 할 항목을 모은 문서다. '보수 운영값'은 실제 값이 확인되기 전까지 더 안전한 쪽으로 정해 둔 값이라는 뜻이다. '결제사 단건 조회'는 주문 또는 결제 하나를 결제사에 물어 그 답(원문)을 보는 일이다.

## 닫을 줄

- **`docs/lanes/lane2-cleanup.md` 395행**: `- RB-19의 [가정] 값(두 번째 영업일 18시, 24시간)과 실제 토스·포트원 화면 확인.`을 `~~…~~ — **닫힘(2026-12-18, DOCS-pre-release-checklist-2026-12-18)**: …` 꼴로 닫는다. D18-5대로 24시간·두 번째 영업일 18시·영업일 10시/17시 재확인을 운영 보수값으로 확정하고 `[가정]` 표시는 유지하며, 실제 토스·포트원 가맹 계정이 생긴 뒤 콘솔 화면과 단건 조회 응답을 확인하는 항목을 `pre-release-checklist.md`(docs/review 아래)에 남겼다는 뜻을 적는다.
- **`docs/lanes/lane2-cleanup.md` 397행**: 소유자 결정 다섯 항목이 모두 처리된 상태에 맞게 문장을 고친다(1·2·3·4번은 코드 묶음으로 닫혔고 5번은 이 문서 묶음으로 닫혔다는 뜻).
- **`docs/lanes/owner-decisions-2026-12-18.md` D18-5 '다음 걸음' 칸**: `체크리스트 문서`를 `pre-release-checklist.md`(docs/review 아래)(또는 그 문서를 가리키는 짧은 말)로 바꾼다(선택).
- **`pre-release-checklist.md`(docs/review 아래) 새 문서**: 아래 '만들 문서와 절'의 절·항목을 모두 담는다.

## 만들 문서와 절

새 문서 `pre-release-checklist.md`(docs/review 아래)의 제목은 `# 출시 전 운영 확인 체크리스트`로 한다. 머리말에 무엇(출시 전 운영 환경에서 사람이 확인하는 것), 바탕(2026-12-18 소유자 결정 D18-1~D18-5, `docs/lanes/owner-decisions-2026-12-18.md`), 정본 아님(확인이 끝나면 결과를 정본·런북에 반영하고, 값이 다르면 해당 정본을 고치는 묶음을 따로 연다)을 적는다. 모든 확인 항목은 아직 확인하지 않았으므로 `- [ ]`로 두고, 확인 결과를 미리 통과처럼 적지 않는다.

### 1. D18-5 — RB-19 [가정] 값과 실제 결제사 화면·단건 조회

- **확정한 운영 보수값(유지)**: `REQUESTED` 행을 기다리는 24시간 [가정], 처리 중·확인하지 못함의 기다림 끝인 다음 두 번째 영업일 18시 [가정], 영업일 10시·17시 [가정] 재확인. 지금은 코드·런북의 `[가정]` 표시를 그대로 둔다.
- **실제 토스·포트원 가맹 계정이 생기면 확인할 항목**:
  - [ ] **토스 상점관리자 콘솔**: 실제 결제를 찾아 '결제조회 > 가상계좌'의 '취소' 표시(전액 환불), 부분 환불 완료 표시 이름(RB-19 표의 `[확인 필요]`), '결제 취소'·'취소요청' 문구가 실제 화면에 있는지 확인한다.
  - [ ] **포트원 관리자콘솔**: '통합 조회 > 통합 결제'의 '결제 취소'(`CANCELLED`·`PARTIAL_CANCELLED`), 취소 요청이 콘솔 화면에 따로 보이는지(RB-19 표의 `[확인 필요]` — 화면에 없다는 것만으로 안 나감이라고 하지 않는다), 상태 이름을 확인한다.
  - [ ] **단건 조회 응답(토스·포트원 둘 다)**: 토스 `cancels[]`의 금액·`cancelStatus`(특히 `DONE`이 아닌 실제 상태 이름과 처리 중 표시), 포트원 `cancellations[]`의 상태(`REQUESTED`·`SUCCEEDED`·`FAILED` 등)와 결제 상태(`PAID` 등), RB-19가 말하는 `취소요청`·처리 중 표시·상태 이름이 실제 응답과 맞는지 확인한다.
  - [ ] **환급 도착·안내**: 토스 영업일 2일(의심 거래 최대 9영업일)·포트원 1~2영업일 안내, 토스 은행 실패 시 정산 담당자 메일 안내가 API로 요청한 환불에도 오는지(RB-19 54행 `[확인 필요]`) 확인한다.
  - [ ] **값 확인 결과**: 24시간, 두 번째 영업일 18시, 영업일 10시/17시 재확인을 실제 화면·응답으로 확인해 같으면 `[가정]`·`[확인 필요]` 표시를 정본·런북에서 걷거나 값으로 바꾸고, 다르면 `docs/features/payment.md` §6·§12, `docs/runbooks/RB-19.md`, payment-svc의 24시간 상수(`RECON_STALE_CANCEL_MS`, `REFUND_RESEND_MIN_AGE_MS`)와 그 시험(`payment-reconciliation.test.ts`, `payment-tools.test.ts` 등)을 함께 고치는 묶음을 연다.

### 2. D18-1 — 운영 일일 대사(온세일 일정 어댑터) 켜짐 확인

- [ ] **운영 배포 값**: 출시 때 만드는 운영 격리 값 파일(`deploy/envs/prod/payment-svc.yaml`)에 `PEAKET_CORE_HTTP_URL=http://core-svc:8080`(서비스·릴레이 공통. 최상위 `env` 또는 `outboxRelay.env`)과 `outboxRelay.enabled` 켬을 넣는다. 기본 값 파일 `deploy/workloads/payment-svc/values.yaml`의 최상위 `env.PEAKET_CORE_HTTP_URL`이 서비스·릴레이에 함께 가고 `service.env`와 이름이 겹치지 않는지 확인한다.
- [ ] **내부 토큰·통신**: 릴레이 파드가 `payment-svc-secrets`의 `PEAKET_INTERNAL_TOKEN`을 받고 core-svc `GET /internal/v1/events/onsale-opens`를 호출할 수 있는지 확인한다(메시는 payment-svc→core-svc를 이미 허용).
- [ ] **정비 일 등록**: 운영 릴레이 시작 로그에 `payment-reconciliation` 정비 일이 등록되고, 주소 없음 경고(`payment-reconciliation-calendar`)가 나오지 않는지 확인한다. 경고가 나오면 운영 값의 `PEAKET_CORE_HTTP_URL`·릴레이 켬·토큰을 먼저 본다.
- [ ] **첫 실행**: KST 00:10 뒤 첫 실행이 시작되는지 확인한다. 대형·중형 온세일 창([오픈 − 10분, 오픈 + 60분))에 걸리면 10분 뒤로 미뤄지고 04시대에는 창 안이어도 시작하며, 일정 읽기 실패 시 `payment-reconciliation-calendar` 경고 한 줄 뒤 일정 없음으로 돈다. 실행 결과(`reconciliation_run`·지표·경보)로 확인한다. 근거: ADR-0476, payment §8.

### 3. D18-2 — 운영 결제 도구 셋 활성화 확인

- [ ] **운영 배포 값**: ops-svc에 `PEAKET_PAYMENT_HTTP_URL=http://payment-svc:8080`, payment-svc 서비스에 `PEAKET_OPS_HTTP_URL=http://ops-svc:8080`(릴레이에는 필요 없음)과 각 내부 토큰(`ops-svc-secrets`·`payment-svc-secrets`)이 있는지 확인한다. `deploy/envs/prod` 값 파일이 `service.env`를 덮어쓰면 두 URL을 함께 넣는다.
- [ ] **게이트웨이 경로**: gw-ops에 `/v1/ops/payment-tools` PathPrefix 경로가 반영되고(`deploy/gateways/gw-ops.routes.yaml`), `GET /v1/ops/payment-tools/pg-lookups`, `POST /v1/ops/payment-tools/refund-resends`, `POST /v1/ops/payment-tools/ledger-corrections`가 ops 인증으로 닿는지 확인한다.
- [ ] **운영자 계정 권한·화면**: 실제 운영자 계정으로 SCR-046(`/cs/approvals`)을 열어 `operator`·`commander`만 결제 도구 패널과 승인 카드를 보고 `cs_agent`·`cs_lead`·`viewer`는 못 쓰는지(403/숨김) 확인한다. 단건 조회는 `no-store`, 민감 키 `[REDACTED]`, 32KiB 넘으면 원문 대신 요약(`rawTruncated`)이고 열람 감사 실패 시 503으로 닫히는지 본다.
- [ ] **2인 승인·재인증 흐름**: 실제 admin 계정 둘로 요청자(`operator`·`commander`)가 사유 1~2,000자와 `Idempotency-Key`를 붙여 환불 재전송·원장 정리를 요청하고, 다른 `commander`가 `/cs/approvals/{approvalId}`에서 패스키 재인증(`act=APPROVAL`)으로 승인·실행하는지 확인한다. 요청자 본인 승인·반려 불가, 반려는 `PENDING_APPROVAL`에서만 사유 필수, 철회 없음, 같은 취소 행 열린 요청 409, 같은 초안 같은 키·바뀐 초안 새 키를 본다.
- [ ] **감사 체인·결과 기록**: `PAYMENT_OPS_REQUESTED`·`PAYMENT_OPS_EXECUTING`·`PAYMENT_OPS_APPROVED`·`PAYMENT_OPS_FAILED`·`PAYMENT_OPS_REJECTED`·`PAYMENT_TOOL_LOOKUP_VIEWED`가 감사 체인에 남고 사유 글·결제사 원문·개인정보는 감사 payload에 없는지 확인한다. 승인 `DONE`은 도구 동작 반영(재장전·기록) 뜻이지 결제사 돈의 최종 도착이 아님을 확인한다. 근거: ADR-0477, payment §4.1·§8, RB-19.

### 4. D18-3·D18-4 — Docker/CI 환경 PostgreSQL 통합 확인(이번 세션 미실행)

이번 세션(2026-12-18) PC에는 Docker가 없어 아래 실제 PostgreSQL 통합 시험을 돌리지 못했다. 합치기 전 또는 출시 전에 Docker/CI 환경에서 모두 돌려 통과를 확인한다.

- [ ] **D18-3 불변식 검사 P7·P8**: `services/invariant-checker` 통합 시험(`test-int/invariants.int.test.ts`, `test-int/payment-migrated.int.test.ts`)과 `services/v0-monolith` 통합 시험(`test-int/invariants.int.test.ts`)을 돌려 불변식 19개 기준선(Q1·Q2, S1~S4, P1~P8, M1~M5)과 P7(취소 행↔결제 원장 이중 환불·덜 준 환불)·P8(결제사 취소 합↔결제 원장) 통과, v0 검사 뷰의 새 칸(`payment.cancelled_amount=0`·`failure_category=null`, 빈 `order_cancellation.refund_amount`)을 확인한다.
- [ ] **D18-4 대사 완료 원장**: `services/payment-svc` 통합 시험 `test-int/reconciled-ledger-day.int.test.ts`(13개)와 payment-svc 통합 전체를 돌려 표시용 `CANCELED` 행이 환급 건수·금액에 두 번 세어지지 않고 같은 환급이 한 번만, 실제 환급 날짜에만 세어지는지 확인한다. payment-svc·purchase-svc·core-svc 원본을 띄우는 ops-svc 통합 시험도 돌린다(CLAUDE.md).
- [ ] **D18-1·D18-2 마이그레이션·제약·동시성**: Docker/CI에서 payment-svc·purchase-svc·core-svc·ops-svc 통합 시험 전체를 돌린다. 특히 새 마이그레이션 넷(ops `0070_payment_ops_tools.sql`, payment `0044_payment_ops_correction.sql`, purchase `0051_refund_ops.sql`, core `0085_merch_refund_ops.sql`)의 CHECK·부분 유일 인덱스(`payment_ops_action_open_uq`)·`payment_ops_correction(payment_id, cancellation_id, attempt)` 유일·도메인 op 표 PK·권한(RLS 포함)을 확인하고, 같은 승인 두 번 승인·실행 두 번, 같은 취소 행 다른 키 요청 두 번, 같은 `approvalId` 원장 보정 두 번이 실제 PostgreSQL 잠금에서 한 번만 반영되는지 확인한다.
- [ ] **정적 검사**: `node tools/ci/migration-check.mjs check`, `node tools/ci/app-role-grants.mjs check`를 통과시킨다.
- [ ] 돌릴 명령(예시):
  ```bash
  corepack pnpm --filter @peaket/invariant-checker test:integration
  corepack pnpm --filter @peaket/v0-monolith test:integration test-int/invariants.int.test.ts
  corepack pnpm --filter @peaket/payment-svc test:integration
  corepack pnpm --filter @peaket/ops-svc test:integration
  corepack pnpm --filter @peaket/purchase-svc test:integration
  corepack pnpm --filter @peaket/core-svc test:integration
  node tools/ci/migration-check.mjs check
  node tools/ci/app-role-grants.mjs check
  ```

## 정본 연결 고침

문서 담당이 아래를 함께 고친다. `[가정]` 표시는 확인이 끝날 때까지 유지한다.

| 파일 | 고칠 것 |
| --- | --- |
| `pre-release-checklist.md`(docs/review 아래)(새) | 위 1~4절과 머리말 |
| `docs/runbooks/RB-19.md` | 앞머리 또는 44~65행 부근에 `pre-release-checklist.md`(docs/review 아래)를 가리키는 짧은 한 줄을 더한다(출시 전 실제 화면·단건 조회로 `[가정]`·`[확인 필요]` 값을 확인하는 절차). 25·50·51·54·57·73행 등의 `[가정]`·`[확인 필요]` 표시와 절차는 그대로 둔다 |
| `docs/features/payment.md` §12 | D18-5의 24시간·두 번째 영업일 18시·영업일 10시/17시 값은 운영 보수값으로 확정했고 `[가정]` 표시는 유지하며, 실제 토스·포트원 화면·단건 조회 확인은 `pre-release-checklist.md`(docs/review 아래)에서 추적한다는 문장을 더한다(§6의 `[가정]` 표시는 유지) |
| `docs/lanes/lane2-cleanup.md` | 395행 항목 5를 `~~…~~ — **닫힘(2026-12-18, DOCS-pre-release-checklist-2026-12-18)**: …`로 닫고, 397행의 '5번은 결정만 되었으며…' 문장을 다섯 항목 모두 닫힘에 맞게 고친다 |
| `docs/lanes/owner-decisions-2026-12-18.md` | D18-5 '다음 걸음' 칸을 `pre-release-checklist.md`(docs/review 아래)로 바꾼다(선택) |

## 하지 않는 것

- 제품 코드·시험·OpenAPI·계약 생성물·마이그레이션·화면은 바꾸지 않는다. 새 ADR도 만들지 않는다(RB-19·payment §12 문장 정리와 체크리스트 문서만).
- 실제 토스·포트원 계정이 없으므로 확인하지 못한 화면·응답을 확인한 것처럼 적거나 체크박스를 미리 `[x]`로 두지 않는다.
- 체크리스트 확인 결과가 정본 값과 다를 때 코드 상수·시험을 고치는 일은 별도 코드 묶음으로 남긴다.
- 계획 파일 담당 표에는 문서·리뷰 담당이 자기 줄을 더하고, 리뷰 담당이 `## 리뷰` 절을 채운다.

## 리뷰

리뷰 담당 `pre-release-doc-1218-review`, 기준 계획 `e4fb7e7b4`·문서 커밋 `79ce63aa0`(`git diff e4fb7e7b4..79ce63aa0`). 바뀐 파일은 `docs/review/pre-release-checklist.md`(새), `docs/runbooks/RB-19.md`, `docs/features/payment.md` §12, `docs/lanes/lane2-cleanup.md`, `docs/lanes/owner-decisions-2026-12-18.md` 다섯이다. 정본·근거는 `docs/lanes/owner-decisions-2026-12-18.md` D18-1~D18-5, `docs/runbooks/RB-19.md`, `docs/features/payment.md` §4.1·§6·§8·§12, ADR-0476, ADR-0477, `docs/verification.md` §2.5, 앞선 세션의 계획 파일(`FIX-invariant-p7-refund-2026-12-18.md`·`FIX-reconciled-ledger-double-2026-12-18.md`·`FIX-daily-reconciliation-prod-2026-12-18.md`·`FEAT-payment-ops-tools-2026-12-18.md`), 코드·배포 값(`services/payment-svc` 상수·시험, `services/*/migrations`, `deploy/workloads/payment-svc/values.yaml`, `deploy/workloads/ops-svc/values.yaml`, `deploy/gateways/gw-ops.routes.yaml`, `tools/ci`)다.

### 확인했으나 문제 없음

1. **체크리스트 문서(`docs/review/pre-release-checklist.md`)**: 머리말에 무엇·바탕·정본 아님·말 풀이·아직 하지 않은 것을 적었고, 정본이 아님과 확인 결과가 다를 때 별도 코드 묶음을 연다는 경계가 분명하다. 실제 비밀 값·계정 값(토큰·비밀번호·계좌번호·운영자 이메일)은 없고 서비스 이름·환경 변수 이름·가이드 URL만 있다. 확인 항목 19개는 모두 `- [ ]`이고 `[x]`는 없다.
2. **D18-5 실제 결제사 확인 항목**: 토스 상점관리자 콘솔('결제조회 > 가상계좌'의 '취소', 부분 환불 완료 표시 이름 `[확인 필요]`, '결제 취소'·'취소요청'), 포트원 관리자콘솔('통합 조회 > 통합 결제'의 '결제 취소' `CANCELLED`·`PARTIAL_CANCELLED`, 처리 중 취소 요청 표시 유무 `[확인 필요]`), 단건 조회 응답(토스 `cancels[]`·`cancelStatus`의 `DONE` 아닌 상태 이름과 처리 중 표시, 포트원 `cancellations[]`의 `REQUESTED`·`SUCCEEDED`·`FAILED` 등과 `PAID`), 환급 도착 일수(토스 영업일 2일·최대 9영업일, 포트원 1~2영업일), 토스 은행 실패 메일 안내가 API 요청 환불에도 오는지가 모두 RB-19 49~59행·56행의 내용과 맞는다. 24시간·두 번째 영업일 18시·영업일 10시·17시는 운영 보수값으로 확정하되 `[가정]` 표시를 유지한다고 적었고, 값이 다를 때 고칠 곳(payment §6·§12, RB-19, `RECON_STALE_CANCEL_MS`=`reconciliation.ts` 86,400,000ms, `REFUND_RESEND_MIN_AGE_MS`=`payment-tools.ts` 24h, `payment-reconciliation.test.ts`·`payment-tools.test.ts` 등)이 실제 상수·시험 파일과 맞다.
3. **D18-1·D18-2 운영 확인 항목**: 운영 값 파일 `deploy/envs/prod/payment-svc.yaml`(아직 없음, ADR-0476 결정 6·ADR-0477 남는 몫)·최상위 `env.PEAKET_CORE_HTTP_URL`·`outboxRelay.enabled`·`service.env` 중복 금지, `payment-svc-secrets`의 `PEAKET_INTERNAL_TOKEN`, `deploy/workloads/ops-svc/values.yaml`의 `PEAKET_PAYMENT_HTTP_URL`와 `ops-svc-secrets`, payment-svc `service.env.PEAKET_OPS_HTTP_URL`, gw-ops의 `/v1/ops/payment-tools` PathPrefix와 세 경로(`pg-lookups`·`refund-resends`·`ledger-corrections`), SCR-046 역할(`operator`·`commander`만, `cs_agent`·`cs_lead`·`viewer` 403/숨김), `no-store`·`[REDACTED]`·32KiB 초과 `rawTruncated`·열람 감사 실패 503, 사유 1~2,000자(openapi `minLength: 1`·`maxLength: 2000`), 요청자≠다른 `commander`, 패스키 재인증 `act=APPROVAL`, `PENDING_APPROVAL`에서만 반려·철회 없음·열린 요청 409, 감사 사건 여섯(`PAYMENT_OPS_REQUESTED`·`EXECUTING`·`APPROVED`·`FAILED`·`REJECTED`·`PAYMENT_TOOL_LOOKUP_VIEWED`), `DONE`의 뜻이 모두 ADR-0476·ADR-0477·RB-19와 맞는다.
4. **D18-3·D18-4 Docker/CI 확인 항목**: 이번 세션에 Docker가 없어 실행하지 못했다는 사실을 숨기지 않았고, 불변식 19개(Q1·Q2, S1~S4, P1~P8, M1~M5)와 P7·P8의 뜻, v0 검사 뷰의 새 칸(`payment.cancelled_amount=0`·`failure_category=null`, 빈 `order_cancellation.refund_amount`), `services/payment-svc/test-int/reconciled-ledger-day.int.test.ts`의 시험 13개, 새 마이그레이션 넷(ops `0070_payment_ops_tools.sql`의 `payment_ops_action_open_uq` 부분 유일 인덱스, payment `0044_payment_ops_correction.sql`의 `(payment_id, cancellation_id, attempt)` 유일, purchase `0051_refund_ops.sql`·core `0085_merch_refund_ops.sql`의 기본 키·CHECK·권한·RLS)과 정적 검사·통합 명령의 패키지 이름과 `test:integration` 스크립트가 실제 파일·`docs/verification.md` §2.5·계획 파일과 맞는다.
5. **정본·기록 연결**: `docs/runbooks/RB-19.md`는 22행에 체크리스트를 가리키는 문단 하나만 더했고 기존 절차와 `[가정]`·`[확인 필요]` 표시(27·51·52·53·56·59·75행 등)는 그대로다. `docs/features/payment.md` §12는 D18-5 문장 한 줄만 더했고 기존 `[가정]` 표시와 §6은 바뀌지 않았다. `docs/lanes/lane2-cleanup.md` 395행은 `~~…~~ — **닫힘(2026-12-18, DOCS-pre-release-checklist-2026-12-18)**: …` 꼴로 닫혔고 397행 요약이 다섯 항목 닫힘에 맞게 고쳐졌으며 399~400행 낮음 항목은 그대로다. `docs/lanes/owner-decisions-2026-12-18.md` D18-5 '다음 걸음' 칸은 `docs/review/pre-release-checklist.md` 1절을 가리킨다.
6. **검사**: `python -I -X utf8 tools/doc-check/check_all.py` 오류 0·경고 20, `node tools/ci/ledger.mjs --check` 장부 맞음, `node tools/ci/records.mjs --check` 기록 표 맞음, `git diff --check` 이상 없음, `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` 이 리뷰 커밋을 포함한 범위 통과.

### 참고(지적 아님)

- 체크리스트 16행은 RB-19의 은행 실패 메일 `[확인 필요]`를 `54행`으로 가리키는데, RB-19 22행에 체크리스트 안내 문단 두 줄이 들어가면서 그 문장은 56행이 되었다(옛 판 54행). 같은 `[확인 필요]` 문장이고 내용은 맞으므로 이번 판정을 막지 않는다. 다음에 그 자리를 손볼 때 줄 번호 대신 절 이름으로 고치면 좋다.

**판정: 통과. 출시 전 운영 확인 체크리스트 문서를 고정한다.**

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | pre-release-doc-1218-plan | deepseek-v4.1-flash | 2026-12-18T15:20+09:00 | 2026-12-18T15:34+09:00 |
| doc | pre-release-doc-1218-doc | deepseek-v4.1-flash | 2026-12-18T15:34+09:00 | 2026-12-18T15:46+09:00 |
| review | pre-release-doc-1218-review | deepseek-v4.1-flash | 2026-12-18T15:46+09:00 | 2026-12-18T15:54+09:00 |
