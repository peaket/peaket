// 순수 선착순 시험 값의 시작 거절(ADR-0459 결정 7, docs/features/queue-admission.md §1): admission-ctrl 시작 파일.
// 운영·스테이징·데모(와 PEAKET_ENV가 없는 환경)는 이름이 있기만 해도 Redis에 붙기 전에 시작하지 않는다. 실제 포트를 열거나 Redis에 붙지 않는다.
import { Writable } from 'node:stream';
import { expect, test } from 'vitest';
import { start } from '../src/start.js';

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
      // 그림자(목표만 계산하는 파드)도 거절한다
      await expect(starting({ ...base, PEAKET_ADMISSION_SHADOW: '1', [NAME]: value }), `${env} '${value}' 그림자`).rejects.toThrow(NAME);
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
