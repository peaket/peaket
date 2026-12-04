// 결제 KMS 키 받기 통합 시험(P-T78 ①④⑤, BUILD_ORDER HOT-146, ADR-0428, 계획 docs/review/plans/F-09-9.md §5.1).
// KMS 흉내 서버 moto 5.2.5(ADR-0239, 선례 services/admission-ctrl/test-int/kms-seed.int.test.ts·services/trust-svc/test-int/device-key.int.test.ts),
// 실제 PostgreSQL 18, 실제 HTTP 시뮬레이터(토스 경로), 실제 승인 실행기와 gRPC GetPayment로 돈다. 실제 AWS는 부르지 않는다.
// 정본: docs/features/payment.md §2.1 '라벨 키'·§6 '필드 암호화'·P-T78, docs/security/secrets-and-keys.md '조사용 가명 키 셋'·'가상계좌 번호 필드 암호화 키',
// docs/api/guidelines.md §8.1 '결제 KMS 키'(연결 1초·요청 2초 [가정]·두 번까지), docs/observability.md §3 '결제 KMS 키'.
// 약속:
// - 컨테이너(moto·PostgreSQL)는 파일 하나가 나눠 쓰고 시험마다 표를 비운다. 결제 시계는 가짜 시계 하나이고 시뮬레이터도 같은 시계를 본다.
// - 기대값은 시험이 SDK로 moto를 직접 불러 따로 계산한다(GenerateMac·Decrypt). 서비스 코드의 계산을 옮기지 않는다.
// - 데이터 키 결속은 두 겹이다: KMS 암호화 컨텍스트(여기서 본다)와 GCM 추가 인증 데이터(단위 시험 test/payment-kms-keys.test.ts).
import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { Writable } from 'node:stream';
import { CreateKeyCommand, DecryptCommand, GenerateMacCommand, KMSClient } from '@aws-sdk/client-kms';
import { buildSimulatorApp, type SimulatorApp } from '@peaket/pg-simulator';
import { createDatabase, createPlatformLogger, type Database, ensureOutboxPartitions, type FakeClock, fakeClock, PlatformMetrics } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migratePayment } from '../scripts/migrate.mjs';
import { startGrpcServer } from '../src/grpc-server.js';
import { PayRefKeyRing } from '../src/modules/payment/adapters/pay-ref-key-ring.js';
import { PromPaymentMethodRefSignals } from '../src/modules/payment/adapters/prom-payment-method-ref-signals.js';
import {
  AcceptPaymentCommand,
  BatchGetPaymentStates,
  DrizzleConfirmJobs,
  DrizzlePaymentStore,
  GetPaymentDetail,
  KmsVirtualAccountCipher,
  kmsDataKeyClient,
  kmsMacClient,
  type PaymentMethodRefs,
  paymentCommandLog,
  PaymentConfirmRunner,
  paymentConfirmLog,
  paymentDepositLog,
  paymentPackage,
  paymentServiceHandlers,
  PgCallGuards,
  pgCallGuardLog,
  PromPaymentCommandSignals,
  PromPaymentConfirmSignals,
  PromPaymentDepositSignals,
  PromPgCallGuardSignals,
  StaticPaymentGateways,
  TossPaymentGateway,
  type VirtualAccountCipher,
} from '../src/modules/payment/server.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { newId, type PaymentClient, paymentClient, type TossFixture, tossConfirm, unary } from './support.js';

const MOTO_IMAGE = 'motoserver/moto:5.2.5';
const docker = (args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300_000 }).trim();
const creds = { accessKeyId: 'test', secretAccessKey: 'test' };
const region = 'ap-northeast-2';
/** payment.md §6 '필드 암호화'의 암호화 컨텍스트 용도 */
const VA_PURPOSE = 'peaket-payment-va-v1';
/** 시뮬레이터 결제창의 카드(토스 꼴). 연결값의 값은 payment.md §2.1: BIN 6자리 | 보이는 끝자리 | 발급사 | 종류 */
const CARD = { number: '43301234****123*', issuerCode: '61', cardType: '신용' };
const CARD_VALUE = '433012|123|HYUNDAI|CREDIT';

