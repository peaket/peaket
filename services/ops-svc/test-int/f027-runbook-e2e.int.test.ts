// F-02-7-local(A, OPS-310) 통합 시험: ops-svc가 멈춘 상태에서 비상 CLI가 moto KMS 2인 서명으로
// 실제 start()로 띄운 받는 쪽 넷(purchase-svc 파드 둘·queue-svc·admission-ctrl)에 명령을 낸다.
// 정본: docs/features/control-tower.md:206·:210·:507(C-T13)·:522(C-T28), docs/security/asvs/control-tower.md:263(16.5.2),
// ADR-0053 결정 11, ADR-0095(정지 1인·재개 2인), ADR-0366 결정 8(흉내 서버는 local·ci만).
// 단언 값: 5분·서명 수 1/2·사후 검토 48시간(C-T13·C-T28, control-tower §5), 판 = issuedAt(control-tower §5).
// Docker(PostgreSQL 18·Valkey 8.1·moto 5.2.5)가 필요하다. 받는 쪽 원본은 계산 경로의 동적 가져오기로 읽는다(devops §4.4).
import 'reflect-metadata';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { canonicalizeRunbook, type Clock, createHotRedis, type HotRedis, type RunbookControlBundle } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { RunbookControlRequest } from '../../admission-ctrl/src/modules/runbook/domain/ports.js';
import {
  AWS_CREDENTIALS,
  AWS_REGION,
  createAuditBucket,
  createRunbookKeys,
  fixedClock,
  type MotoServer,
  type RunbookKeySet,
  readS3Json,
  type S3Relay,
  startMoto,
  startS3Relay,
  waitPort,
} from '../../admission-ctrl/test-int/f027-support.js';
import { controlClient, freePort } from '../../queue-svc/test-int/control-client.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

const REASON = '결제사 장애로 판매를 멈춘다';
const BUCKET = 'peaket-runbook-e2e-f027';
const SERVICES = fileURLToPath(new URL('../../', import.meta.url));

interface SignedFile {
  bundle: RunbookControlBundle;
  signatures: { keyId: string; signature: string }[];
}
interface AuditResult {
  v: 1;
  type: 'result';
  commandId: string;
  outcome: 'APPLIED' | 'REJECTED' | 'PARTIAL' | 'FAILED';
  applied: { service: string; address: string; podName: string; appliedVersion: number; appliedAtMs: number; replayed?: true }[];
  failed: { service: string; address: string; reason: string }[];
  postReviewRequired: boolean;
  finishedAtMs: number;
}
interface SecurityEvent {
  kind: string;
  reason: string;
  service: string;
  commandId: string;
  keyIds: string[];
}
class LogLines extends Writable {
  readonly lines: string[] = [];
  override _write(chunk: Buffer | string, _encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
    for (const line of String(chunk).split('\n')) if (line.trim() !== '') this.lines.push(line);
    callback();
  }
}
const securityOf = (logs: LogLines): SecurityEvent[] => {
  const out: SecurityEvent[] = [];
  for (const line of logs.lines) {
    try {
      const parsed = JSON.parse(line) as { runbookSecurity?: SecurityEvent };
      if (parsed.runbookSecurity) out.push(parsed.runbookSecurity);
    } catch {
      // pino가 아닌 줄
    }
  }
  return out;
};

type StartFn = (o: { env: Record<string, string | undefined>; logDestination?: Writable }) => Promise<{ close(): Promise<void> }>;
const startOf = async (svc: string): Promise<StartFn> => ((await import(pathToFileURL(join(SERVICES, svc, 'src', 'start.ts')).href)) as { start: StartFn }).start;
type RunbookCliMain = (o: { argv: string[]; env: Record<string, string | undefined>; clock?: Clock; print?: (line: string) => void }) => Promise<number>;
interface DirectTransport {
  send(address: string, request: RunbookControlRequest): Promise<{ appliedVersion: number; podName: string; appliedAtMs: number }>;
  close(): void;
}

