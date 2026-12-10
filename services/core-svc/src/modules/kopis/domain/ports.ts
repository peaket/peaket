// 공연예술통합전산망 1일 전송의 포트(ADR-0433 결정 2·4·6·7·8, 계획 docs/review/plans/F-07-16.md §3.1).
import type { KopisDailyReport, KopisEventFacts, LedgerDayTotals } from './daily-report.js';
import type { KopisOnsaleOpen } from './onsale-deferral.js';

/** 대사가 끝난 원장 읽기. 그날 대사가 모든 결제사에서 끝났으면 회차별 합, 아니면 PENDING(실제 어댑터는 남긴 몫 G-1) */
export interface ReconciledLedger {
  day(reportDate: string): Promise<{ status: 'RECONCILED'; events: LedgerDayTotals[] } | { status: 'PENDING' }>;
}

/** 공연 쪽 항목. 모르는 회차는 돌려주지 않는다 */
export interface KopisCatalogFacts {
  facts(eventIds: readonly string[]): Promise<Map<string, KopisEventFacts>>;
}

export type KopisGatewayFailure = 'UNAVAILABLE' | 'TIMEOUT' | 'REDIRECT' | 'REJECTED' | 'BAD_RESPONSE';
/** 전산망 보내기 결과. 실패는 던지지 않고 code로 준다(모두 다시 할 실패) */
export type KopisSendResult = { ok: true; receiptId: string } | { ok: false; code: KopisGatewayFailure };

export interface KopisGateway {
  send(report: KopisDailyReport): Promise<KopisSendResult>;
}

/** CS 처리함 건(KOPIS_REPORT_FAILED). 첫 구현은 로그 어댑터(남긴 몫 G-2). 실패하면 던진다 */
export interface KopisOverdueCases {
  raise(o: { reportDate: string; eventId: string }): Promise<void>;
}

/** 온세일 일정(catalog 판매 오픈 목록). [from, to)에 든 오픈 */
export interface KopisOnsaleSchedule {
  listOnsaleOpens(from: Date, to: Date, limit: number): Promise<readonly KopisOnsaleOpen[]>;
}

export type KopisReportStatus = 'SENT' | 'FAILED' | 'RETRYING';
/** 보낼 수 없던 까닭: 게이트웨이 실패, 본문 거부(REJECTED), 공연 쪽 항목 없음(NO_FACTS) */
export type KopisFailureCode = KopisGatewayFailure | 'NO_FACTS';

/** 전송 기록 한 줄(kopis_report) */
export interface KopisReportRow {
  reportDate: string;
  eventId: string;
  payloadHash: string;
  status: KopisReportStatus;
  attempts: number;
  sentAt: Date | null;
  firstFailedAt: Date | null;
  lastError: string | null;
  overdueRaisedAt: Date | null;
  onsaleDeferredSince: Date | null;
}

export interface KopisAttempt {
  reportDate: string;
  eventId: string;
  payloadHash: string;
  at: Date;
  /** undefined면 성공 */
  failure: KopisFailureCode | undefined;
}

export interface KopisReportStore {
  /** [from, to] 날짜의 기록 */
  rowsBetween(from: string, to: string): Promise<KopisReportRow[]>;
  /**
   * 시도 하나를 남긴다(없으면 만든다). 시도 수 +1. 성공이면 SENT·sent_at, 실패면 RETRYING(이미 FAILED면 FAILED)·first_failed_at(처음만)·last_error.
   * 남긴 뒤의 줄을 돌려준다
   */
  recordAttempt(a: KopisAttempt): Promise<KopisReportRow>;
  /** 하루 넘김 표시: SENT가 아니고 아직 표시하지 않은 줄을 FAILED·overdue_raised_at으로 */
  markOverdue(reportDate: string, eventId: string, at: Date): Promise<void>;
  /** 온세일 미룸 시작을 그날 SENT가 아닌 줄에 남긴다 */
  markDeferred(reportDate: string, eventIds: readonly string[], since: Date): Promise<void>;
  /** through 이전(포함) 날짜 가운데 SENT가 아닌 줄이 있는 날, 최근 날부터 */
  unsentDatesThrough(through: string): Promise<string[]>;
}

/** 멈춤 판정의 근거(ADR-0448 결정 B3). 멈춤일 때만 판 번호·명령 ID가 있다. 모르면 없다 */
export interface KopisPauseVerdict {
  readonly paused: boolean;
  /** 멈춤 설정의 판 번호(occurredAt, ms) */
  readonly version?: number;
  /** 멈춤을 낸 명령 ID */
  readonly commandId?: string;
}

/**
 * 명령 9 멈춤 포트(ADR-0445 결정 4·5, ADR-0448 결정 B3). 실행 시작에 한 번 묻는다. 첫 읽기를 한도까지 기다린 뒤 답하고, 모르면 멈추지 않는다(false).
 * 던지지 않는다. signal이 끊기면 기다림을 그만두고 false로 끝난다(부른 쪽이 signal을 다시 본다)
 */
export interface KopisPause {
  paused(signal?: AbortSignal): Promise<boolean>;
  /** 판 번호·명령 ID까지 주는 판정. 없는 구현은 paused()만 쓴다(6일 경보를 세지 않는다) */
  verdict?(signal?: AbortSignal): Promise<KopisPauseVerdict>;
}