let motoId: string | undefined;
let endpoint: string;
let kms: KMSClient;
let hmacArn: string;
let vaKeyId: string;
let otherVaKeyId: string;
let silent: Server | undefined;
let silentEndpoint: string;
let silentConnections = 0;

let pgc: PostgresContainer | undefined;
let admin: Database;
let hot: Database;
let batch: Database;
let runnerDb: Database;
let app: SimulatorApp | undefined;
let simUrl: string;
let simKey: string;
let auth: string;
const clock: FakeClock = fakeClock({ now: Date.parse('2026-12-04T01:00:00.000Z') });
const cleanups: (() => void | Promise<void>)[] = [];

const macFor = (ep: string | undefined) => kmsMacClient({ region, credentials: creds, ...(ep ? { endpoint: ep } : {}) });
const dataKeysAt = (ep: string) => kmsDataKeyClient({ region, credentials: creds, endpoint: ep });

beforeAll(async () => {
  silent = createServer(() => {});
  // 연결만 받고 답하지 않는 서버가 받은 연결 수(KMS 요청 시도 수를 센다, RV-01)
  silent.on('connection', () => {
    silentConnections += 1;
  });
  await new Promise<void>((r) => silent!.listen(0, '127.0.0.1', () => r()));
  silentEndpoint = `http://127.0.0.1:${(silent.address() as { port: number }).port}`;

  motoId = docker(['run', '-d', '--rm', '-p', '127.0.0.1::5000', MOTO_IMAGE]);
  const mapped = docker(['port', motoId, '5000/tcp']).split('\n')[0]!;
  endpoint = `http://127.0.0.1:${mapped.slice(mapped.lastIndexOf(':') + 1)}`;
  kms = new KMSClient({ endpoint, region, credentials: creds });
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      hmacArn = (await kms.send(new CreateKeyCommand({ KeySpec: 'HMAC_256', KeyUsage: 'GENERATE_VERIFY_MAC' }))).KeyMetadata!.Arn!;
      break;
    } catch (e) {
      if (Date.now() > deadline) throw e;
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  vaKeyId = (await kms.send(new CreateKeyCommand({}))).KeyMetadata!.KeyId!;
  otherVaKeyId = (await kms.send(new CreateKeyCommand({}))).KeyMetadata!.KeyId!;

  pgc = await startPostgres();
  await migratePayment(pgc.url);
  admin = createDatabase({ url: pgc.url, profile: 'general', max: 4, applicationName: 'payment-kms-it-admin' });
  hot = createDatabase({ url: pgc.url, profile: 'general', max: 6, applicationName: 'payment-kms-it-hot' });
  batch = createDatabase({ url: pgc.url, profile: 'general', max: 4, applicationName: 'payment-kms-it-batch' });
  runnerDb = createDatabase({ url: pgc.url, profile: 'general', max: 8, applicationName: 'payment-kms-it-runner' });
  await ensureOutboxPartitions(admin, clock, { daysAhead: 10 });
  simKey = `sim_sk_${randomBytes(16).toString('hex')}`;
  auth = `Basic ${Buffer.from(`${simKey}:`).toString('base64')}`;
  app = buildSimulatorApp({ secretKey: simKey, clock: { now: () => clock.now() }, confirmLatency: { kind: 'none' } });
  simUrl = await app.listen({ host: '127.0.0.1', port: 0 });
}, 180_000);

afterAll(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
  await app?.close();
  await Promise.allSettled([admin?.close(), hot?.close(), batch?.close(), runnerDb?.close()]);
  pgc?.stop();
  silent?.closeAllConnections();
  silent?.close();
  if (motoId) docker(['rm', '-f', '-v', motoId]);
});

beforeEach(async () => {
  await admin.pool.query('truncate payment, payment_cancel, payment_event, payment_confirm_job, outbox');
  // 시계가 멈춰 있어 결제사 호출 토큰이 다시 차지 않는다. 시험마다 밀어 채운다
  clock.advance(120_000);
});

interface Harness {
  client: PaymentClient;
  logs: string[];
  metrics(): Promise<string>;
  confirm: PaymentConfirmRunner;
}

