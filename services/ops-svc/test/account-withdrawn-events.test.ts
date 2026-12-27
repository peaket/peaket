// 탈퇴 사건 소비자(ADR-0627, docs/data.md §6 '예매 제한 기록', docs/security/data-classification.md '탈퇴 사건의 pid 사본'). 실제 Kafka와 DB는 통합 시험 몫이다.
import { randomUUID } from 'node:crypto';
import type { ConsumedMessage, HeldEventInput, HeldEventStore } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { ACCOUNTS_WITHDRAWN_TOPIC, AccountWithdrawnEventsHandler, type OpsCommandEventsHandler, OpsTopicsHandler, pidFreeHeldEvents } from '../src/consumers/index.js';

const PID = 'pid-secret-0001';
const event = (over: Record<string, unknown> = {}) => ({
  eventKey: randomUUID(),
  accountId: randomUUID(),
  pids: [PID],
  withdrawnAt: '2026-12-28T01:00:00.000Z',
  purgeBy: '2027-01-02T01:00:00.000Z',
  ...over,
});
const message = (value: unknown, topic = ACCOUNTS_WITHDRAWN_TOPIC): ConsumedMessage => ({
  topic,
  partition: 0,
  offset: 1n,
  key: null,
  value: value === null ? null : Buffer.from(typeof value === 'string' ? value : JSON.stringify(value), 'utf8'),
  headers: {},
  timestamp: 0,
});
const harness = () => {
  const marked: [string, string][] = [];
  const withdrawn = new AccountWithdrawnEventsHandler({ markWithdrawn: async (id, at) => void marked.push([id, at.toISOString()]) });
  // type-escape: 탈퇴 사건은 명령 처리기를 부르지 않는다. 부르면 시험이 던진다
  return { marked, handler: new OpsTopicsHandler({} as OpsCommandEventsHandler, undefined, withdrawn) };
};

describe('V-T32 ㉝ 탈퇴 사건', () => {
  test('V-T32 ㉝-1 계정과 탈퇴한 때만 넘기고, 업무 키는 계정이다', async () => {
    const { handler, marked } = harness();
    const e = event({ accountId: '0194B241-0000-7000-8000-0000000000AB' });
    const decoded = handler.decode(message(e));
    expect(handler.keyOf(decoded)).toBe('account:0194b241-0000-7000-8000-0000000000ab');
    expect(handler.eventKeyOf(decoded)).toBe(e.eventKey);
    expect(JSON.stringify(decoded)).not.toContain(PID);
    await handler.handle(decoded);
    expect(marked).toEqual([['0194b241-0000-7000-8000-0000000000ab', '2026-12-28T01:00:00.000Z']]);
  });

  test('V-T32 ㉝-2 계약 모양이 아니면 던지고, 오류 글에 값을 싣지 않는다', () => {
    const { handler } = harness();
    for (const bad of [null, `{"pids":["${PID}"`, event({ withdrawnAt: PID }), event({ accountId: PID })]) {
      let text = '';
      try {
        handler.decode(message(bad));
      } catch (err) {
        text = String(err);
      }
      expect(text).toContain('계약 모양');
      expect(text).not.toContain(PID);
    }
  });

  test('V-T32 ㉝-3 보류 표에는 사람 식별자 없이 넣고, 읽지 못한 값은 버리며, 다른 토픽은 그대로 둔다', async () => {
    const held: HeldEventInput[] = [];
    const inner = { hold: async (e: HeldEventInput) => void held.push(e), holdIfHeld: async (e: HeldEventInput) => (held.push(e), true) };
    // type-escape: 이 시험은 보류 넣기 둘만 부른다
    const store = pidFreeHeldEvents(inner as unknown as HeldEventStore);
    // type-escape: 감싸기는 토픽과 값만 본다
    const input = (m: ConsumedMessage) => ({ topic: m.topic, value: m.value }) as HeldEventInput;
    const e = event();
    await store.hold(input(message(e)));
    await store.holdIfHeld(input(message(`{"pids":["${PID}"`)));
    await store.hold(input(message({ note: 'x' }, 'ops.command-events')));
    expect(held.map((h) => (h.value ? JSON.parse(h.value.toString('utf8')) : null))).toEqual([{ eventKey: e.eventKey, accountId: e.accountId, withdrawnAt: e.withdrawnAt }, null, { note: 'x' }]);
  });
});
