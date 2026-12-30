// C-T19 ①③⑤: 사건 `audit.data-accessed`를 `admin_data_access` 행으로 푸는 규칙과 점검 읽기 면.
// 정본: docs/api/asyncapi.yaml DataAccessed, docs/data.md admin_data_access,
// docs/features/control-tower.md §7·C-T19(보존 끝은 접근한 때 + 2년 달력, 점검은 [시작, 끝)).
import { describe, expect, test } from 'vitest';
import type { DataAccessed } from '@peaket/contracts/asyncapi';
import {
  MemoryAdminDataAccessStore,
  MemoryAuditChain,
  accessLogRetainUntil,
  adminDataAccessRowOf,
  adminDataAccessRowSha256,
} from '../src/modules/audit/index.js';
import { detectDownloadFindings } from '../src/modules/access-review/index.js';

const NOW = Date.parse('2026-11-15T00:00:00.000Z');
const ACCOUNT = '0194f065-0000-7000-8000-0000000000b1';
const PROMOTER = '0194f065-0000-7000-8000-0000000000c1';
const EVENT = '0194f065-0000-7000-8000-0000000000d1';

const list = (o: Partial<DataAccessed> = {}): DataAccessed => ({
  eventKey: '0194f065-0000-7000-8000-0000000000a1',
  sourceService: 'core-svc',
  actorAccountId: ACCOUNT,
  actorRole: 'partner_admin',
  action: 'LIST',
  targetKind: 'ATTENDEE_LIST',
  promoterId: PROMOTER,
  eventId: EVENT,
  pageLimit: 50,
  cursor: 'c1',
  targetCount: 49,
  sourceIp: '203.0.113.7',
  occurredAt: '2026-11-15T00:00:00.000Z',
  ...o,
});

const download = (o: Partial<DataAccessed> = {}): DataAccessed => ({
  eventKey: '0194f065-0000-7000-8000-0000000000a2',
  sourceService: 'core-svc',
  actorAccountId: ACCOUNT,
  actorRole: 'partner_admin',
  action: 'DOWNLOAD',
  targetKind: 'ATTENDEE_LIST',
  promoterId: PROMOTER,
  eventId: EVENT,
  reason: '현장 명단 대조',
  format: 'CSV',
  targetCount: 2,
  sourceIp: '2001:db8::9',
  occurredAt: '2026-11-15T00:00:00.000Z',
  ...o,
});

describe('C-T19 ①③ adminDataAccessRowOf', () => {
  test('C-T19 ① LIST 사건은 필터·보존 끝·받은 시각을 행으로 푼다', () => {
    const row = adminDataAccessRowOf(list(), NOW + 1_000);
    expect(row).toStrictEqual({
      id: '0194f065-0000-7000-8000-0000000000a1',
      adminAccountId: ACCOUNT,
      actorRole: 'partner_admin',
      promoterId: PROMOTER,
      action: 'LIST',
      targetKind: 'ATTENDEE_LIST',
      eventId: EVENT,
      filter: { limit: 50, cursor: 'c1' },
      occurredAtMs: NOW,
      reason: null,
      targetCount: 49,
      format: null,
      sourceIp: '203.0.113.7',
      sourceService: 'core-svc',
      recordedAtMs: NOW + 1_000,
      retainUntilMs: accessLogRetainUntil(NOW),
    });
    expect(new Date(row.retainUntilMs).toISOString()).toBe('2028-11-15T00:00:00.000Z');
    expect(row.filter).toStrictEqual({ limit: 50, cursor: 'c1' });
  });

  test('C-T19 ① DOWNLOAD 사건은 형식·사유를 행에 담고 filter는 빈 객체다', () => {
    const row = adminDataAccessRowOf(download(), NOW);
    expect(row).toMatchObject({ action: 'DOWNLOAD', reason: '현장 명단 대조', format: 'CSV', targetCount: 2, sourceIp: '2001:db8::9', filter: {} });
    // 윤일은 2년 뒤 3월 1일이다(730일로 세지 않는다)
    expect(new Date(adminDataAccessRowOf(download({ occurredAt: '2028-02-29T12:00:00.000Z' }), NOW).retainUntilMs).toISOString()).toBe('2030-03-01T12:00:00.000Z');
  });

  test('C-T19 ③ 계약·모양이 틀린 사건은 쓰지 않고 거절한다', () => {
    const bad: [string, DataAccessed][] = [
      ['IP 없음', list({ sourceIp: '' })],
      ['IP 모양 아님', list({ sourceIp: 'abc' })],
      ['계정 없음', list({ actorAccountId: '' })],
      ['회차 없음', list({ eventId: undefined })],
      ['보기에 사유', { ...list(), reason: '사유' }],
      ['보기에 형식', { ...list(), format: 'CSV' }],
      ['보기 limit 없음', { ...list(), pageLimit: undefined }],
      ['내려받기에 사유 없음', download({ reason: undefined })],
      ['내려받기에 형식 없음', download({ format: undefined })],
      ['건수 음수', download({ targetCount: -1 })],
      ['시각 아님', download({ occurredAt: '언젠가' })],
    ];
    for (const [what, event] of bad) {
      const err = (() => {
        try {
          adminDataAccessRowOf(event, NOW);
          return undefined;
        } catch (e) {
          return e;
        }
      })();
      expect(err, what).toBeInstanceOf(RangeError);
      // 보류 오류 글에 값(IP·계정 ID)을 싣지 않는다
      expect((err as Error).message, what).not.toContain('203.0.113.7');
      expect((err as Error).message, what).not.toContain(ACCOUNT);
    }
  });
});

