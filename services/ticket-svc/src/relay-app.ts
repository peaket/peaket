// ticket-svc Outbox 릴레이 조립(계획 §6, docs/data.md §4 'outbox', docs/streaming.md §2.6).
// 배포는 동결 로컬이라 하지 않지만, 로컬·CI에서 `trade.tickets` 행을 Kafka로 내는 진입점은 이 기능 몫이다.
import {
  type Clock,
  inClusterLeaseApi,
  kafkaAuthFromEnv,
  loadOutboxRelayProcessConfig,
  type OutboxPublisher,
  type OutboxRelayProcess,
  platformMaintenanceTasks,
  startOutboxRelayProcess,
  systemClock,
  type Database,
  type LeaseApi,
} from '@peaket/platform';
import { createKafkaProducer, kafkaOutboxPublisher } from '@peaket/platform/stream-worker';
import { entryRecordRetentionTasks } from './entry-record-retention.js';
import { scanPartitionTasks } from './scan-partitions.js';
import { ticketEventCodecFromEnv } from './modules/ticket/adapters/ticket-event-codec.js';

const SERVICE = 'ticket-svc';

export interface TicketRelayOptions {
  readonly database: Database;
  readonly maintenanceDatabase: Database;
  readonly publisher: OutboxPublisher;
  readonly leaseApi: LeaseApi;
  readonly env?: Record<string, string | undefined>;
  readonly clock?: Clock;
  /** 끝낼 때 정비 일을 기다리는 한도(기본 10초 [가정]). 시험이 줄인다 */
  readonly stopTimeoutMs?: number;
  /** 로그를 받을 곳(시험은 조용한 스트림) */
  readonly logDestination?: NodeJS.WritableStream;
}

/** 아웃박스 릴레이 프로세스를 시작한다(리더 하나가 행을 Kafka로 낸다). 종료는 반환된 stop()이 한다 */
export function startTicketRelay(o: TicketRelayOptions): Promise<OutboxRelayProcess> {
  const clock = o.clock ?? systemClock;
  return startOutboxRelayProcess({
    service: SERVICE,
    ...(o.env === undefined ? {} : { env: o.env }),
    database: o.database,
    maintenanceDatabase: o.maintenanceDatabase,
    publisher: o.publisher,
    leaseApi: o.leaseApi,
    clock,
    // ticket DB에는 공용 멱등 기록·보류 사건·통계 스냅샷 표가 없어 공용 일은 Outbox 일 파티션 둘만 돈다. 입장 기록 두 표의 월 파티션 일(ADR-0588)과 계정 ID의 보존 기한 일을 더한다
    maintenanceTasks: (metrics) => [
      ...platformMaintenanceTasks(o.maintenanceDatabase, clock).filter((task) => task.name.startsWith('outbox-partitions-')),
      ...scanPartitionTasks(o.maintenanceDatabase, clock, metrics),
      ...entryRecordRetentionTasks(o.maintenanceDatabase, clock),
    ],
    ...(o.stopTimeoutMs === undefined ? {} : { stopTimeoutMs: o.stopTimeoutMs }),
    ...(o.logDestination === undefined ? {} : { logDestination: o.logDestination }),
  });
}

/**
 * 운영·로컬 진입점에서 Kafka에 연결한 발행기와 Lease를 만든다(시험은 가짜를 startTicketRelay에 넣는다). leaseApi를 주지 않으면 쿠버네티스 Lease를 쓴다.
 * 연결하지 않은 발행기는 모든 묶음에서 실패해 발권·무효·입장 사건이 하나도 나가지 않는다. 그래서 연결을 마친 발행기만 돌려준다. 브로커에 닿지 않으면 닿을 때까지 기다린다(다른 서비스의 릴레이와 같다).
 */
export async function ticketRelayPublisher(env: Record<string, string | undefined>, leaseApi?: LeaseApi): Promise<{ publisher: OutboxPublisher; leaseApi: LeaseApi; stop(): Promise<void> }> {
  const config = loadOutboxRelayProcessConfig(SERVICE, env);
  const producer = createKafkaProducer({
    kind: 'outbox-relay',
    brokers: config.kafkaBrokers,
    clientId: `${SERVICE}-${env.PEAKET_ENV ?? 'local'}-${config.pod}`,
    auth: kafkaAuthFromEnv(`${SERVICE}-outbox-relay`),
  });
  await producer.connect();
  return {
    publisher: kafkaOutboxPublisher(producer),
    leaseApi: leaseApi ?? inClusterLeaseApi(config.leaseName),
    stop: async () => producer.disconnect(),
  };
}

/** start·relay가 같이 쓰는 Avro 코덱(문자열 이름은 배선 시험이 본다: createAvroEncoder·readSchemaIdsFile·ticketEventCodec) */
export function ticketRelayEventCodec(env: Record<string, string | undefined>) {
  return ticketEventCodecFromEnv(env);
}
