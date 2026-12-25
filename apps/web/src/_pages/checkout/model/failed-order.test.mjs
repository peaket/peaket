// 결제가 실패한 홀드로 다시 주문할 때(SCR-011, 소유자 결정 2026-12-25 마3)
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

register('../../../shared/lib/test-ts-resolve.mjs', import.meta.url);
const { recoverOrderedHold } = await import('./failed-order.ts');

const I = { orderId: 'o1', holdId: 'h1', purchase: {} };
const fake = (answers) => {
  const calls = [];
  return {
    calls,
    client: {
      send: async (op, o) => {
        calls.push([op.operationId, o.params, Boolean(o.purchase)]);
        const a = answers[op.operationId];
        if (a instanceof Error) throw a;
        return { data: a };
      },
    },
  };
};

test('SCR-011 마3 끝난 주문의 홀드는 서명한 요청으로 풀고 좌석을 다시 고르게 한다', async () => {
  for (const status of ['FAILED', 'EXPIRED', 'COMPENSATED']) {
    const f = fake({ getOrder: { status } });
    assert.equal(await recoverOrderedHold(f.client, I), 'reselect', status);
    assert.deepEqual(f.calls, [['getOrder', { orderId: 'o1' }, false], ['deleteHold', { holdId: 'h1' }, true]]);
  }
  // 이미 풀린 홀드여도 다시 고르게 한다
  assert.equal(await recoverOrderedHold(fake({ getOrder: { status: 'FAILED' }, deleteHold: new Error('404') }).client, I), 'reselect');
});

test('SCR-011 마3 살아 있는 주문과 읽지 못한 주문은 홀드를 건드리지 않고 잇는다', async () => {
  for (const order of [{ status: 'CREATED' }, { status: 'ACCEPTED' }, { status: 'CONFIRMED' }, {}, new Error('503')]) {
    const f = fake({ getOrder: order });
    assert.equal(await recoverOrderedHold(f.client, I), 'resume');
    assert.equal(f.calls.length, 1);
  }
});
