// 증거 묶음을 처음부터 봉인까지, 그리고 그 묶음으로 만든 기관 제출까지(FX-T13·FX-T20, ADR-0619, forensic-replay §6.7.6·§6.7.7).
// 실제 PostgreSQL 18(ops DB), 실제 ClickHouse(운영 표 정의와 읽기 전용 사용자 inv_reader), S3 흉내(moto, 객체 잠금 버킷)를 함께 쓴다.
// 대역은 바깥 경계뿐이다: 기관 요청의 대상자를 계정으로 잇는 identity 원천, 재인증, 캡처·회차 정보·신고 원천(이 흐름이 쓰지 않는다).
import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { CreateKeyCommand, KMSClient } from '@aws-sdk/client-kms';
import { CreateBucketCommand, GetObjectCommand, HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createDatabase, type Database, fakeClock } from '@peaket/platform';
import { tableFromIPC } from 'apache-arrow';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { DrizzleAuditChain } from '../src/modules/audit/index.js';
import { AuditCompliance, AuthorityExtraction, DataRequests, DrizzleComplianceRecords } from '../src/modules/compliance/index.js';
import {
  ClickHouseEvidenceInventory,
  ComplianceEvidenceRequests,
  DrizzleFraudEvidenceStore,
  DrizzleInvestigationStore,
  EvidenceBundles,
  evidenceReaderFromEnv,
  EvidenceSubmissionCsv,
  type ExternalPostCaptures,
  type FraudCaseRecord,
  PendingMalwareScanner,
  S3EvidenceObjectStore,
  UnavailableFraudEventInfo,
  UnavailableFraudSeats,
} from '../src/modules/investigations/index.js';
import { FakeAccountSource, quietLog, reauth, SwitchBlobs } from '../test/data-request-retry-support.js';
import { type ClickHouseContainer, startClickHouse } from './clickhouse.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
// 조사 저장소의 표 정의를 까는 실행기(의존 선언 밖 상대 경로, CLAUDE.md '큰 그림' 끝)
import { migrateInv } from '../../inv-ingest/src/migrate.js';

const NOW = Date.parse('2026-12-31T03:00:00.000Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const T0 = NOW - 10 * DAY;
const BUCKET = 'peaket-it-evidence-bundle';
const REGION = 'ap-northeast-2';
const READER_PASSWORD = 'Reader-Pa55word';
const EVENT = randomUUID();
/** 사건의 계정 둘. 앞 계정은 메모리 원천이 아는 계정이라 기관 요청의 대상자가 될 수 있다 */
const ACCUSED = '0194c3a0-0000-7000-8000-0000000000a1';
const PARTNER = randomUUID();
const OUTSIDER = randomUUID();
const TICKET = randomUUID();
const INVESTIGATOR = { accountId: randomUUID(), role: 'commander' };

const clock = fakeClock({ now: NOW });
const alerts: { kind: string }[] = [];
const accesses: { action: string; rows?: number }[] = [];
const blobs = new SwitchBlobs();
const docker = (args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300_000 }).trim();
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const iso = (ms: number) => new Date(ms).toISOString();

let pg: PostgresContainer;
let ch: ClickHouseContainer;
let moto = '';
let s3: S3Client;
let kms: KMSClient;
let db: Database;
let store: DrizzleFraudEvidenceStore;
let bundles: EvidenceBundles;
let dataRequests: DataRequests;

/** 게시물이 없는 사건이라 부르지 않는 캡처 저장소 */
class NoCaptures implements ExternalPostCaptures {
  async putQuarantine(): Promise<void> {}
  async promote(): Promise<void> {}
  async putView(): Promise<void> {}
  async get(): Promise<undefined> {}
  async dispose(): Promise<void> {}
}

