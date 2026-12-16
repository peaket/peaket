// 검표 v0 유스케이스(docs/features/offline-gate.md §13 동작 2). 온라인 전용: 찍을 때마다 서버가 판정한다(K10의 v0).
// 검표 스태프 배정은 모듈 공개 함수(ticket-admin)로 하고, 이 층은 배정 확인 결과를 HTTP 오류·판정 본문으로 바꾼다.
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock, ProblemError, serverBusy } from '@peaket/platform';
import { kstIso } from '../../inventory/index.js';
import { TICKET_STORE, type TicketStore } from '../domain/ports.js';
import type { ScanVerdict } from '../domain/ticket.js';

const notAssigned = () => new ProblemError({ type: 'not-assigned', status: 403, title: '이 회차의 검표 스태프가 아닙니다' });

@Injectable()
export class TicketService {
  constructor(
    @Inject(TICKET_STORE) private readonly store: TicketStore,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * 배정되지 않은 스태프는 403 not-assigned다.
   * 배정된 스태프라면 코드를 판정해 ADMIT·ALREADY_ENTERED·INVALID·WRONG_EVENT 중 하나를 돌려준다.
   * 판정과 입장 시각 기록은 저장소의 조건부 갱신 하나에서 함께 일어나므로 동시에 찍어도 통과는 하나다.
   */
  async scan(eventId: string, staffAccountId: string, code: string): Promise<ScanVerdict> {
    const r = await this.store.scan(eventId, staffAccountId, code, this.clock.now());
    switch (r.kind) {
      case 'not-assigned':
        throw notAssigned();
      case 'busy':
        throw serverBusy();
      case 'invalid':
        return { result: 'INVALID' };
      case 'wrong-event':
        return { result: 'WRONG_EVENT' };
      case 'admitted':
        return { result: 'ADMIT', ticketId: r.ticketId, seatId: r.seatId, enteredAt: kstIso(r.enteredAtMs) };
      case 'already-entered':
        return { result: 'ALREADY_ENTERED', ticketId: r.ticketId, seatId: r.seatId, enteredAt: kstIso(r.enteredAtMs) };
    }
  }
}
