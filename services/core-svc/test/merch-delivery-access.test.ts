// 굿즈 배송지의 보유 기간과 접속기록 사건의 모양(POL-023, FR-064, SCR-023, ADR-0531).
// 정본: docs/security/data-classification.md '파트너 제공 굿즈 배송 명단', docs/api/asyncapi.yaml DataAccessed.
import { describe, expect, test } from 'vitest';
import { deliveryExportedEvent, deliveryRetentionOf, deliveryViewedEvent, parseShipmentCsv, type ShopOrderItem } from '../src/modules/shop/index.js';

type Progress = Pick<ShopOrderItem, 'status' | 'shippedAt' | 'deliveredAt'>;
const at = (iso: string) => new Date(iso);
const ms = (iso: string) => Date.parse(iso);
const item = (o: Partial<Progress>): Progress => ({ status: 'READY', shippedAt: null, deliveredAt: null, ...o });
const delivered = (iso: string) => item({ status: 'DELIVERED', shippedAt: at('2026-08-01T00:00:00Z'), deliveredAt: at(iso) });

describe('POL-023 배송지를 볼 수 있는 기간', () => {
  test('POL-023 ① 배송 완료 3개월 뒤 그날의 0시(KST)까지 보이고 그 뒤에는 끝난다', () => {
    const one = [delivered('2026-08-05T10:00:00+09:00')];
    const end = '2026-11-05T00:00:00+09:00';
    expect(deliveryRetentionOf(one, ms(end))).toEqual({ kind: 'open', endsAt: at(end) });
    expect(deliveryRetentionOf(one, ms(end) + 1)).toEqual({ kind: 'ended' });
  });

  test('POL-023 ② 배송 완료 기록이 없으면 송장 등록 14일 뒤를 배송 완료로 본다', () => {
    const shipped = [item({ status: 'SHIPPED', shippedAt: at('2026-07-22T10:00:00+09:00') })];
    const end = '2026-11-05T00:00:00+09:00';
    expect(deliveryRetentionOf(shipped, ms(end))).toEqual({ kind: 'open', endsAt: at(end) });
    expect(deliveryRetentionOf(shipped, ms(end) + 1)).toEqual({ kind: 'ended' });
  });

  test('POL-023 ③ 항목마다 배송 완료일이 다르면 가장 늦은 항목으로 센다', () => {
    const two = [delivered('2026-08-20T10:00:00+09:00'), delivered('2026-08-05T10:00:00+09:00')];
    expect(deliveryRetentionOf(two, ms('2026-11-10T00:00:00+09:00'))).toEqual({ kind: 'open', endsAt: at('2026-11-20T00:00:00+09:00') });
  });

  test('POL-023 ④ 아직 보내지 않은 항목이 있으면 끝이 없고, 보내기 전에 취소된 항목은 세지 않는다', () => {
    const old = delivered('2026-01-05T10:00:00+09:00');
    const now = ms('2026-11-05T00:00:00Z');
    expect(deliveryRetentionOf([old, item({})], now)).toEqual({ kind: 'open', endsAt: null });
    expect(deliveryRetentionOf([old, item({ status: 'CANCELLED' })], now)).toEqual({ kind: 'ended' });
    expect(deliveryRetentionOf([item({ status: 'CANCELLED' }), item({ status: 'REFUNDED' })], now)).toEqual({ kind: 'unneeded' });
  });

  test('POL-023 ⑤ 받은 뒤 반품·환급된 항목은 배송 완료일로 센다', () => {
    const refunded = item({ status: 'REFUNDED', shippedAt: at('2026-10-01T00:00:00Z'), deliveredAt: at('2026-10-05T10:00:00+09:00') });
    expect(deliveryRetentionOf([refunded], ms('2026-11-05T00:00:00Z'))).toEqual({ kind: 'open', endsAt: at('2027-01-05T00:00:00+09:00') });
  });
});

const FACTS = {
  eventKey: '0194f065-0000-7000-8000-0000000000a1',
  promoterId: '0194f065-0000-7000-8000-0000000000c1',
  accessor: { accountId: '0194f065-0000-7000-8000-0000000000b1', role: 'partner_member', clientIp: '203.0.113.7' },
  nowMs: ms('2026-11-05T00:00:00Z'),
};
const EXPORTED = { reason: '배송 준비', format: 'CSV', count: 3, statuses: ['SHIPPED', 'READY', 'SHIPPED'] } as const;

describe('FR-064 배송지 접속기록 사건', () => {
  test('FR-064 ① 명단 사건은 같은 조건을 다른 차례로 골라도 같은 조건으로 남는다', () => {
    expect(deliveryExportedEvent(FACTS, EXPORTED).itemStatuses).toEqual(['READY', 'SHIPPED']);
    expect(deliveryExportedEvent(FACTS, { ...EXPORTED, statuses: ['READY', 'SHIPPED'] })).toEqual(deliveryExportedEvent(FACTS, EXPORTED));
  });

  test('FR-064 ② 접속지·역할·사유가 비면 사건을 만들지 않고, 오류에 받은 값을 싣지 않는다', () => {
    const withAccessor = (o: Partial<typeof FACTS.accessor>) => ({ ...FACTS, accessor: { ...FACTS.accessor, ...o } });
    expect(() => deliveryViewedEvent(withAccessor({ clientIp: 'not-an-ip' }), 'o')).toThrow(/^배송지 접속기록의 접속지가 IP 모양이 아니다$/);
    expect(() => deliveryViewedEvent(withAccessor({ role: '' }), 'o')).toThrow(/^배송지 접속기록의 행위자가 비었다$/);
    expect(() => deliveryExportedEvent(FACTS, { ...EXPORTED, reason: '  ' })).toThrow(/^배송 명단 접속기록의 사유가 비었다$/);
  });
});

describe('SCR-023 주문 번호가 있는 송장 양식', () => {
  const A = '0194f065-0000-7000-8000-0000000000e1';
  const B = '0194f065-0000-7000-8000-0000000000e2';
  const parse = (...lines: string[]) => parseShipmentCsv(new TextEncoder().encode(lines.join('\r\n')));

  test('SCR-023 ① 주문 번호 칸은 읽지 않고, 송장을 적지 않은 줄은 건너뛰며 줄 번호는 파일 그대로다', () => {
    expect(parse('itemId,carrier,trackingNo,orderNumber', `${A},,,M261105000001`, `${B},CJ,1234567890,M261105000002`)).toEqual([{ row: 3, target: { by: 'item', id: B }, carrier: 'CJ', trackingNo: '1234567890' }]);
  });

  test('SCR-023 ② 택배사만 적은 줄과 칸 수가 다른 줄은 건너뛰지 않고 실패로 알린다', () => {
    const rows = parse('itemId,carrier,trackingNo,orderNumber', `${A},CJ,,M261105000001`, `${B},CJ,1234567890`);
    expect(rows.map((r) => [r.row, r.preFailed])).toEqual([
      [2, 'INVALID_FORMAT'],
      [3, 'INVALID_FORMAT'],
    ]);
  });

  test('SCR-023 ③ 칸이 셋인 파일은 송장이 빈 줄을 지금처럼 실패로 알린다', () => {
    expect(parse('itemId,carrier,trackingNo', `${A},,`)).toMatchObject([{ row: 2, preFailed: 'INVALID_FORMAT' }]);
  });
});
