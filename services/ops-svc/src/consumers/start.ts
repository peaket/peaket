// ops-svc Kafka 소비자를 건다(BAT-465 R-584, F-06-2 GAT-280, W8-audit2b):
// ① 플랫폼 키 단위 소비자 하나(runKeyedConsumer, 그룹 peaket.ops-svc.<환경>)가 ops.command-events(HTTP와 같은 명령 사건 처리기)와
//    support.cases-requested(내부 HTTP와 같은 CS 건 처리기, ADR-0364 결정 4), identity.accounts-withdrawn(탈퇴, ADR-0627)을 읽는다.
// ② 별도 그룹 peaket.ops-svc-data-access.<환경>의 소비자가 audit.data-accessed를 읽어 admin_data_access와 감사 체인에 쓴다(ADR-0278).
// ③ 별도 그룹 peaket.ops-svc-data-erasure.<환경>의 소비자가 audit.data-erased를 읽어 파기 기록과 S3 사본을 남긴다(ADR-0555).
// 셋 다 보류는 ops DB held_event다. 이 파일만 Kafka 클라이언트(네이티브 모듈 @confluentinc/kafka-javascript, @peaket/platform/stream-worker)를 싣는다.
import { type Clock, type Database, drizzleHeldEventStore, type KafkaAuth, type Registry, systemClock } from '@peaket/platform';
import { runKeyedConsumer } from '@peaket/platform/stream-worker';
import { OPS_COMMAND_EVENTS_TOPIC, OpsCommandEventsHandler } from './command-events.js';
import { ACCOUNTS_WITHDRAWN_TOPIC, AccountWithdrawnEventsHandler, pidFreeHeldEvents, type WithdrawnAccounts } from './account-withdrawn-events.js';
import { CS_CASES_REQUESTED_TOPIC, CaseRequestsHandler } from './case-requests.js';
import { DATA_ACCESSED_TOPIC, DataAccessEventsHandler } from './data-access-events.js';
import { DATA_ERASED_TOPIC, DataErasedEventsHandler } from './data-erased-events.js';
import { OpsTopicsHandler } from './topics.js';
import { DrizzleAdminDataAccessStore } from '../modules/audit/index.js';
import { DrizzleErasureRecordStore, type ErasureCopies } from '../modules/erasure/index.js';
import type { HandleCommandEvent } from '../modules/commands/index.js';
import type { ReceiveCaseRequested } from '../modules/cases/index.js';

/** 서비스 소비자 그룹 이름(docs/streaming.md §2.6) */
export const OPS_GROUP = (env: string): string => `peaket.ops-svc.${env}`;
/** 접근 기록 소비자 그룹 이름(docs/streaming.md §2.6 'ops-svc 접근 기록 소비자') */
export const OPS_DATA_ACCESS_GROUP = (env: string): string => `peaket.ops-svc-data-access.${env}`;

/** 파기 기록 소비자 그룹 이름 */
export const OPS_DATA_ERASURE_GROUP = (env: string): string => `peaket.ops-svc-data-erasure.${env}`;

export interface OpsConsumersOptions {
  env: string;
  brokers: string[];
  /** `ops-svc-<환경>-<파드>` */
  clientId: string;
  auth?: KafkaAuth;
  database: Database;
  handler: HandleCommandEvent;
  /** CS 처리함 건 요청 처리기(support.cases-requested). 없으면 그 토픽을 읽지 않는다 */
  cases?: Pick<ReceiveCaseRequested, 'handle' | 'ignored'>;
  /** 탈퇴한 계정의 예매 제한 기록(identity.accounts-withdrawn). 없으면 그 토픽을 읽지 않는다 */
  withdrawn?: WithdrawnAccounts;
  /** 파기 기록의 불변 사본. local·ci·demo만 없이 뜬다(erasureCopiesFromEnv) */
  erasureCopies?: ErasureCopies;
  clock?: Clock;
  registry?: Registry;
  logger?: { warn(obj: object, msg?: string): void };
  startAt?: 'earliest' | 'latest';
  /** 시험이 줄인다(기본 1초) */
  commitEveryMs?: number;
}

export interface OpsConsumers {
  started: Promise<void>;
  stop(): Promise<void>;
}

export function startOpsConsumers(o: OpsConsumersOptions): OpsConsumers {
  const clock = o.clock ?? systemClock;
  const cases = o.cases ? new CaseRequestsHandler(o.cases, clock) : undefined;
  const withdrawn = o.withdrawn ? new AccountWithdrawnEventsHandler(o.withdrawn) : undefined;
  const run = runKeyedConsumer({
    service: 'ops-svc',
    brokers: o.brokers,
    clientId: o.clientId,
    auth: o.auth,
    groupId: OPS_GROUP(o.env),
    topics: [OPS_COMMAND_EVENTS_TOPIC, ...(cases ? [CS_CASES_REQUESTED_TOPIC] : []), ...(withdrawn ? [ACCOUNTS_WITHDRAWN_TOPIC] : [])],
    handler: new OpsTopicsHandler(new OpsCommandEventsHandler(o.handler, clock), cases, withdrawn),
    held: pidFreeHeldEvents(drizzleHeldEventStore(o.database, clock)),
    registry: o.registry,
    logger: o.logger,
    startAt: o.startAt,
    ...(o.commitEveryMs !== undefined ? { commitEveryMs: o.commitEveryMs } : {}),
  });
  // 접근 기록은 명령 사건과 그룹·업무 키가 다르다(같은 그룹에 묶으면 보류 하나가 명령 사건을 막는다)
  const dataAccess = runKeyedConsumer({
    service: 'ops-svc',
    brokers: o.brokers,
    clientId: `${o.clientId}-data-access`,
    auth: o.auth,
    groupId: OPS_DATA_ACCESS_GROUP(o.env),
    topics: [DATA_ACCESSED_TOPIC],
    handler: new DataAccessEventsHandler(new DrizzleAdminDataAccessStore(o.database), clock),
    held: drizzleHeldEventStore(o.database, clock),
    registry: o.registry,
    logger: o.logger,
    startAt: o.startAt,
    ...(o.commitEveryMs !== undefined ? { commitEveryMs: o.commitEveryMs } : {}),
  });
  // 사본(S3)이 늦거나 끊겨도 명령·접근 기록이 막히지 않게 그룹을 나눈다
  const dataErasure = runKeyedConsumer({
    service: 'ops-svc',
    brokers: o.brokers,
    clientId: `${o.clientId}-data-erasure`,
    auth: o.auth,
    groupId: OPS_DATA_ERASURE_GROUP(o.env),
    topics: [DATA_ERASED_TOPIC],
    handler: new DataErasedEventsHandler(new DrizzleErasureRecordStore(o.database), o.erasureCopies, clock),
    held: drizzleHeldEventStore(o.database, clock),
    registry: o.registry,
    logger: o.logger,
    startAt: o.startAt,
    ...(o.commitEveryMs !== undefined ? { commitEveryMs: o.commitEveryMs } : {}),
  });
  const all = [run, dataAccess, dataErasure];
  for (const c of all) c.started.catch(() => undefined);
  return {
    started: Promise.all(all.map((c) => c.started)).then(() => undefined),
    async stop(): Promise<void> {
      // 하나가 실패해도 다른 소비자는 멈춘다
      const stopped = await Promise.allSettled(all.map((c) => c.stop()));
      const failed = stopped.find((s) => s.status === 'rejected');
      if (failed) throw failed.reason;
    },
  };
}
