# 작업 계획: lane5-cleanup-2026-12-16 — lane5-cleanup의 로컬 낮음 지적을 정리한다

- **묶음**: `lane5-cleanup-2026-12-16`(갈래 5 정리 목록의 낮음 지적 정리).
- **가지**: `feature/lane23-lane5-cleanup-2026-12-16`, 기준 `origin/develop` `858db705a`, 작업 트리 `D:/ticketpass/.claude/worktrees/lane23-lane5-cleanup-2026-12-16`.
- **등급·차례**: B(낮음 정리). 시험 먼저: 계획 → 시험 → 시험 리뷰 → 구현. `Batch-Grade`는 달지 않는다.
- **정본·근거**: `docs/lanes/lane5-cleanup.md` 171~173·176~182·236~255행, `docs/review/plans/F-07-15.md` §5·§6·§9, `docs/review/plans/F-07-16-g1.md` §5·§6, `docs/review/plans/F-06-3-ir02-impl.md` 구현 리뷰, `docs/review/plans/FIX-payout-cancel-race-2026-12-14.md` 구현 리뷰, `docs/features/transfer-refund.md` §5, `docs/features/settlement.md` §5·§7·§11, `docs/design/d5-screen-blueprint.md` §5.25, `docs/runbooks/RB-24.md`, ADR-0434·0465·0466.

## 확인한 것

- **RV0715-15(이미 고침)**: GAT-130-t1(`e266dbbac`, R-929)이 `resume-condition.ts`를 `Math.round((failures * 10_000) / calls)`로 고치고 `docs/features/transfer-refund.md:270`에 반올림·10,000분의 1 규칙을 적었으며 `event-cancellation-resume-conditions.test.ts`가 10,000/499=499bp·1,000/499=4,990bp·201/10=498bp·500bp 경계를 단언한다. 이번 묶음은 코드·시험을 바꾸지 않고 확인만 했다.
- **RV0715-16(유효, 문서만)**: `F-07-15.md` §5는 2026-11-27 시험 리뷰에서 10·5+7·8+4+1·20·1+5로 고쳐졌지만, GAT-130-t1이 재개 조건 시험을 7→8건으로 늘려 지금 실제 파일은 ops 재개 8건(ops 합계 13)·§6 실행 수 12건과 다르다. §5와 §6에 현재 수와 시점 차이를 적는다.
- **RV0715-17(부분 유효)**:
  - `CONTENT_CHANGE`의 "공연 내용이 변경되었습니다"는 `docs/design/d5-screen-blueprint.md` §5.25에 없다. d5 §5.25에 그 문구를 정본으로 더한다.
  - `Object.keys(v).some((k) => /account/i.test(k))`는 이미 `45c86323c`에서 `accountNumber`·`holderName` 정확 비교로 고쳐졌다(`apps/web/src/_pages/refund-account/model/live.test.mjs:53`). 더 바꾸지 않는다.
  - `services/payment-svc/test/settlement-receivable-actions.test.ts`에 회수 1원 경계와 없는 미수금 404 단언이 없다. 기존 시험 안에 단언을 더해 시험 수는 늘리지 않는다.
