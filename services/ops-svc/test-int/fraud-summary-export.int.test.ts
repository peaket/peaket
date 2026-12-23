// 부정 예매 요약의 운영 생산자 통합 시험(LCH-330, ADR-0526).
// 실제 PostgreSQL의 사건 → S3 흉내(moto)와 폴더의 파일 → 마감 실행기의 실제 적재 코드 → 실제 ClickHouse 브론즈까지 잇는다.
// Docker가 없으면 건너뛰지 않고 실패한다.
import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CreateBucketCommand, GetObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { createDatabase, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { clickHouseHttp } from '../../close-runner/src/clickhouse.js';
import { loadIntakeDir } from '../../close-runner/src/intake.js';
import { migrateOps } from '../scripts/migrate.mjs';
import { DrizzleFraudSummarySource, type FraudSummaryRow, exportFraudSummaries, fraudSummaryIntakeFromEnv } from '../src/modules/investigations/index.js';
import { type ClickHouseContainer, startClickHouse } from './clickhouse.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { createBronze } from './silver-models.js';

const BUCKET = 'peaket-analytics-intake';
const NOW = Date.now();
const DAY = 86_400_000;
const EVENT = randomUUID();
const SMALL_EVENT = randomUUID();
const OLD_EVENT = randomUUID();
const docker = (args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300_000 }).trim();

let postgres: PostgresContainer;
let ch: ClickHouseContainer;
let database: Database;
let raw: pg.Client;
let moto = '';
let endpoint = '';
let s3: S3Client;
let root: string;
const identities: string[] = [];

interface Member {
  tickets: number;
  appeal?: string;
  objection?: string;
  actioned?: boolean;
  removed?: boolean;
  account?: string;
}

/** 사건 하나와 그 묶음의 계정들 */
async function fraudCase(eventId: string, reason: string, members: readonly Member[], createdAtMs = NOW - DAY): Promise<void> {
  const [caseId, clusterId] = [randomUUID(), randomUUID()];
  identities.push(caseId, clusterId);
  for (const m of members) {
    const account = m.account ?? randomUUID();
    identities.push(account);
    await raw.query(
      `INSERT INTO fraud_cluster_member (cluster_id, account_id, signals, ticket_count, added_by, removed_at, appeal_requested_at, appeal_result, action_notified_at, objection_result)
       VALUES ($1, $2, '[]', $3, 'SYSTEM', $4, $5, $6, $7, $8)`,
      [clusterId, account, m.tickets, m.removed ? new Date(NOW) : null, m.appeal ? new Date(NOW) : null, m.appeal ?? 'NOT_REQUESTED', m.actioned ? new Date(NOW) : null, m.objection ?? 'NONE'],
    );
  }
  await raw.query(
    `INSERT INTO fraud_case (id, event_id, cluster_id, status, reason_category, assignee_id, cancel_deadline_at, outcome_label, version, created_at)
     VALUES ($1, $2, $3, 'INVESTIGATING', $4, $5, $6, 'NONE', 1, $7)`,
    [caseId, eventId, clusterId, reason, randomUUID(), new Date(NOW + DAY), new Date(createdAtMs)],
  );
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'peaket-fraud-summary-'));
  process.env.AWS_ACCESS_KEY_ID = 'test';
  process.env.AWS_SECRET_ACCESS_KEY = 'test';
  moto = docker(['run', '-d', '--rm', '-p', '127.0.0.1::5000', 'motoserver/moto:5.2.5']);
  endpoint = `http://${docker(['port', moto, '5000/tcp']).split('\n')[0]!}`;
  s3 = new S3Client({ endpoint, region: 'ap-northeast-2', forcePathStyle: true });
  [postgres, ch] = await Promise.all([startPostgres(), startClickHouse()]);
  await Promise.all([migrateOps(postgres.url), createBronze(ch, {})]);
  raw = new pg.Client({ connectionString: postgres.url });
  await raw.connect();
  database = createDatabase({ url: postgres.url, applicationName: 'fraud-summary-it', max: 2 });
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      await s3.send(new CreateBucketCommand({ Bucket: BUCKET }));
      break;
    } catch (e) {
      if (Date.now() > deadline) throw e;
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  const twice = randomUUID();
  await fraudCase(EVENT, 'MACRO_BOT', [
    { tickets: 4, appeal: 'ACCEPTED' },
    { tickets: 2, appeal: 'REJECTED', actioned: true, objection: 'ACCEPTED' },
    { tickets: 3, appeal: 'EXPIRED', actioned: true, account: twice },
    { tickets: 1 },
    { tickets: 1 },
    { tickets: 9, appeal: 'ACCEPTED', actioned: true, removed: true }, // 묶음에서 뺀 계정은 세지 않는다
  ]);
  await fraudCase(EVENT, 'MACRO_BOT', [{ tickets: 5, appeal: 'EXPIRED', actioned: true, account: twice }]); // 같은 계정, 다른 사건
  await fraudCase(EVENT, 'LIMIT_EVASION', [{ tickets: 2, appeal: 'PENDING' }]); // 5명 미만이라 기타로 합친다
  await fraudCase(SMALL_EVENT, 'QUEUE_BYPASS', []); // 계정이 없는 사건도 사건 수에는 든다
  await fraudCase(OLD_EVENT, 'MACRO_BOT', [{ tickets: 1 }], NOW - 366 * DAY);
}, 240_000);

