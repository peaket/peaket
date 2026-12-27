// 선택 동의 켜기(openapi PUT /v1/identity/consents/{kind}, IdentityConsent, SCR-017 ④, FR-017, POL-023).
// 선택 동의 둘(마케팅 알림·휴대폰 번호 수집)만 받는다. 필수 동의는 철회 대신 탈퇴다(docs/data.md consent).
// 고지 문안의 판과 동의 일시는 서버가 정하고 가입 마무리와 같은 원천(domain/signup.ts)을 쓴다. 이미 같은 판의 동의가 있으면 그대로 200이다.
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '@peaket/platform';
import { SESSION_STORE, type SessionStore } from '../domain/ports.js';
import { isOptionalConsentKind, type OptionalConsentKind } from '../domain/profile.js';
import { CONSENT_NOTICE_VERSIONS, MARKETING_CHANNELS } from '../domain/signup.js';
import { AccountError } from './account-error.js';
import { ConsentError } from './consent-error.js';
import { requireLiveSession } from './get-account-summary.js';
import type { IdentityConsentView } from './get-identity-profile.js';

/** 마케팅만 수신 채널이 있다(docs/planning/03 §1.2, 가입 마무리와 같은 기본값) */
const channelsOf = (kind: OptionalConsentKind): string | null => (kind === 'MARKETING' ? MARKETING_CHANNELS : null);

@Injectable()
export class PutIdentityConsent {
  constructor(
    @Inject(SESSION_STORE) private readonly store: SessionStore,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** @throws AccountError SESSION_ENDED @throws ConsentError KIND_NOT_ALLOWED */
  async run(i: { accountId: string; sessionId: string; kind: string }): Promise<IdentityConsentView> {
    // 받는 층의 경로 스키마가 먼저 거르지만, 유스케이스를 직접 부르는 길도 같은 규칙을 지킨다
    if (!isOptionalConsentKind(i.kind)) throw new ConsentError('KIND_NOT_ALLOWED');
    const kind = i.kind;
    const { accountId } = await requireLiveSession(this.store, this.clock, i);
    const noticeVersion = CONSENT_NOTICE_VERSIONS[kind];
    const channels = channelsOf(kind);
    const now = this.clock.now();
    const saved = await this.store.transaction(async (tx) => {
      const r = await tx.saveConsent({ accountId, kind, noticeVersion, channels, now });
      // 처리 결과를 알릴 사건(정보통신망법 §50⑦, ADR-0618). 이미 있던 동의를 다시 보낸 요청은 바뀐 것이 없어 적지 않는다
      if (kind === 'MARKETING' && r?.created) await tx.recordAdConsentChanged({ accountId, change: 'GRANTED', occurredAt: now });
      return r;
    });
    if (saved === null) throw new AccountError('SESSION_ENDED', '계정 행이 없다');
    return { kind, noticeVersion, channels, agreedAt: new Date(saved.agreedAt).toISOString() };
  }
}
