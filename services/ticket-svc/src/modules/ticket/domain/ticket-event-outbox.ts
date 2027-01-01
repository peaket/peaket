// 발권·무효(F-04-23, ADR-0670)와 GAT-180 입장 스캔·입장 기록 마감의 trade.tickets Outbox 값(offline-gate §7.1·§7.3, docs/api/avro/peaket/trade/TicketEvent.avsc).
// 이상 표시(SCAN_FLAGGED·SCAN_FLAG_RESOLVED)와 양도 회수(TICKET_RECLAIMED, ADR-0689), 종이로 바꾸기(EXCHANGED_TO_PAPER, ADR-0722)도 여기서 만든다.
// 같은 사건을 다시 만들면 같은 eventKey를 쓴다(ADR-0052·ADR-0357 결정 6): ISSUED·REFUNDED·VOIDED·EXCHANGED_TO_PAPER는 표 ID, ENTRY_SCANNED는 스캔 ID, ENTRY_CLOSED는 회차 ID,
// SCAN_FLAGGED는 표시 ID, SCAN_FLAG_RESOLVED는 표시 ID와 결과, TICKET_RECLAIMED는 승인 ID가 업무 키다.
// ENTRY_CLOSED는 회차 사건이라 티켓 칸이 없으므로 계약의 필수 문자열 칸을 빈 값으로 둔다(분석은 회차·시각만 쓴다).
import { createHash } from 'node:crypto';
import { TRANSFER_EVENT_TOPIC, type TransferEventCodec, type TransferOutboxMessage } from './transfer-events.js';

export type EntryScanResult = 'PASS' | 'REJECT' | 'CHECK';
export type EntryScanDirection = 'IN' | 'OUT';

export interface EntryScannedRecord {
  readonly scanId: string;
  readonly ticketId: string;
  readonly eventId: string;
  /** 티켓을 모르면(UNKNOWN_TICKET) 빈 값 */
  readonly orderId: string;
  /** 티켓을 모르면(UNKNOWN_TICKET) 빈 값 */
  readonly accountId: string;
  readonly scanResult: EntryScanResult;
  /** scanResult가 REJECT일 때만 싣는다(계약 x-present-when) */
  readonly reason?: string;
  readonly gateZone: string;
  readonly direction: EntryScanDirection;
  /** 보정한 스캔 시각(offline-gate §7.1) */
  readonly scannedAtMs: number;
  /** 서버가 기록을 받은 시각 */
  readonly occurredAtMs: number;
}

/** 표를 만들었다, 입장 시작 전에 취소됐다, 무효가 됐다 */
export type TicketLifecycleType = 'ISSUED' | 'REFUNDED' | 'VOIDED';

/** 만들거나 끝낸 표 한 장 */
export interface TicketLifecycleRecord {
  readonly ticketId: string;
  readonly eventId: string;
  readonly orderId: string;
  /** 종이 표는 주인 계정이 없다(ADR-0648) */
  readonly accountId: string | null;
  /** 초대권이면 참. 분석이 유료 표와 나눠 센다(ADR-0713) */
  readonly invitation?: boolean;
}

export interface EntryClosedRecord {
  readonly eventId: string;
  readonly closedAtMs: number;
}

/** 한 표에 생긴 일. 이상 표시와 양도 회수가 쓴다 */
export interface TicketIncidentRecord extends TicketLifecycleRecord {
  readonly occurredAtMs: number;
}

export type TicketEventType = TicketLifecycleType | 'ENTRY_SCANNED' | 'ENTRY_CLOSED' | 'SCAN_FLAGGED' | 'SCAN_FLAG_RESOLVED' | 'TICKET_RECLAIMED' | 'EXCHANGED_TO_PAPER';

const jsonCodec: TransferEventCodec = { encode: (message) => new TextEncoder().encode(JSON.stringify(message)) };

