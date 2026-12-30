// N-T53 빠진 알림의 PostgreSQL 쪽(0167~0169, ADR-0681·0682): 넘겨받은 주소의 잠금과 권한, 굿즈 주문 소식 읽기, 파트너 알림의 새 종류.
// 운영과 같은 역할로 붙는다: 발송기는 core_notify, 굿즈 읽기는 core_app, 정비는 core_maintenance.
import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
import { createDatabase, type Database, fakeClock, systemClock } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { coreMaintenanceTasks } from '../src/maintenance-tasks.js';
import { DrizzleDirectAddresses, DrizzlePartnerNoticeStore, PartnerNotices } from '../src/modules/notify/index.js';
import { DrizzleMerchOrderNews } from '../src/modules/shop/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-30T03:00:00.000Z');
const SECRET = randomBytes(32).toString('base64url');
const SELLER = randomUUID();
let pg: PostgresContainer;
let admin: Database;
let app: Database;
let notify: Database;
let maintenance: Database;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'missing-notices-int-admin', max: 2 });
  app = await loginFor(admin, pg, 'core_app_login', 'core_app', 2);
  notify = await loginFor(admin, pg, 'core_notify_login', 'core_notify', 2);
  maintenance = await loginFor(admin, pg, 'core_maintenance_login', 'core_maintenance', 2);
  await admin.pool.query('insert into promoter (id, legal_name, email) values ($1, $2, $3)', [SELLER, '하늘기획', 'seller@example.test']);
}, 180_000);

afterAll(async () => {
  await Promise.allSettled([app?.close(), notify?.close(), maintenance?.close()]);
  await admin?.close();
  pg?.stop();
});

/** 매표소 알림만 회차를 찾는다 */
const NO_ROUNDS = { findRound: async () => undefined };

describe('N-T53 넘겨받은 주소', () => {
  const now = new Date();
  const later = new Date(now.getTime() + HOUR);

  test('N-T53 ① 받은 파드가 아니어도 읽을 수 있고, 표에는 암호문만 있으며, 보낸 뒤 지운다 [ASVS v5.0.0-11.3.2] [ASVS v5.0.0-14.2.4]', async () => {
    const received = new DrizzleDirectAddresses(notify, SECRET);
    const otherPod = new DrizzleDirectAddresses(notify, SECRET);
    await received.put('ACCOUNT_WITHDRAWN:a', 'gone@example.test', later);
    await received.put('ACCOUNT_WITHDRAWN:a', 'second@example.test', later);
    expect(await otherPod.get('ACCOUNT_WITHDRAWN:a', now)).toBe('gone@example.test');
    const { rows } = await admin.pool.query<{ sealed_address: Buffer }>('select sealed_address from notification_direct_address');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.sealed_address.toString('latin1')).not.toContain('gone@example.test');
    await otherPod.delete('ACCOUNT_WITHDRAWN:a');
    expect(await received.get('ACCOUNT_WITHDRAWN:a', now)).toBeUndefined();
  });

  test('N-T53 ② 다른 알림의 암호문을 옮겨 붙이거나 다른 키로 열면 열리지 않고, 기한이 지난 주소는 주지 않는다 [ASVS v5.0.0-11.3.3]', async () => {
    const addresses = new DrizzleDirectAddresses(notify, SECRET);
    await addresses.put('k:one', 'one@example.test', later);
    await admin.pool.query("insert into notification_direct_address select 'k:two', sealed_address, expires_at from notification_direct_address where dedup_key = 'k:one'");
    await expect(addresses.get('k:two', now)).rejects.toThrow();
    await expect(new DrizzleDirectAddresses(notify, randomBytes(32).toString('base64url')).get('k:one', now)).rejects.toThrow();
    expect(await addresses.get('k:one', later)).toBeUndefined();
  });

  test('N-T53 ③ 팬 경로의 역할은 주소 표를 읽지 못하고, 정비는 기한이 지난 행만 지운다 [ASVS v5.0.0-13.2.2]', async () => {
    await admin.pool.query('delete from notification_direct_address');
    const addresses = new DrizzleDirectAddresses(notify, SECRET);
    await addresses.put('old', 'old@example.test', new Date(now.getTime() - HOUR));
    await addresses.put('live', 'live@example.test', later);
    await expect(app.pool.query('select dedup_key from notification_direct_address')).rejects.toMatchObject({ code: '42501' });
    await expect(maintenance.pool.query('select sealed_address from notification_direct_address')).rejects.toMatchObject({ code: '42501' });
    await coreMaintenanceTasks(maintenance, systemClock, {}).tasks.find((t) => t.name === 'notification-direct-address-purge')!.run(new AbortController().signal);
    expect((await admin.pool.query('select dedup_key from notification_direct_address')).rows).toEqual([{ dedup_key: 'live' }]);
  });
});

