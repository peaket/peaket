// 감사 원장 목록과 기간 내보내기(openapi listOpsAuditRecords·createOpsAuditRecordExport, SCR-031 ①④⑤, FR-031, ADR-0679).
// 진짜: AuditModule 조립과 권한 가드, 처리기, 메모리 원장·접속기록 저장소(PostgreSQL 쪽 같은 규칙은 test-int/audit-ledger.int.test.ts가 본다).
import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { AuditCheckpointService, AuditModule, MemoryAdminDataAccessStore, MemoryAuditChain, MemoryAuditCheckpointStore, MemoryAuditLedger, auditCategoryOf } from '../src/modules/audit/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-31T01:00:00.000Z');
const HOUR = 60 * 60_000;
const SYSTEM = '00000000-0000-0000-0000-000000000000';
const KIM = randomUUID();
const chain = new MemoryAuditChain();
const access = new MemoryAdminDataAccessStore(chain);
const identity = new FakeIdentity();
let svc: Awaited<ReturnType<typeof createService>>;

@Module({})
class Root {}

type Role = Parameters<FakeIdentity['ops']>[0];
interface Row {
  seq: number;
  recordType: string;
  category: string;
  actorKind: string;
  actorId: string | null;
  actorRole: string | null;
  reason: string | null;
}
interface Page {
  items: Row[];
  nextCursor: string | null;
}
const iso = (ms: number) => new Date(ms).toISOString();
const PERIOD = { from: iso(NOW - 24 * HOUR), to: iso(NOW + HOUR) };
const append = (recordType: string, payload: Record<string, unknown> = {}, nowMs = NOW) => chain.append({ recordType, recordId: randomUUID(), payload, nowMs });
const get = (query: Record<string, string> = {}, role: Role = 'operator') =>
  svc.http.inject({ method: 'GET', url: `/v1/ops/audit-records?${new URLSearchParams({ ...PERIOD, ...query })}`, headers: identity.ops(role) });
const listed = async (query: Record<string, string> = {}) => (await get(query)).json<Page>();
const typesOf = (page: Page) => page.items.map((r) => r.recordType);
const exportWith = (body: Record<string, unknown> = {}, role: Role = 'commander') =>
  svc.http.inject({ method: 'POST', url: '/v1/ops/audit-record-exports', headers: identity.ops(role), payload: { ...PERIOD, reason: '공정거래위원회 제출', ...body } });

