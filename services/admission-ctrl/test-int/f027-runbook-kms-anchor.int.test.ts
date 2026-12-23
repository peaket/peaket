// F-02-7-local(A, OPS-310) 통합 시험: moto KMS 두 키로 CLI가 서명하고 실제 start()로 띄운 받는 쪽이 확인한다.
// S3 Object Lock 감사 sink는 moto S3에 남기고, S3 앞 중계로 PUT/GET 실패를 실제 어댑터에 주입한다.
// 정본: docs/features/control-tower.md:210(런북 묶음의 모양), :206(앵커), :507(C-T13), :522(C-T28),
// docs/security/asvs/control-tower.md:257(16.3.3)·:263(16.5.2)·:271(4.1.5), ADR-0053 결정 11, ADR-0095, ADR-0149 결정 5.
// 단언 값: 5분(ADR-0053 결정 11), 시계 차이 30초·서명 수 1/2(C-T28), 보존 달력 7년(ADR-0053 결정 11, ADR-0341 결정 5),
// Object Lock 컴플라이언스·SHA-256(control-tower §7, F-02-7-local 계획 §3.1). Docker가 필요하다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer as createHttpServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { KMSClient } from '@aws-sdk/client-kms';
import { canonicalizeRunbook, createHotRedis, type Clock, type HotRedis, type RunbookControlBundle } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { GrpcRunbookControlTransport, type RunbookControlRequest } from '../src/modules/runbook/index.js';
import { runRunbookCliMain } from '../src/runbook-cli-main.js';
import { type StartedService, start } from '../src/start.js';
import { controlClient, status } from '../../queue-svc/test-int/control-client.js';
import {
  AWS_CREDENTIALS,
  AWS_REGION,
  calendarYearsLater,
  createAuditBucket,
  createRunbookKeys,
  fixedClock,
  getS3Object,
  type MotoServer,
  type RunbookKeySet,
  readS3Json,
  type S3Relay,
  startMoto,
  startS3Relay,
} from './f027-support.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

const EVENT_1 = '0193a000-0000-7000-9000-0000000000a1';
const REASON = '결제사 장애로 판매를 멈춘다';
const BUCKET = 'peaket-runbook-audit-f027';
const EMPTY_BUCKET = 'peaket-runbook-empty-f027';
const CONFLICT_BUCKET = 'peaket-runbook-conflict-f027';
const SERVICE = 'admission-ctrl';
/** 런북 관문 거부 코드(platform RUNBOOK_REJECTED_CODE, C-T28 '직접은 16') */
const RUNBOOK_REJECTED = 16;

interface SignedFile {
  bundle: RunbookControlBundle;
  signatures: { keyId: string; signature: string }[];
}
interface AuditIntent {
  v: 1;
  type: 'intent';
  commandId: string;
  services: string[];
  canonicalBundle: string;
  signatures: { keyId: string; signature: string }[];
  issuedAt: number;
  expiresAt: number;
  writtenAtMs: number;
}
interface AuditApplied {
  service: string;
  address: string;
  podName: string;
  appliedVersion: number;
  appliedAtMs: number;
  replayed?: true;
}
interface AuditResult {
  v: 1;
  type: 'result';
  commandId: string;
  outcome: 'APPLIED' | 'REJECTED' | 'PARTIAL' | 'FAILED';
  applied: AuditApplied[];
  failed: { service: string; address: string; reason: string }[];
  postReviewRequired: boolean;
  finishedAtMs: number;
}
interface SecurityEvent {
  kind: string;
  reason: string;
  service: string;
  podName: string;
  commandId: string;
  kindName: string;
  scope: string;
  keyIds: string[];
  atMs: number;
}

class LogLines extends Writable {
  readonly lines: string[] = [];
  override _write(chunk: Buffer | string, _encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
    for (const line of String(chunk).split('\n')) if (line.trim() !== '') this.lines.push(line);
    callback();
  }
}

let moto: MotoServer;
let kms: KMSClient;
let keys: RunbookKeySet;
let relay: S3Relay;
let valkey: ValkeyContainer;
let admission: StartedService;
let dir: string;
let admissionPort: number;
let redis: HotRedis;
const logs = new LogLines();

function admissionEnv(controlPort: string): Record<string, string | undefined> {
  return {
    PEAKET_ENV: 'ci',
    PEAKET_POD: 'admission-f027-local',
    HOSTNAME: 'admission-f027-local',
    PEAKET_CONTROL_GRPC_HOST: '127.0.0.1',
    PEAKET_LOG_PSEUDONYM_KEY: Buffer.alloc(32, 7).toString('base64'),
    PEAKET_LOG_LEVEL: 'warn',
    PEAKET_QUEUE_REDIS_URL: valkey.url,
    PEAKET_BATCH_RESULT_DIR: join(dir, 'batch'),
    PEAKET_TEST_BATCH_RANDOMNESS: Buffer.alloc(32, 5).toString('base64'),
    PEAKET_ADMISSION_CONTROL_GRPC_PORT: controlPort,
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
    PEAKET_ADMISSION_CONTROL_GRPC_ADDRS: `127.0.0.1:${admissionPort}`,
    ...overrides,
  };
}

interface CliOutcome {
  code: number;
  lines: string[];
}

