// F-06-9 CS 처리함의 알림 미도달 건 목록(notify §4.10.1, ADR-0389, d5 §7.6).
// 공개 관제 API는 ops-svc가 권한·감사·화면을 맡고, core-svc 내부 HTTP GET /internal/v1/notify/deliveries가 이 목록을 만든다.
// 원장(notification_delivery)은 받는 주소·전화번호를 두지 않으므로, 가린 받는 사람은 identity 받는 사람 묶음 조회로 그때 만든다.
// 원문 이메일·전화번호는 응답·로그에 싣지 않는다. 조회가 실패해도 목록은 그대로 주고 그 칸만 비운다.
// F-06-9-queue: 한 줄마다 그 배송의 CS 건 열기 상태(csCaseQueue)를 붙이고, DEAD 대기열 행을 되돌리는 다시 열기를 둔다
// (notify §4.10.1 'CS 건 열기 대기열의 보이기·다시 열기'). 권한·감사는 ops-svc가 맡고 여기는 내부 토큰 뒤의 저장소 동작뿐이다.
import { type Clock, systemClock } from '@peaket/platform';
import { z } from 'zod';
import { NOTIFY_MAX_ATTEMPTS, type DeliveryStatus } from '../domain/fan-notify.js';
import type { DeliveryListQuery, FanNotifyStore, NotifyCsCaseRequeueResult, RecipientDirectory } from '../domain/fan-notify-ports.js';
import type { NotifyCsCaseJobStatus } from '../domain/fan-notify-records.js';

export const DELIVERY_LIST_LIMIT_DEFAULT = 50;
export const DELIVERY_LIST_LIMIT_MAX = 100;
/** 화면의 '알림 미도달 건' 기본 거르기. SENT·DELIVERED는 다시 보낼 수 없어 뺀다(접수 뒤 잔액 부족으로 거절된 것만 함께 준다) */
export const UNDELIVERED_STATUSES: readonly DeliveryStatus[] = ['FAILED', 'DEAD', 'EXPIRED'];
export const DELIVERY_LIST_STATUSES: readonly DeliveryStatus[] = ['PENDING', 'SENT', 'FAILED', 'DEAD', 'EXPIRED'];

export type NotifyDeliveryListCode = 'INVALID_QUERY' | 'INVALID_CURSOR';

export class NotifyDeliveryListProblem extends Error {
  constructor(
    readonly code: NotifyDeliveryListCode,
    message: string,
  ) {
    super(message);
    this.name = 'NotifyDeliveryListProblem';
  }
}

export interface NotificationDeliveryItemView {
  deliveryId: string;
  kind: string;
  channel: string;
  requestedChannel: string;
  status: string;
  providerStatus: string | null;
  providerResultCode: string | null;
  /** 가린 받는 사람(이메일 첫 글자·휴대폰 끝 네 자리). 웹 푸시·조회 실패는 null */
  recipientMasked: string | null;
  /** 원장에 남는 마지막 시도 횟수. 영구 실패 1, DEAD는 상한(6)이다. 재시도 중 작업은 원장에 없다 */
  attempts: number;
  lastAttemptAt: string;
  resendNo: number;
  /** 주문 ID 끝 네 자리만. 원문 주문 ID는 화면에 싣지 않는다 */
  orderIdMasked: string;
  /** 그 배송의 CS 건 열기 대기열 상태. 다시 보낸 배송은 원래 배송의 행이고, 행이 없으면 null이다 */
  csCaseQueue: NotifyCsCaseJobStatus | null;
}

export interface NotificationDeliveryPageView {
  items: NotificationDeliveryItemView[];
  nextCursor: string | null;
}

/** 내부 응답 계약(ASVS 15.3.1). 공개 계약이 아니라 ops-svc와의 내부 모양이다 */
export const NotificationDeliveryItemSchema = z.object({
  deliveryId: z.uuid(),
  kind: z.string(),
  channel: z.string(),
  requestedChannel: z.string(),
  status: z.string(),
  providerStatus: z.string().nullable(),
  providerResultCode: z.string().nullable(),
  recipientMasked: z.string().nullable(),
  attempts: z.int(),
  lastAttemptAt: z.iso.datetime(),
  resendNo: z.int(),
  orderIdMasked: z.string(),
  csCaseQueue: z.enum(['PENDING', 'RETRYING', 'DONE', 'DEAD']).nullable(),
});
export const NotificationDeliveryPageSchema = z.object({ items: z.array(NotificationDeliveryItemSchema), nextCursor: z.string().nullable() });

