// 광고 알림의 로그인 없는 수신 거부(identity.proto AdConsentService, notify §7.4, 정보통신망법 §50②·⑤).
// 세션을 보지 않는다. 누구의 요청인지는 core-svc가 서명한 토큰으로 확인했다. 광고를 받는 동의(MARKETING)와 광고에 개인정보를 쓰는 동의(MARKETING_USE)를 판과 상관없이 모두 지우고, 없어도 성공이다(멱등).
import { Inject, Injectable } from '@nestjs/common';
import { SESSION_STORE, type SessionStore } from '../domain/ports.js';

@Injectable()
export class WithdrawAdConsent {
  constructor(@Inject(SESSION_STORE) private readonly store: Pick<SessionStore, 'transaction'>) {}

  async run(accountId: string): Promise<void> {
    await this.store.transaction(async (tx) => {
      await tx.deleteConsentsOf(accountId, 'MARKETING');
      await tx.deleteConsentsOf(accountId, 'MARKETING_USE');
    });
  }
}
