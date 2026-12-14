// F-06-3-s2b2 판 A: 지급 감사 기록의 원본 대조를 공용 승인 표로 옮겨도 v1.0.0이 쓴 기록·체크포인트의 결과가 같고, 공용 표의 변조를 모두 찾는지
// 실제 PostgreSQL 18에서 본다(Docker 엔진이 필요하다. 없으면 건너뛰지 않고 실패한다).
// 정본: docs/review/plans/F-06-3-s2b2.md §1.2·§3.2·§5.3, ADR-0465 결정 5, docs/features/control-tower.md §7, docs/security/asvs/settlement.md V16.4.2.
// v1.0.0 쪽은 태그에서 옮긴 fixtures/payout-v1-0-0.ts다. 체크포인트를 만들고 검증하는 나머지 코드는 v1.0.0과 지금이 같다
// (git diff v1.0.0 a351254d3 -- services/ops-svc/src/modules/audit 이 빈 출력). 그래서 v1.0.0의 검증은 지금 서비스에 v1.0.0의 원본 대조를 끼워 부른다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AuditCheckpointService, DrizzleAuditChain, DrizzleAuditCheckpointStore, type AuditChainEntry, type AuditCheckpoint } from '../src/modules/audit/checkpoint.js';
import { DrizzlePayoutApprovalStore } from '../src/modules/payouts/adapters/db/drizzle-store.js';
import type { PayoutApprovalRecord } from '../src/modules/payouts/index.js';
import { V1AuditChain, V1PayoutApprovalStore } from './fixtures/payout-v1-0-0.js';
import {
  auditOf, connect, done, executing, expectSameTables, expired, failed, followMigration, migrateOnly, pending, portoneAudit, rejected, rowsOf, SECOND_COMMANDER, silently, T0, V1_LAST_MIGRATION,
} from './payout-cutover-stage.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const VERIFIED_AT = T0 + 3_600_000;
let container: PostgresContainer;
let root: pg.Client;
let template = '';
const closers: (() => Promise<void>)[] = [];

const urlOf = (name: string, options = ''): string => container.url.replace(/\/peaket$/, `/${name}${options}`);
async function emptyDatabase(prefix: string, from = 'template1'): Promise<string> {
  const name = `${prefix}_${randomUUID().slice(0, 8)}`;
  await root.query(`create database ${name} template ${from}`);
  return name;
}
async function open(name: string, options = ''): Promise<{ db: Database; admin: pg.Client }> {
  const db = createDatabase({ url: urlOf(name, options), applicationName: 's2b2-audit' });
  const admin = await connect(urlOf(name));
  closers.push(() => db.close(), () => admin.end());
  return { db, admin };
}
const serviceOf = (db: Database, chain: DrizzleAuditChain = new DrizzleAuditChain(db)): AuditCheckpointService =>
  new AuditCheckpointService(new DrizzleAuditCheckpointStore(db), chain, () => VERIFIED_AT);

beforeAll(async () => {
  container = await startPostgres();
  root = await connect(container.url);
  // 끝까지 올린 DB 하나를 본으로 두고 시험마다 복사한다(서로의 행·트리거·감사 사슬이 섞이지 않는다)
  template = await emptyDatabase('s2b2_audit_tpl');
  await migrateOps(urlOf(template));
}, 180_000);

afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

afterAll(async () => {
  await root?.end().catch(() => undefined);
  container?.stop();
});

/** 감사 다섯 종류가 모두 나오는 승인 하나(요청 → 승인 → 실패 → 다시 승인 → 완료)와 반려 하나, 만료 하나, 포트원 실행 하나 */
async function writeHistory(store: Pick<DrizzlePayoutApprovalStore, 'insert' | 'save'>, chain: DrizzleAuditChain): Promise<{ all: PayoutApprovalRecord; refused: PayoutApprovalRecord; portone: PayoutApprovalRecord }> {
  const put = async (r: PayoutApprovalRecord): Promise<void> => {
    expect(await store.save(r, auditOf(r))).toBe(true);
  };
  const all = pending({ amount: 24_920_000 });
  await store.insert(all, auditOf(all));
  const first = executing(all, 1);
  const broken = failed(first, 2);
  const again = executing(broken, 3);
  for (const r of [first, broken, again, done(again, 4)]) await put(r);
  const refused = pending({ pg: 'PORTONE', pgStore: 'STANDARD', payoutDate: '2027-01-01', amount: 0, statementCount: 0, payeeDigest: null });
  await store.insert(refused, auditOf(refused));
  const refusedOnce = failed(executing(refused, 5), 6);
  await put(executing(refused, 5));
  await put(refusedOnce);
  await put(rejected(refusedOnce, 7, SECOND_COMMANDER));
  // 지급일이 뉴욕의 여름 시각이 끝나는 날이다
  const late = pending({ payoutDate: '2026-11-01' });
  await store.insert(late, auditOf(late));
  await put(expired(late, 8));
  const portone = pending({ pg: 'PORTONE', pgStore: 'STANDARD', amount: 777_000 });
  await store.insert(portone, auditOf(portone));
  await chain.append(portoneAudit(portone.batchId, 777_000));
  return { all, refused, portone };
}

