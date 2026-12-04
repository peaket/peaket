// payment-svc 수사기관 자료 원천 AuthorityDataService 통합 시험(실제 PostgreSQL 18, C-T77 ②④, docs/features/control-tower.md §9·§14 C-T77,
// ADR-0430 결정 2~5, 계획 docs/review/plans/F-03-8-src-b.md §4.1·§5, 감독 결정 T-1).
// - 짝 시험 묶음(test/authority-store-contract.ts)을 DB 저장소(DrizzleAuthorityPayments)로 돈다. 씨앗은 SQL로 넣는다(유스케이스를 거치지 않는다).
//   결제를 만든 시각(created_at)은 승인 시각과 멀리 떨어뜨려 넣는다(기간을 만든 시각에 거는 결함이 ②에서 드러나게).
//   가상계좌 표시는 씨앗마다 번갈아 '가상계좌 번호+입금 기한'·'입금 기한만'으로 넣는다(T-1: 둘 가운데 하나라도 있으면 VIRTUAL_ACCOUNT).
// - DB에만 있는 금지 칸(카드 BIN·카드 등록 표시·가상계좌 번호·은행·결제사 결제 키·승인 토큰·멱등 키·결제사 거래 ID)의 카나리아가
//   응답에 없고, 결제 수단이 T-1 규칙의 세 값 가운데 하나인지 처리기를 DB 저장소로 올려 본다.
// - 시작 파일(start.ts) 조립은 결제사·KMS·Kafka가 필요한 무거운 시작이라 여기서 보지 않고 -stage에 넘긴다(계획 §9 3).
// 데드라인(57014 → DEADLINE_EXCEEDED)은 업무 SQL을 바꾸지 않고 결정적으로 재현할 길이 없어 넣지 않았다(F-03-8-src-a와 같음, '실패 확인' 절).
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@peaket/platform';
import pgLib from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { migratePayment } from '../scripts/migrate.mjs';
import { DrizzleAuthorityPayments } from '../src/modules/authority-data/index.js';
import {
  BASE_MS,
  BUYER_INFO,
  byOrderId,
  closeAllServed,
  DAY,
  describeAuthorityStoreContract,
  METHODS,
  type PaymentSeed,
  payment,
  paymentRow,
  requestId,
  type SeedPayment,
  serveAuthority,
} from '../test/authority-store-contract.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

let pg: PostgresContainer;
let database: Database;

beforeAll(async () => {
  pg = await startPostgres();
  await migratePayment(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'payment-authority-data-test', max: 4 });
}, 180_000);

afterAll(async () => {
  await closeAllServed();
  await database?.close();
  pg?.stop();
});

afterEach(closeAllServed);

/** 결제를 만든 시각: 시험 기간(기준 + 10~12일)과 겹치지 않는 1년 앞 */
const CREATED_AT = new Date(BASE_MS - 365 * DAY);

/** DB에만 있는 칸. 주지 않으면 씨앗 표시대로 평범한 값을 채운다 */
interface DbOnly {
  cardBin?: string;
  paymentMethodRef?: string;
  virtualAccountNo?: string | null;
  virtualAccountBank?: string | null;
  depositDueAt?: Date | null;
  pgPaymentRef?: string;
  pgConfirmToken?: string;
  idempotencyKey?: string;
  pgTxId?: string;
}

/** 메모리 씨앗과 같은 값을 payment 표에 넣는다(필수 칸은 따로 채운다) */
async function seedDb(seed: PaymentSeed, dbOnly: ReadonlyMap<string, DbOnly> = new Map()): Promise<void> {
  const rows = seed.map((p, i) => {
    const x = dbOnly.get(p.id) ?? {};
    // 가상계좌 표시: 짝수 번째는 번호+기한, 홀수 번째는 기한만(T-1의 두 갈래를 모두 지난다)
    const vaNo = x.virtualAccountNo !== undefined ? x.virtualAccountNo : p.hasVirtualAccount && i % 2 === 0 ? `9${String(i).padStart(11, '0')}` : null;
    const vaBank = x.virtualAccountBank !== undefined ? x.virtualAccountBank : vaNo ? '088' : null;
    const due = x.depositDueAt !== undefined ? x.depositDueAt : p.hasVirtualAccount ? new Date(BASE_MS + 30 * DAY) : null;
    return {
      ...p,
      vaNo,
      vaBank,
      due,
      cardBin: p.hasCardRef ? (x.cardBin ?? '123456') : null,
      methodRef: p.hasCardRef ? (x.paymentMethodRef ?? `pm-${p.id}`) : null,
      pgPaymentRef: x.pgPaymentRef ?? `ref-${p.id}`,
      pgConfirmToken: x.pgConfirmToken ?? null,
      idempotencyKey: x.idempotencyKey ?? `confirm-${p.id}`,
      pgTxId: x.pgTxId ?? null,
    };
  });
  const c = new pgLib.Client({ connectionString: pg.url });
  await c.connect();
  try {
    await c.query(
      `insert into payment (id, order_id, event_id, attempt_id, attempt_no, pg, pg_payment_ref, pg_confirm_token, amount, status, idempotency_key,
                            authenticated_at, created_at, approved_at, status_changed_at, next_query_at, deposit_due_at, virtual_account_no,
                            virtual_account_bank, payment_method_ref, card_bin, pg_tx_id)
       select id, order_id, gen_random_uuid(), gen_random_uuid(), 1, 'TOSS', pg_payment_ref, pg_confirm_token, amount, status, idem,
              $13::timestamptz, $13::timestamptz, approved_at, $13::timestamptz,
              case when status in ('UNKNOWN', 'AWAITING_DEPOSIT') then $13::timestamptz end, due, va_no, va_bank, method_ref, card_bin, pg_tx_id
       from unnest($1::uuid[], $2::uuid[], $3::text[], $4::text[], $5::int[], $6::text[], $7::text[], $8::timestamptz[], $9::timestamptz[],
                   $10::text[], $11::text[], $12::text[], $14::text[], $15::text[])
         as t(id, order_id, pg_payment_ref, pg_confirm_token, amount, status, idem, approved_at, due, va_no, va_bank, method_ref, card_bin, pg_tx_id)`,
      [
        rows.map((r) => r.id),
        rows.map((r) => r.orderId),
        rows.map((r) => r.pgPaymentRef),
        rows.map((r) => r.pgConfirmToken),
        rows.map((r) => r.amount),
        rows.map((r) => r.status),
        rows.map((r) => r.idempotencyKey),
        rows.map((r) => r.approvedAt?.toISOString() ?? null),
        rows.map((r) => r.due?.toISOString() ?? null),
        rows.map((r) => r.vaNo),
        rows.map((r) => r.vaBank),
        rows.map((r) => r.methodRef),
        CREATED_AT.toISOString(),
        rows.map((r) => r.cardBin),
        rows.map((r) => r.pgTxId),
      ],
    );
  } finally {
    await c.end();
  }
}

