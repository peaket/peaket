// 팬 조회 identity 읽기의 메모리 구현(시험 전용). DB 구현(db/drizzle-fan-accounts.ts)과 같은 답을 낸다.
import {
  maskEmail,
  maskName,
  maskPhone,
  nameKeyOf,
  phoneDigitsOf,
  type FanAccountHit,
  type FanAccountStatus,
  type FanAccountView,
  type FanAccounts,
  type FanSearchTerm,
  type FanUnmaskField,
  type FanUnmaskResult,
} from '../domain/fan-account.js';

export interface MemoryFanAccount {
  readonly accountId: string;
  /** staff는 현장 스태프 전용 계정이라 이름·전화·이메일 찾기에 나오지 않는다. 기본은 fan */
  readonly kind?: 'fan' | 'staff';
  readonly status: FanAccountStatus;
  readonly memberCode: string;
  readonly nickname: string;
  readonly name: string | null;
  readonly phone: string | null;
  readonly email: string | null;
}

export class MemoryFanAccounts implements FanAccounts {
  readonly #accounts: readonly MemoryFanAccount[];

  constructor(seed: readonly MemoryFanAccount[]) {
    this.#accounts = [...seed].sort((a, b) => (a.accountId < b.accountId ? -1 : 1));
  }

  async find(memberCode: string): Promise<FanAccountView | undefined> {
    const code = memberCode.trim().toLowerCase();
    const found = this.#accounts.find((a) => a.memberCode.toLowerCase() === code);
    return found && viewOf(found);
  }

  async get(accountId: string): Promise<FanAccountView | undefined> {
    const found = this.#accounts.find((a) => a.accountId === accountId);
    return found && viewOf(found);
  }

  async search(term: FanSearchTerm, limit: number): Promise<readonly FanAccountHit[]> {
    return this.#accounts
      .filter((a) => (a.kind ?? 'fan') === 'fan' && storedKeyOf(a, term.by) === term.value)
      .slice(0, limit)
      .map(hitOf);
  }

  async unmask(accountId: string, fields: readonly FanUnmaskField[]): Promise<FanUnmaskResult> {
    const a = this.#accounts.find((x) => x.accountId === accountId);
    if (!a) return { kind: 'not-found' };
    if (a.status === 'DELETED') return { kind: 'retention-ended' };
    return {
      kind: 'unmasked',
      name: fields.includes('NAME') ? a.name : null,
      phone: fields.includes('PHONE') ? a.phone : null,
      email: fields.includes('EMAIL') ? a.email : null,
    };
  }
}

function storedKeyOf(a: MemoryFanAccount, by: FanSearchTerm['by']): string | null {
  switch (by) {
    case 'name':
      return a.name === null ? null : nameKeyOf(a.name);
    case 'phone':
      return a.phone === null ? null : phoneDigitsOf(a.phone);
    case 'email':
      return a.email === null ? null : a.email.toLowerCase();
  }
}

function hitOf(a: MemoryFanAccount): FanAccountHit {
  const ended = a.status === 'DELETED';
  return {
    accountId: a.accountId,
    memberCode: a.memberCode,
    nickname: a.nickname,
    status: a.status,
    nameMasked: ended ? null : maskName(a.name),
    phoneMasked: ended ? null : maskPhone(a.phone),
    emailMasked: ended ? null : maskEmail(a.email),
  };
}

function viewOf(a: MemoryFanAccount): FanAccountView {
  return {
    ...hitOf(a),
    mergedIntoAccountId: null,
    identityVerifiedAt: null,
    loginProviders: [],
    mergeHistory: [],
    accountIds: [a.accountId],
    retentionEnded: a.status === 'DELETED',
  };
}
