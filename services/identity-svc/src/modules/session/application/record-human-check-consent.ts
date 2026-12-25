// 사람 확인 도구를 띄우기 전에 받은 동의를 남긴다(openapi PUT /v1/identity/human-check-consent, SCR-009, ADR-0590 결정 4).
// 도구가 뜨면 IP 같은 값이 브라우저에서 Cloudflare로 바로 간다. 그 국외 이전의 동의(개인정보 보호법 제28조의8 제1항 제1호)를 증명하는 기록이다.
// 고지 문안의 판과 일시는 서버가 정한다. 같은 판에 다시 동의해도 처음 일시를 그대로 둔다(멱등).
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '@peaket/platform';
import { SESSION_STORE, type SessionStore } from '../domain/ports.js';
import { CONSENT_NOTICE_VERSIONS } from '../domain/signup.js';
import { AccountError } from './account-error.js';
import { requireLiveSession } from './get-account-summary.js';

@Injectable()
export class RecordHumanCheckConsent {
  constructor(
    @Inject(SESSION_STORE) private readonly store: SessionStore,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** @throws AccountError SESSION_ENDED */
  async run(i: { accountId: string; sessionId: string }): Promise<void> {
    const { accountId } = await requireLiveSession(this.store, this.clock, i);
    const saved = await this.store.transaction((tx) => tx.saveConsent({ accountId, kind: 'HUMAN_CHECK', noticeVersion: CONSENT_NOTICE_VERSIONS.HUMAN_CHECK, channels: null, now: this.clock.now() }));
    if (saved === null) throw new AccountError('SESSION_ENDED', '계정 행이 없다');
  }
}
