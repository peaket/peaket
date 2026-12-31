// F-04-12·F-04-19 inv-forensics 조립(동결 로컬). main.ts가 조건 분기를 직접 들지 않게 한 곳에 모은다.
// CLI 경로가 없으면 저장소가 쓰던 Unavailable 대역으로 닫고, 있으면 실행기·검증기·기록 고정기·회차 원천을 만든다.
// 실제 ClickHouse URL·자격은 CLI env로만 넘기고, core 회차 원천은 PEAKET_CORE_HTTP_URL이 있을 때만 붙인다(T4).
import { createExternalHttpClient } from '@peaket/platform';
import type { SaleScheduleSource } from '../../readiness/index.js';
import { CoreFraudEventWindows } from './core-fraud-event-windows.js';
import {
  InvForensicsCli,
  InvForensicsClusterRunner,
  InvForensicsRuleTrialRunner,
  InvForensicsSnapshotFreezer,
  InvForensicsSnapshotVerifier,
  invForensicsWiringFromEnv,
} from './inv-forensics-cli.js';
import { UnavailableFraudForensicsRunner, UnavailableSnapshotVerifier } from './logging-ports.js';
import type { RuleTrialRunner } from '../domain/rule-trial-ports.js';
import type { FraudEventWindows, FraudForensicsRunner, FraudSnapshotFreezer, SnapshotVerifier } from '../domain/ports.js';

export interface InvForensicsAssembly {
  readonly runner: FraudForensicsRunner;
  readonly verifier: SnapshotVerifier;
  readonly freezer?: FraudSnapshotFreezer;
  readonly windows?: FraudEventWindows;
  readonly ruleVersion?: string;
  readonly ruleTrialRunner?: RuleTrialRunner;
}

export function assembleInvForensics(o: {
  readonly env: Record<string, string | undefined>;
  readonly schedule: Pick<SaleScheduleSource, 'get'>;
  readonly coreUrl?: string;
  readonly internalToken?: string;
}): InvForensicsAssembly {
  const wiring = invForensicsWiringFromEnv(o.env);
  if (!wiring) {
    return { runner: new UnavailableFraudForensicsRunner(), verifier: new UnavailableSnapshotVerifier() };
  }
  const cli = new InvForensicsCli({ scriptPath: wiring.scriptPath, env: o.env, timeoutMs: wiring.timeoutMs });
  return {
    runner: new InvForensicsClusterRunner({
      cli,
      schedule: o.schedule,
      limitPerPerson: wiring.limitPerPerson,
      ...(wiring.postsPath ? { postsPath: wiring.postsPath } : {}),
    }),
    verifier: new InvForensicsSnapshotVerifier({ cli }),
    freezer: new InvForensicsSnapshotFreezer({ cli }),
    ...(o.coreUrl
      ? {
          windows: new CoreFraudEventWindows({
            client: createExternalHttpClient({ provider: 'core-svc', baseUrl: o.coreUrl, timeoutCapMs: 5_000 }),
            schedule: o.schedule,
            limitPerPerson: wiring.limitPerPerson,
            ...(o.internalToken ? { internalToken: o.internalToken } : {}),
          }),
        }
      : {}),
    ruleVersion: wiring.ruleVersion,
    ruleTrialRunner: new InvForensicsRuleTrialRunner({ cli, limitPerPerson: wiring.limitPerPerson, ...(wiring.postsPath ? { postsPath: wiring.postsPath } : {}) }),
  };
}
