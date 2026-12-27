// ops-svc 소비자의 토픽 나눔(F-06-2 GAT-280). 키 단위 소비자는 처리기 하나를 받으므로 토픽마다 처리기를 고른다:
// ops.command-events는 OpsCommandEventsHandler, support.cases-requested는 CaseRequestsHandler,
// identity.accounts-withdrawn은 AccountWithdrawnEventsHandler다. 이 파일은 Kafka 클라이언트를 싣지 않는다.
import type { ConsumedMessage, KeyedHandler } from '@peaket/platform';
import { type AccountWithdrawnEventsHandler, type AccountWithdrawnRecord, ACCOUNTS_WITHDRAWN_TOPIC } from './account-withdrawn-events.js';
import { CS_CASES_REQUESTED_TOPIC, type CaseRequestRecord, type CaseRequestsHandler } from './case-requests.js';
import type { OpsCommandEventsHandler, OpsCommandRecord } from './command-events.js';

export type OpsRecord = { topic: 'command'; r: OpsCommandRecord } | { topic: 'case'; r: CaseRequestRecord } | { topic: 'withdrawn'; r: AccountWithdrawnRecord };

export class OpsTopicsHandler implements KeyedHandler<OpsRecord> {
  constructor(
    private readonly commands: OpsCommandEventsHandler,
    private readonly cases?: CaseRequestsHandler,
    private readonly withdrawn?: AccountWithdrawnEventsHandler,
  ) {}

  decode(m: ConsumedMessage): OpsRecord {
    if (m.topic === CS_CASES_REQUESTED_TOPIC && this.cases) return { topic: 'case', r: this.cases.decode(m) };
    if (m.topic === ACCOUNTS_WITHDRAWN_TOPIC && this.withdrawn) return { topic: 'withdrawn', r: this.withdrawn.decode(m) };
    return { topic: 'command', r: this.commands.decode(m) };
  }

  keyOf(e: OpsRecord): string {
    if (e.topic === 'withdrawn' && this.withdrawn) return `account:${this.withdrawn.keyOf(e.r)}`;
    return e.topic === 'case' && this.cases ? `case:${this.cases.keyOf(e.r)}` : this.commands.keyOf(e.r as OpsCommandRecord);
  }

  eventKeyOf(e: OpsRecord): string | undefined {
    if (e.topic === 'withdrawn' && this.withdrawn) return this.withdrawn.eventKeyOf(e.r);
    return e.topic === 'case' && this.cases ? this.cases.eventKeyOf(e.r) : this.commands.eventKeyOf(e.r as OpsCommandRecord);
  }

  async handle(e: OpsRecord): Promise<void> {
    if (e.topic === 'case' && this.cases) return this.cases.handle(e.r);
    if (e.topic === 'withdrawn' && this.withdrawn) return this.withdrawn.handle(e.r);
    return this.commands.handle(e.r as OpsCommandRecord);
  }
}
