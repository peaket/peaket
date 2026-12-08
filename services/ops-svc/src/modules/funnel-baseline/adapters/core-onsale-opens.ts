// 기준선을 낼 회차 목록(core 내부 GET /internal/v1/events/onsale-opens, 반열린 구간 [from, to)). commands 모듈의 공개 클라이언트를 감싼다.
// 규모(scale)는 core 판매 설정 값 그대로다(없으면 null). 읽지 못하면 던진다(갱신 작업이 그 틱을 건너뛴다).
import type { OnsaleScheduleSource } from '../../commands/index.js';
import type { BaselineOnsaleOpen, OnsaleOpensSource } from '../domain/funnel-baseline.js';

export class CoreBaselineOnsaleOpens implements OnsaleOpensSource {
  constructor(private readonly source: OnsaleScheduleSource) {}

  async list(fromMs: number, toMs: number): Promise<readonly BaselineOnsaleOpen[]> {
    const rows = await this.source.opensBetween(fromMs, toMs);
    return rows.map((r) => ({ eventId: r.eventId, opensAtMs: r.opensAtMs, scale: r.scale }));
  }
}
