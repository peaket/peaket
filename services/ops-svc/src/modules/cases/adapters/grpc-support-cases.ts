// ops-svc → core-svc SupportCaseService.AddInquiryReply·GetInquiryRecord gRPC 클라이언트(F-06-5, core.proto).
// 주소는 PEAKET_CORE_GRPC_URL(host:port)이고, 부르는 쪽 ops-svc·내부 gRPC 토큰은 플랫폼 gRPC 가로채기가 싣는다.
// 요청 request_id는 호출자의 Idempotency-Key다. core는 같은 request_id에 같은 기록을 돌려주고, 다른 내용이면 ALREADY_EXISTS다.
// 문의 ID·본문·관리자 ID는 core에만 보내고 응답·운영 로그에 싣지 않는다.
// GetInquiryRecord는 SCR-045 문의 기록을 읽는다. 계약 열거로 옮기지 못한 줄은 까닭만 남기고 뺀다(답변 경로의 기본값 messageOf는 쓰지 않는다).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import { createGrpcClient, type GrpcLbProfile } from '@peaket/platform';
import {
  INQUIRY_RETENTION_HOLDS,
  SupportCaseCallError,
  type InquiryRetentionHold,
  type SupportInquiryLifecyclePort,
  type InquiryRecordRowProblem,
  type InquiryReplyKind,
  type SupportCaseMessage,
  type SupportCaseMessageAuthor,
  type SupportCaseMessageKind,
  type SupportCaseReplyAnswer,
  type SupportCaseReplyPort,
  type SupportInquiryRecord,
  type SupportInquiryRecordPort,
  type UnansweredInquiriesPort,
  type UnansweredInquiry,
} from '../domain/support-case.js';

const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const CALLER = 'ops-svc';
const DEFAULT_DEADLINE_MS = 2_000;

type Def = Parameters<typeof protoLoader.fromJSON>[0];
type Ctor = grpc.ServiceClientConstructor;
type Reply = Record<string, unknown>;
type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Reply) => void) => grpc.ClientUnaryCall;

let supportPackage: { SupportCaseService: Ctor } | undefined;
function pkg(): { SupportCaseService: Ctor } {
  if (!supportPackage) {
    const loaded = grpc.loadPackageDefinition(protoLoader.fromJSON(coreV1Core as Def, PROTO_LOAD_OPTIONS)) as unknown as {
      peaket: { core: { v1: { SupportCaseService: Ctor } } };
    };
    supportPackage = loaded.peaket.core.v1;
  }
  return supportPackage;
}

export interface GrpcSupportCasesOptions {
  /** host:port */
  readonly address: string;
  /** 주소를 준 환경 변수 이름(오류 글에 쓴다) */
  readonly envName?: string;
  readonly profile?: GrpcLbProfile;
  /** 내부 gRPC 공유 토큰. local·ci에서는 비어 있을 수 있다 */
  readonly token?: string;
  readonly deadlineMs?: number;
}

const codeName = (e: unknown): string => {
  const code = (e as { code?: unknown } | undefined)?.code;
  if (typeof code === 'number' && typeof grpc.status[code] === 'string') return grpc.status[code] as string;
  return 'INTERNAL';
};

const strip = (v: unknown, prefix: string): string => (typeof v === 'string' && v.startsWith(prefix) ? v.slice(prefix.length) : String(v ?? ''));
const tsMs = (v: unknown): number => {
  const t = (v ?? {}) as { seconds?: unknown; nanos?: unknown };
  const s = Number(t.seconds ?? 0);
  const n = Number(t.nanos ?? 0);
  return Number.isFinite(s) && Number.isFinite(n) ? s * 1000 + Math.floor(n / 1_000_000) : 0;
};
const authorOf = (v: unknown): SupportCaseMessageAuthor => {
  const a = strip(v, 'INQUIRY_AUTHOR_KIND_');
  return a === 'FAN' || a === 'SYSTEM' ? a : 'AGENT';
};
const messageKindOf = (v: unknown): SupportCaseMessageKind => {
  const k = strip(v, 'INQUIRY_MESSAGE_KIND_');
  return k === 'MESSAGE' || k === 'PROGRESS' ? k : 'ANSWER';
};
const HOLD_PREFIX = 'INQUIRY_RETENTION_HOLD_';
const holdOf = (v: unknown): InquiryRetentionHold | null => INQUIRY_RETENTION_HOLDS.find((h) => h === strip(v, HOLD_PREFIX)) ?? null;
const msOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : tsMs(v));
const messageOf = (v: unknown): SupportCaseMessage => {
  const m = (v ?? {}) as Record<string, unknown>;
  return {
    messageId: typeof m.message_id === 'string' ? m.message_id : '',
    authorKind: authorOf(m.author_kind),
    kind: messageKindOf(m.kind),
    body: typeof m.body === 'string' ? m.body : '',
    createdAtMs: tsMs(m.created_at),
  };
};