/** 실제 승인 실행기·GetPayment 조립(test-int/payment-deposit.int.test.ts의 harness와 같은 꼴). 라벨 키 링과 암호기만 바꿔 끼운다 */
async function harness(o: { cipher: VirtualAccountCipher; refs?: PaymentMethodRefs }): Promise<Harness> {
  const logs: string[] = [];
  const destination = new Writable({
    write: (chunk, _enc, cb) => {
      for (const l of String(chunk).split('\n')) if (l.trim()) logs.push(l);
      cb();
    },
  });
  const logger = createPlatformLogger({ service: 'payment-svc', env: 'ci', version: 'test', clock, level: 'info', destination });
  const metrics = new PlatformMetrics('payment-svc');
  const gateways = new StaticPaymentGateways([new TossPaymentGateway({ baseUrl: simUrl, secretKey: simKey, clientKey: 'sim_ck_test_client' })]);
  const jobs = new DrizzleConfirmJobs({ database: runnerDb, clock });
  const timer = { setInterval: () => 0, clearInterval: () => {} };
  const guards = new PgCallGuards({ gateways, podCount: 1, clock, signals: new PromPgCallGuardSignals(), log: pgCallGuardLog(logger) });
  const depositLog = paymentDepositLog(logger);
  const depositSignals = new PromPaymentDepositSignals().register(metrics.registry);
  const methodRefSignals = new PromPaymentMethodRefSignals().register(metrics.registry);
  const confirm = new PaymentConfirmRunner({
    jobs,
    gateways,
    guards,
    log: paymentConfirmLog(logger),
    signals: new PromPaymentConfirmSignals().register(metrics.registry),
    clock,
    podId: `pod-${newId()}`,
    timer,
    deposit: { cipher: o.cipher, log: depositLog, signals: depositSignals },
    ...(o.refs ? { methodRefs: o.refs } : {}),
    methodRefSignals,
  });
  const store = new DrizzlePaymentStore({ database: hot, batchDatabase: batch });
  const commandSignals = new PromPaymentCommandSignals();
  const accept = new AcceptPaymentCommand({ store, clock, log: paymentCommandLog(logger), signals: commandSignals });
  const batchGet = new BatchGetPaymentStates({ reader: store, signals: commandSignals });
  const getPayment = new GetPaymentDetail({ reader: store, signals: depositSignals, cipher: o.cipher, depositLog, depositSignals, clock });
  const server = await startGrpcServer({ host: '127.0.0.1', port: 0, services: [{ definition: paymentPackage().PaymentService.service, handlers: paymentServiceHandlers({ accept, batchGet, getPayment }, () => {}) }] });
  const client = paymentClient(`127.0.0.1:${server.port}`);
  cleanups.push(async () => {
    client.close();
    await server.close();
  });
  return { client, logs, metrics: () => metrics.registry.metrics(), confirm };
}

/** KMS(moto)에서 라벨 키 pay를 받는 링. 첫 받기를 기다린다 */
async function kmsRing(version: number): Promise<PayRefKeyRing> {
  const { ring, warnings } = PayRefKeyRing.fromEnv({ PEAKET_ENV: 'ci', PEAKET_KMS_ENDPOINT: endpoint, PEAKET_INV_REF_PAY_KMS_KEY: hmacArn, PEAKET_INV_REF_PAY_KEY_VERSION: String(version) }, { macClient: macFor });
  expect(warnings).toEqual([]);
  const s = ring.start({ waitMs: 20_000 });
  cleanups.push(() => s.stop());
  await s.ready;
  return ring;
}

