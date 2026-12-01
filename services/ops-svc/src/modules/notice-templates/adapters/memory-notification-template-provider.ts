// 메모리 조립·시험용 제공자 흉내(SCR-073). 제출하면 PENDING, 첫 상태 새로 고침에 APPROVED가 된다.
// 실제 Solapi/카카오 심사는 core-svc notify 몫이고(ADR-0391 결정 5), 운영 조립은 아직 닫힌 제공자를 쓴다.
import type {
  NotificationTemplateProvider,
  NotificationTemplateProviderRefresh,
  NotificationTemplateProviderSubmission,
} from '../domain/notification-template-ports.js';
import { NotificationTemplateProviderUnavailableError } from '../domain/notification-template-ports.js';
import type { NotificationTemplateDefinition, NotificationTemplateRecord } from '../domain/notification-template.js';

export class MemoryNotificationTemplateProvider implements NotificationTemplateProvider {
  readonly submissions = new Map<string, { providerTemplateId: string; providerStatus: NotificationTemplateProviderRefresh['providerStatus']; rejectReasonCode: NotificationTemplateProviderRefresh['rejectReasonCode']; comments: string | null }>();

  async submit(record: NotificationTemplateRecord, _def: NotificationTemplateDefinition): Promise<NotificationTemplateProviderSubmission> {
    const providerTemplateId = `SIM-${record.templateCode}`;
    this.submissions.set(record.id, { providerTemplateId, providerStatus: 'PENDING', rejectReasonCode: null, comments: null });
    return { provider: 'SOLAPI', providerTemplateId, providerStatus: 'PENDING' };
  }

  async refresh(record: NotificationTemplateRecord): Promise<NotificationTemplateProviderRefresh> {
    const state = this.submissions.get(record.id);
    const providerStatus = state?.providerStatus ?? record.providerStatus ?? 'PENDING';
    if (providerStatus === 'PENDING' || providerStatus === 'INSPECTING') {
      this.submissions.set(record.id, { providerTemplateId: state?.providerTemplateId ?? `SIM-${record.templateCode}`, providerStatus: 'APPROVED', rejectReasonCode: null, comments: null });
      return { providerStatus: 'APPROVED', rejectReasonCode: null, comments: null };
    }
    return { providerStatus, rejectReasonCode: state?.rejectReasonCode ?? record.rejectReasonCode ?? null, comments: state?.comments ?? null };
  }
}

/** 제공자 어댑터가 아직 없는 조립(운영). 계약대로 503 notify-sender-unavailable로 닫는다 */
export class UnavailableNotificationTemplateProvider implements NotificationTemplateProvider {
  async submit(): Promise<NotificationTemplateProviderSubmission> {
    throw new NotificationTemplateProviderUnavailableError(new Error('제공자 제출 어댑터가 없습니다'));
  }

  async refresh(): Promise<NotificationTemplateProviderRefresh> {
    throw new NotificationTemplateProviderUnavailableError(new Error('제공자 상태 확인 어댑터가 없습니다'));
  }
}
