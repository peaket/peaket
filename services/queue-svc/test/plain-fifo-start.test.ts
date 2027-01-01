// 순수 선착순 시험 값의 시작 거절과 조립(ADR-0459 결정 6·7, docs/features/queue-admission.md §1): queue-svc 시작 파일.
// 운영·스테이징·데모(와 PEAKET_ENV가 없는 환경)는 이름이 있기만 해도 Redis에 붙기 전에 시작하지 않는다. 실제 포트를 열거나 Redis에 붙지 않는다.
import 'reflect-metadata';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import { createService, fakeClock, type HotRedis } from '@peaket/platform';
import { expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ADMISSION_SCHEDULES } from '../src/modules/admission/application/confirm-admission.js';
import { Es256AdmissionTokens } from '../src/modules/admission/adapters/es256-admission-tokens.js';
import { EVENT_SCHEDULES, type EventSchedules } from '../src/modules/entry/domain/ports.js';
import { STATE_SCHEDULES } from '../src/modules/state/domain/ports.js';
import { VERIFICATION_SCHEDULES } from '../src/modules/verification/domain/ports.js';
import { start } from '../src/start.js';
import { recordingRisk, tokens } from './support.js';

const NAME = 'PEAKET_TEST_PLAIN_FIFO';
const quiet = () => new Writable({ write: (_c, _e, cb) => cb() });
const starting = (env: Record<string, string>) => start({ env, logDestination: quiet() });
/** 닫힌 포트. 거절이 Redis 연결보다 먼저라 붙지 않는다 */
const REDIS = { PEAKET_QUEUE_REDIS_URL: 'redis://127.0.0.1:1' };

test('MSR-040 ⑭ 운영·스테이징·데모는 시험 값이 있으면 시작하지 않는다', async () => {
  for (const env of ['prod', 'staging', 'demo', 'LOCAL', undefined]) {
    const base: Record<string, string> = env === undefined ? {} : { PEAKET_ENV: env };
    for (const value of ['1', '0', '']) {
      // Redis 주소가 없어도 같은 글이다(시험 값을 가장 먼저 본다)
      await expect(starting({ ...base, [NAME]: value }), `${env} '${value}'`).rejects.toThrow(NAME);
      await expect(starting({ ...base, ...REDIS, [NAME]: value }), `${env} '${value}' Redis 있음`).rejects.toThrow(NAME);
    }
  }
});

test('MSR-040 ⑭ 시험 값이 없거나 local·ci에서 1이면 시험 값 때문에 막지 않는다', async () => {
  // 다음 검사(Redis 주소 없음)에서 멈춘다
  await expect(starting({ PEAKET_ENV: 'prod' })).rejects.toThrow('PEAKET_QUEUE_REDIS_URL');
  for (const env of ['local', 'ci']) {
    await expect(starting({ PEAKET_ENV: env, [NAME]: '1' }), env).rejects.toThrow('PEAKET_QUEUE_REDIS_URL');
    await expect(starting({ PEAKET_ENV: env, [NAME]: '0' }), `${env} 0`).rejects.toThrow(NAME);
  }
});

const CFG = ['opensAtMs', '1794000000000', 'startsAtMs', '1794700000000', 'lobbyShuffle', '0', 'openBatch', '0', 'rev', '1'];
/** 일정을 읽는 네 컨텍스트의 포트 */
const PORTS = { entry: EVENT_SCHEDULES, admission: ADMISSION_SCHEDULES, state: STATE_SCHEDULES, verification: VERIFICATION_SCHEDULES };

async function schedulesOf(plainFifo: boolean | undefined): Promise<Record<string, unknown>> {
  const redis: HotRedis = { command: async () => null, evalScript: async () => CFG, sendCommand: async () => null, close: async () => {} };
  const jwk = { ...generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' }), kid: 'test' };
  const svc = await createService({
    name: 'queue-svc',
    // 실제 조립(redis)이다. 시험 값은 앱 모듈이 받아 네 컨텍스트 모듈에 넘긴다
    module: AppModule.register({
      redis,
      tokens,
      risk: recordingRisk(),
      state: { autoTick: false },
      admission: { signer: new Es256AdmissionTokens({ jwk, issuer: 'https://queue.test.invalid' }) },
      ...(plainFifo === undefined ? {} : { plainFifo }),
    }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: 1_794_000_000_000 }),
    logDestination: quiet(),
  });
  try {
    const out: Record<string, unknown> = {};
    for (const [name, token] of Object.entries(PORTS)) out[name] = await (svc.app.get(token, { strict: false }) as EventSchedules).get('evt-plain');
    return out;
  } finally {
    await svc.close();
  }
}

test('MSR-040 ⑭ 일정을 읽는 모든 자리가 시험 값을 받는다', async () => {
  const plain = { opensAtMs: 1_794_000_000_000, startsAtMs: 1_794_700_000_000, lobbyShuffle: false, openBatch: false, eligibility: { kind: 'NONE' } };
  expect(await schedulesOf(true)).toEqual({ entry: plain, admission: plain, state: plain, verification: plain });
  const none = { entry: null, admission: null, state: null, verification: null };
  expect(await schedulesOf(false)).toEqual(none);
  expect(await schedulesOf(undefined)).toEqual(none);
});

test('MSR-040 ⑭ 시작 파일에서 일정을 읽는 자리에도 시험 값 없이 만든 것이 없다', () => {
  // 시작 파일 안의 다섯(진입 기록 정리·로비 번호 세기·커밋 일꾼·판매 상태·차례 임박 알림)은 모듈 밖이라 실제로 도는 것은 통합 시험(admission-ctrl test-int/plain-fifo.int.test.ts)이 본다.
  // 일꾼 셋은 일정이 null이면 조용히 넘어가 통합 시험도 놓칠 수 있다. 그래서 다섯 자리를 모두 찾아 저마다 시험 값을 받는지 글로 본다
  const src = readFileSync(new URL('../src/start.ts', import.meta.url), 'utf8');
  const args = [...src.matchAll(/new RedisEventSchedules\(([^()]*)\)/g)].map((m) => m[1]!);
  expect(args).toHaveLength(5);
  // 괄호가 든 인자는 위에서 잡히지 않는다. 그런 자리가 생기면 개수가 어긋난다
  expect(src.split('new RedisEventSchedules(')).toHaveLength(args.length + 1);
  for (const a of args) expect(a).toMatch(/^\s*redis\s*,\s*systemClock\s*,\s*\{\s*plainFifo\s*(?::\s*plainFifo\s*)?,?\s*\}\s*,?\s*$/);
});
