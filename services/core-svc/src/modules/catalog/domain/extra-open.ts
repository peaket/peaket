// 추가 오픈의 규칙과 기록(ADR-0707, SCR-075, docs/data.md event_extra_open). 순수 함수와 포트만 둔다.
import type { EventAuditStore } from './event-audit.js';
import { saleEndsAt } from './production.js';

/**
 * 추가 오픈 전에 새 입장을 멈추는 시간 [가정]. 입장 토큰의 최대 체류(45분, POL-009)와 같다:
 * 멈추기 직전에 들어온 사람의 구매 세션까지 모두 끝나야, 여는 순간 좌석 화면에 먼저 서 있는 사람이 없다.
 * 대기열·구매 서버는 이 값을 모르고 여기서 계산한 시각을 받는다
 */
export const EXTRA_OPEN_HOLD_MS = 45 * 60_000;
/** 등록할 때 적어도 남겨야 하는 시간 [가정]. 하루 전 이메일과 공연 상세가 미리 알릴 틈이다 */
export const EXTRA_OPEN_NOTICE_MS = 24 * 60 * 60_000;
/** 시각은 5분 단위로 고른다(처음 오픈과 같다) */
const EXTRA_OPEN_STEP_MS = 5 * 60_000;
/** 화면에 주는 지난 기록의 수 */
export const EXTRA_OPEN_LIST_MAX = 20;

export const EXTRA_OPEN_AUDIT_RECORD_TYPE = 'EVENT_EXTRA_OPEN_CHANGED';
export const EXTRA_OPEN_AUDIT_STORE = Symbol('EXTRA_OPEN_AUDIT_STORE');

export const admissionHoldFrom = (opensAt: Date): Date => new Date(opensAt.getTime() - EXTRA_OPEN_HOLD_MS);

/** 취소한 쪽 */
export type ExtraOpenSide = 'PARTNER' | 'PEAKET';

export interface ExtraOpenCancellation {
  at: Date;
  by: string;
  side: ExtraOpenSide;
  /** PEAKET이 취소할 때만 적는다 */
  reason: string | null;
}

/** event_extra_open 한 줄 */
export interface ExtraOpenRow {
  id: string;
  eventId: string;
  promoterId: string;
  opensAt: Date;
  createdBy: string;
  createdAt: Date;
  cancelled: ExtraOpenCancellation | null;
}

/** 등록이나 취소 한 번(event_extra_open_change 한 줄). ops 감사로 보낸다 */
export interface ExtraOpenChangeRow {
  id: string;
  extraOpenId: string;
  eventId: string;
  promoterId: string;
  change: 'SCHEDULED' | 'CANCELLED';
  opensAt: Date;
  reason: string | null;
  changedBy: string;
  changedByRole: 'partner_admin' | 'commander';
  changedAt: Date;
}
export type ExtraOpenAuditStore = EventAuditStore<ExtraOpenChangeRow>;

export type ExtraOpenProblem = { type: string; status: number; title: string; detail?: string };

/** 아직 열리지 않은 예정. 최근 것부터 준 목록에서 찾는다 */
export const upcomingExtraOpen = (rows: readonly ExtraOpenRow[], now: Date): ExtraOpenRow | undefined => rows.find((r) => r.cancelled === null && r.opensAt > now);

/** 위에서부터 먼저 걸리는 까닭 하나를 돌려준다. 다른 공연과의 간격과 정비 창은 부르는 쪽이 공연 등록과 같은 규칙으로 본다 */
export function checkExtraOpen(i: { isOnSale: boolean; status: string; openAt: Date; startsAt: Date; opensAt: Date; now: Date }): ExtraOpenProblem | undefined {
  const [opens, now] = [i.opensAt.getTime(), i.now.getTime()];
  if (!i.isOnSale || i.status === 'CANCELLED') return { type: 'extra-open-not-on-sale', status: 422, title: '판매 승인되어 이미 오픈한 회차만 추가 오픈을 정할 수 있습니다', detail: '판매 승인되어 팬에게 열린 회차만 추가 오픈을 정할 수 있습니다' };
  if (now < i.openAt.getTime()) return { type: 'extra-open-not-on-sale', status: 422, title: '판매 승인되어 이미 오픈한 회차만 추가 오픈을 정할 수 있습니다', detail: '아직 처음 오픈 전입니다. 처음 오픈이 지난 뒤에 추가 오픈을 정할 수 있습니다' };
  if (opens % EXTRA_OPEN_STEP_MS !== 0) return { type: 'extra-open-time-invalid', status: 422, title: '추가 오픈으로 정할 수 없는 시각입니다', detail: '5분 단위로 골라 주세요' };
  if (opens <= now + EXTRA_OPEN_NOTICE_MS) return { type: 'extra-open-time-invalid', status: 422, title: '추가 오픈으로 정할 수 없는 시각입니다', detail: '지금부터 24시간 뒤보다 늦은 시각을 골라 주세요' };
  if (opens >= saleEndsAt(i).getTime()) return { type: 'extra-open-time-invalid', status: 422, title: '추가 오픈으로 정할 수 없는 시각입니다', detail: '온라인 판매가 끝나는 시각보다 앞서야 합니다' };
  return undefined;
}

/** ops `POST /internal/v1/ops/audit-records` 본문. 같은 줄은 늘 같은 본문과 사건 키다 */
export function extraOpenAuditRecord(r: ExtraOpenChangeRow) {
  return {
    eventKey: `event-extra-open:${r.id}`,
    recordType: EXTRA_OPEN_AUDIT_RECORD_TYPE,
    recordId: r.id,
    occurredAt: r.changedAt,
    payload: {
      eventId: r.eventId,
      promoterId: r.promoterId,
      actorAccountId: r.changedBy,
      role: r.changedByRole,
      change: r.change,
      opensAt: r.opensAt.toISOString(),
      ...(r.reason === null ? {} : { reason: r.reason }),
    },
  } as const;
}
export type ExtraOpenAuditRecord = ReturnType<typeof extraOpenAuditRecord>;
