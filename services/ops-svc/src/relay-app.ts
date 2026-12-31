// ops-svc 릴레이 프로세스의 조립(BAT-360 OPS-290, ADR-0349 결정 5, ADR-0143 결정 3, payment-svc relay-app.ts와 같은 꼴).
// `ops-svc-outbox-relay` 배포(복제 2, 배포는 구간 5)의 Lease 리더 하나가 ops DB Outbox(설정 사건 control.settings)를 보내고 일 파티션 정비를 돈다.
// 연결(DB 둘·Kafka 생산자·Lease API)은 relay.ts가 만들어 넘기고 끝낸 뒤 닫는다. 시험(test-int)이 실제 의존성으로 그대로 부른다.
// F-06-4 남은 몫(ADR-0422 결정 5): 같은 정비 리더가 하루 한 번 소명 계정 링크(appeal_account)를 처리를 마치고 3년 뒤 지운다(appeal-account-purge).
import {
  type Clock,
  type Database,
  type LeaseApi,
  type MaintenanceMetrics,
  type MaintenanceTask,
  type OutboxPublisher,
  type OutboxRelayProcess,
  type OutboxRelayProcessOptions,
  platformMaintenanceTasks,
  startOutboxRelayProcess,
  systemClock,
} from '@peaket/platform';
import { DrizzleCsCaseStore } from './modules/cases/index.js';
import { alertRecordRetentionTask } from './modules/alerts/index.js';
import { erasureRefsPurgeTask } from './modules/erasure/index.js';
import { analysisRetentionTask } from './modules/analysis-assistant/index.js';
import { fraudRetentionTasks } from './modules/investigations/index.js';

export const OPS_RELAY_SERVICE = 'ops-svc';

export interface OpsRelayOptions {
  /** 환경 값(기본 process.env). loadOutboxRelayProcessConfig가 읽는다 */
  env?: Record<string, string | undefined>;
  /** 시계(기본 systemClock). 일 파티션을 이 시계로 미리 만든다(설정 사건 Outbox 행 ID도 실제 시계다) */
  clock?: Clock;
  /** 릴레이 역할 DB(PEAKET_OUTBOX_DATABASE_URL, ops_outbox_relay: Outbox 읽기·sent_at 고치기만) */
  database: Database;
  /** 정비 역할 DB(PEAKET_MAINTENANCE_DATABASE_URL). Outbox 일 파티션 미리 만들기·지우기가 쓴다 */
  maintenanceDatabase: Database;
  /** Outbox 보내기(kafkaOutboxPublisher(producer)) */
  outboxPublisher: OutboxPublisher;
  /** 파드 안에서는 inClusterLeaseApi(config.leaseName) */
  leaseApi: LeaseApi;
  /** Lease 기간·갱신 한도·다시 시도(시험에서 줄인다) */
  lease?: OutboxRelayProcessOptions['lease'];
  /** 끝낼 때 정비 일을 기다리는 한도 */
  stopTimeoutMs?: number;
  logDestination?: NodeJS.WritableStream;
}

/** 소명 계정 링크를 한 번에 지우는 수 1만 건 [가정](ADR-0422 결정 5) */
export const APPEAL_ACCOUNT_PURGE_BATCH = 10_000;

/**
 * 릴레이 정비 리더의 일 목록: 플랫폼 공용 일(Outbox 일 파티션, 멱등 기록·보류 사건 지우기)과 소명 계정 링크 파기(하루 한 번, 1만 건씩 나눠 지운다),
 * 경보 기록 표(ops_alert_record)의 13개월 보존 지우기(F-01-11-close, OPS-140), 닫힌 지 3년 지난 부정 예매 사건과 끝난 지 3년 지난 예매 제한 파기(docs/data.md §6).
 * 물은 지 90일이 지난 분석 도우미의 질문(ADR-0715).
 * 통계 스냅샷은 ops DB에 표가 없어 넣지 않는다. 지표는 정비 일 공통(maintenance_task_last_success_timestamp_seconds{task} 등)이다.
 * metrics는 프로세스가 만든 정비 지표를 작업 공장(relay-process의 maintenanceTasks 공장형)이 넘긴다. 없으면 지우기만 한다(기존 시험).
 */
export function opsMaintenanceTasks(maintenanceDatabase: Database, clock: Clock, metrics?: MaintenanceMetrics): MaintenanceTask[] {
  const cases = new DrizzleCsCaseStore(maintenanceDatabase);
  return [
    ...platformMaintenanceTasks(maintenanceDatabase, clock).filter((task) => task.name !== 'stat-snapshot'),
    alertRecordRetentionTask(maintenanceDatabase, clock, metrics),
    erasureRefsPurgeTask(maintenanceDatabase, clock),
    ...fraudRetentionTasks(maintenanceDatabase, clock),
    analysisRetentionTask(maintenanceDatabase, clock),
    {
      name: 'appeal-account-purge',
      when: 'daily',
      run: async (signal) => {
        let purged = 0;
        for (;;) {
          const n = await cases.purgeAppealAccounts({ nowMs: clock.now(), limit: APPEAL_ACCOUNT_PURGE_BATCH });
          purged += n;
          // 한 묶음이 덜 차면 끝났다. 멈추라는 신호는 묶음 사이에 본다
          if (n < APPEAL_ACCOUNT_PURGE_BATCH || signal?.aborted) break;
        }
        return { purged };
      },
    },
  ];
}

/**
 * 릴레이 프로세스를 띄운다: startOutboxRelayProcess({ service: 'ops-svc', 정비는 opsMaintenanceTasks }). 리더 반복은 없다. 연결은 닫지 않는다(relay.ts의 몫).
 * @throws PlatformConfigError 릴레이 설정이 빠짐
 */
export async function startOpsRelay(o: OpsRelayOptions): Promise<OutboxRelayProcess> {
  const clock = o.clock ?? systemClock;
  return startOutboxRelayProcess({
    service: OPS_RELAY_SERVICE,
    env: o.env,
    clock,
    database: o.database,
    maintenanceDatabase: o.maintenanceDatabase,
    publisher: o.outboxPublisher,
    leaseApi: o.leaseApi,
    lease: o.lease,
    stopTimeoutMs: o.stopTimeoutMs,
    logDestination: o.logDestination,
    maintenanceTasks: (metrics) => opsMaintenanceTasks(o.maintenanceDatabase, clock, metrics),
  });
}
