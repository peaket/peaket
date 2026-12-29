// 팬 조회(SCR-066, F-06-5)의 identity DB 읽기. account·account_provider·account_merge·identity_verification을 읽기만 한다.
// 가린 값은 여기서 만들고, 원문(saved_booker_name·phone·email)은 unmask가 고른 칸만 돌려준다.
// 계정 묶음은 account_merge의 대표 계정과 흡수 계정이다. 병합된 계정을 찾으면 대표 계정의 묶음을 쓴다(IR-02).
import type { Database } from '@peaket/platform';
import { type SQL, sql } from 'drizzle-orm';
import {
  maskEmail,
  maskName,
  maskPhone,
  type FanAccountHit,
  type FanAccountStatus,
  type FanAccountView,
  type FanAccounts,
  type FanSearchTerm,
  type FanUnmaskField,
  type FanUnmaskResult,
} from '../../domain/fan-account.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MEMBER_CODE = /^[A-Za-z0-9-]{1,40}$/;
const STATUSES = new Set<FanAccountStatus>(['ACTIVE', 'WITHDRAWAL_PENDING', 'MERGED', 'DELETED']);

interface AccountRow {
  id: string;
  status: string;
  merged_into_account_id: string | null;
  nickname: string | null;
  email: string | null;
  phone: string | null;
  member_code: string | null;
  saved_booker_name: string | null;
  saved_booker_phone: string | null;
  deleted_at: Date | string | null;
}

interface MergeRow {
  merged_account_id: string;
  merged_at: Date | string;
}

type HitRow = Pick<AccountRow, 'id' | 'status' | 'nickname' | 'email' | 'phone' | 'member_code' | 'saved_booker_name' | 'deleted_at'>;

/** 찾기 질의의 실패. Drizzle 오류의 글에는 찾은 이름·전화·이메일이 들어 있어 DB 오류 코드만 남기고 버린다 */
export class FanSearchFailed extends Error {
  constructor(cause: unknown) {
    const code = (cause as { cause?: { code?: unknown } } | null)?.cause?.code;
    super(`팬 계정 찾기 질의가 실패했다${typeof code === 'string' ? ` (${code})` : ''}`);
    this.name = 'FanSearchFailed';
  }
}

/** 식과 조건은 색인(전화·이메일은 마이그레이션 0044, 이름은 0066)과 글자까지 같아야 색인을 쓴다 */
function matches(term: FanSearchTerm): SQL {
  switch (term.by) {
    case 'name':
      return sql`saved_booker_name is not null and normalize(btrim(saved_booker_name), NFC) = ${term.value}`;
    case 'phone':
      return sql`phone is not null and regexp_replace(phone, '[^0-9]', '', 'g') = ${term.value}`;
    case 'email':
      return sql`email is not null and lower(email) = ${term.value}`;
  }
}

const iso = (v: Date | string | null | undefined): string | null => (v === null || v === undefined ? null : new Date(v).toISOString());
const statusOf = (v: string): FanAccountStatus => (STATUSES.has(v as FanAccountStatus) ? (v as FanAccountStatus) : 'DELETED');
const rowsOf = <T>(result: unknown): T[] => (result as { rows: T[] }).rows ?? [];

export class DrizzleFanAccounts implements FanAccounts {
  constructor(private readonly database: Database) {}

  async find(memberCode: string): Promise<FanAccountView | undefined> {
    const code = memberCode.trim();
    if (!MEMBER_CODE.test(code)) return undefined;
    const result = await this.database.db.execute(sql`
      select id, status, merged_into_account_id, nickname, email, phone, member_code, saved_booker_name, saved_booker_phone, deleted_at
      from account
      where lower(member_code) = lower(${code})
      limit 1`);
    const row = rowsOf<AccountRow>(result)[0];
    return row ? this.#viewOf(row) : undefined;
  }

  async get(accountId: string): Promise<FanAccountView | undefined> {
    if (!UUID.test(accountId)) return undefined;
    const row = await this.#accountOf(accountId);
    return row ? this.#viewOf(row) : undefined;
  }

