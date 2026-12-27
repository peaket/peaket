// C-T39 고른 명령의 감사 기록과 내보낸 검증 묶음의 기록이 같다(SCR-031, ADR-0612, ADR-0348 결정 8). 실제 PostgreSQL 18과 HTTP 경계로 본다.
// 게시 작업의 캘린더와 버킷만 메모리 대역이다(짝 시험은 audit-public-anchor.int.test.ts).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, createService, fakeClock, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import {
  AuditCheckpointPublisher,
  DrizzleAuditChain,
  DrizzleAuditPublishStore,
  MemoryAuditPublicStore,
  MemoryOpenTimestampsCalendar,
  ephemeralCheckpointSigner,
} from '../src/modules/audit/index.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { adminAccountsForCommands, reauthFor } from './reauth.js';

const NOW = Date.parse('2026-12-27T11:20:00.000+09:00');
const identity = new FakeIdentity();
let container: PostgresContainer | undefined;
let db: Database;
let admin: pg.Client;
let svc: Awaited<ReturnType<typeof createService>>;

interface CheckpointRef {
  checkpointId: string;
  no: number;
  fromSeq: number;
  toSeq: number;
  signed: boolean;
}
interface AuditRecordView {
  seq: number;
  recordType: string;
  createdAt: string;
  checkpoint: CheckpointRef | null;
}

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  db = createDatabase({ url: container.url, applicationName: 'ops-svc-command-audit-records-it' });
  admin = new pg.Client({ connectionString: container.url });
  await admin.connect();
  svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ database: db, nowMs: NOW, adminAccounts: adminAccountsForCommands }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
}, 180_000);

afterAll(async () => {
  await svc?.close();
  await admin?.end().catch(() => undefined);
  await db?.close().catch(() => undefined);
  container?.stop();
});

const post = (url: string, headers: Record<string, string>, body: unknown) =>
  svc.http.inject({ method: 'POST', url, headers: { ...reauthFor(url, headers), 'content-type': 'application/json' }, payload: JSON.stringify(body) });

/** 두 사람이 승인하는 명령(회차 취소)을 접수한다 */
async function createCommand(reason: string): Promise<string> {
  const r = await post('/v1/ops/commands', identity.ops('operator'), { type: 'EVENT_CANCEL', reason, params: { eventId: randomUUID(), fault: 'ORGANIZER' } });
  expect(r.statusCode, r.payload).toBe(201);
  return (JSON.parse(r.payload) as { commandId: string }).commandId;
}
async function reject(commandId: string): Promise<void> {
  const r = await post(`/v1/ops/commands/${commandId}/rejections`, identity.ops('commander'), { reason: '범위가 틀렸습니다' });
  expect(r.statusCode, r.payload).toBe(200);
}
async function recordsOf(commandId: string): Promise<AuditRecordView[]> {
  const r = await svc.http.inject({ method: 'GET', url: `/v1/ops/commands/${commandId}`, headers: identity.ops('commander') });
  expect(r.statusCode, r.payload).toBe(200);
  return (JSON.parse(r.payload) as { auditRecords: AuditRecordView[] }).auditRecords;
}
async function checkpoint(reason: string): Promise<{ checkpointId: string; no: number; fromSeq: number; toSeq: number }> {
  const r = await post('/v1/ops/audit-checkpoints', identity.ops('commander'), { reason });
  expect(r.statusCode, r.payload).toBe(201);
  return JSON.parse(r.payload) as { checkpointId: string; no: number; fromSeq: number; toSeq: number };
}
const publish = () =>
  new AuditCheckpointPublisher({
    store: new DrizzleAuditPublishStore(db),
    chain: new DrizzleAuditChain(db),
    signer: ephemeralCheckpointSigner('command-records-it-key'),
    calendars: [new MemoryOpenTimestampsCalendar()],
    targets: [new MemoryAuditPublicStore('public'), new MemoryAuditPublicStore('anchor')],
  }).run(NOW);

