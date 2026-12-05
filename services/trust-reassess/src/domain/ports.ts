// 대기 중 재평가 작업자의 포트(docs/streaming.md §5.3·§5.4·§5.8, docs/features/bot-defense.md §8).
// 도메인은 순수 규칙만 두고, Redis 창·ClickHouse 원시 적재·Kafka 후보 발행은 어댑터가 맡는다.
// 날짜는 밀리초 수로 다루고 계약(ISO 글)으로 바꾸는 일은 발행 어댑터가 한다.

/** 재평가 창의 길이(10분). 정확히 이만큼 된 원소는 지운다(경계 포함, §5.3) */
export const WINDOW_MS = 600_000;

/** 후보 패턴(TrustCandidate.pattern) */
export type Pattern = 'DEVICE_SHARE' | 'BEHAVIOR_REPLAY';

/** 읽은 레코드의 위치. 오프셋은 2^53을 넘어도 잃지 않게 10진수 글이다 */
export interface SignalPosition {
  readonly topic: string;
  readonly partition: number;
  readonly offset: string;
}

/** 한 pid·한 패턴의 후보 씨앗. 후보 계약의 날짜 칸은 발행 어댑터가 ISO 글로 바꾼다 */
export interface CandidateSeed {
  readonly eventId: string;
  readonly pid: string;
  readonly pattern: Pattern;
  /** 문턱을 넘은 집합의 서로 다른 pid 수. 문턱 뒤 새 pid는 문턱 값(하한)이다 */
  readonly evidenceCount: number;
  readonly windowStartMs: number;
  readonly detectedAtMs: number;
}

export interface ReassessWindow {
  /**
   * 한 메시지를 키 하나에 원자적으로 넣고, 문턱을 넘으면 후보 씨앗을 돌려준다.
   * 같은 (partition, offset)을 다시 넣으면 넘음 표시 때의 후보 전체를 같은 windowStart로 돌려준다.
   * Redis·Lua 실패는 던진다(실행기가 묶음을 다시 쓴다).
   */
  offer(i: {
    readonly eventId: string;
    readonly pid: string;
    readonly pattern: Pattern;
    /** tr:ra:dev:{deviceRef}:{eventId} 또는 tr:ra:fp:{지문}:{eventId} */
    readonly key: string;
    readonly position: SignalPosition;
    readonly receivedAtMs: number;
  }): Promise<readonly CandidateSeed[]>;
}

/** 신뢰 원시 표(trust.behavior_raw) 한 행. 계약의 features는 글(JSON)로 보존한다 */
export interface BehaviorRawRow {
  readonly eventId: string;
  readonly eventKey: string;
  readonly pid: string;
  /** 없으면 '' */
  readonly deviceRef: string;
  readonly refMissing: boolean;
  /** LOBBY·EVENT_DETAIL만 온다 */
  readonly screen: string;
  /** 없으면 '' */
  readonly netClass: string;
  readonly asn: number | null;
  /** 계약 features만, 없으면 '' */
  readonly featuresJson: string;
  readonly tsMs: number;
  readonly receivedAtMs: number;
  readonly partition: number;
  readonly offset: string;
}

export interface BehaviorRawSink {
  /** 묶음 하나를 한 INSERT로 쓴다. token은 실행기의 묶음 중복 거르기 표시 */
  insert(rows: readonly BehaviorRawRow[], token: string): Promise<void>;
}

export interface CandidatePublisher {
  /** 발행 확인을 받은 뒤에만 돌아온다. 실패는 던진다(묶음을 다시 쓴다) */
  publish(candidates: readonly CandidateSeed[]): Promise<void>;
}

/** 실행기가 디코더에서 받는 값(레코드 이름·Kafka 키·스키마 ID·사건 값) */
export interface DecodedBehavior {
  readonly record: string;
  readonly key: string | null;
  readonly schemaId: number | null;
  readonly value: Readonly<Record<string, unknown>>;
}
