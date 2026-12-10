// payment-svc 앱 프로세스(dist/main.js, 운영 시작 명령과 같은 node --import @peaket/platform/telemetry/register)를 자식으로 띄워 실제 PostgreSQL 18에 붙인다(BUILD_ORDER PRF-180).
// 정본: docs/features/payment.md §2 '승인 명령 접수의 첫 구현' 프로세스·지표·연결 풀, src/main.ts 머리 주석(풀 세 이름·종료 차례), docs/security/asvs/payment.md 16.2.5.
// 약속:
// - src/main.ts를 처음 부를 때 tsc로 빌드해 dist/main.js를 띄운다(지난 빌드를 돌리지 않게). @peaket/platform은 패키지 내보내기(dist)를 쓴다(CI는 turbo build 뒤에 이 시험을 돈다).
// - 포트 셋(앱·관리·gRPC)은 시험이 빈 포트를 골라 환경 값으로 준다. 프로세스 하나를 시험들이 나눠 쓰고, SIGTERM 시험이 맨 뒤에 끝낸다.
// - Windows는 child.kill('SIGTERM')이 처리기를 부르지 않고 바로 끝내므로 IPC로 SIGTERM을 낸다(sigterm-bridge.mjs). Linux는 진짜 신호다.
// - 로그는 자식의 표준 출력·오류를 모은 글이다. 결제 키·토큰이 없는지 본다(드라이버 오류 글에 문장 값이 실리는 길을 포함해).
import 'reflect-metadata';
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CreateKeyCommand, GenerateMacCommand, KMSClient } from '@aws-sdk/client-kms';
import * as grpc from '@grpc/grpc-js';
import { buildSimulatorApp } from '@peaket/pg-simulator';
import { createDatabase, type Database, ensureOutboxPartitions, systemClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migratePayment } from '../scripts/migrate.mjs';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { failure, issuedSecrets, ledgerOf, newId, outcomeCount, paymentClient, type PaymentClient, portoneConfirm, tossConfirm, unary, until } from './support.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const SERVICE_DIR = join(HERE, '..');
const CONFIRMS = 'payment_confirm_commands_total';

let pgc: PostgresContainer | undefined;
let admin: Database;

beforeAll(async () => {
  pgc = await startPostgres();
  await migratePayment(pgc.url);
  admin = createDatabase({ url: pgc.url, profile: 'general', max: 3, applicationName: 'payment-process-it-admin' });
  await ensureOutboxPartitions(admin, systemClock);
  await admin.pool.query(`
    create schema test_hooks;
    create table test_hooks.fail_order (order_id uuid primary key);
    create function test_hooks.fail_payment() returns trigger language plpgsql as $f$
    begin
      if exists (select 1 from test_hooks.fail_order f where f.order_id = new.order_id) then
        raise exception 'test-forced-failure';
      end if;
      return new;
    end $f$;
    -- payment INSERT에서 실패시킨다: Drizzle 오류 글에 실리는 값은 실패한 문장의 값이라, 결제 참조·토큰을 넣는 이 문장이어야 새는 길을 볼 수 있다
    create trigger test_fail_payment before insert on public.payment for each row execute function test_hooks.fail_payment();
  `);
}, 180_000);