describe('N-T53 굿즈 주문 소식', () => {
  const product = randomUUID();
  const at = (hoursAgo: number): Date => new Date(NOW - hoursAgo * HOUR);

  beforeAll(async () => {
    await admin.pool.query(
      `insert into product (id, promoter_id, type, schema_version, name, status, price, shipping_fee, return_shipping_fee, limited_qty, transferable, ticket_linked, fulfillments, commission_rate_bp, attributes, version, published_at, updated_at)
       values ($1, $2, 'MERCH', 1, '응원봉', 'PUBLISHED', 30000, 2500, 3000, null, false, false, '{DELIVERY}', 1000, '{}', 1, now(), now())`,
      [product, SELLER],
    );
  });
  beforeEach(() => admin.pool.query('delete from merch_order_item; delete from merch_order'));

  async function order(o: { status: string; paidAt?: Date; orderedAt?: Date; reservedUntil?: Date; items?: { trackingNo?: string; shippedAt?: Date; returnAt?: Date; ticketLinked?: boolean }[] }) {
    const id = randomUUID();
    const accountId = randomUUID();
    await admin.pool.query(
      `insert into merch_order (id, order_number, account_id, promoter_id, status, pg, fulfillment, amount, shipping_fee, pg_store, payment_id, ordered_at, paid_at, stock_reserved_until)
       values ($1, $2, $3, $4, $5, 'TOSS', 'DELIVERY', 32500, 2500, 'STANDARD', $6, $7, $8, $9)`,
      [id, `M${id.slice(0, 12)}`, accountId, SELLER, o.status, randomUUID(), o.orderedAt ?? at(2), o.paidAt ?? null, o.reservedUntil ?? null],
    );
    for (const i of o.items ?? []) {
      await admin.pool.query(
        `insert into merch_order_item (id, order_id, promoter_id, product_id, product_name, quantity, unit_amount, commission_rate_bp, option_snapshot, status, fulfillment, ticket_linked, tracking_no, shipped_at, return_requested_at)
         values ($1, $2, $3, $4, '응원봉', 1, 30000, 1000, '{}', $5, 'DELIVERY', $6, $7, $8, $9)`,
        [randomUUID(), id, SELLER, product, i.returnAt ? 'RETURN_REQUESTED' : 'SHIPPED', i.ticketLinked ?? false, i.trackingNo ?? null, i.shippedAt ?? null, i.returnAt ?? null],
      );
    }
    return { id, accountId };
  }

  test('N-T53 ④ 결제·입금 대기·발송을 오래된 것부터 주고, 한 송장으로 보낸 상품들은 소식 하나다', async () => {
    const news = new DrizzleMerchOrderNews(app);
    const paid = await order({ status: 'PAID', paidAt: at(3) });
    const waiting = await order({ status: 'AWAITING_DEPOSIT', orderedAt: at(2), reservedUntil: new Date('2026-12-31T15:09:00.000Z') });
    const shipped = await order({ status: 'PAID', paidAt: at(48), items: [{ trackingNo: '6890', shippedAt: at(1) }, { trackingNo: '6890', shippedAt: at(1) }, { trackingNo: '6891', shippedAt: at(0.5) }] });
    await order({ status: 'EXPIRED' });
    expect(await news.since(NOW - 24 * HOUR, 100)).toEqual([
      { orderId: paid.id, accountId: paid.accountId, result: 'PAID', amount: 32_500, sellerName: '하늘기획' },
      { orderId: waiting.id, accountId: waiting.accountId, result: 'DEPOSIT_REQUESTED', amount: 32_500, dueAt: '2026-12-31T14:59:00.000Z', sellerName: '하늘기획' },
      { orderId: shipped.id, accountId: shipped.accountId, result: 'SHIPPED', trackingNo: '6890', sellerName: '하늘기획' },
      { orderId: shipped.id, accountId: shipped.accountId, result: 'SHIPPED', trackingNo: '6891', sellerName: '하늘기획' },
    ]);
    expect(await news.since(NOW - 24 * HOUR, 2)).toHaveLength(2);
  });

  test('N-T53 ⑫ 우리나 판매자가 한 취소와 환불 계좌 요청을 주고, 산 사람의 취소·반품과 이어 만든 환급은 주지 않는다(ADR-0674)', async () => {
    const news = new DrizzleMerchOrderNews(app);
    const { id, accountId } = await order({ status: 'PAID', paidAt: at(48), items: [{}] });
    const refund = async (o: { kind: string; reason: string; hoursAgo: number; needsAccount?: boolean; replaces?: string }) => {
      const refundId = randomUUID();
      await admin.pool.query(
        `insert into merch_refund (id, order_id, item_ids, amount, reason, status, kind, fail_reason, account_required_at, replaces_refund_id, created_at, updated_at)
         values ($1, $2, array[$3]::uuid[], 30000, $4, $5, $6, $7, $8, $9, $10, $10)`,
        [refundId, id, randomUUID(), o.reason, o.needsAccount ? 'REJECTED' : 'CANCELLED', o.kind, o.needsAccount ? 'REFUND_ACCOUNT_REQUIRED' : null, o.needsAccount ? at(o.hoursAgo - 0.1) : null, o.replaces ?? null, at(o.hoursAgo)],
      );
      return refundId;
    };
    const seller = await refund({ kind: 'SYSTEM', reason: 'SELLER_UNAVAILABLE', hoursAgo: 3 });
    const unclaimed = await refund({ kind: 'UNCLAIMED', reason: 'UNCLAIMED', hoursAgo: 2, needsAccount: true });
    await refund({ kind: 'UNCLAIMED', reason: 'UNCLAIMED', hoursAgo: 1, replaces: unclaimed });
    await refund({ kind: 'USER_CANCEL', reason: 'USER_CANCEL', hoursAgo: 1 });
    await refund({ kind: 'RETURN', reason: 'RETURN', hoursAgo: 1, needsAccount: true });
    await refund({ kind: 'SYSTEM', reason: 'EVENT_CANCELLED', hoursAgo: 30 });
    const base = { orderId: id, accountId, amount: 30_000, sellerName: '하늘기획' };
    expect(await news.since(NOW - 24 * HOUR, 100)).toEqual([
      { ...base, result: 'CANCELLED', refundId: seller, reason: 'SELLER_UNAVAILABLE' },
      { ...base, result: 'CANCELLED', refundId: unclaimed, reason: 'UNCLAIMED' },
      { ...base, result: 'REFUND_ACCOUNT_REQUIRED', refundId: unclaimed },
    ]);
  });

  test('N-T53 ⑤ 함께 요청한 반품은 하나로 주고 티켓에 딸린 상품은 뺀다. 판매자에게 이메일과 알림함으로 한 번 알린다', async () => {
    const news = new DrizzleMerchOrderNews(app);
    const returned = await order({ status: 'PAID', items: [{ returnAt: at(1) }, { returnAt: at(1) }] });
    await order({ status: 'PAID', items: [{ returnAt: at(1), ticketLinked: true }] });
    const requests = await news.returnsRequestedSince(NOW - 24 * HOUR, 100);
    expect(requests).toEqual([{ orderId: returned.id, orderNumber: `M${returned.id.slice(0, 12)}`, promoterId: SELLER, requestedAt: at(1) }]);
    const notices = new PartnerNotices(new DrizzlePartnerNoticeStore(notify), fakeClock({ now: NOW }), NO_ROUNDS);
    await notices.merchReturnRequested(requests[0]!);
    await notices.merchReturnRequested(requests[0]!);
    expect((await admin.pool.query("select kind, count(*)::int as n from partner_notification where kind = 'MERCH_RETURN_REQUESTED' group by kind")).rows).toEqual([{ kind: 'MERCH_RETURN_REQUESTED', n: 1 }]);
    expect((await admin.pool.query("select vars, target_id from partner_inbox where kind = 'MERCH_RETURN_REQUESTED'")).rows).toEqual([{ vars: { orderNumber: requests[0]!.orderNumber }, target_id: returned.id }]);
  });

  test('N-T53 ⑥ 정산 계좌 변경 알림도 0168의 종류 검사를 지나 두 곳에 남는다', async () => {
    const notices = new PartnerNotices(new DrizzlePartnerNoticeStore(notify), fakeClock({ now: NOW }), NO_ROUNDS);
    const change = { noticeId: `payout-account-changed:${randomUUID()}`, promoterId: SELLER, changedAt: at(0), holdUntil: at(-72) };
    expect(await notices.payoutAccountChanged(change)).toEqual({ created: 1, duplicate: 0 });
    expect((await admin.pool.query('select kind from partner_inbox where logical_key = $1', [change.noticeId])).rows).toEqual([{ kind: 'PAYOUT_ACCOUNT_CHANGED' }]);
    // 새 검사는 옛 줄까지 검증됐다
    expect((await admin.pool.query("select conname from pg_constraint where conname in ('partner_inbox_kind_check', 'partner_notification_kind_check') and not convalidated")).rows).toEqual([]);
  });
});