- **TR-12(유효)**: `services/core-svc/src/maintenance-tasks.ts:154`의 `kopis-report-unwired` 경고는 `kind`만 있고 `missing` 칸이 없으며, `services/core-svc/test/kopis-assembly.test.ts:36`은 `{ level: 'warn' }`만 본다. 경고에 빠진 환경 값 이름 목록 `missing`을 싣고 시험이 `kind`·`missing`을 단언하게 한다.
- **TR-13(유효, 단위 가능)**: `DrizzleReconciledLedger`(`services/payment-svc/src/modules/payment/adapters/db/drizzle-reconciled-ledger.ts:25`)와 `DrizzleTicketStats`(`services/purchase-svc/src/modules/booking/adapters/db/drizzle-ticket-stats.ts:14`)가 음수·안전 정수 밖 값을 `RangeError`로 거절하지만 직접 주입 시험이 없다. 가짜 `Database.pool.query`로 단위 시험을 더한다. core `GrpcReconciledLedger`가 잘못된 숫자 응답을 `PENDING`으로 닫는 단위 시험도 더한다. Docker·실제 PostgreSQL 통합은 쓰지 않는다.
- **TR-14(이미 고침 + 이름 정리)**: `reconciled-ledger-day.test.ts:96`과 `ticket-stats.test.ts:76`은 이미 `R-T16 ⑬ gRPC …`·`R-T16 ⑮ gRPC …` 번호를 달고 있다. 다만 payment 시험 이름의 "읽기를 부르지 않는다"는 내용(`read === 1`)과 어긋나므로 이름을 바로잡고, purchase 처리기에 유스케이스 호출 횟수 단언을 더한다(시험 수 변화 없음).
- **TR-15(유효, 문서만)**: `docs/review/plans/F-07-16-g1.md` §6 '실패 확인'은 기준 트리 0·0·10건으로 적혀 있고 최종 시험 결과는 10·8·11건이다. core 시험 파일은 11건(6+4+1 조립)이다. §6에 기준 트리 시점과 최종 시험 수를 함께 적어 헷갈리지 않게 맞춘다.
- **IR-02(유효)**: `services/ops-svc/src/modules/payouts/adapters/db/schema.ts:2` 머리말이 아직 `F-06-3-s2b 1단계`다. 판 A(0069) 기준으로 고친다.
- **IR-03(유효, 문서)**: `docs/runbooks/RB-24.md` '지급 승인 옛 표 삭제'에 0069 `approval_request_payout_batch_check` 검증이 `23514`로 멈출 때 할 일이 없다. 금액이 비었거나 음수이거나 상태가 일곱 밖인 `PAYOUT_BATCH` 행을 찾아 감사 기록과 견주고 두 사람이 고친 뒤 다시 돌린다는 한 줄을 더한다.
- **IR-04(유효)**: `services/ops-svc/src/modules/payouts/application/payout-approvals.ts:221`이 payment가 다듬은 ID가 아니라 받은 글을 감사에 싣는다. 감사에는 payment 답의 `portoneBulkPayoutId`(없으면 입력 trim)을 쓴다.
- **IR-05(유효, 시험+주석)**: `services/payment-svc/test/settlement-portone-record.test.ts`가 거절 건 본문의 "다음 포트원 묶음을 승인하지 않는다"를 단언하지 않는다. `caseOf`에 한 문장을 더한다. `services/payment-svc/src/modules/settlement/adapters/http-ops-alerts.ts:2`의 `source` 설명에 `{묶음 ID}:{일괄 지급 ID}`를 더한다.
- **payment `#finishSubmit`(유효)**: `settlements.ts:2068`의 기대 상태에 `PARTIAL_FAILED`가 있어 실행의 끝 쓰기가 `PARTIAL_FAILED`를 `SUBMITTED`로 되돌린다. 기대 상태에서 빼고 0행이면 `COMPLETED`처럼 다시 읽은 묶음을 준다. 되돌리지 않는 시험을 더한다.
- **236~255행 그 밖(확인)**:
  - **236 IR-01(유효)**: 위 `#finishSubmit`. 포트원 플랫폼 실행 중 `PARTIAL_FAILED`가 된 묶음을 `SUBMITTED`로 되돌리지 않는 시험을 더한다.
  - **237 IR-02**: 이미 닫힘(R-1068). 건드리지 않는다.
  - **238 IR-04(유효)**: ops 감사 ID trim. 시험에 빈칸 붙은 입력을 더한다.
  - **239 IR-05(유효)**: 거절 건 본문 할 일 단언과 `http-ops-alerts.ts` 머리말.
  - **241~249·251**: 토스·포트원 지급대행을 켜기 전 조건(DS-04·DS-05)과 설계 메모다. 로컬 결함 고침이 아니라 켜기 전 조건이므로 건너뛴다.
  - **253 IR-03(건너뜀)**: 포트원 '보내는 중' 닫기와 다시 실행의 줄 세우기는 포트원을 켜기 전 조건(DS-05)과 함께 잠금 순서·지급 건 시각을 설계하고 DB 통합으로 확인해야 한다. 이번 로컬 단위 정리 범위 밖으로 보고한다.
  - **254 IR-04(유효, 시험만)**: 정산건마다 새로 읽는 시계·빈 마감·`SCHEDULED`의 1시간 알림·90일 경계·겹친 포트원 정산건을 취소하지 않는 것·토스 항목 3의 CS 건 단언이 없다. 단위 시험을 더한다(동작은 읽어서 맞음을 확인).
  - **255 IR-05(유효)**: `listPayoutOverlaps`가 오래된 알림한 `REQUESTED` 200건에 새 겹침을 밀어낸다. 메모리·Drizzle 저장소가 알리지 않은 것을 먼저 주게 고치고 메모리 저장소 단위 시험을 더한다. Drizzle 질의는 실제 PostgreSQL에서 따로 돌리지 않는다.

