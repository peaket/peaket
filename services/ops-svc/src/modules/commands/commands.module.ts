// 운영 명령 모듈(GAT-110 첫 몫, BAT-465 실행·재시도, BAT-355 수명주기). 저장소는 AppModule이 DB/메모리로 골라 넘긴다.
// 정비 작업 타이머는 모듈 수명주기(CommandMaintenanceJob)가 켜고 끈다. 지표 묶음(COMMAND_SIGNALS)은 시작 조립이 서비스 레지스트리에 붙인다.
import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { INTERNAL_TOKEN, InternalTokenGuard, PLATFORM_LOGGER, type PlatformLogger } from '@peaket/platform';
import type { AuditCheckpointService } from '../audit/index.js';
import { ComputeDryRun } from './application/compute-dry-run.js';
import { CreateCommand, PreviewCommand } from './application/create-command.js';
import { DecideCommand } from './application/decide-command.js';
import { ControlAwareExecutor, ControlDispatcher, type ControlFanout } from './application/dispatch-control.js';
import { EdgeCommandExecutor } from './application/edge-command-executor.js';
import { ExecuteCommand } from './application/execute-command.js';
import { PgAssignmentGate } from './application/pg-assignment-gate.js';
import { GetCommand } from './application/get-command.js';
import { HandleCommandEvent } from './application/handle-command-event.js';
import { ListCommands } from './application/list-commands.js';
import { MaintainCommands, type MaintainCommandsOptions } from './application/maintain-commands.js';
import { CheckSettingsApply } from './application/check-settings-apply.js';
import { PublishOnsaleLogSampling, type OnsaleScheduleSource } from './domain/log-sampling.js';
import { PostReviews } from './application/post-review.js';
import { ReleaseDuePauses, type ReleaseDuePausesDeps } from './application/release-pauses.js';
import { RetryCommand } from './application/retry-command.js';
import { MeasureCommandEffect, WatchCommandEffects } from './application/watch-command-effects.js';
import { ExtendCommand, RevertCommand } from './application/revert-command.js';
import { COMMAND_MAINTENANCE_INTERVAL_MS, SYSTEM_ROLE, type CommandType } from './domain/command.js';
import type { DryRunSource } from './domain/dry-run.js';
import type { CoreMetrics, NoGoCheck } from './domain/pause-release.js';
import type { CdnEdgeSettings, EntryModeStore, WafBlocks } from './domain/edge-ports.js';
import type { ApplyCheckStore, CancelledEventGuard, CommandExecutor, CommandSignals, CommandStore, ControlDeliveries, LobbyBannerTemplates, OnsaleStartSource, PgAssignmentCheck, PgAssignmentTarget, PgSwitchResolver, SaleReopenPort, SettingsApplyProbe } from './domain/ports.js';
import { SALE_REOPEN } from './domain/ports.js';
import { PgSwitchPlanner } from './application/pg-switch-plan.js';
import type { ProtectedRangeList } from './domain/protected-ranges.js';
import { LogCommandSecurityEvents, PromCommandSignals } from './adapters/command-signals.js';
import { UnavailableDryRunSource } from './adapters/unavailable-dry-run-source.js';
import { OpsEventLog, OpsEventStore } from './adapters/ops-event-log.js';
import type { ActiveCommanders, BlockIpSetReader, CommandMetrics } from './domain/ports.js';
import type { OpsAlertStore } from '../alerts/index.js';
import { RecordOpsAlert } from '../alerts/index.js';
import type { ApprovalReauthVerifier } from '../payouts/index.js';
import { CommandDryRunsController } from './inbound/command-dry-runs.controller.js';
import { CommandMaintenanceJob, type CommandMaintenanceOptions } from './inbound/command-maintenance.job.js';
import { CommandsController } from './inbound/commands.controller.js';
import { InternalCommandEventsController } from './inbound/internal-command-events.controller.js';
import { InternalSaleSuspensionsController } from './inbound/internal-sale-suspensions.controller.js';
import { PostReviewController } from './inbound/post-review.controller.js';
import { COMMAND_EXECUTOR, COMMAND_MAINTENANCE_EXTRAS, COMMAND_MAINTENANCE_OPTIONS, COMMAND_OPS_EVENTS, COMMAND_REAUTH, COMMAND_SECURITY_EVENTS, COMMAND_SIGNALS, COMMAND_STORE } from './tokens.js';

