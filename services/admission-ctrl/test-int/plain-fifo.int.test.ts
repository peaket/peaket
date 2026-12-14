// 순수 선착순(로비 셔플도 묶음도 끔) 기준선을 두 서비스의 시작 파일로 실제로 돌린다(ADR-0459 결정 6, docs/features/queue-admission.md §1·§11 Q-T23).
// 시험 값을 켜면 도착 순서로 번호를 받고 리더가 전진하며 상태 파일이 나온다. 끄면 없는 회차다(진입 404, 전진 없음).
// Kafka를 띄우지 않으므로 판매 상태 소비자(queue-svc start.ts의 셋째 자리)는 돌지 않는다. 그 자리는 queue-svc test/plain-fifo-start.test.ts가 글로 본다.
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { createHotRedis, type HotRedis, systemClock } from '@peaket/platform';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import { keys } from '../src/modules/leader/adapters/redis-leader-store.js';
import { start as startAdmission } from '../src/start.js';
import { start as startQueue } from '../../queue-svc/src/start.js';
import { controlPortOutsideEphemeralRange, until } from '../../queue-svc/test-int/control-client.js';
import { preverifyToken, tokens } from '../../queue-svc/test/support.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

const NAME = 'PEAKET_TEST_PLAIN_FIFO';
const RANDOMNESS = Buffer.alloc(32, 5).toString('base64');
const DAY = 24 * 3600_000;

let valkey: ValkeyContainer;
let redis: HotRedis;
let resultDir: string;
const running: { close(): Promise<void> }[] = [];

beforeAll(async () => {
  valkey = await startValkey();
  redis = await createHotRedis({ url: valkey.url });
  resultDir = await mkdtemp(join(tmpdir(), 'peaket-plain-'));
}, 180_000);
afterEach(async () => {
  while (running.length > 0) await running.pop()!.close();
});
afterAll(async () => {
  await redis?.close();
  valkey?.stop();
  if (resultDir) await rm(resultDir, { recursive: true, force: true });
});

const cmd = (key: string, args: string[]) => redis.command(args, { key, deadlineMs: 30_000 });

/** 두 서비스를 같은 시험 값으로 띄운다. 오류 로그와 경고를 모은다 */
async function stage(plainFifo: boolean) {
  const logs: { service: string; level: string; text: string }[] = [];
  const sink = (service: string) =>
    new Writable({
      write: (chunk, _enc, cb) => {
        for (const text of String(chunk).split('\n').filter((l) => l.startsWith('{'))) logs.push({ service, level: String((JSON.parse(text) as { level?: unknown }).level), text });
        cb();
      },
    });
  const common = {
    PEAKET_ENV: 'ci',
    PEAKET_QUEUE_REDIS_URL: valkey.url,
    PEAKET_BATCH_RESULT_DIR: resultDir,
    PEAKET_TEST_BATCH_RANDOMNESS: RANDOMNESS,
    PEAKET_LOG_PSEUDONYM_KEY: Buffer.alloc(32, 7).toString('base64'),
    PEAKET_LOG_LEVEL: 'warn',
    PEAKET_MANAGEMENT_PORT: '0',
    ...(plainFifo ? { [NAME]: '1' } : {}),
  };
  const appPort = await controlPortOutsideEphemeralRange();
  const jwk = { ...generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' }), kid: 'plain' };
  running.push(
    await startQueue({
      env: {
        ...common,
        PEAKET_POD: 'queue-plain',
        PORT: String(appPort),
        PEAKET_QUEUE_TOKEN_KEY: `k1:${Buffer.alloc(32, 3).toString('base64')}`,
        PEAKET_ADMISSION_TOKEN_KEY: JSON.stringify(jwk),
        PEAKET_ADMISSION_TOKEN_ISSUER: 'https://queue.test.invalid',
        PEAKET_GRPC_HOST: '127.0.0.1',
        PEAKET_GRPC_PORT: String(await controlPortOutsideEphemeralRange()),
      },
      logDestination: sink('queue-svc'),
    }),
  );
  running.push(await startAdmission({ env: { ...common, PEAKET_POD: 'admission-plain', PORT: '0' }, logDestination: sink('admission-ctrl') }));
  return { base: `http://127.0.0.1:${appPort}`, logs };
}

/** 측정 도구처럼 대기열 Redis의 일정 사본에 바로 쓴다(공연 등록 API는 둘 다 끈 조합을 422로 거절한다) */
async function open(flags: { lobbyShuffle: '0' | '1'; openBatch: '0' | '1' }): Promise<string> {
  const e = `ev-plain-${randomUUID()}`;
  const now = Date.now();
  await cmd(keys.cfg(e), ['HSET', keys.cfg(e), 'opensAtMs', String(now - 5_000), 'startsAtMs', String(now + 3 * DAY), 'lobbyShuffle', flags.lobbyShuffle, 'openBatch', flags.openBatch, 'rev', '1']);
  await cmd(keys.events(), ['ZADD', keys.events(), String(now + 3 * DAY), e]);
  return e;
}
const enter = (base: string, e: string) => {
  const account = randomUUID();
  const device = Buffer.from(randomUUID().replaceAll('-', ''), 'hex').toString('base64url');
  return fetch(`${base}/v1/queues/${e}/entries`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-user-id': account, 'x-session-id': `s-${account}`, 'x-user-aud': 'fan', 'x-user-scope': 'ticket:buy', 'x-user-pid': `pid-${account}` },
    body: JSON.stringify({ preverifyToken: preverifyToken(systemClock, e, { a: account, d: device }), deviceId: device, entryRequestId: randomUUID() }),
  });
};
const servingOf = async (e: string): Promise<number> => Number((await cmd(keys.serving(e), ['GET', keys.serving(e)])) ?? 0);