afterAll(async () => {
  await raw?.end();
  await database?.close();
  postgres?.stop();
  ch?.stop();
  if (moto) docker(['rm', '-f', '-v', moto]);
  if (root) rmSync(root, { recursive: true, force: true });
});

const byKey = (a: { event_id: string; reason_category: string }, b: { event_id: string; reason_category: string }) => a.event_id.localeCompare(b.event_id) || a.reason_category.localeCompare(b.reason_category);
const EXPECTED = [
  { event_id: EVENT, reason_category: 'MACRO_BOT', case_count: 2, appeal_requested_accounts: 3, appeal_accepted_accounts: 1, objection_accepted_accounts: 1, actioned_accounts: 2, actioned_tickets: 7 },
  { event_id: EVENT, reason_category: 'OTHER', case_count: 1, appeal_requested_accounts: 1, appeal_accepted_accounts: 0, objection_accepted_accounts: 0, actioned_accounts: 0, actioned_tickets: 0 },
  { event_id: SMALL_EVENT, reason_category: 'OTHER', case_count: 1, appeal_requested_accounts: 0, appeal_accepted_accounts: 0, objection_accepted_accounts: 0, actioned_accounts: 0, actioned_tickets: 0 },
].sort(byKey);

describe('LCH-330 부정 예매 요약 내보내기', () => {
  test('A-T24 ① [ASVS v5.0.0-14.2.4] DB의 사건이 S3 수집 버킷을 거쳐 브론즈에 회차 × 사유 범주의 수로 실리고, 계정·사건 ID가 없다', async () => {
    const intake = fraudSummaryIntakeFromEnv({ PEAKET_ANALYTICS_INTAKE_BUCKET: BUCKET, PEAKET_ANALYTICS_INTAKE_S3_ENDPOINT: endpoint });
    const result = await exportFraudSummaries({ source: new DrizzleFraudSummarySource(database), intake: intake!, nowMs: NOW });
    expect(result).toEqual({ written: 2, failed: 0 }); // 1년 넘은 회차는 빠진다

    const keys = ((await s3.send(new ListObjectsV2Command({ Bucket: BUCKET }))).Contents ?? []).map((o) => o.Key!);
    expect(keys.sort()).toEqual([EVENT, SMALL_EVENT].map((e) => `ops-fraud-summary/${e}-${NOW}.jsonl`).sort());
    mkdirSync(join(root, 'from-s3', 'ops-fraud-summary'), { recursive: true });
    for (const key of keys) {
      const body = await (await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }))).Body!.transformToString();
      for (const id of identities) expect(body.includes(id)).toBe(false);
      writeFileSync(join(root, 'from-s3', key), body);
    }

    const out = await loadIntakeDir(clickHouseHttp(ch), join(root, 'from-s3'));
    expect(out.map((o) => o.result)).toEqual(['LOADED', 'LOADED']);
    const loaded = JSON.parse(await ch.exec('SELECT * EXCEPT loaded_at FROM bronze.brz_ops_fraud_summary SETTINGS output_format_json_quote_64bit_integers = 0 FORMAT JSON')).data as typeof EXPECTED;
    expect(loaded.sort(byKey)).toEqual(EXPECTED);
  });

  test('A-T24 ② 폴더 수집도 같은 내용을 쓰고 임시 파일을 남기지 않으며, 한 회차의 쓰기 실패가 나머지를 막지 않는다', async () => {
    const dir = join(root, 'folder');
    const source = new DrizzleFraudSummarySource(database);
    const intake = fraudSummaryIntakeFromEnv({ PEAKET_ANALYTICS_INTAKE_DIR: dir })!;
    const failedEvents: string[] = [];
    const flaky = {
      write: async (eventId: string, rows: readonly FraudSummaryRow[], atMs: number) => {
        if (eventId === EVENT) throw new Error('disk');
        await intake.write(eventId, rows, atMs);
      },
    };
    expect(await exportFraudSummaries({ source, intake: flaky, nowMs: NOW, onError: (e) => void failedEvents.push(e) })).toEqual({ written: 1, failed: 1 });
    expect(failedEvents).toEqual([EVENT]);

    expect(await exportFraudSummaries({ source, intake, nowMs: NOW })).toEqual({ written: 2, failed: 0 });
    expect(readdirSync(dir)).toEqual(['ops-fraud-summary']);
    const folder = join(dir, 'ops-fraud-summary');
    expect(readdirSync(folder).flatMap((f) => readFileSync(join(folder, f), 'utf8').trim().split('\n'))).toHaveLength(EXPECTED.length);
  });

  test('A-T24 ③ 수집 자리는 버킷과 폴더 가운데 꼭 하나여야 한다', () => {
    expect(fraudSummaryIntakeFromEnv({})).toBeUndefined();
    expect(fraudSummaryIntakeFromEnv({ PEAKET_ANALYTICS_INTAKE_BUCKET: BUCKET, PEAKET_ANALYTICS_INTAKE_DIR: root })).toBeUndefined();
  });
});