const AUTHORS: ReadonlySet<string> = new Set<SupportCaseMessageAuthor>(['FAN', 'AGENT', 'SYSTEM']);
const MESSAGE_KINDS: ReadonlySet<string> = new Set<SupportCaseMessageKind>(['MESSAGE', 'PROGRESS', 'ANSWER']);

/** 기록 한 줄을 계약 열거로 옮긴다. 옮기지 못하면 까닭 하나(UNSPECIFIED·모르는 번호·빈 ID·시각 없음) */
const recordLineOf = (v: unknown): SupportCaseMessage | InquiryRecordRowProblem => {
  const m = (v ?? {}) as Record<string, unknown>;
  if (typeof m.message_id !== 'string' || m.message_id === '') return 'message-id-missing';
  const author = strip(m.author_kind, 'INQUIRY_AUTHOR_KIND_');
  if (!AUTHORS.has(author)) return 'author-kind-unknown';
  const kind = strip(m.kind, 'INQUIRY_MESSAGE_KIND_');
  if (!MESSAGE_KINDS.has(kind)) return 'kind-unknown';
  const createdAtMs = m.created_at === null || m.created_at === undefined ? 0 : tsMs(m.created_at);
  if (createdAtMs <= 0) return 'created-at-missing';
  return {
    messageId: m.message_id,
    authorKind: author as SupportCaseMessageAuthor,
    kind: kind as SupportCaseMessageKind,
    body: typeof m.body === 'string' ? m.body : '',
    createdAtMs,
  };
};

const KIND: Readonly<Record<InquiryReplyKind, string>> = {
  ANSWER: 'INQUIRY_REPLY_KIND_ANSWER',
  PROGRESS: 'INQUIRY_REPLY_KIND_PROGRESS',
};

/** core SupportCaseService의 다섯 호출(답변, 기록 읽기, 닫기, 보전 표시, 답 없는 문의 찾기) */
export class GrpcSupportCases implements SupportCaseReplyPort, SupportInquiryRecordPort, SupportInquiryLifecyclePort, UnansweredInquiriesPort {
  readonly #client: grpc.Client & Record<string, Unary>;
  readonly #deadlineMs: number;