/**
 * 내부 다시 열기 202 본문. 공개 계약은 {status} 하나이고, result는 ops-svc 감사가 REQUEUED와 ALREADY_PENDING을 가르는 내부 칸이다
 * (notify §4.10.1 'CS 건 열기 대기열의 보이기·다시 열기')
 */
export const NotificationCsCaseRequeueResponse = z.object({ status: z.literal('PENDING'), result: z.enum(['REQUEUED', 'ALREADY_PENDING']) });
export type NotificationCsCaseRequeueView = z.output<typeof NotificationCsCaseRequeueResponse>;

export interface NotificationDeliveriesDeps {
  readonly store: FanNotifyStore;
  /** 가린 받는 사람을 만들 때만 쓴다. 없거나 실패하면 recipientMasked는 null이다 */
  readonly recipients?: RecipientDirectory;
  /** 다시 열기의 지금 시각. 없으면 시스템 시계 */
  readonly clock?: Clock;
  readonly log?: (line: Record<string, unknown>) => void;
}

interface DeliveryCursor {
  v: 1;
  s: number;
  d: string;
}

/** 이름 가림(이메일 앞부분). 서버는 원문을 주지 않고 이 값만 준다 */
function maskEmail(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const at = value.lastIndexOf('@');
  if (at <= 0) return '****';
  const local = [...value.slice(0, at)];
  const domain = value.slice(at + 1);
  return `${local[0]}${'*'.repeat(Math.min(3, Math.max(1, local.length - 1)))}@${domain}`;
}

/** 휴대폰 번호 가림: 끝 네 자리만 남긴다(notify §4.10.1의 가린 값) */
function maskPhone(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const digits = value.replace(/\D/g, '');
  if (digits.length === 0) return null;
  return digits.length < 4 ? '****' : `****${digits.slice(-4)}`;
}

/** 주문 ID 가림: 끝 네 자리만. 짧은 값은 통째로 가린다 */
function maskOrderId(value: string): string {
  return value.length > 4 ? `****${value.slice(-4)}` : '****';
}

export function encodeDeliveryCursor(row: { sentAt: Date; deliveryId: string }): string {
  return Buffer.from(JSON.stringify({ v: 1, s: row.sentAt.getTime(), d: row.deliveryId } satisfies DeliveryCursor), 'utf8').toString('base64url');
}

export function decodeDeliveryCursor(raw: string): DeliveryCursor {
  try {
    const value = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Partial<DeliveryCursor>;
    if (value.v !== 1 || typeof value.s !== 'number' || !Number.isSafeInteger(value.s) || typeof value.d !== 'string' || value.d === '') throw new Error('bad');
    return value as DeliveryCursor;
  } catch {
    throw new NotifyDeliveryListProblem('INVALID_CURSOR', '커서가 올바르지 않습니다');
  }
}

export interface NotificationDeliveryListQuery {
  readonly status?: string | undefined;
  readonly limit?: number | undefined;
  readonly cursor?: string | undefined;
}

/** 내부 목록의 입력을 본다. 모르는 상태·범위 밖 limit은 400, 잘못된 커서는 400이다 */
export function deliveryListQueryOf(q: NotificationDeliveryListQuery): { statuses: readonly DeliveryStatus[]; includeBalanceRejected?: true; limit: number; after?: { sentAtMs: number; deliveryId: string } } {
  if (q.status !== undefined && !(DELIVERY_LIST_STATUSES as readonly string[]).includes(q.status)) {
    throw new NotifyDeliveryListProblem('INVALID_QUERY', '모르는 배송 상태입니다');
  }
  const limit = q.limit ?? DELIVERY_LIST_LIMIT_DEFAULT;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > DELIVERY_LIST_LIMIT_MAX) throw new NotifyDeliveryListProblem('INVALID_QUERY', 'limit은 1~100입니다');
  const statuses = q.status === undefined ? UNDELIVERED_STATUSES : [q.status as DeliveryStatus];
  const after = q.cursor === undefined || q.cursor === '' ? undefined : (() => {
    const c = decodeDeliveryCursor(q.cursor);
    return { sentAtMs: c.s, deliveryId: c.d };
  })();
  return { statuses, ...(q.status === undefined ? { includeBalanceRejected: true as const } : {}), limit, ...(after ? { after } : {}) };
}

export class NotificationDeliveries {
  constructor(private readonly d: NotificationDeliveriesDeps) {}