let moto: MotoServer;
let relay: S3Relay;
let keys: RunbookKeySet;
let pgc: PostgresContainer;
let valkey: ValkeyContainer;
let redis: HotRedis;
let purchaseAdmin: pg.Client;
let purchaseUrl: string;
let seatDir: string;
let resultDir: string;
let auditDir: string;
let runRunbookCliMain: RunbookCliMain;
let DirectTransportCtor: new () => DirectTransport;
let purchaseStart: StartFn;
let queueStart: StartFn;
let admissionStart: StartFn;
let queueService: { close(): Promise<void> };
let admissionService: { close(): Promise<void> };
const purchaseServices: { close(): Promise<void> }[] = [];
const purchaseLogs = [new LogLines(), new LogLines()];
const queueLogs = new LogLines();
const admissionLogs = new LogLines();
let addrs: { purchase: string[]; queue: string[]; admission: string[] };
let queuePort: number;
let queueEnv: Record<string, string | undefined>;
let admissionPort: number;
let admissionEnv: Record<string, string | undefined>;
let directTransport: DirectTransport;

function common(pod: string): Record<string, string | undefined> {
  return {
    PEAKET_ENV: 'ci',
    PEAKET_POD: pod,
    HOSTNAME: pod,
    PEAKET_CONTROL_GRPC_HOST: '127.0.0.1',
    PEAKET_LOG_PSEUDONYM_KEY: Buffer.alloc(32, 7).toString('base64'),
    PEAKET_LOG_LEVEL: 'warn',
    PEAKET_RUNBOOK_COMMANDER_KEYS: keys.listJson,
  };
}

function cliEnv(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    PEAKET_ENV: 'ci',
    AWS_REGION,
    AWS_ACCESS_KEY_ID: AWS_CREDENTIALS.accessKeyId,
    AWS_SECRET_ACCESS_KEY: AWS_CREDENTIALS.secretAccessKey,
    AWS_EC2_METADATA_DISABLED: 'true',
    PEAKET_RUNBOOK_COMMANDER_KEYS: keys.listJson,
    PEAKET_RUNBOOK_AUDIT_BUCKET: BUCKET,
    PEAKET_RUNBOOK_AUDIT_S3_ENDPOINT: relay.url,
    PEAKET_KMS_ENDPOINT: moto.endpoint,
    PEAKET_PURCHASE_CONTROL_GRPC_ADDRS: addrs.purchase.join(','),
    PEAKET_QUEUE_CONTROL_GRPC_ADDRS: addrs.queue.join(','),
    PEAKET_ADMISSION_CONTROL_GRPC_ADDRS: addrs.admission.join(','),
    ...overrides,
  };
}

async function cli(argv: string[], o: { clock?: Clock; env?: Record<string, string | undefined> } = {}): Promise<{ code: number; lines: string[] }> {
  const lines: string[] = [];
  const code = await runRunbookCliMain({ argv, env: cliEnv(o.env), ...(o.clock ? { clock: o.clock } : {}), print: (line) => void lines.push(line) });
  return { code, lines };
}

async function draft(o: { preset: string; id: string; event: string; clock: Clock; reason?: string }): Promise<string> {
  const path = join(auditDir, `${o.id}.json`);
  const r = await cli(['draft', o.preset, '--event', o.event, '--reason', o.reason ?? REASON, '--command-id', o.id, '--out', path], { clock: o.clock });
  expect(r.code).toBe(0);
  return path;
}

const sign = (path: string, signer: string): Promise<{ code: number; lines: string[] }> => cli(['sign', '--in', path, '--signer', signer]);
const readBundle = async (path: string): Promise<SignedFile> => JSON.parse(await readFile(path, 'utf8')) as SignedFile;
const readResult = (commandId: string): Promise<AuditResult | undefined> => readS3Json<AuditResult>(moto.endpoint, BUCKET, `runbook/v1/${commandId}/result.json`);

async function hash(key: string): Promise<Record<string, string>> {
  const raw = (await redis.command(['HGETALL', key], { key })) as unknown;
  if (Array.isArray(raw)) {
    const o: Record<string, string> = {};
    for (let i = 0; i + 1 < raw.length; i += 2) o[String(raw[i])] = String(raw[i + 1]);
    return o;
  }
  return Object.fromEntries(Object.entries((raw ?? {}) as Record<string, unknown>).map(([k, v]) => [k, String(v)]));
}
const ctlKey = (event: string): string => `q:{event:${event}}:ctl`;
const noticeKey = (event: string): string => `q:{event:${event}}:notice`;

async function purchaseRow(event: string): Promise<{ paused: boolean; paused_revision: string; paused_command_id: string } | undefined> {
  const { rows } = await purchaseAdmin.query<{ paused: boolean; paused_revision: string; paused_command_id: string }>(
    "select paused, paused_revision::text, paused_command_id::text from sale_control where scope = 'EVENT' and event_id = $1",
    [event],
  );
  return rows[0];
}