async function startMoto(): Promise<string> {
  const prefix = process.env.PEAKET_TEST_CONTAINER_PREFIX ?? 'ops-svc-';
  moto = docker(['run', '-d', '--rm', '--name', `${prefix}moto-bundle-${randomUUID().slice(0, 8)}`, '-p', '127.0.0.1::5000', 'motoserver/moto:5.2.5']);
  const mapped = docker(['port', moto, '5000/tcp']).split('\n')[0]!;
  const endpoint = `http://127.0.0.1:${mapped.slice(mapped.lastIndexOf(':') + 1)}`;
  s3 = new S3Client({ endpoint, region: REGION, forcePathStyle: true });
  kms = new KMSClient({ endpoint, region: REGION });
  await vi.waitFor(() => s3.send(new CreateBucketCommand({ Bucket: BUCKET, ObjectLockEnabledForBucket: true })), { timeout: 60_000, interval: 300 });
  return (await kms.send(new CreateKeyCommand({ Description: 'evidence-bundle-it' }))).KeyMetadata!.KeyId!;
}

beforeAll(async () => {
  vi.stubEnv('AWS_ACCESS_KEY_ID', 'test');
  vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test');
  vi.stubEnv('AWS_REGION', REGION);
  pg = await startPostgres();
  await migrateOps(pg.url);
  db = createDatabase({ url: pg.url, applicationName: 'ops-svc-evidence-bundle-it' });
  ch = await startClickHouse();
  await migrateInv((sql) => ch.exec(sql), fileURLToPath(new URL('../../../data/clickhouse/inv', import.meta.url)), 'single', { inv_reader_password: READER_PASSWORD, inv_ingest_password: 'Ingest-Pa55word', inv_purger_password: 'Purger-Pa55word', inv_reducer_password: 'Reducer-Pa55word' });
  await seedInvestigationRecords();
  const kmsKeyId = await startMoto();

  const cases = new DrizzleInvestigationStore(db);
  const audit = new DrizzleAuditChain(db);
  const extraction = new AuthorityExtraction({ sources: { accounts: new FakeAccountSource() }, clock, log: quietLog });
  dataRequests = new DataRequests({ records: new DrizzleComplianceRecords(db), audit: new AuditCompliance(audit), clock, reauth, dataCounter: extraction, extractor: extraction, blobs, extractSignals: { extracted: () => undefined } });
  store = new DrizzleFraudEvidenceStore(db, cases);
  bundles = new EvidenceBundles({
    store,
    cases,
    objects: new S3EvidenceObjectStore({ bucket: BUCKET, kmsKeyId, client: s3 }),
    // 운영과 같은 조립: 읽기 전용 프로필의 inv_reader로 읽는다
    inventory: new ClickHouseEvidenceInventory({ reader: evidenceReaderFromEnv({ PEAKET_CLICKHOUSE_URL: ch.url, PEAKET_INV_READER_PASSWORD: READER_PASSWORD })!, snapshots: cases }),
    dataRequests: new ComplianceEvidenceRequests(() => dataRequests, () => clock.now()),
    submission: new EvidenceSubmissionCsv(() => clock.now()),
    eventInfo: new UnavailableFraudEventInfo(),
    captures: new NoCaptures(),
    scanner: new PendingMalwareScanner(),
    seats: new UnavailableFraudSeats(),
    inquiries: { publicPost: async () => null },
    alerts: { raise: async (a) => void alerts.push(a) },
    access: { record: async (a) => void accesses.push(a) },
    audit,
    now: () => clock.now(),
  });
  await cases.putCase(actionedCase(CASE));
}, 600_000);

afterAll(async () => {
  await db?.close();
  pg?.stop();
  ch?.stop();
  s3?.destroy();
  kms?.destroy();
  if (moto) docker(['rm', '-f', '-v', moto]);
  vi.unstubAllEnvs();
});

const CASE = randomUUID();
const member = (accountId: string, removedAtMs: number | null = null) => ({ accountId, ticketCount: 1, signals: [], addedBy: 'SYSTEM' as const, removedAtMs, appealResult: 'REJECTED' as const, appealDueAtMs: T0, lockExpiresAtMs: null, objectionResult: 'NONE' as const });