const control = async (method: string, path: string, body?: unknown): Promise<Record<string, unknown>> => {
  const r = await fetch(`${simUrl}${path}`, { method, headers: { authorization: auth, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  return (text === '' ? {} : JSON.parse(text)) as Record<string, unknown>;
};

/** 결제창 인증 → ConfirmPayment → 승인 실행기 한 바퀴 */
async function confirmed(h: Harness, instrument: Record<string, unknown>): Promise<TossFixture> {
  const orderId = newId();
  const amount = 77_000;
  const a = await control('POST', '/sim/authenticate', { orderId, amount, orderName: '공연 티켓', ...instrument });
  const f = tossConfirm({ pg: 'TOSS', orderId, paymentKey: a.paymentKey as string, amount, authenticatedAtMs: clock.now() - 1_000 });
  await unary(h.client, 'ConfirmPayment', f.request);
  await h.confirm.tick();
  await h.confirm.whenIdle();
  return f;
}

/** 가상계좌 입금 대기 하나와 시뮬레이터가 준 계좌번호 */
async function issued(h: Harness): Promise<TossFixture & { accountNumber: string }> {
  const f = await confirmed(h, { method: '가상계좌' });
  const view = await control('GET', `/v1/payments/${f.paymentKey}`);
  const accountNumber = (view.virtualAccount as { accountNumber: string }).accountNumber;
  expect(accountNumber).toMatch(/^[0-9-]{6,}$/);
  return { ...f, accountNumber };
}

type Row = { id: string; status: string; virtual_account_no: string | null; virtual_account_bank: string | null; payment_method_ref: string | null; card_bin: string | null };
const rowOf = async (orderId: string): Promise<Row> =>
  (await admin.pool.query<Row>('select id, status, virtual_account_no, virtual_account_bank, payment_method_ref, card_bin from payment where order_id = $1', [orderId])).rows[0]!;
const eventsOf = async (f: TossFixture): Promise<Record<string, unknown>[]> =>
  (await admin.pool.query<{ payload: Buffer }>('select payload from outbox where msg_key = $1 order by seq', [f.eventId])).rows.map((r) => JSON.parse(r.payload.toString('utf8')) as Record<string, unknown>);

/** 정본 저장 꼴(판 1바이트 ‖ 감싼 키 길이 2바이트 ‖ 감싼 키 ‖ IV 12 ‖ 태그 16 ‖ 암호문)을 나눈다 */
function partsOf(sealed: string) {
  const raw = Buffer.from(sealed, 'base64');
  const len = raw.readUInt16BE(1);
  return { version: raw[0], len, wrapped: raw.subarray(3, 3 + len), iv: raw.subarray(3 + len, 15 + len), tag: raw.subarray(15 + len, 31 + len), body: raw.subarray(31 + len) };
}
const contextOf = (paymentId: string) => ({ paymentId, purpose: VA_PURPOSE });
/** 정본 식: 라벨 키 = GenerateMac(그 키, "PEAKET-inv-ref-v1|pay"), invRef = k + 판 + . + base64url(HMAC-SHA256(라벨 키, 값)) */
async function labelKeyFromKms(): Promise<Buffer> {
  return Buffer.from((await kms.send(new GenerateMacCommand({ KeyId: hmacArn, MacAlgorithm: 'HMAC_SHA_256', Message: Buffer.from('PEAKET-inv-ref-v1|pay', 'utf8') }))).Mac!);
}
const refOf = (labelKey: Buffer, version: number, value: string) => `k${version}.${createHmac('sha256', labelKey).update(value, 'utf8').digest('base64url')}`;
const failureCount = (text: string, op: string, reason: string): number => {
  const line = text.split('\n').find((l) => l.startsWith('payment_virtual_account_field_failures_total{') && l.includes(`op="${op}"`) && l.includes(`reason="${reason}"`));
  return Number(line?.split(' ').at(-1) ?? 0);
};
async function failureOf(p: Promise<unknown>): Promise<Error> {
  const outcome = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(outcome, '거부되어야 한다').toBeInstanceOf(Error);
  return outcome as Error;
}

describe('P-T78 ① 라벨 키 pay를 KMS(moto)에서 받는다', () => {
  test('P-T78 ① [ASVS v5.0.0-13.3.1] moto HMAC_256 키(ARN)의 라벨 키로 만든 값이 GenerateMac으로 직접 계산한 값과 같고 지문이 나온다', async () => {
    const { ring, warnings } = PayRefKeyRing.fromEnv({ PEAKET_ENV: 'ci', PEAKET_KMS_ENDPOINT: endpoint, PEAKET_INV_REF_PAY_KMS_KEY: hmacArn, PEAKET_INV_REF_PAY_KEY_VERSION: '2' }, { macClient: macFor });
    expect(warnings).toEqual([]);
    const seen: string[] = [];
    ring.onFingerprint((version, fingerprint) => seen.push(`${version}:${fingerprint}`));
    const s = ring.start({ waitMs: 20_000 });
    try {
      await s.ready;
      const labelKey = await labelKeyFromKms();
      expect(labelKey).toHaveLength(32);
      expect(ring.ref(CARD_VALUE)).toBe(refOf(labelKey, 2, CARD_VALUE));
      expect(ring.ref(CARD_VALUE)).toMatch(/^k2\.[A-Za-z0-9_-]{43}$/);
      // ADR-0251: 고정 문구의 invRef 앞 8자(키 값이 아니다)
      expect(seen).toEqual([`2:${refOf(labelKey, 2, 'PEAKET-inv-ref-fingerprint-v1').slice(0, 8)}`]);
    } finally {
      s.stop();
    }
  });

  test('P-T78 ① 카드 승인 반영의 승인 사건·원장에 KMS 라벨 키의 paymentMethodRef가 실리고 refMissing 거짓이다 [ASVS v5.0.0-16.2.5]', async () => {
    const ring = await kmsRing(5);
    const h = await harness({ cipher: new KmsVirtualAccountCipher(dataKeysAt(endpoint), vaKeyId), refs: ring });
    const f = await confirmed(h, { card: CARD });
    const labelKey = await labelKeyFromKms();
    const expected = refOf(labelKey, 5, CARD_VALUE);
    expect(await rowOf(f.orderId)).toMatchObject({ status: 'APPROVED', payment_method_ref: expected, card_bin: '433012' });
    const events = await eventsOf(f);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'APPROVED', paymentMethodRef: expected, cardBin: '433012', refMissing: false });
    const text = h.logs.join('\n') + (await h.metrics());
    for (const form of ['hex', 'base64', 'base64url'] as const) expect(text).not.toContain(labelKey.toString(form));
    expect(text).not.toContain(expected);
  });
});

describe('P-T78 ② 라벨 키 pay를 받는 KMS가 답하지 않을 때(RV-01)', () => {
  // docs/api/guidelines.md §8.1 '결제 KMS 키': 라벨 키 GenerateMac도 무응답은 연결 1초·요청 2초 [가정], 두 번까지다.
  // docs/security/secrets-and-keys.md '조사용 가명 키 셋': KMS가 느려도 시작을 막지 않고, 받지 못하면 연결값을 비우고 KMS_ERROR로 센다
  test('P-T78 ② 연결만 받고 답하지 않는 KMS면 첫 받기가 요청 시간 한도(2초 × 2번) 안에 실패로 끝나고, 두 번까지만 부르며, 값이 비고 까닭이 KMS_ERROR다', async () => {
    const { ring, warnings } = PayRefKeyRing.fromEnv({ PEAKET_ENV: 'ci', PEAKET_KMS_ENDPOINT: silentEndpoint, PEAKET_INV_REF_PAY_KMS_KEY: hmacArn, PEAKET_INV_REF_PAY_KEY_VERSION: '3' }, { macClient: macFor });
    expect(warnings).toEqual([]);
    const refreshErrors: string[] = [];
    ring.onRefreshError((reason) => refreshErrors.push(reason));
    const before = silentConnections;
    const started = Date.now();
    // waitMs를 길게 둬서, ready가 풀린 것이 기다림 끝이 아니라 첫 받기의 실패 때문인지 본다
    const s = ring.start({ waitMs: 20_000 });
    try {
      await s.ready;
      const elapsed = Date.now() - started;
      expect(elapsed).toBeLessThan(8_000);
      expect(refreshErrors).toEqual(['KMS_ERROR']);
      const attempts = silentConnections - before;
      expect(attempts).toBeGreaterThanOrEqual(1);
      expect(attempts).toBeLessThanOrEqual(2);
      expect(ring.ref(CARD_VALUE)).toBeUndefined();
      expect(ring.missingReason()).toBe('KMS_ERROR');
    } finally {
      s.stop();
    }
  }, 40_000);
});

describe('P-T78 ④ 가상계좌 번호를 KMS 데이터 키로 봉한다', () => {
  test('P-T78 ④ [ASVS v5.0.0-11.3.1] 입금 대기 원장은 평문이 아니고 판 1 꼴이며, SDK Decrypt(같은 컨텍스트)로 연 데이터 키로 연 값이 계좌번호이고 GetPayment가 싣는다', async () => {
    const h = await harness({ cipher: new KmsVirtualAccountCipher(dataKeysAt(endpoint), vaKeyId) });
    const i = await issued(h);
    const row = await rowOf(i.orderId);
    expect(row.status).toBe('AWAITING_DEPOSIT');
    expect(row.virtual_account_no).not.toBeNull();
    expect(row.virtual_account_no).not.toContain(i.accountNumber);

    const p = partsOf(row.virtual_account_no!);
    expect(p.version).toBe(1);
    expect(p.len).toBeGreaterThan(0);
    expect(p.body.length).toBe(Buffer.byteLength(i.accountNumber));
    const decrypted = await kms.send(new DecryptCommand({ CiphertextBlob: p.wrapped, KeyId: vaKeyId, EncryptionContext: contextOf(row.id) }));
    const dataKey = Buffer.from(decrypted.Plaintext!);
    expect(dataKey).toHaveLength(32);
    const decipher = createDecipheriv('aes-256-gcm', dataKey, p.iv);
    decipher.setAAD(Buffer.from(`{"paymentId":"${row.id}","purpose":"${VA_PURPOSE}"}`, 'utf8'));
    decipher.setAuthTag(p.tag);
    expect(Buffer.concat([decipher.update(p.body), decipher.final()]).toString('utf8')).toBe(i.accountNumber);

    const reply = await unary(h.client, 'GetPayment', { order_id: i.orderId }, 15_000);
    expect(reply).toMatchObject({ order_id: i.orderId, status: 'PAYMENT_STATUS_AWAITING_DEPOSIT' });
    expect((reply.virtual_account as { account_number: string }).account_number).toBe(i.accountNumber);
    const metrics = await h.metrics();
    expect(failureCount(metrics, 'seal', 'ERROR')).toBe(0);
    expect(failureCount(metrics, 'open', 'ERROR')).toBe(0);
    const text = `${h.logs.join('\n')}\n${JSON.stringify(await eventsOf(i))}\n${metrics}`;
    expect(text).not.toContain(i.accountNumber);
    expect(text).not.toContain(dataKey.toString('hex'));
    expect(text).not.toContain(dataKey.toString('base64'));
  });
});

describe('P-T78 ⑤ [ASVS v5.0.0-11.3.3] 옮긴 암호문·다른 키·답하지 않는 KMS', () => {
  test('P-T78 ⑤ [ASVS v5.0.0-11.3.3] 다른 결제 행으로 옮긴 암호문은 KMS가 컨텍스트로 거절하고, GetPayment는 계좌번호 칸만 비우며 open ERROR가 오른다', async () => {
    const cipher = new KmsVirtualAccountCipher(dataKeysAt(endpoint), vaKeyId);
    const h = await harness({ cipher });
    const a = await issued(h);
    const b = await issued(h);
    const rowA = await rowOf(a.orderId);
    const rowB = await rowOf(b.orderId);
    // KMS 쪽 결속: A의 감싼 데이터 키를 B의 컨텍스트로 풀면 KMS가 거절한다(구현이 GenerateDataKey에 컨텍스트를 넘겼다)
    await expect(kms.send(new DecryptCommand({ CiphertextBlob: partsOf(rowA.virtual_account_no!).wrapped, KeyId: vaKeyId, EncryptionContext: contextOf(rowB.id) }))).rejects.toThrow();
    expect((await failureOf(cipher.open(rowB.id, rowA.virtual_account_no!))).name).toBe('VirtualAccountCipherFailure');

    await admin.pool.query('update payment set virtual_account_no = $1 where id = $2', [rowA.virtual_account_no, rowB.id]);
    const reply = await unary(h.client, 'GetPayment', { order_id: b.orderId }, 15_000);
    expect((reply.virtual_account as { account_number: string }).account_number).toBe('');
    expect((reply.virtual_account as { bank: string }).bank).toBe(rowB.virtual_account_bank);
    expect(failureCount(await h.metrics(), 'open', 'ERROR')).toBe(1);
    expect(h.logs.join('\n')).toContain('payment-virtual-account-unopened');
    expect(h.logs.join('\n')).not.toContain(a.accountNumber);
  });

  test('P-T78 ⑤ [ASVS v5.0.0-11.3.3] 다른 KMS 키로는 열지 못한다(키 A로 봉한 값을 키 B 설정으로 연다)', async () => {
    const h = await harness({ cipher: new KmsVirtualAccountCipher(dataKeysAt(endpoint), vaKeyId) });
    const i = await issued(h);
    const row = await rowOf(i.orderId);
    // 흉내 서버도 Decrypt의 키가 암호문의 키와 다르면 거절한다(실제 KMS와 같은 성질인지 먼저 본다)
    await expect(kms.send(new DecryptCommand({ CiphertextBlob: partsOf(row.virtual_account_no!).wrapped, KeyId: otherVaKeyId, EncryptionContext: contextOf(row.id) }))).rejects.toThrow();

    const other = new KmsVirtualAccountCipher(dataKeysAt(endpoint), otherVaKeyId);
    const err = await failureOf(other.open(row.id, row.virtual_account_no!));
    expect(err.name).toBe('VirtualAccountCipherFailure');
    expect(`${err.message}\n${err.stack ?? ''}`).not.toContain(i.accountNumber);
    const viaOther = await harness({ cipher: other });
    const reply = await unary(viaOther.client, 'GetPayment', { order_id: i.orderId }, 15_000);
    expect((reply.virtual_account as { account_number: string }).account_number).toBe('');
    expect(failureCount(await viaOther.metrics(), 'open', 'ERROR')).toBe(1);
    expect(viaOther.logs.join('\n')).not.toContain(i.accountNumber);
  });

  test('P-T78 ⑤ 연결만 받고 답하지 않는 KMS는 요청 시간 한도(2초 × 2번) 안에 봉하기·열기를 끝낸다', async () => {
    const good = new KmsVirtualAccountCipher(dataKeysAt(endpoint), vaKeyId);
    const dead = new KmsVirtualAccountCipher(dataKeysAt(silentEndpoint), vaKeyId);
    const sealed = await good.seal(newId(), '1234567890');

    let started = Date.now();
    const sealErr = await failureOf(dead.seal(newId(), '1234567890'));
    const sealMs = Date.now() - started;
    expect(sealErr.name).toBe('VirtualAccountCipherFailure');
    expect(sealMs).toBeGreaterThanOrEqual(2_000);
    expect(sealMs).toBeLessThan(8_000);

    started = Date.now();
    const openErr = await failureOf(dead.open(newId(), sealed));
    const openMs = Date.now() - started;
    expect(openErr.name).toBe('VirtualAccountCipherFailure');
    expect(openMs).toBeGreaterThanOrEqual(2_000);
    expect(openMs).toBeLessThan(8_000);
  }, 30_000);

  test('P-T78 ⑤ [ASVS v5.0.0-16.5.2] 답하지 않는 KMS면 계좌번호를 저장하지 않고 결제는 입금 대기로 쓰며 seal ERROR와 SEV2 로그가 남는다', async () => {
    const h = await harness({ cipher: new KmsVirtualAccountCipher(dataKeysAt(silentEndpoint), vaKeyId) });
    const i = await issued(h);
    const row = await rowOf(i.orderId);
    expect(row.status).toBe('AWAITING_DEPOSIT');
    expect(row.virtual_account_no).toBeNull();
    expect(row.virtual_account_bank).not.toBeNull();
    const metrics = await h.metrics();
    expect(failureCount(metrics, 'seal', 'ERROR')).toBe(1);
    expect(failureCount(metrics, 'seal', 'NO_KEY')).toBe(0);
    expect(h.logs.join('\n')).toContain('payment-virtual-account-unsaved');
    const text = `${h.logs.join('\n')}\n${JSON.stringify(await eventsOf(i))}`;
    expect(text).not.toContain(i.accountNumber);
    const events = await eventsOf(i);
    expect(events.map((e) => e.type)).toEqual(['AWAITING_DEPOSIT']);
  }, 60_000);
});
