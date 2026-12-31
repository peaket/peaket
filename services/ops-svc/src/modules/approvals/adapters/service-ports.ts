// ops 승인 수명주기의 실제 서비스 어댑터(F-06-3 IR-01·IR-02·IR-08·IR-19).
// 주문 근거·환불은 purchase-svc 내부 HTTP, 양도 회수는 ticket-svc gRPC, 알림·경보는 서비스 로그/감사로 남긴다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { ticketV1Ticket } from '@peaket/contracts/proto';
import { createExternalHttpClient, createGrpcClient, ProblemError, type PlatformLogger } from '@peaket/platform';
import type { ApprovalLifecycleTargets, ApprovalLifecycleExecutors, ApprovalNotifier } from '../domain/lifecycle-ports.js';
import type { LifecycleKind } from '../domain/approval-lifecycle.js';

const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
/** 주문 근거로 판정하는 승인 업무의 '대상 바뀜' 주문 상태(ADR-0423 결정 3, transfer-refund §7.2 '대상이 실제로 바뀐 경우') */
const TARGET_CHANGED_ORDER_STATUSES: readonly string[] = ['REFUNDED', 'CANCELED', 'CANCELLED'];
type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Record<string, unknown>) => void) => grpc.ClientUnaryCall;
const atOf = (v: unknown): number | undefined => {
  const r = (v ?? {}) as Record<string, unknown>;
  const seconds = Number(r.seconds);
  return Number.isFinite(seconds) ? seconds * 1000 + Math.floor(Number(r.nanos) / 1_000_000) : undefined;
};
const stamp = (ms: number) => ({ seconds: Math.floor(ms / 1000), nanos: (ms % 1000) * 1_000_000 });

export class TicketReclaimClient {
  readonly #client: { GetReclaimBasis: Unary; ReclaimTransfer: Unary; VoidTickets: Unary };
  constructor(
    address: string,
    private readonly internalToken: string | undefined,
  ) {
    const at = address.lastIndexOf(':');
    const port = Number(address.slice(at + 1));
    if (at <= 0 || !Number.isInteger(port)) throw new Error('PEAKET_TICKET_GRPC_URL은 host:port여야 한다');
    this.#client = createGrpcClient(ticketPackageLocal(), { host: address.slice(0, at), port, dependency: 'ticket-svc', caller: 'ops-svc', ...(internalToken ? { internalToken } : {}), profile: 'service', timeoutCapMs: 10_000 }) as unknown as { GetReclaimBasis: Unary; ReclaimTransfer: Unary; VoidTickets: Unary };
  }

  /** 없는 표면 undefined */
  async getBasis(ticketId: string): Promise<{ ticketId: string; payerAccountId: string; holderAccountId: string; entryStartsAtMs?: number; entryRecorded: boolean; status: string; eventId?: string; seatLabel?: string } | undefined> {
    const r = await this.#call('GetReclaimBasis', { ticket_id: ticketId }).catch((e: Partial<grpc.ServiceError>) => {
      if (e.code === grpc.status.NOT_FOUND) return undefined;
      throw e;
    });
    if (r === undefined) return undefined;
    return {
      ticketId: String(r.ticket_id ?? ticketId),
      payerAccountId: String(r.payer_account_id ?? ''),
      holderAccountId: String(r.holder_account_id ?? ''),
      ...(atOf(r.entry_starts_at) !== undefined ? { entryStartsAtMs: atOf(r.entry_starts_at)! } : {}),
      entryRecorded: r.entry_recorded === true,
      status: String(r.status ?? ''),
      ...(typeof r.event_id === 'string' && r.event_id ? { eventId: r.event_id } : {}),
      ...(typeof r.seat_label === 'string' && r.seat_label ? { seatLabel: r.seat_label } : {}),
    };
  }

  async voidOrder(orderId: string, reason: string, o: { issueGeneration?: number; eventId?: string; ticketIds?: readonly string[] } = {}): Promise<{ voided: number; alreadyEntered: number }> {
    const r = await this.#call('VoidTickets', {
      order_id: orderId,
      event_id: o.eventId ?? '',
      issue_generation: o.issueGeneration ?? 0,
      ...(o.ticketIds !== undefined && o.ticketIds.length > 0 ? { ticket_ids: [...o.ticketIds] } : {}),
      ...(reason ? { reason } : {}),
    });
    return { voided: Number(r.voided ?? 0), alreadyEntered: Number(r.already_entered ?? 0) };
  }

  async reclaim(i: { approvalId: string; ticketId: string; expectedPayerAccountId: string | null; expectedHolderAccountId: string | null; deadlineMs: number }) {
    const r = await this.#call('ReclaimTransfer', {
      approval_id: i.approvalId,
      ticket_id: i.ticketId,
      expected_payer_account_id: i.expectedPayerAccountId ?? '',
      expected_holder_account_id: i.expectedHolderAccountId ?? '',
      deadline_ms: i.deadlineMs,
    });
    return { result: String(r.result ?? 'SKIPPED_HOLDER_CHANGED'), ticketId: i.ticketId, ...(typeof r.previous_holder_account_id === 'string' && r.previous_holder_account_id ? { previousHolderAccountId: r.previous_holder_account_id } : {}) };
  }

  #call(method: 'GetReclaimBasis' | 'ReclaimTransfer' | 'VoidTickets', req: object): Promise<Record<string, unknown>> {
    // 토큰·호출자 머리는 createGrpcClient의 인터셉터가 붙인다(내부 gRPC 머리 이름과 토큰을 섞지 않는다)
    return new Promise((resolve, reject) => this.#client[method](req, new grpc.Metadata(), { deadline: Date.now() + 10_000 }, (e, v) => (e ? reject(e) : resolve(v ?? {}))));
  }
}

