// ops-svc → core-svc SupportCaseService(core.proto). ops-svc만 부르고(내부 토큰·호출자 머리 확인) 관리자 권한은 ops가 판정한다.
// GetInquiryRecord는 본인 확인 없이 ops 내부용으로 문의와 기록을 주고, AddInquiryReply·CloseInquiry는 request_id로 멱등하다. SetInquiryRetentionHold는 같은 값을 다시 써도 결과가 같다.
// 담당자 계정 ID(acted_by)는 요청 지문에만 쓰고 응답·기록에 싣지 않는다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import { INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER } from '@peaket/platform';
import { INQUIRY_CATEGORIES, INQUIRY_RETENTION_HOLDS, type InquiryRecord, type InquiryRetentionHold, type InquiryStatus } from '../domain/inquiry.js';
import { InquiryClosedError, InquiryRequestConflictError } from '../domain/ports.js';
import { SupportCaseInvalidRequest, SupportCaseNotFound, type InquiryReplyKind, type SupportCases } from '../application/support-cases.js';

const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Req = Record<string, any>;
type Res = Record<string, unknown>;

type Package = { SupportCaseService: grpc.ServiceClientConstructor };
let loaded: Package | undefined;

/** core.proto의 peaket.core.v1.SupportCaseService 설명자. main.ts가 업무 gRPC 포트에 등록한다. */
export function supportCaseServiceDefinition(): grpc.ServiceDefinition {
  if (!loaded) {
    const def = protoLoader.fromJSON(coreV1Core as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    loaded = (grpc.loadPackageDefinition(def) as unknown as { peaket: { core: { v1: Package } } }).peaket.core.v1;
  }
  return loaded.SupportCaseService.service;
}

/** ListUnansweredInquiries 한 번에 주는 건수의 상한 [가정] */
const UNANSWERED_LIMIT_MAX = 100;

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const timestampOf = (ms: number | null): { seconds: number; nanos: number } | undefined => {
  if (ms === null || !Number.isFinite(ms)) return undefined;
  const seconds = Math.floor(ms / 1000);
  return { seconds, nanos: Math.round((ms - seconds * 1000) * 1_000_000) };
};
const replyKindOf = (v: string): string => v.replace(/^INQUIRY_REPLY_KIND_/, '').replace(/^INQUIRY_/, '');

const STATUS: Readonly<Record<InquiryStatus, string>> = {
  RECEIVED: 'INQUIRY_STATUS_RECEIVED',
  IN_PROGRESS: 'INQUIRY_STATUS_IN_PROGRESS',
  ANSWERED: 'INQUIRY_STATUS_ANSWERED',
  CLOSED: 'INQUIRY_STATUS_CLOSED',
};
const AUTHOR: Readonly<Record<string, string>> = {
  FAN: 'INQUIRY_AUTHOR_KIND_FAN',
  AGENT: 'INQUIRY_AUTHOR_KIND_AGENT',
  SYSTEM: 'INQUIRY_AUTHOR_KIND_SYSTEM',
};
const MESSAGE_KIND: Readonly<Record<string, string>> = {
  MESSAGE: 'INQUIRY_MESSAGE_KIND_MESSAGE',
  PROGRESS: 'INQUIRY_MESSAGE_KIND_PROGRESS',
  ANSWER: 'INQUIRY_MESSAGE_KIND_ANSWER',
};
const HOLD_PREFIX = 'INQUIRY_RETENTION_HOLD_';
const holdOf = (hold: InquiryRetentionHold | null | undefined): string => `${HOLD_PREFIX}${hold ?? 'UNSPECIFIED'}`;
function messageOf(m: { id: string; authorKind: string; kind: string; body: string; createdAtMs: number }): Res {
  return { message_id: m.id, author_kind: AUTHOR[m.authorKind], kind: MESSAGE_KIND[m.kind], body: m.body, created_at: timestampOf(m.createdAtMs) };
}

function inquiryOf(inquiry: InquiryRecord, messages: readonly { id: string; authorKind: string; kind: string; body: string; createdAtMs: number }[]): Res {
  return {
    inquiry_id: inquiry.id,
    number: inquiry.number,
    account_id: inquiry.accountId,
    category: inquiry.category,
    order_ref: inquiry.orderRef ?? '',
    title: inquiry.title,
    status: STATUS[inquiry.status],
    created_at: timestampOf(inquiry.createdAtMs),
    ...(inquiry.answeredAtMs === null ? {} : { answered_at: timestampOf(inquiry.answeredAtMs) }),
    ...(inquiry.closedAtMs === null ? {} : { closed_at: timestampOf(inquiry.closedAtMs) }),
    messages: messages.map(messageOf),
    retention_hold: holdOf(inquiry.retentionHold),
    ...(inquiry.purgeAtMs === null ? {} : { purge_at: timestampOf(inquiry.purgeAtMs) }),
  };
}

const invalid = (cb: grpc.sendUnaryData<Res>, details: string) => cb({ code: grpc.status.INVALID_ARGUMENT, details } as grpc.ServiceError);
const notFound = (cb: grpc.sendUnaryData<Res>) => cb({ code: grpc.status.NOT_FOUND, details: '문의를 찾을 수 없습니다' } as grpc.ServiceError);
const conflict = (cb: grpc.sendUnaryData<Res>) => cb({ code: grpc.status.ALREADY_EXISTS, details: '같은 request_id에 다른 내용이 왔습니다' } as grpc.ServiceError);

function authorized(call: grpc.ServerUnaryCall<Req, Res>, token?: string): grpc.ServiceError | undefined {
  if (token) {
    const got = call.metadata.get(INTERNAL_GRPC_TOKEN_HEADER)[0];
    if (got !== token) return { code: grpc.status.UNAUTHENTICATED, details: 'internal gRPC token required' } as grpc.ServiceError;
  }
  const caller = call.metadata.get(INTERNAL_GRPC_CALLER_HEADER)[0];
  if (caller && caller !== 'ops-svc') return { code: grpc.status.PERMISSION_DENIED, details: 'ops-svc만 부를 수 있습니다' } as grpc.ServiceError;
  return undefined;
}

export interface SupportCaseGrpcOptions {
  readonly cases: Pick<SupportCases, 'get' | 'unanswered' | 'addReply' | 'close' | 'setRetentionHold'>;
  /** 내부 공유 토큰. 없으면 검사하지 않는다(local·ci) */
  readonly token?: string;
  readonly onError?: (method: string, err: unknown) => void;
}

export function supportCaseServiceHandlers(o: SupportCaseGrpcOptions): grpc.UntypedServiceImplementation {
  return {
    GetInquiryRecord: (call: grpc.ServerUnaryCall<Req, Res>, cb: grpc.sendUnaryData<Res>) => {
      const denied = authorized(call, o.token);
      if (denied) return cb(denied);
      const inquiryId = text(call.request.inquiry_id);
      if (!UUID.test(inquiryId)) return invalid(cb, 'inquiry_id는 UUID여야 합니다');
      void o.cases
        .get(inquiryId)
        .then((out) => (out ? cb(null, inquiryOf(out.inquiry, out.messages)) : notFound(cb)))
        .catch((e: unknown) => {
          o.onError?.('GetInquiryRecord', e);
          cb({ code: grpc.status.INTERNAL, details: '문의를 읽지 못했습니다' } as grpc.ServiceError);
        });
    },

    ListUnansweredInquiries: (call: grpc.ServerUnaryCall<Req, Res>, cb: grpc.sendUnaryData<Res>) => {
      const denied = authorized(call, o.token);
      if (denied) return cb(denied);
      const eventId = text(call.request.event_id);
      const categoryName = text(call.request.category);
      const category = INQUIRY_CATEGORIES.find((c) => c === categoryName) ?? null;
      const limit = Number(call.request.limit);
      if (eventId !== '' && !UUID.test(eventId)) return invalid(cb, 'event_id는 UUID여야 합니다');
      if (categoryName !== '' && category === null) return invalid(cb, 'category가 올바르지 않습니다');
      if (eventId === '' && category === null) return invalid(cb, 'category와 event_id 가운데 하나는 있어야 합니다');
      if (!Number.isInteger(limit) || limit < 1 || limit > UNANSWERED_LIMIT_MAX) return invalid(cb, `limit은 1~${UNANSWERED_LIMIT_MAX}입니다`);

      void o.cases
        .unanswered({ category, eventId: eventId || null, limit })
        .then(({ items, hasMore }) =>
          cb(null, {
            items: items.map((i) => ({ inquiry_id: i.id, number: i.number, category: i.category, title: i.title, created_at: timestampOf(i.createdAtMs), answered_before: i.answeredAtMs !== null })),
            has_more: hasMore,
          }),
        )
        .catch((e: unknown) => {
          o.onError?.('ListUnansweredInquiries', e);
          cb({ code: grpc.status.INTERNAL, details: '문의 목록을 읽지 못했습니다' } as grpc.ServiceError);
        });
    },

    AddInquiryReply: (call: grpc.ServerUnaryCall<Req, Res>, cb: grpc.sendUnaryData<Res>) => {
      const denied = authorized(call, o.token);
      if (denied) return cb(denied);
      const requestId = text(call.request.request_id);
      const inquiryId = text(call.request.inquiry_id);
      const kind = replyKindOf(text(call.request.kind));
      if (requestId === '' || requestId.length > 200) return invalid(cb, 'request_id가 올바르지 않습니다');
      if (!UUID.test(inquiryId)) return invalid(cb, 'inquiry_id는 UUID여야 합니다');
      if (kind !== 'ANSWER' && kind !== 'PROGRESS') return invalid(cb, 'kind는 ANSWER 또는 PROGRESS여야 합니다');

      void o.cases
        .addReply({ inquiryId, requestId, kind: kind as InquiryReplyKind, body: text(call.request.body), actedBy: text(call.request.acted_by), onlyIfUnanswered: call.request.only_if_unanswered === true })
        .then((out) => {
          if (out.result !== 'RECORDED') {
            cb(null, { result: `INQUIRY_REPLY_RESULT_${out.result}`, status: STATUS[out.inquiry.status] });
            return;
          }
          cb(null, { result: 'INQUIRY_REPLY_RESULT_RECORDED', status: STATUS[out.inquiry.status], message: out.message ? messageOf(out.message) : undefined });
        })
        .catch((e: unknown) => {
          if (e instanceof SupportCaseInvalidRequest) return invalid(cb, e.message);
          if (e instanceof SupportCaseNotFound) return notFound(cb);
          if (e instanceof InquiryRequestConflictError) return conflict(cb);
          if (e instanceof InquiryClosedError) return cb({ code: grpc.status.FAILED_PRECONDITION, details: '닫힌 문의입니다' } as grpc.ServiceError);
          o.onError?.('AddInquiryReply', e);
          cb({ code: grpc.status.INTERNAL, details: '답변을 기록하지 못했습니다' } as grpc.ServiceError);
        });
    },

    CloseInquiry: (call: grpc.ServerUnaryCall<Req, Res>, cb: grpc.sendUnaryData<Res>) => {
      const denied = authorized(call, o.token);
      if (denied) return cb(denied);
      const requestId = text(call.request.request_id);
      const inquiryId = text(call.request.inquiry_id);
      if (requestId === '' || requestId.length > 200) return invalid(cb, 'request_id가 올바르지 않습니다');
      if (!UUID.test(inquiryId)) return invalid(cb, 'inquiry_id는 UUID여야 합니다');

      void o.cases
        .close({ inquiryId, requestId, actedBy: text(call.request.acted_by), ...(call.request.general_confirmed === true ? { generalConfirmed: true } : {}) })
        .then((out) => cb(null, { status: STATUS[out.inquiry.status], closed_at: timestampOf(out.inquiry.closedAtMs) }))
        .catch((e: unknown) => {
          if (e instanceof SupportCaseNotFound) return notFound(cb);
          if (e instanceof InquiryRequestConflictError) return conflict(cb);
          o.onError?.('CloseInquiry', e);
          cb({ code: grpc.status.INTERNAL, details: '문의를 닫지 못했습니다' } as grpc.ServiceError);
        });
    },

    SetInquiryRetentionHold: (call: grpc.ServerUnaryCall<Req, Res>, cb: grpc.sendUnaryData<Res>) => {
      const denied = authorized(call, o.token);
      if (denied) return cb(denied);
      const inquiryId = text(call.request.inquiry_id);
      if (!UUID.test(inquiryId)) return invalid(cb, 'inquiry_id는 UUID여야 합니다');
      // 모르는 번호는 표시 풀기로 읽지 않는다(풀면 지워질 수 있다)
      const name = text(call.request.hold).replace(HOLD_PREFIX, '');
      const hold = INQUIRY_RETENTION_HOLDS.find((h) => h === name) ?? null;
      if (hold === null && name !== 'UNSPECIFIED') return invalid(cb, 'hold가 올바르지 않습니다');

      void o.cases
        .setRetentionHold({ inquiryId, hold })
        .then((out) => cb(null, { hold: holdOf(out.retentionHold), purge_at: timestampOf(out.purgeAtMs) }))
        .catch((e: unknown) => {
          if (e instanceof SupportCaseNotFound) return notFound(cb);
          o.onError?.('SetInquiryRetentionHold', e);
          cb({ code: grpc.status.INTERNAL, details: '보전 표시를 바꾸지 못했습니다' } as grpc.ServiceError);
        });
    },
  };
}