/** '<레코드>:<사건 종류>:<업무 키>'의 SHA-256 앞 16바이트를 UUID 버전 8·변형 RFC 9562로 맞춘다 */
export function ticketEventKeyOf(type: TicketEventType, identity: string): string {
  const h = createHash('sha256').update(`TicketEvent:${type}:${identity}`, 'utf8').digest();
  h[6] = (h[6]! & 0x0f) | 0x80;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/** 발권·무효·입장 스캔·입장 기록 마감을 trade.tickets 한 행씩으로 만든다. 키는 회차 ID다 */
export class TicketEventOutbox {
  constructor(private readonly d: { readonly codec?: TransferEventCodec } = {}) {}

  /** 표마다 하나. 표는 한 번 만들고 한 번만 환급되거나 무효가 되므로 종류와 표 ID가 곧 사건의 이름이다 */
  lifecycle(type: TicketLifecycleType, tickets: readonly TicketLifecycleRecord[], occurredAtMs: number): readonly TransferOutboxMessage[] {
    return tickets.flatMap((t) =>
      this.#messages({
        ticketId: t.ticketId,
        eventId: t.eventId,
        orderId: t.orderId,
        accountId: t.accountId ?? '',
        type,
        scanId: null,
        scanResult: null,
        reason: null,
        gateZone: null,
        direction: null,
        scannedAt: null,
        occurredAt: occurredAtMs,
        eventKey: ticketEventKeyOf(type, t.ticketId),
        ...(t.invitation ? { admission: 'INVITATION' } : {}),
      }),
    );
  }

  entryScanned(e: EntryScannedRecord): readonly TransferOutboxMessage[] {
    return this.#messages({
      ticketId: e.ticketId,
      eventId: e.eventId,
      orderId: e.orderId,
      accountId: e.accountId,
      type: 'ENTRY_SCANNED',
      scanId: e.scanId,
      scanResult: e.scanResult,
      reason: e.scanResult === 'REJECT' ? (e.reason ?? null) : null,
      gateZone: e.gateZone,
      direction: e.direction,
      scannedAt: e.scannedAtMs,
      occurredAt: e.occurredAtMs,
      eventKey: ticketEventKeyOf('ENTRY_SCANNED', e.scanId),
    });
  }

  entryClosed(e: EntryClosedRecord): readonly TransferOutboxMessage[] {
    return this.#messages({
      ticketId: '',
      eventId: e.eventId,
      orderId: '',
      accountId: '',
      type: 'ENTRY_CLOSED',
      scanId: null,
      scanResult: null,
      reason: null,
      gateZone: null,
      direction: null,
      scannedAt: null,
      occurredAt: e.closedAtMs,
      eventKey: ticketEventKeyOf('ENTRY_CLOSED', e.eventId),
    });
  }

  /** 이상 표시 하나. gateZone은 현장 목록을 나누는 그 표의 게이트 구역이다(offline-gate §7.2) */
  scanFlagged(t: TicketIncidentRecord, flag: { readonly flagId: string; readonly gateZone: string }): readonly TransferOutboxMessage[] {
    return this.#incident('SCAN_FLAGGED', flag.flagId, t, flag.gateZone);
  }

  /** 현장이나 사후 검토가 이상 표시를 처리했다 */
  scanFlagResolved(t: TicketIncidentRecord, flag: { readonly flagId: string; readonly status: string }): readonly TransferOutboxMessage[] {
    return this.#incident('SCAN_FLAG_RESOLVED', `${flag.flagId}:${flag.status}`, t);
  }

  /** 운영자가 양도한 표를 결제자에게 돌려놓았다. accountId는 돌려주기(TICKET_RETURNED)처럼 돌아간 뒤의 보유자다 */
  ticketReclaimed(t: TicketIncidentRecord, approvalId: string): readonly TransferOutboxMessage[] {
    return this.#incident('TICKET_RECLAIMED', approvalId, t);
  }

  /** 처음 종이로 바꾼 표마다 하나. 한 번에 바꾼 표는 시각이 같고, 알림은 그 시각으로 한 통을 만든다(ADR-0722) */
  exchangedToPaper(tickets: readonly TicketLifecycleRecord[], exchangedAtMs: number): readonly TransferOutboxMessage[] {
    return tickets.flatMap((t) => this.#incident('EXCHANGED_TO_PAPER', t.ticketId, { ...t, occurredAtMs: exchangedAtMs }));
  }

  #incident(type: TicketEventType, identity: string, t: TicketIncidentRecord, gateZone: string | null = null): readonly TransferOutboxMessage[] {
    return this.#messages({
      ticketId: t.ticketId,
      eventId: t.eventId,
      orderId: t.orderId,
      accountId: t.accountId ?? '',
      type,
      scanId: null,
      scanResult: null,
      reason: null,
      gateZone,
      direction: null,
      scannedAt: null,
      occurredAt: t.occurredAtMs,
      eventKey: ticketEventKeyOf(type, identity),
    });
  }

  #messages(body: Record<string, unknown>): readonly TransferOutboxMessage[] {
    const codec = this.d.codec ?? jsonCodec;
    return [{ topic: TRANSFER_EVENT_TOPIC, key: String(body.eventId), payload: codec.encode(body) }];
  }
}
