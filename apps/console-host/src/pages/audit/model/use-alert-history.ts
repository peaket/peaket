// SCR-031 인시던트 리플레이에 놓을 지난 경보 읽기. 경보를 받지 못해도 명령만으로 재생하고, 빠진 까닭을 함께 알린다.
import { useQuery } from '@tanstack/react-query';
import { opsApiAvailable } from '@/shared/api';
import { failureOf } from '@/shared/api/ops-read';
import type { OpsAlert } from '@peaket/api-client/model';
import type { AuditFilterValue } from './audit-filter';
import { alertHistoryQuery } from './audit-queries';

const NO_ALERTS: readonly OpsAlert[] = [];

/** 경보를 얼마나 받았는가. partial은 서버가 뒤의 경보를 뺀 것이다 */
export type AlertHistoryStatus = 'loading' | 'ready' | 'partial' | 'failed' | 'forbidden';

export interface AlertHistory {
  alerts: readonly OpsAlert[];
  status: AlertHistoryStatus;
  reload(): void;
}

/** canRead는 세션을 아직 모르면 null이다 */
export function useAlertHistory({ eventId, period, canRead }: { eventId: string | null; period: AuditFilterValue['period']; canRead: boolean | null }): AlertHistory {
  const read = useQuery({ ...alertHistoryQuery(eventId, period), enabled: canRead === true && opsApiAvailable() });

  const statusOf = (): AlertHistoryStatus => {
    if (canRead === false || (read.error && failureOf(read.error).status === 403)) return 'forbidden';
    if (read.data) return read.data.hasMore ? 'partial' : 'ready';
    return read.isLoadingError ? 'failed' : 'loading';
  };

  return { alerts: read.data?.items ?? NO_ALERTS, status: statusOf(), reload: () => void read.refetch() };
}
