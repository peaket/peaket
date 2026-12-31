// F-06-5 ops-svc CS 문의 답변 시험 공용 도우미.
// core-svc SupportCaseService를 정본 설명자(core.proto)로 띄운 실제 gRPC 서버 대역으로 두고,
// ops-svc는 시작 조립과 같은 GrpcSupportCases 클라이언트로 부른다(경계 대역이고 업무 로직 가짜가 아니다).
// 대역은 request_id 멱등(같은 키에 같은 본문은 같은 기록, 다른 본문은 ALREADY_EXISTS)과 문의 상태 전이를 흉내 낸다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import { startGrpcServer, type StartedGrpcServer } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { GrpcSupportCases } from '../src/modules/cases/index.js';
import { StubService } from './cs-appeal-support.js';
import { csHarness, type CsHarness } from './cs-support.js';

const LOAD: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
type Def = Parameters<typeof protoLoader.fromJSON>[0];
const pkg = (grpc.loadPackageDefinition(protoLoader.fromJSON(coreV1Core as Def, LOAD)) as unknown as {
  peaket: { core: { v1: { SupportCaseService: grpc.ServiceClientConstructor } } };
}).peaket.core.v1;

export const INTERNAL = 'support-case-internal-grpc-token-0000';
const METHODS = ['GetInquiryRecord', 'AddInquiryReply', 'CloseInquiry', 'SetInquiryRetentionHold', 'ListUnansweredInquiries'] as const;

export const INQUIRY_ID = '0194f065-0000-7000-8000-0000000000a1';
export const ACCOUNT_ID = '0194f065-0000-7000-8000-0000000000a2';
const RECEIVED_AT_MS = Date.parse('2026-11-20T14:30:00.000Z');

const ts = (ms: number) => ({ seconds: Math.floor(ms / 1000), nanos: (ms % 1000) * 1_000_000 });

interface StoredMessage {
  readonly messageId: string;
  readonly kind: 'ANSWER' | 'PROGRESS';
  readonly body: string;
  readonly createdAtMs: number;
}

export interface SupportCaseHarness {
  readonly h: CsHarness;
  readonly stub: StubService;
  /** 답변을 받지 못하는 문의(그 문의의 답변만 UNAVAILABLE) */
  readonly downFor: Set<string>;
  /** core 대역이 지금 든 문의 상태(INQUIRY_STATUS_… 접두사 없이) */
  statusOf(inquiryId?: string): string;
  /** core 대역이 실제로 남긴 기록(멱등이면 하나) */
  messagesOf(inquiryId?: string): StoredMessage[];
  close(): Promise<void>;
}

export async function supportCaseHarness(o: { token?: string; record?: Record<string, unknown> } = {}): Promise<SupportCaseHarness> {
  const messages = new Map<string, Map<string, StoredMessage>>();
  const statuses = new Map<string, string>();
  const downFor = new Set<string>();
  const defaultStatus = o.record?.status;
  const statusOf = (inquiryId: string): string => statuses.get(inquiryId) ?? String(defaultStatus ?? 'INQUIRY_STATUS_RECEIVED');
  const rowsOf = (inquiryId: string): StoredMessage[] => [...(messages.get(inquiryId)?.values() ?? [])];

  const stub = new StubService({
    GetInquiryRecord: () => ({
      value: o.record ?? {
        inquiry_id: INQUIRY_ID,
        number: 'Q-2611-0042',
        account_id: ACCOUNT_ID,
        category: 'MERCH',
        order_ref: 'ord-20261018-0010',
        title: '응원봉 배송 예정일이 궁금합니다',
        status: statusOf(INQUIRY_ID),
        created_at: ts(RECEIVED_AT_MS),
        messages: [],
      },
    }),
    AddInquiryReply: (req) => {
      const inquiryId = String(req.inquiry_id ?? '');
      if (downFor.has(inquiryId)) return { code: grpc.status.UNAVAILABLE };
      const requestId = String(req.request_id ?? '');
      const kind = String(req.kind ?? '').endsWith('_PROGRESS') ? 'PROGRESS' : 'ANSWER';
      const body = String(req.body ?? '');
      const stored = messages.get(inquiryId) ?? new Map<string, StoredMessage>();
      const seen = stored.get(requestId);
      if (seen) {
        if (seen.body !== body) return { code: grpc.status.ALREADY_EXISTS };
        return {
          value: {
            result: 'INQUIRY_REPLY_RESULT_RECORDED',
            status: statusOf(inquiryId),
            message: { message_id: seen.messageId, author_kind: 'INQUIRY_AUTHOR_KIND_AGENT', kind: seen.kind === 'PROGRESS' ? 'INQUIRY_MESSAGE_KIND_PROGRESS' : 'INQUIRY_MESSAGE_KIND_ANSWER', body: seen.body, created_at: ts(seen.createdAtMs) },
          },
        };
      }
      const message: StoredMessage = { messageId: randomUUID(), kind, body, createdAtMs: RECEIVED_AT_MS + 30 * 60 * 1000 };
      stored.set(requestId, message);
      messages.set(inquiryId, stored);
      statuses.set(inquiryId, kind === 'ANSWER' ? 'INQUIRY_STATUS_ANSWERED' : 'INQUIRY_STATUS_IN_PROGRESS');
      return {
        value: {
          result: 'INQUIRY_REPLY_RESULT_RECORDED',
          status: statusOf(inquiryId),
          message: { message_id: message.messageId, author_kind: 'INQUIRY_AUTHOR_KIND_AGENT', kind: kind === 'PROGRESS' ? 'INQUIRY_MESSAGE_KIND_PROGRESS' : 'INQUIRY_MESSAGE_KIND_ANSWER', body: message.body, created_at: ts(message.createdAtMs) },
        },
      };
    },
    SetInquiryRetentionHold: (req) => ({ value: { hold: req.hold, purge_at: ts(RECEIVED_AT_MS) } }),
    ListUnansweredInquiries: () => ({ value: { items: [], has_more: false } }),
    CloseInquiry: () => ({ value: { status: 'INQUIRY_STATUS_CLOSED', closed_at: ts(RECEIVED_AT_MS + 60 * 60 * 1000) } }),
  });

  const server: StartedGrpcServer = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    profile: 'service',
    drainMs: 0,
    internal: { token: INTERNAL, services: ['peaket.core.v1.SupportCaseService'] },
    services: [{ definition: pkg.SupportCaseService.service, handlers: stub.handlers([...METHODS]) }],
  });
  const ports = new GrpcSupportCases({
    address: `127.0.0.1:${server.port}`,
    envName: 'PEAKET_CORE_GRPC_URL',
    ...(o.token !== undefined ? { token: o.token } : { token: INTERNAL }),
  });
  const h = await csHarness({ supportCases: ports });
  return {
    h,
    stub,
    downFor,
    statusOf: (inquiryId = INQUIRY_ID) => statusOf(inquiryId),
    messagesOf: (inquiryId = INQUIRY_ID) => rowsOf(inquiryId),
    async close() {
      ports.close();
      await h.close();
      await server.close();
    },
  };
}
