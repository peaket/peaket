// 닫힌 주문 과금(CHARGED_ON_CLOSED_ORDER) CS 건 후보 저장소(charged_closed_order_case, 0046, PRF-175).
// 주문 ID가 기본 키라 같은 주문은 한 행이다(INSERT … ON CONFLICT DO NOTHING). 잠그지 않는 짧은 문장 하나씩이다.
// 같은 약속을 단위 시험의 메모리 짝과 test-int/charged-closed-case.int.test.ts가 본다.
import type { Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { isChargedClosedEventType, type ChargedClosedCaseTarget, type ChargedClosedEventType } from '../../domain/charged-closed-order-case.js';
import type { ChargedClosedCaseOutbox } from '../../domain/ports.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isEpochMs = (v: number): boolean => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/**
 * ChargedClosedCaseOutbox(후보 남기기·읽기·연 표시)를 charged_closed_order_case 표에 잇는다.
 * 세 메서드 모두 한 문장짜리 조건부 쓰기·읽기다(다른 행을 기다리게 하지 않는다).
 */
export class DrizzleChargedClosedCases implements ChargedClosedCaseOutbox {
  constructor(private readonly database: Database) {}

  /** 후보를 한 번만 남긴다. 이미 있으면 false다(같은 주문이 다시 과금돼도 건은 하나) */
  async mark(q: { readonly orderId: string; readonly eventType: ChargedClosedEventType; readonly nowMs: number }): Promise<boolean> {
    if (!UUID.test(q.orderId)) throw new RangeError('orderId는 UUID다');
    if (!isChargedClosedEventType(q.eventType)) throw new RangeError(`eventType은 APPROVED·AWAITING_DEPOSIT이다: ${String(q.eventType)}`);
    if (!isEpochMs(q.nowMs)) throw new RangeError(`nowMs는 epoch ms 정수다: ${String(q.nowMs)}`);
    const r = await this.database.db.execute(sql`
      insert into charged_closed_order_case (order_id, event_type, detected_at)
      values (${q.orderId}::uuid, ${q.eventType}, ${new Date(q.nowMs)}::timestamptz)
      on conflict (order_id) do nothing
      returning order_id`);
    return r.rows.length > 0;
  }

  /**
   * 아직 열지 않은 후보를 탐지 순서로 limit개까지 준다.
   * 표에 남은 모르는 event_type은 거른다(옛 값이나 망가진 값이 처리기까지 가지 않게).
   */
  async pending(limit: number): Promise<readonly ChargedClosedCaseTarget[]> {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError(`limit은 1 이상의 정수다: ${String(limit)}`);
    const r = await this.database.db.execute(sql`
      select order_id::text as order_id, event_type
      from charged_closed_order_case
      where case_opened_at is null
      order by detected_at, order_id
      limit ${limit}::int`);
    return (r.rows as { order_id: string; event_type: string }[]).filter((x) => isChargedClosedEventType(x.event_type)).map((x) => ({ orderId: x.order_id, eventType: x.event_type as ChargedClosedEventType }));
  }

  /**
   * 연 시각을 적는다. ops가 2xx로 받은 뒤에만 부른다.
   * 이미 적힌 행은 다시 쓰지 않고 false다(두 실행기가 겹쳐도 연 시각은 한 번만 적힌다).
   */
  async markOpened(orderId: string, nowMs: number): Promise<boolean> {
    if (!UUID.test(orderId)) return false;
    if (!isEpochMs(nowMs)) throw new RangeError(`nowMs는 epoch ms 정수다: ${String(nowMs)}`);
    const r = await this.database.db.execute(sql`
      update charged_closed_order_case set case_opened_at = ${new Date(nowMs)}::timestamptz
      where order_id = ${orderId}::uuid and case_opened_at is null
      returning order_id`);
    return r.rows.length > 0;
  }
}
