// 두 경보 표를 시간순 기록의 줄로 옮긴다: Alertmanager가 보낸 기록과, 우리 서비스가 직접 연 경보(경보 패널도 둘을 합쳐 보인다).
// 다른 경보 아래 접힌 줄은 뺀다(콘솔이 보이는 규칙과 같다).
import type { AlertRecordHistory, OpsAlertHistory } from '../../alerts/index.js';
import type { TimelineLine } from '../../reports/index.js';
import type { IncidentAlerts } from '../domain/ports.js';

const lineOf = (a: { startsAtMs: number; severity: string; title: string; endsAtMs?: number }): TimelineLine => ({
  kind: 'ALERT',
  at: new Date(a.startsAtMs).toISOString(),
  severity: a.severity as NonNullable<TimelineLine['severity']>,
  title: a.title,
  ...(a.endsAtMs !== undefined ? { endedAt: new Date(a.endsAtMs).toISOString() } : {}),
});

export class RecordedAlerts implements IncidentAlerts {
  constructor(
    private readonly history: AlertRecordHistory,
    private readonly opened: OpsAlertHistory,
  ) {}

  async overlapping({ eventId, ...q }: Parameters<IncidentAlerts['overlapping']>[0]): Promise<readonly TimelineLine[]> {
    const [recorded, opened] = await Promise.all([
      this.history.overlapping({ ...q, ...(eventId !== undefined ? { eventKey: eventId } : {}) }),
      this.opened.overlapping({ ...q, ...(eventId !== undefined ? { eventId } : {}) }),
    ]);
    const lines = [
      ...recorded.filter((a) => a.foldedUnder === undefined).map(lineOf),
      ...opened.map((a) => lineOf({ startsAtMs: a.createdAtMs, severity: a.severity, title: a.reason, ...(a.resolvedAtMs !== undefined ? { endsAtMs: a.resolvedAtMs } : {}) })),
    ];
    return lines.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).slice(0, q.limit);
  }
}