async function cli(argv: string[], o: { clock?: Clock; env?: Record<string, string | undefined> } = {}): Promise<CliOutcome> {
  const lines: string[] = [];
  const code = await runRunbookCliMain({
    argv,
    env: cliEnv(o.env),
    ...(o.clock ? { clock: o.clock } : {}),
    print: (line) => void lines.push(line),
  });
  return { code, lines };
}

async function draft(o: { preset: string; commandId: string; event?: string; reason?: string; clock: Clock; name?: string; extra?: string[] }): Promise<string> {
  const path = join(dir, o.name ?? `${o.commandId}.json`);
  const r = await cli(['draft', o.preset, '--event', o.event ?? EVENT_1, '--reason', o.reason ?? REASON, '--command-id', o.commandId, '--out', path, ...(o.extra ?? [])], { clock: o.clock });
  expect(r.code).toBe(0);
  return path;
}

async function sign(path: string, signer: string, key?: string): Promise<CliOutcome> {
  return cli(['sign', '--in', path, '--signer', signer, ...(key ? ['--key', key] : [])]);
}

async function readBundle(path: string): Promise<SignedFile> {
  return JSON.parse(await readFile(path, 'utf8')) as SignedFile;
}

async function writeBundle(path: string, file: SignedFile): Promise<void> {
  await writeFile(path, `${JSON.stringify(file, null, 2)}\n`, 'utf8');
}

const objectKey = (commandId: string, type: 'intent' | 'result'): string => `runbook/v1/${commandId}/${type}.json`;
const readIntent = (commandId: string, bucket = BUCKET): Promise<AuditIntent | undefined> => readS3Json<AuditIntent>(moto.endpoint, bucket, objectKey(commandId, 'intent'));
const readResult = (commandId: string, bucket = BUCKET): Promise<AuditResult | undefined> => readS3Json<AuditResult>(moto.endpoint, bucket, objectKey(commandId, 'result'));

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

/** `fromEvent`는 로그 줄 번호가 아니라 runbookSecurity 사건 수(인덱스)다. */
function securityEvents(fromEvent = 0): SecurityEvent[] {
  const out: SecurityEvent[] = [];
  for (const line of logs.lines) {
    try {
      const parsed = JSON.parse(line) as { runbookSecurity?: SecurityEvent };
      if (parsed.runbookSecurity) out.push(parsed.runbookSecurity);
    } catch {
      // pino가 아닌 줄은 넘긴다
    }
  }
  return out.slice(fromEvent);
}

function requestOf(file: SignedFile, service = SERVICE, bytes?: Buffer, desiredStateJson?: string): RunbookControlRequest {
  return {
    commandId: file.bundle.commandId,
    scope: file.bundle.scope,
    kind: file.bundle.kind,
    version: file.bundle.version,
    desiredStateJson: desiredStateJson ?? JSON.stringify(file.bundle.requests[service]),
    canonicalBundle: bytes ?? Buffer.from(canonicalizeRunbook(file.bundle), 'utf8'),
    signatures: file.signatures.map((s) => ({ keyId: s.keyId, signature: Buffer.from(s.signature, 'base64') })),
  };
}

const transport = new GrpcRunbookControlTransport();
interface DirectFailure {
  ok: false;
  code: number | undefined;
  message: string;
}
async function direct(address: string, request: RunbookControlRequest): Promise<{ ok: true; appliedVersion: number } | DirectFailure> {
  try {
    const ack = await transport.send(address, request);
    return { ok: true, appliedVersion: ack.appliedVersion };
  } catch (e) {
    return { ok: false, code: (e as { code?: number }).code, message: e instanceof Error ? e.message : '' };
  }
}

async function startAdmission(): Promise<StartedService> {
  // FIXTI ⑥: 제어 포트를 미리 고르지 않고 0으로 맡긴 뒤 start()가 돌려준 실제 포트로 붙는다(앱·관리 포트도 OS에 맡긴다).
  const started = await start({
    env: { ...admissionEnv('0'), PORT: '0', PEAKET_MANAGEMENT_PORT: '0' },
    logDestination: logs,
  });
  const port = started.controlPort;
  if (port === undefined) {
    await started.close().catch(() => undefined);
    throw new Error('포트 0으로 시작했는데 start()가 실제 제어 포트를 돌려주지 않았다(FIXTI ⑥, F-02-7)');
  }
  admissionPort = port;
  const probe = controlClient(`127.0.0.1:${port}`);
  let version = 1;
  try {
    await untilLeader(probe, version);
  } finally {
    probe.close();
  }
  return started;
}

