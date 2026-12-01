// F-06-11 SCR-073 N-T36: ops-svc가 core-svc notify에 템플릿 제출·상태 확인을 맡기는 어댑터.
// core는 지역 gRPC 서버로만 흉내 낸다. 실제 core-svc·Solapi·카카오에 아무것도 보내지 않는다.
// 정본: docs/features/notify.md §4.12.3, docs/review/plans/F-06-11.md 4~5, ADR-0391 결정 5.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import { fakeClock, startGrpcServer } from '@peaket/platform';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterEach, describe, expect, test } from 'vitest';
import { MemoryNotificationTemplateIdempotency } from '../src/modules/notice-templates/adapters/memory-notification-template-idempotency.js';
import { MemoryNotificationTemplateStore } from '../src/modules/notice-templates/adapters/memory-notification-template-store.js';
import { NoopNoticeTemplateAudit } from '../src/modules/notice-templates/adapters/defaults.js';
import { GrpcCoreNotificationTemplateProvider } from '../src/modules/notice-templates/adapters/grpc-core-notification-template-provider.js';
import { UnavailableNotificationTemplateProvider } from '../src/modules/notice-templates/adapters/memory-notification-template-provider.js';
import { notificationTemplateProviderFromEnv } from '../src/modules/notice-templates/adapters/wiring.js';
import { NotificationTemplates } from '../src/modules/notice-templates/application/notification-templates.js';
import {
  REVIEW_CHECK_IDS,
  contentSha256Of,
  type NotificationTemplateDefinition,
  type NotificationTemplateRecord,
  type NotificationLocale,
} from '../src/modules/notice-templates/domain/notification-template.js';
import {
  NotificationTemplateProviderUnavailableError,
  type NotificationTemplateCatalog,
  type NotificationTemplateProvider,
  type NotificationTemplateProviderRefresh,
  type NotificationTemplateProviderSubmission,
} from '../src/modules/notice-templates/domain/notification-template-ports.js';

const NOW = Date.parse('2026-12-02T03:00:00.000Z');
const TEMPLATE_CODE = 'PEAKET_BOOKING_CONFIRMED_KO_V1';
const CHANNEL = 'KA01PF-TEST';
const BODY = '[피켓] #{공연명} 예매가 확정되었습니다.\n#{회차일시}';

type Message = Record<string, unknown>;
type Callback = (e: grpc.ServiceError | null, v?: Message) => void;
type Unary = (req: Message, md: grpc.Metadata, opts: grpc.CallOptions, cb: Callback) => void;
type Handler = (call: grpc.ServerUnaryCall<Message, Message>, cb: grpc.sendUnaryData<Message>) => void;

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

const options: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const serviceCtor = () =>
  (grpc.loadPackageDefinition(protoLoader.fromJSON(coreV1Core as Parameters<typeof protoLoader.fromJSON>[0], options)) as unknown as {
    peaket: { core: { v1: { NotificationTemplateService: grpc.ServiceClientConstructor & { service: grpc.ServiceDefinition } } } };
  }).peaket.core.v1.NotificationTemplateService;

async function coreServer(handlers: grpc.UntypedServiceImplementation): Promise<{ address: string; calls: { method: string; req: Message; token: string | undefined }[]; close: () => Promise<void> }> {
  const calls: { method: string; req: Message; token: string | undefined }[] = [];
  const wrapped: grpc.UntypedServiceImplementation = {};
  for (const [method, handler] of Object.entries(handlers)) {
    wrapped[method] = (call: grpc.ServerUnaryCall<Message, Message>, cb: grpc.sendUnaryData<Message>) => {
      calls.push({ method, req: call.request, token: call.metadata.get('x-peaket-internal-grpc-token')[0] as string | undefined });
      (handler as (c: grpc.ServerUnaryCall<Message, Message>, b: grpc.sendUnaryData<Message>) => void)(call, cb);
    };
  }
  const server = await startGrpcServer({ host: '127.0.0.1', port: 0, profile: 'service', services: [{ definition: serviceCtor().service, handlers: wrapped }] });
  closers.push(() => server.close());
  return { address: `127.0.0.1:${server.port}`, calls, close: () => server.close() };
}

