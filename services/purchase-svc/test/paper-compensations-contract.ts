// 종이 표 배상 저장소의 계약 시험(ADR-0691). 메모리 구현(단위)과 purchase DB 구현(통합)이 같은 묶음을 지난다.
import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import type { PaperCompensations } from '../src/modules/box-office/index.js';

const NOW = Date.parse('2026-12-31T08:00:00.000Z');

export function paperCompensationsContract(open: () => Promise<{ store: PaperCompensations; cancelEvent(eventId: string, fault: 'ORGANIZER' | 'CONTENT_CHANGE'): Promise<void> }>): void {
  const claim = () => ({ requestId: randomUUID(), saleId: randomUUID(), eventId: randomUUID(), baseAmount: 100_000, amount: 10_000, receivedBy: randomUUID(), nowMs: NOW });

  test('BX-T19 ① 판매 하나에 배상은 하나이고, 다시 접수하면 처음 배상을 준다', async () => {
    const { store } = await open();
    const q = claim();
    const first = await store.create(q);
    expect(first).toEqual({ compensationId: first.compensationId, saleId: q.saleId, eventId: q.eventId, amount: 10_000, status: 'ACCOUNT_PENDING', receivedBy: q.receivedBy });
    expect(await store.create({ ...q, receivedBy: randomUUID() })).toEqual(first);
    expect(await store.ofSale(q.saleId)).toEqual(first);
    expect(await store.find(first.compensationId)).toEqual(first);
  });

  test('BX-T19 ② 송금 결과는 계좌를 기다리는 배상에 한 번만 적힌다', async () => {
    const { store } = await open();
    const { compensationId } = await store.create(claim());
    await store.saveTransfer({ compensationId, status: 'REQUESTED', accountLast4: '4321', transferId: 'tr-1', nowMs: NOW + 1_000 });
    await store.saveTransfer({ compensationId, status: 'FAILED', accountLast4: '9999', nowMs: NOW + 2_000 });
    expect(await store.find(compensationId)).toMatchObject({ status: 'REQUESTED', accountLast4: '4321' });
  });

  test('BX-T19 ③ 배상 대상으로 취소가 확정된 회차만 까닭과 함께 준다', async () => {
    const { store, cancelEvent } = await open();
    const eventId = randomUUID();
    expect(await store.compensableCancellation(eventId)).toBeUndefined();
    await cancelEvent(eventId, 'ORGANIZER');
    expect((await store.compensableCancellation(eventId))?.fault).toBe('ORGANIZER');
  });
}