## 고칠 방향

- **RV0715-16**: `docs/review/plans/F-07-15.md` §5 재개 조건 수를 8로, 합계·§6에 GAT-130-t1 시점 차이를 한 줄 적는다.
- **RV0715-17**: `docs/design/d5-screen-blueprint.md` §5.25에 `CONTENT_CHANGE` 배상 사유 문구를 더한다. `settlement-receivable-actions.test.ts`의 기존 회수 시험에 1원 전액 회수와 없는 미수금 404 단언을 더한다.
- **TR-12**: `coreMaintenanceTasks`의 `kopis-report-unwired` 경고에 `missing: ['PEAKET_KOPIS_URL','PEAKET_PAYMENT_GRPC_ADDR','PEAKET_PURCHASE_GRPC_ADDR']` 가운데 빠진 이름 목록을 싣는다. `kopis-assembly.test.ts`가 `kind`와 `missing`을 단언한다.
- **TR-13**: payment·purchase DB 어댑터에 가짜 `pool.query`로 음수·안전 정수 밖 숫자를 넣어 `RangeError`(`범위를 벗어났다`)를 단언하는 새 단위 시험 파일 둘, core `GrpcReconciledLedger`가 잘못된 응답 숫자를 `PENDING`과 `kopis-ledger-unavailable`(response) 경고로 닫는 새 단위 시험 파일 하나를 더한다.
- **TR-14**: payment gRPC 처리기 시험 이름을 내용과 맞게 고치고 purchase 처리기 시험에 유스케이스 호출 1회 단언을 더한다.
- **TR-15**: `docs/review/plans/F-07-16-g1.md` §6에 기준 트리 시점(0·0·10)과 최종 시점(10·8·11, core 11건=6+4+1 조립)을 함께 명시한다.
- **IR-02**: `schema.ts` 머리말을 `F-06-3-s2b2 판 A` 기준 문장으로 고친다.
- **IR-03**: `RB-24.md` 지급 승인 옛 표 삭제 절에 `23514` 제약 검증 실패 때 찾을 행과 두 사람 확인 뒤 다시 돌리는 한 줄을 더한다.
- **IR-04**: `recordPortoneExecution` 감사 payload의 `bulkPayoutId`에 `(batch.portoneBulkPayoutId ?? bulkPayoutId).trim()`을 쓴다.
- **IR-05**: `settlement-portone-record.test.ts` `caseOf`가 `다음 포트원 묶음을 승인하지 않는다`를 요구하게 한다. `http-ops-alerts.ts` 머리말에 `{묶음 ID}:{일괄 지급 ID}`를 적는다.
- **payment IR-01**: `#finishSubmit`의 `expectStatus`에서 `PARTIAL_FAILED`를 빼고, 0행이면 다시 읽은 묶음이 `COMPLETED` 또는 `PARTIAL_FAILED`일 때 그대로 준다. 포트원 플랫폼 실행 도중 묶음이 `PARTIAL_FAILED`가 되는 시험을 더한다.
- **254~255행**: 포트원 실행 시계·빈 마감·`SCHEDULED` 1시간 알림·토스 CONFIRMED 실패 CS 건 단위 시험을 더한다. `listPayoutOverlaps`는 메모리·Drizzle 모두 알림 없는 행을 먼저 정렬하고 메모리 단위 시험으로 확인한다.
- `docs/lanes/lane5-cleanup.md`의 해당 줄 닫힘은 별도 문서 묶음(`lane5-cleanup-doc-2026-12-16`)의 plan·doc·review 커밋으로 처리한다. 기록 문서(`docs/PROGRESS.md` 등)는 건드리지 않는다.

