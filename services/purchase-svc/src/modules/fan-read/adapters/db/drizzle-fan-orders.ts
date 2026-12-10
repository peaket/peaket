// 팬 조회(SCR-066, F-06-5)의 purchase DB 읽기. purchase_order·order_item을 읽기만 한다(상태 SQL 없음).
// 목록은 (created_at, id) 내림차순 키셋이고, account 묶음(대표+흡수) 밖의 주문은 SQL에서 거른다(IR-02).
// 예매자 이름·전화번호 원문은 이 어댑터가 저장소에서 읽어 오지만, HTTP 받는 층이 목록에는 가린 값만 싣는다.
import type { Database } from '@peaket/platform';
import { decodeCursor, encodeCursor, UUID, type FanOrderPage, type FanOrderQuery, type FanOrderReads, type FanOrderRecord } from '../../domain/fan-orders.js';

interface Row {
  id: string;
  booking_no: string | null;
  event_id: string;
  status: string;
  amount: number;
  created_at: Date | string;
  buyer_name: string | null;
  buyer_phone: string | null;
}

const recordOf = (r: Row): FanOrderRecord => ({
  orderId: r.id,
  bookingNo: r.booking_no,
  eventId: r.event_id,
  status: r.status,
  amount: Number(r.amount),
  createdAtMs: new Date(r.created_at).getTime(),
  buyerName: r.buyer_name,
  buyerPhone: r.buyer_phone,
});

const COLUMNS = 'o.id, o.booking_no, o.event_id, o.status, o.amount, o.created_at, o.buyer_name, o.buyer_phone';
const LIST_SQL = `select ${COLUMNS} from purchase_order o where o.account_id = any($1::uuid[]) order by o.created_at desc, o.id desc limit $2`;
const LIST_BEFORE_SQL = `select ${COLUMNS} from purchase_order o where o.account_id = any($1::uuid[]) and (o.created_at, o.id) < ($3::timestamptz, $4::uuid) order by o.created_at desc, o.id desc limit $2`;

export class DrizzleFanOrders implements FanOrderReads {
  constructor(private readonly database: Database) {}

  async accountOf(ref: string): Promise<string | undefined> {
    const value = ref.trim();
    if (value.length === 0 || value.length > 40) return undefined;
    const rows = await this.database.pool.query(`select account_id from purchase_order where booking_no = $1 or id::text = $1 limit 1`, [value]);
    return (rows.rows[0] as { account_id: string } | undefined)?.account_id;
  }

  async list(accountIds: readonly string[], q: FanOrderQuery): Promise<FanOrderPage> {
    if (accountIds.length === 0) return { items: [], nextCursor: null };
    const params: unknown[] = [accountIds, q.limit + 1];
    if (q.before !== null) params.push(new Date(q.before.createdAtMs), q.before.orderId);
    const rows = await this.database.pool.query(q.before === null ? LIST_SQL : LIST_BEFORE_SQL, params);
    const all = (rows.rows as Row[]).map(recordOf);
    const items = all.slice(0, q.limit);
    const last = items[items.length - 1];
    return { items, nextCursor: all.length > q.limit && last ? encodeCursor(last.createdAtMs, last.orderId) : null };
  }

  async find(orderId: string, accountIds: readonly string[]): Promise<FanOrderRecord | undefined> {
    if (!UUID.test(orderId) || accountIds.length === 0) return undefined;
    const rows = await this.database.pool.query(`select ${COLUMNS} from purchase_order o where o.id = $1::uuid and o.account_id = any($2::uuid[]) limit 1`, [orderId, accountIds]);
    const row = rows.rows[0] as Row | undefined;
    return row ? recordOf(row) : undefined;
  }
}

export { decodeCursor };