const ORDER = '0194f065-0000-7000-8000-0000000000e1';
const PRODUCT = '0194f065-0000-7000-8000-0000000000f1';
const shippingBase = { eventKey: '0194f065-0000-7000-8000-0000000000a3', sourceService: 'core-svc', actorAccountId: ACCOUNT, actorRole: 'partner_member', targetKind: 'SHIPPING_LIST', promoterId: PROMOTER, sourceIp: '203.0.113.7', occurredAt: '2026-11-15T00:00:00.000Z' } as const;
const addressView = (o: Partial<DataAccessed> = {}): DataAccessed => ({ ...shippingBase, action: 'VIEW_UNMASKED', orderId: ORDER, targetCount: 1, ...o });
const shippingDownload = (o: Partial<DataAccessed> = {}): DataAccessed => ({ ...shippingBase, action: 'DOWNLOAD', reason: '발송 준비', format: 'CSV', targetCount: 3, itemStatuses: ['READY', 'SHIPPED'], ...o });

describe('FR-064 초대권 목록 접근(ADR-0712)', () => {
  test('RS-T15 ④ 초대권 목록을 본 일은 회차와 함께 남고, 내려받기나 배송지 칸은 거절한다', () => {
    const seen = list({ targetKind: 'INVITATION_LIST', sourceService: 'purchase-svc', pageLimit: 3, targetCount: 3 });
    expect(adminDataAccessRowOf(seen, NOW)).toMatchObject({ action: 'LIST', targetKind: 'INVITATION_LIST', eventId: EVENT, promoterId: PROMOTER, sourceService: 'purchase-svc', filter: { limit: 3 }, targetCount: 3 });
    for (const wrong of [download({ targetKind: 'INVITATION_LIST' }), list({ targetKind: 'INVITATION_LIST', eventId: undefined }), list({ targetKind: 'INVITATION_LIST', orderId: ORDER })]) {
      expect(() => adminDataAccessRowOf(wrong, NOW)).toThrow(RangeError);
    }
  });
});

describe('FR-064 굿즈 배송지 접근(ADR-0531)', () => {
  test('FR-064 ③ 배송지 보기는 본 주문을, 배송 명단은 거른 조건을 filter에 남긴다', () => {
    expect(adminDataAccessRowOf(addressView(), NOW)).toMatchObject({ action: 'VIEW_UNMASKED', targetKind: 'SHIPPING_LIST', promoterId: PROMOTER, eventId: null, filter: { orderId: ORDER }, reason: null, format: null, targetCount: 1 });
    expect(adminDataAccessRowOf(shippingDownload(), NOW)).toMatchObject({ action: 'DOWNLOAD', eventId: null, filter: { statuses: ['READY', 'SHIPPED'] }, reason: '발송 준비', format: 'CSV', targetCount: 3 });
    expect(adminDataAccessRowOf(shippingDownload({ productId: PRODUCT, orderedFrom: '2026-11-01', orderedTo: '2026-11-15' }), NOW).filter).toEqual({ statuses: ['READY', 'SHIPPED'], productId: PRODUCT, from: '2026-11-01', to: '2026-11-15' });
  });

  test('FR-064 ④ 종류와 행동의 짝이 맞지 않거나 다른 종류의 칸이 섞이면 거절한다', () => {
    const bad: [string, DataAccessed][] = [
      ['주문 없는 배송지 보기', addressView({ orderId: undefined })],
      ['사유가 있는 배송지 보기', addressView({ reason: '사유' })],
      ['명단 조건이 있는 배송지 보기', addressView({ itemStatuses: ['READY'] })],
      ['파트너 없는 배송지 보기', addressView({ promoterId: undefined })],
      ['배송지의 한 페이지 보기', addressView({ action: 'LIST', pageLimit: 50 })],
      ['회차가 있는 배송 명단', shippingDownload({ eventId: EVENT })],
      ['조건 없는 배송 명단', shippingDownload({ itemStatuses: undefined })],
      ['사유 없는 배송 명단', shippingDownload({ reason: undefined })],
      ['예매자 명단의 원문 열기', list({ action: 'VIEW_UNMASKED' })],
      ['주문이 있는 예매자 명단', download({ orderId: ORDER })],
    ];
    for (const [what, event] of bad) expect(() => adminDataAccessRowOf(event, NOW), what).toThrow(RangeError);
  });

  test('FR-064 ⑤ 같은 조건의 배송 명단을 하루에 세 번 받으면 반복으로 잡고, 조건이 다르면 잡지 않는다', () => {
    const rowsOf = (events: DataAccessed[]) => events.map((e, i) => adminDataAccessRowOf({ ...e, eventKey: `0194f065-0000-7000-8000-00000000010${i}` }, NOW));
    expect(detectDownloadFindings(rowsOf([shippingDownload(), shippingDownload(), shippingDownload()])).map((f) => f.rule)).toEqual(['REPEAT_DOWNLOAD']);
    expect(detectDownloadFindings(rowsOf([shippingDownload(), shippingDownload({ itemStatuses: ['READY'] }), shippingDownload({ productId: PRODUCT })]))).toEqual([]);
  });
});

