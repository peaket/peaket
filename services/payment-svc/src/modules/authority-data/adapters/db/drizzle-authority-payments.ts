// 수사기관 자료 원천(payment 몫)의 DB 읽기. payment 표를 읽기만 한다(계획 docs/review/plans/F-03-8-src-b.md §4.1, 공통 규칙 F-03-8-src-a.md §3.4~§3.6).
// - 셈과 뽑기는 같은 범위 조건(scopeWhere 하나)을 쓴다. 셈만 다른 조건을 쓰는 결함을 구조로 막는다.
// - 주문은 payment_order_id_key(order_id UNIQUE)로 찾는다. 차례·키셋은 주문 ID 오름차순(주문마다 결제 하나).
// - 기간은 승인 시각(approved_at)을 마이크로초 정수로 보고 건다. 기간을 주면 승인 시각이 없는 결제는 빠진다(T-1).
// - 금지 칸(카드 BIN·카드 등록 값·가상계좌 번호·은행·결제사 결제 키·승인 토큰·멱등 키·결제사 거래 ID)의 값은 고르지 않는다.
//   결제 수단을 끌어내는 데는 'is not null'의 참거짓만 읽는다(T-1).
// - 호출 한 번이 읽기 전용 트랜잭션 하나이고, 그 트랜잭션에만 statement_timeout을 건다. 넘으면(57014) AuthorityReadTimeout.
import type { Database, DbTransaction } from '@peaket/platform';
import { type SQL, sql } from 'drizzle-orm';
import {
  type AuthorityPaymentStore,
  type AuthorityReadOptions,
  AuthorityReadTimeout,
  type PaymentKey,
  paymentMethodOf,
  type PaymentRecord,
  type PaymentScope,
} from '../../domain/authority-data.js';

const rowsOf = <T>(result: unknown): T[] => (result as { rows?: T[] }).rows ?? [];

/** 승인 시각(마이크로초 정수). extract(epoch)는 numeric이라 정확하다. 승인 시각이 없으면 null */
const APPROVED_US = sql`(extract(epoch from approved_at) * 1000000)::bigint`;

/** 셈·뽑기가 함께 쓰는 범위 조건: 주문 ID 묶음, 기간 [from, to)(승인 시각, 기간을 주면 승인 시각이 있는 결제만) */
function scopeWhere(scope: PaymentScope): SQL {
  const parts: SQL[] = [sql`order_id = any(${sql.param([...scope.orderIds])}::uuid[])`];
  if (scope.fromUs !== undefined || scope.toUs !== undefined) parts.push(sql`approved_at is not null`);
  if (scope.fromUs !== undefined) parts.push(sql`${APPROVED_US} >= ${scope.fromUs}::bigint`);
  if (scope.toUs !== undefined) parts.push(sql`${APPROVED_US} < ${scope.toUs}::bigint`);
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

interface PaymentRow {
  order_id: string;
  amount: string | number;
  status: string;
  approved_us: string | number | null;
  has_va: boolean;
  has_card: boolean;
}

export class DrizzleAuthorityPayments implements AuthorityPaymentStore {
  constructor(private readonly database: Database) {}

  countPayments(scope: PaymentScope, o: AuthorityReadOptions): Promise<number> {
    return this.#read(o, async (tx) => {
      const [row] = rowsOf<{ n: string | number }>(await tx.execute(sql`select count(*) as n from payment where ${scopeWhere(scope)}`));
      return Number(row?.n ?? 0);
    });
  }

  paymentsAfter(scope: PaymentScope, after: PaymentKey | undefined, limit: number, o: AuthorityReadOptions): Promise<PaymentRecord[]> {
    return this.#read(o, async (tx) => {
      const keyset = after === undefined ? sql`` : sql`and order_id > ${after.orderId}::uuid`;
      const rows = rowsOf<PaymentRow>(
        await tx.execute(sql`
          select order_id::text as order_id, amount, status, ${APPROVED_US} as approved_us,
                 (virtual_account_no is not null or deposit_due_at is not null) as has_va,
                 (payment_method_ref is not null) as has_card
          from payment
          where ${scopeWhere(scope)} ${keyset}
          order by order_id
          limit ${limit}`),
      );
      return rows.map((r) => ({
        orderId: r.order_id,
        method: paymentMethodOf({ hasVirtualAccount: r.has_va, hasCardRef: r.has_card }),
        amount: Number(r.amount),
        status: r.status,
        approvedAtUs: r.approved_us === null ? null : Number(r.approved_us),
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
