// 수사기관 자료 원천(purchase 몫)의 DB 읽기. purchase_order를 읽기만 한다(계획 docs/review/plans/F-03-8-src-a.md §3.4·§4.2).
// - 셈과 뽑기는 같은 범위 조건(scopeWhere 하나)을 쓴다. 셈만 다른 조건을 쓰는 결함을 구조로 막는다(계획 §3.4).
// - 시각 비교·키셋은 주문 시각을 마이크로초 정수로 본다(DB 정밀도 그대로라 커서가 같은 시각 묶음을 겹치거나 빠뜨리지 않는다).
//   계정은 purchase_order_account_idx (account_id, id)로 찾고 시각 차례는 정렬로 한다(계정 ID ≤ 500, 한 계정의 주문 수는 작다).
// - 호출 한 번이 읽기 전용 트랜잭션 하나이고, 그 트랜잭션에만 statement_timeout을 건다(계획 §3.6). 넘으면(57014) AuthorityReadTimeout.
// - 항목에 필요한 칸만 읽는다(예매 내역은 예매자 칸을, 예매자 칸은 금액·회차를 읽지 않는다). 홀드·구매 세션·멱등 키 같은 칸은 읽지 않는다.
import type { Database, DbTransaction } from '@peaket/platform';
import { type SQL, sql } from 'drizzle-orm';
import {
  type AuthorityOrderStore,
  type AuthorityReadOptions,
  AuthorityReadTimeout,
  type OrderKey,
  type OrderRecord,
  type OrderScope,
} from '../../domain/authority-data.js';

const rowsOf = <T>(result: unknown): T[] => (result as { rows?: T[] }).rows ?? [];

/** 주문 시각(마이크로초 정수). extract(epoch)는 numeric이라 정확하다 */
const CREATED_US = sql`(extract(epoch from created_at) * 1000000)::bigint`;

/** 셈·뽑기가 함께 쓰는 범위 조건: 계정 ID 묶음, 기간 [from, to), 예매자 칸이면 이름이나 전화가 있는 주문만(S-4 ⓑ) */
function scopeWhere(scope: OrderScope): SQL {
  const parts: SQL[] = [sql`account_id = any(${sql.param([...scope.accountIds])}::uuid[])`];
  if (scope.fromUs !== undefined) parts.push(sql`${CREATED_US} >= ${scope.fromUs}::bigint`);
  if (scope.toUs !== undefined) parts.push(sql`${CREATED_US} < ${scope.toUs}::bigint`);
  if (scope.item === 'BUYER_INFO') parts.push(sql`(coalesce(buyer_name, '') <> '' or coalesce(buyer_phone, '') <> '')`);
  return sql.join(parts, sql` and `);
}

/** 항목에 필요한 칸만(읽지 않는 칸은 빈 값으로 채운다) */
const columnsOf = (scope: OrderScope): SQL =>
  scope.item === 'BOOKINGS'
    ? sql`event_id::text as event_id, status, amount, null::text as buyer_name, null::text as buyer_phone, false as retained`
    : sql`''::text as event_id, ''::text as status, 0 as amount, buyer_name, buyer_phone, retained`;

/** 오류와 그 원인에서 SQLSTATE 57014(statement_timeout으로 끊김)를 찾는다 */
function statementTimedOut(err: unknown): boolean {
  let e = err as { code?: unknown; cause?: unknown } | null | undefined;
  for (let n = 0; e && n < 4; n++) {
    if (e.code === '57014') return true;
    e = e.cause as typeof e;
  }
  return false;
}

/**
 * 탈퇴 회원의 이름·전화는 보존 전용 표에 있다(docs/data.md §6). 예매자 칸을 읽을 때만 두 곳을 이어 한 표처럼 본다.
 * 서비스 역할은 그 표를 읽지 못하므로 #read가 이 트랜잭션만 보존 읽기 역할로 바꾼다(ADR-0430)
 */
const sourceOf = (scope: OrderScope): SQL =>
  scope.item === 'BUYER_INFO'
    ? sql`(select o.id, o.account_id, o.booking_no, o.created_at, coalesce(o.buyer_name, r.buyer_name) as buyer_name, coalesce(o.buyer_phone, r.buyer_phone) as buyer_phone, r.order_id is not null as retained
            from purchase_order o left join retention.order_buyer r on r.order_id = o.id) as orders`
    : sql`purchase_order`;

interface OrderRow {
  id: string;
  account_id: string;
  booking_no: string | null;
  event_id: string;
  status: string;
  amount: string | number;
  created_us: string | number;
  buyer_name: string | null;
  buyer_phone: string | null;
  retained: boolean;
}

export class DrizzleAuthorityOrders implements AuthorityOrderStore {
  constructor(private readonly database: Database) {}

  accountsByBookingNo(bookingNos: readonly string[], o: AuthorityReadOptions): Promise<ReadonlyMap<string, string>> {
    return this.#read(o, async (tx) => {
      const rows = rowsOf<{ booking_no: string; account_id: string }>(
        await tx.execute(sql`select booking_no, account_id::text as account_id from purchase_order where booking_no = any(${sql.param([...bookingNos])}::text[])`),
      );
      return new Map(rows.map((r) => [r.booking_no, r.account_id]));
    });
  }

  countOrders(scope: OrderScope, o: AuthorityReadOptions): Promise<number> {
    return this.#read(o, async (tx) => {
      const [row] = rowsOf<{ n: string | number }>(await tx.execute(sql`select count(*) as n from ${sourceOf(scope)} where ${scopeWhere(scope)}`));
      return Number(row?.n ?? 0);
    }, scope);
  }

  ordersAfter(scope: OrderScope, after: OrderKey | undefined, limit: number, o: AuthorityReadOptions): Promise<OrderRecord[]> {
    return this.#read(o, async (tx) => {
      const keyset = after === undefined ? sql`` : sql`and (${CREATED_US}, id) > (${after.createdAtUs}::bigint, ${after.id}::uuid)`;
      const rows = rowsOf<OrderRow>(
        await tx.execute(sql`
          select id::text as id, account_id::text as account_id, booking_no, ${CREATED_US} as created_us, ${columnsOf(scope)}
          from ${sourceOf(scope)}
          where ${scopeWhere(scope)} ${keyset}
          order by created_at, id
          limit ${limit}`),
      );
      return rows.map((r) => ({
        id: r.id,
        accountId: r.account_id,
        bookingNo: r.booking_no,
        eventId: r.event_id,
        status: r.status,
        amount: Number(r.amount),
        createdAtUs: Number(r.created_us),
        buyerName: r.buyer_name,
        buyerPhone: r.buyer_phone,
        retained: r.retained,
      }));
    }, scope);
  }

  async #read<T>(o: AuthorityReadOptions, fn: (tx: DbTransaction) => Promise<T>, scope?: OrderScope): Promise<T> {
    const run = async (tx: DbTransaction): Promise<T> => {
      if (scope?.item === 'BUYER_INFO') await tx.execute(sql`set local role purchase_retention_reader`);
      return fn(tx);
    };
    try {
      return await this.database.transaction(run, { accessMode: 'read only', statementTimeoutMs: o.statementTimeoutMs });
    } catch (err) {
      if (statementTimedOut(err)) throw new AuthorityReadTimeout();
      throw err;
    }
  }
}