/** tsc로 dist를 만든다(한 번만). 타입 오류면 그 글로 던진다 */
let built = false;
function build(): void {
  if (built) return;
  try {
    execFileSync(process.execPath, [join(SERVICE_DIR, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.build.json'], { cwd: SERVICE_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    throw new Error(`payment-svc 빌드 실패: ${(e as { stdout?: string }).stdout ?? String(e)}`);
  }
  built = true;
}

interface Ports {
  appPort: number;
  managementPort: number;
  grpcPort: number;
}

interface Running {
  child: ChildProcess;
  /** 표준 출력·오류를 받은 차례대로 이은 글 */
  output: () => string;
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  /** 자식이 알린 실제 포트(PORT=0 등). 시작에 실패해 끝나면 undefined */
  ports: Promise<Ports | undefined>;
}

/** dist/main.js를 운영 시작 명령 그대로 띄운다 */
function spawnMain(env: Record<string, string | undefined>): Running {
  build();
  const { PEAKET_TEST_REPORT: _report, NODE_OPTIONS: _options, ...parent } = process.env;
  const child = spawn(process.execPath, ['--import', '@peaket/platform/telemetry/register', '--import', pathToFileURL(join(HERE, 'sigterm-bridge.mjs')).href, 'dist/main.js'], {
    cwd: SERVICE_DIR,
    env: { ...parent, PEAKET_ENV: 'local', OTEL_SERVICE_NAME: 'payment-svc', OTEL_TRACES_EXPORTER: 'none', ...env },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let text = '';
  child.stdout!.on('data', (d) => (text += String(d)));
  child.stderr!.on('data', (d) => (text += String(d)));
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));
  let resolvePorts!: (p: Ports | undefined) => void;
  const ports = new Promise<Ports | undefined>((resolve) => (resolvePorts = resolve));
  child.on('message', (m) => {
    if (m !== null && typeof m === 'object' && (m as { type?: string }).type === 'peaket-ports') {
      const { appPort, managementPort, grpcPort } = m as Ports & { type: string };
      resolvePorts({ appPort, managementPort, grpcPort });
    }
  });
  void exited.then(() => resolvePorts(undefined));
  return { child, output: () => text, exited, ports };
}

interface Service extends Running {
  appPort: number;
  managementPort: number;
  grpcPort: number;
  client: PaymentClient;
  exitedAt: () => { code: number | null; signal: NodeJS.Signals | null } | undefined;
}

let started: Promise<Service> | undefined;

async function startService(extra: Record<string, string> = {}): Promise<Service> {
  const running = spawnMain({
    PEAKET_DATABASE_URL: pgc!.url,
    PORT: '0',
    PEAKET_MANAGEMENT_PORT: '0',
    PEAKET_GRPC_HOST: '127.0.0.1',
    PEAKET_GRPC_PORT: '0',
    PEAKET_LOG_LEVEL: 'info',
    ...extra,
  });
  let gone: { code: number | null; signal: NodeJS.Signals | null } | undefined;
  void running.exited.then((e) => (gone = e));
  // 포트 0으로 띄우고 자식이 알린 실제 포트를 쓴다(고정·빈 포트 재사용 경합을 없앤다)
  const ports = await Promise.race([running.ports, running.exited.then(() => undefined)]);
  if (!ports) throw new Error(`프로세스가 일찍 끝났다(${JSON.stringify(gone)}): ${running.output().slice(-2000)}`);
  const { appPort, managementPort, grpcPort } = ports;
  const live = async () => {
    if (gone) throw new Error(`프로세스가 일찍 끝났다(${JSON.stringify(gone)}): ${running.output().slice(-2000)}`);
    try {
      return (await fetch(`http://127.0.0.1:${managementPort}/ready`)).status === 200;
    } catch {
      return false;
    }
  };
  await until(live, '준비 프로브 /ready', 60_000, 100);
  const client = paymentClient(`127.0.0.1:${grpcPort}`);
  await new Promise<void>((resolve, reject) => client.waitForReady(new Date(Date.now() + 20_000), (e) => (e ? reject(e) : resolve())));
  await warmHotPool(client);
  return { ...running, appPort, managementPort, grpcPort, client, exitedAt: () => gone };
}

/**
 * 핫패스 풀의 첫 연결을 맺어 둔다. 핫패스 풀은 연결을 100ms만 기다리는데 첫 연결이 그보다 오래 걸리면 첫 ConfirmPayment가 UNAVAILABLE을 받는다(운영의 '풀 대기 초과'와 같은 답이고 시험할 것이 아니다).
 * UNAVAILABLE만 정해진 횟수로 다시 하고, 뒤의 시험은 이미 맺어진 연결로 돈다. 쓰는 주문은 토스라 시뮬레이터 호출을 만들지 않는다.
 */
async function warmHotPool(client: PaymentClient): Promise<void> {
  const f = tossConfirm();
  for (let attempt = 1; ; attempt += 1) {
    try {
      await unary(client, 'ConfirmPayment', f.request);
      return;
    } catch (e) {
      if ((e as { code?: number }).code !== grpc.status.UNAVAILABLE || attempt >= 50) throw e;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

const service = (): Promise<Service> => (started ??= startService({}));
const metricsOf = async (s: Service) => (await fetch(`http://127.0.0.1:${s.managementPort}/metrics`)).text();

afterAll(async () => {
  const s = await started?.catch(() => undefined);
  s?.client.close();
  if (s && !s.exitedAt()) s.child.kill('SIGKILL');
  await Promise.allSettled([admin?.close()]);
  pgc?.stop();
});

/** 우아한 종료를 부른다(머리 주석) */
function sigterm(c: ChildProcess): void {
  if (process.platform === 'win32') c.send('SIGTERM');
  else c.kill('SIGTERM');
}

/** payment 표를 잠근 채 call을 부르고, 그 잠금을 기다리는 서비스 연결의 application_name을 돌려준다(호출이 어느 풀로 나갔는지 본다). 호출의 성패는 보지 않는다 */
async function poolWaitingOnLedger(call: () => Promise<unknown>): Promise<string[]> {
  const locker = await admin.pool.connect();
  let names: string[] = [];
  let pending: Promise<unknown> = Promise.resolve();
  try {
    await locker.query('begin');
    await locker.query('lock table payment in access exclusive mode');
    pending = call().catch(() => undefined);
    await until(
      async () => {
        // 승인 실행기(payment-svc-confirm)는 100ms마다 돌며 같은 잠금을 기다릴 수 있어 뺀다. 이 도우미는 요청 처리의 두 풀만 가린다(BUILD_ORDER PRF-181)
        names = (await admin.pool.query<{ application_name: string }>(`select application_name from pg_stat_activity where application_name like 'payment-svc%' and application_name <> 'payment-svc-confirm' and wait_event_type = 'Lock'`)).rows.map((r) => r.application_name);
        return names.length > 0;
      },
      'payment 표 잠금을 기다리는 연결',
      5_000,
      10,
    );
  } finally {
    await locker.query('rollback').catch(() => {});
    locker.release();
  }
  await pending;
  return names;
}

describe('payment-svc 앱 프로세스', () => {
  test('PRF180_시작하면 /livez·/ready가 200이고 /metrics에 승인 명령·결과 조회 지표 이름이 있다', async () => {
    const s = await service();
    expect((await fetch(`http://127.0.0.1:${s.managementPort}/livez`)).status).toBe(200);
    expect((await fetch(`http://127.0.0.1:${s.managementPort}/ready`)).status).toBe(200);
    const text = await metricsOf(s);
    // 관리 포트 /metrics는 OpenMetrics(docs/observability.md §3)라 Counter 묶음 줄은 `_total`을 뗀 이름이다
    expect(text).toMatch(/^# TYPE payment_confirm_commands counter$/m);
    expect(text).toMatch(/^# TYPE payment_batch_get_requests counter$/m);
  }, 120_000);

  test('P-T17_앱 포트에 웹훅 경로가 열리고, 어댑터가 없으면 포트원 경로는 400·토스 경로는 200이며 지표 no_adapter가 오른다 [ASVS v5.0.0-16.5.3]', async () => {
    const s = await service();
    const post = (route: string) => fetch(`http://127.0.0.1:${s.appPort}/v1/webhooks/${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect((await post('portone')).status).toBe(400);
    expect((await post('toss')).status).toBe(200);
    const text = await metricsOf(s);
    expect(text).toContain('payment_webhook_received_total{pg="PORTONE",outcome="no_adapter"} 1');
    expect(text).toContain('payment_webhook_received_total{pg="TOSS",outcome="no_adapter"} 1');
  }, 120_000);

  test('P-T53_프로세스의 gRPC 포트로 ConfirmPayment를 받아 원장을 쓰고 지표 accepted가 오르며, 다시 보내면 replayed다 [ASVS v5.0.0-2.3.3]', async () => {
    const s = await service();
    const before = await metricsOf(s);
    const f = tossConfirm();
    const reply = await unary(s.client, 'ConfirmPayment', f.request);
    const { payments, events, jobs } = await ledgerOf(admin, f.orderId);
    expect([payments.length, events.length, jobs.length]).toEqual([1, 1, 1]);
    expect(reply).toMatchObject({ result: 'CONFIRM_RESULT_IN_PROGRESS', payment_id: payments[0]!.id });
    await expect(unary(s.client, 'ConfirmPayment', f.request)).resolves.toEqual(reply);

    const after = await metricsOf(s);
    expect(outcomeCount(after, CONFIRMS, 'accepted') - outcomeCount(before, CONFIRMS, 'accepted')).toBe(1);
    expect(outcomeCount(after, CONFIRMS, 'replayed') - outcomeCount(before, CONFIRMS, 'replayed')).toBe(1);
  }, 60_000);

  test('P-T54_PRF181_프로세스의 gRPC 포트로 BatchGetPayments를 답하고, 세 풀이 정해진 이름(payment-svc·payment-svc-batch·payment-svc-confirm)으로 붙어 있다', async () => {
    const s = await service();
    const f = tossConfirm();
    await unary(s.client, 'ConfirmPayment', f.request);
    const got = await unary(s.client, 'BatchGetPayments', { order_ids: [f.orderId] });
    expect(got.payments).toEqual([expect.objectContaining({ order_id: f.orderId, status: 'PAYMENT_STATUS_ACCEPTED' })]);

    const names = (await admin.pool.query<{ application_name: string }>(`select distinct application_name from pg_stat_activity where application_name like 'payment-svc%' order by 1`)).rows.map((r) => r.application_name);
    expect(names).toEqual(['payment-svc', 'payment-svc-batch', 'payment-svc-confirm']);
  }, 60_000);

  test('P-T53_P-T54_승인 명령 쓰기는 핫패스 풀(payment-svc), 결과 조회는 일반 풀(payment-svc-batch)의 연결로 나간다(main.ts가 둘을 맞바꾸면 실패한다)', async () => {
    const s = await service();
    const f = tossConfirm();
    expect(await poolWaitingOnLedger(() => unary(s.client, 'ConfirmPayment', f.request))).toEqual(['payment-svc']);
    expect(await poolWaitingOnLedger(() => unary(s.client, 'BatchGetPayments', { order_ids: [f.orderId] }))).toEqual(['payment-svc-batch']);
  }, 60_000);

  test('P-T53_다른 금액으로 다시 부르면 SEV2 로그 한 줄(kind payment-confirm-mismatch)이 프로세스 표준 출력에 나가고 주문 ID만 싣는다 [ASVS v5.0.0-16.2.5]', async () => {
    const s = await service();
    const f = tossConfirm();
    await unary(s.client, 'ConfirmPayment', f.request);
    const err = await failure(unary(s.client, 'ConfirmPayment', { ...f.request, amount: { krw: f.amount + 1 } }));
    expect(err.code).toBe(grpc.status.FAILED_PRECONDITION);

    const lines = () => s.output().split('\n').filter((l) => l.includes('payment-confirm-mismatch') && l.includes(f.orderId));
    await until(() => lines().length >= 1, '불일치 로그 줄', 5_000, 50);
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).not.toContain(f.paymentKey);
  }, 60_000);

  test('P-T53_쓰기가 드라이버 오류로 실패해 INTERNAL로 답해도 프로세스 로그와 오류 글에 포트원 토큰·결제 키가 없다(오류 글에 문장 값이 실리는 길) [ASVS v5.0.0-16.2.5]', async () => {
    const s = await service();
    const f = portoneConfirm();
    await admin.pool.query('insert into test_hooks.fail_order (order_id) values ($1)', [f.orderId]);
    const mark = s.output().length;

    const err = await failure(unary(s.client, 'ConfirmPayment', f.request));

    expect(err.code).toBe(grpc.status.INTERNAL);
    expect(err.details).not.toContain('test-forced-failure');
    expect(err.details).not.toContain(f.paymentToken);
    // 서비스가 이유를 서버 쪽 기록에 남겼다(주문 ID는 값 칸으로 남아도 된다. 토큰·참조는 안 된다)
    await until(() => s.output().slice(mark).includes('test-forced-failure') || s.output().slice(mark).includes('ConfirmPayment'), '내부 오류 로그 줄', 5_000, 50);
    const logged = s.output().slice(mark);
    expect(logged).not.toContain(f.paymentToken);
    expect(logged).not.toContain(f.paymentId);
    expect((await ledgerOf(admin, f.orderId)).payments).toEqual([]);
  }, 60_000);

  test('PRF180_설정이 틀리면 뜨지 않고 빠진 이름을 알린다(PEAKET_DATABASE_URL 없음, PEAKET_GRPC_PORT 틀림)', async () => {
    const noUrl = spawnMain({ PEAKET_DATABASE_URL: undefined, PORT: '0', PEAKET_MANAGEMENT_PORT: '0' });
    const a = await noUrl.exited;
    expect(a.code).not.toBe(0);
    expect(noUrl.output()).toContain('PEAKET_DATABASE_URL');

    const badPort = spawnMain({ PEAKET_DATABASE_URL: pgc!.url, PEAKET_GRPC_PORT: '70000', PORT: '0', PEAKET_MANAGEMENT_PORT: '0' });
    const b = await badPort.exited;
    expect(b.code).not.toBe(0);
    expect(badPort.output()).toContain('PEAKET_GRPC_PORT');
  }, 60_000);

  test('PRF180_프로세스 로그 전체에 결제 키·토큰이 없다(앞 시험들이 보낸 모든 값) [ASVS v5.0.0-16.2.5]', async () => {
    const s = await service();
    const text = s.output();
    expect(issuedSecrets.length).toBeGreaterThan(0);
    for (const v of issuedSecrets) expect(text).not.toContain(v);
  });

  test('PRF180_SIGTERM이면 gRPC·관리 포트를 닫고 DB 풀 둘을 닫은 뒤 코드 0으로 스스로 끝난다', async () => {
    const s = await service();
    sigterm(s.child);

    const result = await Promise.race([s.exited, new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), 20_000))]);
    expect(result, s.output().slice(-2000)).toEqual({ code: 0, signal: null });

    await expect(fetch(`http://127.0.0.1:${s.managementPort}/livez`)).rejects.toThrow();
    const err = await failure(unary(s.client, 'BatchGetPayments', { order_ids: [] }, 1_000));
    expect([grpc.status.UNAVAILABLE, grpc.status.DEADLINE_EXCEEDED]).toContain(err.code);
    await until(
      async () => Number((await admin.pool.query<{ n: string }>(`select count(*) as n from pg_stat_activity where application_name like 'payment-svc%'`)).rows[0]!.n) === 0,
      'DB 연결 닫힘',
      10_000,
    );
  }, 60_000);
});

describe('P-T78 결제 KMS 키의 시작 파일 조립', () => {
  // KMS 흉내 서버 moto 5.2.5(ADR-0239, 선례 services/admission-ctrl/test-int/kms-seed.int.test.ts). 이 시험만 쓰므로 시험 안에서 띄우고 지운다
  const MOTO_IMAGE = 'motoserver/moto:5.2.5';
  const docker = (args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300_000 }).trim();

  test('P-T78 ① [ASVS v5.0.0-13.3.1] PEAKET_ENV=ci·moto 끝점·두 KMS 키로 시작 파일을 띄우면 시작 로그에 pay 지문이 나오고 /metrics에 inv_ref_key_info가 있으며 키 경고가 없다', async () => {
    const motoId = docker(['run', '-d', '--rm', '-p', '127.0.0.1::5000', MOTO_IMAGE]);
    let s: Service | undefined;
    try {
      const mapped = docker(['port', motoId, '5000/tcp']).split('\n')[0]!;
      const endpoint = `http://127.0.0.1:${mapped.slice(mapped.lastIndexOf(':') + 1)}`;
      const kms = new KMSClient({ endpoint, region: 'ap-northeast-2', credentials: { accessKeyId: 'test', secretAccessKey: 'test' } });
      let hmacArn = '';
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
      const vaKeyId = (await kms.send(new CreateKeyCommand({}))).KeyMetadata!.KeyId!;
      // 정본 식으로 따로 계산한 라벨 키와 지문(secrets-and-keys '조사용 가명 키 셋', ADR-0251: 고정 문구의 invRef 앞 8자)
      const labelKey = Buffer.from((await kms.send(new GenerateMacCommand({ KeyId: hmacArn, MacAlgorithm: 'HMAC_SHA_256', Message: Buffer.from('PEAKET-inv-ref-v1|pay', 'utf8') }))).Mac!);
      const fingerprint = `k4.${createHmac('sha256', labelKey).update('PEAKET-inv-ref-fingerprint-v1', 'utf8').digest('base64url')}`.slice(0, 8);

      s = await startService({
        PEAKET_ENV: 'ci',
        PEAKET_KMS_ENDPOINT: endpoint,
        AWS_REGION: 'ap-northeast-2',
        AWS_ACCESS_KEY_ID: 'test',
        AWS_SECRET_ACCESS_KEY: 'test',
        PEAKET_INV_REF_PAY_KMS_KEY: hmacArn,
        PEAKET_INV_REF_PAY_KEY_VERSION: '4',
        PEAKET_PAYMENT_VA_FIELD_KMS_KEY: vaKeyId,
      });
      const running = s;
      const infoLine = (text: string) =>
        text.split('\n').find((l) => l.startsWith('inv_ref_key_info{') && l.includes('service="payment-svc"') && l.includes('label="pay"') && l.includes('version="4"') && l.includes(`fingerprint="${fingerprint}"`));
      await until(async () => infoLine(await metricsOf(running)) !== undefined, 'inv_ref_key_info의 pay 지문', 15_000, 100);
      expect(infoLine(await metricsOf(running))).toMatch(/ 1$/);
      await until(() => running.output().includes(fingerprint), '시작 로그의 pay 지문', 5_000, 50);

      const metrics = await metricsOf(running);
      for (const reason of ['NO_KEY', 'KMS_ERROR', 'THROTTLED', 'CARD_SHAPE']) {
        const line = metrics.split('\n').find((l) => l.startsWith('inv_ref_missing_total{') && l.includes('label="pay"') && l.includes(`reason="${reason}"`));
        expect(line, reason).toMatch(/ 0$/);
      }
      const output = running.output();
      const keyWarnings = output.split('\n').filter((l) => l.includes('"level":"warn"') && /PEAKET_INV_REF_PAY|PEAKET_PAYMENT_VA_FIELD|payment-method-ref-key|KMS/.test(l));
      expect(keyWarnings).toEqual([]);
      for (const form of ['hex', 'base64', 'base64url'] as const) {
        expect(output).not.toContain(labelKey.toString(form));
        expect(metrics).not.toContain(labelKey.toString(form));
      }
    } finally {
      s?.client.close();
      if (s && !s.exitedAt()) s.child.kill('SIGKILL');
      docker(['rm', '-f', '-v', motoId]);
    }
  }, 180_000);
});

describe('프로세스 강제 종료 복구', () => {
  test('P-T24_결제사 호출 중인 프로세스를 SIGKILL로 끝내면 새 프로세스가 잔해를 UNKNOWN으로 쓰고 단독 조회로 승인 1건에 이르며 승인 호출은 더 나가지 않는다 [ASVS v5.0.0-16.5.2] [ASVS v5.0.0-16.5.3] [ASVS v5.0.0-2.3.4]', async () => {
    const secretKey = `sim_sk_${randomBytes(16).toString('hex')}`;
    const simulator = buildSimulatorApp({ secretKey, confirmLatency: { kind: 'none' } });
    let confirmCalls = 0;
    simulator.addHook('onRequest', async (req) => {
      if (req.method === 'POST' && req.url === '/v1/payments/confirm') confirmCalls += 1;
    });
    const url = await simulator.listen({ host: '127.0.0.1', port: 0 });
    const auth = `Basic ${Buffer.from(`${secretKey}:`).toString('base64')}`;
    const control = (method: string, path: string, body?: unknown) =>
      fetch(`${url}${path}`, { method, headers: { authorization: auth, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const env = { PEAKET_PG_SIM_URL: url, PEAKET_PG_SIM_SECRET_KEY: secretKey, PEAKET_PG_SIM_CLIENT_KEY: 'sim_ck_test_client' };

    let victim: Service | undefined;
    let survivor: Service | undefined;
    try {
      const orderId = newId();
      const amount = 39_000;
      const paymentKey = ((await (await control('POST', '/sim/authenticate', { orderId, amount, orderName: '공연 티켓' })).json()) as { paymentKey: string }).paymentKey;
      // 승인 응답을 5초 늦춰 프로세스가 호출 중일 때 끝낸다(시뮬레이터는 끊겨도 승인까지 간다: 요청이 결제사에 닿은 뒤 답을 잃은 경우다)
      expect((await control('POST', '/sim/faults', { op: 'confirm', times: 1, orderId, kind: 'delay', ms: 5_000 })).status).toBe(204);
      const f = tossConfirm({ pg: 'SIMULATOR', orderId, paymentKey, amount, authenticatedAtMs: Date.now() - 1_000 });

      victim = await startService(env);
      await unary(victim.client, 'ConfirmPayment', f.request);
      await until(
        async () => confirmCalls === 1 && (await ledgerOf(admin, orderId)).events.some((e) => e.type === 'CONFIRM_SENT'),
        'CONFIRM_SENT 커밋과 시뮬레이터 승인 호출',
        30_000,
        20,
      );

      victim.client.close();
      victim.child.kill('SIGKILL');
      const gone = await victim.exited;
      expect(gone.code === 0).toBe(false);

      const crashed = await ledgerOf(admin, orderId);
      expect(crashed.payments[0]).toMatchObject({ status: 'ACCEPTED' });
      expect(crashed.jobs).toHaveLength(1);
      expect(crashed.jobs[0]!.lease_owner).not.toBeNull();

      // 임대(75초 [가정])를 기다리지 않고 지난 것으로 맞춘다. 프로세스 쪽 값이 아니라 DB 칸만 건드린다
      await admin.pool.query(`update payment_confirm_job set lease_until = now() - interval '1 second' where payment_id = $1`, [crashed.payments[0]!.id]);

      survivor = await startService(env);
      await until(
        async () => (await ledgerOf(admin, orderId)).payments[0]!.status === 'APPROVED',
        '새 프로세스가 단독 조회로 승인을 쓴다',
        60_000,
        200,
      );

      const { payments, events, jobs } = await ledgerOf(admin, orderId);
      expect(payments[0]!.approved_at).not.toBeNull();
      expect(jobs).toEqual([]);
      expect(events.map((e) => [e.type, e.exported])).toEqual([
        ['ACCEPTED', false],
        ['CONFIRM_SENT', false],
        ['UNKNOWN', true],
        ['APPROVED', true],
        ['RESOLVED', true],
      ]);
      expect(confirmCalls).toBe(1);
      const charges = (await (await control('GET', '/sim/ledger')).text())
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as { order_ref: string })
        .filter((r) => r.order_ref === orderId);
      expect(charges).toHaveLength(1);
      const metrics = await metricsOf(survivor);
      expect(metrics).toMatch(/^payment_confirm_total\{pg="SIMULATOR",outcome="restart".*\} 1/m);
      expect(metrics).toMatch(/^payment_unknown_query_total\{pg="SIMULATOR",outcome="approved".*\} 1/m);
      expect(survivor.output()).not.toContain(paymentKey);
    } finally {
      victim?.client.close();
      if (victim && !victim.exitedAt()) victim.child.kill('SIGKILL');
      survivor?.client.close();
      if (survivor && !survivor.exitedAt()) survivor.child.kill('SIGKILL');
      await simulator.close();
    }
  }, 180_000);
});