let pkg: grpc.ServiceClientConstructor | undefined;
function ticketPackageLocal(): grpc.ServiceClientConstructor {
  if (!pkg) {
    const def = protoLoader.fromJSON(ticketV1Ticket as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { ticket: { v1: { TicketService: grpc.ServiceClientConstructor } } } }).peaket.ticket.v1.TicketService;
  }
  return pkg;
}

export class HttpApprovalLifecyclePorts implements ApprovalLifecycleTargets, ApprovalLifecycleExecutors {
  readonly #purchase;
  constructor(
    purchaseUrl: string | undefined,
    private readonly ticket: TicketReclaimClient | undefined,
    private readonly internalToken: string | undefined,
    private readonly now: () => number = Date.now,
  ) {
    this.#purchase = purchaseUrl ? createExternalHttpClient({ provider: 'purchase-svc', baseUrl: purchaseUrl, timeoutCapMs: 5_000 }) : undefined;
  }

  async basis(kind: LifecycleKind, targetRef: string) {
    if (kind === 'TRANSFER_RECLAIM') {
      const b = await this.ticket?.getBasis(targetRef);
      if (!b) return undefined;
      return { targetAccountId: b.payerAccountId, expectedHolderAccountId: b.holderAccountId, ...(b.entryStartsAtMs !== undefined ? { entryStartsAtMs: b.entryStartsAtMs } : {}), ...(b.entryRecorded ? { entryRecorded: true } : {}), ...(b.eventId ? { eventId: b.eventId } : {}), ...(b.seatLabel ? { seatLabel: b.seatLabel } : {}) };
    }
    const body = await this.#get(`/internal/v1/orders/${encodeURIComponent(targetRef)}/approval-basis`);
    if (!body) return undefined;
    return {
      targetAccountId: typeof body.payerAccountId === 'string' ? body.payerAccountId : null,
      orderId: typeof body.orderId === 'string' ? body.orderId : targetRef,
      ...(typeof body.entryOpensAt === 'string' ? { entryStartsAtMs: Date.parse(body.entryOpensAt) } : {}),
      ...(body.entryRecorded === true ? { entryRecorded: true } : {}),
      ...(typeof body.refundableAmount === 'number' ? { refundableAmount: body.refundableAmount } : {}),
      ...(typeof body.issueGeneration === 'number' ? { issueGeneration: body.issueGeneration } : {}),
      ...(typeof body.eventId === 'string' && body.eventId ? { eventId: body.eventId } : {}),
      ...(Array.isArray(body.ticketIds) ? { ticketIds: body.ticketIds.filter((id): id is string => typeof id === 'string' && id.length > 0) } : {}),
      ...(typeof body.cancellationState === 'string' ? { cancellationState: body.cancellationState } : {}),
    };
  }

  async changed(kind: LifecycleKind, targetRef: string): Promise<'OK' | 'TARGET_CHANGED'> {
    if (kind === 'TRANSFER_RECLAIM') {
      const b = await this.ticket?.getBasis(targetRef);
      if (!b) return 'OK';
      return b.entryRecorded || (b.entryStartsAtMs !== undefined && this.now() >= b.entryStartsAtMs) ? 'TARGET_CHANGED' : 'OK';
    }
    const body = await this.#get(`/internal/v1/orders/${encodeURIComponent(targetRef)}/approval-basis`);
    const status = typeof body?.orderStatus === 'string' ? body.orderStatus : '';
    // 대상 바뀜은 환급·취소로 끝난 주문만이다. FAILED·EXPIRED·COMPENSATED는 요청 때와 같은 닫힌 상태라 바뀐 것이 아니다(ADR-0423 결정 3)
    return TARGET_CHANGED_ORDER_STATUSES.includes(status) ? 'TARGET_CHANGED' : 'OK';
  }

