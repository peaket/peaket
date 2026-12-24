// 정비·파기 역할이 Outbox에 넣을 수 있는 것은 정해 둔 파기 기록뿐인지 본다(ADR-0555, ASVS v5.0.0-13.2.2).
// 부르는 쪽이 그 역할의 연결과 그 역할이 적을 수 있는 대상 하나를 준다. 모두 되돌리므로 DB에 남는 것이 없다.
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { type Clock, DATA_ERASED_TOPIC, erasureRecords, uuidv7 } from '../src/index.js';

interface Connection {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, values?: unknown[]): Promise<pg.QueryResult<R>>;
}

const CALL = 'select public.peaket_erasure_record($1::uuid, $2::jsonb, $3::jsonb)';

/** 시도마다 SQLSTATE('ok'면 받아들였다). role을 주면 트랜잭션 안에서 그 역할로 바꾼다 */
export async function erasureFunctionAttempts(c: Connection, o: { clock: Clock; service: string; target: string; ref: string; role?: string }): Promise<Record<string, string>> {
  const good = erasureRecords(o.clock, { service: o.service, target: o.target, basis: 'RETENTION_EXPIRED', refs: [o.ref], erasedAt: o.clock.now() })[0]!;
  const attempt = async (text: string, values: unknown[]): Promise<string> => {
    await c.query('begin');
    try {
      if (o.role) await c.query(`set local role ${o.role}`);
      await c.query(text, values);
      return 'ok';
    } catch (err) {
      return String((err as { code?: unknown }).code);
    } finally {
      await c.query('rollback');
    }
  };
  const call = (record: unknown, headers: unknown = {}) => attempt(CALL, [uuidv7(o.clock), JSON.stringify(record), JSON.stringify(headers)]);
  const direct = (topic: string) => attempt('insert into public.outbox (id, topic, msg_key, payload) values ($1, $2, $3, $4)', [uuidv7(o.clock), topic, 'k', Buffer.from('{}')]);
  return {
    '맞는 기록': await call(good, { traceparent: '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01' }),
    '결제 사건을 바로 넣기': await direct('trade.payments'),
    '파기 기록을 바로 넣기': await direct(DATA_ERASED_TOPIC),
    '토픽을 끼워 넣기': await call({ ...good, topic: 'trade.payments' }),
    '다른 서비스': await call({ ...good, service: 'identity-svc' }),
    '맡지 않은 대상': await call({ ...good, target: 'account' }),
    '탈퇴로 속이기': await call({ ...good, basis: 'WITHDRAWAL' }),
    'ID 종류 바꾸기': await call({ ...good, refKind: 'ACCOUNT' }),
    'ID 자리에 이메일': await call({ ...good, refs: ['kim@example.com'] }),
    'ID가 글자가 아님': await call({ ...good, refs: [1] }),
    '빈 ID': await call({ ...good, refs: [] }),
    'ID 1,001개': await call({ ...good, refs: Array.from({ length: 1_001 }, () => o.ref) }),
    '칸이 빠짐': await call({ ...good, tables: undefined }),
    '기록이 null': await call(null),
    '모르는 머리말': await call(good, { 'x-admin': '1' }),
  };
}

const REFUSED = '22023';
const DENIED = '42501';
export const EXPECTED_ERASURE_ATTEMPTS: Record<string, string> = {
  '맞는 기록': 'ok',
  '결제 사건을 바로 넣기': DENIED,
  '파기 기록을 바로 넣기': DENIED,
  ...Object.fromEntries(['토픽을 끼워 넣기', '다른 서비스', '맡지 않은 대상', '탈퇴로 속이기', 'ID 종류 바꾸기', 'ID 자리에 이메일', 'ID가 글자가 아님', '빈 ID', 'ID 1,001개', '칸이 빠짐', '기록이 null', '모르는 머리말'].map((k) => [k, REFUSED])),
};

/** 함수가 정한 토픽과 키로 들어가고, 부른 트랜잭션이 되돌아가면 함께 사라지는지 본다. owner는 Outbox를 읽는 연결이다 */
export async function erasureFunctionRow(c: Connection, owner: Connection, o: { clock: Clock; service: string; target: string; ref: string; role?: string }) {
  const good = erasureRecords(o.clock, { service: o.service, target: o.target, basis: 'RETENTION_EXPIRED', refs: [o.ref], erasedAt: o.clock.now() })[0]!;
  const id = uuidv7(o.clock);
  const run = async (end: 'commit' | 'rollback') => {
    await c.query('begin');
    if (o.role) await c.query(`set local role ${o.role}`);
    await c.query(CALL, [id, JSON.stringify(good), '{}']);
    await c.query(end);
    return (await owner.query<{ topic: string; msg_key: string; payload: Buffer }>('select topic, msg_key, payload from public.outbox where id = $1', [id])).rows.map((r) => ({ topic: r.topic, key: r.msg_key, record: JSON.parse(r.payload.toString()) as unknown }));
  };
  return { good, rolledBack: await run('rollback'), committed: await run('commit') };
}

export const anyRef = (): string => randomUUID();