function actionedCase(caseId: string): FraudCaseRecord {
  return {
    caseId,
    eventId: EVENT,
    clusterId: randomUUID(),
    status: 'ACTIONED',
    reasonCategory: 'MACRO_BOT',
    assigneeId: INVESTIGATOR.accountId,
    cancelDeadlineAtMs: NOW + 7 * DAY,
    appealDueAtMs: T0,
    approvalId: null,
    investigatorOpinion: null,
    outcomeLabel: null,
    version: 1,
    createdAtMs: T0,
    closedAtMs: null,
    // 조사하다 뺀 계정의 기록은 묶음에 담지 않는다
    members: [member(ACCUSED), member(PARTNER), member(OUTSIDER, T0)],
    events: [{ seq: 1, kind: 'CASE_OPENED', actorId: INVESTIGATOR.accountId, note: null, detail: null, occurredAtMs: T0 }],
  };
}

const insert = async (table: string, rows: readonly Record<string, unknown>[]) => {
  const common = { ingested_at: iso(T0), retain_until: iso(NOW + 30 * DAY), ingest_rank: '1' };
  await ch.exec(`INSERT INTO inv.${table} SETTINGS date_time_input_format = 'best_effort' FORMAT JSONEachRow\n${rows.map((r) => JSON.stringify({ event_id: EVENT, ...common, ...r })).join('\n')}`);
};

/** 여정 이름은 누가 지났는지를 뜻한다: own(사건 계정 하나), both(사건 계정 둘), mixed(바깥 사람도 지남), other(바깥 사람만) */
async function seedInvestigationRecords(): Promise<void> {
  const request = (request_id: string, journey_id: string, account_id: string, o: Record<string, unknown> = {}) => ({ request_id, ts: iso(T0), journey_id, account_id, gateway: 'GW_FAN', route_kind: 'FAN_QUEUE', status: 200, pid: '', ip: '::ffff:203.0.113.7', asn: 64_500, net_class: 'OTHER', ja4: 'ja4-1', edge_bot_labels: ['label'], device_ref: 'dev-1', ...o });
  await insert('inv_request', [
    request('before-login', 'own', ''),
    request('after-login', 'own', ACCUSED, { ts: iso(T0 + HOUR) }),
    request('shared-journey', 'both', ''),
    request('mixed-journey', 'mixed', ''),
    request('mixed-own', 'mixed', ACCUSED, { ts: iso(T0 + 2 * HOUR) }),
    request('outsider', 'other', OUTSIDER),
    request('other-event', 'own', ACCUSED, { event_id: randomUUID() }),
    request('after-now', 'own', ACCUSED, { ts: iso(NOW + 1) }),
  ]);
  // 같은 요청이 두 번 적재됐다. 먼저 들어온 행(ingest_rank가 큰 행)이 남는다
  await insert('inv_request', [request('after-login', 'own', ACCUSED, { ts: iso(T0 + HOUR), ingest_rank: '0', device_ref: 'late-copy' })]);
  const step = (source_key: string, journey_id: string, account_id: string, o: Record<string, unknown> = {}) => ({ source_key, ts: iso(T0 + HOUR), journey_id, account_id, step: 'HOLD_TRY', pid: 'pid-1', result: 'OK', seat_ids: ['seat-1', 'seat-2'], payment_method_ref: 'card-ref', card_bin: '123456', ref_missing: 0, ...o });
  await insert('inv_step', [
    step('sale', 'own', ACCUSED, { step: 'SALE', ticket_id: TICKET, ts: iso(T0 + 2 * HOUR) }),
    step('both-a', 'both', ACCUSED),
    step('both-b', 'both', PARTNER),
    step('mixed-out', 'mixed', OUTSIDER),
    step('other-out', 'other', OUTSIDER),
  ]);
  const behavior = (event_key: string, journey_id: string) => ({ event_key, ts: iso(T0), journey_id, pid: '', screen: 'SEAT', device_ref: 'dev-1', ref_missing: 0, net_class: 'OTHER', asn: 64_500, v: 1, window_ms: 1_000, pointer_moves: 3, pointer_entropy: null, input_interval_mean_ms: 1.5, input_interval_std_ms: 0.5, scroll_events: 0, scroll_distance_px: 0 });
  await insert('inv_behavior', [behavior('b-own', 'own'), behavior('b-mixed', 'mixed'), behavior('b-none', '')]);
  const link = (value: string, account_id: string) => ({ kind: 'DEVICE', value, account_id, pid: '', journey_id: '', source: 'trust', first_seen_at: iso(T0), last_seen_at: iso(T0) });
  await insert('inv_link', [link('dev-1', ACCUSED), link('dev-9', OUTSIDER)]);
}