## 시험 목록

| ID | 시험(파일) | 지금 | 고침 뒤 |
| --- | --- | --- | --- |
| TR-12 | `services/core-svc/test/kopis-assembly.test.ts` | 경고 1줄·`level`만 본다 | `kind: 'kopis-report-unwired'`와 빠진 환경 이름 `missing`을 단언한다 |
| IR-01 | `services/payment-svc/test/settlement-portone-record.test.ts` | `PARTIAL_FAILED`가 `SUBMITTED`로 돌아간다 | `PARTIAL_FAILED`를 유지한다 |
| IR-05 | 같은 파일 `caseOf` | 거절 건 본문의 할 일 문장이 없다 | "다음 포트원 묶음을 승인하지 않는다"를 요구한다 |
| IR-04 | `services/ops-svc/test/payout-portone-record-refused.test.ts` | 빈칸 없는 ID만 본다 | `'  bulk-1 '` 감사에 `'bulk-1'`이 남는다 |
| RV0715-17 | `services/payment-svc/test/settlement-receivable-actions.test.ts` | 회수 1원·없는 미수금 404 없음 | 기존 시험에 1원 전액 회수와 404를 더한다 |
| TR-13 | `services/payment-svc/test/reconciled-ledger-numbers.test.ts`(새) | 없다 | 음수·안전 정수가 아닌 bigint 문자열에 `RangeError` |
| TR-13 | `services/purchase-svc/test/ticket-stats-numbers.test.ts`(새) | 없다 | 같은 범위 검사를 두 조회에 단위 시험 |
| TR-13 | `services/core-svc/test/kopis-grpc-ledger-numbers.test.ts`(새) | 없다 | 잘못된 응답 숫자를 `PENDING`·`kopis-ledger-unavailable`로 닫는다 |
| TR-14 | `reconciled-ledger-day.test.ts`·`ticket-stats.test.ts` | 이름과 내용 불일치 | gRPC 처리기 이름 정리·유스케이스 호출 1회 단언 |
| 254 IR-04 | `settlement-portone-execute.test.ts` | 정산건마다 시계를 새로 읽는 시험 없음 | 가짜 시계를 정산건마다 진행해 `updatedAt` 차이를 본다 |
| 254 IR-04 | `settlement-toss-execute.test.ts` | `submitDeadlineAt` 빈 마감 시험 없음 | 빈 마감을 지급일 22:00으로 계산해 미룬다 |
| 254 IR-04 | `settlement-recalculation.test.ts` | `SCHEDULED` 1시간 알림 시험 없음 | 1시간 −1ms/정각·한 번만 알림 |
| 254 IR-04 | `settlement-payout-overlap.test.ts`(새) | 90일 경계·겹친 포트원 취소 금지·알림 우선순위 시험 없음 | 경계 양쪽·공유 정산건 취소 0·알리지 않은 것 먼저 |
| 254 IR-04 | `settlement-payout-failure.test.ts` | CONFIRMED 실패 CS 건 없음 | 토스 항목 3: CONFIRMED 실패가 CS `PAYOUT_FAILED`를 만든다 |

- 실패를 먼저 보는 시험: TR-12(`missing` 없음), IR-01(`PARTIAL_FAILED` 되돌림), IR-04(ops 감사 빈칸 ID), IR-05(255행 알림 우선순위). 나머지는 이미 맞는 동작의 회귀 가드다.
- 구현은 시험 파일을 건드리지 않는다.

## 실패 확인

시험 담당(2026-12-16), 구현 전 트리에서 시험 변경만 넣고 돌렸다. Docker·PostgreSQL·kind·실제 결제사는 쓰지 않았다.

