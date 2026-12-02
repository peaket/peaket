// F-10-2 이미지 작업 원장 상태 전이(계획 docs/review/plans/F-10-2.md §3·§5, HOT-200,
// ADR-0148 결정 8, ADR-0257 결정 2). 순수 함수라 DB·시계를 모른다.
export type ImageJobKind = 'PRODUCTION' | 'HOME_BANNER' | 'REVIEW_PHOTO' | 'CLEANUP';
export type ImageJobStatus = 'PENDING' | 'SCANNING' | 'RETRYING' | 'DONE' | 'DEAD';
export type ImageJobOutcome = 'ACCEPTED' | 'REJECTED' | 'SCAN_PENDING' | 'UNAVAILABLE' | 'CLEANUP_DONE';

export interface ImageJobRecord {
  id: string;
  sourceKey: string;
  kind: ImageJobKind;
  status: ImageJobStatus;
  attempts: number;
  nextAttemptAt: Date | null;
  leaseUntil: Date | null;
  resultStatus: 'ACCEPTED' | 'REJECTED' | 'DELETED' | null;
  width: number | null;
  height: number | null;
  derivativeKeys: string[];
  rejectReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** 작업 원장 저장소(어댑터가 구현한다). 작업 워커·요청 경로가 같은 표를 본다 */
export const IMAGE_JOB_STORE = Symbol('IMAGE_JOB_STORE');

export interface ImageJobStore {
  /** 같은 원본 키는 한 번만 적는다(멱등). */
  enqueue(record: { sourceKey: string; kind: ImageJobKind; derivativeKeys?: string[] }, now: Date): Promise<ImageJobRecord | undefined>;
  find(sourceKey: string): Promise<ImageJobRecord | undefined>;
  /**
   * 작업을 쓴다. leaseUntil을 주면 그 lease를 아직 쥐고 있을 때만 쓴다(늦은 저장이 다른 파드 결과를 덮지 않게, IR-08).
   * 쓴 행이 없으면 false다.
   */
  save(record: ImageJobRecord, leaseUntil?: Date): Promise<boolean>;
  leaseDue(now: Date, limit: number, leaseMs: number): Promise<ImageJobRecord[]>;
  /**
   * 아직 처리할 수 없는 작업을 미리 적는다(홈 배너 올리기 첫 단계). next_attempt_at을 비워 두어 작업 워커가 집지 않는다.
   * 같은 원본 키가 이미 있으면 그 행을 돌려준다.
   */
  reserve(record: { id: string; sourceKey: string; kind: ImageJobKind; now: Date }): Promise<ImageJobRecord | undefined>;
  /** 미리 적은 작업을 지금 집을 수 있게 한다(올리기 둘째 단계). 바뀐 행이 없으면 false */
  activate(sourceKey: string, now: Date): Promise<boolean>;
  /** 첫 시도 처리 결과를 받지 않기로 확정한다(게시에 쓸 수 없는 이미지). 이미 DONE이어도 REJECTED로 바꾼다 */
  reject(sourceKey: string, reason: string, now: Date): Promise<void>;
}

export interface NextImageJobState {
  status: ImageJobStatus;
  attempts: number;
  nextAttemptAt?: Date;
  resultStatus?: 'ACCEPTED' | 'REJECTED' | 'DELETED';
}

export const SCAN_PENDING_RETRY_MS = 60_000;
export const UNAVAILABLE_RETRY_MS = 5_000;
export const IMAGE_JOB_MAX_ATTEMPTS = 10;

/** 한 번 집은 작업의 다음 상태. DONE·DEAD는 nextAttemptAt을 두지 않는다(지운다). */
export function nextImageJobState(input: { status: ImageJobStatus; attempts: number; outcome: ImageJobOutcome; now: Date }): NextImageJobState {
  const retry = input.outcome === 'SCAN_PENDING' || input.outcome === 'UNAVAILABLE';
  if (retry && input.attempts >= IMAGE_JOB_MAX_ATTEMPTS) return { status: 'DEAD', attempts: input.attempts };
  const attempts = input.attempts + (retry ? 1 : 0);
  if (input.outcome === 'ACCEPTED') return { status: 'DONE', attempts, resultStatus: 'ACCEPTED' };
  if (input.outcome === 'REJECTED') return { status: 'DONE', attempts, resultStatus: 'REJECTED' };
  if (input.outcome === 'CLEANUP_DONE') return { status: 'DONE', attempts, resultStatus: 'DELETED' };
  return {
    status: 'RETRYING',
    attempts,
    nextAttemptAt: new Date(input.now.getTime() + (input.outcome === 'SCAN_PENDING' ? SCAN_PENDING_RETRY_MS : UNAVAILABLE_RETRY_MS)),
  };
}
