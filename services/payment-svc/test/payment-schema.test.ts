// payment DB 표 셋(payment·payment_event·payment_confirm_job)의 모양을 DB 없이 본다(docs/data.md §2 ERD·§4 '결제 표 마이그레이션', BUILD_ORDER PRF-180).
// 마이그레이션 0001(payment.failure_category, BUILD_ORDER PRF-181)과 0002(UNKNOWN 조회 칸 셋과 부분 인덱스, BUILD_ORDER PRF-182), 0003(명령 행 결제사 칸, BUILD_ORDER PRF-183), 0004(payment.pg_tx_id, BUILD_ORDER HOT-140)까지 본다.
// ① Drizzle 표 정의(schema.ts)를 getTableConfig로 읽어 정본과 같은지 보고, ② 마이그레이션 SQL(0000_payment.sql·0001_payment_failure_category.sql·0002_payment_unknown_query.sql)을 글로 읽어 표 정의 ↔ SQL 일치를 보고,
// ③ 마이그레이션 기록(meta)이 맞물리는지 본다(purchase-svc purchase-schema.test.ts와 같은 방식). 실제 PostgreSQL에 적용하는 것은 test-int가 본다.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SQL } from 'drizzle-orm';
import { getTableConfig, PgDialect, type PgTable } from 'drizzle-orm/pg-core';
import { PaymentEvent } from '@peaket/contracts/asyncapi';
import { describe, expect, test } from 'vitest';
import { payment, paymentCancel, paymentConfirmJob, paymentEvent, reconciliationDiff, reconciliationRun, reconciliationSeen, webhookReceipt, pgSwitch, eventPgConfig, paymentEntryPause, paymentEntryTrial, paymentChannelLimit, paymentPgChannelObserved } from '../src/modules/payment/adapters/db/schema.js';
import { compensationTransfer } from '../src/modules/compensation/adapters/db/schema.js';
import { partnerReceivable } from '../src/modules/settlement/adapters/db/schema.js';
import { PAYMENT_LEDGER_STATUSES } from '../src/modules/payment/domain/confirm-command.js';

const SERVICE = fileURLToPath(new URL('..', import.meta.url));
const MIGRATIONS = join(SERVICE, 'migrations');
const TAG = '0000_payment';
const TAG_0001 = '0001_payment_failure_category';
const TAG_0002 = '0002_payment_unknown_query';
const TAG_0003 = '0003_payment_confirm_job_pg';
const TAG_0004 = '0004_payment_pg_tx_id';
const TAG_0005 = '0005_payment_webhook_receipt';
const TAG_0006 = '0006_payment_query_due';
const TAG_0007 = '0007_payment_deposit_reversal';
const TAG_0008 = '0008_payment_reconciliation';
const TAG_0009 = '0009_payment_pg_selection';
const TAG_0010 = '0010_payment_entry_pause';
const TAG_0011 = '0011_payment_entry_pause_reopened';
const TAG_0012 = '0012_payment_virtual_account_allowed';
const TAG_0013 = '0013_payment_channel_limit';
const TAG_0014 = '0014_payment_cancelled_amount';
const TAG_0015 = '0015_settlement';
const TAG_0016 = '0016_receivables';
const TAG_0017 = '0017_settlement_guards';
const TAG_0018 = '0018_payment_pg_store';
const TAG_0019 = '0019_settlement_kyc_holder_names';
const TAG_0020 = '0020_settlement_statement_audit';
/** 결제 후 일반 취소 한 건 payment_cancel(BUILD_ORDER GAT-080, BAT-415 몫 P, docs/data.md payment_cancel) */
const TAG_0021 = '0021_payment_cancel';
/** 굿즈 결제의 원장 길: payment.order_kind와 event_id 널 허용(ADR-0299 결정 1, BAT-600) */
const TAG_0022 = '0022_merch_order_kind';
const ADDED_COLUMN_0022 = 'order_kind';
const ADDED_CHECKS_0022 = ['payment_order_kind_check', 'payment_order_kind_event_check'];
/** payment_cancel.fail_reason(BAT-420-rest 리뷰 반영 RV-03, docs/features/payment.md §6 '구현에서 정한 것' ④, docs/data.md payment_cancel) */
const TAG_0023 = '0023_payment_cancel_fail_reason';
/** 같은 취소 ID 시도 번호·SUPERSEDED·배상 송금 표(BAT-425, ADR-0316·0317, docs/data.md payment_cancel·compensation_transfer) */
const TAG_0024 = '0024_payment_cancel_attempt_compensation';
/** 지급 묶음 승인 감사·approval_id 부분 유일(BAT-625, ADR-0345) */
const TAG_0025 = '0025_payout_batch_approval';
const TAG_0026 = '0026_settlement_payout_agency';
// F-07-5(ADR-0368, docs/data.md statement_adjustment·settlement_statement.adjustment_amount): 정산서 수기 조정·이의 처리 칸
const TAG_0027 = '0027_settlement_adjustment_dispute';
/** 미수금 이동 기록 표 이름을 정본 receivable_movement로 바꾸고 옛 이름은 자동 갱신 뷰로 남긴다(FIX-invariant-m3, docs/data.md §4 '미수금 이동 기록 표 이름 맞추기') */
const TAG_0028 = '0028_receivable_movement_rename';
// F-07-6(ADR-0369, 계획 §5): 토스 지급대행 셀러·지급 실패 재요청·CS 건 요청·잔액 대사 표와 payout·payout_batch 칸
const TAG_0029 = '0029_settlement_toss_payout_agency';
// F-07-7(ADR-0370, 계획 §5): 정산 계좌 변경 기록·포트원 파트너·결제사 수정 대기와 포트원 사후 대사 표. 0031은 다른 갈래 몫으로 비워 둔다(docs/lanes/coord.md)
const TAG_0030 = '0030_settlement_payout_account_portone';
const TAG_0032 = '0032_settlement_portone_reconciliation';
// F-07-8(ADR-0380, 계획 §5): 회차 취소·연기 환급의 정산 다시 계산 요청·환급 훑기 표, 보류 사유·이의 결과·이동 종류를 넓힌다
const TAG_0033 = '0033_settlement_event_recalculation';
/** F-07-15: 미수금 청구·회수·손실의 멱등 기록 표와 이동 기록의 statement_id nullable */
const TAG_0034 = '0034_receivable_actions';
/** F-06-3(계획 F-06-3 §8): 지급 묶음 지급 대상 지문(payee_digest)·EXPIRED 상태·감사 EXPIRED. 다른 동결 가지와 겹치지 않게 0035~0039를 건너 0040으로 두었다 */
const TAG_0040 = '0040_f06_3_payout_batch_payee_expiry';
/** F-06-3 S1a(계획 F-06-3-s1a §2.4): 만료 재호출의 첫 답(postponed_payout_date)을 payout_batch·payout_batch_audit에 남긴다. 내용은 settlement-expiry-migration.test.ts가 본다 */
const TAG_0041 = '0041_f06_3_payout_batch_postponed';
/** F-06-3 S1b(계획 F-06-3-s1b §2.1): 만료가 실제로 지급을 미룬 판매자(postponed_promoter_ids)를 payout_batch에 남긴다. 내용은 settlement-expiry-migration.test.ts가 본다 */
const TAG_0042 = '0042_f06_3_payout_batch_postponed_promoters';
/** F-09-2-maintenance-functions: 정비 역할이 부르는 파티션 함수 둘. 표는 바꾸지 않는다. 함수의 내용은 tools/ci/partition-functions.test.mjs가 본다 */
const TAG_0043 = '0043_partition_maintenance_functions';
/** 운영 결제 도구 원장 보정 표(payment_ops_correction, FEAT-payment-ops-tools-2026-12-18) */
const TAG_0044 = '0044_payment_ops_correction';
/** 상품 항목과 처음 배송비를 정산서 전체에서 한 번만(ADR-0525 결정 4, FEAT-partner-merch-money-2026-12-23): 칸과 종류, 인덱스, 검증 */
const TAG_0045 = '0045_product_settlement_once';
const TAG_0046 = '0046_product_settlement_once_idx';
const TAG_0047 = '0047_product_settlement_once_validate';
/** 이의 제기의 멱등 키(ADR-0525 결정 5, 같은 묶음): 칸, 인덱스 */
const TAG_0048 = '0048_statement_dispute_key';
const TAG_0049 = '0049_statement_dispute_key_idx';
/** 상품 정산서를 계산한 뒤의 환급을 훑은 자리(ADR-0538, FIX-product-settlement-late-items-2026-12-24): 이름 검사 넓히기, 검증 */
const TAG_0050 = '0050_product_refund_scan';
const TAG_0051 = '0051_product_refund_scan_validate';
/** 정비 역할이 파기 기록만 Outbox에 적는 함수(ADR-0555, BAS-060) */
const TAG_0052 = '0052_erasure_record_function';
/** 금액이 다른 결제의 자동 취소를 보낸 시각(ADR-0565) */
const TAG_0063 = '0063_amount_mismatch_cancel';
/** 승인 중에 멈춘 결제 찾기(소유자 결정 D25-8 라4) */
const TAG_0064 = '0064_payment_stuck_approval_idx';
/** 비워 둔 번호(docs/lanes/coord.md)가 있으면 그 자리를 건너 견준다. 지금은 없다(0022를 BAT-600이 채웠다) */
const RESERVED_ELSEWHERE = new Set<number>([31]);
const reservedFile = (f: string) => [...RESERVED_ELSEWHERE].some((n) => f.startsWith(`${String(n).padStart(4, '0')}_`));
/**
 * 이 서비스의 마이그레이션 번호와 태그 전부(비워 둔 번호는 뺀다). 기록·SQL 파일·스냅샷 파일을 모두 이 목록과 견준다.
 * 마이그레이션을 더하면 여기에 한 줄만 더한다. 파일이나 기록에서 만들어 내지 않는다: 이미 적용한 것의 이름이 바뀌거나 빠져도 드러나지 않는다
 */
