// 승인된 회차의 오픈 일정(core 내부 GET /internal/v1/events/onsale-opens). commands 모듈의 공개 클라이언트를 감싼다.
// core는 200행을 넘는 구간을 400(too-many-rows)으로 거절한다. 이 모듈이 보내는 구간은 늘 형식이 맞으므로 400은 행 상한으로 본다.
import type { OnsaleScheduleSource } from '../../commands/index.js';
import { TooManyOnsaleOpens, type OnsaleOpensSource } from '../domain/ports.js';

export class CoreOnsaleOpens implements OnsaleOpensSource {
  constructor(private readonly source: OnsaleScheduleSource) {}

  async opensBetween(fromMs: number, untilMs: number): Promise<readonly { readonly eventId: string; readonly opensAtMs: number }[]> {
    try {
      const rows = await this.source.opensBetween(fromMs, untilMs);
      // 예측은 처음 오픈만 한다. 추가 오픈 때는 오픈 알림 신청이 이미 지워져 0명으로 다시 계산하면 남긴 예측을 덮는다(ADR-0707)
      return rows.filter((r) => r.extra !== true).map((r) => ({ eventId: r.eventId, opensAtMs: r.opensAtMs }));
    } catch (e) {
      if (e instanceof Error && e.message === 'onsale-schedule-http-400') throw new TooManyOnsaleOpens();
      throw e;
    }
  }
}
