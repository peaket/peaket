// ops-svc → core-svc SupportCaseService.AddInquiryReply gRPC 클라이언트(F-06-5, core.proto).
// 주소는 PEAKET_CORE_GRPC_URL(host:port)이고, 부르는 쪽 ops-svc·내부 gRPC 토큰은 플랫폼 gRPC 가로채기가 싣는다.
// 요청 request_id는 호출자의 Idempotency-Key다. core는 같은 request_id에 같은 기록을 돌려주고, 다른 내용이면 ALREADY_EXISTS다.
// 문의 ID·본문·관리자 ID는 core에만 보내고 응답·운영 로그에 싣지 않는다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import { createGrpcClient, type GrpcLbProfile } from '@peaket/platform';
import {
  SupportCaseCallError,
  type InquiryReplyKind,
  type SupportCaseMessage,
  type SupportCaseMessageAuthor,
  type SupportCaseMessageKind,
  type SupportCaseReplyAnswer,
  type SupportCaseReplyPort,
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

const KIND: Readonly<Record<InquiryReplyKind, string>> = {
  ANSWER: 'INQUIRY_REPLY_KIND_ANSWER',
  PROGRESS: 'INQUIRY_REPLY_KIND_PROGRESS',
};

/** core SupportCaseService.AddInquiryReply */
export class GrpcSupportCases implements SupportCaseReplyPort {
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

  async reply(i: { requestId: string; inquiryId: string; kind: InquiryReplyKind; body: string; actedBy: string }): Promise<SupportCaseReplyAnswer> {
    const v = await new Promise<Reply>((resolve, reject) => {
      const deadline = new Date(Date.now() + this.#deadlineMs);
      const metadata = new grpc.Metadata();
      try {
        this.#client.AddInquiryReply.call(
          this.#client,
          { request_id: i.requestId, inquiry_id: i.inquiryId, kind: KIND[i.kind], body: i.body, acted_by: i.actedBy },
          metadata,
          { deadline },
          (e, reply) => (e ? reject(new SupportCaseCallError(codeName(e))) : resolve(reply ?? {})),
        );
      } catch (err) {
        reject(new SupportCaseCallError(codeName(err)));
      }
    }).catch((err: unknown) => {
      throw err instanceof SupportCaseCallError ? err : new SupportCaseCallError(codeName(err));
    });
    const result = String(v.result ?? '');
    if (result.endsWith('_INQUIRY_CLOSED')) return { result: 'INQUIRY_CLOSED', status: strip(v.status, 'INQUIRY_STATUS_') };
    return { result: 'RECORDED', status: strip(v.status, 'INQUIRY_STATUS_'), ...(v.message ? { message: messageOf(v.message) } : {}) };
  }

  close(): void {
    this.#client.close();
  }
}
