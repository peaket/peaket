// 유보석·초대권 모듈 조립(ADR-0710~0712). 저장소·클라이언트는 조립하는 쪽(src/reserved-seats-wiring.ts, 시험)이 골라 넘긴다.
import { type DynamicModule, Module } from '@nestjs/common';
import type { Clock } from '@peaket/platform';
import type { EventOwners, PaperTickets } from '../box-office/index.js';
import type { ReservedSeatBits } from '../inventory/index.js';
import { InvitationTickets } from './application/invitation-tickets.js';
import { Invitations } from './application/invitations.js';
import { ManageReservedSeats, ReleaseScheduledSeats } from './application/release-seats.js';
import { ReadSeatUsage } from './application/read-seat-usage.js';
import { ReserveSeats } from './application/reserve-seats.js';
import { ReservedSeatBoard } from './application/reserved-seat-board.js';
import { ReservedSeatRunner } from './application/reserved-seat-runner.js';
import { SeatEvents } from './application/seat-events.js';
import { SyncReservedSeats } from './application/sync-reserved-seats.js';
import type { InvitationStore, ReservedSeatCatalog, ReservedSeatLogger, ReservedSeatSignals, ReservedSeatStore } from './domain/ports.js';
import { InternalSeatUsageController } from './inbound/internal-seat-usage.controller.js';
import { PartnerInvitationsController, PartnerReservedSeatsController } from './inbound/partner-reserved-seats.controller.js';
import { ScannerInvitationsController } from './inbound/scanner-invitations.controller.js';

export interface ReservedSeatsModuleDeps {
  readonly reservations: ReservedSeatStore;
  readonly invitations: InvitationStore;
  readonly bits: ReservedSeatBits;
  readonly catalog: ReservedSeatCatalog;
  readonly owners: Pick<EventOwners, 'promoterOf' | 'eventInfo'>;
  readonly tickets: PaperTickets;
  readonly signals: ReservedSeatSignals;
  readonly clock: Clock;
  readonly logger: ReservedSeatLogger;
}

export interface ReservedSeatsParts {
  readonly board: ReservedSeatBoard;
  readonly usage: ReadSeatUsage;
  readonly reserve: ReserveSeats;
  readonly manage: ManageReservedSeats;
  readonly invitations: Invitations;
  readonly tickets: InvitationTickets;
  /** 정한 시각에 한꺼번에 풀기. 추가 오픈 같은 다른 기능도 이것을 부른다 */
  readonly releaseScheduled: ReleaseScheduledSeats;
  readonly sync: SyncReservedSeats;
  readonly runner: ReservedSeatRunner;
}

/** 쓰임새를 만든다. 실행기는 조립하는 쪽이 듣기 시작한 뒤 켜고 종료 때 끈다 */
export function createReservedSeats(d: ReservedSeatsModuleDeps): ReservedSeatsParts {
  const events = new SeatEvents(d);
  const sync = new SyncReservedSeats(d);
  const tickets = new InvitationTickets(d);
  const releaseScheduled = new ReleaseScheduledSeats({ ...d, sync });
  return {
    board: new ReservedSeatBoard({ ...d, events }),
    usage: new ReadSeatUsage(d),
    reserve: new ReserveSeats({ ...d, events, sync }),
    manage: new ManageReservedSeats({ ...d, events, sync }),
    invitations: new Invitations({ ...d, events, issuing: tickets }),
    tickets,
    releaseScheduled,
    sync,
    runner: new ReservedSeatRunner({ ...d, release: releaseScheduled, sync, issuing: tickets }),
  };
}

@Module({})
export class ReservedSeatsModule {
  static register(parts: Pick<ReservedSeatsParts, 'board' | 'usage' | 'reserve' | 'manage' | 'invitations' | 'tickets'>): DynamicModule {
    return {
      module: ReservedSeatsModule,
      controllers: [PartnerReservedSeatsController, PartnerInvitationsController, ScannerInvitationsController, InternalSeatUsageController],
      providers: [
        { provide: ReservedSeatBoard, useValue: parts.board },
        { provide: ReadSeatUsage, useValue: parts.usage },
        { provide: ReserveSeats, useValue: parts.reserve },
        { provide: ManageReservedSeats, useValue: parts.manage },
        { provide: Invitations, useValue: parts.invitations },
        { provide: InvitationTickets, useValue: parts.tickets },
      ],
    };
  }
}
