// 수요 예측 모듈의 포트(ADR-0416). 도메인·응용은 core HTTP·ClickHouse·PostgreSQL·수집 폴더를 모르고 이 계약만 안다.
import type { ForecastHistoryRow, ForecastRecord, ForecastTrigger, ShowScale } from './demand-forecast.js';

/** core가 넘기는 회차 입력(ADR-0078 결정 1 '구독 수는 core-svc가 회차별 수만 넘긴다'). 계정 없음 */
export interface DemandInputs {
  readonly subscribers: number;
  /** 판매 승인 전이면 null */
  readonly currentScale: ShowScale | null;
}

/** core 내부 GET /internal/v1/events/{eventId}/demand-inputs. 없는 회차는 undefined, 읽기 실패는 DemandSourceUnavailable */
export interface DemandInputsSource {
  inputs(eventId: string): Promise<DemandInputs | undefined>;
}

/** 골드 뷰 mtr_demand_ratio에서 이 회차를 뺀, 구독 수가 [low, high]인 지난 회차. 읽기 실패는 DemandSourceUnavailable */
export interface DemandRatioHistory {
  similar(q: { eventId: string; low: number; high: number }): Promise<readonly ForecastHistoryRow[]>;
}

/** 새 줄을 쓸 조건: since 뒤에 (sameTrigger면 같은 계기의, 아니면 아무) 줄이 없을 때만 쓴다 */
export interface RecordGuard {
  readonly sinceMs: number;
  readonly sameTrigger: boolean;
}

/** ops demand_forecast 저장소(0059) */
export interface DemandForecastStore {
  /** 그 회차의 가장 최근 줄(trigger를 주면 그 계기만) */
  latest(eventId: string, trigger?: ForecastTrigger): Promise<ForecastRecord | undefined>;
  /** 조건이 맞을 때만 넣는다. 넣었으면 true. 같은 회차의 판정과 넣기는 겹치지 않는다(파드 여럿) */
  recordUnless(row: ForecastRecord, guard: RecordGuard): Promise<boolean>;
  /** 그 회차의 줄 전부(계산 시각 순) */
  listForEvent(eventId: string): Promise<readonly ForecastRecord[]>;
}

/** 분석 수집(analytics §3.2 brz_ops_forecast). 회차의 예측 줄을 한 파일로 쓴다 */
export interface ForecastIntake {
  write(eventId: string, rows: readonly ForecastRecord[], atMs: number): Promise<void>;
}

/** 승인된 회차의 오픈 일정(core 내부 onsale-opens). 200행을 넘는 구간이면 TooManyOnsaleOpens */
export interface OnsaleOpensSource {
  opensBetween(fromMs: number, untilMs: number): Promise<readonly { readonly eventId: string; readonly opensAtMs: number }[]>;
}

/** 원천(core·ClickHouse)을 읽지 못했다. 조회는 503 dependency-unavailable로 답한다 */
export class DemandSourceUnavailable extends Error {
  constructor(message = 'demand forecast source unavailable') {
    super(message);
    this.name = 'DemandSourceUnavailable';
  }
}

/** core onsale-opens가 행 상한으로 거절한 구간(구간을 나눠 다시 묻는다) */
export class TooManyOnsaleOpens extends Error {
  constructor() {
    super('onsale-opens too many rows');
    this.name = 'TooManyOnsaleOpens';
  }
}