const entriesOf = async (db: Database): Promise<readonly AuditChainEntry[]> => {
  const chain = new DrizzleAuditChain(db);
  return chain.entriesBetween(1, await chain.headSeq());
};
const FIVE_TYPES = ['PAYOUT_APPROVAL_REQUESTED', 'PAYOUT_BATCH_EXECUTING', 'PAYOUT_BATCH_FAILED', 'PAYOUT_BATCH_DONE', 'PAYOUT_APPROVAL_REJECTED'] as const;

describe('F-06-3 S2B2-C 지급 감사의 원본 대조(실제 PostgreSQL)', () => {
  test('F-06-3 S2B2-C01 [ASVS v5.0.0-16.4.2] v1.0.0이 쓴 감사 기록과 체크포인트는 올린 뒤에도 바이트까지 그대로이고, 새 코드의 검증 결과가 시간대와 상관없이 모든 칸까지 같다', async () => {
    const name = await emptyDatabase('s2b2_c01');
    const applied = await migrateOnly(urlOf(name), (f) => f <= V1_LAST_MIGRATION);
    expect(applied.at(-1)).toBe(V1_LAST_MIGRATION);
    const { db, admin } = await open(name);
    const v1Chain = new V1AuditChain(db);
    const v1 = serviceOf(db, v1Chain);
    await writeHistory(new V1PayoutApprovalStore(db), v1Chain);
    const internal = await v1.create({ reason: 'S2B2-C01 실행 앞', actorRef: 'system', kind: 'EXECUTION' });
    // 승인이 없는 묶음의 수기 실행도 기록에 있다(v1.0.0은 원본이 없으면 참으로 본다)
    await v1Chain.append(portoneAudit(randomUUID(), 1_000));
    const manual = await v1.create({ reason: 'S2B2-C01 수동', actorRef: 'commander', kind: 'MANUAL' });

    const types = (await rowsOf(admin, 'select distinct record_type as t from audit_chain order by 1')).map((r) => r.t);
    expect(types).toEqual(['AUDIT_CHECKPOINT_CREATED', 'PAYOUT_APPROVAL_EXPIRED', 'PAYOUT_APPROVAL_REJECTED', 'PAYOUT_APPROVAL_REQUESTED', 'PAYOUT_BATCH_DONE', 'PAYOUT_BATCH_EXECUTING', 'PAYOUT_BATCH_FAILED', 'PAYOUT_PORTONE_EXECUTION']);
    const before = { internal: await v1.verify(internal.checkpointId), manual: await v1.verify(manual.checkpointId) };
    expect(before.internal).toMatchObject({ valid: true, rootValid: true, prevValid: true, kind: 'EXECUTION', fromSeq: 1, checkedAtMs: VERIFIED_AT });
    expect(before.manual).toMatchObject({ valid: true, rootValid: true, prevValid: true, kind: 'MANUAL', no: 1, fromSeq: 1 });
    const bytes = async (): Promise<unknown[]> => [
      await rowsOf(admin, 'select c::text as t from audit_chain c order by seq'),
      await rowsOf(admin, 'select c::text as t from audit_checkpoint c order by to_seq'),
      await rowsOf(admin, 'select h::text as t from audit_chain_head h'),
    ];
    const bytesBefore = await bytes();

    const up = await migrateOps(urlOf(name));
    expect(up.applied).toContain(followMigration());
    expect(await bytes()).toEqual(bytesBefore);

    const zone = process.env.TZ;
    try {
      for (const [tz, offset] of [['Asia/Seoul', -540], ['UTC', 0], ['America/New_York', 300]] as const) {
        process.env.TZ = tz;
        expect(new Date('2026-11-20T00:00:00Z').getTimezoneOffset(), `${tz}가 실제로 걸렸다`).toBe(offset);
        // DB 세션의 시간대도 같이 바꾼 새 연결로 본다
        const at = await open(name, `?options=${encodeURIComponent(`-c TimeZone=${tz}`)}`);
        const service = serviceOf(at.db);
        expect(await service.verify(internal.checkpointId), tz).toEqual(before.internal);
        expect(await service.verify(manual.checkpointId), tz).toEqual(before.manual);
      }
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
    expect(await bytes()).toEqual(bytesBefore);
  }, 180_000);

  describe('새 코드가 쓴 기록', () => {
    const history = async (): Promise<{ db: Database; admin: pg.Client; all: PayoutApprovalRecord; refused: PayoutApprovalRecord; portone: PayoutApprovalRecord; checkpoint: AuditCheckpoint; service: AuditCheckpointService }> => {
      const { db, admin } = await open(await emptyDatabase('s2b2_c', template));
      const chain = new DrizzleAuditChain(db);
      const wrote = await writeHistory(new DrizzlePayoutApprovalStore(db), chain);
      const service = serviceOf(db, chain);
      const checkpoint = await service.create({ reason: 'S2B2-C', actorRef: 'commander' });
      expect(await service.verify(checkpoint.checkpointId)).toMatchObject({ valid: true, rootValid: true });
      return { db, admin, ...wrote, checkpoint, service };
    };
    /** 승인 하나에 달린 지급 기록의 종류별 대조 결과(포트원 실행은 묶음 ID로 달린다) */
    const matches = async (db: Database, recordId: string): Promise<Record<string, boolean>> => {
      const chain = new DrizzleAuditChain(db);
      const out: Record<string, boolean> = {};
      for (const e of await entriesOf(db)) {
        if (e.record?.recordId !== recordId) continue;
        const ok = await chain.sourceMatches(e);
        const type = e.record.recordType;
        if (type in out && out[type] !== ok) throw new Error(`${type} 기록끼리 결과가 다르다`);
        out[type] = ok;
      }
      return out;
    };
    const every = (types: readonly string[], ok: boolean): Record<string, boolean> => Object.fromEntries(types.map((t) => [t, ok]));
    const ALL_TYPES = FIVE_TYPES.filter((t) => t !== 'PAYOUT_APPROVAL_REJECTED');
    const REFUSED_TYPES = FIVE_TYPES.filter((t) => t !== 'PAYOUT_BATCH_DONE');

    test('F-06-3 S2B2-C02 [ASVS v5.0.0-16.4.2] 공용 표의 대조 값 아홉 칸은 하나만 바꿔도 그 승인의 다섯 종류 기록이 모두 거짓이고 체크포인트가 변조로 드러나며, 되돌리면 참이다', async () => {
      const { db, admin, all, refused, checkpoint, service } = await history();
      const other = randomUUID();
      const cases: readonly (readonly [string, string, string])[] = [
        ['approval_request', 'target_ref', `'${other}'`],
        ['payout_batch_approval', 'batch_id', `'${other}'`],
        ['payout_batch_approval', 'pg', "case pg when 'TOSS' then 'PORTONE' else 'TOSS' end"],
        ['payout_batch_approval', 'pg_store', "case pg_store when 'ESCROW' then 'STANDARD' else 'ESCROW' end"],
        ['payout_batch_approval', 'payout_date', 'payout_date + 1'],
        ['approval_request', 'amount', 'amount + 1'],
        ['payout_batch_approval', 'statement_count', 'statement_count + 1'],
        ['approval_request', 'requested_by', `'${other}'`],
        ['approval_request', 'kind', "'SYSTEM_FAULT_REFUND'"],
      ];
      for (const target of [{ r: all, types: ALL_TYPES }, { r: refused, types: REFUSED_TYPES }]) {
        const id = target.r.approvalId;
        expect(await matches(db, id)).toEqual(every(target.types, true));
        for (const [table, column, value] of cases) {
          const key = table === 'approval_request' ? 'id' : 'approval_id';
          const [was] = await rowsOf(admin, `select ${column}::text as v from ${table} where ${key} = $1`, [id]);
          // 옛 표는 건드리지 않는다: 공용 표만 고친 사람을 찾아야 한다
          await silently(admin, `update ${table} set ${column} = ${value} where ${key} = '${id}'`);
          expect(await matches(db, id), `${table}.${column}`).toEqual(every(target.types, false));
          expect(await service.verify(checkpoint.checkpointId), `${table}.${column}`).toMatchObject({ valid: false, rootValid: false, prevValid: true });
          await silently(admin, `update ${table} set ${column} = '${String(was!.v)}' where ${key} = '${id}'`);
          expect(await service.verify(checkpoint.checkpointId), `${table}.${column} 되돌림`).toMatchObject({ valid: true, rootValid: true });
        }
      }
      await expectSameTables(admin, 4);
    });

    test('F-06-3 S2B2-C03 옛 표만 바꾸거나 지우면 다섯 종류와 포트원 실행의 대조 결과가 그대로 참이다', async () => {
      const { db, admin, all, refused, portone, checkpoint, service } = await history();
      const stillTrue = async (label: string): Promise<void> => {
        expect(await matches(db, all.approvalId), label).toEqual(every(ALL_TYPES, true));
        expect(await matches(db, refused.approvalId), label).toEqual(every(REFUSED_TYPES, true));
        expect(await matches(db, portone.batchId), label).toEqual({ PAYOUT_PORTONE_EXECUTION: true });
        expect(await service.verify(checkpoint.checkpointId), label).toMatchObject({ valid: true, rootValid: true });
      };
      await silently(admin, `update payout_approval set amount = amount + 1, batch_id = case pg when 'PORTONE' then batch_id else gen_random_uuid() end, requester_id = gen_random_uuid()`);
      await stillTrue('옛 표의 값을 바꿈');
      await silently(admin, 'delete from payout_approval');
      await stillTrue('옛 표의 행을 지움');
    });

    test('F-06-3 S2B2-C04 [ASVS v5.0.0-16.4.2] 승인 행이나 지급 고유 값 행 가운데 하나만 없어도 다섯 종류 모두 거짓이다(옛 표에 행이 남아 있어도)', async () => {
      for (const [label, statement] of [
        ['지급 고유 값 행이 없음', (id: string) => `delete from payout_batch_approval where approval_id = '${id}'`],
        ['승인 행이 없음', (id: string) => `delete from approval_request where id = '${id}'`],
      ] as const) {
        const { db, admin, all, refused, checkpoint, service } = await history();
        await silently(admin, statement(all.approvalId), statement(refused.approvalId));
        expect(await matches(db, all.approvalId), label).toEqual(every(ALL_TYPES, false));
        expect(await matches(db, refused.approvalId), label).toEqual(every(REFUSED_TYPES, false));
        expect(await service.verify(checkpoint.checkpointId), label).toMatchObject({ valid: false, rootValid: false });
        expect(await rowsOf(admin, 'select count(*)::int as n from payout_approval where id = any($1)', [[all.approvalId, refused.approvalId]]), label).toEqual([{ n: 2 }]);
      }
    });

    test('F-06-3 S2B2-C05 포트원 실행은 승인이 없으면 참, 있으면 그 묶음의 가장 먼저 만든 지급 승인과 금액이 같아야 참이며 다른 종류의 승인은 보지 않는다', async () => {
      const { db, admin } = await open(await emptyDatabase('s2b2_c05', template));
      const store = new DrizzlePayoutApprovalStore(db);
      const chain = new DrizzleAuditChain(db);
      const matchesAmount = async (batchId: string, amount: number): Promise<boolean> => {
        await chain.append(portoneAudit(batchId, amount));
        return chain.sourceMatches((await entriesOf(db)).at(-1)!);
      };
      // ① 승인이 없다
      expect(await matchesAmount(randomUUID(), 5_000)).toBe(true);
      // ② 있다: 같으면 참, 1원이라도 다르면 거짓
      const one = pending({ pg: 'PORTONE', pgStore: 'STANDARD', amount: 5_000 });
      await store.insert(one);
      expect(await matchesAmount(one.batchId, 5_000)).toBe(true);
      expect(await matchesAmount(one.batchId, 5_001)).toBe(false);
      expect(await matchesAmount(one.batchId, 4_999)).toBe(false);
      // ③ 공용 표의 금액만 바꾸면 거짓이다(옛 표는 5,000원 그대로)
      await silently(admin, `update approval_request set amount = 6000 where id = '${one.approvalId}'`);
      expect(await matchesAmount(one.batchId, 5_000)).toBe(false);
      expect(await matchesAmount(one.batchId, 6_000)).toBe(true);
      // ④ 같은 묶음에 승인이 둘이면 먼저 만든 것이다. 나중 것을 먼저 넣어 저장 차례에 기대지 않게 한다
      const batchId = randomUUID();
      const later = pending({ batchId, pg: 'PORTONE', pgStore: 'STANDARD', amount: 9_000, createdAt: new Date(T0 + 60_000) });
      const earlier = pending({ batchId, pg: 'PORTONE', pgStore: 'STANDARD', amount: 8_000, status: 'REJECTED', approverId: SECOND_COMMANDER });
      await store.insert(later);
      await store.insert(earlier);
      expect(await matchesAmount(batchId, 8_000)).toBe(true);
      expect(await matchesAmount(batchId, 9_000)).toBe(false);
      // ⑤ 같은 묶음 ID를 가진 다른 종류의 승인은 없는 것과 같다
      const foreign = pending({ pg: 'PORTONE', pgStore: 'STANDARD', amount: 3_000 });
      await store.insert(foreign);
      await silently(admin, `update approval_request set kind = 'SYSTEM_FAULT_REFUND' where id = '${foreign.approvalId}'`, `delete from payout_approval where id = '${foreign.approvalId}'`);
      expect(await matchesAmount(foreign.batchId, 1)).toBe(true);
    });
  });
});