  async search(term: FanSearchTerm, limit: number): Promise<readonly FanAccountHit[]> {
    const result = await this.database.db
      .execute(sql`
      select id, status, nickname, email, phone, member_code, saved_booker_name, deleted_at
      from account
      where ${matches(term)} and kind = 'fan'
      order by id
      limit ${limit}`)
      .catch((err: unknown) => {
        throw new FanSearchFailed(err);
      });
    return rowsOf<HitRow>(result).map((row) => this.#hitOf(row));
  }

  async unmask(accountId: string, fields: readonly FanUnmaskField[]): Promise<FanUnmaskResult> {
    if (!UUID.test(accountId)) return { kind: 'not-found' };
    const row = await this.#accountOf(accountId);
    if (!row) return { kind: 'not-found' };
    if (this.#retentionEnded(row)) return { kind: 'retention-ended' };
    return {
      kind: 'unmasked',
      name: fields.includes('NAME') ? row.saved_booker_name : null,
      phone: fields.includes('PHONE') ? row.phone : null,
      email: fields.includes('EMAIL') ? row.email : null,
    };
  }

  async #accountOf(accountId: string): Promise<AccountRow | undefined> {
    const result = await this.database.db.execute(sql`
      select id, status, merged_into_account_id, nickname, email, phone, member_code, saved_booker_name, saved_booker_phone, deleted_at
      from account
      where id = ${accountId}::uuid
      limit 1`);
    return rowsOf<AccountRow>(result)[0];
  }

  #retentionEnded(row: Pick<AccountRow, 'status' | 'deleted_at'>): boolean {
    return row.deleted_at !== null || statusOf(row.status) === 'DELETED';
  }

  #hitOf(row: HitRow): FanAccountHit {
    const retentionEnded = this.#retentionEnded(row);
    return {
      accountId: row.id,
      memberCode: row.member_code ?? '',
      nickname: row.nickname ?? '',
      status: statusOf(row.status),
      nameMasked: retentionEnded ? null : maskName(row.saved_booker_name),
      phoneMasked: retentionEnded ? null : maskPhone(row.phone),
      emailMasked: retentionEnded ? null : maskEmail(row.email),
    };
  }

  async #viewOf(row: AccountRow): Promise<FanAccountView> {
    // 병합된 계정이면 대표 계정의 묶음·병합 이력을 보여 준다. 자기 계정의 저장 값을 가리는 데는 영향이 없다
    const primaryId = statusOf(row.status) === 'MERGED' && row.merged_into_account_id !== null ? row.merged_into_account_id : row.id;
    const [merges, providers, verified] = await Promise.all([this.#mergesOf(primaryId), this.#providersOf(row.id), this.#verifiedAtOf(row.id)]);
    return {
      ...this.#hitOf(row),
      mergedIntoAccountId: row.merged_into_account_id,
      identityVerifiedAt: verified,
      loginProviders: providers,
      mergeHistory: merges.map((m) => ({ absorbedAccountId: m.merged_account_id, mergedAt: iso(m.merged_at)! })),
      accountIds: [primaryId, ...merges.map((m) => m.merged_account_id)],
      retentionEnded: this.#retentionEnded(row),
    };
  }

  async #mergesOf(primaryId: string): Promise<MergeRow[]> {
    const result = await this.database.db.execute(sql`
      select merged_account_id, coalesce(completed_at, confirmed_at) as merged_at
      from account_merge
      where primary_account_id = ${primaryId}::uuid
      order by coalesce(completed_at, confirmed_at) desc, merged_account_id`);
    return rowsOf<MergeRow>(result);
  }

  async #providersOf(accountId: string): Promise<string[]> {
    const result = await this.database.db.execute(sql`select distinct provider from account_provider where account_id = ${accountId}::uuid order by provider`);
    return rowsOf<{ provider: string }>(result).map((r) => r.provider);
  }

  async #verifiedAtOf(accountId: string): Promise<string | null> {
    const result = await this.database.db.execute(sql`select verified_at from identity_verification where account_id = ${accountId}::uuid limit 1`);
    return iso(rowsOf<{ verified_at: Date | string }>(result)[0]?.verified_at);
  }
}
