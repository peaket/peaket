// 경보 기록(alerts 모듈)을 시간순 기록의 줄로 옮긴다. 다른 경보 아래 접힌 줄은 뺀다(콘솔이 보이는 규칙과 같다).
import type { AlertRecordHistory } from '../../alerts/index.js';
import type { TimelineLine } from '../../reports/index.js';
import type { IncidentAlerts } from '../domain/ports.js';

export class RecordedAlerts implements IncidentAlerts {
  constructor(private readonly history: AlertRecordHistory) {}

  async overlapping({ eventId, ...q }: Parameters<IncidentAlerts['overlapping']>[0]): Promise<readonly TimelineLine[]> {
    const found = await this.history.overlapping({ ...q, ...(eventId !== undefined ? { eventKey: eventId } : {}) });
    return found
      .filter((a) => a.foldedUnder === undefined)
      .map((a) => ({
        kind: 'ALERT' as const,
        at: new Date(a.startsAtMs).toISOString(),
        severity: a.severity,
        title: a.title,
        ...(a.endsAtMs !== undefined ? { endedAt: new Date(a.endsAtMs).toISOString() } : {}),
      }));
  }
}
