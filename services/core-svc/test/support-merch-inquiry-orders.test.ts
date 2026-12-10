// core support의 굿즈 주문번호 fallback(ADR-0396 결정 7). 티켓(purchase)이 404면 굿즈(core DB)를 한 번 더 본다.
// 한 원천이 죽어도 다른 원천의 답은 살리고, 둘 다 죽으면 접수를 503으로 닫을 수 있게 오류를 던진다.
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, test } from 'vitest';
import { CompositeInquiryOrders } from '../src/modules/support/application/composite-inquiry-orders.js';
import { DrizzleMerchInquiryOrders } from '../src/modules/support/adapters/db/drizzle-merch-inquiry-orders.js';
import type { InquiryOrders, MerchInquiryOrders } from '../src/modules/support/domain/ports.js';

const A = '0194f065-0000-7000-8000-0000000000aa';
const MERCH = 'M261203000001';

const purchase = (resolve: InquiryOrders['resolve']): InquiryOrders => ({
  resolve,
  resolveMany: async () => new Map(),
});
const merch = (resolve: MerchInquiryOrders['resolve'], many: MerchInquiryOrders['resolveMany'] = async () => new Map()): MerchInquiryOrders => ({ resolve, resolveMany: many });

describe('ADR-0396 문의 주문 확인 fallback', () => {
  test('ADR-0396 티켓에서 404면 굿즈 주문번호로 찾아 표시를 준다', async () => {
    const orders = new CompositeInquiryOrders(
      purchase(async () => null),
      merch(async (_account, ref) => (ref === MERCH ? { summary: '공식 응원봉 · 2개 · 결제 완료' } : null)),
    );
    expect(await orders.resolve(A, MERCH)).toEqual({ summary: '공식 응원봉 · 2개 · 결제 완료' });
    expect(await orders.resolve(A, 'M261203999999')).toBeNull();
  });

  test('ADR-0396 티켓 원천이 죽어도 굿즈가 찾으면 답하고, 굿즈가 없으면 티켓 오류를 그대로 던진다', async () => {
    const boom = new Error('purchase down');
    const orders = new CompositeInquiryOrders(
      purchase(async () => {
        throw boom;
      }),
      merch(async () => ({ summary: '공식 응원봉 · 2개 · 결제 완료' })),
    );
    expect(await orders.resolve(A, MERCH)).toEqual({ summary: '공식 응원봉 · 2개 · 결제 완료' });

    const missing = new CompositeInquiryOrders(
      purchase(async () => {
        throw boom;
      }),
      merch(async () => null),
    );
    await expect(missing.resolve(A, MERCH)).rejects.toBe(boom);
  });

  test('ADR-0396 목록 확인은 두 원천을 합치고, 한쪽 실패는 다른 쪽 결과로 흡수한다', async () => {
    const orders = new CompositeInquiryOrders(
      purchase(async () => null),
      merch(async () => null, async () => new Map([[MERCH, { summary: '공식 응원봉 · 2개 · 결제 완료' }]])),
    );
    const merged = await orders.resolveMany(A, [MERCH]);
    expect(merged.get(MERCH)).toEqual({ summary: '공식 응원봉 · 2개 · 결제 완료' });

    const partial = new CompositeInquiryOrders(
      { resolve: async () => null, resolveMany: async () => { throw new Error('purchase down'); } },
      merch(async () => null, async () => new Map([[MERCH, { summary: '공식 응원봉 · 2개 · 결제 완료' }]])),
    );
    expect((await partial.resolveMany(A, [MERCH])).size).toBe(1);

    const bothDown = new CompositeInquiryOrders(
      { resolve: async () => null, resolveMany: async () => { throw new Error('purchase down'); } },
      { resolve: async () => null, resolveMany: async () => { throw new Error('core down'); } },
    );
    await expect(bothDown.resolveMany(A, [MERCH])).rejects.toThrow('purchase down');
  });

  test('ADR-0396 0070 이전 주문은 order_number가 null이어도 M+UUID 앞 12자리로 찾는다', async () => {
    let captured: unknown;
    const db = {
      db: {
        execute: async (query: unknown) => {
          captured = query;
          return { rows: [] };
        },
      },
    };
    const read = new DrizzleMerchInquiryOrders(db as never);
    await read.resolve(A, 'M0194F0650000');
    const compiled = new PgDialect().sqlToQuery(captured as never);
    expect(compiled.sql).toContain('order_number is null');
    expect(compiled.sql).toContain("'M' || upper(substr(replace(o.id::text, '-', ''), 1, 12))");
  });

  test('ADR-0396 core DB 읽기는 상품 이름·수량·상태만 요약하고, 요청한 번호 키로 돌려준다', async () => {
    const db = {
      db: {
        execute: async () => ({
          rows: [{ id: '0194f065-0000-7000-8000-0000000000cc', order_number: MERCH, status: 'PAID', item_count: 2, quantity: 3, first_name: '공식 응원봉' }],
        }),
      },
    };
    const read = new DrizzleMerchInquiryOrders(db as never);
    expect(await read.resolve(A, MERCH)).toEqual({ summary: '공식 응원봉 외 1건 · 3개 · 결제 완료' });
    const many = await read.resolveMany(A, [MERCH.toLowerCase()]);
    expect([...many.keys()]).toEqual([MERCH.toLowerCase()]);
    expect(many.get(MERCH.toLowerCase())?.summary).toContain('공식 응원봉');
    expect(await read.resolve('not-a-uuid', MERCH)).toBeNull();
  });
});
