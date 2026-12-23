// 뿌리 모듈: 컨텍스트 모듈을 모은다. 진입(사전 검증·진입), 대기 상태 파일, 입장 확정, 추가 검증(제출·이의, BOT-090)이 있다.
import { type DynamicModule, Module } from '@nestjs/common';
import type { Clock, ExternalHttpClient, HotPathMetrics, HotRedis } from '@peaket/platform';
import { type AdmissionCounts, type AdmissionFunnel, AdmissionModule, type AdmissionSignals, type AdmissionStore, type AdmissionTokens, type BookingRestrictions, type PriorityGrantStore, type PurchaseQuotas } from './modules/admission/index.js';
import type { QueueEntryLedger, QueueEntryRecorder } from './modules/entry-record/index.js';
import { type ArrivalCookies, type ArrivalSignals, type DegradedLimits, EntryModule, type EligibilitySignals, type EventSchedules, type FirstVisitCookies, type FirstVisitSignals, type LeaveSignals, type LobbySignals, type QueueCounts, type QueueTokens, type RiskPort, type SeedSealer } from './modules/entry/index.js';
import { FanReadModule } from './modules/fan-read/index.js';
import { MemorySaleSuspensionCopies, RedisSaleSuspensionCopies, SaleSuspensionModule, type SaleSuspensionCopies } from './modules/sale/index.js';
import { ReassessModule, type WaitingIsolationStore } from './modules/reassess/index.js';
import { type ShuffleProofSource, type StateMirrorSignals, type StateMirrorStore, StateModule, type StateSnapshots } from './modules/state/index.js';
import { TurnAlertModule, type TurnAlertStore } from './modules/turn-alert/index.js';
import { VerificationModule, type VerificationModuleOptions, type VerificationStore } from './modules/verification/index.js';

