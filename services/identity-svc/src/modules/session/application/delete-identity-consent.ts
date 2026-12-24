// 선택 동의 끄기(openapi DELETE /v1/identity/consents/{kind}, SCR-017 ④, FR-017, POL-023).
// 선택 동의 둘(마케팅 알림·휴대폰 번호 수집)만 받는다. 그 계정·종류의 동의 행을 판과 상관없이 모두 지운다(docs/data.md consent
// '선택 동의를 철회하면 그 종류의 행을 지운다'). 없어도 204다(멱등). 지우기와 휴대폰 번호 비우기는 한 트랜잭션이다.
// PRIVACY_PHONE을 철회하면 수집 근거가 사라지므로 계정의 휴대폰 번호(account.phone)도 비운다(openapi [가정]). 저장된 예매자 정보는 따로다.
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '@peaket/platform';
import { SESSION_STORE, type SessionStore } from '../domain/ports.js';
import { isWithdrawableConsentKind } from '../domain/profile.js';
import { ConsentError } from './consent-error.js';
import { requireLiveSession } from './get-account-summary.js';

@Injectable()
export class DeleteIdentityConsent {
  constructor(
    @Inject(SESSION_STORE) private readonly store: SessionStore,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** @throws AccountError SESSION_ENDED @throws ConsentError KIND_NOT_ALLOWED */
  async run(i: { accountId: string; sessionId: string; kind: string }): Promise<void> {
    if (!isWithdrawableConsentKind(i.kind)) throw new ConsentError('KIND_NOT_ALLOWED');
    const kind = i.kind;
    const { accountId } = await requireLiveSession(this.store, this.clock, i);
    await this.store.transaction(async (tx) => {
      await tx.deleteConsentsOf(accountId, kind);
      // 수집 근거가 사라진 번호는 남기지 않는다(양도 받는 사람 찾기·공연 당일 문자 알림에서 쓰지 못한다, openapi 설명)
      if (kind === 'PRIVACY_PHONE') await tx.clearPhone(accountId);
    });
  }
}
