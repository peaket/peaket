// 수사기관 자료 원천(core 몫)의 DB 읽기. review 표를 읽기만 한다(계획 docs/review/plans/F-03-8-src-b.md §4.2, 공통 규칙 F-03-8-src-a.md §3.4~§3.6).
// review 모듈(다른 갈래가 자주 고친다)을 가져오지 않고 SQL로 읽는다(identity·purchase fan-read와 같은 처리). 연결은 core 앱 역할(core_app)이다.
// - 셈과 뽑기는 같은 범위 조건(scopeWhere 하나)을 쓴다. 셈만 다른 조건을 쓰는 결함을 구조로 막는다.
// - 계정은 review_account_idx (account_id)로 찾고 시각 차례는 정렬로 한다(계정 ID ≤ 500, 한 계정의 후기 수는 작다).
//   시각 비교·키셋은 작성 시각을 마이크로초 정수로 본다(DB 정밀도 그대로라 커서가 같은 시각 묶음을 겹치거나 빠뜨리지 않는다).
// - 후기 칸(id·account_id·event_id·body·status·created_at)만 읽는다. 작성자 표시·안내 표시·내용 지문·주문 참조, 신고·조치 표는 읽지 않는다(ADR-0173 결정 6).
// - 호출 한 번이 읽기 전용 트랜잭션 하나이고, 그 트랜잭션에만 statement_timeout을 건다. 넘으면(57014) AuthorityReadTimeout.
import type { Database, DbTransaction } from '@peaket/platform';
import { type SQL, sql } from 'drizzle-orm';
import {
  type AuthorityPostStore,
  type AuthorityReadOptions,
  AuthorityReadTimeout,
  type PostKey,
  type PostRecord,
  type PostScope,
} from '../../domain/authority-data.js';

const rowsOf = <T>(result: unknown): T[] => (result as { rows?: T[] }).rows ?? [];

/** 작성 시각(마이크로초 정수). extract(epoch)는 numeric이라 정확하다 */
const CREATED_US = sql`(extract(epoch from created_at) * 1000000)::bigint`;

/** 셈·뽑기가 함께 쓰는 범위 조건: 계정 ID 묶음, 기간 [from, to)(작성 시각). 상태로 거르지 않는다(T-2) */
function scopeWhere(scope: PostScope): SQL {
  const parts: SQL[] = [sql`account_id = any(${sql.param([...scope.accountIds])}::uuid[])`];
  if (scope.fromUs !== undefined) parts.push(sql`${CREATED_US} >= ${scope.fromUs}::bigint`);
  if (scope.toUs !== undefined) parts.push(sql`${CREATED_US} < ${scope.toUs}::bigint`);
  return sql.join(parts, sql` and `);
}

/** 오류와 그 원인에서 SQLSTATE 57014(statement_timeout으로 끊김)를 찾는다 */
function statementTimedOut(err: unknown): boolean {
  let e = err as { code?: unknown; cause?: unknown } | null | undefined;
  for (let n = 0; e && n < 4; n++) {
    if (e.code === '57014') return true;
    e = e.cause as typeof e;
  }
  return false;
}

interface PostRow {
  id: string;
  account_id: string;
  event_id: string;
  body: string;
  status: string;
  created_us: string | number;
}

export class DrizzleAuthorityPosts implements AuthorityPostStore {
  constructor(private readonly database: Database) {}

  countPosts(scope: PostScope, o: AuthorityReadOptions): Promise<number> {
    return this.#read(o, async (tx) => {
      const [row] = rowsOf<{ n: string | number }>(await tx.execute(sql`select count(*) as n from review where ${scopeWhere(scope)}`));
      return Number(row?.n ?? 0);
    });
  }

  postsAfter(scope: PostScope, after: PostKey | undefined, limit: number, o: AuthorityReadOptions): Promise<PostRecord[]> {
    return this.#read(o, async (tx) => {
      const keyset = after === undefined ? sql`` : sql`and (${CREATED_US}, id) > (${after.createdAtUs}::bigint, ${after.id}::uuid)`;
      const rows = rowsOf<PostRow>(
        await tx.execute(sql`
          select id::text as id, account_id::text as account_id, event_id::text as event_id, body, status, ${CREATED_US} as created_us
          from review
          where ${scopeWhere(scope)} ${keyset}
          order by created_at, id
          limit ${limit}`),
      );
      return rows.map((r) => ({
        id: r.id,
        accountId: r.account_id,
        eventId: r.event_id,
        body: r.body,
        status: r.status,
        createdAtUs: Number(r.created_us),
      }));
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
