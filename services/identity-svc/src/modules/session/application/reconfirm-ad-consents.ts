// 정비 ad-consent-reconfirm(정보통신망법 §50⑧, ADR-0621, docs/features/identity.md §8): 하루 한 번.
// 광고성 정보 수신 동의를 받은 때나 마지막으로 확인한 때부터 2년이 되기 전에 확인할 사건을 적는다. 알림은 core-svc가 보낸다.
// 확인한 때를 적는 것과 사건을 적는 것이 한 트랜잭션이라, 여러 번 돌아도 한 번만 나가고 실패하면 다음 정비가 다시 한다.
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '@peaket/platform';
import { SESSION_STORE, type SessionStore } from '../domain/ports.js';
import { adConsentReconfirmBefore } from '../domain/signup.js';

/** 한 번에 읽는 계정 수 [가정] */
const BATCH = 200;
const FIRST = '00000000-0000-0000-0000-000000000000';

@Injectable()
export class ReconfirmAdConsents {
  constructor(
    @Inject(SESSION_STORE) private readonly store: Pick<SessionStore, 'transaction' | 'adConsentsToReconfirm'>,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** 한 계정이 실패해도 나머지를 끝까지 다루고, 실패가 있으면 끝에 던진다(정비 실패 지표, PurgeIncompleteSignups와 같다) */
  async run(signal?: AbortSignal): Promise<{ requested: number }> {
    const now = this.clock.now();
    const before = adConsentReconfirmBefore(now);
    let after = FIRST;
    let requested = 0;
    let failed = 0;
    let cause: unknown;
    while (!signal?.aborted) {
      const ids = await this.store.adConsentsToReconfirm(before, after, BATCH);
      for (const accountId of ids) {
        try {
          if (await this.#requestIfDue(accountId, before, now)) requested++;
        } catch (err) {
          failed++;
          cause ??= err;
        }
      }
      if (ids.length < BATCH) break;
      after = ids.at(-1)!;
    }
    if (failed > 0) throw new Error(`광고 수신 동의 확인 실패 ${failed}건(보냄 ${requested}). 다음 정비가 다시 한다`, { cause });
    return { requested };
  }

  /** 확인한 때와 사건을 한 트랜잭션에 적는다. 그 사이 확인할 때가 아니게 됐으면(철회·다른 정비) false */
  #requestIfDue(accountId: string, before: number, now: number): Promise<boolean> {
    return this.store.transaction(async (tx) => {
      const marked = await tx.markAdConsentReconfirmed(accountId, before, now);
      if (marked) await tx.recordAdConsentChanged({ accountId, change: 'RECONFIRM_DUE', agreedAt: marked.agreedAt, occurredAt: now });
      return marked !== null;
    });
  }
}