function definition(over: Partial<NotificationTemplateDefinition> = {}): NotificationTemplateDefinition {
  return {
    kind: 'BOOKING_CONFIRMED',
    locale: 'ko',
    version: 1,
    body: BODY,
    fallbackBody: '피켓: #{공연명} 예매 확정.',
    variables: ['공연명', '회차일시'],
    buttons: [{ type: 'WL', name: '마이 티켓 보기', linkMo: 'https://peaket.example/my/tickets', linkPc: 'https://peaket.example/my/tickets' }],
    channelId: CHANNEL,
    categoryCode: '003001',
    messageType: 'BA',
    emphasizeType: 'NONE',
    gitSha: 'test-sha',
    ...over,
  };
}

function recordOf(over: Partial<NotificationTemplateRecord> = {}): NotificationTemplateRecord {
  const def = definition();
  return {
    id: randomUUID(),
    kind: 'BOOKING_CONFIRMED',
    locale: 'ko' as NotificationLocale,
    version: 1,
    status: 'READY',
    templateCode: TEMPLATE_CODE,
    channelId: CHANNEL,
    categoryCode: '003001',
    messageType: 'BA',
    emphasizeType: 'NONE',
    buttons: def.buttons,
    securityFlag: false,
    contentSha256: contentSha256Of(def),
    gitSha: 'test-sha',
    bodySnapshot: BODY,
    fallbackBodySnapshot: def.fallbackBody,
    provider: null,
    providerTemplateId: null,
    providerStatus: null,
    rejectReasonCode: null,
    reviewChecklistVersion: 'v1',
    reviewedBy: randomUUID(),
    submittedBy: null,
    activatedBy: null,
    createdAtMs: NOW,
    reviewedAtMs: NOW,
    submittedAtMs: null,
    providerDecidedAtMs: null,
    activatedAtMs: null,
    retiredAtMs: null,
    ...over,
  };
}