async function untilLeader(probe: ReturnType<typeof controlClient>, startVersion: number): Promise<void> {
  let version = startVersion;
  const deadline = Date.now() + 30_000;
  for (;;) {
    try {
      await probe.apply({ commandId: randomUUID(), scope: randomUUID(), kind: 'CONTROL_KIND_ADMISSION_PAUSE', version: version++, desiredStateJson: '{"paused":false,"expiresAtMs":null}' });
      return;
    } catch (e) {
      if (Date.now() > deadline) throw e;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
}

beforeAll(async () => {
  process.env.AWS_ACCESS_KEY_ID = AWS_CREDENTIALS.accessKeyId;
  process.env.AWS_SECRET_ACCESS_KEY = AWS_CREDENTIALS.secretAccessKey;
  process.env.AWS_EC2_METADATA_DISABLED = 'true';
  [moto, valkey] = await Promise.all([startMoto(), startValkey()]);
  kms = new KMSClient({ endpoint: moto.endpoint, region: AWS_REGION, credentials: AWS_CREDENTIALS });
  keys = await createRunbookKeys(kms);
  await Promise.all([createAuditBucket(moto.endpoint, BUCKET), createAuditBucket(moto.endpoint, EMPTY_BUCKET), createAuditBucket(moto.endpoint, CONFLICT_BUCKET)]);
  relay = await startS3Relay(moto.endpoint);
  dir = await mkdtemp(join(tmpdir(), 'peaket-f027-local-'));
  redis = await createHotRedis({ url: valkey.url });
  admission = await startAdmission();
}, 300_000);

afterAll(async () => {
  transport.close();
  await admission?.close().catch(() => undefined);
  await redis?.close();
  await relay?.close();
  valkey?.stop();
  moto?.stop();
  if (dir) await rm(dir, { recursive: true, force: true });
  delete process.env.AWS_ACCESS_KEY_ID;
  delete process.env.AWS_SECRET_ACCESS_KEY;
  delete process.env.AWS_EC2_METADATA_DISABLED;
});

describe('F-02-7-local moto KMS·S3·Valkey 실제 받는 쪽', () => {
  test('C-T13 ① 2인 admission-pause가 moto KMS 서명으로 적용되고 intent·result가 S3에 남는다', async () => {
    const event = randomUUID();
    const id = randomUUID();
    const clock = fixedClock(Date.now());
    const path = await draft({ preset: 'admission-pause', commandId: id, event, clock });
    expect((await sign(path, keys.commanderA.id)).code).toBe(0);
    expect((await sign(path, keys.operator.id)).code).toBe(0);
    const file = await readBundle(path);
    expect(file.signatures.map((s) => s.keyId)).toEqual([keys.commanderA.id, keys.operator.id]);

    const run = await cli(['run', '--in', path], { clock });
    expect(run.code).toBe(0);

    const state = await hash(ctlKey(event));
    expect(state).toMatchObject({ admitPaused: '1', admitRev: String(file.bundle.version) });

    const intent = await readIntent(id);
    expect(intent).toBeDefined();
    expect(Object.keys(intent!).sort()).toEqual(['canonicalBundle', 'commandId', 'expiresAt', 'issuedAt', 'services', 'signatures', 'type', 'v', 'writtenAtMs']);
    expect(intent).toMatchObject({ v: 1, type: 'intent', commandId: id, services: [SERVICE], issuedAt: file.bundle.issuedAt, expiresAt: file.bundle.expiresAt, writtenAtMs: file.bundle.issuedAt });
    expect(Buffer.from(intent!.canonicalBundle, 'base64').toString('utf8')).toBe(canonicalizeRunbook(file.bundle));
    expect(intent!.signatures.map((s) => s.keyId)).toEqual([keys.commanderA.id, keys.operator.id]);

    const result = await readResult(id);
    expect(result).toBeDefined();
    expect(Object.keys(result!).sort()).toEqual(['applied', 'bundleSha256', 'commandId', 'failed', 'finishedAtMs', 'outcome', 'postReviewRequired', 'type', 'v']);
    expect(result).toMatchObject({ v: 1, type: 'result', commandId: id, outcome: 'APPLIED', postReviewRequired: false, failed: [] });
    expect(result!.applied).toHaveLength(1);
    expect(result!.applied[0]).toMatchObject({ service: SERVICE, address: `127.0.0.1:${admissionPort}`, podName: 'admission-f027-local', appliedVersion: file.bundle.version });
    expect(result!.applied[0]!.appliedAtMs).toBeGreaterThan(0);
  }, 60_000);

  test('C-T13 ② 두 PUT이 Object Lock 컴플라이언스·달력 7년·SHA-256으로 남고 키가 runbook/v1이다', async () => {
    const event = randomUUID();
    const id = randomUUID();
    const before = Date.now();
    const clock = fixedClock(before);
    const path = await draft({ preset: 'admission-pause', commandId: id, event, clock });
    await sign(path, keys.commanderA.id);
    await sign(path, keys.operator.id);

    expect((await cli(['run', '--in', path], { clock })).code).toBe(0);
    const after = Date.now();

    const puts = relay.requests.filter((r) => r.method === 'PUT' && r.path.includes(`/runbook/v1/${id}/`));
    expect(puts.map((r) => r.path.split(`/runbook/v1/${id}/`)[1]).sort()).toEqual(['intent.json', 'result.json']);
    for (const put of puts) {
      expect(put.headers['x-amz-object-lock-mode']).toBe('COMPLIANCE');
      const retain = Date.parse(String(put.headers['x-amz-object-lock-retain-until-date']));
      expect(retain).toBeGreaterThanOrEqual(calendarYearsLater(before, 7));
      expect(retain).toBeLessThanOrEqual(calendarYearsLater(after, 7));
      // 7×365일·7×366일·1년·90일과 갈린다(2024-02-29 → 2031-03-01)
      expect(retain).not.toBe(before + 7 * 365 * 86_400_000);
      expect(String(put.headers['x-amz-checksum-sha256'])).toMatch(/^[A-Za-z0-9+/]{43}=$/);
    }
    expect((await getS3Object(moto.endpoint, BUCKET, objectKey(id, 'intent'))).status).toBe(200);
  }, 60_000);

  test('C-T13 ③ admission-resume 2인이 판을 올리고 결과 객체가 명령별로 따로 남는다', async () => {
    const event = randomUUID();
    const pauseId = randomUUID();
    const resumeId = randomUUID();
    const base = Date.now();
    const pausePath = await draft({ preset: 'admission-pause', commandId: pauseId, event, clock: fixedClock(base) });
    await sign(pausePath, keys.commanderA.id);
    await sign(pausePath, keys.operator.id);
    expect((await cli(['run', '--in', pausePath], { clock: fixedClock(base) })).code).toBe(0);
    const paused = await hash(ctlKey(event));

    const resumePath = await draft({ preset: 'admission-resume', commandId: resumeId, event, clock: fixedClock(base + 2_000) });
    await sign(resumePath, keys.commanderA.id);
    await sign(resumePath, keys.operator.id);
    expect((await cli(['run', '--in', resumePath], { clock: fixedClock(base + 2_000) })).code).toBe(0);
    const resumed = await hash(ctlKey(event));

    expect(resumed.admitPaused).toBe('0');
    expect(Number(resumed.admitRev)).toBeGreaterThan(Number(paused.admitRev));
    const pauseResult = await readResult(pauseId);
    const resumeResult = await readResult(resumeId);
    expect(pauseResult!.commandId).toBe(pauseId);
    expect(pauseResult!.applied[0]!.appliedVersion).toBe(Number(paused.admitRev));
    expect(resumeResult!.commandId).toBe(resumeId);
    expect(resumeResult!.applied[0]!.appliedVersion).toBe(Number(resumed.admitRev));
  }, 60_000);

  test('C-T28 ⑯ 두 사람이 필요한 묶음에 서명이 하나면 CLI 3·직접 16이고 상태가 그대로다', async () => {
    const event = randomUUID();
    const id = randomUUID();
    const clock = fixedClock(Date.now());
    const path = await draft({ preset: 'admission-pause', commandId: id, event, clock });
    await sign(path, keys.commanderA.id);
    const before = await hash(ctlKey(event));
    const eventsBefore = securityEvents().length;

    const run = await cli(['run', '--in', path], { clock });
    expect(run.code).toBe(3);
    expect(run.lines.join('\n')).toContain('signature-count');
    expect(await readIntent(id)).toBeUndefined();
    expect(await hash(ctlKey(event))).toEqual(before);

    const file = await readBundle(path);
    const bad = await direct(`127.0.0.1:${admissionPort}`, requestOf(file));
    expect(bad).toMatchObject({ ok: false, code: RUNBOOK_REJECTED });
    expect((bad as DirectFailure).message).toContain('signature-count');
    const events = securityEvents(eventsBefore);
    expect(events.map((e) => e.reason)).toContain('signature-count');
    expect(await hash(ctlKey(event))).toEqual(before);
  }, 60_000);

  test('C-T28 ⑰ 같은 서명자를 두 번은 signature-count, 같은 사람 두 서명은 same-operator다', async () => {
    const event = randomUUID();
    const clock = fixedClock(Date.now());
    const twiceId = randomUUID();
    const twicePath = await draft({ preset: 'admission-pause', commandId: twiceId, event, clock });
    await sign(twicePath, keys.commanderA.id);
    await sign(twicePath, keys.commanderA.id);
    expect((await readBundle(twicePath)).signatures).toHaveLength(1);
    const twice = await cli(['run', '--in', twicePath], { clock });
    expect(twice.code).toBe(3);
    expect(twice.lines.join('\n')).toContain('signature-count');

    const sameId = randomUUID();
    const samePath = await draft({ preset: 'admission-pause', commandId: sameId, event, clock });
    await sign(samePath, keys.commanderA.id);
    const same = await readBundle(samePath);
    await writeBundle(samePath, { bundle: same.bundle, signatures: [same.signatures[0]!, same.signatures[0]!] });
    const eventsBefore = securityEvents().length;
    const run = await cli(['run', '--in', samePath], { clock });
    expect(run.code).toBe(3);
    expect(run.lines.join('\n')).toContain('same-operator');
    const bad = await direct(`127.0.0.1:${admissionPort}`, requestOf(await readBundle(samePath)));
    expect(bad).toMatchObject({ ok: false, code: RUNBOOK_REJECTED });
    expect((bad as DirectFailure).message).toContain('same-operator');
    expect(securityEvents(eventsBefore).map((e) => e.reason)).toContain('same-operator');
  }, 60_000);

  test('C-T28 ⑱ 5분·미래 경계는 expired·not-yet-valid로 갈리고 적용 경계는 받는다', async () => {
    const clockNow = Date.now();
    const nowClock = fixedClock(clockNow);
    const expiredEvent = randomUUID();
    const expiredId = randomUUID();
    const expiredPath = await draft({ preset: 'admission-pause', commandId: expiredId, event: expiredEvent, clock: fixedClock(clockNow - 5 * 60_000 - 5_000) });
    await sign(expiredPath, keys.commanderA.id);
    await sign(expiredPath, keys.operator.id);
    const expiredRun = await cli(['run', '--in', expiredPath], { clock: nowClock });
    expect(expiredRun.code).toBe(3);
    expect(expiredRun.lines.join('\n')).toContain('expired');
    expect(await readIntent(expiredId)).toBeUndefined();
    expect(await direct(`127.0.0.1:${admissionPort}`, requestOf(await readBundle(expiredPath)))).toMatchObject({ ok: false, code: RUNBOOK_REJECTED });
    expect(await hash(ctlKey(expiredEvent))).toEqual({});

    const lateEvent = randomUUID();
    const lateId = randomUUID();
    const latePath = await draft({ preset: 'admission-pause', commandId: lateId, event: lateEvent, clock: fixedClock(clockNow - 5 * 60_000 + 30_000) });
    await sign(latePath, keys.commanderA.id);
    await sign(latePath, keys.operator.id);
    expect(await direct(`127.0.0.1:${admissionPort}`, requestOf(await readBundle(latePath)))).toMatchObject({ ok: true });
    expect((await hash(ctlKey(lateEvent))).admitPaused).toBe('1');

    const futureEvent = randomUUID();
    const futureId = randomUUID();
    const futurePath = await draft({ preset: 'admission-pause', commandId: futureId, event: futureEvent, clock: fixedClock(clockNow + 35_000) });
    await sign(futurePath, keys.commanderA.id);
    await sign(futurePath, keys.operator.id);
    const futureRun = await cli(['run', '--in', futurePath], { clock: nowClock });
    expect(futureRun.code).toBe(3);
    expect(futureRun.lines.join('\n')).toContain('not-yet-valid');
    expect(await direct(`127.0.0.1:${admissionPort}`, requestOf(await readBundle(futurePath)))).toMatchObject({ ok: false, code: RUNBOOK_REJECTED });
    expect(await readIntent(futureId)).toBeUndefined();
    expect(await hash(ctlKey(futureEvent))).toEqual({});

    const skewEvent = randomUUID();
    const skewId = randomUUID();
    const skewPath = await draft({ preset: 'admission-pause', commandId: skewId, event: skewEvent, clock: fixedClock(clockNow + 20_000) });
    await sign(skewPath, keys.commanderA.id);
    await sign(skewPath, keys.operator.id);
    expect(await direct(`127.0.0.1:${admissionPort}`, requestOf(await readBundle(skewPath)))).toMatchObject({ ok: true });
    expect((await hash(ctlKey(skewEvent))).admitPaused).toBe('1');
  }, 60_000);

  test('C-T28 ⑲ 재생 네 갈래: 같은 파일·빈 버킷 replayed·직접 6·같은 ID 다른 묶음 conflict', async () => {
    const event = randomUUID();
    const id = randomUUID();
    const clock = fixedClock(Date.now());
    const path = await draft({ preset: 'admission-pause', commandId: id, event, clock });
    await sign(path, keys.commanderA.id);
    await sign(path, keys.operator.id);
    expect((await cli(['run', '--in', path], { clock })).code).toBe(0);
    const appliedState = await hash(ctlKey(event));

    // (a) 같은 파일: result가 있으면 보내지 않는다
    const eventsBefore = securityEvents().length;
    const again = await cli(['run', '--in', path], { clock });
    expect(again.code).toBe(0);
    expect(again.lines.join('\n')).toContain('이미 적용됐다');
    expect(securityEvents(eventsBefore)).toHaveLength(0);
    expect(await hash(ctlKey(event))).toEqual(appliedState);

    // (b) 빈 버킷: 받는 쪽이 replayed(6)로 답해도 적용으로 센다
    const replay = await cli(['run', '--in', path], { clock, env: { PEAKET_RUNBOOK_AUDIT_BUCKET: EMPTY_BUCKET } });
    expect(replay.code).toBe(0);
    const replayResult = await readResult(id, EMPTY_BUCKET);
    expect(replayResult).toMatchObject({ outcome: 'APPLIED', failed: [] });
    expect(replayResult!.applied).toHaveLength(1);
    expect(replayResult!.applied[0]).toMatchObject({ service: SERVICE, appliedVersion: (await readBundle(path)).bundle.version, replayed: true });

    // (c) 직접 보내면 받는 쪽이 replayed 6으로 거절한다
    expect(await direct(`127.0.0.1:${admissionPort}`, requestOf(await readBundle(path)))).toMatchObject({ ok: false, code: status.ALREADY_EXISTS });

    // (d) 같은 ID·다른 묶음은 conflict이며 상태를 바꾸지 않는다
    const differentPath = await draft({ preset: 'admission-pause', commandId: id, event, reason: '다른 사유', clock: fixedClock(Date.now()) });
    await sign(differentPath, keys.commanderA.id);
    await sign(differentPath, keys.operator.id);
    const conflict = await cli(['run', '--in', differentPath], { clock, env: { PEAKET_RUNBOOK_AUDIT_BUCKET: CONFLICT_BUCKET } });
    expect(conflict.code).toBe(5);
    expect(conflict.lines.join('\n')).toContain('conflict');
    const conflictResult = await readResult(id, CONFLICT_BUCKET);
    expect(conflictResult).toMatchObject({ outcome: 'REJECTED' });
    expect(conflictResult!.failed[0]).toMatchObject({ service: SERVICE, reason: 'conflict' });
    const directConflict = await direct(`127.0.0.1:${admissionPort}`, requestOf(await readBundle(differentPath)));
    expect(directConflict).toMatchObject({ ok: false, code: status.ALREADY_EXISTS });
    expect((directConflict as DirectFailure).message).toContain('conflict');
    expect(await hash(ctlKey(event))).toEqual(appliedState);
  }, 60_000);

  test('C-T28 ⑳ 서명 뒤 사유·expiresAt를 고치면 bad-signature, 요청만 다르면 mismatch다', async () => {
    const event = randomUUID();
    const id = randomUUID();
    const clock = fixedClock(Date.now());
    const path = await draft({ preset: 'admission-pause', commandId: id, event, clock });
    await sign(path, keys.commanderA.id);
    await sign(path, keys.operator.id);
    const original = await readBundle(path);

    const reasonTampered: SignedFile = { ...original, bundle: { ...original.bundle, reason: '고친 사유' } };
    const reasonPath = join(dir, `${id}-reason.json`);
    await writeBundle(reasonPath, reasonTampered);
    const reasonRun = await cli(['run', '--in', reasonPath], { clock });
    expect(reasonRun.code).toBe(3);
    expect(reasonRun.lines.join('\n')).toContain('bad-signature');
    const reasonDirect = await direct(`127.0.0.1:${admissionPort}`, requestOf(reasonTampered));
    expect(reasonDirect).toMatchObject({ ok: false, code: RUNBOOK_REJECTED });
    expect((reasonDirect as DirectFailure).message).toContain('bad-signature');

    const expiryTampered: SignedFile = { ...original, bundle: { ...original.bundle, expiresAt: original.bundle.expiresAt - 1_000 } };
    const expiryPath = join(dir, `${id}-expiry.json`);
    await writeBundle(expiryPath, expiryTampered);
    const expiryRun = await cli(['run', '--in', expiryPath], { clock });
    expect(expiryRun.code).toBe(3);
    expect(expiryRun.lines.join('\n')).toContain('bad-signature');

    const mismatch = await direct(`127.0.0.1:${admissionPort}`, requestOf(original, SERVICE, undefined, '{"paused":false,"expiresAtMs":null}'));
    expect(mismatch).toMatchObject({ ok: false, code: RUNBOOK_REJECTED });
    expect((mismatch as DirectFailure).message).toContain('mismatch');
    expect(await readIntent(id)).toBeUndefined();
  }, 60_000);

  test('C-T28 ㉑ 다른 키로 만든 서명은 bad-signature, 목록 밖 키 ID는 unknown-key다', async () => {
    const event = randomUUID();
    const clock = fixedClock(Date.now());
    const strayId = randomUUID();
    const strayPath = await draft({ preset: 'admission-pause', commandId: strayId, event, clock });
    await sign(strayPath, keys.commanderA.id);
    expect((await sign(strayPath, keys.operator.id, keys.stray.arn)).code).toBe(0);
    const strayRun = await cli(['run', '--in', strayPath], { clock });
    expect(strayRun.code).toBe(3);
    expect(strayRun.lines.join('\n')).toContain('bad-signature');
    const strayDirect = await direct(`127.0.0.1:${admissionPort}`, requestOf(await readBundle(strayPath)));
    expect(strayDirect).toMatchObject({ ok: false, code: RUNBOOK_REJECTED });
    expect((strayDirect as DirectFailure).message).toContain('bad-signature');

    const unknownId = randomUUID();
    const unknownPath = await draft({ preset: 'admission-pause', commandId: unknownId, event, clock });
    await sign(unknownPath, keys.commanderA.id);
    await sign(unknownPath, keys.operator.id);
    const unknown = await readBundle(unknownPath);
    const renamed: SignedFile = { ...unknown, signatures: unknown.signatures.map((s) => (s.keyId === keys.operator.id ? { ...s, keyId: 'op-key-unknown' } : s)) };
    await writeBundle(unknownPath, renamed);
    const unknownRun = await cli(['run', '--in', unknownPath], { clock });
    expect(unknownRun.code).toBe(3);
    expect(unknownRun.lines.join('\n')).toContain('unknown-key');
    const unknownDirect = await direct(`127.0.0.1:${admissionPort}`, requestOf(renamed));
    expect(unknownDirect).toMatchObject({ ok: false, code: RUNBOOK_REJECTED });
    expect((unknownDirect as DirectFailure).message).toContain('unknown-key');
    expect(await readIntent(unknownId)).toBeUndefined();
  }, 60_000);

  test('[ASVS v5.0.0-16.3.3] ① 거부 보안 이벤트는 사유·서비스·명령 ID·키 ID만 남기고 서명·사유 글을 싣지 않는다', async () => {
    // 재생·충돌 사건은 이 시험 안에서 직접 만들어, 감사 sink가 필요한 앞 시험의 성공에 기대지 않는다
    const event = randomUUID();
    const id = randomUUID();
    const clock = fixedClock(Date.now());
    const path = await draft({ preset: 'admission-pause', commandId: id, event, clock });
    await sign(path, keys.commanderA.id);
    await sign(path, keys.operator.id);
    expect(await direct(`127.0.0.1:${admissionPort}`, requestOf(await readBundle(path)))).toMatchObject({ ok: true });
    expect(await direct(`127.0.0.1:${admissionPort}`, requestOf(await readBundle(path)))).toMatchObject({ ok: false, code: status.ALREADY_EXISTS });
    const differentPath = await draft({ preset: 'admission-pause', commandId: id, event, reason: '다른 사유', clock: fixedClock(Date.now() + 1_000) });
    await sign(differentPath, keys.commanderA.id);
    await sign(differentPath, keys.operator.id);
    expect(await direct(`127.0.0.1:${admissionPort}`, requestOf(await readBundle(differentPath)))).toMatchObject({ ok: false, code: status.ALREADY_EXISTS });

    const events = securityEvents();
    expect(events.length).toBeGreaterThanOrEqual(8);
    const reasons = new Set(events.map((e) => e.reason));
    for (const reason of ['signature-count', 'same-operator', 'expired', 'not-yet-valid', 'replayed', 'conflict', 'bad-signature', 'unknown-key']) expect(reasons).toContain(reason);
    for (const e of events) {
      expect(Object.keys(e).sort()).toEqual(['atMs', 'commandId', 'keyIds', 'kind', 'kindName', 'podName', 'reason', 'scope', 'service']);
      expect(e.kind).toBe('runbook-bundle-rejected');
      expect(e.service).toBe(SERVICE);
      expect(e.commandId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
      expect(e.keyIds.length).toBeGreaterThan(0);
      for (const keyId of e.keyIds) expect(keyId).toMatch(/^op-key-/);
      const json = JSON.stringify(e);
      expect(json).not.toContain(REASON);
      // ECDSA 서명 base64(약 96자)가 통째로 들어가지 않는다
      expect(json).not.toMatch(/[A-Za-z0-9+/]{80,}={0,2}/);
    }
  });

  test('[ASVS v5.0.0-16.5.2] ① KMS가 끊기거나 무응답이거나 키를 쓸 수 없으면 sign은 6이고 파일 바이트가 그대로다', async () => {
    const clock = fixedClock(Date.now());
    const id = randomUUID();
    const path = await draft({ preset: 'admission-pause', commandId: id, event: randomUUID(), clock });
    const before = await readFile(path, 'utf8');

    // (a) 연결만 받고 답하지 않는 KMS: 2초 × 2번 안에 끝난다
    const silent: Server = createHttpServer(() => undefined);
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', () => resolve()));
    const silentEndpoint = `http://127.0.0.1:${(silent.address() as AddressInfo).port}`;
    try {
      const started = Date.now();
      const r = await cli(['sign', '--in', path, '--signer', keys.commanderA.id], { env: { PEAKET_KMS_ENDPOINT: silentEndpoint } });
      expect(r.code).toBe(6);
      expect(Date.now() - started).toBeLessThan(8_000);
      expect(await readFile(path, 'utf8')).toBe(before);
    } finally {
      silent.closeAllConnections();
      await new Promise<void>((resolve) => silent.close(() => resolve()));
    }

    // (b) 따로 띄웠다 멈춘 moto
    const dead = await startMoto();
    dead.stop();
    const stopped = await cli(['sign', '--in', path, '--signer', keys.commanderA.id], { env: { PEAKET_KMS_ENDPOINT: dead.endpoint } });
    expect(stopped.code).toBe(6);
    expect(await readFile(path, 'utf8')).toBe(before);

    // (c) 키를 쓸 수 없다. moto 5.2.5는 DisableKey 뒤에도 Sign을 허용하므로(알려진 경계, 계획 §5.5 밖)
    // 없는 키 ARN으로 실제 KMS NotFoundException 경로를 탄다
    const unknownArn = 'arn:aws:kms:ap-northeast-2:000000000000:key/00000000-0000-4000-8000-000000000000';
    const disabled = await cli(['sign', '--in', path, '--signer', keys.commanderA.id, '--key', unknownArn]);
    expect(disabled.code).toBe(6);
    expect(await readFile(path, 'utf8')).toBe(before);
  }, 60_000);

  test('[ASVS v5.0.0-16.5.2] ② intent 쓰기가 실패하면 6이고 보내지 않으며 상태·결과가 그대로다', async () => {
    const clockNow = Date.now();
    const clock = fixedClock(clockNow);
    const cases: { name: string; env?: Record<string, string | undefined>; rule?: Parameters<S3Relay['setRule']>[0]; maxMs: number }[] = [
      { name: '없는 버킷', env: { PEAKET_RUNBOOK_AUDIT_BUCKET: `peaket-missing-${clockNow}` }, maxMs: 10_000 },
      { name: 'PUT 503', rule: (r) => (r.method === 'PUT' && r.path.includes('/intent.json') ? { status: 503 } : undefined), maxMs: 10_000 },
      { name: '무응답', rule: (r) => (r.method === 'PUT' && r.path.includes('/intent.json') ? 'hang' : undefined), maxMs: 20_000 },
    ];
    for (const c of cases) {
      const event = randomUUID();
      const id = randomUUID();
      const path = await draft({ preset: 'admission-pause', commandId: id, event, clock });
      await sign(path, keys.commanderA.id);
      await sign(path, keys.operator.id);
      const before = await hash(ctlKey(event));
      const receiverLogsBefore = securityEvents().length;
      relay.setRule(c.rule);
      const started = Date.now();
      const run = await cli(['run', '--in', path], { clock, ...(c.env ? { env: c.env } : {}) });
      relay.setRule(undefined);
      expect(run.code, c.name).toBe(6);
      expect(run.lines.join('\n'), c.name).toContain('감사 기록을 남기지 못해 보내지 않았다');
      expect(Date.now() - started, c.name).toBeLessThan(c.maxMs);
      expect(securityEvents().length, `${c.name} 받는 쪽 로그`).toBe(receiverLogsBefore);
      expect(await hash(ctlKey(event)), c.name).toEqual(before);
      expect(await readResult(id), c.name).toBeUndefined();
      expect(relay.requests.some((r) => r.method === 'PUT' && r.path.includes(`/runbook/v1/${id}/intent.json`)), c.name).toBe(true);
    }
  }, 120_000);

  test('[ASVS v5.0.0-16.5.2] ③ result 쓰기 실패 뒤 같은 파일을 다시 돌리면 replayed를 적용으로 세어 APPLIED다', async () => {
    const event = randomUUID();
    const id = randomUUID();
    const clock = fixedClock(Date.now());
    const path = await draft({ preset: 'admission-pause', commandId: id, event, clock });
    await sign(path, keys.commanderA.id);
    await sign(path, keys.operator.id);

    relay.setRule((r) => (r.method === 'PUT' && r.path.includes('/result.json') ? { status: 503 } : undefined));
    const first = await cli(['run', '--in', path], { clock });
    relay.setRule(undefined);
    expect(first.code).toBe(6);
    expect(first.lines.join('\n')).toContain(id);
    expect(first.lines.join('\n')).toContain('적용됐을 수 있다');
    expect((await hash(ctlKey(event))).admitPaused).toBe('1');
    expect(await readIntent(id)).toBeDefined();
    expect(await readResult(id)).toBeUndefined();

    const second = await cli(['run', '--in', path], { clock });
    expect(second.code).toBe(0);
    const result = await readResult(id);
    expect(result).toMatchObject({ outcome: 'APPLIED', failed: [] });
    expect(result!.applied).toHaveLength(1);
    expect(result!.applied[0]).toMatchObject({ service: SERVICE, appliedVersion: (await readBundle(path)).bundle.version, replayed: true });
    expect((await hash(ctlKey(event))).admitPaused).toBe('1');
  }, 60_000);

  test('[ASVS v5.0.0-16.5.2] ④ 앵커 읽기가 500이면 6이고 보내지 않는다', async () => {
    const event = randomUUID();
    const id = randomUUID();
    const clock = fixedClock(Date.now());
    const path = await draft({ preset: 'admission-pause', commandId: id, event, clock });
    await sign(path, keys.commanderA.id);
    await sign(path, keys.operator.id);
    const before = await hash(ctlKey(event));

    relay.setRule((r) => (r.method === 'GET' && r.path.includes('/result.json') ? { status: 500 } : undefined));
    const run = await cli(['run', '--in', path], { clock });
    relay.setRule(undefined);
    expect(run.code).toBe(6);
    expect(run.lines.join('\n')).toContain('감사 sink를 읽지 못했다');
    expect(relay.requests.some((r) => r.method === 'GET' && r.path.includes(`/runbook/v1/${id}/result.json`))).toBe(true);
    expect(relay.requests.some((r) => r.method === 'PUT' && r.path.includes(`/runbook/v1/${id}/intent.json`))).toBe(false);
    expect(await hash(ctlKey(event))).toEqual(before);
  }, 60_000);

  test('[ASVS v5.0.0-4.1.5] ① 서명 없는 평소 제어 명령은 그대로 적용된다', async () => {
    const event = randomUUID();
    const client = controlClient(`127.0.0.1:${admissionPort}`);
    try {
      const ack = await client.apply({ commandId: randomUUID(), scope: event, kind: 'CONTROL_KIND_ADMISSION_PAUSE', version: Date.now(), desiredStateJson: '{"paused":true,"expiresAtMs":null}' });
      expect(ack.podName).toBe('admission-f027-local');
      expect(ack.appliedVersion).toBeGreaterThan(0);
    } finally {
      client.close();
    }
    expect((await hash(ctlKey(event))).admitPaused).toBe('1');
  }, 60_000);

  test('F027L-01 재시작 뒤 낮은 판의 일시정지 묶음은 판을 되돌리지 않는다', async () => {
    const event = randomUUID();
    const pauseId = randomUUID();
    const resumeId = randomUUID();
    const base = Date.now();
    const pausePath = await draft({ preset: 'admission-pause', commandId: pauseId, event, clock: fixedClock(base) });
    await sign(pausePath, keys.commanderA.id);
    await sign(pausePath, keys.operator.id);
    expect(await direct(`127.0.0.1:${admissionPort}`, requestOf(await readBundle(pausePath)))).toMatchObject({ ok: true });
    const paused = await hash(ctlKey(event));

    const resumePath = await draft({ preset: 'admission-resume', commandId: resumeId, event, clock: fixedClock(base + 2_000) });
    await sign(resumePath, keys.commanderA.id);
    await sign(resumePath, keys.operator.id);
    expect(await direct(`127.0.0.1:${admissionPort}`, requestOf(await readBundle(resumePath)))).toMatchObject({ ok: true });
    const resumed = await hash(ctlKey(event));
    expect(resumed.admitPaused).toBe('0');
    expect(Number(resumed.admitRev)).toBeGreaterThan(Number(paused.admitRev));

    await admission.close();
    admission = await startAdmission();

    const replayOld = await direct(`127.0.0.1:${admissionPort}`, requestOf(await readBundle(pausePath)));
    expect(replayOld).toMatchObject({ ok: true, appliedVersion: Number(resumed.admitRev) });
    const after = await hash(ctlKey(event));
    expect(after.admitPaused).toBe('0');
    expect(after.admitRev).toBe(resumed.admitRev);
  }, 120_000);
});
