// F-06-11 SCR-073 ops-svc → core-svc notify 알림 템플릿 제공자 어댑터(ADR-0391 결정 5, notify §4.12.3).
// 장부·권한·감사는 ops-svc가 쥐고, Solapi 키·HMAC·제공자 필드 옮기기는 core-svc가 맡는다(내부 gRPC NotificationTemplateService).
// core가 없거나 닿지 못하면 503 notify-sender-unavailable로 닫는다(기존 닫힌 제공자와 같은 계약).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import { createGrpcClient, INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER, type GrpcLbProfile } from '@peaket/platform';
import { rejectReasonFromComments, type NotificationTemplateDefinition, type NotificationTemplateRecord, type ProviderStatus } from '../domain/notification-template.js';
import {
  NotificationTemplateProviderUnavailableError,
  type NotificationTemplateProvider,
  type NotificationTemplateProviderRefresh,
  type NotificationTemplateProviderSubmission,
} from '../domain/notification-template-ports.js';

const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
/** 등록과 검수 요청을 한 번에 기다린다(제공자 호출 하나는 core가 10초 [가정]에 끊는다) */
export const TEMPLATE_PROVIDER_DEADLINE_MS = 20_000;
const CALLER = 'ops-svc';

type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Record<string, unknown>) => void) => grpc.ClientUnaryCall;
type TemplateClient = grpc.Client & { SubmitNotificationTemplate: Unary; GetNotificationTemplateStatus: Unary };
type CorePackage = { NotificationTemplateService: grpc.ServiceClientConstructor };

let loaded: CorePackage | undefined;
function corePackage(): CorePackage {
  if (!loaded) {
    const def = protoLoader.fromJSON(coreV1Core as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
    loaded = (grpc.loadPackageDefinition(def) as unknown as { peaket: { core: { v1: CorePackage } } }).peaket.core.v1;
  }
  return loaded;
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const PROVIDER_STATUSES = new Set<ProviderStatus>(['PENDING', 'INSPECTING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'DELETED', 'UNKNOWN']);

/** core.proto 열거 이름(`NOTIFICATION_TEMPLATE_PROVIDER_STATUS_PENDING`)을 장부 상태로 옮긴다 */
export function providerStatusOfProto(raw: unknown): ProviderStatus {
  const value = text(raw).toUpperCase().replace(/^NOTIFICATION_TEMPLATE_PROVIDER_STATUS_/, '');
  return PROVIDER_STATUSES.has(value as ProviderStatus) ? (value as ProviderStatus) : 'UNKNOWN';
}

const buttonOf = (raw: Readonly<Record<string, unknown>>) => ({
  button_type: text(raw.type),
  button_name: text(raw.name),
  link_mo: text(raw.linkMo),
  link_pc: text(raw.linkPc),
});

export interface GrpcCoreNotificationTemplateProviderOptions {
  /** core-svc 업무 gRPC 주소(PEAKET_CORE_GRPC_URL) */
  readonly address: string;
  /** 내부 공유 토큰(PEAKET_INTERNAL_TOKEN). 없으면 local·ci처럼 머리를 싣지 않는다 */
  readonly token?: string;
  readonly profile?: GrpcLbProfile;
}

export class GrpcCoreNotificationTemplateProvider implements NotificationTemplateProvider {
  readonly #client: TemplateClient;
  readonly #token: string | undefined;

  constructor(o: GrpcCoreNotificationTemplateProviderOptions) {
    const at = o.address.lastIndexOf(':');
    const port = Number(o.address.slice(at + 1));
    if (at <= 0 || !Number.isInteger(port) || port <= 0 || port > 65_535) throw new Error('PEAKET_CORE_GRPC_URL은 host:port여야 한다');
    this.#client = createGrpcClient(corePackage().NotificationTemplateService, {
      host: o.address.slice(0, at),
      port,
      profile: o.profile ?? 'service',
      dependency: 'core-svc',
      timeoutCapMs: TEMPLATE_PROVIDER_DEADLINE_MS,
      caller: CALLER,
      internalToken: o.token ?? '',
    }) as unknown as TemplateClient;
    this.#token = o.token;
  }

  async submit(record: NotificationTemplateRecord, def: NotificationTemplateDefinition): Promise<NotificationTemplateProviderSubmission> {
    const answer = await this.#call('SubmitNotificationTemplate', {
      request_id: `notify-template-submit:${record.id}`,
      template_code: record.templateCode,
      channel_id: record.channelId,
      content: def.body,
      category_code: def.categoryCode ?? '',
      message_type: record.messageType,
      emphasize_type: record.emphasizeType,
      security_flag: record.securityFlag,
      buttons: def.buttons.map(buttonOf),
      content_sha256: record.contentSha256,
      provider_template_id: record.providerTemplateId ?? '',
    });
    const providerStatus = providerStatusOfProto(answer.provider_status);
    return {
      provider: 'SOLAPI',
      providerTemplateId: text(answer.provider_template_id) || null,
      providerStatus,
      rejectReasonCode: providerStatus === 'REJECTED' ? rejectReasonFromComments(text(answer.comments) || null) : null,
    };
  }

  async refresh(record: NotificationTemplateRecord): Promise<NotificationTemplateProviderRefresh> {
    const answer = await this.#call('GetNotificationTemplateStatus', {
      request_id: `notify-template-status:${record.id}`,
      provider_template_id: record.providerTemplateId ?? '',
      template_code: record.templateCode,
      channel_id: record.channelId,
      content: record.bodySnapshot,
      content_sha256: record.contentSha256,
    });
    const providerStatus = providerStatusOfProto(answer.provider_status);
    const comments = text(answer.comments) || null;
    return {
      providerStatus,
      rejectReasonCode: providerStatus === 'REJECTED' ? rejectReasonFromComments(comments) : null,
      comments,
      providerTemplateId: text(answer.provider_template_id) || null,
    };
  }

  async #call(method: string, req: object): Promise<Record<string, unknown>> {
    try {
      return await new Promise<Record<string, unknown>>((resolve, reject) => {
        const metadata = new grpc.Metadata();
        if (this.#token) {
          metadata.set(INTERNAL_GRPC_TOKEN_HEADER, this.#token);
          metadata.set(INTERNAL_GRPC_CALLER_HEADER, CALLER);
        }
        (this.#client as unknown as Record<string, Unary>)[method]!(req, metadata, { deadline: Date.now() + TEMPLATE_PROVIDER_DEADLINE_MS }, (e, v) => (e ? reject(e) : resolve(v ?? {})));
      });
    } catch (e) {
      // core가 닫혔거나 데드라인을 넘겼거나 요청을 거절했다. 장부를 바꾸지 않고 503으로 다시 시도하게 한다
      throw new NotificationTemplateProviderUnavailableError(e);
    }
  }

  /** Nest가 모듈을 닫을 때 채널을 끊는다 */
  onModuleDestroy(): void {
    this.close();
  }

  close(): void {
    this.#client.close();
  }
}