const KNOWN_MIGRATIONS: [number, string][] = [
  [0, TAG],
  [1, TAG_0001],
  [2, TAG_0002],
  [3, TAG_0003],
  [4, TAG_0004],
  [5, TAG_0005],
  [6, TAG_0006],
  [7, TAG_0007],
  [8, TAG_0008],
  [9, TAG_0009],
  [10, TAG_0010],
  [11, TAG_0011],
  [12, TAG_0012],
  [13, TAG_0013],
  [14, TAG_0014],
  [15, TAG_0015],
  [16, TAG_0016],
  [17, TAG_0017],
  [18, TAG_0018],
  [19, TAG_0019],
  [20, TAG_0020],
  [21, TAG_0021],
  [22, TAG_0022],
  [23, TAG_0023],
  [24, TAG_0024],
  [25, TAG_0025],
  [26, TAG_0026],
  [27, TAG_0027],
  [28, TAG_0028],
  [29, TAG_0029],
  [30, TAG_0030],
  [32, TAG_0032],
  [33, TAG_0033],
  [34, TAG_0034],
  [40, TAG_0040],
  [41, TAG_0041],
  [42, TAG_0042],
  [43, TAG_0043],
  [44, TAG_0044],
  [45, TAG_0045],
  [46, TAG_0046],
  [47, TAG_0047],
  [48, TAG_0048],
  [49, TAG_0049],
  [50, TAG_0050],
  [51, TAG_0051],
  [52, TAG_0052],
  [63, TAG_0063],
  [64, TAG_0064],
  [65, '0065_mismatch_cancel_control'],
  [66, '0066_payment_mismatch_cancel_idx'],
  [67, '0067_payout_send_key'],
  [68, '0068_statement_return_fee'],
  [69, '0069_statement_return_fee_validate'],
  // ADR-0648: 매표소 단말기 상점 ONSITE를 다섯 표가 받는다. 내용은 settlement-onsite-store.test.ts가 본다
  [70, '0070_onsite_pg_store'],
  [71, '0071_onsite_pg_store_validate'],
  [72, '0072_payment_card_declined'],
  // ADR-0690·0691: 매표소 환불의 원장 정리와, 결제자 계정이 없는 배상 송금
  [74, '0074_walkup_followup'],
];
const ADDED_COLUMN_0012 = 'virtual_account_allowed';
const ADDED_COLUMN_0014 = 'cancelled_amount';
const ADDED_CHECK_0014 = 'payment_cancelled_amount_check';
const ADDED_COLUMN_0018 = 'pg_store';
const ADDED_CHECK_0018 = 'payment_pg_store_check';
const ADDED_JOB_COLUMN_0010 = 'queued_at';
const ADDED_COLUMN_0009 = 'entry_opens_at';
const ADDED_COLUMN_0004 = 'pg_tx_id';
const ADDED_COLUMN_0005 = 'query_touched_at';
const ADDED_COLUMN_0006 = 'deposit_notified_at';
const JOB_PG_CHECK = 'payment_confirm_job_pg_check';
const JOB_CLAIM_INDEX = 'payment_confirm_job_claim_idx';
const BREAKPOINT = '--> statement-breakpoint';
const dialect = new PgDialect();
const TZ = 'timestamp with time zone';