export { COMMAND_STORE, COMMAND_EXECUTOR, COMMAND_REAUTH, COMMAND_SECURITY_EVENTS, COMMAND_SIGNALS, COMMAND_MAINTENANCE_OPTIONS, COMMAND_MAINTENANCE_EXTRAS, COMMAND_OPS_EVENTS } from './tokens.js';

/** 운영 명령 모듈의 덧붙임(BAT-355). 주지 않으면 원천 unavailable·기본 보호 목록·정비 꺼짐이다 */
export interface CommandsModuleExtras {
  /** 유형별 dry-run 센 값 원천(BAT-365가 실제 원천을 넣는다). 없는 유형은 unavailable 어댑터 */
  readonly dryRunSources?: Partial<Record<CommandType, DryRunSource>>;
  /** 명령 4 보호 대역 목록(시험이 시험용 목록을 넣는다). 없으면 ADR-0339의 첫 목록 */
  readonly protectedRanges?: ProtectedRangeList;
  /** 정비 작업(30초 [가정]). DB 조립이 켠다 */
  readonly maintenance?: { readonly enabled: boolean; readonly intervalMs?: number } & MaintainCommandsOptions;
  /** 지표(없으면 Prometheus 묶음을 만들어 COMMAND_SIGNALS로 내놓는다) */
  readonly signals?: CommandSignals;
  /**
   * 명령 12 온세일 윈도우(core-svc 판매 설정)·하위 결제사 판정(payment-svc gRPC)의 원천(ADR-0349 결정 2·3, BAT-360). 없으면 명령 12가 503이다.
   * 주면 실행기 없이도 명령 12를 접수 뒤 바로 실행한다(설정 사건은 저장소 Outbox로 낸다)
   */
  readonly pgAssignment?: { readonly onsale?: OnsaleStartSource; readonly pgCheck?: PgAssignmentCheck; readonly target?: PgAssignmentTarget; readonly onsaleTimeoutMs?: number; readonly pgCheckTimeoutMs?: number };
  /** 재승인 뒤 아직 오픈 전인 회차의 purchase·queue 판매 중지 표시 풀기(F-07-4). 없으면 그 내부 경로가 503이다 */
  readonly saleReopen?: SaleReopenPort;
  /** 명령 3·11 사후 검토(ADR-0349 결정 7): 1인 기간 판정(identity 활성 commander)과 기한 넘김 SEV3 경보 저장소. commanders가 없으면 실행자의 검토는 503이다 */
  readonly postReviews?: { readonly commanders?: ActiveCommanders; readonly alerts?: OpsAlertStore };
  /** 명령 4·5의 효과와 명령 3·11 정지 구간의 영향을 세는 지표(ADR-0678). 없으면 그 칸은 비어 있고 차단 효과 경보도 돌지 않는다 */
  readonly metrics?: CommandMetrics;
  /** 끝날 시각이 지난 명령 2를 열어도 되는지 보는 원천(ADR-0721). 없으면 지표를 읽지 못한 것으로 보고 멈춘 채 둔다 */
  readonly pauseRelease?: { readonly metrics?: CoreMetrics; readonly noGo?: NoGoCheck };
  /** 명령 4 만료 확인이 읽는 WAF IP 집합 둘(ADR-0349 결정 10). 없으면 명령 4는 정비가 AUTO_EXPIRED로 적지 않는다 */
  readonly blockIpSets?: BlockIpSetReader;
  /**
   * 명령 4 WAF 전송·명령 6 엣지/CloudFront 설정 포트(F-02-6). 주면 EdgeCommandExecutor가 그 유형을 맡고,
   * 정비는 같은 WAF 포트로 ASN 만료를 뺀다. 진입 모드만 실제 어댑터(LambdaEntryMode)가 있고 나머지 둘은 F-09-4(미실행)다
   */
  readonly edge?: { readonly waf?: WafBlocks; readonly entryMode?: EntryModeStore; readonly cdn?: CdnEdgeSettings };
  /** 운영 사건 줄 ops_event(ADR-0349 결정 8). 없으면 서비스 로거로 낸다(시험이 받는 쪽을 넣는다) */
  readonly opsEvents?: OpsEventLog;
  /**
   * 제어 gRPC 퍼뜨리기(F-02-1 OPS-300, ADR-0365 결정 3·4). 주면 명령 1·2·3·7·11은 배경 작업이 준비된 모든 파드에 보내 ack로 ACKED가 되고,
   * 되돌리기·연장·만료 되돌림은 새 판으로 보낸다. deliveries가 있으면 상세가 전파 상태(delivery)를 싣는다. 없으면 전처럼 실행기가 보낸다(target-not-wired)
   */
  readonly control?: {
    readonly fanout: ControlFanout;
    readonly deliveries?: ControlDeliveries;
    readonly clock?: { now(): number };
    /** 명령 6 대체 결제사 전환의 갈 곳 묻기(payment-svc ResolvePgSwitch, F-02-2 ADR-0366 결정 5). 없으면 전환의 승인·실행이 503 pg-check-unavailable이다 */
    readonly pgSwitch?: PgSwitchResolver;
    /** 명령 6 해제 갈래에서 SIMULATOR를 받는가(local·ci만 참, ADR-0366 결정 8) */
    readonly simulatorPg?: boolean;
  };
  /** 명령 7의 승인 템플릿 찾기(RV-01). 없으면 늘 '없음'이라 명령 7 만들기·미리보기가 422다(F-03-5가 저장소를 잇는다) */
  readonly bannerTemplates?: LobbyBannerTemplates;
  /** 설정형 명령의 적용 확인(F-02-5, ADR-0365 결정 10·14). 없으면 행은 CHECKING에 남고 바퀴가 돌지 않는다 */
  readonly settingsApply?: { readonly probe: SettingsApplyProbe; readonly store?: ApplyCheckStore; readonly alerts?: OpsAlertStore; readonly roundMs?: number };
  /** 온세일 로그 표본 생산(C-T75 ①④, ADR-0334). 없으면 그 바퀴가 돌지 않는다 */
  readonly onsaleSchedule?: { readonly source: OnsaleScheduleSource; readonly enabled?: boolean };
}