describe('F-06-11 N-T36 core-svc 알림 템플릿 제공자 어댑터', () => {
  test('N-T36 ⑭ 판 필드를 내부 gRPC로 보내고 응답의 상태·반려 사유·입양 ID를 장부에 옮긴다', async () => {
    const core = await coreServer({
      SubmitNotificationTemplate: (_call: grpc.ServerUnaryCall<Message, Message>, cb: grpc.sendUnaryData<Message>) =>
        cb(null, { provider_template_id: 'TP-1', provider_status: 'NOTIFICATION_TEMPLATE_PROVIDER_STATUS_INSPECTING', comments: '', inspection_requested: true }),
      GetNotificationTemplateStatus: (_call: grpc.ServerUnaryCall<Message, Message>, cb: grpc.sendUnaryData<Message>) =>
        cb(null, { provider_template_id: 'TP-1', provider_status: 'NOTIFICATION_TEMPLATE_PROVIDER_STATUS_REJECTED', comments: '광고성 문구가 있습니다' }),
    });
    const provider = new GrpcCoreNotificationTemplateProvider({ address: core.address, token: 'grpc-test-token' });
    closers.push(async () => provider.close());

    const record = recordOf();
    const submitted = await provider.submit(record, definition());
    expect(submitted).toEqual({ provider: 'SOLAPI', providerTemplateId: 'TP-1', providerStatus: 'INSPECTING', rejectReasonCode: null });
    expect(core.calls[0]).toMatchObject({
      method: 'SubmitNotificationTemplate',
      token: 'grpc-test-token',
      req: {
        request_id: `notify-template-submit:${record.id}`,
        template_code: TEMPLATE_CODE,
        channel_id: CHANNEL,
        content: BODY,
        category_code: '003001',
        message_type: 'BA',
        emphasize_type: 'NONE',
        security_flag: false,
        buttons: [{ button_type: 'WL', button_name: '마이 티켓 보기', link_mo: 'https://peaket.example/my/tickets', link_pc: 'https://peaket.example/my/tickets' }],
        content_sha256: contentSha256Of(definition()),
        provider_template_id: '',
      },
    });

    const refreshed = await provider.refresh(recordOf({ providerTemplateId: null, providerStatus: 'UNKNOWN' }));
    expect(refreshed).toEqual({ providerStatus: 'REJECTED', rejectReasonCode: 'AD_UNDECLARED', comments: '광고성 문구가 있습니다', providerTemplateId: 'TP-1' });
    expect(core.calls[1]).toMatchObject({
      method: 'GetNotificationTemplateStatus',
      req: { template_code: TEMPLATE_CODE, channel_id: CHANNEL, content: BODY, provider_template_id: '' },
    });
  });

  test('N-T36 ⑮ core가 없거나 UNAVAILABLE이면 503 notify-sender-unavailable로 닫는 어댑터를 고른다', async () => {
    const core = await coreServer({
      SubmitNotificationTemplate: (_call: grpc.ServerUnaryCall<Message, Message>, cb: grpc.sendUnaryData<Message>) => cb({ code: grpc.status.UNAVAILABLE, details: '제공자에 닿지 못했습니다' } as grpc.ServiceError),
      GetNotificationTemplateStatus: (_call: grpc.ServerUnaryCall<Message, Message>, cb: grpc.sendUnaryData<Message>) => cb({ code: grpc.status.UNAVAILABLE, details: '제공자에 닿지 못했습니다' } as grpc.ServiceError),
    });
    const provider = new GrpcCoreNotificationTemplateProvider({ address: core.address });
    closers.push(async () => provider.close());
    await expect(provider.submit(recordOf(), definition())).rejects.toBeInstanceOf(NotificationTemplateProviderUnavailableError);

    expect(notificationTemplateProviderFromEnv({ PEAKET_ENV: 'ci' })).toBeInstanceOf(UnavailableNotificationTemplateProvider);
    const wired = notificationTemplateProviderFromEnv({ PEAKET_ENV: 'ci', PEAKET_CORE_GRPC_URL: '127.0.0.1:1', PEAKET_INTERNAL_TOKEN: 'tok' });
    expect(wired).toBeInstanceOf(GrpcCoreNotificationTemplateProvider);
    (wired as GrpcCoreNotificationTemplateProvider).close();
  });

  test('N-T36 ⑯ 제출 결과를 몰라 ID가 비었던 판은 상태 새로 고침이 제공자 목록에서 찾은 ID를 장부에 입양한다', async () => {
    const def = definition();
    class ProbeProvider implements NotificationTemplateProvider {
      refreshResult: NotificationTemplateProviderRefresh = { providerStatus: 'APPROVED', rejectReasonCode: null, comments: null, providerTemplateId: 'TP-ADOPT' };
      async submit(): Promise<NotificationTemplateProviderSubmission> {
        return { provider: 'SOLAPI', providerTemplateId: null, providerStatus: 'UNKNOWN' };
      }
      async refresh(): Promise<NotificationTemplateProviderRefresh> {
        return this.refreshResult;
      }
    }
    const catalog: NotificationTemplateCatalog = { get: () => def };
    const store = new MemoryNotificationTemplateStore();
    const provider = new ProbeProvider();
    const app = new NotificationTemplates({
      store,
      catalog,
      provider,
      idempotency: new MemoryNotificationTemplateIdempotency(),
      audit: new NoopNoticeTemplateAudit(),
      clock: fakeClock({ now: NOW }),
    });
    const idem = () => ({ key: randomUUID(), requestHash: randomBytes(32).toString('hex') });
    const owner = { accountId: randomUUID(), sessionId: randomUUID(), role: 'operator' };
    const created = await app.create({ kind: 'BOOKING_CONFIRMED', locale: 'ko', version: 1 }, owner, idem());
    await app.review(created.templateId, { decision: 'APPROVED', checklistVersion: 'v1', checks: [...REVIEW_CHECK_IDS] }, { ...owner, accountId: randomUUID(), role: 'cs_lead' }, idem());
    const submitted = await app.submit(created.templateId, owner, idem());
    expect(submitted).toMatchObject({ status: 'SUBMITTED', providerStatus: 'UNKNOWN', providerTemplateId: null });

    const refreshed = await app.refresh(created.templateId, owner);
    expect(refreshed).toMatchObject({ status: 'APPROVED', providerStatus: 'APPROVED', providerTemplateId: 'TP-ADOPT' });
    expect((await store.findById(created.templateId))?.providerTemplateId).toBe('TP-ADOPT');
  });
});
