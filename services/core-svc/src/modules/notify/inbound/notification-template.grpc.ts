// F-06-11 SCR-073: ops-svc가 알림 템플릿 제공자 제출·상태 확인을 core-svc notify에 맡기는 내부 gRPC(ADR-0391 결정 5).
// 계약 원본은 docs/api/proto/peaket/core/v1/core.proto NotificationTemplateService다.
// 본문 원문은 로그에 남기지 않고 contentSha256·판 키·상태만 남긴다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import type { NotificationTemplateSubmissions } from '../application/template-submissions.js';
import {
  SolapiTemplateTransportError,
  TemplateProviderUnavailableError,
  type SubmitTemplateInput,
  type TemplateButtonInput,
  type TemplateProviderStatus,
  type TemplateStatusInput,
} from '../domain/template-submission.js';

const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const SERVICE = 'peaket.core.v1.NotificationTemplateService';

/** core.proto의 NotificationTemplateService 정의. 시험과 main이 같은 것을 쓴다 */
export function notificationTemplateServiceDefinition(): grpc.ServiceDefinition {
  const def = protoLoader.fromJSON(coreV1Core as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
  let node = grpc.loadPackageDefinition(def) as unknown as Record<string, unknown>;
  for (const p of ['peaket', 'core', 'v1']) node = node[p] as Record<string, unknown>;
  const service = node.NotificationTemplateService as { service?: grpc.ServiceDefinition } | undefined;
  if (!service?.service) throw new Error('core.proto에 NotificationTemplateService가 없습니다');
  return service.service;
}

export interface NotificationTemplateGrpcDeps {
  readonly submissions: Pick<NotificationTemplateSubmissions, 'submit' | 'status'>;
  /** 처리 실패를 남긴다(본문·comments는 넣지 않는다) */
  readonly onError?: (method: string, err: unknown) => void;
  readonly log?: (line: Record<string, unknown>) => void;
}

type Req = Record<string, unknown>;
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const texts = (v: unknown): TemplateButtonInput[] =>
  Array.isArray(v)
    ? v.flatMap((row) => {
        if (row === null || typeof row !== 'object') return [];
        const r = row as Record<string, unknown>;
        const type = text(r.button_type).trim();
        const name = text(r.button_name).trim();
        if (type === '' || name === '') return [];
        return [{ type, name, linkMo: text(r.link_mo).trim(), linkPc: text(r.link_pc).trim() }];
      })
    : [];

// 제공자(Solapi)가 받는 알림 유형·강조 유형의 닫힌 목록이다. 계약 밖 값은 INVALID_ARGUMENT로 거절한다.
const MESSAGE_TYPES = new Set(['BA', 'EX', 'AD', 'MI']);
const EMPHASIZE_TYPES = new Set(['NONE', 'TEXT', 'IMAGE', 'ITEM_LIST']);
const SHA256 = /^[a-f0-9]{64}$/;

const statusEnumOf = (status: TemplateProviderStatus): string => `NOTIFICATION_TEMPLATE_PROVIDER_STATUS_${status}`;

const invalid = (details: string): Partial<grpc.ServiceError> & Error => Object.assign(new Error(details), { code: grpc.status.INVALID_ARGUMENT, details });

function submitInputOf(req: Req): SubmitTemplateInput {
  const requestId = text(req.request_id).trim();
  const templateCode = text(req.template_code).trim();
  const channelId = text(req.channel_id).trim();
  const content = text(req.content);
  const categoryCode = text(req.category_code).trim();
  const messageType = text(req.message_type).trim() || 'BA';
  const emphasizeType = text(req.emphasize_type).trim() || 'NONE';
  const contentSha256 = text(req.content_sha256).trim().toLowerCase();
  const providerTemplateId = text(req.provider_template_id).trim();
  if (requestId === '') throw invalid('request_id가 비었습니다');
  if (templateCode === '' || templateCode.length > 200) throw invalid('template_code가 올바르지 않습니다');
  if (channelId === '') throw invalid('channel_id가 비었습니다');
  if (content.trim() === '') throw invalid('content가 비었습니다');
  if (content.length > 10_000) throw invalid('content가 너무 깁니다');
  if (!MESSAGE_TYPES.has(messageType)) throw invalid('message_type이 올바르지 않습니다');
  if (!EMPHASIZE_TYPES.has(emphasizeType)) throw invalid('emphasize_type이 올바르지 않습니다');
  if (contentSha256 !== '' && !SHA256.test(contentSha256)) throw invalid('content_sha256이 올바르지 않습니다');
  return {
    requestId,
    templateCode,
    channelId,
    content,
    categoryCode,
    messageType,
    emphasizeType,
    securityFlag: req.security_flag === true,
    buttons: texts(req.buttons),
    contentSha256,
    ...(providerTemplateId !== '' ? { providerTemplateId } : {}),
  };
}

function statusInputOf(req: Req): TemplateStatusInput {
  const requestId = text(req.request_id).trim();
  const providerTemplateId = text(req.provider_template_id).trim();
  const templateCode = text(req.template_code).trim();
  const channelId = text(req.channel_id).trim();
  const content = text(req.content);
  const contentSha256 = text(req.content_sha256).trim().toLowerCase();
  if (requestId === '') throw invalid('request_id가 비었습니다');
  if (providerTemplateId === '') {
    if (templateCode === '' || channelId === '' || content.trim() === '') throw invalid('provider_template_id가 없으면 template_code·channel_id·content가 필요합니다');
  }
  if (contentSha256 !== '' && !SHA256.test(contentSha256)) throw invalid('content_sha256이 올바르지 않습니다');
  return {
    requestId,
    templateCode,
    channelId,
    content,
    contentSha256,
    ...(providerTemplateId !== '' ? { providerTemplateId } : {}),
  };
}

export function notificationTemplateHandlers(deps: NotificationTemplateGrpcDeps): grpc.UntypedServiceImplementation {
  const log = deps.log ?? ((line: Record<string, unknown>) => console.log(JSON.stringify({ level: 'info', ...line })));
  const fail = (method: string, err: unknown): Partial<grpc.ServiceError> => {
    deps.onError?.(method, err);
    if (err instanceof TemplateProviderUnavailableError) return { code: grpc.status.UNAVAILABLE, details: '제공자에 닿지 못했습니다' };
    if (err instanceof SolapiTemplateTransportError) return { code: grpc.status.UNAVAILABLE, details: '제공자 상태를 확인하지 못했습니다' };
    if (typeof err === 'object' && err !== null && typeof (err as { code?: unknown }).code === 'number') return err as Partial<grpc.ServiceError>;
    log({ kind: 'notify-template-grpc-error', service: SERVICE, method });
    return { code: grpc.status.INTERNAL, details: '알림 템플릿 제공자 호출을 마치지 못했습니다' };
  };

  return {
    SubmitNotificationTemplate: (call: grpc.ServerUnaryCall<Req, object>, cb: grpc.sendUnaryData<object>) => {
      let input: SubmitTemplateInput;
      try {
        input = submitInputOf(call.request);
      } catch (e) {
        cb(fail('SubmitNotificationTemplate', e));
        return;
      }
      deps.submissions
        .submit(input)
        .then(
          (r) => {
            log({ kind: 'notify-template-submit', stage: 'done', requestId: input.requestId, templateCode: input.templateCode, providerStatus: r.providerStatus, inspectionRequested: r.inspectionRequested, contentSha256: input.contentSha256 });
            cb(null, {
              provider_template_id: r.providerTemplateId ?? '',
              provider_status: statusEnumOf(r.providerStatus),
              comments: r.comments ?? '',
              inspection_requested: r.inspectionRequested,
            });
          },
          (err: unknown) => cb(fail('SubmitNotificationTemplate', err)),
        );
    },
    GetNotificationTemplateStatus: (call: grpc.ServerUnaryCall<Req, object>, cb: grpc.sendUnaryData<object>) => {
      let input: TemplateStatusInput;
      try {
        input = statusInputOf(call.request);
      } catch (e) {
        cb(fail('GetNotificationTemplateStatus', e));
        return;
      }
      deps.submissions
        .status(input)
        .then(
          (r) => {
            log({ kind: 'notify-template-status', stage: 'done', requestId: input.requestId, templateCode: input.templateCode, providerTemplateId: r.providerTemplateId ?? undefined, providerStatus: r.providerStatus, contentSha256: input.contentSha256 });
            cb(null, {
              provider_template_id: r.providerTemplateId ?? '',
              provider_status: statusEnumOf(r.providerStatus),
              comments: r.comments ?? '',
            });
          },
          (err: unknown) => cb(fail('GetNotificationTemplateStatus', err)),
        );
    },
  };
}

/** 시험·감사 로그에 쓰는 호출 이름 */
export const NOTIFICATION_TEMPLATE_GRPC_SERVICE = SERVICE;
