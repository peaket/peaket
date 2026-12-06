// 시험·local용 계기 원천(F-04-21, 계획 §3.5). 씨앗 맵의 키는 `${eventId}|${stage}|${rule}`이다.
// 씨앗이 없으면 undefined(규칙 없음)이고, fail이면 던져 503 경계를 시험한다.
import type { TriggerVerdict } from '../domain/decision.js';
import type { DecisionTriggerSource } from '../domain/ports.js';

export class MemoryDecisionTriggerSource implements DecisionTriggerSource {
  private readonly seeds: ReadonlyMap<string, TriggerVerdict>;
  private readonly fail: boolean;

  constructor(seeds: ReadonlyMap<string, TriggerVerdict> = new Map(), o: { fail?: boolean } = {}) {
    this.seeds = seeds;
    this.fail = o.fail === true;
  }

  async verdictOf(i: { eventId: string; stage: string; rule: string }): Promise<TriggerVerdict | undefined> {
    if (this.fail) throw new Error('계기 규칙 원천을 읽지 못했습니다');
    return this.seeds.get(`${i.eventId}|${i.stage}|${i.rule}`);
  }
}
