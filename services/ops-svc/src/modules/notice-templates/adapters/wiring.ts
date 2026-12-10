// F-06-11 알림 템플릿 제공자 시작 조립(SCR-073, ADR-0391 결정 5). AppModule이 부른다.
// PEAKET_CORE_GRPC_URL이 있으면 core-svc notify 내부 gRPC, 없으면 기존처럼 닫힌 503 제공자다.
// 메모리 조립의 시험 흐름은 MemoryNotificationTemplateProvider를 그대로 쓴다(이 함수는 운영 조립에서만 부른다).
import type { NotificationTemplateProvider } from '../domain/notification-template-ports.js';
import { GrpcCoreNotificationTemplateProvider } from './grpc-core-notification-template-provider.js';
import { UnavailableNotificationTemplateProvider } from './memory-notification-template-provider.js';

export interface NotificationTemplateWiring {
  readonly provider?: NotificationTemplateProvider;
}

const has = (v: string | undefined): v is string => typeof v === 'string' && v.trim() !== '';

/** 넘긴 값이 먼저다. 없으면 PEAKET_CORE_GRPC_URL·PEAKET_INTERNAL_TOKEN으로 만든다 */
export function notificationTemplateProviderFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  given: NotificationTemplateWiring = {},
): NotificationTemplateProvider {
  if (given.provider) return given.provider;
  const address = env.PEAKET_CORE_GRPC_URL;
  if (!has(address)) return new UnavailableNotificationTemplateProvider();
  const token = has(env.PEAKET_INTERNAL_TOKEN) ? env.PEAKET_INTERNAL_TOKEN : undefined;
  return new GrpcCoreNotificationTemplateProvider({ address, ...(token ? { token } : {}) });
}
