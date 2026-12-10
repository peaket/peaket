// 재평가 대기 격리 유스케이스(F-04-21-consume, OPS-250, 계획 §4.2·§4.4).
// ① 사람 슬롯에서 대기 기록 찾기 → ② 회차 슬롯 Lua로 격리 → ③ 다시 찾아 대기가 끝났으면 표시 보정.
// 조회와 쓰기는 해시 슬롯이 달라 한 Lua로 묶을 수 없으므로, apply 뒤 한 번 더 확인해 교차 슬롯 경합을 보정한다.
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '@peaket/platform';
import type { IsolationApplied, ReassessPattern } from '../domain/reassess.js';
import { WAITING_ISOLATION_STORE, type WaitingIsolationStore } from '../domain/ports.js';

const NONE: IsolationApplied = { result: 'NOT_WAITING', waiting: 0, isolations: 0, cap: 0 };

@Injectable()
export class IsolateWaiting {
  constructor(
    @Inject(WAITING_ISOLATION_STORE) private readonly store: WaitingIsolationStore,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async run(i: { eventId: string; pid: string; eventKey: string; pattern: ReassessPattern }): Promise<IsolationApplied> {
    const first = await this.store.lookup({ eventId: i.eventId, pid: i.pid });
    if (first.kind !== 'WAITING') return NONE;

    const applied = await this.store.apply({
      eventId: i.eventId,
      eventKey: i.eventKey,
      pattern: i.pattern,
      seq: first.entry.seq,
      fieldHash: first.entry.fieldHash,
      nowMs: this.clock.now(),
    });
    if (applied.result !== 'ISOLATED') return applied;

    // apply 사이에 입장 확정(q:adm)이나 대기 취소가 끝났을 수 있다. 같은 대기 기록이 아니면 되돌리고 NOT_WAITING이다
    const second = await this.store.lookup({ eventId: i.eventId, pid: i.pid });
    if (second.kind !== 'WAITING' || second.entry.kind !== first.entry.kind || second.entry.seq !== first.entry.seq || second.entry.fieldHash !== first.entry.fieldHash) {
      if (applied.writtenVerify !== undefined) {
        try {
          await this.store.compensate({ eventId: i.eventId, eventKey: i.eventKey, fieldHash: first.entry.fieldHash, writtenVerify: applied.writtenVerify });
        } catch {
          // 보정이 실패해도 NOT_WAITING으로 답한다. 20분 뒤 표시가 만료된다(계획 §4.4)
        }
      }
      return NONE;
    }
    return applied;
  }
}
