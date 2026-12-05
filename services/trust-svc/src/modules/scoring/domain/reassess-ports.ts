// 후보 소비·대기 격리의 포트(F-04-21-consume, OPS-250, docs/streaming.md §5.5·§9, docs/features/bot-defense.md §8).
// 도메인은 후보 검증·모드·중복 규칙만 두고, Redis·gRPC·Kafka·Avro는 어댑터가 맡는다(계획 §3.1).
/** 처리한 후보 eventKey를 기억하는 시간(10분). 효과를 낸 뒤에 표시한다 */
export const REASSESS_WINDOW_MS = 600_000;

export type ReassessPattern = 'DEVICE_SHARE' | 'BEHAVIOR_REPLAY';
export type ReassessMode = 'OFF' | 'SHADOW' | 'ENFORCE';

export interface TrustCandidate {
  readonly eventId: string;
  readonly pid: string;
  readonly pattern: ReassessPattern;
  readonly evidenceCount: number;
  readonly windowStartMs: number;
  readonly detectedAtMs: number;
  readonly eventKey: string;
}

export type IsolateResult = 'ISOLATED' | 'NOT_WAITING' | 'ALREADY_ISOLATED' | 'CAP_REACHED';

/** 재평가 모드의 원천. 값이 없거나 틀리면 SHADOW다 */
export interface ReassessModeSource {
  mode(): ReassessMode;
}

/** 처리한 후보 eventKey를 10분 기억한다. 효과를 낸 뒤에 mark한다 */
export interface CandidateDedupe {
  has(eventKey: string): Promise<boolean>;
  mark(eventKey: string): Promise<void>;
}

/** queue-svc IsolateWaiting. 실패는 던진다(묶음을 다시 쓴다) */
export interface WaitingIsolation {
  isolate(i: { eventId: string; pid: string; eventKey: string; pattern: ReassessPattern }): Promise<IsolateResult>;
}

export interface ReassessVerdict {
  readonly eventId: string;
  readonly pid: string;
  readonly category: 'CHALLENGED';
  readonly action: 'CHALLENGE' | 'NONE';
  readonly shadow: boolean;
  readonly occurredAtMs: number;
  /** 후보와 같은 값. 다시 처리해도 같은 판정 기록 키다 */
  readonly eventKey: string;
}

export interface ReassessVerdictSink {
  /** 텔레메트리 버퍼에 넣는다. 인코더 실패는 기존 규칙대로 버리고 센다 */
  record(v: ReassessVerdict): void;
}

export type CandidateSignalResult = 'shadow' | 'duplicate' | 'off' | 'isolated' | 'not_waiting' | 'already_isolated' | 'cap_reached';

export interface ReassessSignals {
  candidate(pattern: ReassessPattern, mode: ReassessMode, result: CandidateSignalResult): void;
  isolation(mode: ReassessMode, result: IsolateResult): void;
}

/** 후보 소비 유스케이스의 로거. 실패 로그에는 err.name·err.code만 싣는다(계획 §3.6) */
export interface ReassessLogger {
  info(fields: Record<string, unknown>, message: string): void;
  warn(fields: Record<string, unknown>, message: string): void;
}