describeAuthorityStoreContract('PostgreSQL 저장소', async (seed) => {
  await seedDb(seed);
  return new DrizzleAuthorityPayments(database);
});

describe('C-T77 payment DB 저장소', () => {
  test('C-T77 ④ payment 금지 칸(DB에만 있는 칸): 카드 BIN·카드 등록 표시·가상계좌 번호·은행·결제사 결제 키·승인 토큰·멱등 키·결제사 거래 ID의 카나리아가 응답 어디에도 없고 결제 수단은 T-1 규칙대로다', async () => {
    const tag = () => randomUUID().slice(0, 8);
    const card = payment({ hasCardRef: true, hasVirtualAccount: false, status: 'APPROVED' });
    const vaNumberOnly = payment({ hasCardRef: false, hasVirtualAccount: true, status: 'APPROVED' });
    const vaDueOnly = payment({ hasCardRef: false, hasVirtualAccount: true, status: 'AWAITING_DEPOSIT', approvedAt: null });
    const unknown = payment({ hasCardRef: false, hasVirtualAccount: false, status: 'PARTIAL_CANCELED' });
    const canaries = {
      cardBin: `CANARY-BIN-${tag()}`,
      paymentMethodRef: `CANARY-PMR-${tag()}`,
      pgPaymentRef: `CANARY-PGREF-${tag()}`,
      pgConfirmToken: `CANARY-TOKEN-${tag()}`,
      idempotencyKey: `CANARY-IDEM-${tag()}`,
      pgTxId: `CANARY-TX-${tag()}`,
    };
    const vaCanaries = { virtualAccountNo: `CANARY-VA-${tag()}`, virtualAccountBank: `CANARY-BANK-${tag()}` };
    await seedDb(
      [card, vaNumberOnly, vaDueOnly, unknown],
      new Map<string, DbOnly>([
        [card.id, canaries],
        // 가상계좌 번호만 있고 입금 기한은 없다 / 입금 기한만 있고 번호는 없다(T-1의 두 갈래)
        [vaNumberOnly.id, { ...vaCanaries, depositDueAt: null, pgPaymentRef: `CANARY-PGREF2-${tag()}` }],
        [vaDueOnly.id, { virtualAccountNo: null, virtualAccountBank: null, depositDueAt: new Date(BASE_MS + 3 * DAY) }],
      ]),
    );
    const s = await serveAuthority(new DrizzleAuthorityPayments(database));

    const seeded: SeedPayment[] = [card, vaNumberOnly, vaDueOnly, unknown];
    const page = await s.call('ExtractAuthorityRows', { data_request_id: requestId(), order_ids: seeded.map((p) => p.orderId), item: BUYER_INFO, cursor: '' });
    expect(page).toEqual({ rows: [...seeded].sort(byOrderId).map(paymentRow), next_cursor: '' });
    const methods = new Map((page.rows as { payment_meta: { order_id: string; method: string } }[]).map((r) => [r.payment_meta.order_id, r.payment_meta.method]));
    expect(Object.fromEntries(seeded.map((p) => [p.orderId, methods.get(p.orderId)]))).toEqual({
      [card.orderId]: 'CARD',
      [vaNumberOnly.orderId]: 'VIRTUAL_ACCOUNT',
      [vaDueOnly.orderId]: 'VIRTUAL_ACCOUNT',
      [unknown.orderId]: 'UNKNOWN',
    });
    for (const m of methods.values()) expect(METHODS).toContain(m);

    const body = JSON.stringify(page);
    for (const v of [...Object.values(canaries), ...Object.values(vaCanaries), 'CANARY', ...seeded.map((p) => p.id)]) expect(body).not.toContain(v);
  });
});
