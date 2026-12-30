// 배상 송금 기록 저장소(payment DB compensation_transfer, BAT-425, ADR-0317).
// compensation_id 유일이라 같은 멱등 키의 다시 부름은 첫 행을 그대로 준다. 계좌는 끝 4자리만 저장한다(POL-014).
// 송금 전에 선점 행(transfer_id = `claim:`…, status REQUESTED)을 유일 인덱스로 잡는다(RV-23): 같은 DB를 보는 두 파드가 겹쳐도
// 한 쪽만 선점하고 포트를 부른다. 보내지 못한 것이 확실한 행(UNAVAILABLE·빈 transfer_id)은 바로 다시 선점한다(ADR-0652). 포트가 오래 걸려 죽은 선점(포트 호출 전에 프로세스가 죽음)은 30초 [가정] 뒤 넘겨받는다.
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { type Clock, type Database, uuidv7 } from '@peaket/platform';
import type { CompensationTransferRecord, CompensationTransferStatus, CompensationTransferStore, RequestedCompensationTransfer } from '../../domain/ports.js';
import { compensationTransfer } from './schema.js';

export const COMPENSATION_TRANSFER_STATEMENT_TIMEOUT_MS = 400;
/** 송금 전 선점 행의 transfer_id 접두어(지급대행 ID와 겹치지 않게 예약) */
const CLAIM_PREFIX = 'claim:';
/** 포트 호출 전에 죽은 선점을 다른 요청이 넘겨받는 시간 30초 [가정](포트 기한 5초 [가정]보다 넉넉히 길다) */
export const COMPENSATION_CLAIM_TAKEOVER_MS = 30_000;

export interface DrizzleCompensationTransfersOptions {
  readonly database: Database;
  readonly clock: Clock;
}

const recordOf = (r: typeof compensationTransfer.$inferSelect): CompensationTransferRecord => ({
  transferId: r.transferId,
  compensationId: r.compensationId,
  orderId: r.orderId,
  ...(r.accountId === null ? {} : { accountId: r.accountId }),
  amount: r.amount,
  status: r.status as CompensationTransferStatus,
  ...(r.failureReason === null ? {} : { failureReason: r.failureReason }),
  accountLast4: r.accountLast4,
  ...(r.receivableId === null ? {} : { receivableId: r.receivableId }),
});

export class DrizzleCompensationTransfers implements CompensationTransferStore {
  constructor(private readonly o: DrizzleCompensationTransfersOptions) {}

  async findByCompensationId(compensationId: string): Promise<CompensationTransferRecord | undefined> {
    const rows = await this.o.database.db.select().from(compensationTransfer).where(eq(compensationTransfer.compensationId, compensationId)).limit(1);
    return rows[0] === undefined ? undefined : recordOf(rows[0]);
  }

  async findByTransferId(transferId: string): Promise<CompensationTransferRecord | undefined> {
    if (transferId === '') return undefined;
    const rows = await this.o.database.db.select().from(compensationTransfer).where(eq(compensationTransfer.transferId, transferId)).limit(1);
    return rows[0] === undefined ? undefined : recordOf(rows[0]);
  }

