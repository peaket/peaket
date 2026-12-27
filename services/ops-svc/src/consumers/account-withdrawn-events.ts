// ops-svc Kafka 소비자: identity.accounts-withdrawn(탈퇴, ADR-0627). 그 계정의 예매 제한 기록에 탈퇴한 때를 적어 3년을 그날부터 세게 한다.
// ops는 eventKey·accountId·withdrawnAt만 읽는다. 값에 든 사람 식별자(pid)는 ops DB에 남기지 않는다(docs/security/data-classification.md '탈퇴 사건의 pid 사본').
import { AccountWithdrawn } from '@peaket/contracts/asyncapi';
import type { ConsumedMessage, HeldEventInput, HeldEventStore, KeyedHandler } from '@peaket/platform';

export const ACCOUNTS_WITHDRAWN_TOPIC = 'identity.accounts-withdrawn';

export interface WithdrawnAccounts {
  /** 그 계정의 예매 제한 기록에 탈퇴한 때를 적는다. 다시 불러도 처음 적은 때가 남는다 */
  markWithdrawn(accountId: string, withdrawnAt: Date): Promise<void>;
}

const Withdrawn = AccountWithdrawn.pick({ eventKey: true, accountId: true, withdrawnAt: true });
export type AccountWithdrawnRecord = ReturnType<typeof Withdrawn.parse>;

/** 값에서 ops가 읽는 세 칸만 꺼낸다. 읽지 못하면 undefined다(오류 글에 값 조각이 실리지 않게 원래 오류는 버린다) */
function readWithdrawn(value: Buffer | null): AccountWithdrawnRecord | undefined {
  if (value === null) return undefined;
  try {
    return Withdrawn.parse(JSON.parse(value.toString('utf8')));
  } catch {
    return undefined;
  }
}

export class AccountWithdrawnEventsHandler implements KeyedHandler<AccountWithdrawnRecord> {
  constructor(private readonly restrictions: WithdrawnAccounts) {}

  decode(m: ConsumedMessage): AccountWithdrawnRecord {
    const e = readWithdrawn(m.value);
    if (!e) throw new Error('탈퇴 사건이 계약 모양(eventKey·accountId·withdrawnAt)이 아니다');
    return { ...e, accountId: e.accountId.toLowerCase() };
  }

  keyOf(e: AccountWithdrawnRecord): string {
    return e.accountId;
  }

  eventKeyOf(e: AccountWithdrawnRecord): string {
    return e.eventKey;
  }

  async handle(e: AccountWithdrawnRecord): Promise<void> {
    await this.restrictions.markWithdrawn(e.accountId, new Date(e.withdrawnAt));
  }
}

/** 보류 표에 넣을 때 탈퇴 사건의 값을 세 칸으로 줄인다. 읽지 못한 값은 버리고 위치만 남긴다. 다른 토픽은 그대로다 */
export function pidFreeHeldEvents(inner: HeldEventStore): HeldEventStore {
  const strip = (e: HeldEventInput): HeldEventInput => {
    if (e.topic !== ACCOUNTS_WITHDRAWN_TOPIC) return e;
    const kept = readWithdrawn(e.value);
    return { ...e, value: kept ? Buffer.from(JSON.stringify(kept), 'utf8') : null };
  };
  return {
    heldKeys: (topic, partition) => inner.heldKeys(topic, partition),
    isHeld: (topic, businessKey) => inner.isHeld(topic, businessKey),
    hold: (e) => inner.hold(strip(e)),
    holdIfHeld: (e) => inner.holdIfHeld(strip(e)),
  };
}
