// trade.tickets 발행기의 연결(ADR-0670, docs/streaming.md §2.6). 연결하지 않은 발행기를 돌려주면 릴레이는 떠 있는데
// 모든 묶음이 'Cannot send without awaiting connect()'로 실패해 발권·무효·입장 사건이 하나도 나가지 않는다.
// Kafka 클라이언트는 이 PC 밖의 경계라 대역을 쓰고, 연결 → 보내기의 차례만 본다.
import { memoryLeaseApi } from '@peaket/platform';
import { beforeEach, expect, test, vi } from 'vitest';

const kafka = vi.hoisted(() => ({ connected: false, connectError: undefined as Error | undefined }));

vi.mock('@peaket/platform/stream-worker', () => ({
  createKafkaProducer: () => ({
    connect: async () => {
      if (kafka.connectError) throw kafka.connectError;
      kafka.connected = true;
    },
    disconnect: async () => void (kafka.connected = false),
  }),
  kafkaOutboxPublisher: () => ({
    publish: async () => {
      if (!kafka.connected) throw new Error('Cannot send without awaiting connect()');
    },
  }),
}));

const { ticketRelayPublisher } = await import('../src/relay-app.js');

const ENV = {
  PEAKET_ENV: 'ci',
  PEAKET_POD: 'ticket-relay',
  PEAKET_MANAGEMENT_PORT: '0',
  PEAKET_KAFKA_BROKERS: '127.0.0.1:9',
  PEAKET_KAFKA_AUTH: 'plaintext',
  PEAKET_OUTBOX_DATABASE_URL: 'postgres://relay@127.0.0.1/ticket',
  PEAKET_MAINTENANCE_DATABASE_URL: 'postgres://relay@127.0.0.1/ticket',
};

beforeEach(() => {
  // Kafka 인증 고르기는 프로세스 환경 값을 읽는다
  vi.stubEnv('PEAKET_ENV', 'ci');
  kafka.connected = false;
  kafka.connectError = undefined;
});

test('F-04-23 발행기는 Kafka에 연결된 채로 나와 첫 묶음부터 보내고, 멈추면 연결을 끊는다', async () => {
  const relay = await ticketRelayPublisher(ENV, memoryLeaseApi());
  await expect(relay.publisher.publish([], { signal: AbortSignal.timeout(1_000) })).resolves.toBeUndefined();
  await relay.stop();
  expect(kafka.connected).toBe(false);
});

test('F-04-23 연결하지 못하면 보내지 못하는 릴레이를 띄우지 않고 시작에 실패한다', async () => {
  kafka.connectError = new Error('브로커 없음');
  await expect(ticketRelayPublisher(ENV, memoryLeaseApi())).rejects.toThrow('브로커 없음');
});