@Module({})
export class AppModule {
  /**
   * 운영은 redis, 시험은 memory를 고른다(저장소가 없을 때 조용히 메모리로 가지 않게 둘 중 하나를 꼭 적는다).
   * plainFifo는 순수 선착순 시험 값(local·ci만, ADR-0459 결정 6)이고 일정을 읽는 네 모듈이 모두 받는다
   */
  static register(
    o: ({ redis: HotRedis; waitRedis?: HotRedis; plainFifo?: boolean } | { memory: true; schedules?: EventSchedules; snapshots?: StateSnapshots }) & {
      tokens: QueueTokens;
      risk: RiskPort;
      /** 대기 상태 파일: 교차 출처 허용과 매초 다시 만들기(시험은 끈다), S3 대체 원본 사본을 쓸 곳(없으면 쓰지 않는다)과 그 실패 신호 */
      state?: { webOrigin?: string; autoTick?: boolean; proofSource?: ShuffleProofSource; resultDir?: string; mirrorStore?: StateMirrorStore; mirrorSignals?: StateMirrorSignals };
      /** 진입 Degraded의 도착 시각 쿠키 읽기와 그 지표(ADR-0223) */
      arrivals?: ArrivalCookies;
      arrivalSignals?: ArrivalSignals;
      /** 최초 방문 쿠키 읽기와 그 지표(ADR-0249) */
      firstVisit?: FirstVisitCookies;
      firstVisitSignals?: FirstVisitSignals;
      /** 시드 봉인(운영 KMS는 BUILD_ORDER HOT-041)과 로비 지표 */
      sealer?: SeedSealer;
      lobbySignals?: LobbySignals;
      leaveSignals?: LeaveSignals;
      /** 판매 자격 대조 지표(ADR-0265 결정 9) */
      eligibilitySignals?: EligibilitySignals;
      /** 위험 판정을 받지 못할 때의 파드 메모리 한도(docs/features/bot-defense.md §11.2) */
      degradedLimits?: DegradedLimits;
      /** 핫패스 구간 진단(BAT-027). 없으면 계측하지 않는다 */
      hotPath?: HotPathMetrics;
      /** 입장 확정: 운영은 입장 토큰 서명기를 꼭 넘긴다(시험은 저장소·서명기를 넘기지 않으면 새로 만든다) */
      admission?: { signer?: AdmissionTokens; signals?: AdmissionSignals; store?: AdmissionStore; priorityGrants?: PriorityGrantStore; bookingRestrictions?: BookingRestrictions; purchaseQuotas?: PurchaseQuotas; funnel?: AdmissionFunnel };
      /** 추가 검증 제출·이의(BOT-090): identity·trust 클라이언트, 건 요청 생산자. 넘기지 않은 것은 늘 503이다(시험은 메모리 저장소를 넘길 수 있다) */
      verification?: Omit<VerificationModuleOptions, 'storage' | 'redis' | 'store' | 'schedules'> & { store?: VerificationStore };
      /** 판매 중지·재개 사본(BAT-465 R-584). 없으면 저장소에 맞는 것을 만든다(시험은 메모리 사본을 넘길 수 있다) */
      saleSuspension?: SaleSuspensionCopies;
      /** 셔플 커밋 공시를 ops 감사 체인에 보낼 ops-svc 내부 HTTP(BAT-355). 없으면 지금의 정규 로그 줄만 남긴다 */
      opsAudit?: { ops: Pick<ExternalHttpClient, 'request'>; internalToken?: string };
      /** 관제 1초 대기 집계(QueueAggregate, F-04-20). 없으면 세지 않는다 */
      queueCounts?: QueueCounts & AdmissionCounts;
      /** OPS-190 사람별 대기 원장·기록기. 없으면 대기 기록을 내지 않는다 */
      entryRecord?: { ledger: QueueEntryLedger; recorder: QueueEntryRecorder };
      /** 재평가 대기 격리(F-04-21-consume): 시험은 메모리 저장소·시계를 넘긴다 */
      reassess?: { store?: WaitingIsolationStore; clock?: Clock };
      /** 차례 임박 웹 푸시 신청(ADR-0533). 알림 서비스 주소가 없으면 넘기지 않고, 신청은 503이다 */
      turnAlerts?: { store: TurnAlertStore; schedules: EventSchedules };
    },
  ): DynamicModule {
    const entryRecord = o.entryRecord ? { entryRecord: o.entryRecord } : {};
    const entry = 'redis' in o ? EntryModule.register({ storage: 'redis', redis: o.redis, plainFifo: o.plainFifo, ...(o.waitRedis ? { waitRedis: o.waitRedis } : {}), tokens: o.tokens, risk: o.risk, ...(o.sealer ? { sealer: o.sealer } : {}), ...(o.lobbySignals ? { lobbySignals: o.lobbySignals } : {}), ...(o.leaveSignals ? { leaveSignals: o.leaveSignals } : {}), ...(o.eligibilitySignals ? { eligibilitySignals: o.eligibilitySignals } : {}), ...(o.arrivals ? { arrivals: o.arrivals } : {}), ...(o.arrivalSignals ? { arrivalSignals: o.arrivalSignals } : {}), ...(o.firstVisit ? { firstVisit: o.firstVisit } : {}), ...(o.firstVisitSignals ? { firstVisitSignals: o.firstVisitSignals } : {}), ...(o.degradedLimits ? { degradedLimits: o.degradedLimits } : {}), ...(o.hotPath ? { hotPath: o.hotPath } : {}), ...(o.opsAudit ? { opsAudit: o.opsAudit } : {}), ...(o.queueCounts ? { counts: o.queueCounts } : {}), ...entryRecord }) : EntryModule.register({ storage: 'memory', schedules: o.schedules, tokens: o.tokens, risk: o.risk, ...(o.sealer ? { sealer: o.sealer } : {}), ...(o.lobbySignals ? { lobbySignals: o.lobbySignals } : {}), ...(o.leaveSignals ? { leaveSignals: o.leaveSignals } : {}), ...(o.eligibilitySignals ? { eligibilitySignals: o.eligibilitySignals } : {}), ...(o.arrivals ? { arrivals: o.arrivals } : {}), ...(o.arrivalSignals ? { arrivalSignals: o.arrivalSignals } : {}), ...(o.firstVisit ? { firstVisit: o.firstVisit } : {}), ...(o.firstVisitSignals ? { firstVisitSignals: o.firstVisitSignals } : {}), ...(o.degradedLimits ? { degradedLimits: o.degradedLimits } : {}), ...(o.hotPath ? { hotPath: o.hotPath } : {}), ...(o.opsAudit ? { opsAudit: o.opsAudit } : {}), ...(o.queueCounts ? { counts: o.queueCounts } : {}), ...entryRecord });
    const options = { ...(o.state?.webOrigin ? { webOrigin: o.state.webOrigin } : {}), ...(o.state?.autoTick !== undefined ? { autoTick: o.state.autoTick } : {}) };
    const files = {
      ...(o.state?.resultDir ? { resultDir: o.state.resultDir } : {}),
      ...(o.state?.mirrorStore ? { mirrorStore: o.state.mirrorStore } : {}),
      ...(o.state?.mirrorSignals ? { mirrorSignals: o.state.mirrorSignals } : {}),
    };
    const state = 'redis' in o ? StateModule.register({ storage: 'redis', redis: o.redis, plainFifo: o.plainFifo, options, ...files }) : StateModule.register({ storage: 'memory', schedules: o.schedules, snapshots: o.snapshots, ...(o.state?.proofSource ? { proofSource: o.state.proofSource } : {}), options, ...files });
    const a = o.admission ?? {};
    const admission =
      'redis' in o
        ? AdmissionModule.register({ storage: 'redis', redis: o.redis, plainFifo: o.plainFifo, tokens: o.tokens, signer: requireSigner(a.signer), ...(a.signals ? { signals: a.signals } : {}), ...(a.funnel ? { funnel: a.funnel } : {}), ...(a.purchaseQuotas ? { purchaseQuotas: a.purchaseQuotas } : {}), ...(o.queueCounts ? { counts: o.queueCounts } : {}), ...entryRecord })
        : AdmissionModule.register({
            storage: 'memory',
            schedules: o.schedules,
            tokens: o.tokens,
            ...(a.store ? { store: a.store } : {}),
            ...(a.signer ? { signer: a.signer } : {}),
            ...(a.signals ? { signals: a.signals } : {}),
            ...(a.funnel ? { funnel: a.funnel } : {}),
            ...(a.priorityGrants ? { priorityGrants: a.priorityGrants } : {}),
            ...(a.bookingRestrictions ? { bookingRestrictions: a.bookingRestrictions } : {}),
            ...(a.purchaseQuotas ? { purchaseQuotas: a.purchaseQuotas } : {}),
            ...(o.queueCounts ? { counts: o.queueCounts } : {}),
            ...entryRecord,
          });
    const { store: verificationStore, ...v } = o.verification ?? {};
    const verification = 'redis' in o ? VerificationModule.register({ storage: 'redis', redis: o.redis, plainFifo: o.plainFifo, ...v }) : VerificationModule.register({ storage: 'memory', schedules: o.schedules, ...(verificationStore ? { store: verificationStore } : {}), ...v });
    const saleSuspension = SaleSuspensionModule.register(o.saleSuspension ?? ('redis' in o ? new RedisSaleSuspensionCopies(o.redis) : new MemorySaleSuspensionCopies()));
    // 팬 조회(SCR-066, F-06-5) 대기 참여 이력. 진입·입장 처리기가 전역 토큰으로 기록을 남긴다
    const fanRead = FanReadModule.register('redis' in o ? { redis: o.redis } : { memory: true });
    // 재평가 대기 격리(F-04-21-consume): 운영은 회차 슬롯 Redis, 시험은 메모리 저장소를 쓴다
    const reassess =
      'redis' in o
        ? ReassessModule.register({ storage: 'redis', redis: o.redis, ...(o.reassess?.clock ? { clock: o.reassess.clock } : {}) })
        : ReassessModule.register({ storage: 'memory', ...(o.reassess?.store ? { store: o.reassess.store } : {}), ...(o.reassess?.clock ? { clock: o.reassess.clock } : {}) });
    return { module: AppModule, imports: [entry, state, admission, verification, saleSuspension, fanRead, reassess, TurnAlertModule.register(o.turnAlerts)] };
  }
}

function requireSigner(s: AdmissionTokens | undefined): AdmissionTokens {
  if (!s) throw new Error('입장 토큰 서명기가 없다(운영 조립은 Es256AdmissionTokens.fromEnv를 넘긴다)');
  return s;
}