| 명령 | 결과 | 까닭 |
| --- | --- | --- |
| `corepack pnpm --filter @peaket/core-svc exec vitest run test/kopis-assembly.test.ts test/kopis-grpc-ledger.test.ts test/kopis-grpc-ledger-numbers.test.ts` | 3파일 18건 중 1 실패 | `kopis-assembly.test.ts` 새 단언이 `level`·`kind`만 있고 `missing`이 없는 경고를 잡는다. 나머지 17건(새 `kopis-grpc-ledger-numbers.test.ts` 포함)은 통과 |
| `corepack pnpm --filter @peaket/ops-svc exec vitest run test/payout-portone-record-refused.test.ts` | 3건 중 1 실패 | IR-04: `'  bulk-1 '` 입력이 감사 payload에 빈칸 그대로 들어간다(기대 `'bulk-1'`) |
| `corepack pnpm --filter @peaket/purchase-svc exec vitest run test/ticket-stats.test.ts test/ticket-stats-numbers.test.ts` | 2파일 14건 통과 | TR-13 purchase 어댑터 시험은 이미 맞는 검사의 회귀 가드 |
| `corepack pnpm --filter @peaket/payment-svc exec vitest run test/settlement-portone-record.test.ts test/settlement-receivable-actions.test.ts test/reconciled-ledger-day.test.ts test/reconciled-ledger-numbers.test.ts test/settlement-portone-execute.test.ts test/settlement-toss-execute.test.ts test/settlement-recalculation.test.ts test/settlement-payout-failure.test.ts test/settlement-payout-overlap.test.ts` | 9파일 154건 중 2 실패(404 단언 오류를 `slug`로 고친 뒤) | IR-01: 실행 끝 쓰기가 `PARTIAL_FAILED`를 `SUBMITTED`로 되돌린다. IR-05: 알림한 `REQUESTED` 200건이 새 겹침을 밀어내 `rows[0]`이 새 겹침이 아니다. 나머지 152건(TR-13 payment·core 숫자 시험, IR-05 거절 본문 할 일, RV0715-17 1원·404, 254행 시험 다섯)은 통과 |

- 첫 payment 실행에서 404 단언을 `type: 'not-found'`로 쓴 시험 자체 오류 1건이 나와 `ProblemError`의 `slug: 'not-found'`로 고쳤고, `settlement-receivable-actions.test.ts` 10/10 통과를 다시 확인했다.
- 이미 맞는 동작의 회귀 가드(TR-13, IR-05 본문 문장, RV0715-17, 254행 시험 다섯)는 구현 전 트리에서 통과한다.

## 리뷰

