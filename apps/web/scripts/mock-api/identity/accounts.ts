// 가짜 API의 팬 계정. 기본은 계정 하나이고, login이 'cookie'면 웹이 준 로그인 쿠키로 계정을 가른다(로그인부터 해 보는 시연, scripts/demo.mjs)
import { iso } from '../catalog/cards.ts';

/** guest 비로그인 · pending 가입 완료 화면 전 · unverified 본인확인 전 · member 본인확인 완료 · closing 만 14세 미만 결과로 정리 중 */
export type FanStage = 'guest' | 'pending' | 'unverified' | 'member' | 'closing';
export type Account = {
  fan: FanStage;
  nickname?: string;
  /** 본인확인 유효기간이 끝나는 때(ADR-0631). 확인한 적이 없으면 null */
  verifiedUntil: number | null;
  /** 주문 연락처(ADR-0503) */
  accountPhone: string | null;
  /** 본인확인 기록의 이름표(같은 이름표 = 같은 사람) */
  person: string | null;
};
export type Accounts = { of: (request: Request) => Account };

/** 데모 계정에 등록한 휴대폰 번호. /__mock/state?phone=none이면 없음 */
export const DEMO_ACCOUNT_PHONE = '01012341234';
/** fan=member 계정의 본인확인 기록 이름표 */
export const MEMBER_PERSON = 'tester-1';
export const VERIFICATION_DAYS = 365;

const DAY = 24 * 60 * 60_000;
const NEW_ACCOUNT: Account = { fan: 'pending', verifiedUntil: null, accountPhone: null, person: null };
const VERIFICATION_LEFT_DAYS: Record<string, number> = { valid: 200, soon: 10, expired: -1 };

export function createAccounts({ login, now }: { login: 'state' | 'cookie'; now: () => number }): Accounts {
  if (login === 'cookie') return accountsByCookie();
  const only: Account = { fan: 'member', verifiedUntil: null, accountPhone: DEMO_ACCOUNT_PHONE, person: MEMBER_PERSON };
  setVerification(only, 'valid', now());
  return { of: () => only };
}

/** 화면이 보낸 요청(Origin 머리가 있다)만 계정을 바꾼다: 앱 서버와 그림 요청에는 쿠키가 없어 비로그인으로 읽히면 안 된다 */
function accountsByCookie(): Accounts {
  const accounts = new Map<string, Account>();
  const guest = (): Account => ({ ...NEW_ACCOUNT, fan: 'guest' });
  let latest = guest();
  return {
    of(request) {
      if (!request.headers.get('origin')) return latest;
      const id = accountIdOf(request.headers.get('cookie') ?? '');
      if (id !== undefined && !accounts.has(id)) accounts.set(id, { ...NEW_ACCOUNT });
      latest = id === undefined ? guest() : accounts.get(id)!;
      return latest;
    },
  };
}

function accountIdOf(cookie: string): string | undefined {
  const token = /(?:^|; )__Secure-peaket_at=([^;]+)/.exec(cookie)?.[1];
  try {
    return token && JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8')).sub;
  } catch {
    return undefined;
  }
}

/** kind: valid | soon | expired | unknown(기록은 있는데 번호를 확인한 적이 없음) */
export function setVerification(account: Account, kind: string, now: number) {
  const left = VERIFICATION_LEFT_DAYS[kind];
  account.verifiedUntil = left === undefined ? null : now + left * DAY;
}

/** 팬 계정 요약(openapi FanAccountSummary). 이름은 d5 §10.3 표본 '지민' */
export function accountSummary({ fan, nickname = '지민', verifiedUntil }: Account) {
  const verificationExpiresAt = verifiedUntil === null ? null : iso(verifiedUntil);
  // 가입 마무리 전에 본인확인을 먼저 한다(ADR-0631)
  if (fan === 'pending') return { nickname: null, signupCompleted: false, verified: verificationExpiresAt !== null, verificationExpiresAt };
  return { nickname, signupCompleted: true, verified: fan === 'member', verificationExpiresAt: fan === 'member' ? verificationExpiresAt : null };
}