/** SQL 글을 견주기 좋게 줄인다: 표 한정자·따옴표를 지우고 따옴표 밖만 소문자로, 공백을 접고, 괄호·쉼표 둘레 공백을 없앤다(작은따옴표 안의 값은 그대로) */
function canon(s: string): string {
  return s
    .split("'")
    .map((part, i) => (i % 2 === 1 ? part : part.replace(/"[a-z_]+"\./g, '').replace(/"/g, '').replace(/\s+/g, ' ').toLowerCase().replace(/ ?([(),]) ?/g, '$1')))
    .join("'")
    .trim();
}
const sqlText = (s: SQL): string => dialect.sqlToQuery(s).sql;
const literalsOf = (s: string): string[] => [...s.matchAll(/'([^']*)'/g)].map((m) => m[1]!);

function shapeOf(table: PgTable) {
  const c = getTableConfig(table);
  return {
    name: c.name,
    columns: c.columns.map((col) => ({ name: col.name, type: col.getSQLType(), notNull: col.notNull, hasDefault: col.hasDefault, primary: col.primary })),
    primaryKeys: c.primaryKeys.map((p) => ({ name: p.getName(), columns: p.columns.map((x) => x.name) })),
    indexes: c.indexes.map((i) => ({ name: i.config.name ?? '(이름 없음)', unique: i.config.unique, columns: i.config.columns.map((x) => (x as { name: string }).name) })),
    checks: c.checks.map((k) => ({ name: k.name, expr: canon(sqlText(k.value)) })),
  };
}
const paymentShape = shapeOf(payment);
const eventShape = shapeOf(paymentEvent);
const jobShape = shapeOf(paymentConfirmJob);
const receiptShape = shapeOf(webhookReceipt);
const reconShapes = [shapeOf(reconciliationRun), shapeOf(reconciliationSeen), shapeOf(reconciliationDiff)];
const selectionShapes = [shapeOf(pgSwitch), shapeOf(eventPgConfig)];
const entryShapes = [shapeOf(paymentEntryPause), shapeOf(paymentEntryTrial)];
const limitShapes = [shapeOf(paymentChannelLimit), shapeOf(paymentPgChannelObserved)];
const cancelShape = shapeOf(paymentCancel);
const compensationShape = shapeOf(compensationTransfer);
const receivableShape = shapeOf(partnerReceivable);
const TABLES = [payment, paymentEvent, paymentConfirmJob];
const SHAPES = [paymentShape, eventShape, jobShape];
const cols = (s: ReturnType<typeof shapeOf>): [string, string, boolean][] => s.columns.map((c) => [c.name, c.type, c.notNull]);
const checkOf = (s: ReturnType<typeof shapeOf>, name: string): string => s.checks.find((k) => k.name === name)!.expr;
/** 0000이 만든 모양(0001·0002가 더한 칸·CHECK·인덱스를 뺀다) */
const ADDED_COLUMN = 'failure_category';
const ADDED_CHECK = 'payment_failure_category_check';
const ADDED_COLUMNS_0002 = ['next_query_at', 'query_attempts', 'overdue_at', 'anomaly_logged_at'];
const ADDED_INDEX_0002 = 'payment_unknown_query_idx';
const ADDED_OVERDUE_INDEX_0002 = 'payment_unknown_status_changed_idx';
const ADDED_INDEX_0005 = 'payment_pg_ref_idx';
const ADDED_CHECK_0002 = 'payment_unknown_next_query_check';
/** 0006이 0002의 잡기 인덱스·CHECK를 바꾼 이름(입금 대기까지 넓혔다, BUILD_ORDER HOT-151) */
const QUERY_DUE_INDEX = 'payment_query_due_idx';
const NEXT_QUERY_CHECK = 'payment_next_query_check';
/** 0008이 더한 payment 인덱스(대사의 원장 쪽 단계와 해시 지우기, BUILD_ORDER HOT-153) */
const RECON_INDEX_0008 = 'payment_recon_approved_idx';
const HASH_INDEX_0008 = 'payment_deposit_hash_idx';
const SHAPES_0000 = SHAPES.map((s) => ({
  ...s,
  // 0022가 order_kind를 더하고 event_id의 NOT NULL을 풀었다(0000에서 event_id는 NOT NULL이다)
  columns: s.columns.filter((c) => c.name !== 'amount_mismatch_cancel_at' && c.name !== 'mismatch_cancel_alerted_at' && c.name !== 'card_declined_at' && c.name !== ADDED_COLUMN_0022 && c.name !== ADDED_COLUMN && c.name !== ADDED_COLUMN_0004 && c.name !== ADDED_COLUMN_0005 && c.name !== ADDED_COLUMN_0006 && c.name !== ADDED_COLUMN_0009 && c.name !== ADDED_COLUMN_0012 && c.name !== ADDED_COLUMN_0014 && c.name !== ADDED_COLUMN_0018 && c.name !== ADDED_JOB_COLUMN_0010 && !ADDED_COLUMNS_0002.includes(c.name) &&  !(s.name === 'payment_confirm_job' && c.name === 'pg')).map((c) => (s.name === 'payment' && c.name === 'event_id' ? { ...c, notNull: true } : c)),
  checks: s.checks.filter((k) => !ADDED_CHECKS_0022.includes(k.name) && k.name !== ADDED_CHECK && k.name !== NEXT_QUERY_CHECK && k.name !== JOB_PG_CHECK && k.name !== ADDED_CHECK_0014 && k.name !== ADDED_CHECK_0018),
  // 0003이 잡기 색인을 바꾼다(0000은 next_attempt_at 하나짜리다)
  indexes: s.name === 'payment_confirm_job' ? [{ name: 'payment_confirm_job_next_idx', unique: false, columns: ['next_attempt_at'] }] : s.indexes.filter((i) => i.name !== 'payment_accepted_status_changed_idx' && i.name !== 'payment_mismatch_cancel_idx' && i.name !== QUERY_DUE_INDEX && i.name !== ADDED_OVERDUE_INDEX_0002 && i.name !== ADDED_INDEX_0005 && i.name !== RECON_INDEX_0008 && i.name !== HASH_INDEX_0008),
}));

describe('표 정의(schema.ts)', () => {
  test('PRF180_표는 payment·payment_event·payment_confirm_job 셋이고 기본 스키마에 있다', () => {
    expect(SHAPES.map((s) => s.name)).toEqual(['payment', 'payment_event', 'payment_confirm_job']);
    for (const t of TABLES) expect(getTableConfig(t).schema).toBeUndefined();
  });

  test('PRF180_payment의 열 이름·종류·널 허용이 ERD와 같다', () => {
    expect(cols(paymentShape)).toEqual([
      ['id', 'uuid', true],
      ['order_id', 'uuid', true],
      // 굿즈(MERCH)는 회차 칸이 비어 있다(ADR-0299 결정 1)
      ['event_id', 'uuid', false],
      ['order_kind', 'text', true],
      ['attempt_id', 'uuid', true],
      ['attempt_no', 'integer', true],
      ['pg', 'text', true],
      ['pg_store', 'text', true],
      ['pg_payment_ref', 'text', true],
      ['pg_confirm_token', 'text', false],
      ['deposit_secret_hash', 'bytea', false],
      ['amount', 'integer', true],
      ['cancelled_amount', 'integer', true],
      ['status', 'text', true],
      ['deposit_due_at', TZ, false],
      ['deposit_notified_at', TZ, false],
      ['virtual_account_no', 'text', false],
      ['virtual_account_bank', 'text', false],
      ['idempotency_key', 'text', true],
      ['payment_method_ref', 'text', false],
      ['card_bin', 'text', false],
      ['authenticated_at', TZ, true],
      ['created_at', TZ, true],
      ['approved_at', TZ, false],
      ['status_changed_at', TZ, true],
      ['failure_category', 'text', false],
      ['next_query_at', TZ, false],
      ['query_attempts', 'integer', true],
      ['overdue_at', TZ, false],
      ['anomaly_logged_at', TZ, false],
      ['pg_tx_id', 'text', false],
      ['query_touched_at', TZ, false],
      ['entry_opens_at', TZ, false],
      ['virtual_account_allowed', 'boolean', false],
      ['amount_mismatch_cancel_at', TZ, false],
      ['mismatch_cancel_alerted_at', TZ, false],
      ['card_declined_at', TZ, false],
    ]);
  });

  test('P-T16_리뷰 고침 H4: 결제 시도를 묶는 pg_tx_id는 비울 수 있는 글 칸이고 기본값이 없다 [ASVS v5.0.0-2.2.3]', () => {
    expect(cols(paymentShape)).toContainEqual(['pg_tx_id', 'text', false]);
    expect(paymentShape.columns.find((c) => c.name === 'pg_tx_id')?.hasDefault).toBe(false);
  });

  test('PRF180_payment_event의 열이 ERD와 같다', () => {
    expect(cols(eventShape)).toEqual([
      ['payment_id', 'uuid', true],
      ['seq', 'bigint', true],
      ['event_key', 'uuid', true],
      ['type', 'text', true],
      ['exported', 'boolean', true],
      ['occurred_at', TZ, true],
    ]);
  });

  test('PRF180_payment_confirm_job의 열이 ERD와 같다(임대 두 칸만 비울 수 있다)', () => {
    expect(cols(jobShape)).toEqual([
      ['payment_id', 'uuid', true],
      ['pg', 'text', true],
      ['next_attempt_at', TZ, true],
      ['lease_owner', 'text', false],
      ['lease_until', TZ, false],
      ['attempts', 'integer', true],
      ['queued_at', TZ, false],
      ['created_at', TZ, true],
    ]);
  });

  test('PRF180_P-T56_기본값은 payment.order_kind·pg_store·cancelled_amount·created_at·query_attempts·job.attempts·job.created_at뿐이다', () => {
    const withDefault = SHAPES.flatMap((s) => s.columns.filter((c) => c.hasDefault).map((c) => `${s.name}.${c.name}`));
    expect(withDefault).toEqual(['payment.order_kind', 'payment.pg_store', 'payment.cancelled_amount', 'payment.created_at', 'payment.query_attempts', 'payment_confirm_job.attempts', 'payment_confirm_job.created_at']);
  });

  test('PRF180_기본 키는 payment.id·payment_event(payment_id, seq)·payment_confirm_job.payment_id다', () => {
    expect(paymentShape.columns.filter((c) => c.primary).map((c) => c.name)).toEqual(['id']);
    expect(eventShape.primaryKeys.map((p) => p.columns)).toEqual([['payment_id', 'seq']]);
    expect(jobShape.columns.filter((c) => c.primary).map((c) => c.name)).toEqual(['payment_id']);
  });

  test('P-T53_주문당 결제 1건은 payment.order_id 유일 인덱스가 정한다 [ASVS v5.0.0-2.3.4]', () => {
    expect(paymentShape.indexes.filter((i) => i.unique)).toEqual([{ name: 'payment_order_id_key', unique: true, columns: ['order_id'] }]);
  });

  test('PRF180_PRF182_인덱스는 정본의 일곱뿐이다(쓰기가 많은 표라 아낀다, 승인 명령과 UNKNOWN 조회는 잡기 인덱스, 1시간 표시는 상태 쓸기 인덱스, 웹훅은 참조 찾기 인덱스, 대사의 원장 쪽과 해시 지우기는 부분 인덱스)', () => {
    expect(paymentShape.indexes).toEqual([
      { name: 'payment_order_id_key', unique: true, columns: ['order_id'] },
      { name: QUERY_DUE_INDEX, unique: false, columns: ['next_query_at'] },
      { name: ADDED_OVERDUE_INDEX_0002, unique: false, columns: ['status_changed_at'] },
      { name: 'payment_accepted_status_changed_idx', unique: false, columns: ['status_changed_at'] },
      { name: 'payment_mismatch_cancel_idx', unique: false, columns: ['amount_mismatch_cancel_at'] },
      { name: ADDED_INDEX_0005, unique: false, columns: ['pg', 'pg_payment_ref'] },
      { name: RECON_INDEX_0008, unique: false, columns: ['pg', 'approved_at', 'id'] },
      { name: HASH_INDEX_0008, unique: false, columns: ['approved_at'] },
    ]);
    expect(eventShape.indexes).toEqual([]);
    expect(jobShape.indexes).toEqual([{ name: JOB_CLAIM_INDEX, unique: false, columns: ['pg', 'next_attempt_at', 'payment_id'] }]);
  });

  test('P-T53_이력과 승인 명령은 결제에 외래 키를 건다(결제 없는 행이 남지 않는다) [ASVS v5.0.0-2.3.3]', () => {
    for (const t of [paymentEvent, paymentConfirmJob]) {
      const fks = getTableConfig(t).foreignKeys.map((f) => f.reference());
      expect(fks).toHaveLength(1);
      expect(fks[0]!.columns.map((c) => c.name)).toEqual(['payment_id']);
      expect(getTableConfig(fks[0]!.foreignTable).name).toBe('payment');
      expect(fks[0]!.foreignColumns.map((c) => c.name)).toEqual(['id']);
    }
    expect(getTableConfig(payment).foreignKeys).toEqual([]);
  });

  test('PRF180_status CHECK는 도메인의 일곱 값과 같은 값·같은 차례다', () => {
    expect(literalsOf(checkOf(paymentShape, 'payment_status_check'))).toEqual([...PAYMENT_LEDGER_STATUSES]);
    expect(PAYMENT_LEDGER_STATUSES).toEqual(['ACCEPTED', 'AWAITING_DEPOSIT', 'APPROVED', 'UNKNOWN', 'FAILED', 'PARTIAL_CANCELED', 'CANCELED']);
  });

  test('P-T53_CHECK가 결제사 셋·금액 양수·시도 순번을 막는다 [ASVS v5.0.0-2.2.1]', () => {
    expect(literalsOf(checkOf(paymentShape, 'payment_pg_check'))).toEqual(['TOSS', 'PORTONE', 'SIMULATOR']);
    expect(checkOf(paymentShape, 'payment_amount_check')).toBe('amount > 0');
    expect(checkOf(paymentShape, 'payment_attempt_no_check')).toBe('attempt_no >= 1');
  });

  test('PRF180_payment_method_ref와 card_bin은 함께 있거나 함께 빈다, 순번과 시도 횟수의 범위도 CHECK다', () => {
    expect(checkOf(paymentShape, 'payment_method_ref_card_bin_check')).toBe('(payment_method_ref is null)=(card_bin is null)');
    expect(checkOf(eventShape, 'payment_event_seq_check')).toBe('seq >= 1');
    expect(checkOf(jobShape, 'payment_confirm_job_attempts_check')).toBe('attempts >= 0');
  });

  test('PRF181_failure_category CHECK는 분석용 실패 범주 일곱 값이고 asyncapi PaymentEvent와 같은 값이다(입금 전 취소, 0007)', () => {
    const values = literalsOf(checkOf(paymentShape, ADDED_CHECK));
    expect(values).toEqual(['CARD_DECLINED', 'USER_ABORTED', 'VALIDATION', 'EXPIRED', 'PG_ERROR', 'THROTTLED', 'DEPOSIT_CANCELED']);
    expect(values).toEqual(PaymentEvent.shape.failureCategory.unwrap().options);
  });

  test('PRF181_failure_category는 비울 수 있고(FAILED일 때만 채운다) 기본값이 없다', () => {
    expect(paymentShape.columns.find((c) => c.name === ADDED_COLUMN)).toEqual({ name: 'failure_category', type: 'text', notNull: false, hasDefault: false, primary: false });
  });

  test('P-T36_단독 조회 인덱스는 UNKNOWN·입금 대기와 조회를 건 FAILED·APPROVED 행만 담는 부분 인덱스다(0006·0007)', () => {
    const idx = getTableConfig(payment).indexes.find((i) => i.config.name === QUERY_DUE_INDEX)!;
    expect(canon(sqlText(idx.config.where!))).toBe("status in('UNKNOWN','AWAITING_DEPOSIT')or(status in('FAILED','APPROVED')and next_query_at is not null)");
  });

  test('P-T3_UNKNOWN 조회 칸 셋: next_query_at·overdue_at은 비울 수 있고 query_attempts는 기본 0이다', () => {
    const col = (name: string) => paymentShape.columns.find((c) => c.name === name)!;
    expect(col('next_query_at')).toEqual({ name: 'next_query_at', type: TZ, notNull: false, hasDefault: false, primary: false });
    expect(col('overdue_at')).toEqual({ name: 'overdue_at', type: TZ, notNull: false, hasDefault: false, primary: false });
    expect(col('query_attempts')).toEqual({ name: 'query_attempts', type: 'integer', notNull: true, hasDefault: true, primary: false });
  });

  test('P-T3_리뷰 고침 M4: anomaly_logged_at은 비울 수 있고 기본값이 없다', () => {
    expect(paymentShape.columns.find((c) => c.name === 'anomaly_logged_at')).toEqual({ name: 'anomaly_logged_at', type: TZ, notNull: false, hasDefault: false, primary: false });
  });

  test('P-T3_리뷰 고침 M7: 1시간 표시 인덱스는 UNKNOWN 행의 status_changed_at만 담는 부분 인덱스다', () => {
    const idx = getTableConfig(payment).indexes.find((i) => i.config.name === 'payment_unknown_status_changed_idx')!;
    expect(idx.config.columns.map((x) => (x as { name: string }).name)).toEqual(['status_changed_at']);
    expect(canon(sqlText(idx.config.where!))).toBe("status = 'UNKNOWN'");
  });

  test('P-T3_P-T36_UNKNOWN과 입금 대기 행은 다음 조회 시각 없이 있을 수 없다(CHECK, 0006) [ASVS v5.0.0-2.3.3]', () => {
    expect(checkOf(paymentShape, NEXT_QUERY_CHECK)).toBe("status not in('UNKNOWN','AWAITING_DEPOSIT')or next_query_at is not null");
  });

  test('PRF181_PRF182_PRF183_CHECK 제약은 0000의 일곱에 0001의 failure_category, 0002의 다음 조회 시각, 0003의 명령 행 결제사를 더한 열뿐이다', () => {
    expect(SHAPES.flatMap((s) => s.checks.map((k) => k.name))).toEqual([
      NEXT_QUERY_CHECK,
      'payment_status_check',
      'payment_pg_check',
      ADDED_CHECK_0018,
      ...ADDED_CHECKS_0022,
      'payment_amount_check',
      ADDED_CHECK_0014,
      'payment_attempt_no_check',
      'payment_method_ref_card_bin_check',
      'payment_failure_category_check',
      'payment_event_seq_check',
      'payment_confirm_job_attempts_check',
      JOB_PG_CHECK,
    ]);
  });
});

describe('마이그레이션 SQL(0000_payment.sql)', () => {
  const sqlFile = readFileSync(join(MIGRATIONS, `${TAG}.sql`), 'utf8').replace(/\r\n/g, '\n');
  const statements = sqlFile
    .split(BREAKPOINT)
    .map((s) => s.trim())
    .filter(Boolean);
  const createTable = (name: string): string => statements.find((s) => s.startsWith(`CREATE TABLE "${name}"`))!;
  const OUTBOX_MARK = '-- Outbox 부모 표(docs/data.md';
  const drizzlePart = sqlFile.slice(0, sqlFile.indexOf(OUTBOX_MARK));
  const outboxPart = sqlFile.slice(sqlFile.indexOf(OUTBOX_MARK));

  test('PRF180_문 차례는 표 셋 → 외래 키 둘 → 인덱스 둘 → Outbox다', () => {
    expect(statements.map((s) => /^(CREATE TABLE "[a-z_]+"|ALTER TABLE "[a-z_]+" ADD CONSTRAINT "[a-z_]+"|CREATE (UNIQUE )?INDEX "[a-z_]+"|--)/.exec(s)?.[0])).toEqual([
      'CREATE TABLE "payment"',
      'CREATE TABLE "payment_confirm_job"',
      'CREATE TABLE "payment_event"',
      'ALTER TABLE "payment_confirm_job" ADD CONSTRAINT "payment_confirm_job_payment_id_payment_id_fk"',
      'ALTER TABLE "payment_event" ADD CONSTRAINT "payment_event_payment_id_payment_id_fk"',
      'CREATE UNIQUE INDEX "payment_order_id_key"',
      'CREATE INDEX "payment_confirm_job_next_idx"',
      '--',
    ]);
  });

  test('PRF180_지우거나 바꾸는 문이 없다', () => {
    expect(sqlFile).not.toMatch(/\b(DROP|TRUNCATE|DELETE FROM|UPDATE "|RENAME)\b/);
  });

  test('PRF180_schema.ts의 열이 모두 SQL에 있고 그 밖의 열은 없다', () => {
    for (const s of SHAPES_0000) {
      const inSql = [...createTable(s.name).matchAll(/^\t"([a-z_]+)" /gm)].map((m) => m[1]!);
      expect(inSql, s.name).toEqual(s.columns.map((c) => c.name));
    }
  });

  test('PRF180_열 종류와 널 불허가 schema.ts와 같다', () => {
    for (const s of SHAPES_0000) {
      const c = canon(createTable(s.name));
      for (const col of s.columns) {
        expect(c, `${s.name}.${col.name}`).toContain(`${col.name} ${col.type}`);
        const line = createTable(s.name).split('\n').find((l) => l.startsWith(`\t"${col.name}" `))!;
        expect(/NOT NULL/.test(line), `${s.name}.${col.name} 널 불허`).toBe(col.notNull);
      }
    }
  });

  test('PRF180_기본 키가 같은 이름·같은 열 차례로 SQL에 있다', () => {
    for (const s of SHAPES_0000) {
      const c = canon(createTable(s.name));
      for (const p of s.primaryKeys) expect(c, p.name).toContain(`constraint ${p.name} primary key(${p.columns.join(',')})`);
      for (const col of s.columns.filter((x) => x.primary)) expect(c, `${s.name}.${col.name}`).toContain(`${col.name} ${col.type} primary key not null`);
    }
  });

  test('P-T53_schema.ts의 check 제약이 같은 이름·같은 식으로 SQL에 있다 [ASVS v5.0.0-2.2.1]', () => {
    for (const s of SHAPES_0000) {
      const c = canon(createTable(s.name));
      for (const k of s.checks) expect(c, k.name).toContain(`constraint ${k.name} check(${k.expr})`);
    }
  });

  test('P-T53_인덱스가 같은 이름·같은 표·같은 열·같은 유일 여부로 SQL에 있다 [ASVS v5.0.0-2.3.4]', () => {
    for (const s of SHAPES_0000) {
      for (const i of s.indexes) {
        const stmt = statements.find((x) => x.includes(`INDEX "${i.name}"`));
        expect(stmt, i.name).toBeDefined();
        expect(canon(stmt!).replace(/;$/, '')).toBe(`create ${i.unique ? 'unique ' : ''}index ${i.name} on ${s.name} using btree(${i.columns.join(',')})`);
      }
    }
  });

  test('P-T53_이력과 승인 명령의 외래 키가 SQL에 있다 [ASVS v5.0.0-2.3.3]', () => {
    for (const t of ['payment_event', 'payment_confirm_job']) {
      const stmt = statements.find((s) => s.startsWith(`ALTER TABLE "${t}" ADD CONSTRAINT`));
      expect(stmt, t).toBeDefined();
      expect(canon(stmt!)).toContain('foreign key(payment_id)references payment(id)');
    }
  });

  test('PRF180_결제 표는 나누지 않는다(ADR-0114), 파티션 선언은 Outbox 하나뿐이고 파티션을 미리 만들지 않는다', () => {
    expect(drizzlePart).not.toMatch(/PARTITION/i);
    expect([...sqlFile.matchAll(/PARTITION BY/gi)]).toHaveLength(1);
    expect(outboxPart).toMatch(/\) PARTITION BY RANGE \("id"\);/);
    expect(sqlFile).not.toMatch(/PARTITION\s+OF|FOR\s+VALUES|ATTACH\s+PARTITION/i);
  });

  test('PRF180_Outbox 부분은 서비스 뼈대 템플릿 0002_outbox.sql과 글자까지 같다', () => {
    const template = readFileSync(join(SERVICE, '../../packages/platform/template/migrations/0002_outbox.sql'), 'utf8').replace(/\r\n/g, '\n');
    expect(outboxPart.trim()).toBe(template.trim());
  });

  test('PRF180_정본이 뒤 단계로 미룬 표를 만들지 않는다', () => {
    expect([...sqlFile.matchAll(/CREATE TABLE "([a-z_]+)"/g)].map((m) => m[1]).sort()).toEqual(['outbox', 'payment', 'payment_confirm_job', 'payment_event']);
  });
});

describe('마이그레이션 SQL(0001_payment_failure_category.sql)', () => {
  const sqlFile = readFileSync(join(MIGRATIONS, `${TAG_0001}.sql`), 'utf8').replace(/\r\n/g, '\n');
  const noComments = sqlFile.replace(/^--.*$/gm, '');
  const statements = noComments
    .split(BREAKPOINT)
    .map((s) => s.trim())
    .filter(Boolean);

  test('PRF181_문은 칸 더하기와 CHECK 더하기 둘뿐이고 칸을 먼저 더한다', () => {
    expect(statements.map((s) => /^ALTER TABLE "payment" ADD (COLUMN|CONSTRAINT) "[a-z_]+"/.exec(s)?.[0])).toEqual(['ALTER TABLE "payment" ADD COLUMN "failure_category"', 'ALTER TABLE "payment" ADD CONSTRAINT "payment_failure_category_check"']);
  });

  test('PRF181_칸의 종류와 널 허용이 schema.ts와 같다(NOT NULL·DEFAULT 없음)', () => {
    const col = paymentShape.columns.find((c) => c.name === ADDED_COLUMN)!;
    expect(canon(statements[0]!).replace(/;$/, '')).toBe(`alter table payment add column ${col.name} ${col.type}`);
    expect(statements[0]).not.toMatch(/NOT NULL|DEFAULT/i);
  });

  test('P-T53_CHECK가 schema.ts와 같은 이름·같은 식으로 SQL에 있다 [ASVS v5.0.0-2.2.1]', () => {
    // 0001의 목록은 여섯 값이다(일곱째 DEPOSIT_CANCELED는 0007이 더했다)
    expect(canon(statements[1]!).replace(/;$/, '')).toBe(`alter table payment add constraint ${ADDED_CHECK} check(${checkOf(paymentShape, ADDED_CHECK).replace(",'DEPOSIT_CANCELED'", '')})`);
  });

  test('PRF181_지우거나 바꾸는 문이 없고 표·인덱스를 더 만들지 않는다', () => {
    expect(noComments).not.toMatch(/\b(DROP|TRUNCATE|DELETE FROM|UPDATE "|RENAME|CREATE (TABLE|INDEX|UNIQUE))\b/);
  });
});

describe('마이그레이션 SQL(0002_payment_unknown_query.sql)', () => {
  const sqlFile = readFileSync(join(MIGRATIONS, `${TAG_0002}.sql`), 'utf8').replace(/\r\n/g, '\n');
  const noComments = sqlFile.replace(/^--.*$/gm, '');
  const statements = noComments
    .split(BREAKPOINT)
    .map((s) => s.trim())
    .filter(Boolean);

  test('P-T3_문은 칸 넷을 더하고 CHECK를 건 뒤 부분 인덱스 둘을 만드는 일곱이다', () => {
    expect(statements.map((s) => /^(ALTER TABLE "payment" ADD (COLUMN|CONSTRAINT) "[a-z_]+"|CREATE INDEX "[a-z_]+")/.exec(s)?.[0])).toEqual([
      'ALTER TABLE "payment" ADD COLUMN "next_query_at"',
      'ALTER TABLE "payment" ADD COLUMN "query_attempts"',
      'ALTER TABLE "payment" ADD COLUMN "overdue_at"',
      'ALTER TABLE "payment" ADD COLUMN "anomaly_logged_at"',
      'ALTER TABLE "payment" ADD CONSTRAINT "payment_unknown_next_query_check"',
      'CREATE INDEX "payment_unknown_query_idx"',
      'CREATE INDEX "payment_unknown_status_changed_idx"',
    ]);
  });

  test('P-T3_칸의 종류·널 허용·기본값이 schema.ts와 같다', () => {
    const line = (name: string) => canon(statements.find((s) => s.includes(`ADD COLUMN "${name}"`))!).replace(/;$/, '');
    expect(line('next_query_at')).toBe(`alter table payment add column next_query_at ${TZ}`);
    expect(line('overdue_at')).toBe(`alter table payment add column overdue_at ${TZ}`);
    expect(line('anomaly_logged_at')).toBe(`alter table payment add column anomaly_logged_at ${TZ}`);
    expect(line('query_attempts')).toBe('alter table payment add column query_attempts integer default 0 not null');
  });

  test('P-T3_부분 인덱스 둘과 CHECK가 schema.ts와 같은 이름·열·조건으로 SQL에 있다', () => {
    expect(canon(statements[4]!).replace(/;$/, '')).toBe(`alter table payment add constraint ${ADDED_CHECK_0002} check(status <> 'UNKNOWN' or next_query_at is not null)`);
    expect(canon(statements[5]!).replace(/;$/, '')).toBe("create index payment_unknown_query_idx on payment using btree(next_query_at)where status = 'UNKNOWN'");
    expect(canon(statements[6]!).replace(/;$/, '')).toBe("create index payment_unknown_status_changed_idx on payment using btree(status_changed_at)where status = 'UNKNOWN'");
  });

  test('PRF182_지우거나 바꾸는 문이 없고 표를 더 만들지 않는다', () => {
    expect(noComments).not.toMatch(/\b(DROP|TRUNCATE|DELETE FROM|UPDATE "|RENAME|CREATE TABLE)\b/);
  });
});

describe('마이그레이션 SQL(0006_payment_query_due.sql)', () => {
  const statements = readFileSync(join(MIGRATIONS, `${TAG_0006}.sql`), 'utf8').replace(/\r\n/g, '\n').replace(/^-- .*$/gm, '').split(BREAKPOINT).map((s) => canon(s));

  test('P-T36_0002의 CHECK와 인덱스를 지우고 입금 대기·늦은 입금 확인까지 넓히며 통보 시각 칸을 더한다(리뷰 고침 M3·M6) [ASVS v5.0.0-2.3.3]', () => {
    expect(statements).toEqual([
      `alter table payment drop constraint ${ADDED_CHECK_0002};`,
      `drop index ${ADDED_INDEX_0002};`,
      `alter table payment add column deposit_notified_at ${TZ};`,
      `create index ${QUERY_DUE_INDEX} on payment using btree(next_query_at)where status in('UNKNOWN','AWAITING_DEPOSIT')or(status = 'FAILED' and next_query_at is not null);`,
      `alter table payment add constraint ${NEXT_QUERY_CHECK} check(status not in('UNKNOWN','AWAITING_DEPOSIT')or next_query_at is not null);`,
    ]);
  });
});

describe('마이그레이션 SQL(0003_payment_confirm_job_pg.sql)', () => {
  const file = join(MIGRATIONS, `${TAG_0003}.sql`);
  const sqlFile = existsSync(file) ? readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : '';
  const noComments = sqlFile.replace(/^--.*$/gm, '');
  const statements = noComments
    .split(BREAKPOINT)
    .map((s) => s.trim())
    .filter(Boolean);
  const canonOf = (needle: string): string => canon(statements.find((s) => s.includes(needle)) ?? '').replace(/;$/, '');

  test('P-T40_리뷰 고침 H1: 문은 옛 잡기 색인 지우기, 칸 더하기, CHECK 더하기, 새 잡기 색인 만들기 넷이다', () => {
    expect(statements.map((s) => /^(DROP INDEX "[a-z_]+"|ALTER TABLE "payment_confirm_job" ADD (COLUMN|CONSTRAINT) "[a-z_]+"|CREATE INDEX "[a-z_]+")/.exec(s)?.[0]).sort()).toEqual(
      [
        'ALTER TABLE "payment_confirm_job" ADD COLUMN "pg"',
        `ALTER TABLE "payment_confirm_job" ADD CONSTRAINT "${JOB_PG_CHECK}"`,
        `CREATE INDEX "${JOB_CLAIM_INDEX}"`,
        'DROP INDEX "payment_confirm_job_next_idx"',
      ].sort(),
    );
  });

  test('P-T40_리뷰 고침 H1: 칸은 text NOT NULL이고 기본값이 없다(원장의 결제사를 접수 때 그대로 쓴다)', () => {
    expect(canonOf('ADD COLUMN "pg"')).toBe('alter table payment_confirm_job add column pg text not null');
  });

  test('P-T40_리뷰 고침 H1: CHECK는 결제사 셋이고 schema.ts와 같은 이름·식이다 [ASVS v5.0.0-2.2.1]', () => {
    expect(checkOf(jobShape, JOB_PG_CHECK)).toBe("pg in('TOSS','PORTONE','SIMULATOR')");
    expect(canonOf(`ADD CONSTRAINT "${JOB_PG_CHECK}"`)).toBe(`alter table payment_confirm_job add constraint ${JOB_PG_CHECK} check(${checkOf(jobShape, JOB_PG_CHECK)})`);
  });

  test('P-T40_리뷰 고침 H1: 잡기 색인은 (pg, next_attempt_at, payment_id)다(채널마다 그 채널의 행만 본다) [ASVS v5.0.0-15.1.3]', () => {
    expect(jobShape.indexes).toEqual([{ name: JOB_CLAIM_INDEX, unique: false, columns: ['pg', 'next_attempt_at', 'payment_id'] }]);
    expect(canonOf(`CREATE INDEX "${JOB_CLAIM_INDEX}"`)).toBe(`create index ${JOB_CLAIM_INDEX} on payment_confirm_job using btree(pg,next_attempt_at,payment_id)`);
  });

  test('P-T40_리뷰 고침 H1: 표에 행이 없는 전제를 머리 주석에 적고, 표를 지우거나 다른 표를 건드리지 않는다', () => {
    expect(sqlFile).toMatch(/행이 없다/);
    expect(noComments).not.toMatch(/\b(TRUNCATE|DELETE FROM|UPDATE "|RENAME|CREATE TABLE|DROP TABLE)\b/);
  });
});

describe('웹훅 수신 기록 webhook_receipt(0005, BUILD_ORDER HOT-150)', () => {
  test('P-T17_열은 결제사·중복 제거 키·찾은 결제·받은 시각이고 찾은 결제만 비울 수 있다', () => {
    expect(cols(receiptShape)).toEqual([
      ['pg', 'text', true],
      ['dedup_key', 'text', true],
      ['payment_id', 'uuid', false],
      ['received_at', TZ, true],
    ]);
  });

  test('P-T17_(pg, dedup_key)가 기본 키라 같은 결제사의 같은 키는 한 줄이다 [ASVS v5.0.0-2.3.3]', () => {
    expect(receiptShape.primaryKeys.map((p) => p.columns)).toEqual([['pg', 'dedup_key']]);
  });

  test('P-T8_먼저 온 웹훅을 받으려고 결제에 외래 키를 걸지 않는다', () => {
    expect(getTableConfig(webhookReceipt).foreignKeys).toEqual([]);
  });

  test('P-T17_결제사는 셋만 받고 지우기 인덱스가 있다', () => {
    expect(literalsOf(checkOf(receiptShape, 'webhook_receipt_pg_check'))).toEqual(['TOSS', 'PORTONE', 'SIMULATOR']);
    expect(receiptShape.indexes).toEqual([{ name: 'webhook_receipt_received_at_idx', unique: false, columns: ['received_at'] }]);
  });
});

describe('마이그레이션 기록(migrations/meta)', () => {
  const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8')) as { dialect: string; entries: { idx: number; tag: string; when: number; breakpoints: boolean }[] };
  interface SnapTable {
    columns: Record<string, { type: string; notNull: boolean; primaryKey: boolean }>;
    checkConstraints: Record<string, unknown>;
    compositePrimaryKeys: Record<string, { name: string; columns: string[] }>;
    foreignKeys: Record<string, unknown>;
    indexes: Record<string, { isUnique: boolean }>;
  }
  type Snapshot = { id: string; prevId: string; tables: Record<string, SnapTable> };
  const snapshotOf = (file: string): Snapshot => JSON.parse(readFileSync(join(MIGRATIONS, 'meta', file), 'utf8')) as Snapshot;
  const snapshot = snapshotOf('0000_snapshot.json');
  const second = snapshotOf('0001_snapshot.json');
  const third = snapshotOf('0002_snapshot.json');
  const fourth = snapshotOf('0003_snapshot.json');
  const fifth = snapshotOf('0004_snapshot.json');
  const sixth = snapshotOf('0005_snapshot.json');
  const seventh = snapshotOf('0006_snapshot.json');
  const eighth = snapshotOf('0007_snapshot.json');
  const ninth = snapshotOf('0008_snapshot.json');
  const tenth = snapshotOf('0009_snapshot.json');
  const eleventh = snapshotOf('0010_snapshot.json');
  const twelfth = snapshotOf('0011_snapshot.json');
  const thirteenth = snapshotOf('0012_snapshot.json');
  const latest13 = snapshotOf('0013_snapshot.json');
  const latest = snapshotOf('0014_snapshot.json');
  const before0021 = snapshotOf('0020_snapshot.json');
  const snap0021 = snapshotOf('0021_snapshot.json');
  // 마지막 스냅샷(0023, BAT-420-rest 리뷰 반영 RV-03). 그 앞은 0022(BAT-600 굿즈 원장)다
  const latestAll = snapshotOf('0023_snapshot.json');
  const latest24 = snapshotOf('0024_snapshot.json');
  const snap0022 = snapshotOf('0022_snapshot.json');
  const latest72 = snapshotOf('0072_snapshot.json');
  const latest74 = snapshotOf('0074_snapshot.json');

  test('P-T43_리뷰 고침 H4: 0011 스냅샷의 앞은 0010 스냅샷이고, SQL은 reopened_at과 first_call_at 칸만 더한다', () => {
    expect(twelfth.prevId).toBe(eleventh.id);
    expect(Object.keys(eleventh.tables['public.payment_entry_pause']!.columns)).not.toContain('reopened_at');
    expect(Object.keys(twelfth.tables['public.payment_entry_pause']!.columns)).toContain('reopened_at');
    expect(Object.keys(eleventh.tables['public.payment_entry_trial']!.columns)).not.toContain('first_call_at');
    expect(twelfth.tables['public.payment_entry_trial']!.columns['first_call_at']).toMatchObject({ type: 'timestamp with time zone', notNull: false });
    const statements = readFileSync(join(MIGRATIONS, `${TAG_0011}.sql`), 'utf8').replace(/\r\n/g, '\n').replace(/^--.*$/gm, '').split(BREAKPOINT).map((s) => canon(s));
    expect(statements).toEqual(['alter table payment_entry_pause add column reopened_at timestamp with time zone;', 'alter table payment_entry_trial add column first_call_at timestamp with time zone;']);
  });

  test('P-T34 0013 스냅샷의 앞은 0012 스냅샷이고, SQL은 낮춘 채널 상한 표와 관측 하위 결제사 표 둘만 만든다', () => {
    expect(latest13.prevId).toBe(thirteenth.id);
    expect(latest.prevId).toBe(latest13.id);
    for (const name of ['payment_channel_limit', 'payment_pg_channel_observed']) expect(Object.keys(thirteenth.tables)).not.toContain(`public.${name}`);
    const statements = readFileSync(join(MIGRATIONS, `${TAG_0013}.sql`), 'utf8').replace(/\r\n/g, '\n').replace(/^-- .*$/gm, '').split(BREAKPOINT).map((x) => canon(x));
    expect(statements).toHaveLength(2);
    expect(statements[0]).toMatch(/^create table payment_channel_limit\(/);
    expect(statements[0]).toContain('constraint payment_channel_limit_pg_channel_pk primary key(pg,channel)');
    expect(statements[0]).toContain('check(ratio_percent between 25 and 99)');
    expect(statements[0]).toContain('check(expires_at > lowered_at)');
    expect(statements[0]).toContain("check(channel = 'ALL')");
    expect(statements[0]).toContain('check(version >= 1)');
    expect(statements[1]).toBe('create table payment_pg_channel_observed(channel_key text primary key not null,pg_provider text not null,observed_at timestamp with time zone not null);');
  });

  test('P-T34 낮춘 채널 상한 표의 칸과 CHECK가 정본(docs/data.md §2 ④)과 같다', () => {
    const [limit, observed] = limitShapes;
    expect(cols(limit!)).toEqual([
      ['pg', 'text', true],
      ['channel', 'text', true],
      ['ratio_percent', 'integer', true],
      ['lowered_at', TZ, true],
      ['expires_at', TZ, true],
      ['version', 'bigint', true],
      ['updated_at', TZ, true],
    ]);
    expect(limit!.primaryKeys).toEqual([{ name: 'payment_channel_limit_pg_channel_pk', columns: ['pg', 'channel'] }]);
    expect(limit!.indexes).toEqual([]);
    expect(checkOf(limit!, 'payment_channel_limit_ratio_check')).toBe('ratio_percent between 25 and 99');
    expect(checkOf(limit!, 'payment_channel_limit_expires_check')).toBe('expires_at > lowered_at');
    expect(literalsOf(checkOf(limit!, 'payment_channel_limit_pg_check'))).toEqual(['TOSS', 'PORTONE', 'SIMULATOR']);
    expect(cols(observed!)).toEqual([
      ['channel_key', 'text', true],
      ['pg_provider', 'text', true],
      ['observed_at', TZ, true],
    ]);
  });

  // BAT-420-rest 리뷰 반영 RV-03(정본 변경 반영, 시험 담당 l3-b420-test): 0023 payment_cancel.fail_reason을 더했다.
  // BAT-600이 비워 두었던 0022(payment.order_kind)를 채웠다. 비워 둔 번호가 다시 생기면 reservedFile이 그 자리를 건너 견준다
  // FIX-invariant-m3: 0028(미수금 이동 기록 표 이름 바꾸기)을 더했다. 시험 이름은 계획(기존 시험 이름 그대로)에 따라 두고 아래 목록·차례만 따라잡는다
  // FEAT-payment-ops-tools-2026-12-18: 0044(payment_ops_correction)를 더했다. 목록·차례만 따라잡는다
  // FEAT-partner-merch-money-2026-12-23: 0045~0049(상품 정산 한 번, 이의의 멱등 키)를 더했다. 목록·차례만 따라잡는다
  test('PRF182_PRF183_기록은 0000~0027 차례이고 SQL 파일과 맞는다(0021은 GAT-080 payment_cancel, 0022는 BAT-600 주문 종류, 0023은 fail_reason, 0024는 BAT-425 시도 번호·배상 송금, 0025는 BAT-625 승인 감사, 0026은 BAT-630 보증 충당·KYC 셀러 상태, 0027은 F-07-5 수기 조정·이의 처리)', () => {
    expect(journal.dialect).toBe('postgresql');
    for (const e of journal.entries.filter((x) => RESERVED_ELSEWHERE.has(x.idx))) expect(e.tag, `${e.idx}`).toMatch(new RegExp(`^${String(e.idx).padStart(4, '0')}_`));
    expect(journal.entries.map((e) => e.idx)).toEqual([...journal.entries.map((e) => e.idx)].sort((a, b) => a - b));
    expect(new Set(journal.entries.map((e) => e.idx)).size).toBe(journal.entries.length);
    const known = journal.entries.filter((e) => !RESERVED_ELSEWHERE.has(e.idx));
    expect(known.map((e) => [e.idx, e.tag])).toEqual(KNOWN_MIGRATIONS);
    for (const e of journal.entries) {
      expect(e.breakpoints, e.tag).toBe(true);
      expect(e.when, e.tag).toBeGreaterThan(0);
      expect(existsSync(join(MIGRATIONS, `${e.tag}.sql`)), e.tag).toBe(true);
    }
    expect(journal.entries[1]!.when).toBeGreaterThan(journal.entries[0]!.when);
    expect(journal.entries[2]!.when).toBeGreaterThan(journal.entries[1]!.when);
    expect(journal.entries[3]!.when).toBeGreaterThan(journal.entries[2]!.when);
    expect(journal.entries[4]!.when).toBeGreaterThan(journal.entries[3]!.when);
    expect(journal.entries[5]!.when).toBeGreaterThan(journal.entries[4]!.when);
    expect(journal.entries[6]!.when).toBeGreaterThan(journal.entries[5]!.when);
    expect(journal.entries[7]!.when).toBeGreaterThan(journal.entries[6]!.when);
    expect(journal.entries[8]!.when).toBeGreaterThan(journal.entries[7]!.when);
    expect(journal.entries[9]!.when).toBeGreaterThan(journal.entries[8]!.when);
    expect(journal.entries[10]!.when).toBeGreaterThan(journal.entries[9]!.when);
    expect(journal.entries[11]!.when).toBeGreaterThan(journal.entries[10]!.when);
    expect(journal.entries[13]!.when).toBeGreaterThan(journal.entries[12]!.when);
    expect(journal.entries[14]!.when).toBeGreaterThan(journal.entries[13]!.when);
    expect(journal.entries[15]!.when).toBeGreaterThan(journal.entries[14]!.when);
    expect(journal.entries[16]!.when).toBeGreaterThan(journal.entries[15]!.when);
    expect(journal.entries[17]!.when).toBeGreaterThan(journal.entries[16]!.when);
    expect(journal.entries[18]!.when).toBeGreaterThan(journal.entries[17]!.when);
    expect(journal.entries[19]!.when).toBeGreaterThan(journal.entries[18]!.when);
    expect(journal.entries[20]!.when).toBeGreaterThan(journal.entries[19]!.when);
    expect(journal.entries[21]!.when).toBeGreaterThan(journal.entries[20]!.when);
    expect(journal.entries[22]!.when).toBeGreaterThan(journal.entries[21]!.when);
    expect(journal.entries[23]!.when).toBeGreaterThan(journal.entries[22]!.when);
    expect(journal.entries[24]!.when).toBeGreaterThan(journal.entries[23]!.when);
    expect(journal.entries[25]!.when).toBeGreaterThan(journal.entries[24]!.when);
    expect(journal.entries[26]!.when).toBeGreaterThan(journal.entries[25]!.when);
    expect(journal.entries[27]!.when).toBeGreaterThan(journal.entries[26]!.when);
    // FIX-invariant-m3: 0028은 0027 위로 쌓았다(마이그레이터는 적용 기록의 마지막 when보다 늦은 것만 돌린다)
    expect(journal.entries[28]!.when).toBeGreaterThan(journal.entries[27]!.when);
    // F-07-6: 0029는 0028 위로 쌓았다
    expect(journal.entries[29]!.when).toBeGreaterThan(journal.entries[28]!.when);
    // F-07-7: 0030은 0029 위로, 0032는 0030 위로 쌓았다(0031은 비움)
    expect(journal.entries[30]!.when).toBeGreaterThan(journal.entries[29]!.when);
    expect(journal.entries[31]!.when).toBeGreaterThan(journal.entries[30]!.when);
    // F-07-8: 0033은 0032 위로 쌓았다
    expect(journal.entries[32]!.when).toBeGreaterThan(journal.entries[31]!.when);
    // F-07-15: 0034는 0033 위로 쌓았다
    expect(journal.entries[33]!.when).toBeGreaterThan(journal.entries[32]!.when);
    // F-06-3: 0040은 0034 위로 쌓았다(0035~0039는 비움)
    expect(journal.entries[34]!.when).toBeGreaterThan(journal.entries[33]!.when);
    // F-06-3 S1a: 0041은 0040 위로 쌓았다(첫 답 보존 칸)
    expect(journal.entries[35]!.when).toBeGreaterThan(journal.entries[34]!.when);
    // F-06-3 S1b: 0042는 0041 위로 쌓았다(판매자 목록 칸)
    expect(journal.entries[36]!.when).toBeGreaterThan(journal.entries[35]!.when);
    // 0024는 0023보다, 0025는 0024보다, 0026은 0025보다, 0027은 0026보다, 0028은 0027보다 뒤에 만들었다
    expect(known.at(-1)!.when).toBeGreaterThan(known.at(-2)!.when);
  });

  test('PRF180_migrations 폴더의 SQL과 스냅샷은 기록에 있는 것뿐이다', () => {
    // 비워 둔 번호는 지금 없다(0022는 BAT-600이 채웠다). reservedFile은 그 자리를 지키는 장치로 남긴다
    for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql') && reservedFile(x))) expect(journal.entries.map((e) => `${e.tag}.sql`), f).toContain(f);
    expect(readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql') && !reservedFile(f))).toEqual(KNOWN_MIGRATIONS.map(([, tag]) => `${tag}.sql`));
    expect(readdirSync(join(MIGRATIONS, 'meta')).filter((f) => f.endsWith('_snapshot.json') && !reservedFile(f))).toEqual(KNOWN_MIGRATIONS.map(([idx]) => `${String(idx).padStart(4, '0')}_snapshot.json`));
  });

  test('BAS-060 0043 스냅샷의 앞은 0042 스냅샷이고 표는 그대로다(함수만 더한다)', () => {
    const before = snapshotOf('0042_snapshot.json');
    const after = snapshotOf('0043_snapshot.json');
    expect(after.prevId).toBe(before.id);
    expect(after.id).not.toBe(before.id);
    expect({ ...after, id: '', prevId: '' }).toEqual({ ...before, id: '', prevId: '' });
  });

  // F-06-3 합친 뒤 고침(2026-12-03): 0040 SQL·journal은 들어왔으나 스냅샷이 빠져 drizzle-kit generate가 다음 생성에서 같은 변경을 또 만들 수 있었다.
  // 스냅샷은 drizzle-kit generate로 만들었다(그때 만든 SQL이 0040과 같은 문 일곱이었다)
  test('J-T3 ⑨ 0040 스냅샷의 앞은 0034 스냅샷이고 payout_batch·payout_batch_audit의 payee_digest와 EXPIRED CHECK를 안다', () => {
    const snap0034 = snapshotOf('0034_snapshot.json');
    const snap0040 = snapshotOf('0040_snapshot.json');
    expect(snap0040.prevId).toBe(snap0034.id);
    for (const table of ['public.payout_batch', 'public.payout_batch_audit']) {
      expect(Object.keys(snap0034.tables[table]!.columns), table).not.toContain('payee_digest');
      expect(snap0040.tables[table]!.columns['payee_digest'], table).toMatchObject({ type: 'text', notNull: false });
    }
    expect(Object.keys(snap0034.tables['public.payout_batch']!.checkConstraints)).not.toContain('payout_batch_payee_digest_check');
    expect(Object.keys(snap0040.tables['public.payout_batch']!.checkConstraints)).toContain('payout_batch_payee_digest_check');
    expect(JSON.stringify(snap0040.tables['public.payout_batch']!.checkConstraints['payout_batch_status_check'])).toContain("'EXPIRED'");
    expect(JSON.stringify(snap0040.tables['public.payout_batch_audit']!.checkConstraints['payout_batch_audit_event_check'])).toContain("'EXPIRED'");
    const statements = readFileSync(join(MIGRATIONS, `${TAG_0040}.sql`), 'utf8').replace(/\r\n/g, '\n').replace(/^-- .*$/gm, '').split(BREAKPOINT).map((x) => canon(x)).filter((x) => x !== '');
    expect(statements).toHaveLength(7);
  });

  test('P-T16_리뷰 고침 H4: 0004 스냅샷의 앞은 0003 스냅샷이고, SQL은 pg_tx_id 칸만 더한다 [ASVS v5.0.0-2.2.3]', () => {
    expect(fifth.prevId).toBe(fourth.id);
    expect(Object.keys(fourth.tables['public.payment']!.columns)).not.toContain(ADDED_COLUMN_0004);
    const statements = readFileSync(join(MIGRATIONS, `${TAG_0004}.sql`), 'utf8').replace(/\r\n/g, '\n').replace(/^--.*$/gm, '').split(BREAKPOINT).map((s) => canon(s));
    expect(statements).toEqual(['alter table payment add column pg_tx_id text;']);
  });

  test('PRF180_첫 스냅샷은 앞이 없다', () => {
    expect(snapshot.prevId).toBe('00000000-0000-0000-0000-000000000000');
  });

  test('PRF181_0001 스냅샷의 앞은 0000 스냅샷이다', () => {
    expect(second.prevId).toBe(snapshot.id);
  });

  test('PRF182_0002 스냅샷의 앞은 0001 스냅샷이다', () => {
    expect(third.prevId).toBe(second.id);
  });

  test('P-T40_리뷰 고침 H1: 0003 스냅샷의 앞은 0002 스냅샷이고, 0002는 명령 행의 결제사 칸을 모른다', () => {
    expect(fourth.prevId).toBe(third.id);
    expect(Object.keys(third.tables['public.payment_confirm_job']!.columns)).not.toContain('pg');
  });

  test('PRF182_0001 스냅샷은 0002가 더한 칸과 인덱스를 모른다', () => {
    const t = second.tables['public.payment']!;
    for (const name of ADDED_COLUMNS_0002) expect(Object.keys(t.columns)).not.toContain(name);
    expect(Object.keys(t.indexes)).not.toContain(ADDED_INDEX_0002);
    expect(Object.keys(t.columns)).toContain(ADDED_COLUMN);
  });

  test('PRF181_0000 스냅샷은 0001이 더한 칸과 CHECK를 모른다', () => {
    const t = snapshot.tables['public.payment']!;
    expect(Object.keys(t.columns)).toEqual(SHAPES_0000[0]!.columns.map((c) => c.name));
    expect(Object.keys(t.checkConstraints)).toEqual(SHAPES_0000[0]!.checks.map((k) => k.name));
  });

  test('P-T17_0005 스냅샷의 앞은 0004 스냅샷이고, SQL은 수신 기록 표와 조회 신호 시각 칸, 인덱스 둘만 더한다 [ASVS v5.0.0-2.3.3]', () => {
    expect(sixth.prevId).toBe(fifth.id);
    expect(Object.keys(fifth.tables)).not.toContain('public.webhook_receipt');
    expect(Object.keys(fifth.tables['public.payment']!.indexes)).not.toContain(ADDED_INDEX_0005);
    expect(Object.keys(fifth.tables['public.payment']!.columns)).not.toContain(ADDED_COLUMN_0005);
    // 머리 주석만 지운다(`--> statement-breakpoint` 줄은 남긴다)
    const statements = readFileSync(join(MIGRATIONS, `${TAG_0005}.sql`), 'utf8').replace(/\r\n/g, '\n').replace(/^-- .*$/gm, '').split(BREAKPOINT).map((s) => canon(s));
    expect(statements).toHaveLength(4);
    expect(statements[0]).toMatch(/^create table webhook_receipt\(/);
    expect(statements[0]).toContain('primary key(pg,dedup_key)');
    expect(statements[1]).toBe('alter table payment add column query_touched_at timestamp with time zone;');
    expect(statements[2]).toBe('create index webhook_receipt_received_at_idx on webhook_receipt using btree(received_at);');
    expect(statements[3]).toBe('create index payment_pg_ref_idx on payment using btree(pg,pg_payment_ref);');
  });

  test('P-T36_0006 스냅샷의 앞은 0005 스냅샷이다', () => {
    expect(seventh.prevId).toBe(sixth.id);
    expect(Object.keys(sixth.tables['public.payment']!.indexes)).not.toContain(QUERY_DUE_INDEX);
  });

  test('P-T36_0007 스냅샷의 앞은 0006 스냅샷이다', () => {
    expect(eighth.prevId).toBe(seventh.id);
  });

  test('P-T26_0009 스냅샷의 앞은 0008 스냅샷이고, 선택 표 둘과 payment의 입장 시각 칸만 더한다', () => {
    expect(tenth.prevId).toBe(ninth.id);
    for (const name of ['pg_switch', 'event_pg_config']) expect(Object.keys(ninth.tables)).not.toContain(`public.${name}`);
    expect(Object.keys(ninth.tables['public.payment']!.columns)).not.toContain(ADDED_COLUMN_0009);
    expect(Object.keys(tenth.tables['public.payment']!.columns)).toContain(ADDED_COLUMN_0009);
    const sqlOf = readFileSync(join(MIGRATIONS, `${TAG_0009}.sql`), 'utf8').replace(/\r\n/g, '\n');
    expect(sqlOf).toContain('ALTER TABLE "payment" ADD COLUMN "entry_opens_at" timestamp with time zone;');
    expect(sqlOf).not.toMatch(/\b(DROP|TRUNCATE|DELETE FROM|UPDATE "|RENAME)\b/);
  });

  test('P-T32_0008 스냅샷의 앞은 0007 스냅샷이고, 대사 표 셋과 payment 부분 인덱스 둘을 더한다', () => {
    expect(ninth.prevId).toBe(eighth.id);
    for (const name of ['reconciliation_run', 'reconciliation_seen', 'reconciliation_diff']) expect(Object.keys(eighth.tables)).not.toContain(`public.${name}`);
    expect(Object.keys(eighth.tables['public.payment']!.indexes)).not.toContain(RECON_INDEX_0008);
    const sqlOf = readFileSync(join(MIGRATIONS, `${TAG_0008}.sql`), 'utf8').replace(/\r\n/g, '\n');
    expect(sqlOf).toContain('WHERE "payment"."status" = \'APPROVED\'');
    expect(sqlOf).toContain('WHERE "payment"."deposit_secret_hash" IS NOT NULL');
  });

  test('P-T32_불일치 기록은 결제사·결제 참조·종류로 유일하다(건마다 SEV1 한 번) [ASVS v5.0.0-2.3.4]', () => {
    expect(reconShapes[2]!.indexes).toContainEqual({ name: 'reconciliation_diff_pg_ref_kind_key', unique: true, columns: ['pg', 'payment_ref', 'kind'] });
    expect(reconShapes[0]!.indexes).toContainEqual({ name: 'reconciliation_run_pg_date_key', unique: true, columns: ['pg', 'recon_date'] });
  });

  test('PRF181_마지막 스냅샷의 표·열·기본 키·check가 schema.ts와 같다(Outbox는 손으로 쓴 SQL이라 스냅샷에 없다)', () => {
    const shapes = [...SHAPES, receiptShape, ...reconShapes, ...selectionShapes, ...entryShapes, ...limitShapes, cancelShape];
    expect(Object.keys(latestAll.tables).filter((t) => shapes.some((s) => `public.${s.name}` === t)).sort()).toEqual(shapes.map((s) => `public.${s.name}`).sort());
    for (const s of shapes) {
      // 0023은 0021에서 갈라진 스냅샷이라 0022의 order_kind가 없다. payment는 카드 거절 시각까지 더한 0072, payment_cancel은 0024, 나머지는 0022에서 본다
      const snapshot = s.name === 'payment' ? latest72 : s.name === 'payment_cancel' ? latest24 : snap0022;
      const t = snapshot.tables[`public.${s.name}`]!;
      expect(Object.entries(t.columns).map(([n, c]) => [n, c.type, c.notNull]), s.name).toEqual(cols(s));
      expect(Object.entries(t.columns).filter(([, c]) => c.primaryKey).map(([n]) => n), s.name).toEqual(s.columns.filter((c) => c.primary).map((c) => c.name));
      expect(Object.keys(t.checkConstraints), s.name).toEqual(s.checks.map((k) => k.name));
      expect(Object.values(t.compositePrimaryKeys).map((p) => [p.name, p.columns]), s.name).toEqual(s.primaryKeys.map((p) => [p.name, p.columns]));
      expect(Object.entries(t.indexes).map(([n, x]) => [n, x.isUnique]), s.name).toEqual(s.indexes.map((x) => [x.name, x.unique]));
    }
  });

  test('PRF181_마지막 스냅샷의 외래 키 이름이 schema.ts와 같다', () => {
    TABLES.forEach((table, i) => {
      const t = latestAll.tables[`public.${SHAPES[i]!.name}`]!;
      expect(Object.keys(t.foreignKeys), SHAPES[i]!.name).toEqual(getTableConfig(table).foreignKeys.map((f) => f.getName()));
    });
    expect(Object.keys(latestAll.tables['public.payment_cancel']!.foreignKeys)).toEqual(getTableConfig(paymentCancel).foreignKeys.map((f) => f.getName()));
  });

  test('GAT-080 P8 0021 스냅샷의 앞은 0020 스냅샷이고, SQL은 payment_cancel 표·결제 외래 키·유일 색인·진행 중 부분 색인만 더한다', () => {
    expect(snap0021.prevId).toBe(before0021.id);
    expect(Object.keys(before0021.tables)).not.toContain('public.payment_cancel');
    expect(Object.keys(snap0021.tables).filter((t) => !Object.keys(before0021.tables).includes(t))).toEqual(['public.payment_cancel']);
    const sqlOf = readFileSync(join(MIGRATIONS, `${TAG_0021}.sql`), 'utf8').replace(/\r\n/g, '\n');
    expect(sqlOf).not.toMatch(/\b(DROP|TRUNCATE|DELETE FROM|UPDATE "|RENAME)\b/);
    const statements = sqlOf.replace(/^-- .*$/gm, '').split(BREAKPOINT).map((x) => canon(x)).filter((x) => x !== '');
    expect(statements).toHaveLength(4);
    expect(statements[0]).toMatch(/^create table payment_cancel\(/);
    expect(statements[1]).toBe('alter table payment_cancel add constraint payment_cancel_payment_id_payment_id_fk foreign key(payment_id)references payment(id)on delete no action on update no action;');
    expect(statements[2]).toBe('create unique index payment_cancel_payment_idempotency_key on payment_cancel using btree(payment_id,idempotency_key);');
    expect(statements[3]).toBe("create index payment_cancel_in_progress_idx on payment_cancel using btree(payment_id)where status in('REQUESTED','CANCEL_PENDING');");
    // fail_reason·attempt 칸과 그 검사는 0023·0024가 더한다(아래 시험)
    for (const c of cancelShape.columns.filter((x) => x.name !== 'fail_reason' && x.name !== 'attempt')) expect(statements[0], c.name).toContain(`${c.name} ${c.type}${c.primary ? ' primary key' : ''}${c.notNull ? ' not null' : ''}`);
    for (const k of cancelShape.checks.filter((x) => x.name !== 'payment_cancel_fail_reason_check' && x.name !== 'payment_cancel_attempt_check')) expect(statements[0], k.name).toContain(`constraint ${k.name} check(${k.expr})`);
    expect(statements[0]).not.toContain('fail_reason');
    expect(statements[0]).not.toContain('attempt');
    expect(Object.keys(snap0021.tables['public.payment_cancel']!.columns)).not.toContain('fail_reason');
  });

  test('RV-03 0023 스냅샷의 앞은 0022 스냅샷이고, SQL은 payment_cancel.fail_reason 칸(빈 값 허용)과 payment_cancel_fail_reason_check 둘만 더한다(지우거나 바꾸는 문 없음)', () => {
    expect(latestAll.prevId).toBe(snap0022.id);
    expect(Object.keys(latestAll.tables).sort()).toEqual(Object.keys(snap0022.tables).sort());
    expect(latestAll.tables['public.payment_cancel']!.columns['fail_reason']).toMatchObject({ type: 'text', notNull: false, primaryKey: false });
    expect(Object.keys(latestAll.tables['public.payment_cancel']!.checkConstraints)).toContain('payment_cancel_fail_reason_check');
    const sqlOf = readFileSync(join(MIGRATIONS, `${TAG_0023}.sql`), 'utf8').replace(/\r\n/g, '\n');
    expect(sqlOf).not.toMatch(/\b(DROP|TRUNCATE|DELETE FROM|UPDATE "|RENAME)\b/);
    const statements = sqlOf.replace(/^--.*$/gm, '').split(BREAKPOINT).map((x) => canon(x)).filter((x) => x !== '');
    expect(statements).toEqual([
      'alter table payment_cancel add column fail_reason text;',
      "alter table payment_cancel add constraint payment_cancel_fail_reason_check check(fail_reason is null or(status = 'FAILED' and fail_reason = 'REFUND_ACCOUNT_INVALID'));",
    ]);
  });

  test('GAT-080 P8 schema.ts의 payment_cancel은 정본 칸·검사·색인이다(docs/data.md payment_cancel, 계획 §3)', () => {
    expect(cols(cancelShape)).toEqual([
      ['id', 'uuid', true],
      ['payment_id', 'uuid', true],
      ['idempotency_key', 'text', true],
      // BAT-425(ADR-0316): 같은 취소 ID의 계좌 다시 받기 시도 번호. 0024가 기본 0으로 더한다
      ['attempt', 'integer', true],
      ['amount', 'integer', true],
      ['reason', 'text', true],
      ['full_cancel', 'boolean', true],
      ['expected_balance', 'integer', true],
      ['status', 'text', true],
      ['created_at', TZ, true],
      ['canceled_at', TZ, false],
      // BAT-420-rest 리뷰 반영 RV-03(정본 변경 반영): FAILED 행의 개인정보 없는 까닭(빈 값 허용)
      ['fail_reason', 'text', false],
    ]);
    expect(cancelShape.columns.filter((c) => c.primary).map((c) => c.name)).toEqual(['id']);
    // 빈 값이거나 status = 'FAILED'이고 값이 REFUND_ACCOUNT_INVALID·SUPERSEDED다(0023·0024, payment §4.1·§6)
    expect(checkOf(cancelShape, 'payment_cancel_fail_reason_check')).toBe("fail_reason is null or(status = 'FAILED' and fail_reason in('REFUND_ACCOUNT_INVALID','SUPERSEDED'))");
    expect(checkOf(cancelShape, 'payment_cancel_amount_check')).toBe('amount > 0');
    expect(checkOf(cancelShape, 'payment_cancel_expected_balance_check')).toBe('expected_balance >= amount');
    expect(literalsOf(checkOf(cancelShape, 'payment_cancel_status_check'))).toEqual(['REQUESTED', 'CANCEL_PENDING', 'CANCELED', 'FAILED']);
    expect(cancelShape.indexes).toEqual([
      { name: 'payment_cancel_payment_idempotency_key', unique: true, columns: ['payment_id', 'idempotency_key'] },
      { name: 'payment_cancel_in_progress_idx', unique: false, columns: ['payment_id'] },
    ]);
    const fk = getTableConfig(paymentCancel).foreignKeys.map((f) => f.reference());
    expect(fk.map((r) => [r.columns.map((x) => x.name), getTableConfig(r.foreignTable).name, r.foreignColumns.map((x) => x.name)])).toEqual([[['payment_id'], 'payment', ['id']]]);
  });

  test('P-T56 ① 0022 스냅샷의 앞은 0021 스냅샷이고, 표를 더하지 않고 payment에 order_kind를 더하고 event_id의 NOT NULL만 푼다(ADR-0299 결정 1)', () => {
    expect(snap0022.prevId).toBe(snap0021.id);
    expect(Object.keys(snap0022.tables).sort()).toEqual(Object.keys(snap0021.tables).sort());
    const before = snap0021.tables['public.payment']!;
    const after = snap0022.tables['public.payment']!;
    expect(Object.keys(before.columns)).not.toContain('order_kind');
    expect(before.columns['event_id']).toMatchObject({ type: 'uuid', notNull: true });
    expect(after.columns['event_id']).toMatchObject({ type: 'uuid', notNull: false });
    expect(after.columns['order_kind']).toMatchObject({ type: 'text', notNull: true });
    expect(Object.keys(after.checkConstraints).filter((k) => !Object.keys(before.checkConstraints).includes(k))).toEqual(ADDED_CHECKS_0022);
  });

  test('P-T56 ① 0022 SQL은 event_id NOT NULL 풀기·order_kind 칸(기본 TICKET)·CHECK 둘뿐이고 지우거나 옮기는 문이 없다 [ASVS v5.0.0-2.2.1]', () => {
    const sqlOf = readFileSync(join(MIGRATIONS, `${TAG_0022}.sql`), 'utf8').replace(/\r\n/g, '\n');
    expect(sqlOf).not.toMatch(/\b(TRUNCATE|DELETE FROM|UPDATE "|RENAME|DROP TABLE|DROP COLUMN)\b/);
    const statements = sqlOf.replace(/^-- .*$/gm, '').split(BREAKPOINT).map((x) => canon(x)).filter((x) => x !== '');
    expect(statements).toEqual([
      'alter table payment alter column event_id drop not null;',
      "alter table payment add column order_kind text default 'TICKET' not null;",
      "alter table payment add constraint payment_order_kind_check check(order_kind in('TICKET','MERCH'));",
      "alter table payment add constraint payment_order_kind_event_check check((order_kind = 'TICKET')=(event_id is not null));",
    ]);
  });

  test('P-T56 ① schema.ts의 주문 종류 CHECK가 ADR-0299 결정 1의 값·식과 같다(TICKET만 회차가 있다)', () => {
    expect(literalsOf(checkOf(paymentShape, 'payment_order_kind_check'))).toEqual(['TICKET', 'MERCH']);
    expect(checkOf(paymentShape, 'payment_order_kind_event_check')).toBe("(order_kind = 'TICKET')=(event_id is not null)");
    expect(paymentShape.columns.find((c) => c.name === 'order_kind')).toEqual({ name: 'order_kind', type: 'text', notNull: true, hasDefault: true, primary: false });
  });

  test('BAT-425 0024 스냅샷의 앞은 0023 스냅샷이고, payment_cancel.attempt·fail_reason SUPERSEDED·compensation_transfer 표·partner_receivable의 배상 미수금 칸을 더한다', () => {
    expect(latest24.prevId).toBe(latestAll.id);
    // payment_cancel: attempt 칸과 확장한 fail_reason CHECK
    const cancel24 = latest24.tables['public.payment_cancel']!;
    expect(Object.entries(cancel24.columns).map(([n, c]) => [n, c.type, c.notNull])).toEqual(cols(cancelShape));
    expect(cancel24.columns['attempt']).toMatchObject({ type: 'integer', notNull: true });
    expect(Object.keys(cancel24.checkConstraints)).toEqual(cancelShape.checks.map((k) => k.name));
    expect(checkOf(cancelShape, 'payment_cancel_attempt_check')).toBe('attempt >= 0 and attempt <= 3');
    expect(literalsOf(checkOf(cancelShape, 'payment_cancel_fail_reason_check'))).toEqual(['FAILED', 'REFUND_ACCOUNT_INVALID', 'SUPERSEDED']);
    // 0021의 유일 인덱스는 그대로다(부분 취소가 여럿일 수 있어 (payment_id, attempt) 유일은 두지 않는다)
    expect(cancel24.indexes['payment_cancel_payment_idempotency_key']).toMatchObject({ isUnique: true });
    expect(Object.keys(cancel24.indexes)).toEqual(cancelShape.indexes.map((i) => i.name));

    // compensation_transfer: compensation_id 유일, 계좌는 끝 4자리만
    const transfer = latest24.tables['public.compensation_transfer']!;
    expect(transfer).toBeDefined();
    // 결제자 계정은 0074부터 비울 수 있다(매표소에서 산 표의 배상, ADR-0691)
    expect(transfer.columns['account_id']).toMatchObject({ notNull: true });
    expect(Object.entries(latest74.tables['public.compensation_transfer']!.columns).map(([n, c]) => [n, c.type, c.notNull])).toEqual(cols(compensationShape));
    expect(Object.entries(transfer.columns).filter(([, c]) => c.primaryKey).map(([n]) => n)).toEqual(['id']);
    expect(Object.keys(transfer.checkConstraints)).toEqual(compensationShape.checks.map((k) => k.name));
    expect(Object.entries(transfer.indexes).map(([n, x]) => [n, x.isUnique])).toEqual(compensationShape.indexes.map((x) => [x.name, x.unique]));
    expect(transfer.indexes['compensation_transfer_compensation_id_key']).toMatchObject({ isUnique: true });
    expect(transfer.columns['account_last4']).toMatchObject({ type: 'text', notNull: true });
    expect(Object.keys(transfer.columns)).not.toContain('account_number');

    // partner_receivable: pg 빈 값 허용, event_id·source_ref, source_ref 부분 유일
    const receivable = latest24.tables['public.partner_receivable']!;
    expect(Object.entries(receivable.columns).map(([n, c]) => [n, c.type, c.notNull])).toEqual(cols(receivableShape));
    expect(receivable.columns['pg']).toMatchObject({ type: 'text', notNull: false });
    expect(Object.keys(receivable.columns)).toEqual(expect.arrayContaining(['event_id', 'source_ref']));
    expect(receivable.indexes['partner_receivable_source_ref_uidx']).toMatchObject({ isUnique: true });
    expect(Object.keys(receivable.checkConstraints)).toEqual(receivableShape.checks.map((k) => k.name));
  });

  test('BAT-425 0024 SQL은 새 표·칸·유일 인덱스와 CHECK 교체만 하고 표·행을 지우지 않는다 [ASVS v5.0.0-2.3.4]', () => {
    const sqlOf = readFileSync(join(MIGRATIONS, `${TAG_0024}.sql`), 'utf8').replace(/\r\n/g, '\n');
    expect(sqlOf).not.toMatch(/\b(TRUNCATE|DELETE FROM|UPDATE "|RENAME|DROP TABLE|DROP COLUMN)\b/);
    expect(sqlOf).toContain('CREATE TABLE "compensation_transfer"');
    expect(sqlOf).toContain('ALTER TABLE "payment_cancel" ADD COLUMN "attempt" integer DEFAULT 0 NOT NULL');
    expect(sqlOf).toContain("'SUPERSEDED'");
    expect(sqlOf).toContain('CREATE UNIQUE INDEX "compensation_transfer_compensation_id_key"');
    expect(sqlOf).toContain('CREATE UNIQUE INDEX "partner_receivable_source_ref_uidx"');
  });
});