  /** 조건에 맞는 배송 한 쪽. 다음 쪽이 있으면 마지막 행으로 만든 커서를 준다 */
  async list(q: NotificationDeliveryListQuery): Promise<NotificationDeliveryPageView> {
    const query = deliveryListQueryOf(q);
    // 한 행 더 읽어 다음 쪽이 있는지 본다(원장에 전체 건수를 세지 않는다)
    const rows = await this.d.store.listDeliveriesForOps({ ...query, limit: query.limit + 1 } satisfies DeliveryListQuery);
    const page = rows.slice(0, query.limit);
    const [recipientMasks, csCaseStates] = await Promise.all([this.#recipientMasks(page), this.#csCaseStates(page)]);
    const view = page.map((row) => {
      const deliveryId = row.deliveryId!;
      return {
        deliveryId,
        kind: row.kind,
        // 원장은 실제 채널 LMS를 적지만 이 내부 응답의 계약 enum은 아직 SMS까지다. 화면 계약을 바꾸지 않고 여기서 접는다
        channel: row.channel === 'LMS' ? 'SMS' : row.channel,
        requestedChannel: (row.requestedChannel ?? row.channel) === 'LMS' ? 'SMS' : (row.requestedChannel ?? row.channel),
        status: row.status,
        providerStatus: row.providerStatus ?? null,
        providerResultCode: row.providerResultCode ?? null,
        recipientMasked: recipientMasks.get(deliveryId) ?? null,
        attempts: row.status === 'DEAD' ? NOTIFY_MAX_ATTEMPTS : 1,
        lastAttemptAt: row.sentAt.toISOString(),
        resendNo: row.resendNo ?? 0,
        orderIdMasked: maskOrderId(row.targetId),
        csCaseQueue: csCaseStates.get(row.resendOf ?? deliveryId) ?? null,
      } satisfies NotificationDeliveryItemView;
    });
    const last = page.at(-1);
    const nextCursor = rows.length > query.limit && last ? encodeDeliveryCursor({ sentAt: last.sentAt, deliveryId: last.deliveryId! }) : null;
    return { items: view, nextCursor };
  }

  /**
   * DEAD 대기열 행만 되돌린다. 처리 중이면 그대로 202, DONE이면 ALREADY_DONE(409), 행이 없으면 NOT_FOUND(404)다.
   * 다음 바퀴에 발송 워커가 같은 event_key로 ops 입구를 다시 부르므로 건이 둘 생기지 않는다
   */
  async requeueCsCase(deliveryId: string): Promise<NotifyCsCaseRequeueResult> {
    const now = new Date((this.d.clock ?? systemClock).now());
    const result = await this.d.store.requeueCsCase(deliveryId, now);
    this.d.log?.({ kind: 'notify-cs-case-requeue', deliveryId, result });
    return result;
  }

  /** 한 쪽의 대기열 상태를 한 번에 읽는다(N+1 없음). 다시 보낸 배송은 원래 배송 ID(event_key 규칙)로 본다 */
  async #csCaseStates(rows: readonly { deliveryId?: string | undefined; resendOf?: string | undefined }[]): Promise<ReadonlyMap<string, NotifyCsCaseJobStatus>> {
    const ids = [...new Set(rows.map((r) => r.resendOf ?? r.deliveryId).filter((id): id is string => id !== undefined))];
    if (ids.length === 0) return new Map();
    return this.d.store.csCaseQueueStates(ids);
  }

  /** 채널별 가린 받는 사람. 받는 사람 조회가 실패하면 빈 map이고 목록은 그대로 준다 */
  async #recipientMasks(rows: readonly { deliveryId?: string | undefined; accountId: string; channel: string }[]): Promise<Map<string, string | null>> {
    const out = new Map<string, string | null>();
    if (!this.d.recipients || rows.length === 0) return out;
    const accountIds = [...new Set(rows.map((r) => r.accountId))];
    let byAccount: Map<string, { email?: string | null; phone?: string | null }>;
    try {
      const recipients = await this.d.recipients.getMany(accountIds, true, true);
      byAccount = new Map(recipients.map((r) => [r.accountId, r]));
    } catch (e) {
      this.d.log?.({ kind: 'notify-delivery-list-recipient-unavailable', accounts: accountIds.length, error: e instanceof Error ? e.name : 'unknown' });
      return out;
    }
    for (const row of rows) {
      const recipient = byAccount.get(row.accountId);
      const masked = row.channel === 'EMAIL' ? maskEmail(recipient?.email) : row.channel === 'ALIMTALK' || row.channel === 'SMS' || row.channel === 'LMS' ? maskPhone(recipient?.phone) : null;
      if (row.deliveryId) out.set(row.deliveryId, masked);
    }
    return out;
  }
}
