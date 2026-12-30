// 종이 표 배상 저장소의 메모리 구현(시험용). DB 구현과 같은 계약 시험(test/paper-compensations-contract.ts)을 지난다.
import { randomUUID } from 'node:crypto';
import type { CompensableCancellation, PaperCompensation } from '../domain/paper-claim.js';
import type { PaperCompensations } from '../domain/ports.js';

export class MemoryPaperCompensations implements PaperCompensations {
  /** 배상 대상으로 취소가 확정된 회차 */
  readonly cancellations = new Map<string, CompensableCancellation>();
  readonly #rows = new Map<string, PaperCompensation>();

  async compensableCancellation(eventId: string): Promise<CompensableCancellation | undefined> {
    return this.cancellations.get(eventId);
  }

  async ofSale(saleId: string): Promise<PaperCompensation | undefined> {
    return [...this.#rows.values()].find((c) => c.saleId === saleId);
  }

  async find(compensationId: string): Promise<PaperCompensation | undefined> {
    return this.#rows.get(compensationId);
  }

  async create(q: Parameters<PaperCompensations['create']>[0]): Promise<PaperCompensation> {
    const existing = await this.ofSale(q.saleId);
    if (existing) return existing;
    const created: PaperCompensation = { compensationId: randomUUID(), saleId: q.saleId, eventId: q.eventId, amount: q.amount, status: 'ACCOUNT_PENDING', receivedBy: q.receivedBy };
    this.#rows.set(created.compensationId, created);
    return created;
  }

  async saveTransfer(q: Parameters<PaperCompensations['saveTransfer']>[0]): Promise<void> {
    const row = this.#rows.get(q.compensationId);
    if (row?.status !== 'ACCOUNT_PENDING') return;
    this.#rows.set(q.compensationId, { ...row, status: q.status, accountLast4: q.accountLast4 });
  }
}
