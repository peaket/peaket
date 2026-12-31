// 오픈 미루기의 규칙과 기록(ADR-0706, SCR-048, docs/data.md event_open_delay). 순수 함수와 포트만 둔다.
import type { EventAuditStore } from './event-audit.js';
import { saleEndsAt } from './production.js';

/** 오픈 1분 전부터는 미루지 못한다. 입장 서버가 그때부터 회차를 보기 시작하고, 새 시각이 모든 서버와 화면에 닿을 틈도 있어야 한다 [가정] */
export const OPEN_DELAY_CLOSE_MS = 60_000;
/** 새 오픈까지 적어도 남겨야 하는 시간 [가정]. 알림과 공연 상세가 새 시각을 보일 틈이다 */
export const OPEN_DELAY_NOTICE_MS = 10 * 60_000;
/** 오픈 시각은 5분 단위로 고른다 */
export const OPEN_DELAY_STEP_MS = 5 * 60_000;

export const OPEN_DELAY_AUDIT_RECORD_TYPE = 'EVENT_OPEN_DELAYED';
export const OPEN_DELAY_AUDIT_STORE = Symbol('OPEN_DELAY_AUDIT_STORE');

/** 오픈 미루기 한 번(event_open_delay 한 줄) */
export interface OpenDelayRow {
  id: string;
  eventId: string;
  promoterId: string;
  fromOpenAt: Date;
  toOpenAt: Date;
  reason: string;
  /** 파트너에게 어떻게 확인했는지. 판매 조건은 파트너의 것이라 묻지 않고 바꾸지 않는다(POL-037) */
  partnerConfirmation: string;
  changedBy: string;
  changedAt: Date;
}
export type OpenDelayAuditStore = EventAuditStore<OpenDelayRow>;

export type OpenDelayProblem = { type: string; status: number; title: string; detail?: string };

/** 위에서부터 먼저 걸리는 까닭 하나를 돌려준다. 다른 공연과의 간격과 정비 창은 부르는 쪽이 공연 등록과 같은 규칙으로 본다 */
export function checkOpenDelay(i: { isOnSale: boolean; status: string; openAt: Date; startsAt: Date; toOpenAt: Date; now: Date }): OpenDelayProblem | undefined {
  const [open, to, now] = [i.openAt.getTime(), i.toOpenAt.getTime(), i.now.getTime()];
  if (!i.isOnSale || i.status === 'CANCELLED') return { type: 'open-delay-not-on-sale', status: 422, title: '판매 승인되어 팬에게 열린 회차만 오픈을 미룰 수 있습니다' };
  if (now >= open - OPEN_DELAY_CLOSE_MS) return { type: 'open-delay-closed', status: 409, title: '오픈이 1분 안으로 남았거나 이미 열려 미룰 수 없습니다', detail: '오픈이 1분 안으로 남았거나 이미 열려 미룰 수 없습니다. 입장 일시정지를 쓰세요' };
  if (to <= open || to % OPEN_DELAY_STEP_MS !== 0) return { type: 'open-delay-time-invalid', status: 422, title: '미룰 수 없는 오픈 시각입니다', detail: '지금 오픈보다 늦은 시각을 5분 단위로 골라 주세요' };
  if (to < now + OPEN_DELAY_NOTICE_MS) return { type: 'open-delay-time-invalid', status: 422, title: '미룰 수 없는 오픈 시각입니다', detail: '지금부터 10분 뒤보다 늦은 시각을 골라 주세요' };
  if (to >= saleEndsAt(i).getTime()) return { type: 'open-delay-time-invalid', status: 422, title: '미룰 수 없는 오픈 시각입니다', detail: '온라인 판매가 끝나는 시각보다 앞서야 합니다' };
  return undefined;
}

/** ops `POST /internal/v1/ops/audit-records` 본문. 같은 줄은 늘 같은 본문과 사건 키다 */
export function openDelayAuditRecord(r: OpenDelayRow) {
  return {
    eventKey: `event-open-delay:${r.id}`,
    recordType: OPEN_DELAY_AUDIT_RECORD_TYPE,
    recordId: r.id,
    occurredAt: r.changedAt,
    payload: {
      eventId: r.eventId,
      promoterId: r.promoterId,
      actorAccountId: r.changedBy,
      role: 'commander' as const,
      fromOpenAt: r.fromOpenAt.toISOString(),
      toOpenAt: r.toOpenAt.toISOString(),
      reason: r.reason,
      partnerConfirmation: r.partnerConfirmation,
    },
  } as const;
}
export type OpenDelayAuditRecord = ReturnType<typeof openDelayAuditRecord>;