  /**
   * 송금 전 선점(RV-23). compensation_id 유일 인덱스에 먼저 넣은 쪽만 claimed=true다.
   * 이미 있으면 그 행을 준다(진 쪽은 부르는 쪽이 답을 기다린다). 오래된 선점 행과 보내지 못한 것이 확실한 행(isUnsentTransfer)만 넘겨받는다.
   */
  async claim(record: {
    readonly compensationId: string;
    readonly orderId: string;
    readonly accountId?: string;
    readonly amount: number;
    readonly accountLast4: string;
    readonly promoterId: string;
    readonly eventId?: string;
  }): Promise<{ readonly record: CompensationTransferRecord; readonly claimed: boolean }> {
    const now = new Date(this.o.clock.now());
    const claimTransferId = `${CLAIM_PREFIX}${uuidv7(this.o.clock)}`;
    const inserted = await this.o.database.db
      .insert(compensationTransfer)
      .values({
        id: uuidv7(this.o.clock),
        compensationId: record.compensationId,
        transferId: claimTransferId,
        orderId: record.orderId,
        accountId: record.accountId ?? null,
        promoterId: record.promoterId,
        eventId: record.eventId ?? null,
        amount: record.amount,
        accountLast4: record.accountLast4,
        status: 'REQUESTED',
        failureReason: null,
        receivableId: null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing({ target: compensationTransfer.compensationId })
      .returning({ id: compensationTransfer.id });
    if (inserted.length > 0) {
      const row = await this.#required(record.compensationId);
      return { record: row, claimed: true };
    }
    // 포트를 부르기 전에 죽은 선점은 30초 [가정] 뒤 넘겨받는다(실제 지급대행도 compensation_id로 멱등해야 한다, 포트 계약).
    // 보내지 못한 행은 기다리지 않고 넘겨받는다. 겹친 두 요청은 행 잠금 뒤 조건을 다시 봐 하나만 이긴다(ADR-0652)
    const takenOver = await this.o.database.db
      .update(compensationTransfer)
      .set({
        transferId: claimTransferId,
        orderId: record.orderId,
        accountId: record.accountId ?? null,
        promoterId: record.promoterId,
        eventId: record.eventId ?? null,
        amount: record.amount,
        accountLast4: record.accountLast4,
        status: 'REQUESTED',
        failureReason: null,
        receivableId: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(compensationTransfer.compensationId, record.compensationId),
          or(
            and(sql`${compensationTransfer.transferId} like ${`${CLAIM_PREFIX}%`}`, lt(compensationTransfer.updatedAt, new Date(now.getTime() - COMPENSATION_CLAIM_TAKEOVER_MS))),
            and(eq(compensationTransfer.status, 'UNAVAILABLE'), eq(compensationTransfer.transferId, '')),
          ),
        ),
      )
      .returning({ id: compensationTransfer.id });
    const row = await this.#required(record.compensationId);
    return { record: row, claimed: takenOver.length > 0 };
  }

  /** 자기가 선점한 행에 포트 답을 쓴다. 다른 쪽이 넘겨받았거나 먼저 썼으면 덮지 않고 그 행을 그대로 준다(ADR-0652) */
  async settle(claimTransferId: string, record: CompensationTransferRecord & { readonly accountLast4: string; readonly promoterId: string; readonly eventId?: string }): Promise<CompensationTransferRecord> {
    const now = new Date(this.o.clock.now());
    await this.o.database.db
      .update(compensationTransfer)
      .set({
        transferId: record.transferId,
        orderId: record.orderId,
        accountId: record.accountId ?? null,
        promoterId: record.promoterId,
        eventId: record.eventId ?? null,
        amount: record.amount,
        accountLast4: record.accountLast4,
        status: record.status,
        failureReason: record.failureReason ?? null,
        updatedAt: now,
      })
      // 이미 답이 있거나 다른 쪽이 넘겨받은 행은 선점 표시가 달라 덮지 않는다
      .where(and(eq(compensationTransfer.compensationId, record.compensationId), eq(compensationTransfer.transferId, claimTransferId)));
    return this.#required(record.compensationId);
  }

  async attachReceivable(compensationId: string, receivableId: string): Promise<CompensationTransferRecord> {
    await this.o.database.db
      .update(compensationTransfer)
      .set({ receivableId, updatedAt: new Date(this.o.clock.now()) })
      .where(and(eq(compensationTransfer.compensationId, compensationId), isNull(compensationTransfer.receivableId)));
    return this.#required(compensationId);
  }

  /** 지급대행이 접수한 REQUESTED 송금(선점 행·빈 ID 뺌). 0033의 부분 인덱스(status = REQUESTED)를 쓴다 */
  async listRequested(limit: number): Promise<RequestedCompensationTransfer[]> {
    const rows = await this.o.database.db
      .select()
      .from(compensationTransfer)
      .where(and(sql`${compensationTransfer.status} = 'REQUESTED'`, sql`${compensationTransfer.transferId} not like ${`${CLAIM_PREFIX}%`}`, sql`${compensationTransfer.transferId} <> ''`))
      .orderBy(compensationTransfer.createdAt, compensationTransfer.id)
      .limit(limit);
    return rows.map((r) => ({ ...recordOf(r), promoterId: r.promoterId, ...(r.eventId === null ? {} : { eventId: r.eventId }) }));
  }

  /** REQUESTED일 때만 결과를 쓴다(조건부 갱신, 겹친 두 파드는 하나만 이긴다) */
  async settleRequested(compensationId: string, input: { status: 'PAID' | 'FAILED'; failureReason?: string; receivableId?: string }): Promise<boolean> {
    const rows = await this.o.database.db
      .update(compensationTransfer)
      .set({
        status: input.status,
        ...(input.failureReason === undefined ? {} : { failureReason: input.failureReason }),
        ...(input.receivableId === undefined ? {} : { receivableId: input.receivableId }),
        updatedAt: new Date(this.o.clock.now()),
      })
      .where(and(eq(compensationTransfer.compensationId, compensationId), eq(compensationTransfer.status, 'REQUESTED'), sql`${compensationTransfer.transferId} not like ${`${CLAIM_PREFIX}%`}`))
      .returning({ id: compensationTransfer.id });
    return rows.length > 0;
  }

  async #required(compensationId: string): Promise<CompensationTransferRecord> {
    const saved = await this.findByCompensationId(compensationId);
    if (saved === undefined) throw new Error('배상 송금 기록을 쓰지 못했습니다');
    return saved;
  }
}