const systemClock = { now: (): number => Date.now() };

/** 저장소가 설정 사건을 낼 수 있는가: 메모리 저장소의 setting()이나 DB 저장소 쓰기 트랜잭션(settingsWritable 표시)이 낸다(F-02-5) */
const canWriteSettings = (store: CommandStore): boolean =>
  typeof (store as { setting?: unknown }).setting === 'function' || (store as { settingsWritable?: unknown }).settingsWritable === true;

/** 적용 확인 저장소(F-02-5): 따로 주지 않으면 명령 저장소 자체가 ApplyCheckStore를 구현했을 때만 쓴다(메모리 조립) */
function applyCheckStoreOf(extras: CommandsModuleExtras, store: CommandStore): ApplyCheckStore | undefined {
  const candidate = extras.settingsApply?.store ?? (store as Partial<ApplyCheckStore> & CommandStore);
  const isApplyCheckStore =
    typeof candidate.due === 'function' && typeof candidate.save === 'function' && typeof candidate.latestOf === 'function' && typeof candidate.outboxOf === 'function';
  return isApplyCheckStore ? (candidate as ApplyCheckStore) : undefined;
}

/** 설정형 명령의 적용 확인 바퀴(F-02-5). 확인 포트나 저장소가 없으면 돌지 않는다 */
function settingsApplyOf(extras: CommandsModuleExtras, store: ApplyCheckStore | undefined, clock: { now(): number }): CheckSettingsApply | undefined {
  if (!extras.settingsApply || !store) return undefined;
  const { probe, alerts } = extras.settingsApply;
  return new CheckSettingsApply({ store, probe, ...(alerts ? { alerts: new RecordOpsAlert(alerts, clock.now) } : {}), clock });
}

/** 입장 일시정지를 푸는 길. 제어 gRPC가 없는 조립은 되돌리기·연장처럼 실행기가 보낸다 */
function releaseSenderOf(dispatcher: ControlDispatcher | undefined, executor: CommandExecutor | undefined): ReleaseDuePausesDeps['send'] {
  if (dispatcher) return (command, onlyIf) => dispatcher.sendNew(command, 'EXPIRE', { onlyIf });
  return async (command) => executor?.revert?.(command, { accountId: '', sessionId: '', role: SYSTEM_ROLE }) ?? { status: 'FAILED', error: 'target-not-wired' };
}

/** 온세일 로그 표본 생산 바퀴(C-T75 ①④, ADR-0334) */
function logSamplingOf(extras: CommandsModuleExtras, store: CommandStore, clock: { now(): number }): PublishOnsaleLogSampling | undefined {
  if (!extras.onsaleSchedule || extras.onsaleSchedule.enabled === false) return undefined;
  return new PublishOnsaleLogSampling({
    schedule: extras.onsaleSchedule.source,
    publisher: store as CommandStore & { setting(s: import('./domain/ports.js').SettingChange): Promise<string> },
    clock,
  });
}