const stored = async (key: string): Promise<Buffer> => Buffer.from(await (await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }))).Body!.transformToByteArray());
const rowsOf = (arrow: Buffer): Record<string, unknown>[] => tableFromIPC(arrow).toArray().map((r) => r.toJSON());

test('FX-T13 조치한 사건의 조사 기록 넷을 실제 ClickHouse에서 읽어 봉인하고, 받은 파일이 Arrow로 열리며 로그인 전 기록이 여정으로 이어진다', async () => {
  await bundles.autoCreate({ caseId: CASE, actorId: null });
  expect(await bundles.buildDue(NOW)).toBe(1);
  expect(alerts).toEqual([]);

  const [bundleId] = await store.listBundleIdsForCase(EVENT, CASE);
  const bundle = (await store.getBundle(bundleId!))!;
  expect(bundle.status).toBe('SEALED');
  expect(bundle.files.map((f) => f.name)).toEqual(['case.json', 'cluster.json', 'manifest.json', 'queries.json', 'records/inv_behavior.arrow', 'records/inv_link.arrow', 'records/inv_request.arrow', 'records/inv_step.arrow', 'snapshots.json']);
  for (const file of bundle.files) {
    const bytes = await stored(`${bundle.s3Prefix}${file.name}`);
    expect([sha256(bytes), bytes.byteLength], file.name).toEqual([file.sha256, file.sizeBytes]);
    expect((await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: `${bundle.s3Prefix}${file.name}` }))).ObjectLockLegalHoldStatus, file.name).toBe('ON');
  }
  expect(sha256(await stored(`${bundle.s3Prefix}manifest.json`))).toBe(bundle.manifestSha256);
  expect((await store.listCustody(bundleId!)).map((r) => r.action)).toEqual(['CREATED', 'SEALED']);

  const records = async (table: string) => rowsOf(await stored(`${bundle.s3Prefix}records/${table}.arrow`));
  expect((await records('inv_request')).map((r) => [r.request_id, r.account_id, r.journey_account_id, r.ip, r.device_ref])).toEqual([
    ['before-login', '', ACCUSED, '203.0.113.7', 'dev-1'],
    ['shared-journey', '', '', '203.0.113.7', 'dev-1'],
    ['after-login', ACCUSED, ACCUSED, '203.0.113.7', 'dev-1'],
    ['mixed-own', ACCUSED, '', '203.0.113.7', 'dev-1'],
  ]);
  expect((await records('inv_step')).map((r) => [r.source_key, r.account_id])).toEqual([['both-a', ACCUSED], ['both-b', PARTNER], ['sale', ACCUSED]]);
  expect((await records('inv_behavior')).map((r) => [r.event_key, r.journey_account_id])).toEqual([['b-own', ACCUSED]]);
  expect((await records('inv_link')).map((r) => [r.kind, r.value, r.account_id])).toEqual([['DEVICE', 'dev-1', ACCUSED]]);
  // 어떤 문장으로 읽었는지도 묶음에 남는다
  expect(JSON.parse((await stored(`${bundle.s3Prefix}queries.json`)).toString()).files.map((f: { table: string }) => f.table)).toEqual(['inv_request', 'inv_step', 'inv_behavior', 'inv_link']);

  // 봉인한 묶음은 다시 만들지 않고, 하루 검증을 지난다
  expect(await bundles.buildDue(NOW)).toBe(0);
  expect(await bundles.verifyDue(NOW)).toEqual({ checked: 1, mismatched: 0 });
});