- **세션**: `lane23-lane5-review`(모델 `deepseek-v4.1-flash`), 2026-12-16 06:50 KST. 시험 커밋 `71dccd0e5`의 시험 14파일과 계획 `## 실패 확인`을 `docs/lanes/lane5-cleanup.md`·`F-07-15.md`·`F-07-16-g1.md`·`F-06-3-ir02-impl.md`·`FIX-payout-cancel-race-2026-12-14.md`·d5 §5.25와 대조했다. 시험과 제품 코드는 고치지 않았다.
- **RV0715-15·16·17**: 15는 GAT-130-t1(`e266dbbac`)이 이미 고친 것을 확인만 하고 시험을 바꾸지 않았다. 16은 계획 §5의 ops 재개 8·합계 13과 §6의 시점 주석이 실제 파일 수(ops 5+8)와 맞다. 17은 d5 §5.25에 `CONTENT_CHANGE` 문구를 더했고, 기존 `settlement-receivable-actions.test.ts` 안에 1원 전액 회수와 `slug: 'not-found'` 404를 더해 시험 수를 늘리지 않았다. `/account/i` 검사는 `45c86323c`에서 이미 정확한 키 비교로 고쳐졌다.
- **TR-12~15**: TR-12는 경고의 `kind`와 빠진 환경 이름 셋(`missing`)을 정확히 단언하고, 구현 전 기준 트리에서 `missing`이 없어 실패한다. TR-13은 payment·purchase 어댑터의 가짜 `Database.pool.query` 주입으로 음수·안전 정수 밖 값을 `RangeError`로 확인하고 core `GrpcReconciledLedger`가 같은 응답을 `PENDING`·`kopis-ledger-unavailable` 경고로 닫는 것을 단위로 본다(Docker 없음). TR-14는 이미 있던 `R-T16 ⑬/⑮ gRPC …` 번호를 유지하고 payment 이름의 어긋난 문구와 purchase 호출 횟수 단언을 고쳤다. TR-15는 계획 §6에 기준 트리 값(0·0·10)과 최종 값(10·8·11, core 11=6+4+1)을 함께 적어 시점 차이를 없앴다.
- **IR-01·02·03·04·05**: `settlement-portone-record.test.ts`의 PARTIAL_FAILED 시험은 기준 트리에서 `SUBMITTED`로 돌아가 실패하고, 고침 뒤 `PARTIAL_FAILED` 유지와 다시 읽은 묶음을 본다. `payout-portone-record-refused.test.ts`는 `'  bulk-1 '` 입력을 payment에는 그대로 보내고 감사에는 `'bulk-1'`을 요구해 기준 트리에서 실패한다. 거절 본문 `caseOf`는 "다음 포트원 묶음을 승인하지 않는다"를 필수로 본다. IR-02·03은 시험 없는 주석·런북 한 줄이라 계획에 자리를 적었다.
- **254~255행**: 정산건마다 시계를 새로 읽는 시험은 두 지급 건의 `updatedAt`이 정산건마다 3분씩 진행한 값인지 보고, 빈 마감 시험은 지급일 22:00 마감으로 미루는지, `SCHEDULED` 1시간 알림은 −1ms에 없고 정각에 한 번이며 사건 키가 같은지 본다. 90일 경계는 정각 포함·1ms 전 제외, 겹친 포트원 정산건은 공유 지급 건이 있으면 취소 0·`취소하지 못함`, 토스 CONFIRMED 실패는 CS `PAYOUT_FAILED`를 본다. 미알림 우선 시험은 알림한 `REQUESTED` 200건 뒤 새 겹침이 `rows[0]`인지 요구해 기준 트리에서 실패한다. Docker·실제 PostgreSQL·실제 결제사가 필요한 IR-03(253행)과 켜기 전 조건(241~249행) 시험은 이번에 하지 않는다.
- **다시 보기(2026-12-16)**: 시험 커밋 뒤 `@peaket/core-svc` typecheck가 `kopis-grpc-ledger-numbers.test.ts`의 `as const` 읽기 전용 튜플을 `unknown[]`에 넘기는 TS4104를 찾았다. 시험 커밋 `107cc311c`가 인자를 `readonly unknown[]`로 받고 펼쳐 넘기게 고쳤고, core typecheck가 통과한다. 고친 곳은 그 함수 시그니처뿐이며 단언 내용은 그대로다.
- **판정**: **시험 고정.** 고칠 지적이 없다. 구현 담당은 시험 파일을 건드리지 않고 계획의 고칠 방향대로 구현한다.

## 구현

