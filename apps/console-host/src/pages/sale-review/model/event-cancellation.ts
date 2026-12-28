// SCR-048 commander 회차 취소 요청의 오류 글(openapi createOpsEventCancellation, ADR-0123 결정 6).
import { failureOf } from '@/shared/api/ops-read';

export interface EventCancellationProblem {
  text: string;
  /** 이미 진행 중인 요청이 있으면 그 요청 */
  requestId: string | null;
}

const TEXT_BY_TYPE: Readonly<Record<string, string>> = {
  'event-cancellation-active': '이 회차에는 이미 진행 중인 취소·연기 요청이 있습니다.',
  'event-cancelled': '이미 취소가 끝난 회차라 다시 요청할 수 없습니다.',
  'sale-not-suspended': '판매 중지된 공연의 회차만 요청할 수 있습니다. 새로 고쳐 지금 상태를 확인해 주세요.',
  'reauth-required': '다시 인증해야 합니다. 비밀번호·인증 앱 코드와 패스키로 확인해 주세요.',
  'reauth-unavailable': '지금은 다시 인증한 것을 확인하지 못합니다. 잠시 뒤 다시 시도해 주세요.',
  'event-refund-unavailable': '환불 서비스에 연결하지 못해 요청하지 않았습니다. 잠시 뒤 다시 시도해 주세요.',
  'invalid-body': '고른 회차와 사유를 다시 확인해 주세요.',
};

export function eventCancellationProblem(e: unknown): EventCancellationProblem {
  const { status, type = '' } = failureOf(e);
  const requestId = (e as { extensions?: { requestId?: unknown } } | null)?.extensions?.requestId;
  const fallback = status === 403 ? '회차 취소 요청은 commander만 할 수 있습니다.' : '회차 취소를 요청하지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
  return { text: TEXT_BY_TYPE[type] ?? fallback, requestId: type === 'event-cancellation-active' && typeof requestId === 'string' ? requestId : null };
}
