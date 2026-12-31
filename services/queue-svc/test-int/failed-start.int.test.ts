// 업무 gRPC 포트나 제어 gRPC 포트를 다른 프로세스가 쥐고 있으면 queue-svc가 연 것(Valkey·Kafka 연결, HTTP 포트, 집계 버퍼와 일꾼의 타이머)을
// 모두 닫고 끝나는지 본다(Q-T55, FIX-server-defects-2-2026-12-28).
import { generateKeyPairSync } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { CONTROL_TOPICS } from '@peaket/platform';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildService, failedStart, holdPort } from '../../../packages/platform/test-int/failed-start.js';
import { QUEUE_TOPICS } from '../src/consumers/index.js';
import { type KafkaContainer, startKafka } from './kafka.js';
import { startValkey, type ValkeyContainer } from './valkey.js';

const SERVICE_DIR = fileURLToPath(new URL('..', import.meta.url));
const admissionKey = { ...(generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' }) as Record<string, string>), kid: 'failed-start' };
let kafka: KafkaContainer;
let valkey: ValkeyContainer;

beforeAll(async () => {
  buildService(SERVICE_DIR);
  [kafka, valkey] = await Promise.all([startKafka(), startValkey()]);
  for (const topic of [...QUEUE_TOPICS, CONTROL_TOPICS.settings, CONTROL_TOPICS.sessionsTerminated]) await kafka.createTopic(topic, 1);
}, 300_000);
afterAll(() => {
  kafka?.stop();
  valkey?.stop();
});

test.each([
  ['업무', 'PEAKET_GRPC_PORT'],
  ['제어', 'PEAKET_QUEUE_CONTROL_GRPC_PORT'],
])('Q-T55 %s gRPC 포트를 열지 못하면 까닭을 던지고, 연 연결과 타이머를 모두 닫아 프로세스가 스스로 끝난다', async (_name, portEnv) => {
  const held = await holdPort();
  try {
    const result = await failedStart(SERVICE_DIR, {
      PEAKET_ENV: 'ci',
      PEAKET_KAFKA_BROKERS: kafka.brokers.join(','),
      PEAKET_POD: 'failed-start-pod',
      PEAKET_QUEUE_REDIS_URL: valkey.url,
      PEAKET_QUEUE_TOKEN_KEY: `k1:${Buffer.alloc(32, 3).toString('base64')}`,
      PEAKET_ADMISSION_TOKEN_KEY: JSON.stringify(admissionKey),
      PEAKET_ADMISSION_TOKEN_ISSUER: 'https://queue.peaket.example',
      PEAKET_LOG_PSEUDONYM_KEY: Buffer.alloc(32, 7).toString('base64'),
      PORT: '0',
      PEAKET_MANAGEMENT_PORT: '0',
      PEAKET_GRPC_HOST: '127.0.0.1',
      PEAKET_CONTROL_GRPC_HOST: '127.0.0.1',
      PEAKET_GRPC_PORT: '0',
      // 주소가 있어야 다른 서비스로 가는 연결까지 연다. 부르기 전에 끝나므로 아무도 듣지 않는 포트다
      PEAKET_IDENTITY_GRPC_URL: '127.0.0.1:1',
      PEAKET_TRUST_GRPC_URL: '127.0.0.1:1',
      PEAKET_PURCHASE_GRPC_ADDR: '127.0.0.1:1',
      [portEnv]: String(held.port),
    });
    expect(result).toEqual({ started: false, error: expect.stringMatching(/bind|EADDRINUSE|address/i), leftOpen: [] });
  } finally {
    await held.release();
  }
}, 180_000);