beforeAll(async () => {
  svc = await createService({
    name: 'ops-svc-audit-records',
    module: { module: Root, imports: [AuditModule.register(new AuditCheckpointService(new MemoryAuditCheckpointStore(), chain, () => NOW), { ledger: { reader: new MemoryAuditLedger(chain), access } })] },
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc.close();
});
beforeEach(() => {
  chain.entries.length = 0;
  access.rows.length = 0;
});

test('SCR-031 ①-1 명령 아닌 기록도 최근 것부터 주고, 누가 했는지를 기록마다 다른 칸에서 찾는다', async () => {
  await append('COMMAND_CREATED', { requestedBy: KIM, requestedRole: 'operator', reason: '응답 지연' }, NOW - 3_000);
  await append('ADMIN_ACCOUNT_INVITED', { role: 'partner_admin', accountId: randomUUID(), actorAdminAccountId: KIM, actorRole: 'commander' }, NOW - 2_000);
  await append('COMMAND_ACKED', { state: 'ACKED' }, NOW - 1_000);
  await append('SHUFFLE_COMMIT_DISCLOSED', { actorRef: SYSTEM, actorRole: 'system' });
  const { items } = await listed();
  expect(items.map((r) => [r.recordType, r.category, r.actorKind, r.actorId, r.actorRole, r.reason])).toEqual([
    ['SHUFFLE_COMMIT_DISCLOSED', 'INTEGRITY', 'SYSTEM', null, null, null],
    ['COMMAND_ACKED', 'COMMAND', 'SYSTEM', null, null, null],
    ['ADMIN_ACCOUNT_INVITED', 'ACCOUNT', 'PERSON', KIM, 'commander', null],
    ['COMMAND_CREATED', 'COMMAND', 'PERSON', KIM, 'operator', '응답 지연'],
  ]);
});

test('SCR-031 ①-1b 다른 서비스가 보낸 기록은 받은 시스템이 아니라 그 일을 한 사람과 역할로 보이고 그 사람으로 걸러진다', async () => {
  await append('EVENT_OPEN_DELAYED', { actorAccountId: KIM, role: 'commander', reason: '장애', actorRef: SYSTEM, actorRole: 'system' }, NOW - 1_000);
  await append('PAYOUT_ACCOUNT_CHANGED', { actorAccountId: KIM, actorRef: SYSTEM, actorRole: 'system' });
  const { items } = await listed({ actorId: KIM });
  expect(items.map((r) => [r.recordType, r.actorKind, r.actorId, r.actorRole])).toEqual([
    ['PAYOUT_ACCOUNT_CHANGED', 'PERSON', KIM, null],
    ['EVENT_OPEN_DELAYED', 'PERSON', KIM, 'commander'],
  ]);
});

test('SCR-031 ①-2 원문은 싣지 않고, 조사·법정 조치·접속 기록은 사유도 비운다', async () => {
  for (const type of ['FRAUD_ACTION_REQUESTED', 'DATA_REQUEST_APPROVED', 'ADMIN_DATA_ACCESS']) await append(type, { actorId: KIM, role: 'commander', reason: '피의자 홍길동', secret: '원문-비밀' });
  const res = await get();
  expect(res.headers['cache-control']).toBe('no-store');
  expect(res.json<Page>().items.map((r) => r.reason)).toEqual([null, null, null]);
  expect(res.payload).not.toContain('홍길동');
  expect(res.payload).not.toContain('원문-비밀');
});

test('SCR-031 ⑤-1 기간·종류·행위자로 거른다. 끝 시각의 기록은 넣지 않는다', async () => {
  await append('COMMAND_CREATED', { requestedBy: KIM }, NOW - 25 * HOUR);
  await append('COMMAND_CREATED', { requestedBy: KIM });
  await append('APPROVAL_REQUESTED', { requesterId: randomUUID() });
  await append('APPROVAL_ESCALATED', {});
  await append('SOMETHING_NEW', {});
  await append('COMMAND_CREATED', { requestedBy: KIM }, NOW + HOUR);
  expect(typesOf(await listed())).toHaveLength(4);
  expect(typesOf(await listed({ category: 'APPROVAL' }))).toEqual(['APPROVAL_ESCALATED', 'APPROVAL_REQUESTED']);
  expect(typesOf(await listed({ category: 'APPROVAL', actorKind: 'PERSON' }))).toEqual(['APPROVAL_REQUESTED']);
  expect(typesOf(await listed({ category: 'OTHER' }))).toEqual(['SOMETHING_NEW']);
  expect(typesOf(await listed({ actorId: KIM.toUpperCase() }))).toEqual(['COMMAND_CREATED']);
});

test('SCR-031 ①-3 같은 시각의 기록이 쪽 사이에 걸려도 빠지거나 겹치지 않고, 마지막 쪽은 커서가 없다', async () => {
  for (let i = 0; i < 4; i += 1) await append('COMMAND_ACKED');
  const first = await listed({ limit: '3' });
  expect(first.items.map((r) => r.seq)).toEqual([4, 3, 2]);
  const last = await listed({ limit: '3', cursor: first.nextCursor! });
  expect(last.items.map((r) => r.seq)).toEqual([1]);
  expect(last.nextCursor).toBeNull();
});

test('SCR-031 ①-4 ASVS-8.2.1 목록은 operator·commander, 내보내기는 commander만 한다', async () => {
  for (const role of ['operator', 'commander'] as const) expect((await get({}, role)).statusCode, role).toBe(200);
  for (const role of ['viewer', 'cs_agent', 'cs_lead'] as const) expect((await get({}, role)).statusCode, role).toBe(403);
  for (const role of ['viewer', 'operator', 'cs_agent', 'cs_lead'] as const) expect((await exportWith({}, role)).statusCode, role).toBe(403);
});

test('SCR-031 ①-5 ASVS-2.2.1 거꾸로 된 기간, 31일을 넘는 기간, 손댄 커서는 400이다', async () => {
  const bad: Record<string, string>[] = [
    { from: PERIOD.to, to: PERIOD.from },
    { from: iso(NOW - 32 * 24 * HOUR), to: iso(NOW) },
    { cursor: '%21%21' },
    { cursor: Buffer.from(JSON.stringify([NOW, "' or 1=1 --"])).toString('base64url') },
    { actorId: 'x' },
    { category: 'NOPE' },
    { limit: '101' },
  ];
  for (const query of bad) expect((await get(query)).statusCode, JSON.stringify(query)).toBe(400);
});

test('SCR-031 ④-1 내보낸 원문으로 해시를 다시 계산할 수 있고, 내보낸 일은 접속기록과 원장에 남는다', async () => {
  await append('COMMAND_CREATED', { requestedBy: KIM, reason: '응답 지연' }, NOW - 1_000);
  await append('FRAUD_ACTION_REQUESTED', { actorId: KIM, reason: '묶음 예매' });
  const res = await exportWith({ category: 'COMMAND' });
  expect(res.statusCode).toBe(201);
  const { records, exportId } = res.json<{ exportId: string; records: { seq: number; recordJson: string; prevHash: string; recordSha256: string }[] }>();
  expect(records.map((r) => r.seq)).toEqual([1]);
  for (const r of records) expect(createHash('sha256').update(r.prevHash).update(r.recordJson).digest('hex')).toBe(r.recordSha256);
  expect(access.rows).toEqual([expect.objectContaining({ id: exportId, action: 'DOWNLOAD', targetKind: 'AUDIT_RECORDS', format: 'JSON', targetCount: 1, reason: '공정거래위원회 제출', filter: { ...PERIOD, category: 'COMMAND' } })]);
  expect(chain.entries.at(-1)?.recordType).toBe('ADMIN_DATA_ACCESS_RECORDED');
});

test('SCR-031 ④-2 사유가 비면 400이고, 접속기록을 남기지 못하면 503으로 자료를 주지 않는다', async () => {
  await append('COMMAND_CREATED', { reason: '새면 안 되는 원문' });
  expect((await exportWith({ reason: '   ' })).statusCode).toBe(400);
  const record = access.record.bind(access);
  access.record = () => Promise.reject(new Error('db down'));
  try {
    const res = await exportWith();
    expect(res.statusCode).toBe(503);
    expect(res.payload).not.toContain('새면 안 되는 원문');
  } finally {
    access.record = record;
  }
});

test('SCR-031 ④-3 한 번에 10,000건을 넘으면 422로 기간을 나누라고 한다', async () => {
  for (let i = 0; i < 10_001; i += 1) await append('COMMAND_ACKED');
  const res = await exportWith();
  expect(res.statusCode).toBe(422);
  expect(res.json<{ type: string }>().type).toContain('too-many-audit-records');
  expect(access.rows).toHaveLength(0);
});

test('SCR-031 ⑤-2 공지 문구 관리는 콘텐츠, 신고 통보는 법정 조치로 가른다', () => {
  expect(['NOTICE_TEMPLATE_CREATED', 'NOTICE_CREATED', 'RETENTION_HOLD_SET', 'EVIDENCE_SEALED', 'scanner_device_command', 'ADMIN_DATA_ACCESS_PURGED'].map(auditCategoryOf)).toEqual(['CONTENT', 'LEGAL', 'LEGAL', 'INVESTIGATION', 'COMMAND', 'ACCESS']);
});
