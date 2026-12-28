// 휴대폰 본인확인 건의 규칙(identity-svc confirm-verification.ts와 같은 차례). HTTP도 MSW도 모른다
import { randomUUID } from 'node:crypto';
import { reject } from '../shared/rejection.ts';
import { type Account, VERIFICATION_DAYS } from './accounts.ts';
import { ageOnKst, type AgencyResult, contactPhoneOf, IDV_TTL_MS, readAgencyResult } from './agency.ts';

export type Purpose = 'FIRST' | 'REVERIFY' | 'CONTACT';
type Status = 'PENDING' | 'VERIFIED' | 'CANCELLED' | 'FAILED' | 'UNDER_14' | 'DUPLICATE_ACCOUNT' | 'PROVIDER_DOWN';
type Attempt = { verificationId: string; purpose: Purpose; next: string; status: Status; createdAt: number; completedAt: number | null };

const DAY = 24 * 60 * 60_000;
/** 확정한 건의 결과를 다시 주는 기간(identity-svc RESULT_TTL_MS) */
const RESULT_TTL_MS = DAY;
const MIN_AGE = 14;
/** 가짜 API만의 흉내: 이 이름표는 다른 계정의 본인이다 */
const PERSON_OF_ANOTHER_ACCOUNT = 'duplicate';

export function createVerifications({ now, secret }: { now: () => number; secret: Uint8Array }) {
  const attempts = new Map<string, Attempt>();

  /** 살아 있는 건. 처리 중은 10분, 확정 뒤는 하루까지다 */
  function attemptOf(verificationId: string): Attempt {
    const attempt = attempts.get(verificationId.toLowerCase());
    if (!attempt) return reject('verification-not-found');
    const expiresAt = attempt.completedAt === null ? attempt.createdAt + IDV_TTL_MS : attempt.completedAt + RESULT_TTL_MS;
    return now() > expiresAt ? reject('verification-not-found') : attempt;
  }

  return {
    attemptOf,
    start(account: Account, purpose: Purpose, next: string) {
      if (account.fan === 'closing') reject('under-14');
      if (purpose === 'FIRST' && account.fan === 'member') reject('already-verified');
      const attempt: Attempt = { verificationId: randomUUID(), purpose, next, status: 'PENDING', createdAt: now(), completedAt: null };
      attempts.set(attempt.verificationId, attempt);
      return attempt;
    },
    /** 기관이 돌려준 값으로 건을 확정한다. 이미 확정한 건은 그 결과를 다시 준다 */
    complete(account: Account, verificationId: string, providerResult: Record<string, string>) {
      const attempt = attemptOf(verificationId);
      if (attempt.status === 'PENDING') {
        attempt.completedAt = now();
        attempt.status = settle(account, attempt.purpose, readAgencyResult(providerResult, attempt.verificationId, attempt.completedAt, secret), attempt.completedAt);
      }
      if (attempt.status === 'DUPLICATE_ACCOUNT') reject('duplicate-account');
      if (attempt.status === 'PROVIDER_DOWN') reject('provider-down');
      if (attempt.status === 'UNDER_14') reject('under-14');
      return attempt;
    },
  };
}

/** 확정 차례: 정리 중 → 기관 값 → 기록 없는 REVERIFY → 만 나이 → 연락처 → 다른 계정 → 같은 사람 */
function settle(account: Account, purpose: Purpose, result: AgencyResult, at: number): Status {
  if (account.fan === 'closing') return 'UNDER_14';
  if (result.outcome === 'DOWN') return 'PROVIDER_DOWN';
  if (result.outcome !== 'VERIFIED') return result.outcome;

  const alreadyVerified = account.fan === 'member' || (account.fan === 'pending' && account.verifiedUntil !== null);
  if (purpose === 'REVERIFY' && !alreadyVerified) return 'FAILED';

  const age = ageOnKst(result.birth, at);
  if (age === null) return 'FAILED';
  if (age < MIN_AGE) {
    // 이미 본인확인한 계정의 기록은 만 14세 이상이었던 사람이라, 지금 미만이면 다른 사람이다(정리하지 않는다)
    if (alreadyVerified) return 'FAILED';
    account.fan = 'closing';
    return 'UNDER_14';
  }

  // CONTACT(가입·재확인·번호 바꾸기)는 기관 번호를 계정 연락처로 남기고 유효기간을 그때부터 1년으로 한다(ADR-0503·0631)
  const phone = contactPhoneOf(result.phone);
  if (purpose === 'CONTACT' && phone === undefined) return 'FAILED';
  if (result.person === PERSON_OF_ANOTHER_ACCOUNT) return 'DUPLICATE_ACCOUNT';
  if (alreadyVerified && result.person !== account.person) return 'FAILED';

  if (account.fan === 'unverified') account.fan = 'member';
  account.person = result.person;
  if (purpose === 'CONTACT' && phone !== undefined) {
    account.accountPhone = phone;
    account.verifiedUntil = at + VERIFICATION_DAYS * DAY;
  }
  return 'VERIFIED';
}