@Module({})
export class CommandsModule {
  static register(
    /** 명령 저장소. 모듈 안 쓰임새는 운영 사건 줄을 내는 감싼 저장소를 쓰고, COMMAND_STORE는 이 원래 저장소다 */
    rawStore: CommandStore,
    executor?: CommandExecutor,
    checkpoints?: AuditCheckpointService,
    onCommandEvent?: (h: HandleCommandEvent) => void,
    /** 회차 취소 확정 회차의 판매 재개 막기(BAT-420 GAT-110 H). 만들 때·실행 때 함께 본다 */
    guard?: CancelledEventGuard,
    /** 위험 명령 재인증 확인기(act=OPS_COMMAND, BAT-045 BOT-140). 없으면 위험 명령이 503이다 */
    reauth?: ApprovalReauthVerifier,
    extras: CommandsModuleExtras = {},
  ): DynamicModule {
    const signals = extras.signals ?? new PromCommandSignals();
    const clock = extras.control?.clock ?? systemClock;
    // 운영 사건 줄은 감싼 저장소가 쓰기 트랜잭션이 끝난 뒤에만 낸다(ADR-0349 결정 8)
    const opsEvents = extras.opsEvents ?? new OpsEventLog();
    const store: CommandStore = new OpsEventStore(rawStore, opsEvents);
    const security = new LogCommandSecurityEvents();
    const dryRun = new ComputeDryRun({
      ...(extras.dryRunSources ? { sources: extras.dryRunSources } : {}),
      fallback: new UnavailableDryRunSource(),
      ...(extras.protectedRanges ? { protectedRanges: extras.protectedRanges } : {}),
      signals,
    });
    // 명령 12 판정은 미리보기·접수·실행 직전이 같은 객체를 쓴다(ADR-0349 결정 2·3)
    const pgGate = new PgAssignmentGate(extras.pgAssignment ?? {});
    // 제어 gRPC 배경 보내기(F-02-1). 되돌림·연장은 같은 보내기의 새 판이다(ControlAwareExecutor)
    // 명령 6 결제 갈래(F-02-2): 전환의 갈 곳 묻기는 승인 요청(접수 전)·실행·이어 보내기가 같은 객체를 쓴다(ADR-0366 결정 5)
    const pgSwitch = new PgSwitchPlanner(extras.control?.pgSwitch ? { resolver: extras.control.pgSwitch } : {});
    const dispatcher = extras.control ? new ControlDispatcher({ store, fanout: extras.control.fanout, clock, pgSwitch }) : undefined;
    // 명령 4 WAF·명령 6 엣지/CloudFront 설정은 EdgeCommandExecutor가 맡고 그 밖의 유형은 기존 실행기에 넘긴다(F-02-6)
    const edgeExecutor: CommandExecutor | undefined = extras.edge
      ? new EdgeCommandExecutor({ ...extras.edge, ...(executor ? { next: executor } : {}) })
      : executor;
    const sender: CommandExecutor | undefined = dispatcher ? new ControlAwareExecutor(edgeExecutor, dispatcher) : edgeExecutor;
    const execution = new ExecuteCommand(store, sender, checkpoints, guard, { pgGate, pgSwitch, ...(extras.pgAssignment?.target ? { pgTarget: extras.pgAssignment.target } : {}), ...(dispatcher ? { control: dispatcher } : {}) });
    const storeSettingsWritable = canWriteSettings(rawStore);
    const wired = sender || extras.pgAssignment || storeSettingsWritable ? execution : undefined;
    const settingsOnly = !sender && !extras.pgAssignment && storeSettingsWritable;
    const createCommand = new CreateCommand(store, wired, guard, { dryRun, security, pgGate, settingsOnly, ...(extras.bannerTemplates ? { bannerTemplates: extras.bannerTemplates } : {}), ...(extras.control?.simulatorPg ? { simulatorPg: true } : {}) });
    const postReviews = new PostReviews({ store, ...(extras.postReviews?.commanders ? { commanders: extras.postReviews.commanders } : {}), ...(extras.postReviews?.alerts ? { alerts: extras.postReviews.alerts } : {}), ...(extras.metrics ? { metrics: extras.metrics } : {}) });
    const applyCheckStore = applyCheckStoreOf(extras, rawStore);
    const checkSettings = settingsApplyOf(extras, applyCheckStore, clock);
    const logSampling = logSamplingOf(extras, rawStore, clock);
    const effect = extras.metrics ? new MeasureCommandEffect(extras.metrics) : undefined;
    const effectAlerts = extras.postReviews?.alerts;
    const effectWatch = effect && effectAlerts ? new WatchCommandEffects({ store, effect, alerts: effectAlerts, ...(applyCheckStore ? { applyChecks: applyCheckStore } : {}) }) : undefined;
    const pauses = new ReleaseDuePauses({ store, send: releaseSenderOf(dispatcher, sender), signals, ...extras.pauseRelease, ...(effectAlerts ? { alerts: effectAlerts } : {}) });
    const maintain = new MaintainCommands(store, dryRun, extras.maintenance ?? {}, { postReviews, pauses, ...(extras.blockIpSets ? { blockIpSets: extras.blockIpSets } : {}), ...(extras.edge?.waf ? { waf: extras.edge.waf } : {}), ...(dispatcher ? { control: dispatcher } : {}) });
    const maintenance: CommandMaintenanceOptions = {
      enabled: extras.maintenance?.enabled ?? false,
      intervalMs: extras.maintenance?.intervalMs ?? COMMAND_MAINTENANCE_INTERVAL_MS,
      ...(extras.settingsApply?.roundMs !== undefined ? { applyCheckRoundMs: extras.settingsApply.roundMs } : {}),
    };
    // HTTP 수신기와 Kafka 소비자가 같은 처리기를 쓴다(두 길로 같은 사건이 와도 한 번만 만든다).
    onCommandEvent?.(new HandleCommandEvent({ createCommand, store }));
    const providers: Provider[] = [
      { provide: COMMAND_STORE, useValue: rawStore },
      ...(extras.saleReopen ? [{ provide: SALE_REOPEN, useValue: extras.saleReopen }] : []),
      { provide: COMMAND_OPS_EVENTS, useFactory: (logger?: PlatformLogger) => opsEvents.attach(logger), inject: [{ token: PLATFORM_LOGGER, optional: true }] },
      { provide: PostReviews, useValue: postReviews },
      { provide: COMMAND_EXECUTOR, useValue: executor },
      { provide: ControlDispatcher, useValue: dispatcher },
      { provide: COMMAND_REAUTH, useValue: reauth },
      { provide: COMMAND_SIGNALS, useValue: signals },
      { provide: COMMAND_SECURITY_EVENTS, useFactory: (logger?: PlatformLogger) => security.attach(logger), inject: [{ token: PLATFORM_LOGGER, optional: true }] },
      { provide: COMMAND_MAINTENANCE_OPTIONS, useValue: maintenance },
      { provide: COMMAND_MAINTENANCE_EXTRAS, useValue: { ...(checkSettings ? { settingsApply: checkSettings } : {}), ...(logSampling ? { logSampling } : {}), ...(effectWatch ? { effectWatch } : {}) } },
      { provide: ExecuteCommand, useValue: execution },
      { provide: CreateCommand, useValue: createCommand },
      { provide: PreviewCommand, useValue: new PreviewCommand(createCommand) },
      { provide: MaintainCommands, useValue: maintain },
      { provide: ListCommands, useFactory: () => new ListCommands(store) },
      { provide: GetCommand, useFactory: () => new GetCommand(store, extras.control?.deliveries, applyCheckStore, checkpoints, effect) },
      // 승인 뒤 실행과 되돌리기 승인 뒤 되돌림 보내기에 실행기를 쓴다(실행기가 없으면 실행 없이 상태만 바뀐다)
      { provide: DecideCommand, useFactory: () => new DecideCommand(store, wired, settingsOnly) },
      { provide: RetryCommand, useFactory: () => new RetryCommand(store, execution) },
      { provide: RevertCommand, useFactory: () => new RevertCommand(store, sender) },
      { provide: ExtendCommand, useFactory: () => new ExtendCommand(store, sender) },
      CommandMaintenanceJob,
      { provide: INTERNAL_TOKEN, useValue: process.env.PEAKET_INTERNAL_TOKEN },
      InternalTokenGuard,
    ];
    return {
      module: CommandsModule,
      controllers: [CommandsController, CommandDryRunsController, InternalCommandEventsController, InternalSaleSuspensionsController, PostReviewController],
      providers,
      exports: [MaintainCommands, COMMAND_SIGNALS, PostReviews, ControlDispatcher],
    };
  }
}
