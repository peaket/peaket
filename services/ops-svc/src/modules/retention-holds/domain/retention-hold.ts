// 보전 표시(ADR-0586, docs/data.md §6): 분쟁·수사가 끝날 때까지 주문·굿즈·소명의 개인정보를 기한이 지나도 지우지 않는다.
// 표시 자체는 purchase·core·ticket이 갖고 지울 때 본다. ops가 가진 기록(DATA_REQUEST·NOTICE)은 지울 때 이 원장을 바로 본다. ops는 누가 무슨 근거로 걸고 풀었는지와, 두 사람의 확인을 맡는다.
// ENTRY_RECORD는 회차 하나의 입장 기록 전부다. DATA_REQUEST는 자료 요청 하나의 대상자 값·원본·제출 파일·제공 대장이고, NOTICE는 게시물 통보의 공문 원본과 조치 결과서다
export const RETENTION_HOLD_TARGET_KINDS = ['ORDER', 'MERCH_ORDER', 'APPEAL', 'ENTRY_RECORD', 'DATA_REQUEST', 'NOTICE'] as const;
export type RetentionHoldTargetKind = (typeof RETENTION_HOLD_TARGET_KINDS)[number];
export const RETENTION_HOLD_REASONS = ['DISPUTE', 'INVESTIGATION'] as const;
export type RetentionHoldReason = (typeof RETENTION_HOLD_REASONS)[number];

/**
 * SETTING: 적었지만 서비스에 아직 닿지 않았다. ACTIVE: 걸렸다. RELEASE_REQUESTED: 풀자고 한 사람이 있고 표시는 그대로다.
 * RELEASING: 다른 사람이 확인했고 서비스에 아직 닿지 않았다. RELEASED: 풀렸다. REJECTED: 거는 사이에 이미 지워져 걸지 못했다.
 */
export const RETENTION_HOLD_STATUSES = ['SETTING', 'ACTIVE', 'RELEASE_REQUESTED', 'RELEASING', 'RELEASED', 'REJECTED'] as const;
export type RetentionHoldStatus = (typeof RETENTION_HOLD_STATUSES)[number];
/** 같은 기록에 하나만 있을 수 있는 상태. DB의 부분 유일 색인과 같다 */
export const RETENTION_HOLD_OPEN: readonly RetentionHoldStatus[] = ['SETTING', 'ACTIVE', 'RELEASE_REQUESTED', 'RELEASING'];

export interface RetentionHoldRecord {
  readonly holdId: string;
  readonly targetKind: RetentionHoldTargetKind;
  readonly targetId: string;
  readonly reason: RetentionHoldReason;
  /** 근거 문서 번호(사건 번호, 공문 번호) */
  readonly documentRef: string;
  readonly note: string;
  readonly status: RetentionHoldStatus;
  readonly createdBy: string;
  readonly createdAtMs: number;
  readonly releaseRequestedBy: string | null;
  readonly releaseRequestedAtMs: number | null;
  readonly releaseNote: string | null;
  readonly releaseConfirmedBy: string | null;
  readonly endedAtMs: number | null;
  readonly updatedAtMs: number;
  readonly version: number;
}

const YEAR_NOTICE = 1;

/** 건 지 꽉 찬 해 수(UTC 달력). 1년 [가정]이 지날 때마다 아직 필요한지 묻는다 */
export function retentionHoldYears(createdAtMs: number, nowMs: number): number {
  const from = new Date(createdAtMs);
  const now = new Date(nowMs);
  let years = now.getUTCFullYear() - from.getUTCFullYear();
  const anniversary = new Date(createdAtMs);
  anniversary.setUTCFullYear(from.getUTCFullYear() + years);
  if (anniversary.getTime() > nowMs) years -= 1;
  return Math.max(0, years);
}

export const isRetentionHoldOverdue = (h: Pick<RetentionHoldRecord, 'status' | 'createdAtMs'>, nowMs: number): boolean =>
  (h.status === 'ACTIVE' || h.status === 'RELEASE_REQUESTED') && retentionHoldYears(h.createdAtMs, nowMs) >= YEAR_NOTICE;

/** 줄바꿈 밖의 제어 문자와 양방향 제어 문자를 지운다. 목록에 보일 글이라 앞뒤 빈칸도 뗀다 */
export function cleanHoldText(raw: string): string {
  return raw.normalize('NFC').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '').trim();
}