function requestOf(file: SignedFile, service: string): RunbookControlRequest {
  return {
    commandId: file.bundle.commandId,
    scope: file.bundle.scope,
    kind: file.bundle.kind,
    version: file.bundle.version,
    desiredStateJson: JSON.stringify(file.bundle.requests[service]),
    canonicalBundle: Buffer.from(canonicalizeRunbook(file.bundle), 'utf8'),
    signatures: file.signatures.map((s) => ({ keyId: s.keyId, signature: Buffer.from(s.signature, 'base64') })),
  };
}

async function startQueue(): Promise<void> {
  queueService = await queueStart({ env: queueEnv, logDestination: queueLogs });
  await waitPort(queuePort);
}

beforeAll(async () => {
  process.env.AWS_ACCESS_KEY_ID = AWS_CREDENTIALS.accessKeyId;
  process.env.AWS_SECRET_ACCESS_KEY = AWS_CREDENTIALS.secretAccessKey;
  process.env.AWS_EC2_METADATA_DISABLED = 'true';
  [moto, valkey] = await Promise.all([startMoto(), startValkey()]);
  relay = await startS3Relay(moto.endpoint);
  const kms = new (await import('@aws-sdk/client-kms')).KMSClient({ endpoint: moto.endpoint, region: AWS_REGION, credentials: AWS_CREDENTIALS });
  keys = await createRunbookKeys(kms);
  await createAuditBucket(moto.endpoint, BUCKET);

  const [p] = await Promise.all([startPostgres()]);
  pgc = p;
  const root = new pg.Client({ connectionString: pgc.url });
  await root.connect();
  await root.query('create database purchase_f027');
  await root.end();
  purchaseUrl = pgc.url.replace(/\/peaket$/, '/purchase_f027');
  const { migratePurchase } = (await import(pathToFileURL(join(SERVICES, 'purchase-svc', 'scripts', 'migrate.mjs')).href)) as { migratePurchase: (url: string) => Promise<unknown> };
  await migratePurchase(purchaseUrl);
  purchaseAdmin = new pg.Client({ connectionString: purchaseUrl });
  await purchaseAdmin.connect();
  redis = await createHotRedis({ url: valkey.url });

  seatDir = await mkdtemp(join(tmpdir(), 'peaket-f027-e2e-seat-'));
  resultDir = await mkdtemp(join(tmpdir(), 'peaket-f027-e2e-batch-'));
  auditDir = await mkdtemp(join(tmpdir(), 'peaket-f027-e2e-audit-'));
  await writeFile(join(seatDir, 'schema-ids.json'), JSON.stringify({ 'trade.orders-peaket.trade.OrderEvent': 23, 'telemetry.behavior-peaket.telemetry.BehaviorSignal': 29, 'trade.seats-peaket.trade.SeatEvent': 31, 'trade.seats-peaket.trade.EventSaleChanged': 32 }));

  const cliModule = await import(pathToFileURL(join(SERVICES, 'admission-ctrl', 'src', 'runbook-cli-main.ts')).href);
  runRunbookCliMain = (cliModule as { runRunbookCliMain: RunbookCliMain }).runRunbookCliMain;
  const runbookModule = await import(pathToFileURL(join(SERVICES, 'admission-ctrl', 'src', 'modules', 'runbook', 'index.ts')).href);
  DirectTransportCtor = (runbookModule as { GrpcRunbookControlTransport: new () => DirectTransport }).GrpcRunbookControlTransport;
  directTransport = new DirectTransportCtor();

  const ecdhJwk = (() => {
    const j = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' }) as Record<string, string>;
    return { kty: 'EC', crv: 'P-256', x: j.x!, y: j.y!, d: j.d!, kid: 'it-f027-e2e' };
  })();
  const admissionPair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const admissionJwk = { ...(admissionPair.privateKey.export({ format: 'jwk' }) as Record<string, string>), kid: 'it-f027-e2e-q' };
  const admissionPublic = { ...(admissionPair.publicKey.export({ format: 'jwk' }) as Record<string, string>), kid: 'it-f027-e2e-q' };

  addrs = { purchase: [], queue: [], admission: [] };
  purchaseStart = await startOf('purchase-svc');
  for (const [index, pod] of ['purchase-f027-1', 'purchase-f027-2'].entries()) {
    const port = await freePort();
    const grpcPort = await freePort();
    purchaseServices.push(
      await purchaseStart({
        env: {
          ...common(pod),
          PORT: String(await freePort()),
          PEAKET_MANAGEMENT_PORT: String(await freePort()),
          PEAKET_SEAT_REDIS_URL: valkey.url,
          PEAKET_DATABASE_URL: purchaseUrl,
          PEAKET_ORDER_CONSENT_VERSION: 'f027-e2e',
          PEAKET_ADMISSION_JWKS: JSON.stringify({ keys: [{ ...admissionPublic, alg: 'ES256', use: 'sig' }] }),
          PEAKET_ADMISSION_ISSUER: 'https://queue.peaket.example',
          PEAKET_PURCHASE_ECDH_KEY: JSON.stringify(ecdhJwk),
          PEAKET_SEATMAP_DIR: seatDir,
          PEAKET_SCHEMA_IDS_FILE: join(seatDir, 'schema-ids.json'),
          PEAKET_PAYMENT_GRPC_ADDR: '127.0.0.1:1',
          PEAKET_TICKET_GRPC_ADDR: '127.0.0.1:1',
          PEAKET_GRPC_PORT: String(grpcPort),
          PEAKET_GRPC_HOST: '127.0.0.1',
          PEAKET_PURCHASE_CONTROL_GRPC_PORT: String(port),
        },
        logDestination: purchaseLogs[index]!,
      }),
    );
    addrs.purchase.push(`127.0.0.1:${port}`);
  }

  queueStart = await startOf('queue-svc');
  queuePort = await freePort();
  queueEnv = {
    ...common('queue-f027-1'),
    PORT: String(await freePort()),
    PEAKET_MANAGEMENT_PORT: String(await freePort()),
    PEAKET_QUEUE_REDIS_URL: valkey.url,
    PEAKET_QUEUE_TOKEN_KEY: `k1:${Buffer.alloc(32, 3).toString('base64')}`,
    PEAKET_ADMISSION_TOKEN_KEY: JSON.stringify(admissionJwk),
    PEAKET_ADMISSION_TOKEN_ISSUER: 'https://queue.peaket.example',
    PEAKET_GRPC_PORT: String(await freePort()),
    PEAKET_GRPC_HOST: '127.0.0.1',
    PEAKET_QUEUE_CONTROL_GRPC_PORT: String(queuePort),
  };
  await startQueue();
  addrs.queue.push(`127.0.0.1:${queuePort}`);

  admissionStart = await startOf('admission-ctrl');
  admissionPort = await freePort();
  admissionEnv = {
    ...common('admission-f027-1'),
    PORT: String(await freePort()),
    PEAKET_MANAGEMENT_PORT: String(await freePort()),
    PEAKET_QUEUE_REDIS_URL: valkey.url,
    PEAKET_BATCH_RESULT_DIR: join(resultDir, 'batch'),
    PEAKET_TEST_BATCH_RANDOMNESS: Buffer.alloc(32, 5).toString('base64'),
    PEAKET_ADMISSION_CONTROL_GRPC_PORT: String(admissionPort),
  };
  admissionService = await admissionStart({ env: admissionEnv, logDestination: admissionLogs });
  await waitPort(admissionPort);
  addrs.admission.push(`127.0.0.1:${admissionPort}`);
}, 300_000);