test('Q-T23 시험 값을 켜면 둘 다 끈 회차가 도착 순서로 번호를 받고 리더가 전진한다', async () => {
  const { base, logs } = await stage(true);
  const e = await open({ lobbyShuffle: '0', openBatch: '0' });
  const numbers: number[] = [];
  for (let i = 0; i < 20; i++) {
    const r = await enter(base, e);
    expect(r.status, `${i + 1}번째 진입`).toBe(201);
    numbers.push(tokens.readTicket(((await r.json()) as { queueTicket: string }).queueTicket)!.s);
  }
  expect(numbers).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  const serving = await until(() => servingOf(e), (n) => n > 0, 'serving 전진', { timeoutMs: 60_000 });
  expect(serving).toBeLessThanOrEqual(20);
  // 상태 파일을 만드는 쪽도 같은 회차를 읽는다(하나라도 빠지면 진입은 되는데 상태 파일은 404다)
  expect(await until(async () => (await fetch(`${base}/v1/queues/${e}/segment-states/0.json`)).status, (s) => s === 200, '상태 파일', { timeoutMs: 60_000 })).toBe(200);
  // 묶음도 로비도 없다: 닫힘 표시가 생기지 않는다
  expect(await cmd(keys.batchDone(e), ['HMGET', keys.batchDone(e), '1', 'lobby'])).toEqual([null, null]);
  // 리더의 Redis 호출 하나가 마감(0.1초)을 넘기면 제품은 정상으로 다시 하면서 한 줄을 남긴다. 바쁜 실행기에서 나는 그 줄만 빼고 본다
  const late = /Redis 호출이 마감 \d+ms를 넘겼다/;
  expect(logs.filter((l) => (l.level === 'error' || l.level === 'fatal') && !late.test(l.text))).toEqual([]);
  for (const service of ['queue-svc', 'admission-ctrl']) {
    expect(logs.filter((l) => l.service === service && l.text.includes('순수 선착순 시험 값이 켜져 있다')), `${service} 경고`).toHaveLength(1);
  }
}, 180_000);

test('Q-T23 시험 값을 끄면 둘 다 끈 회차는 없는 회차이고 전진하지 않는다', async () => {
  const { base, logs } = await stage(false);
  const plain = await open({ lobbyShuffle: '0', openBatch: '0' });
  const normal = await open({ lobbyShuffle: '0', openBatch: '1' });
  // 옛 실행이 남긴 번호가 있어도 리더가 부르지 않는다
  await cmd(keys.seq(plain), ['SET', keys.seq(plain), '10']);
  const r = await enter(base, plain);
  expect(r.status).toBe(404);
  expect(((await r.json()) as { type: string }).type).toMatch(/queue-not-found$/);
  // 리더는 한 주기에 목록의 모든 회차를 본다. 정상 회차의 세대를 올리고 묶음까지 닫았으면 그 주기들에 이 회차도 보았다
  await until(async () => cmd(keys.batchDone(normal), ['HGET', keys.batchDone(normal), '1']), (v) => v !== null, '정상 회차의 묶음 닫기', { timeoutMs: 60_000 });
  expect(await servingOf(plain)).toBe(0);
  expect(Number(await cmd(keys.leader(plain), ['EXISTS', keys.leader(plain)])), '리더가 이 회차에 세대를 쓰지 않는다').toBe(0);
  expect((await fetch(`${base}/v1/queues/${plain}/segment-states/0.json`)).status).toBe(404);
  expect(logs.filter((l) => l.text.includes('순수 선착순 시험 값이 켜져 있다'))).toEqual([]);
}, 180_000);
