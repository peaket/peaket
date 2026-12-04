// F-03-5-close T20(OPS-410, 계획 docs/review/plans/F-03-5-close.md §4.1·§5 T20): DB 조립의 명령 7이 실제 queue-svc 대기 공지 칸에 승인 문구를 세운다.
// F021-E2E(f021-e2e-control.int.test.ts)가 '명령 7은 params 꼴이 정본에 없어 보내지 않는다'로 남긴 빈칸을 채운다.
// - 저장소: 실제 PostgreSQL 18(ops 마이그레이션, DrizzleCommandStore·템플릿 저장소는 AppModule DB 조립이 만든다)
// - 받는 쪽: 실제 queue-svc(start.ts, 제어 포트)와 실제 Valkey 8.1. 보내기는 실제 gRPC(GrpcControlTransport), 주소는 환경 값(controlTargetsFromEnv)
// - 흐름은 모두 REST다: operator가 템플릿을 만들고 commander가 재인증해 승인 → operator가 명령 7 → 받는 쪽 ack(ACKED)를 고정 대기 없이 기다린다
// 가짜는 둘뿐이다: 관리 계정 확인(FakeIdentity)과 재인증 확인(명령은 test-int/reauth.ts, 템플릿 승인은 아래 대역). 템플릿 검사·고정·바라는 상태는 진짜다.
// 정본 값: 대기 공지 칸 q:{event:E}:notice의 banner(docs/data.md), 명령 칸 bannerCmd(queue-svc 받는 쪽, ADR-0365 결정 2), 되돌림은 {"banner": null}로 칸을 지운다.
// 자리(F021-E2E와 같다): ops-svc 통합 시험이 queue-svc 원본을 상대 경로로 읽는다(의존 선언을 더하지 않는다, devops §4.4). 실행 전에 queue-svc 의존 dist가 있어야 한다
// (pnpm exec turbo run build --filter=@peaket/queue-svc^... --filter=@peaket/ops-svc^...).
// 구현 전 트리(38ede3934)에서는 명령 7 만들기가 422 invalid-command(detail templateId)라 두 시험 모두 실패한다(계획 '실패 확인').
import 'reflect-metadata';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createDatabase, createHotRedis, createService, type Database, fakeClock, type HotRedis, ProblemError, systemClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { controlTargetsFromEnv } from '../src/adapters/control-targets.js';
import { GrpcControlTransport } from '../src/adapters/grpc-control-sender.js';
import { AppModule } from '../src/app.module.js';
import { ControlFanout, DrizzleControlDeliveries } from '../src/modules/commands/index.js';
import type { NoticeTemplateReauth } from '../src/modules/notice-templates/index.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { freePort, until } from '../../queue-svc/test-int/control-client.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { adminAccountsForCommands, reauthFor } from './reauth.js';

type StartFn = (o: { env: Record<string, string | undefined>; logDestination?: Writable }) => Promise<{ close(): Promise<void> }>;
const SERVICES = fileURLToPath(new URL('../../', import.meta.url));
const startOf = async (svc: string): Promise<StartFn> => ((await import(pathToFileURL(join(SERVICES, svc, 'src', 'start.ts')).href)) as { start: StartFn }).start;
const sink = () => new Writable({ write: (_c, _e, cb) => cb() });
const identity = new FakeIdentity();

/** 템플릿 승인 재인증 대역(단위 시험 notice-templates.http.test.ts와 같은 꼴): 토큰 값이 그 계정 ID면 패스키를 거친 재인증이다 */
const templateReauth: NoticeTemplateReauth = {
  async verify(token) {
    if (!token) throw new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });
    return { accountId: token, factors: ['passkey'] };
  },
};

let pgc: PostgresContainer;
let opsDb: Database;
let valkeyStop: () => void;
let redis: HotRedis;
let ops: Awaited<ReturnType<typeof createService>>;
const running: { close(): Promise<void> }[] = [];

