// 계정 설정의 프로필(openapi GET /v1/identity/profile, IdentityProfile, SCR-017 ①·④·⑦, FR-017, POL-019·023).
// 팬 본인의 값만 싣는다: 이메일·주민번호처럼 계약에 없는 개인정보는 싣지 않고, 휴대폰 번호는 가린 값만 준다(원문은 저장된 예매자 번호뿐이다).
// 부른 세션이 끝났으면 SESSION_ENDED(받는 층이 401로 바꾼다). 읽기만 하므로 잠그지 않는다.
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '@peaket/platform';
import { ACCOUNT_CLAIMS, type AccountClaims, SESSION_STORE, type SessionStore } from '../domain/ports.js';
import { currentConsents, maskPhone, type ProfileConsentKind } from '../domain/profile.js';
import { AccountError } from './account-error.js';
import { isoOrNull, requireLiveSession } from './get-account-summary.js';

/** openapi IdentityConsent */
export interface IdentityConsentView {
  kind: ProfileConsentKind;
  /** 동의한 고지 문안의 판 */
  noticeVersion: string;
  /** MARKETING만 수신 채널, 나머지는 null */
  channels: string | null;
  agreedAt: string;
}

/** openapi IdentityProfile */
export interface IdentityProfileView {
  nickname: string | null;
  /** 가입을 마치지 않아 아직 코드가 없으면 빈 글자다(계약이 필수 글자라 null을 쓰지 않는다) */
  memberCode: string;
  verified: boolean;
  verifiedAt: string | null;
  /** 본인확인의 유효기간이 끝나는 시각(ADR-0631). 기록이 없거나 번호를 확인한 적이 없으면 null */
  verificationExpiresAt: string | null;
  phoneMasked: string | null;
  savedBookerName: string | null;
  savedBookerPhone: string | null;
  consents: IdentityConsentView[];
}

@Injectable()
export class GetIdentityProfile {
  constructor(
    @Inject(SESSION_STORE) private readonly store: SessionStore,
    @Inject(ACCOUNT_CLAIMS) private readonly claims: AccountClaims,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** @throws AccountError SESSION_ENDED */
  async run(i: { accountId: string; sessionId: string }): Promise<IdentityProfileView> {
    const { accountId } = await requireLiveSession(this.store, this.clock, i);
    return this.of(accountId);
  }

  /** 세션 확인을 이미 한 쪽(프로필 고치기)이 새 프로필을 만든다. @throws AccountError SESSION_ENDED(계정 행이 없다) */
  async of(accountId: string): Promise<IdentityProfileView> {
    // 계정 요약과 같은 출처를 쓴다: 본인확인 여부는 토큰의 ticket:buy와 같은 계정 클레임이다(docs/features/identity.md §8 '계정 요약')
    const [profile, claims] = await Promise.all([this.store.profileOf(accountId), this.claims.of(accountId)]);
    if (profile === null) throw new AccountError('SESSION_ENDED', '계정 행이 없다');
    const verified = claims.scopes.includes('ticket:buy');
    return {
      nickname: profile.nickname,
      memberCode: profile.memberCode ?? '',
      verified,
      verifiedAt: verified && claims.verifiedAt !== undefined ? new Date(claims.verifiedAt).toISOString() : null,
      verificationExpiresAt: isoOrNull(claims.verificationExpiresAt),
      phoneMasked: maskPhone(profile.phone),
      savedBookerName: profile.savedBookerName,
      savedBookerPhone: profile.savedBookerPhone,
      consents: currentConsents(profile.consents).map((c) => ({ kind: c.kind, noticeVersion: c.noticeVersion, channels: c.channels, agreedAt: new Date(c.agreedAt).toISOString() })),
    };
  }
}