- **TR-12**: `services/core-svc/src/maintenance-tasks.ts`의 `kopis-report-unwired` 경고에 `missing` 칸을 더해 `PEAKET_KOPIS_URL`·`PEAKET_PAYMENT_GRPC_ADDR`·`PEAKET_PURCHASE_GRPC_ADDR` 가운데 빠진 이름 목록을 싣는다.
- **IR-01(payment)**: `services/payment-svc/src/modules/settlement/application/settlements.ts` `#finishSubmit`의 기대 상태에서 `PARTIAL_FAILED`를 빼고, 0행일 때 다시 읽은 묶음이 `COMPLETED` 또는 `PARTIAL_FAILED`면 그대로 돌려준다.
- **IR-02**: `services/ops-svc/src/modules/payouts/adapters/db/schema.ts` 두 줄 머리말을 `F-06-3-s2b2 판 A` 기준으로 고쳤다.
- **IR-03**: `docs/runbooks/RB-24.md` 지급 승인 옛 표 삭제 절에 0069 `approval_request_payout_batch_check` 검증 `23514` 때 찾을 `PAYOUT_BATCH` 행과 두 사람 확인·재실행 한 줄을 더했다.
- **IR-04(ops)**: `services/ops-svc/src/modules/payouts/application/payout-approvals.ts` `recordPortoneExecution` 감사 payload의 `bulkPayoutId`에 `(batch.portoneBulkPayoutId ?? bulkPayoutId).trim()`을 쓴다.
- **IR-05(http-ops-alerts)**: `services/payment-svc/src/modules/settlement/adapters/http-ops-alerts.ts` 머리말 `source` 설명에 `{묶음 ID}:{일괄 지급 ID}`를 더했다.
- **IR-05(255행)**: `services/payment-svc/src/modules/settlement/adapters/memory-settlement-store.ts`와 `adapters/db/drizzle-settlement-store.ts`의 `listPayoutOverlaps`가 알리지 않은 겹침을 먼저 정렬한다. 메모리 저장소는 단위 시험으로 확인했고 Drizzle 질의는 실제 PostgreSQL에서 돌리지 않았다.
- **RV0715-15·16·17, TR-13·14·15**은 계획 커밋(정본·계획 문서 수정)과 시험 커밋(보강 시험)만으로 처리했고 제품 코드는 바꾸지 않았다.
- **건너뜀**: 253행 IR-03(포트원 '보내는 중' 닫기와 다시 실행의 경합)은 포트원을 켜기 전 조건(DS-05)과 잠금 순서 설계·실제 DB 통합 확인이 필요해 하지 않았다. 241~249행의 DS-04·DS-05 조건도 로컬 고침이 아니라 켜기 전 조건이라 건드리지 않았다.

## 검증

구현 담당(2026-12-16), 작업 트리에서 실행했다. Docker·kind·실제 결제사·실제 PostgreSQL은 쓰지 않았다.

| 명령 | 결과 |
| --- | --- |
| `corepack pnpm --filter @peaket/core-svc exec vitest run test/kopis-assembly.test.ts test/kopis-grpc-ledger.test.ts test/kopis-grpc-ledger-numbers.test.ts` | 3파일 18건 통과 |
| `corepack pnpm --filter @peaket/ops-svc exec vitest run test/payout-portone-record-refused.test.ts` | 3건 통과 |
| `corepack pnpm --filter @peaket/payment-svc exec vitest run test/settlement-portone-record.test.ts test/settlement-receivable-actions.test.ts test/reconciled-ledger-day.test.ts test/reconciled-ledger-numbers.test.ts test/settlement-portone-execute.test.ts test/settlement-toss-execute.test.ts test/settlement-recalculation.test.ts test/settlement-payout-failure.test.ts test/settlement-payout-overlap.test.ts` | 9파일 154건 통과 |
| `corepack pnpm --filter @peaket/purchase-svc exec vitest run test/ticket-stats.test.ts test/ticket-stats-numbers.test.ts` | 2파일 14건 통과 |
| `corepack pnpm exec turbo run typecheck --filter=@peaket/core-svc --filter=@peaket/ops-svc --filter=@peaket/payment-svc --filter=@peaket/purchase-svc` | 18작업 통과 |
| `corepack pnpm lint` | 종료 코드 0 |
| `python -X utf8 tools/doc-check/check_all.py` | 오류 0, 경고 23(기존) |

- Drizzle `listPayoutOverlaps`의 `orderBy` SQL은 정적으로만 검토했고 실제 PostgreSQL에서 확인하지 않았다. 253행 IR-03 경합은 포트원 켜기 전 조건과 함께 남긴다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | lane23-lane5-plan | deepseek-v4.1-flash | 2026-12-16T06:00+09:00 | 2026-12-16T06:20+09:00 |
| test | lane23-lane5-test | deepseek-v4.1-flash | 2026-12-16T06:20+09:00 | 2026-12-16T06:50+09:00 |
| review | lane23-lane5-review | deepseek-v4.1-flash | 2026-12-16T06:50+09:00 | 2026-12-16T07:00+09:00 |
| impl | lane23-lane5-impl | deepseek-v4.1-flash | 2026-12-16T07:00+09:00 | 2026-12-16T07:40+09:00 |
