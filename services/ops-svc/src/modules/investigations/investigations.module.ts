// F-04-12 조사 모듈 조립. AppModule이 저장소·외부 포트·지정 확인기를 넘긴다.
import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { CLOCK, INTERNAL_TOKEN, InternalTokenGuard, type Clock } from '@peaket/platform';
import { type AdminIdentity } from '../admin-accounts/index.js';
import type { SaleScheduleSource } from '../readiness/index.js';
import { Investigations, type InvestigationsDeps } from './application/investigations.js';
import { FraudActions } from './application/fraud-actions.js';
import { EvidenceBundles, ExternalPosts, type EvidenceBundlesDeps } from './application/fraud-evidence.js';
import { FraudClusterRunService } from './application/run-cluster.js';
import { VerifyDailySnapshots } from './application/verify-daily.js';
import { InvestigationsController } from './inbound/investigations.controller.js';
import { RuleTrialsController } from './inbound/rule-trials.controller.js';
import { InvestigatorRoleGuard } from './inbound/investigator-role.guard.js';
import { FraudAppealsController } from './inbound/fraud-appeals.controller.js';
import { EvidenceBundlesController } from './inbound/evidence-bundles.controller.js';
import { ExternalPostsController } from './inbound/external-posts.controller.js';
import type {
  AppealRecordsPort,
  FraudAlerts,
  FraudAppealCopies,
  FraudForensicsRunner,
  FraudLabels,
  FraudNotifier,
  FraudOpsEventSink,
  FraudTicketDirectory,
  InvestigationAccessLog,
  InvestigationStore,
  RestrictionDispatchSignals,
  SnapshotVerifier,
  TransferLocks,
} from './domain/ports.js';
import { UnavailableFraudForensicsRunner } from './adapters/logging-ports.js';

export interface InvestigationsModuleDeps {
  readonly store: InvestigationStore;
  readonly schedule: SaleScheduleSource;
  readonly locks: TransferLocks;
  readonly notifier: FraudNotifier;
  readonly labels: FraudLabels;
  readonly alerts: FraudAlerts;
  readonly access: InvestigationAccessLog;
  readonly events: FraudOpsEventSink;
  readonly verifier: SnapshotVerifier;
  readonly now: () => number;
  readonly identity: Pick<AdminIdentity, 'designations'>;
  readonly audit?: InvestigationsDeps['audit'];
  readonly runner?: FraudForensicsRunner;
  readonly fraudActions?: FraudActions;
  /** F-04-15 소명 화면 사본(core-svc gRPC). FraudActions와 같은 포트를 Investigations에도 넘긴다 */
  readonly fraudCopies?: FraudAppealCopies;
  /** F-04-15 결제자별 잠금 표 조회(ticket-svc gRPC). 소명 요청 때 사본에 잠글 표를 싣는다 */
  readonly fraudTickets?: Pick<FraudTicketDirectory, 'listForAction'>;
  /** SCR-071 연결 그래프·IP 원문(IR-01). F-04-16이 실제 조사 원천을 붙인다. */
  readonly graph?: import('./domain/ports.js').FraudGraphSource;
  /** IP 원문 하루 상한(계정·UTC). 없으면 원문 열기를 503으로 닫는다. */
  readonly graphLimiter?: import('./domain/ports.js').IpRevealLimiter;
  /** SCR-071 단계 시각표의 원천(ClickHouse inv). 없으면 503이다 */
  readonly stepTimes?: InvestigationsDeps['stepTimes'];
  /** SCR-070 규칙 돌려 보기. 없으면 403 fraud-rule-trial-disabled다 */
  readonly ruleTrials?: InvestigationsDeps['ruleTrials'];
  /** 조사 기록을 나눠 1년 두는가(PEAKET_INV_KEEP_REDUCED). 없으면 30일로 본다 */
  readonly keepReduced?: boolean;
  /** F-04-14 증거 묶음·외부 게시물 포트 묶음. 없으면 새 경로를 열지 않는다(기준 트리 404) */
  readonly evidence?: EvidenceBundlesDeps;
  /** AppModule이 FraudActions와 같은 인스턴스를 쓰기 위해 미리 만든 서비스. 없으면 evidence로 만든다 */
  readonly evidenceServices?: { readonly evidence: EvidenceBundles; readonly posts: ExternalPosts };
  /** F-06-4 예매 제한 보낼 사본 지표(ops_booking_restriction_dispatch_*, ADR-0415). AppModule이 RestrictionDispatch에 넘긴다 */
  readonly restrictionDispatchSignals?: RestrictionDispatchSignals;
  /** 소명 글과 결과(core-svc, ADR-0625) */
  readonly appealRecords?: AppealRecordsPort;
}