describe('C-T39 명령 상세의 감사 기록과 검증 묶음(ADR-0612)', () => {
  test('C-T39 ① 명령마다 제 감사 기록만 차례로 주고, 고른 기록의 번호로 내보낸 묶음에는 그 명령의 그 기록이 들어 있다. 체크포인트가 20개 넘게 쌓인 뒤에도 같다', async () => {
    const first = await createCommand('첫째 명령');
    const second = await createCommand('둘째 명령');
    await reject(first);
    expect((await recordsOf(first)).map((r) => [r.recordType, r.checkpoint])).toEqual([['COMMAND_CREATED', null], ['COMMAND_REJECTED', null]]);

    const covering = await checkpoint('두 명령을 묶는다');
    const ref = { checkpointId: covering.checkpointId, no: covering.no, fromSeq: covering.fromSeq, toSeq: covering.toSeq };
    expect((await recordsOf(first)).map((r) => r.checkpoint)).toEqual([{ ...ref, signed: false }, { ...ref, signed: false }]);

    await publish();
    // 새 기록이 있어야 다음 번호의 체크포인트가 생긴다
    for (let i = 0; i < 21; i += 1) {
      await createCommand(`뒤에 쌓인 명령 ${i}`);
      await checkpoint(`뒤에 쌓인 체크포인트 ${i}`);
    }
    const latest = await svc.http.inject({ method: 'GET', url: '/v1/ops/audit-checkpoints?limit=20', headers: identity.ops('commander') });
    expect((JSON.parse(latest.payload) as { items: { checkpointId: string }[] }).items.map((c) => c.checkpointId)).not.toContain(covering.checkpointId);

    const picked = [...(await recordsOf(first)).map((r) => ({ commandId: first, ...r })), ...(await recordsOf(second)).map((r) => ({ commandId: second, ...r }))];
    expect(picked.map((r) => [r.commandId, r.recordType])).toEqual([[first, 'COMMAND_CREATED'], [first, 'COMMAND_REJECTED'], [second, 'COMMAND_CREATED']]);
    expect(new Set(picked.map((r) => r.seq)).size).toBe(3);
    for (const r of picked) {
      expect(r.createdAt).toBe(new Date(NOW).toISOString());
      expect(r.checkpoint).toEqual({ ...ref, signed: true });
      const res = await post(`/v1/ops/audit-checkpoints/${r.checkpoint!.checkpointId}/verification-bundles`, identity.ops('commander'), { seq: r.seq, reason: '분쟁 대응' });
      expect(res.statusCode, res.payload).toBe(201);
      const { record } = JSON.parse(res.payload) as { record: { seq: number; recordJson: string } };
      expect(record.seq).toBe(r.seq);
      expect(JSON.parse(record.recordJson)).toMatchObject({ recordId: r.commandId, recordType: r.recordType });
      const row = await admin.query<{ record_id: string; record_type: string }>('select record_id, record_type from audit_chain where seq = $1', [record.seq]);
      expect(row.rows).toEqual([{ record_id: r.commandId, record_type: r.recordType }]);
    }
  });

  test('C-T39 ② 명령 실행 앞뒤의 내부 체크포인트만 덮는 기록은 덮는 공개 체크포인트가 없다고 준다', async () => {
    const commandId = await createCommand('내부 체크포인트만 덮는 명령');
    const [created] = await recordsOf(commandId);
    await admin.query(
      `insert into audit_checkpoint (id, from_seq, to_seq, root_hash, prev_hash, reason, actor_ref, created_at, kind)
       values ($1, 1, $2, '\\x00', '\\x', 'COMMAND_EXECUTION 시험', 'SYSTEM', now(), 'EXECUTION')`,
      [randomUUID(), created!.seq],
    );
    expect((await recordsOf(commandId)).map((r) => r.checkpoint)).toEqual([null]);
  });
});