beforeAll(async () => {
  const { startValkey } = (await import(pathToFileURL(join(SERVICES, 'queue-svc', 'test-int', 'valkey.ts')).href)) as { startValkey: () => Promise<{ url: string; stop(): void }> };
  const [p, v] = await Promise.all([startPostgres(), startValkey()]);
  pgc = p;
  valkeyStop = v.stop;
  redis = await createHotRedis({ url: v.url });
  await migrateOps(pgc.url);
  opsDb = createDatabase({ url: pgc.url, applicationName: 'ops-svc-f035-lobby-banner' });

  const admission = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const queueControlPort = await freePort();
  running.push(
    await (await startOf('queue-svc'))({
      env: {
        PEAKET_ENV: 'ci',
        PEAKET_POD: 'queue-f035-1',
        HOSTNAME: 'queue-f035-1',
        PEAKET_CONTROL_GRPC_HOST: '127.0.0.1',
        PORT: String(await freePort()),
        PEAKET_MANAGEMENT_PORT: String(await freePort()),
        PEAKET_LOG_PSEUDONYM_KEY: Buffer.alloc(32, 7).toString('base64'),
        PEAKET_LOG_LEVEL: 'fatal',
        PEAKET_QUEUE_REDIS_URL: v.url,
        PEAKET_QUEUE_TOKEN_KEY: `k1:${Buffer.alloc(32, 3).toString('base64')}`,
        PEAKET_ADMISSION_TOKEN_KEY: JSON.stringify({ ...(admission.privateKey.export({ format: 'jwk' }) as Record<string, string>), kid: 'it-f035-q' }),
        PEAKET_ADMISSION_TOKEN_ISSUER: 'https://queue.peaket.example',
        PEAKET_GRPC_PORT: String(await freePort()),
        PEAKET_GRPC_HOST: '127.0.0.1',
        PEAKET_QUEUE_CONTROL_GRPC_PORT: String(queueControlPort),
      },
      logDestination: sink(),
    }),
  );

  const { targets } = controlTargetsFromEnv({ PEAKET_ENV: 'ci', PEAKET_QUEUE_CONTROL_GRPC_ADDRS: `127.0.0.1:${queueControlPort}` });
  const deliveries = new DrizzleControlDeliveries(opsDb);
  const fanout = new ControlFanout({ targets, transport: new GrpcControlTransport(), deliveries, clock: systemClock });
  ops = await createService({
    name: 'ops-svc',
    module: AppModule.register({
      database: opsDb,
      adminAccounts: adminAccountsForCommands,
      noticeTemplates: { reauth: templateReauth },
      commandExtras: { control: { fanout, deliveries } },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: Date.now() }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
}, 300_000);

afterAll(async () => {
  await ops?.close().catch(() => undefined);
  for (const r of running.reverse()) await r.close().catch(() => undefined);
  await opsDb?.close().catch(() => undefined);
  await redis?.close();
  valkeyStop?.();
  pgc?.stop();
});

type Headers = Record<string, string>;
const json = <T = Record<string, unknown>>(r: { payload: string }): T => (r.payload === '' ? ({} as T) : (JSON.parse(r.payload) as T));
const post = (url: string, who: Headers, body: unknown) =>
  ops.http.inject({
    method: 'POST',
    url,
    headers: { ...reauthFor(url, who), ...(url === '/v1/ops/notice-templates' ? { 'idempotency-key': randomUUID() } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
  });
const detail = async (id: string) => {
  const r = await ops.http.inject({ method: 'GET', url: `/v1/ops/commands/${id}`, headers: identity.ops('operator') });
  expect(r.statusCode, r.payload).toBe(200);
  return json<{ state: string; params?: Record<string, unknown>; delivery?: unknown; lastError?: string | null }>(r);
};
async function hash(key: string): Promise<Record<string, string>> {
  const raw = (await redis.command(['HGETALL', key], { key })) as unknown;
  if (Array.isArray(raw)) {
    const o: Record<string, string> = {};
    for (let i = 0; i + 1 < raw.length; i += 2) o[String(raw[i])] = String(raw[i + 1]);
    return o;
  }
  return Object.fromEntries(Object.entries((raw ?? {}) as Record<string, unknown>).map(([k, v]) => [k, String(v)]));
}
const TEXTS = (ko: string) => ({ ko, en: 'Entry is delayed due to heavy traffic', ja: '混雑のため入場が遅れています', zh: '由于访问量大，入场延迟' });

/** operator가 만들고 commander가 재인증해 승인한다(REST) */
async function approvedTemplate(templateId: string, ko: string): Promise<void> {
  const created = await post('/v1/ops/notice-templates', identity.ops('operator'), { templateId, title: `공지 ${templateId}`, texts: TEXTS(ko) });
  expect(created.statusCode, created.payload).toBe(201);
  const commander = identity.ops('commander');
  const approved = await post(`/v1/ops/notice-templates/${templateId}/approvals`, { ...commander, 'x-reauth-token': commander['x-user-id']!, 'if-match': `"${json<{ version: number }>(created).version}"` }, undefined);
  expect(approved.statusCode, approved.payload).toBe(200);
}
/** operator가 명령 7을 내고 ACKED·FAILED 가운데 하나가 될 때까지 기다린다(고정 대기 없음) */
async function sendBanner(eventId: string, templateId: string): Promise<{ id: string; state: string }> {
  const r = await post('/v1/ops/commands', identity.ops('operator'), { type: 'LOBBY_BANNER', reason: '접속이 몰려 대기실 공지를 띄웁니다(실제 연결 시험)', params: { eventId, templateId } });
  expect(r.statusCode, r.payload).toBe(201);
  const id = json<{ commandId: string }>(r).commandId;
  const state = await until(async () => (await detail(id)).state, (s) => s === 'ACKED' || s === 'FAILED', `명령 ${id} 끝`, { timeoutMs: 15_000, intervalMs: 50 });
  return { id, state };
}

describe('F-03-5 T20 DB 조립의 명령 7 → 실제 queue-svc 대기 공지 칸 (OPS-410)', () => {
  test('F-03-5 T20 ① OPS-410 DB 조립의 명령 7이 실제 queue-svc의 대기 공지 칸에 승인 문구를 세운다', async () => {
    const ko = '접속이 몰려 입장이 평소보다 늦어지고 있습니다';
    await approvedTemplate('t20-surge', ko);
    const eventId = randomUUID();
    const sent = await sendBanner(eventId, 't20-surge');
    expect(sent.state, JSON.stringify(await detail(sent.id))).toBe('ACKED');

    const notice = await hash(`q:{event:${eventId}}:notice`);
    expect({ banner: notice.banner, bannerCmd: notice.bannerCmd }).toEqual({ banner: ko, bannerCmd: sent.id });
    const d = await detail(sent.id);
    expect(d.params).toEqual({ eventId, templateId: 't20-surge', banner: ko });
    expect(d.delivery).toEqual({ kind: 'ACK', ackedCount: 1, targetCount: 1, unackedTargets: [] });
  }, 60_000);

  test('F-03-5 T20 ② OPS-410 되돌리면 실제 queue-svc의 공지 칸이 지워지고 줄바꿈 문구도 받는 쪽이 받는다', async () => {
    const ko = '안내 첫 줄';
    await approvedTemplate('t20-revert', ko);
    const eventId = randomUUID();
    const sent = await sendBanner(eventId, 't20-revert');
    expect(sent.state, JSON.stringify(await detail(sent.id))).toBe('ACKED');
    expect((await hash(`q:{event:${eventId}}:notice`)).banner).toBe(ko);

    const reverted = await post(`/v1/ops/commands/${sent.id}/reversions`, identity.ops('operator'), { reason: '공지를 내립니다(실제 연결 시험)' });
    expect(reverted.statusCode, reverted.payload).toBe(200);
    await until(async () => (await detail(sent.id)).state, (s) => s === 'REVERTED', `명령 ${sent.id} 되돌림`, { timeoutMs: 15_000, intervalMs: 50 });
    expect(await hash(`q:{event:${eventId}}:notice`)).not.toHaveProperty('banner');

    // 템플릿에 남은 줄바꿈·탭은 받는 쪽이 받지 않는 제어 문자라, 접수 때 공백 하나로 바꿔 실은 글을 받는 쪽이 받는다
    await approvedTemplate('t20-lines', '첫 줄\n둘째\t줄');
    const other = randomUUID();
    const lines = await sendBanner(other, 't20-lines');
    expect(lines.state, JSON.stringify(await detail(lines.id))).toBe('ACKED');
    expect(await hash(`q:{event:${other}}:notice`)).toMatchObject({ banner: '첫 줄 둘째 줄', bannerCmd: lines.id });
  }, 90_000);
});
