// 감사 원장 읽기를 실제 PostgreSQL 18에서 본다(SCR-031 ①④⑤, ADR-0679, ops 0140·0141·0144).
// 메모리 원장과 같은 기록을 넣어 두 구현이 같은 답을 주는지 견주고, jsonb에 담긴 원문으로 해시가 다시 계산되는지 본다.
import { createHash, randomUUID } from 'node:crypto';
import { createDatabase, fakeClock, type Database } from '@peaket/platform';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import {
  AuditLedgerExports,
  DrizzleAdminDataAccessStore,
  DrizzleAuditChain,
  DrizzleAuditLedger,
  MemoryAuditChain,
  MemoryAuditLedger,
  type AuditCategory,
  type AuditLedgerFilter,
  type AuditRecord,
} from '../src/modules/audit/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-12-31T01:00:00.000Z');
const SYSTEM = '00000000-0000-0000-0000-000000000000';
const KIM = randomUUID();
const PERIOD: AuditLedgerFilter = { fromMs: NOW - 60_000, toMs: NOW + 60_000 };

let container: PostgresContainer | undefined;
let db: Database;
let ledger: DrizzleAuditLedger;
const memory = new MemoryAuditChain();
const memoryLedger = new MemoryAuditLedger(memory);

const RECORDS: AuditRecord[] = (
  [
    ['COMMAND_CREATED', { requestedBy: KIM, requestedRole: 'operator', reason: '응답 지연' }],
    ['APPROVAL_ESCALATED', { kind: 'SYSTEM_FAULT_REFUND' }],
    ['ADMIN_ACCOUNT_INVITED', { role: 'partner_admin', actorAdminAccountId: KIM, actorRole: 'commander' }],
    ['SHUFFLE_COMMIT_DISCLOSED', { actorRef: SYSTEM, actorRole: 'system' }],
    ['NOTICE_TEMPLATE_CREATED', { actorId: KIM, role: 'operator', actorRef: '' }],
    ['NOTICE_CREATED', { actorId: KIM, role: 'operator', reason: '권리 침해' }],
    ['SOMETHING_NEW', {}],
    ['EVENT_OPEN_DELAYED', { actorAccountId: KIM, role: 'commander', reason: '장애', actorRef: SYSTEM, actorRole: 'system' }],
    ['COMMAND_ACKED', { state: 'ACKED' }],
  ] as const
).map(([recordType, payload], i) => ({ recordType, recordId: randomUUID(), payload: { ...payload }, nowMs: NOW - (i % 3) * 1_000 }));

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  db = createDatabase({ url: container.url, applicationName: 'ops-svc-audit-ledger-it' });
  ledger = new DrizzleAuditLedger(db);
  const chain = new DrizzleAuditChain(db);
  for (const r of RECORDS) {
    await chain.append(r);
    await memory.append(r);
  }
});
afterAll(async () => {
  await db?.close().catch(() => undefined);
  container?.stop();
});

test('SCR-031 ⑤ 종류·행위자·기간으로 거른 답이 메모리 원장과 같다', async () => {
  const categories: AuditCategory[] = ['COMMAND', 'APPROVAL', 'ACCOUNT', 'ACCESS', 'LEGAL', 'INVESTIGATION', 'CONTENT', 'INTEGRITY', 'OTHER'];
  const filters: AuditLedgerFilter[] = [
    PERIOD,
    { ...PERIOD, toMs: NOW },
    { ...PERIOD, actorId: KIM },
    { ...PERIOD, actorKind: 'PERSON' },
    { ...PERIOD, actorKind: 'SYSTEM' },
    ...categories.map((category) => ({ ...PERIOD, category })),
  ];
  for (const f of filters) expect(await ledger.list(f, { limit: 50 }), JSON.stringify(f)).toEqual(await memoryLedger.list(f, { limit: 50 }));
  expect(await ledger.list(PERIOD, { limit: 50 })).toHaveLength(RECORDS.length);
});

test('SCR-031 ① 같은 시각이 쪽 사이에 걸려도 이어 읽으면 빠지거나 겹치지 않는다', async () => {
  const seqs: number[] = [];
  let after: { recordedAtMs: number; seq: number } | undefined;
  for (;;) {
    const page = await ledger.list(PERIOD, { limit: 3, ...(after ? { after } : {}) });
    seqs.push(...page.map((r) => r.seq));
    after = page.at(-1);
    if (page.length < 3) break;
  }
  expect(seqs).toEqual((await memoryLedger.list(PERIOD, { limit: 50 })).map((r) => r.seq));
});

test('SCR-031 ④ jsonb에 담긴 원문을 내보내도 해시가 다시 계산되고, 내보낸 줄은 사람의 접속기록으로 원장에 보인다', async () => {
  const exports = new AuditLedgerExports({ ledger, access: new DrizzleAdminDataAccessStore(db), clock: fakeClock({ now: NOW + 1_000 }) });
  const { records, exportId } = await exports.exportRecords(PERIOD, '감독기관 제출', { accountId: KIM, role: 'commander', sourceIp: '203.0.113.7' });
  expect(records.map((r) => r.seq)).toEqual(RECORDS.map((_, i) => i + 1));
  for (const r of records) expect(createHash('sha256').update(r.prevHash).update(r.recordJson!).digest('hex')).toBe(r.recordSha256);
  const [left] = await ledger.list({ ...PERIOD, category: 'ACCESS', actorId: KIM }, { limit: 5 });
  expect(left).toMatchObject({ recordType: 'ADMIN_DATA_ACCESS_RECORDED', recordId: exportId, actorKind: 'PERSON', actorId: KIM, actorRole: 'commander', reason: null });
});