describe('C-T19 ①⑤ 행·체인·점검 읽기', () => {
  test('C-T19 ① 사건 하나에 행 하나와 체인 기록 하나(rowSha256만)를 쓴다', async () => {
    const chain = new MemoryAuditChain();
    const store = new MemoryAdminDataAccessStore(chain);
    expect(await store.record(adminDataAccessRowOf(list(), NOW + 1_000))).toBe('recorded');
    expect(store.rows).toHaveLength(1);
    expect(chain.entries).toHaveLength(1);
    expect(chain.entries[0]).toMatchObject({ recordType: 'ADMIN_DATA_ACCESS_RECORDED', recordId: '0194f065-0000-7000-8000-0000000000a1', payload: { rowSha256: adminDataAccessRowSha256(store.rows[0]!) } });
    expect(chain.entries[0]!.record.payload).toStrictEqual({ rowSha256: adminDataAccessRowSha256(store.rows[0]!) });
    const chainText = JSON.stringify(chain.entries[0]!.record);
    expect(chainText).not.toContain('203.0.113.7');
    expect(chainText).not.toContain(ACCOUNT);
  });

  test('C-T19 ② 같은 사건은 duplicate, 같은 eventKey의 다른 내용은 conflict다', async () => {
    const chain = new MemoryAuditChain();
    const store = new MemoryAdminDataAccessStore(chain);
    const row = adminDataAccessRowOf(list(), NOW);
    expect(await store.record(row)).toBe('recorded');
    expect(await store.record(row)).toBe('duplicate');
    // 다시 받은 시각(recorded_at)이 달라도 eventKey가 같고 사건 내용이 같으면 duplicate다
    expect(await store.record({ ...row, recordedAtMs: row.recordedAtMs + 60_000 })).toBe('duplicate');
    expect(store.rows).toHaveLength(1);
    expect(chain.entries).toHaveLength(1);
    expect(await store.record({ ...row, targetCount: 50 })).toBe('conflict');
    expect(store.rows).toHaveLength(1);
    expect(chain.entries).toHaveLength(1);
  });

  test('C-T19 ⑤ between은 [시작, 끝)의 행을 occurred_at·id 순으로 준다', async () => {
    const store = new MemoryAdminDataAccessStore(new MemoryAuditChain());
    const atStart = adminDataAccessRowOf(list({ eventKey: '0194f065-0000-7000-8000-0000000000e1' }), NOW);
    const before = adminDataAccessRowOf(list({ eventKey: '0194f065-0000-7000-8000-0000000000e2', occurredAt: '2026-11-14T23:59:59.999Z' }), NOW);
    const atEnd = adminDataAccessRowOf(list({ eventKey: '0194f065-0000-7000-8000-0000000000e3', occurredAt: '2026-11-15T00:00:00.001Z' }), NOW);
    for (const row of [before, atEnd, atStart]) await store.record(row);
    expect((await store.between(NOW, NOW + 1)).map((r) => r.id)).toEqual([atStart.id]);
    expect(await store.between(NOW, NOW)).toEqual([]);
    expect((await store.between(NOW - 1, NOW + 1)).map((r) => r.id)).toEqual([before.id, atStart.id]);
  });
});
