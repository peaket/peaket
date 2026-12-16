// 발권·검표 저장소(docs/features/offline-gate.md §13). SQL은 Drizzle sql 템플릿의 매개변수로만 쓴다(asvs/v0-baseline.md 1.2.4).
// 입장은 entered_at이 비어 있을 때만 채우는 조건부 갱신이라, 같은 티켓을 두 스캐너가 함께 찍어도 통과는 하나다(ASVS v5.0.0-2.3.4).
import { randomUUID } from 'node:crypto';
import type { Database, DbTransaction } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type { ScanOutcome, TicketStore } from '../../domain/ports.js';
import type { IssueRequest, IssuedTicket } from '../../domain/ticket.js';

/** 판정마다 문장 시간 상한(좌석 v0와 같다) */
const STATEMENT_TIMEOUT_MS = 1_000;
/** 잠금 경합으로 PostgreSQL이 끊은 오류 */
const BUSY_CODES = new Set(['40P01', '57014', '55P03']);
const ts = (ms: number) => sql`to_timestamp(${ms}::double precision / 1000)`;

/** 오류의 cause 사슬에서 PostgreSQL 오류 코드(SQLSTATE)를 찾는다. 드라이버가 감싼 오류도 있다 */
function pgCode(err: unknown): string | undefined {
  for (let e: unknown = err, i = 0; e && i < 5; e = (e as { cause?: unknown }).cause, i += 1) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return undefined;
}

/** Drizzle 실행 결과의 rows만 꺼낸다. 돌려주는 형은 부르는 쪽이 아는 SQL에 맞춘다(DB가 준 이름 그대로) */
async function rows<T>(tx: DbTransaction, q: ReturnType<typeof sql>): Promise<T[]> {
  return (await tx.execute(q)).rows as T[];
}

export class DrizzleTicketStore implements TicketStore {
  constructor(private readonly database: Database) {}

  /** 트랜잭션 하나(문장 시간 상한 1초). 발권·검표 판정이 중간에 끊겨 일부만 남지 않게 한다 */
  private run<T>(fn: (tx: DbTransaction) => Promise<T>): Promise<T> {
    return this.database.transaction(fn, { statementTimeoutMs: STATEMENT_TIMEOUT_MS });
  }

  /**
   * 좌석마다 티켓을 하나 넣는다. (주문, 좌석)이 유일하므로 다시 부르면 새로 만들지 않고 있던 티켓을 쓴다.
   * 결과는 요청한 seatIds 순서로 맞춰 돌려준다.
   */
  async issue(r: IssueRequest, codes: () => string): Promise<IssuedTicket[]> {
    const got = await this.run(async (tx) => {
      for (const seatId of r.seatIds) {
        await tx.execute(
          sql`insert into v0_ticket (ticket_id, order_id, event_id, seat_id, account_id, code, status, issued_at)
              values (${randomUUID()}, ${r.orderId}, ${r.eventId}, ${seatId}, ${r.accountId}, ${codes()}, 'ISSUED', ${ts(r.nowMs)})
              on conflict (order_id, seat_id) do nothing`,
        );
      }
      return rows<{ ticket_id: string; seat_id: string; code: string }>(tx, sql`select ticket_id, seat_id, code from v0_ticket where order_id = ${r.orderId}`);
    });
    const bySeat = new Map(got.map((t) => [t.seat_id, t]));
    return r.seatIds.map((seatId) => {
      const t = bySeat.get(seatId);
      if (!t) throw new Error(`주문 ${r.orderId}의 좌석 ${seatId} 티켓이 없다`);
      return { ticketId: t.ticket_id, seatId, code: t.code };
    });
  }

  /** 그 주문의 티켓(좌석 ID 순). 티켓이 아직 없으면 빈 배열이다 */
  async ticketsOf(orderId: string): Promise<IssuedTicket[]> {
    const got = await this.run((tx) =>
      rows<{ ticket_id: string; seat_id: string; code: string }>(tx, sql`select ticket_id, seat_id, code from v0_ticket where order_id = ${orderId} order by seat_id`),
    );
    return got.map((t) => ({ ticketId: t.ticket_id, seatId: t.seat_id, code: t.code }));
  }

  /**
   * 스태프 배정을 먼저 확인하고 코드를 판정한다. 배정은 토큰이 아니라 요청마다 DB로 보므로 배정을 지우면
   * 다음 요청부터 바로 막힌다. 입장은 entered_at이 비어 있을 때만 채우므로 같은 티켓을 동시에 찍어도 통과는 하나다.
   */
  async scan(eventId: string, staffAccountId: string, code: string, nowMs: number): Promise<ScanOutcome> {
    try {
      return await this.run<ScanOutcome>(async (tx) => {
        // 역할은 토큰에 없다. 요청마다 그 회차의 검표 스태프인지 DB로 본다(FND-010)
        const staff = await rows(tx, sql`select 1 from v0_gate_staff where event_id = ${eventId} and account_id = ${staffAccountId}`);
        if (staff.length === 0) return { kind: 'not-assigned' };
        const [t] = await rows<{ ticket_id: string; event_id: string; seat_id: string }>(tx, sql`select ticket_id, event_id, seat_id from v0_ticket where code = ${code}`);
        if (!t) return { kind: 'invalid' };
        if (t.event_id !== eventId) return { kind: 'wrong-event' };
        const entered = await rows(
          tx,
          sql`update v0_ticket set entered_at = ${ts(nowMs)}, entered_by = ${staffAccountId} where ticket_id = ${t.ticket_id} and entered_at is null returning ticket_id`,
        );
        if (entered.length > 0) return { kind: 'admitted', ticketId: t.ticket_id, seatId: t.seat_id, enteredAtMs: nowMs };
        const [prev] = await rows<{ ms: string | number }>(tx, sql`select extract(epoch from entered_at) * 1000 as ms from v0_ticket where ticket_id = ${t.ticket_id}`);
        return { kind: 'already-entered', ticketId: t.ticket_id, seatId: t.seat_id, enteredAtMs: Math.round(Number(prev!.ms)) };
      });
    } catch (err) {
      const c = pgCode(err);
      if (c && BUSY_CODES.has(c)) return { kind: 'busy' };
      throw err;
    }
  }

  /** 그 회차의 검표 스태프를 더한다. 같은 배정을 다시 넣어도 행이 늘지 않는다(on conflict do nothing) */
  async assignStaff(eventId: string, accountIds: string[]): Promise<void> {
    await this.run(async (tx) => {
      for (const accountId of accountIds) {
        await tx.execute(sql`insert into v0_gate_staff (event_id, account_id) values (${eventId}, ${accountId}) on conflict do nothing`);
      }
    });
  }
}