  constructor(o: GrpcSupportCasesOptions) {
    const at = o.address.lastIndexOf(':');
    const port = Number(o.address.slice(at + 1));
    if (at <= 0 || !Number.isInteger(port) || port <= 0 || port > 65_535) throw new Error(`${o.envName ?? 'PEAKET_CORE_GRPC_URL'}은 host:port여야 한다`);
    this.#client = createGrpcClient(pkg().SupportCaseService, {
      host: o.address.slice(0, at),
      port,
      profile: o.profile ?? 'service',
      dependency: 'core-svc',
      timeoutCapMs: o.deadlineMs ?? DEFAULT_DEADLINE_MS,
      caller: CALLER,
      ...(o.token ? { internalToken: o.token } : {}),
    }) as unknown as grpc.Client & Record<string, Unary>;
    this.#deadlineMs = o.deadlineMs ?? DEFAULT_DEADLINE_MS;
  }

  async reply(i: { requestId: string; inquiryId: string; kind: InquiryReplyKind; body: string; actedBy: string; onlyIfUnanswered?: boolean }): Promise<SupportCaseReplyAnswer> {
    const v = await this.#call('AddInquiryReply', { request_id: i.requestId, inquiry_id: i.inquiryId, kind: KIND[i.kind], body: i.body, acted_by: i.actedBy, only_if_unanswered: i.onlyIfUnanswered === true });
    const result = String(v.result ?? '');
    if (result.endsWith('_INQUIRY_ANSWERED')) return { result: 'INQUIRY_ANSWERED', status: strip(v.status, 'INQUIRY_STATUS_') };
    if (result.endsWith('_INQUIRY_CLOSED')) return { result: 'INQUIRY_CLOSED', status: strip(v.status, 'INQUIRY_STATUS_') };
    return { result: 'RECORDED', status: strip(v.status, 'INQUIRY_STATUS_'), ...(v.message ? { message: messageOf(v.message) } : {}) };
  }

  async record(i: { inquiryId: string; actedBy: string }): Promise<SupportInquiryRecord> {
    const v = await this.#call('GetInquiryRecord', { inquiry_id: i.inquiryId, acted_by: i.actedBy });
    const messages: SupportCaseMessage[] = [];
    const dropped: InquiryRecordRowProblem[] = [];
    for (const raw of Array.isArray(v.messages) ? v.messages : []) {
      const line = recordLineOf(raw);
      if (typeof line === 'string') dropped.push(line);
      else messages.push(line);
    }
    return { inquiryId: typeof v.inquiry_id === 'string' && v.inquiry_id !== '' ? v.inquiry_id : i.inquiryId, messages, dropped, retentionHold: holdOf(v.retention_hold), purgeAtMs: msOrNull(v.purge_at) };
  }

  async unanswered(q: { category?: string; eventId?: string; limit: number }): Promise<{ items: UnansweredInquiry[]; hasMore: boolean }> {
    const v = await this.#call('ListUnansweredInquiries', { category: q.category ?? '', event_id: q.eventId ?? '', limit: q.limit });
    const rows = Array.isArray(v.items) ? (v.items as Record<string, unknown>[]) : [];
    return {
      items: rows.map((r) => ({ inquiryId: String(r.inquiry_id ?? ''), number: String(r.number ?? ''), category: String(r.category ?? ''), title: String(r.title ?? ''), createdAtMs: tsMs(r.created_at), isFollowUp: r.answered_before === true })),
      hasMore: v.has_more === true,
    };
  }

  async closeInquiry(i: { requestId: string; inquiryId: string; actedBy: string; generalConfirmed: boolean }): Promise<void> {
    await this.#call('CloseInquiry', { request_id: i.requestId, inquiry_id: i.inquiryId, acted_by: i.actedBy, general_confirmed: i.generalConfirmed });
  }

  async setRetentionHold(i: { inquiryId: string; hold: InquiryRetentionHold | null; actedBy: string }): Promise<{ hold: InquiryRetentionHold | null; purgeAtMs: number | null }> {
    const v = await this.#call('SetInquiryRetentionHold', { inquiry_id: i.inquiryId, hold: `${HOLD_PREFIX}${i.hold ?? 'UNSPECIFIED'}`, acted_by: i.actedBy });
    return { hold: holdOf(v.hold), purgeAtMs: msOrNull(v.purge_at) };
  }

  close(): void {
    this.#client.close();
  }

  /** 단항 호출 하나. 실패는 모두 SupportCaseCallError(gRPC 상태 이름)다 */
  #call(method: 'AddInquiryReply' | 'GetInquiryRecord' | 'CloseInquiry' | 'SetInquiryRetentionHold' | 'ListUnansweredInquiries', req: object): Promise<Reply> {
    return new Promise<Reply>((resolve, reject) => {
      const deadline = new Date(Date.now() + this.#deadlineMs);
      const metadata = new grpc.Metadata();
      try {
        this.#client[method].call(this.#client, req, metadata, { deadline }, (e, reply) => (e ? reject(new SupportCaseCallError(codeName(e))) : resolve(reply ?? {})));
      } catch (err) {
        reject(new SupportCaseCallError(codeName(err)));
      }
    }).catch((err: unknown) => {
      throw err instanceof SupportCaseCallError ? err : new SupportCaseCallError(codeName(err));
    });
  }
}