@Module({})
export class InvestigationsModule {
  static register(deps: InvestigationsModuleDeps): DynamicModule {
    const evidenceServices = deps.evidenceServices ?? (deps.evidence ? { evidence: new EvidenceBundles(deps.evidence), posts: new ExternalPosts(deps.evidence) } : undefined);
    // F-04-12 실행기·검증기는 한 인스턴스를 Investigations와 배경 작업이 함께 쓴다. 없으면 판정하지 않는 닫힌 대역이다.
    const runner = deps.runner ?? new UnavailableFraudForensicsRunner();
    const service: Provider = {
      provide: Investigations,
      inject: [CLOCK],
      useFactory: (clock: Clock) =>
        new Investigations({
          store: deps.store,
          identity: deps.identity,
          schedule: deps.schedule,
          ...(deps.fraudActions ? { fraud: deps.fraudActions } : {}),
          locks: deps.locks,
          notifier: deps.notifier,
          labels: deps.labels,
          alerts: deps.alerts,
          access: deps.access,
          events: deps.events,
          verifier: deps.verifier,
          now: deps.now ?? (() => clock.now()),
          ...(deps.audit ? { audit: deps.audit } : {}),
          runner,
          ...(deps.appealRecords ? { appealRecords: deps.appealRecords } : {}),
          ...(deps.fraudCopies ? { copies: deps.fraudCopies } : {}),
          ...(deps.fraudTickets ? { tickets: deps.fraudTickets } : {}),
          ...(deps.graph ? { graph: deps.graph } : {}),
          ...(deps.graphLimiter ? { graphLimiter: deps.graphLimiter } : {}),
          ...(deps.stepTimes ? { stepTimes: deps.stepTimes } : {}),
          ...(deps.ruleTrials ? { ruleTrials: deps.ruleTrials } : {}),
          keepReduced: deps.keepReduced ?? false,
          ...(evidenceServices
            ? {
                evidence: {
                  listBundleIds: (eventId: string, caseId: string) => evidenceServices.evidence.listBundleIdsForCase(eventId, caseId),
                },
              }
            : {}),
        }),
    };
    // F-04-12 후보 계산·하루 검증은 main.ts가 꺼내 스윕에 넘긴다(IR-18). 실행기·검증기가 닫힌 대역이면 판정하지 않는다.
    const clusterRun: Provider = {
      provide: FraudClusterRunService,
      inject: [CLOCK],
      useFactory: (clock: Clock) =>
        new FraudClusterRunService({
          store: deps.store,
          runner,
          events: deps.events,
          alerts: deps.alerts,
          now: deps.now ?? (() => clock.now()),
        }),
    };
    const dailyVerification: Provider = {
      provide: VerifyDailySnapshots,
      inject: [CLOCK],
      useFactory: (clock: Clock) =>
        new VerifyDailySnapshots({
          store: deps.store,
          verifier: deps.verifier,
          alerts: deps.alerts,
          events: deps.events,
          now: deps.now ?? (() => clock.now()),
        }),
    };
    const providers: Provider[] = [
      service,
      clusterRun,
      dailyVerification,
      { provide: INTERNAL_TOKEN, useValue: process.env.PEAKET_INTERNAL_TOKEN },
      InternalTokenGuard,
      InvestigatorRoleGuard,
    ];
    if (deps.fraudActions) providers.push({ provide: FraudActions, useValue: deps.fraudActions });
    if (evidenceServices) {
      providers.push({ provide: EvidenceBundles, useValue: evidenceServices.evidence }, { provide: ExternalPosts, useValue: evidenceServices.posts });
      deps.fraudActions?.attachEvidence(evidenceServices.evidence);
    }
    const controllers = [
      InvestigationsController,
      RuleTrialsController,
      ...(deps.fraudActions ? [FraudAppealsController] : []),
      ...(evidenceServices ? [EvidenceBundlesController, ExternalPostsController] : []),
    ];
    return {
      module: InvestigationsModule,
      controllers,
      providers,
      exports: [
        FraudClusterRunService,
        VerifyDailySnapshots,
        ...(deps.fraudActions ? [FraudActions] : []),
        ...(evidenceServices ? [EvidenceBundles, ExternalPosts] : []),
      ],
    };
  }
}
