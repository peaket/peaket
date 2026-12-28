// 내 프로필 고치기(openapi PATCH /v1/identity/profile, SCR-017 ⑦, FR-017, POL-019·023, ADR-0203 결정 2, ADR-0591).
// 보낸 칸만 바꾼다. 닉네임은 가입 마무리와 같은 규칙이고, 잠금 차례도 같다(계정 → 닉네임 키).
// 연락처는 여기서 새 번호를 받지 않는다. 새 번호는 본인확인(목적 CONTACT, ADR-0503)이 확인한 값만 계정에 쓰고, 지우기도 받지 않는다(ADR-0631 결정 5).
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '@peaket/platform';
import { SESSION_STORE, type SessionStore } from '../domain/ports.js';
import { nicknameKey, nicknameProblem, normalizeNickname } from '../domain/signup.js';
import { requireLiveSession } from './get-account-summary.js';
import { GetIdentityProfile, type IdentityProfileView } from './get-identity-profile.js';

export type ProfileUpdateErrorCode = 'NICKNAME_INVALID' | 'NICKNAME_TAKEN' | 'CONTACT_VERIFICATION_REQUIRED' | 'ACCOUNT_CLOSING';

/** 프로필 고치기의 업무 오류(받는 층이 RFC 9457 오류로 바꾼다) */
export class ProfileUpdateError extends Error {
  constructor(readonly code: ProfileUpdateErrorCode) {
    super(`프로필 고치기 실패: ${code}`);
    this.name = 'ProfileUpdateError';
  }
}

/** 계약 IdentityProfileUpdateInput을 통과한 값. null은 지우기다 */
export interface ProfileUpdate {
  nickname?: string;
  phone?: string | null;
  savedBookerName?: string | null;
  savedBookerPhone?: string | null;
}

@Injectable()
export class UpdateIdentityProfile {
  constructor(
    @Inject(SESSION_STORE) private readonly store: SessionStore,
    private readonly profile: GetIdentityProfile,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** @throws ProfileUpdateError @throws AccountError SESSION_ENDED */
  async run(i: { accountId: string; sessionId: string; update: ProfileUpdate }): Promise<IdentityProfileView> {
    const { accountId } = await requireLiveSession(this.store, this.clock, i);
    const { nickname: rawNickname, phone, ...savedBooker } = i.update;
    if (phone !== undefined) throw new ProfileUpdateError('CONTACT_VERIFICATION_REQUIRED');
    if (rawNickname !== undefined && nicknameProblem(rawNickname) !== null) throw new ProfileUpdateError('NICKNAME_INVALID');
    const nickname = rawNickname === undefined ? null : { nickname: normalizeNickname(rawNickname), nicknameKey: nicknameKey(rawNickname) };

    await this.store.transaction(async (tx) => {
      await tx.lockAccount(accountId);
      if ((await tx.accountStatusOf(accountId)) !== 'ACTIVE') throw new ProfileUpdateError('ACCOUNT_CLOSING');
      if (nickname) {
        await tx.lockNicknameKey(nickname.nicknameKey);
        if (await tx.nicknameKeyTakenByOther(nickname.nicknameKey, accountId)) throw new ProfileUpdateError('NICKNAME_TAKEN');
      }
      await tx.updateProfile(accountId, { ...nickname, ...savedBooker });
    });
    return this.profile.of(accountId);
  }
}
