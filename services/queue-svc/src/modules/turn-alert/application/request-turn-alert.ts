// 차례 임박 웹 푸시 신청(openapi createQueueTurnAlert, ADR-0533). 대기 참여를 확인하고 신청 하나를 넣는다. 같은 참여로 다시 불러도 결과가 같다.
import { type EventSchedules, saleEndOf } from '../../entry/index.js';
import type { TurnAlertStore } from '../domain/turn-alert.js';

export type RequestTurnAlertResult = 'OK' | 'QUEUE_NOT_FOUND' | 'ENTRY_NOT_FOUND' | 'ALREADY_ADMITTED';

export class RequestTurnAlert {
  constructor(
    private readonly store: TurnAlertStore,
    private readonly schedules: EventSchedules,
  ) {}

  async run(i: { eventId: string; accountId: string; pid: string; pidPrev?: string }): Promise<RequestTurnAlertResult> {
    const schedule = await this.schedules.get(i.eventId);
    if (!schedule) return 'QUEUE_NOT_FOUND';
    // pid 키 전환 기간에는 기록이 옛 pid 키에만 있을 수 있다(queue-admission §3)
    for (const pid of i.pidPrev && i.pidPrev !== i.pid ? [i.pid, i.pidPrev] : [i.pid]) {
      const p = await this.store.participation(i.eventId, pid);
      if (p.state === 'ADMITTED') return 'ALREADY_ADMITTED';
      if (p.state === 'GONE') continue;
      await this.store.add({ eventId: i.eventId, entry: { accountId: i.accountId, pid, requestId: p.requestId }, number: p.number, expireAtMs: saleEndOf(schedule) });
      return 'OK';
    }
    return 'ENTRY_NOT_FOUND';
  }
}
