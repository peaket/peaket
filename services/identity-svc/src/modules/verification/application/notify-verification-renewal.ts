// 본인확인의 유효기간(1년)이 끝나 가는 계정에 다시 하라고 알릴 사건을 적는다(ADR-0631 결정 6, docs/features/identity.md §5, I-T98).
// 로그인한 뒤(응답과 떼어)와 정비 verification-renewal(하루 한 번)이 같은 규칙을 쓴다. 알림은 core-svc가 보낸다.
// 알린 때를 적는 것과 사건을 적는 것이 한 트랜잭션이라, 겹쳐 불려도 유효기간마다 한 번만 나간다.
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '@peaket/platform';
import type { VerificationRenewals } from '../../session/index.js';
import { VERIFICATION_STORE, type VerificationStore } from '../domain/ports.js';
import { renewalDue, renewalScanBefore, verificationExpiresAt } from '../domain/verification.js';

/** 한 번에 읽는 계정 수 [가정] */
const BATCH = 200;
const FIRST = '00000000-0000-0000-0000-000000000000';

@Injectable()
export class NotifyVerificationRenewal implements VerificationRenewals {
  constructor(
    @Inject(VERIFICATION_STORE) private readonly store: Pick<VerificationStore, 'transaction' | 'renewalCandidates'>,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** 알릴 때면 사건을 적고 true. 이미 알렸거나 아직 때가 아니면 false */
  notifyIfDue(accountId: string): Promise<boolean> {
    const now = this.clock.now();
    return this.store.transaction(async (tx) => {
      const validity = await tx.unnotifiedValidityOf(accountId);
      if (!validity || !renewalDue(validity.contactVerifiedAt, now)) return false;
      await tx.recordRenewalNotified({ accountId, expiresAt: verificationExpiresAt(validity.contactVerifiedAt)!, now });
      return true;
    });
  }

  /** 정비: 한 계정이 실패해도 나머지를 끝까지 다루고, 실패가 있으면 끝에 던진다(정비 실패 지표) */
  async runAll(signal?: AbortSignal): Promise<{ notified: number }> {
    const before = renewalScanBefore(this.clock.now());
    let after = FIRST;
    let notified = 0;
    let failed = 0;
    let cause: unknown;
    while (!signal?.aborted) {
      const ids = await this.store.renewalCandidates(before, after, BATCH);
      for (const accountId of ids) {
        try {
          if (await this.notifyIfDue(accountId)) notified++;
        } catch (err) {
          failed++;
          cause ??= err;
        }
      }
      if (ids.length < BATCH) break;
      after = ids.at(-1)!;
    }
    if (failed > 0) throw new Error(`본인확인 유효기간 안내 실패 ${failed}건(적음 ${notified}). 다음 정비가 다시 한다`, { cause });
    return { notified };
  }
}