afterAll(async () => {
  directTransport?.close();
  await queueService?.close().catch(() => undefined);
  await admissionService?.close().catch(() => undefined);
  for (const s of purchaseServices.reverse()) await s.close().catch(() => undefined);
  await purchaseAdmin?.end().catch(() => undefined);
  await redis?.close();
  valkey?.stop();
  pgc?.stop();
  await relay?.close();
  moto?.stop();
  for (const d of [seatDir, resultDir, auditDir]) if (d) await rm(d, { recursive: true, force: true });
  delete process.env.AWS_ACCESS_KEY_ID;
  delete process.env.AWS_SECRET_ACCESS_KEY;
  delete process.env.AWS_EC2_METADATA_DISABLED;
});

describe('F-02-7-local ops-svc 없이 실제 받는 쪽 넷', () => {
  test('C-T13 ④ sale-pause 1인 서명이 네 주소에 적용되고 사후 검토가 필요하다', async () => {
    const event = randomUUID();
    const id = randomUUID();
    const clock = fixedClock(Date.now());
    const path = await draft({ preset: 'sale-pause', id, event, clock });
    expect((await sign(path, keys.commanderA.id)).code).toBe(0);
    const run = await cli(['run', '--in', path], { clock });
    expect(run.code).toBe(0);
    expect(run.lines.join('\n')).toContain('사후 검토');

    const file = await readBundle(path);
    const result = await readResult(id);
    expect(result).toMatchObject({ outcome: 'APPLIED', postReviewRequired: true, failed: [] });
    expect(result!.applied).toHaveLength(4);
    expect(result!.applied.map((a) => a.service).sort()).toEqual(['admission-ctrl', 'purchase-svc', 'purchase-svc', 'queue-svc']);
    for (const a of result!.applied) expect(a.appliedVersion).toBe(file.bundle.version);

    expect(await purchaseRow(event)).toMatchObject({ paused: true, paused_revision: String(file.bundle.version), paused_command_id: id });
    expect(await hash(ctlKey(event))).toMatchObject({ paused: '1', pausedRev: String(file.bundle.version), pausedCmd: id });
    expect(await hash(noticeKey(event))).toMatchObject({ paused: '1', pausedRev: String(file.bundle.version), pausedCmd: id });
  }, 60_000);

  test('C-T28 ㉓ sale-resume commander 둘이 네 주소를 재개하고 판이 오른다', async () => {
    const event = randomUUID();
    const base = Date.now();
    const pauseId = randomUUID();
    const pausePath = await draft({ preset: 'sale-pause', id: pauseId, event, clock: fixedClock(base) });
    await sign(pausePath, keys.commanderA.id);
    expect((await cli(['run', '--in', pausePath], { clock: fixedClock(base) })).code).toBe(0);
    const paused = await purchaseRow(event);

    const resumeId = randomUUID();
    const resumePath = await draft({ preset: 'sale-resume', id: resumeId, event, clock: fixedClock(base + 2_000) });
    await sign(resumePath, keys.commanderA.id);
    expect((await sign(resumePath, keys.commanderB.id)).code).toBe(0);
    const run = await cli(['run', '--in', resumePath], { clock: fixedClock(base + 2_000) });
    expect(run.code).toBe(0);
    const file = await readBundle(resumePath);
    const result = await readResult(resumeId);
    expect(result).toMatchObject({ outcome: 'APPLIED', postReviewRequired: false, failed: [] });
    expect(result!.applied).toHaveLength(4);
    for (const a of result!.applied) expect(a.appliedVersion).toBe(file.bundle.version);

    const resumed = await purchaseRow(event);
    expect(resumed).toMatchObject({ paused: false, paused_revision: String(file.bundle.version), paused_command_id: resumeId });
    expect(Number(resumed!.paused_revision)).toBeGreaterThan(Number(paused!.paused_revision));
    expect(await hash(ctlKey(event))).toMatchObject({ paused: '0', pausedRev: String(file.bundle.version) });
    expect(await hash(noticeKey(event))).toMatchObject({ paused: '0', pausedRev: String(file.bundle.version) });
  }, 60_000);

  test('C-T28 ㉒ 역할이 틀린 묶음은 세 서비스가 16으로 거부하고 상태가 그대로다', async () => {
    const clock = fixedClock(Date.now());
    const event = randomUUID();
    const pauseId = randomUUID();
    const pausePath = await draft({ preset: 'sale-pause', id: pauseId, event, clock });
    expect((await sign(pausePath, keys.operator.id)).code).toBe(0);
    const collectors = [admissionLogs, queueLogs, ...purchaseLogs];
    const beforeCounts = collectors.map((l) => securityOf(l).length);
    const pause = await cli(['run', '--in', pausePath], { clock });
    expect(pause.code).toBe(3);
    expect(pause.lines.join('\n')).toContain('not-authorized-role');
    expect(await purchaseRow(event)).toBeUndefined();
    expect((await hash(ctlKey(event))).paused).toBeUndefined();

    const resumeEvent = randomUUID();
    const resumeId = randomUUID();
    const resumePath = await draft({ preset: 'sale-resume', id: resumeId, event: resumeEvent, clock });
    expect((await sign(resumePath, keys.commanderA.id)).code).toBe(0);
    expect((await sign(resumePath, keys.operator.id)).code).toBe(0);
    const resume = await cli(['run', '--in', resumePath], { clock });
    expect(resume.code).toBe(3);
    expect(resume.lines.join('\n')).toContain('not-authorized-role');
    expect(await purchaseRow(resumeEvent)).toBeUndefined();

    const transport = new DirectTransportCtor();
    try {
      for (const file of [await readBundle(pausePath), await readBundle(resumePath)]) {
        const services = Object.keys(file.bundle.requests);
        for (const service of services) {
          const addresses = service === 'purchase-svc' ? addrs.purchase : service === 'queue-svc' ? addrs.queue : addrs.admission;
          for (const address of addresses) {
            const bad = await transport.send(address, requestOf(file, service)).then(
              () => undefined,
              (e: { code?: number; details?: string; message?: string }) => e,
            );
            expect(bad?.code, `${service} ${address}`).toBe(16);
            expect(bad?.details ?? bad?.message).toBe('not-authorized-role');
          }
        }
      }
    } finally {
      transport.close();
    }
    const events = collectors.flatMap((l, i) => securityOf(l).slice(beforeCounts[i]!));
    expect(new Set(events.map((e) => e.service))).toEqual(new Set(['purchase-svc', 'queue-svc', 'admission-ctrl']));
    expect(events.every((e) => e.reason === 'not-authorized-role')).toBe(true);
    expect(await purchaseRow(event)).toBeUndefined();
    expect(await purchaseRow(resumeEvent)).toBeUndefined();
  }, 60_000);

  test('C-T13 ⑤ queue가 멈추면 PARTIAL·4, 같은 포트로 살린 뒤 같은 파일은 실패 주소에만 다시 보낸다', async () => {
    const event = randomUUID();
    const id = randomUUID();
    const clock = fixedClock(Date.now());
    const path = await draft({ preset: 'sale-pause', id, event, clock });
    await sign(path, keys.commanderA.id);
    const file = await readBundle(path);

    await queueService.close();
    const first = await cli(['run', '--in', path], { clock });
    expect(first.code).toBe(4);
    const partial = await readResult(id);
    expect(partial).toMatchObject({ outcome: 'PARTIAL', postReviewRequired: true });
    expect(partial!.applied).toHaveLength(3);
    expect(partial!.failed).toHaveLength(1);
    expect(partial!.failed[0]).toMatchObject({ service: 'queue-svc', address: `127.0.0.1:${queuePort}` });
    expect((await purchaseRow(event))!.paused).toBe(true);
    expect((await hash(ctlKey(event))).paused).toBe('1');

    await startQueue();
    const purchaseLogsBefore = purchaseLogs.map((l) => securityOf(l).length);
    const admissionLogsBefore = securityOf(admissionLogs).length;
    const second = await cli(['run', '--in', path], { clock });
    expect(second.code).toBe(0);
    const applied = await readResult(id);
    expect(applied).toMatchObject({ outcome: 'APPLIED', failed: [] });
    expect(applied!.applied).toHaveLength(4);
    expect(applied!.applied.map((a) => a.service).sort()).toEqual(['admission-ctrl', 'purchase-svc', 'purchase-svc', 'queue-svc']);
    for (const a of applied!.applied) expect(a.appliedVersion).toBe(file.bundle.version);
    expect(await hash(noticeKey(event))).toMatchObject({ paused: '1', pausedRev: String(file.bundle.version) });
    // purchase·admission에는 다시 보내지 않았다(로그에 replayed 없음)
    expect(purchaseLogs.map((l) => securityOf(l).length)).toEqual(purchaseLogsBefore);
    expect(securityOf(admissionLogs).length).toBe(admissionLogsBefore);
  }, 120_000);

  test('F027L-02 만료한 묶음의 재전송은 3·expired이며 새 명령 ID를 안내하고 보내지 않는다', async () => {
    const event = randomUUID();
    const id = randomUUID();
    const base = Date.now();
    const path = await draft({ preset: 'sale-pause', id, event, clock: fixedClock(base) });
    await sign(path, keys.commanderA.id);
    expect((await cli(['run', '--in', path], { clock: fixedClock(base) })).code).toBe(0);
    const before = await readResult(id);
    const purchaseBefore = await purchaseRow(event);
    const admissionBefore = await hash(ctlKey(event));
    const logsBefore = securityOf(admissionLogs).length;

    const expired = await cli(['run', '--in', path], { clock: fixedClock(base + 5 * 60_000 + 1_000) });
    expect(expired.code).toBe(3);
    expect(expired.lines.join('\n')).toContain('expired');
    expect(expired.lines.join('\n')).toContain('새 명령 ID');
    expect(await readResult(id)).toEqual(before);
    expect(await purchaseRow(event)).toEqual(purchaseBefore);
    expect(await hash(ctlKey(event))).toEqual(admissionBefore);
    expect(securityOf(admissionLogs).length).toBe(logsBefore);
  }, 60_000);
});
