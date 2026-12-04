// 수사기관 자료 원천(identity 몫)의 DB 읽기. account·account_merge를 읽기만 한다(계획 docs/review/plans/F-03-8-src-a.md §4.1).
// - 호출 한 번이 읽기 전용 트랜잭션 하나이고, 그 트랜잭션에만 statement_timeout을 건다(계획 §3.6). 넘으면(57014) AuthorityReadTimeout.
// - 전화·이메일 찾기 식은 마이그레이션 0044의 식 색인과 글자까지 같아야 색인을 쓴다(regexp_replace(phone, '[^0-9]', '', 'g')·lower(email)).
//   부분 색인 조건(phone·email is not null)도 질의에 그대로 적어 플래너가 색인을 고르게 한다.
// - 읽는 칸은 계약 칸뿐이다(닉네임·회원 코드·저장 예매자 전화·본인확인 기록은 읽지 않는다).
import type { Database, DbTransaction } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import {
  type AuthorityAccountStore,
  type AuthorityReadOptions,
  AuthorityReadTimeout,
  type MergeLink,
  type SubjectLookup,
  type SubjectMatches,
  type SubscriberRecord,
} from '../../domain/authority-data.js';

const rowsOf = <T>(result: unknown): T[] => (result as { rows?: T[] }).rows ?? [];

/** 오류와 그 원인에서 SQLSTATE 57014(statement_timeout으로 끊김)를 찾는다 */
function statementTimedOut(err: unknown): boolean {
  let e = err as { code?: unknown; cause?: unknown } | null | undefined;
  for (let n = 0; e && n < 4; n++) {
    if (e.code === '57014') return true;
    e = e.cause as typeof e;
  }
  return false;
}

const group = (rows: readonly { key: string; id: string }[]): Map<string, string[]> => {
  const m = new Map<string, string[]>();
  for (const r of rows) m.set(r.key, [...(m.get(r.key) ?? []), r.id]);
  return m;
};

export class DrizzleAuthorityAccounts implements AuthorityAccountStore {
  constructor(private readonly database: Database) {}

  matchSubjects(lookup: SubjectLookup, o: AuthorityReadOptions): Promise<SubjectMatches> {
    return this.#read(o, async (tx) => {
      const byPhone = lookup.phoneDigits.length
        ? group(
            rowsOf<{ key: string; id: string }>(
              await tx.execute(sql`
                select regexp_replace(phone, '[^0-9]', '', 'g') as key, id::text as id
                from account
                where phone is not null and regexp_replace(phone, '[^0-9]', '', 'g') = any(${sql.param([...lookup.phoneDigits])}::text[])`),
            ),
          )
        : new Map<string, string[]>();
      const byEmail = lookup.emails.length
        ? group(
            rowsOf<{ key: string; id: string }>(
              await tx.execute(sql`
                select lower(email) as key, id::text as id
                from account
                where email is not null and lower(email) = any(${sql.param([...lookup.emails])}::text[])`),
            ),
          )
        : new Map<string, string[]>();
      const ids = [...new Set([...lookup.accountIds, ...[...byPhone.values()].flat(), ...[...byEmail.values()].flat()])];
      const links = ids.length
        ? rowsOf<{ primary_account_id: string; merged_account_id: string }>(
            await tx.execute(sql`
              select primary_account_id::text, merged_account_id::text
              from account_merge
              where primary_account_id = any(${sql.param(ids)}::uuid[])
                 or primary_account_id in (select primary_account_id from account_merge where merged_account_id = any(${sql.param(ids)}::uuid[]))`),
          ).map((r): MergeLink => ({ primaryAccountId: r.primary_account_id, mergedAccountId: r.merged_account_id }))
        : [];
      return { byPhone, byEmail, links };
    });
  }

  countSubscribers(accountIds: readonly string[], o: AuthorityReadOptions): Promise<number> {
    return this.#read(o, async (tx) => {
      const [row] = rowsOf<{ n: string | number }>(await tx.execute(sql`select count(*) as n from account where id = any(${sql.param([...accountIds])}::uuid[])`));
      return Number(row?.n ?? 0);
    });
  }

  subscribersAfter(accountIds: readonly string[], afterId: string | undefined, limit: number, o: AuthorityReadOptions): Promise<SubscriberRecord[]> {
    return this.#read(o, async (tx) => {
      const after = afterId === undefined ? sql`` : sql`and id > ${afterId}::uuid`;
      const rows = rowsOf<{ id: string; phone: string | null; email: string | null; joined_us: string | number; saved_booker_name: string | null }>(
        await tx.execute(sql`
          select id::text as id, phone, email, (extract(epoch from created_at) * 1000000)::bigint as joined_us, saved_booker_name
          from account
          where id = any(${sql.param([...accountIds])}::uuid[]) ${after}
          order by id
          limit ${limit}`),
      );
      return rows.map((r) => ({ accountId: r.id, phone: r.phone, email: r.email, joinedAtUs: Number(r.joined_us), savedBookerName: r.saved_booker_name }));
    });
  }

  async #read<T>(o: AuthorityReadOptions, fn: (tx: DbTransaction) => Promise<T>): Promise<T> {
    try {
      return await this.database.transaction(fn, { accessMode: 'read only', statementTimeoutMs: o.statementTimeoutMs });
    } catch (err) {
      if (statementTimedOut(err)) throw new AuthorityReadTimeout();
      throw err;
    }
  }
}
