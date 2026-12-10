// C-T19 ①②③: ops-svc `audit.data-accessed` 소비자 처리기 시험(가짜 메시지·메모리 저장소).
// 실제 Kafka·PostgreSQL은 test-int/data-access*.int.test.ts의 몫이다(T4 전에는 가짜 사건으로 경계만 닫는다).
// 정본: docs/streaming.md §2.6 'ops-svc 접근 기록 소비자', docs/features/control-tower.md §7·C-T19.
import { fakeClock, type ConsumedMessage } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { DATA_ACCESSED_TOPIC, DataAccessEventsHandler, OPS_DATA_ACCESS_GROUP } from '../src/consumers/index.js';
import { MemoryAdminDataAccessStore, MemoryAuditChain, adminDataAccessRowSha256 } from '../src/modules/audit/index.js';

const NOW = Date.parse('2026-11-15T00:00:00.000Z');
const clock = fakeClock({ now: NOW });
const ACCOUNT = '0194f065-0000-7000-8000-0000000000b1';
const PROMOTER = '0194f065-0000-7000-8000-0000000000c1';
const EVENT = '0194f065-0000-7000-8000-0000000000d1';

const list = (o: Record<string, unknown> = {}): Record<string, unknown> => ({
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

let offset = 0n;
const message = (value: unknown, key: string | null = ACCOUNT): ConsumedMessage => ({
  topic: DATA_ACCESSED_TOPIC,
  partition: 0,
  offset: ++offset,
  key,
  value: value === null ? null : Buffer.from(typeof value === 'string' ? value : JSON.stringify(value), 'utf8'),
  headers: {},
  timestamp: NOW,
});

function harness() {
  const chain = new MemoryAuditChain();
  const store = new MemoryAdminDataAccessStore(chain);
  return { handler: new DataAccessEventsHandler(store, clock), store, chain };
}

describe('C-T19 ①③ audit.data-accessed 소비자 처리기', () => {
  test('C-T19 ① 사건 하나를 행 하나와 체인 하나로 쓰고 업무 키는 eventKey다', async () => {
    const { handler, store, chain } = harness();
    const decoded = handler.decode(message(list()));
    expect(decoded.kind).toBe('event');
    expect(handler.keyOf(decoded)).toBe('0194f065-0000-7000-8000-0000000000a1');
    expect(handler.eventKeyOf(decoded)).toBe('0194f065-0000-7000-8000-0000000000a1');
    await handler.handle(decoded);
    expect(store.rows).toHaveLength(1);
    expect(chain.entries).toHaveLength(1);
    expect(chain.entries[0]).toMatchObject({
      recordType: 'ADMIN_DATA_ACCESS_RECORDED',
      recordId: '0194f065-0000-7000-8000-0000000000a1',
      payload: { rowSha256: adminDataAccessRowSha256(store.rows[0]!) },
    });
    expect(store.rows[0]).toMatchObject({ filter: { limit: 50, cursor: 'c1' }, sourceIp: '203.0.113.7', sourceService: 'core-svc', recordedAtMs: NOW });
  });

  test('C-T19 ② 같은 사건을 다시 받으면 행·체인이 그대로이고 성공한다', async () => {
    const { handler, store, chain } = harness();
    await handler.handle(handler.decode(message(list())));
    // 나중에 다시 받아 recorded_at이 달라도 같은 사건이면 duplicate다
    const later = new DataAccessEventsHandler(store, fakeClock({ now: NOW + 60_000 }));
    await later.handle(later.decode(message(list())));
    expect(store.rows).toHaveLength(1);
    expect(chain.entries).toHaveLength(1);
  });

  test('C-T19 ② 같은 eventKey에 다른 내용이 오면 던져 보류로 보낸다', async () => {
    const { handler, store, chain } = harness();
    await handler.handle(handler.decode(message(list())));
    const conflict = handler.decode(message(list({ targetCount: 50 })));
    await expect(handler.handle(conflict)).rejects.toBeInstanceOf(RangeError);
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]!.targetCount).toBe(49);
    expect(chain.entries).toHaveLength(1);
  });

  test('C-T19 ③ 값 없음·JSON 아님·계약 모양 아님은 bad로 보류하고 아무것도 쓰지 않는다', async () => {
    const { handler, store } = harness();
    const values: [string, unknown][] = [
      ['값 없음', null],
      ['JSON 아님', '{not json'],
      ['객체 아님', [1, 2]],
      ['IP 없음', list({ sourceIp: undefined })],
      ['모르는 action', list({ action: 'VIEW' })],
    ];
    for (const [what, value] of values) {
      const decoded = handler.decode(message(value));
      expect(decoded.kind, what).toBe('bad');
      expect(handler.eventKeyOf(decoded), what).toBeUndefined();
      expect(handler.keyOf(decoded), what).toContain(`bad:${DATA_ACCESSED_TOPIC}:`);
      await expect(handler.handle(decoded), what).rejects.toBeInstanceOf(RangeError);
    }
    // 모양 규칙 위반(계약은 통과하지만 LIST에 사유가 있거나 회차가 없음)은 handle이 거절한다
    await expect(handler.handle(handler.decode(message(list({ reason: '사유' }))))).rejects.toBeInstanceOf(RangeError);
    await expect(handler.handle(handler.decode(message(list({ eventId: undefined }))))).rejects.toBeInstanceOf(RangeError);
    expect(store.rows).toHaveLength(0);
  });

  test('C-T19 ③ 보류 오류 글에 접속지·계정 ID 원문을 싣지 않는다', async () => {
    const { handler } = harness();
    const decoded = handler.decode(message(list({ sourceIp: 'abc' })));
    const err = await handler.handle(decoded).then(
      () => undefined,
      (e: unknown) => e as Error,
    );
    expect(err).toBeInstanceOf(RangeError);
    expect(err!.message).not.toContain('abc');
    expect(err!.message).not.toContain(ACCOUNT);
    // 계약은 통과했으므로 업무 키는 eventKey다(값이 아니라 사건 식별자)
    expect(decoded.kind).toBe('event');
    expect(handler.keyOf(decoded)).toBe('0194f065-0000-7000-8000-0000000000a1');
  });

  test('C-T19 접근 기록 소비자 그룹은 명령 사건 그룹과 다르다', () => {
    expect(OPS_DATA_ACCESS_GROUP('ci')).toBe('peaket.ops-svc-data-access.ci');
    expect(OPS_DATA_ACCESS_GROUP('prod')).not.toBe('peaket.ops-svc.prod');
    expect(DATA_ACCESSED_TOPIC).toBe('audit.data-accessed');
  });
});
