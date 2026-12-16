// 수사기관 자료 원천(identity 몫) 저장소 포트의 메모리 구현. 시험과 ops-svc 짝 시험(-ops)이 쓴다.
// DB 구현(adapters/db/drizzle-authority-accounts.ts)과 같은 답을 내야 한다(짝 시험 test/authority-store-contract.ts).
import type {
  AccountStatus,
  AuthorityAccountStore,
  MergeLink,
  SubjectLookup,
  SubjectMatches,
  SubscriberRecord,
} from '../domain/authority-data.js';

export interface MemoryAuthorityAccount {
  readonly id: string;
  readonly email: string | null;
  readonly phone: string | null;
  readonly savedBookerName: string | null;
  readonly createdAt: Date;
  readonly status: AccountStatus;
  readonly mergedIntoAccountId: string | null;
}

export interface MemoryAuthoritySeed {
  readonly accounts: readonly MemoryAuthorityAccount[];
  readonly merges: readonly MergeLink[];
}

const digitsOf = (v: string): string => v.replace(/[^0-9]/g, '');
const push = (m: Map<string, string[]>, k: string, v: string): void => void m.set(k, [...(m.get(k) ?? []), v]);

export class MemoryAuthorityAccounts implements AuthorityAccountStore {
  readonly #accounts: readonly MemoryAuthorityAccount[];
  readonly #merges: readonly MergeLink[];

  constructor(seed: MemoryAuthoritySeed) {
    this.#accounts = [...seed.accounts];
    this.#merges = [...seed.merges];
  }

  /**
   * 전화·메일로 찾은 계정과 요청이 준 계정 ID를 한 묶음으로 모은다.
   * 흡수된 계정이 있으면 그 대표 계정도 넣고, 그 대표 계정들의 병합 고리를 모두 돌려준다(같은 사람의 옛 계정까지 이어 보기 위해서다).
   */
  async matchSubjects(lookup: SubjectLookup): Promise<SubjectMatches> {
    const phones = new Set(lookup.phoneDigits);
    const emails = new Set(lookup.emails);
    const byPhone = new Map<string, string[]>();
    const byEmail = new Map<string, string[]>();
    for (const a of this.#accounts) {
      if (a.phone !== null && phones.has(digitsOf(a.phone))) push(byPhone, digitsOf(a.phone), a.id);
      if (a.email !== null && emails.has(a.email.toLowerCase())) push(byEmail, a.email.toLowerCase(), a.id);
    }
    const ids = new Set([...lookup.accountIds, ...[...byPhone.values()].flat(), ...[...byEmail.values()].flat()]);
    const primaries = new Set(this.#merges.filter((l) => ids.has(l.mergedAccountId)).map((l) => l.primaryAccountId));
    for (const id of ids) primaries.add(id);
    return { byPhone, byEmail, links: this.#merges.filter((l) => primaries.has(l.primaryAccountId)) };
  }

  async countSubscribers(accountIds: readonly string[]): Promise<number> {
    const ids = new Set(accountIds);
    return this.#accounts.filter((a) => ids.has(a.id)).length;
  }

  async subscribersAfter(accountIds: readonly string[], afterId: string | undefined, limit: number): Promise<SubscriberRecord[]> {
    const ids = new Set(accountIds);
    return this.#accounts
      .filter((a) => ids.has(a.id) && (afterId === undefined || a.id > afterId))
      .sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))
      .slice(0, limit)
      .map((a) => ({ accountId: a.id, phone: a.phone, email: a.email, joinedAtUs: a.createdAt.getTime() * 1000, savedBookerName: a.savedBookerName }));
  }
}
