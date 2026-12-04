// 수사기관 자료 원천(purchase 몫)의 유스케이스: 잇기·셈·뽑기(계획 docs/review/plans/F-03-8-src-a.md §3·§4.2).
// 입력은 받는 층이 도메인 검사로 이미 맞춘 값이다. 저장소는 호출마다 한 번(한 읽기 트랜잭션)만 부른다.
import {
  AUTHORITY_PAGE_SIZE,
  type AuthorityOrderStore,
  type AuthorityReadOptions,
  type AuthoritySubject,
  bookingNoOf,
  encodeOrderCursor,
  type OrderKey,
  type OrderRecord,
  type OrderScope,
  resolvedAccountIds,
} from '../domain/authority-data.js';

export interface OrderPage {
  readonly rows: readonly OrderRecord[];
  /** 다음 쪽 커서. 마지막 쪽이면 빈 글 */
  readonly nextCursor: string;
}

export class AuthorityDataReads {
  constructor(private readonly store: AuthorityOrderStore) {}

  /** 대상자마다(요청 차례) 이은 계정 ID들 */
  async resolve(subjects: readonly AuthoritySubject[], o: AuthorityReadOptions): Promise<string[][]> {
    const bookingNos = [...new Set(subjects.map((s) => bookingNoOf(s.value)).filter((no) => no.length > 0))];
    const byBookingNo = bookingNos.length > 0 ? await this.store.accountsByBookingNo(bookingNos, o) : new Map<string, string>();
    return resolvedAccountIds(subjects, byBookingNo);
  }

  count(scope: OrderScope, o: AuthorityReadOptions): Promise<number> {
    return this.store.countOrders(scope, o);
  }

  /** 한 쪽(최대 1,000행). 한 행 더 읽어 다음 쪽이 있는지 안다 */
  async extract(scope: OrderScope, cursor: OrderKey | undefined, o: AuthorityReadOptions): Promise<OrderPage> {
    const read = await this.store.ordersAfter(scope, cursor, AUTHORITY_PAGE_SIZE + 1, o);
    if (read.length <= AUTHORITY_PAGE_SIZE) return { rows: read, nextCursor: '' };
    const rows = read.slice(0, AUTHORITY_PAGE_SIZE);
    const last = rows[rows.length - 1]!;
    return { rows, nextCursor: encodeOrderCursor({ createdAtUs: last.createdAtUs, id: last.id }) };
  }
}