  async refund(i: { approvalId: string; kind: string; targetRef: string; orderIds?: readonly string[]; amount: number; reasonText: string }) {
    const res = await this.#request('POST', `/internal/v1/approval-refunds/${i.approvalId}`, {
      kind: i.kind,
      orderId: i.targetRef,
      ...(i.orderIds !== undefined && i.orderIds.length > 0 ? { orderIds: i.orderIds } : {}),
      amount: i.amount,
      reasonText: i.reasonText,
    });
    if (!res.ok) throw new ProblemError({ type: 'approval-execution-failed', status: 502, title: '승인 업무 실행에 실패했습니다' });
    const body = (await res.json()) as { status?: unknown; cancellationId?: unknown; refundAmount?: unknown };
    const status: 'REFUNDED' | 'REFUND_PENDING' | 'REQUESTED' = body.status === 'REFUNDED' ? 'REFUNDED' : body.status === 'REQUESTED' ? 'REQUESTED' : 'REFUND_PENDING';
    return { status, cancellationId: String(body.cancellationId ?? ''), refundAmount: Number(body.refundAmount ?? i.amount) };
  }

  async voidOrder(i: { orderId: string; reason: string; issueGeneration?: number; eventId?: string; ticketIds?: readonly string[] }): Promise<{ voided: number; alreadyEntered: number }> {
    if (!this.ticket) throw new ProblemError({ type: 'approval-execution-unavailable', status: 503, title: 'ticket-svc에 연결하지 못했습니다' });
    return this.ticket.voidOrder(i.orderId, i.reason, { ...(i.issueGeneration !== undefined ? { issueGeneration: i.issueGeneration } : {}), ...(i.eventId !== undefined ? { eventId: i.eventId } : {}), ...(i.ticketIds !== undefined ? { ticketIds: i.ticketIds } : {}) });
  }

  /** purchase의 기존 취소 행을 VOIDED로 끝낸다(IR-30). ticket 무효 뒤에만 부르고, 바꾼 행이 없으면 false */
  async voidCancellation(cancellationId: string): Promise<boolean> {
    const res = await this.#request('POST', `/internal/v1/cancellations/${cancellationId}/void`, {});
    if (!res.ok) throw new ProblemError({ type: 'approval-execution-failed', status: 502, title: '승인 업무 실행에 실패했습니다' });
    const body = (await res.json()) as { voided?: unknown };
    return body.voided === true;
  }

  async reclaim(i: { approvalId: string; targetRef: string; targetAccountId: string | null; expectedHolderAccountId: string | null; deadlineMs: number }) {
    if (!this.ticket) throw new ProblemError({ type: 'approval-execution-unavailable', status: 503, title: 'ticket-svc에 연결하지 못했습니다' });
    const out = await this.ticket.reclaim({ approvalId: i.approvalId, ticketId: i.targetRef, expectedPayerAccountId: i.targetAccountId, expectedHolderAccountId: i.expectedHolderAccountId, deadlineMs: i.deadlineMs });
    return { result: out.result as 'RECLAIMED' | 'SKIPPED_ENTRY_STARTED' | 'SKIPPED_ENTRY_RECORDED' | 'SKIPPED_NOT_TRANSFERRED' | 'SKIPPED_HOLDER_CHANGED', ...(out.previousHolderAccountId ? { previousHolderAccountId: out.previousHolderAccountId } : {}) };
  }

  async #get(path: string): Promise<Record<string, unknown> | undefined> {
    if (!this.#purchase) return undefined;
    const res = await this.#request('GET', path);
    if (!res.ok) return undefined;
    return (await res.json()) as Record<string, unknown>;
  }

  async #request(method: 'GET' | 'POST', path: string, body?: unknown) {
    if (!this.#purchase) throw new ProblemError({ type: 'purchase-unavailable', status: 503, title: 'purchase-svc에 연결하지 못했습니다' });
    return this.#purchase.request({
      method,
      path,
      headers: { ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}), ...(method === 'POST' ? { 'x-peaket-caller': 'ops-svc', 'content-type': 'application/json' } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      timeoutCapMs: 5_000,
    });
  }
}

export class LogApprovalNotifier implements ApprovalNotifier {
  constructor(private readonly logger: PlatformLogger) {}
  async send(i: Parameters<ApprovalNotifier['send']>[0]): Promise<void> {
    this.logger.info({ approvalId: i.approvalId, event: i.event, recipient: i.recipient, ...(i.payoutDate ? { payoutDate: i.payoutDate } : {}), ...(i.dedupeKey ? { dedupeKey: i.dedupeKey } : {}) }, '승인 업무 알림');
  }
}
