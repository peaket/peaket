// 선언한 인시던트의 경보를 보낸다(docs/observability.md §5 '진단 증거', ADR-0704).
// 선언 트랜잭션 안에서는 바깥을 부르지 않는다. 보낸 때를 행에 남기고, 보내지 못한 것은 다음 바퀴에 다시 보낸다.
// 같은 선언을 두 번 보내도 Alertmanager는 이름표가 같은 경보를 하나로 본다.
import type { IncidentAlarm, IncidentStore } from '../domain/ports.js';

const BATCH = 20;

export class SendIncidentAlarms {
  constructor(
    private readonly store: Pick<IncidentStore, 'unsent' | 'markSent'>,
    private readonly alarm: IncidentAlarm,
    private readonly now: () => number,
  ) {}

  async runOnce(): Promise<number> {
    const waiting = await this.store.unsent(BATCH);
    for (const incident of waiting) {
      await this.alarm.send(incident, this.now());
      await this.store.markSent(incident.incidentId, this.now());
    }
    return waiting.length;
  }
}