async function approvedRequest(items: ('BOOKINGS' | 'ACCESS_LOGS' | 'POSTS')[]): Promise<string> {
  const actor = (role: 'operator' | 'commander') => ({ accountId: randomUUID(), sessionId: randomUUID(), role });
  const [operator, commander] = [actor('operator'), actor('commander')];
  const period = { periodFrom: iso(T0 - DAY), periodTo: iso(NOW) };
  const { requestId } = await dataRequests.create(
    {
      requester: 'AGENCY',
      agencyName: '한국콘텐츠진흥원',
      kind: 'REPORT',
      receivedAt: iso(NOW - HOUR),
      dueAt: iso(NOW + 48 * HOUR),
      legalBasis: '공연법 제4조의3',
      purpose: '암표 조사',
      subjects: [{ kind: 'ACCOUNT_ID', value: ACCUSED }],
      dataItems: items,
      ...period,
      checklist: { legalBasisChecked: true, purposeChecked: true, scopeChecked: true, dueChecked: true, courtWarrantAttached: false },
    },
    operator,
    randomUUID(),
  );
  await dataRequests.requestExtraction(requestId, { dataItems: items, ...period, reason: '필요 최소 범위' }, operator, operator.accountId);
  await dataRequests.approve(requestId, commander, commander.accountId, 'EVIDENCE_BUNDLE');
  return requestId;
}
const statusOf = async (requestId: string) => (await db.pool.query<{ status: string }>('select status from data_request where id = $1', [requestId])).rows[0]!.status;

test('FX-T20 증거 묶음으로 승인한 기관 요청에 제출 파일을 붙이면 EXTRACTED가 되고, 같은 요청에 두 번 붙지 않는다', async () => {
  const [bundleId] = await store.listBundleIdsForCase(EVENT, CASE);
  const dataRequestId = await approvedRequest(['BOOKINGS', 'ACCESS_LOGS']);
  expect(await statusOf(dataRequestId)).toBe('APPROVED');

  const idem = { accountRef: INVESTIGATOR.accountId, operation: 'CREATE_EVIDENCE_EXPORT', key: randomUUID(), requestHash: Buffer.alloc(32, 1) };
  const exported = await bundles.export(INVESTIGATOR, bundleId!, idem, { kind: 'AUTHORITY', dataRequestId, reason: '공연법 제4조의3 요청' });

  // 대상자(사건 계정 하나)의 구매·접속기록만 낸다: 단계 둘과 요청 셋(로그인 전 한 건은 여정으로 이은 것)
  expect(exported).toMatchObject({ kind: 'AUTHORITY', dataRequestId, rows: 5 });
  expect(await statusOf(dataRequestId)).toBe('EXTRACTED');
  const documents = (await db.pool.query<{ sha: string; object_key: string }>("select encode(sha256, 'hex') as sha, object_key from compliance_document where owner_id = $1 and kind = 'SUBMISSION_FILE'", [dataRequestId])).rows;
  expect(documents).toHaveLength(1);
  const file = blobs.objects.get(documents[0]!.object_key)!;
  expect(sha256(file)).toBe(documents[0]!.sha);
  const csv = Buffer.from(file).toString('utf8');
  expect(csv).toContain(TICKET);
  // 영장이 없으면 결제 수단·단말 지문은 싣지 않고, 다른 계정의 기록은 어느 칸에도 없다
  for (const hidden of ['card-ref', '123456', 'ja4-1', PARTNER, OUTSIDER]) expect(csv.includes(hidden), hidden).toBe(false);
  expect(accesses).toEqual([expect.objectContaining({ action: 'EVIDENCE_EXPORT', rows: 5 })]);
  expect((await store.listCustody(bundleId!)).map((r) => r.action)).toEqual(['CREATED', 'SEALED', 'EXPORTED']);

  await expect(bundles.export(INVESTIGATOR, bundleId!, { ...idem, key: randomUUID() }, { kind: 'AUTHORITY', dataRequestId, reason: '다시' })).rejects.toMatchObject({ status: 409 });
  expect((await db.pool.query('select 1 from compliance_document where owner_id = $1', [dataRequestId])).rowCount).toBe(1);
});
