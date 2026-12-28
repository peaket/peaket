// 파트너 미수금: 목록·기록·보증 충당·청구·회수·손실 처리(settlement §7, ADR-0046·0317·0320, F-07-15 I-01). 지급 묶음의 상계는 payout-batching.ts에 있다.
import { uuidv7 } from '@peaket/platform';
import type { ReceivablePage } from '../domain/ports.js';
import { decodeReceivableCursor } from '../domain/receivable-cursor.js';
import { type GuaranteeCollectionRecord, type GuaranteeKind, type Pg, type ReceivableActionRecord, type ReceivableMoveRecord, type ReceivableRecord, SettlementProblem } from '../domain/settlement.js';
import type { SettlementDeps } from './settlement-deps.js';
import { guard, notFound } from './settlement-problems.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const GUARANTEE_DUE_DAYS = 30;

/** 미수금 수동 전이 입력(0034, F-07-15 I-01). ops가 commander 재인증 토큰과 멱등 키를 싣는다 */
export interface ReceivableActionInput {
  readonly actor: string;
  readonly sessionId: string;
  readonly reauthToken?: string | undefined;
  readonly idempotencyKey: string;
  readonly reason: string;
}

/** 미수금 수동 전이 하나가 바꿀 값. 청구는 돈이 움직이지 않아 movement가 없다 */
interface ReceivableActionPlan {
  readonly amount: number;
  readonly nextRemaining: number;
  readonly nextStatus: 'BILLED' | 'CLOSED' | 'WRITTEN_OFF';
  readonly movement?: ReceivableMoveRecord;
}

/** 지금 미수금에서 그 전이를 할 수 있는지 보고 바꿀 값을 셈한다(0034, F-07-15 I-01). requested는 회수(COLLECTED)에서만 본다 */
const planReceivableAction = (kind: ReceivableActionRecord['kind'], receivableId: string, receivable: ReceivableRecord, requested: number | undefined, now: Date): ReceivableActionPlan => {
  switch (kind) {
    case 'BILLED':
      if (receivable.status !== 'OPEN' || receivable.remaining <= 0) throw new SettlementProblem('receivable-not-open', 409, '열린 미수금이 아닙니다');
      if (now.getTime() - receivable.createdAt.getTime() < GUARANTEE_DUE_DAYS * DAY_MS) {
        throw new SettlementProblem('receivable-billing-not-due', 409, '미수금 발생 30일이 지나야 청구할 수 있습니다');
      }
      return { amount: receivable.remaining, nextRemaining: receivable.remaining, nextStatus: 'BILLED' };
    case 'COLLECTED': {
      if (receivable.status !== 'BILLED') throw new SettlementProblem('receivable-not-billed', 409, '청구된 미수금이 아닙니다');
      if (typeof requested !== 'number' || !Number.isInteger(requested) || requested < 1 || requested > receivable.remaining) {
        throw new SettlementProblem('invalid-receivable-amount', 422, '회수 금액은 1원 이상 남은 금액 이하여야 합니다');
      }
      const nextRemaining = receivable.remaining - requested;
      return {
        amount: requested,
        nextRemaining,
        nextStatus: nextRemaining === 0 ? 'CLOSED' : 'BILLED',
        movement: { receivableId, statementId: null, amount: requested, kind: 'COLLECTED', movedAt: now },
      };
    }
    case 'WRITE_OFF':
      if (receivable.status !== 'BILLED' || receivable.remaining <= 0) throw new SettlementProblem('receivable-not-billed', 409, '청구된 미수금이 아닙니다');
      return {
        amount: receivable.remaining,
        nextRemaining: 0,
        nextStatus: 'WRITTEN_OFF',
        movement: { receivableId, statementId: null, amount: receivable.remaining, kind: 'WRITE_OFF', movedAt: now },
      };
  }
};

export type ReceivablesDeps = Pick<SettlementDeps, 'store' | 'promoterContracts' | 'reauth' | 'clock'>;

export class Receivables {
  constructor(private readonly d: ReceivablesDeps) {}

  /**
   * 미수금 목록(SCR-049 ⑤). 커서는 마지막으로 돌려준 줄의 base64url 값이고, 모양이 틀리면 400 invalid-query다.
   * 정렬·경계는 저장소가 (createdAt DESC, id DESC)로 지킨다(F-07-15-cursor).
   */
  async listReceivables(filter: { promoterId?: string | undefined; pg?: Pg | undefined; status?: readonly ReceivableRecord['status'][] | undefined; cursor?: string | undefined; limit: number }): Promise<ReceivablePage> {
    if (filter.cursor !== undefined && decodeReceivableCursor(filter.cursor) === null) throw new SettlementProblem('invalid-query', 400, '미수금 목록 커서가 맞지 않습니다');
    return this.d.store.listReceivables(filter);
  }

  async recordReceivable(input: { promoterId: string; pg: Pg | null; cause: ReceivableRecord['cause']; amount: number; eventId?: string | undefined; sourceRef?: string | undefined }): Promise<ReceivableRecord> {
    return guard(async () => {
      if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new SettlementProblem('invalid-query', 400, '미수금 금액이 맞지 않습니다');
      if (input.pg === null && input.cause !== 'COMPENSATION_ADVANCE') throw new SettlementProblem('receivable-pg-required', 422, '결제사 없는 미수금은 배상금 미리 지급뿐입니다');
      const now = new Date(this.d.clock.now());
      const record: ReceivableRecord = {
        receivableId: uuidv7(this.d.clock),
        promoterId: input.promoterId,
        pg: input.pg,
        cause: input.cause,
        ...(input.eventId === undefined ? {} : { eventId: input.eventId }),
        ...(input.sourceRef === undefined ? {} : { sourceRef: input.sourceRef }),
        amount: input.amount,
        remaining: input.amount,
        status: 'OPEN',
        createdAt: now,
        updatedAt: now,
      };
      await this.d.store.insertReceivable(record);
      return record;
    });
  }

  /**
   * 배상금 미리 지급의 미수금(payment §6, settlement §7, ADR-0317): cause = COMPENSATION_ADVANCE, pg = NULL,
   * source_ref = compensation:{id}. 같은 compensation_id의 겹친 두 요청도 source_ref 유일로 한 행이다.
   */
  async recordCompensationAdvance(input: { compensationId: string; promoterId: string; eventId?: string | undefined; amount: number }): Promise<ReceivableRecord> {
    return guard(async () => {
      if (!Number.isSafeInteger(input.amount) || input.amount <= 0) throw new SettlementProblem('invalid-query', 400, '미수금 금액이 맞지 않습니다');
      const sourceRef = `compensation:${input.compensationId}`;
      const existing = await this.d.store.findReceivableBySourceRef(sourceRef);
      if (existing !== undefined) return existing;
      const now = new Date(this.d.clock.now());
      const record: ReceivableRecord = {
        receivableId: uuidv7(this.d.clock),
        promoterId: input.promoterId,
        pg: null,
        cause: 'COMPENSATION_ADVANCE',
        ...(input.eventId === undefined ? {} : { eventId: input.eventId }),
        sourceRef,
        amount: input.amount,
        remaining: input.amount,
        status: 'OPEN',
        createdAt: now,
        updatedAt: now,
      };
      await this.d.store.insertReceivableIfAbsent(record);
      return (await this.d.store.findReceivableBySourceRef(sourceRef)) ?? record;
    });
  }

  /**
   * 보증금·이행보증보험 징수(settlement §7, ADR-0046·0320). 미수금 발생 30일 뒤에만,
   * 그 미수금 근거 정산서의 판매 대금 × 계약 보증 비율까지 충당한다. commander 재인증·멱등 키가 필요하다.
   */
  async collectGuarantee(
    receivableId: string,
    input: { actor: string; sessionId: string; reauthToken?: string | undefined; idempotencyKey: string; reason: string },
  ): Promise<{ collection: GuaranteeCollectionRecord; receivable: ReceivableRecord }> {
    return guard(async () => {
      const key = input.idempotencyKey.trim();
      if (key === '' || key.length > 128) throw new SettlementProblem('invalid-query', 400, '멱등 키가 필요합니다');
      if (input.reason.trim() === '' || input.reason.length > 2_000) throw new SettlementProblem('invalid-query', 400, '보증 충당 사유가 필요합니다');
      const existing = await this.d.store.findGuaranteeCollection(key);
      if (existing) {
        const row = await this.d.store.findReceivable(existing.receivableId);
        if (!row) throw notFound();
        return { collection: existing, receivable: row };
      }
      const receivable = await this.d.store.findReceivable(receivableId);
      if (!receivable) throw notFound();
      if (receivable.status !== 'OPEN' || receivable.remaining <= 0) throw new SettlementProblem('guarantee-not-open', 409, '열린 미수금이 아닙니다');
      const now = new Date(this.d.clock.now());
      if (now.getTime() - receivable.createdAt.getTime() < GUARANTEE_DUE_DAYS * DAY_MS) {
        throw new SettlementProblem('guarantee-not-due', 409, '미수금 발생 30일이 지나야 보증으로 충당할 수 있습니다');
      }
      if (!this.d.promoterContracts) throw new SettlementProblem('guarantee-contract-unavailable', 503, '보증 계약을 확인할 수 없습니다');
      const contract = await this.d.promoterContracts.current(receivable.promoterId);
      if (!contract) throw new SettlementProblem('guarantee-contract-missing', 409, '지금 계약 조건이 없습니다');
      const eventId = receivable.eventId;
      if (!eventId) throw new SettlementProblem('guarantee-basis-unavailable', 422, '보증 한도를 계산할 회차를 알 수 없습니다');
      const statements = await this.d.store.listEvent(receivable.promoterId, eventId);
      const basis = statements
        .filter((s) => receivable.pg === null || s.pg === receivable.pg)
        .sort((a, b) => b.grossAmount - a.grossAmount)[0];
      if (!basis) throw new SettlementProblem('guarantee-basis-unavailable', 422, '보증 한도를 계산할 정산서가 없습니다');
      const limit = Math.floor((Math.max(0, basis.grossAmount) * contract.guaranteeRateBp) / 10_000);
      if (limit <= 0) throw new SettlementProblem('guarantee-capacity-exhausted', 409, '계약 보증 한도가 없습니다');
      const moves = await this.d.store.listReceivableMovesForReceivable(receivableId);
      const already = moves.reduce((sum, m) => sum + m.amount, 0);
      const take = Math.min(receivable.remaining, Math.max(0, limit - already));
      if (take <= 0) throw new SettlementProblem('guarantee-capacity-exhausted', 409, '계약 보증 한도를 모두 썼습니다');
      await this.d.reauth.verify(input.reauthToken, { sessionId: input.sessionId, act: 'APPROVAL' });
      const collection: GuaranteeCollectionRecord = {
        collectionId: uuidv7(this.d.clock),
        idempotencyKey: key,
        receivableId,
        promoterId: receivable.promoterId,
        guaranteeKind: contract.guaranteeKind as GuaranteeKind,
        amount: take,
        basisAmount: basis.grossAmount,
        guaranteeRateBp: contract.guaranteeRateBp,
        actor: input.actor,
        reason: input.reason.trim(),
        createdAt: now,
      };
      const remaining = receivable.remaining - take;
      const next: ReceivableRecord = { ...receivable, remaining, status: remaining === 0 ? 'CLOSED' : 'OPEN', updatedAt: now };
      await this.d.store.collectGuaranteeAtomically({
        collection,
        move: { receivableId, statementId: basis.statementId, amount: take, movedAt: now },
        receivable: { receivableId, remaining, status: next.status, updatedAt: now },
      });
      return { collection, receivable: next };
    });
  }

  /**
   * 미수금 청구(0034, F-07-15 I-01, settlement §7). 발생 30일 뒤의 OPEN 미수금만,
   * 그때의 remaining을 청구 금액으로 삼는다. 돈이 움직이지 않아 이동 기록은 만들지 않는다.
   */
  async billReceivable(receivableId: string, input: ReceivableActionInput): Promise<{ action: ReceivableActionRecord; receivable: ReceivableRecord }> {
    return this.#receivableAction(receivableId, 'BILLED', input);
  }

  /** 미수금 회수(0034, F-07-15 I-01). BILLED에 1원 이상 remaining 이하, COLLECTED 이동 한 줄, 0이면 CLOSED */
  async collectReceivable(receivableId: string, input: ReceivableActionInput & { amount: number }): Promise<{ action: ReceivableActionRecord; receivable: ReceivableRecord }> {
    return this.#receivableAction(receivableId, 'COLLECTED', input);
  }

  /** 미수금 손실 처리(0034, F-07-15 I-01). BILLED의 남은 금액 전부를 WRITE_OFF 한 줄로 닫는다 */
  async writeOffReceivable(receivableId: string, input: ReceivableActionInput): Promise<{ action: ReceivableActionRecord; receivable: ReceivableRecord }> {
    return this.#receivableAction(receivableId, 'WRITE_OFF', input);
  }

  async #receivableAction(
    receivableId: string,
    kind: ReceivableActionRecord['kind'],
    input: ReceivableActionInput & { amount?: number },
  ): Promise<{ action: ReceivableActionRecord; receivable: ReceivableRecord }> {
    const key = input.idempotencyKey.trim();
    if (key === '' || key.length > 128) throw new SettlementProblem('invalid-query', 400, '멱등 키가 필요합니다');
    const reason = input.reason.trim();
    if (reason === '' || reason.length > 2_000) throw new SettlementProblem('invalid-receivable-action', 422, '사유는 1~2,000자여야 합니다');
    const existing = await this.d.store.findReceivableAction(key);
    if (existing) return this.#replayedReceivableAction(existing, { receivableId, kind, amount: input.amount });
    const receivable = await this.d.store.findReceivable(receivableId);
    if (!receivable) throw notFound();
    const now = new Date(this.d.clock.now());
    const { amount, nextRemaining, nextStatus, movement } = planReceivableAction(kind, receivableId, receivable, input.amount, now);
    await this.d.reauth.verify(input.reauthToken, { sessionId: input.sessionId, act: 'APPROVAL' });
    const action: ReceivableActionRecord = {
      actionId: uuidv7(this.d.clock),
      idempotencyKey: key,
      receivableId,
      promoterId: receivable.promoterId,
      kind,
      amount,
      remainingAfter: nextRemaining,
      actor: input.actor,
      reason,
      createdAt: now,
    };
    const applied = await this.d.store.applyReceivableActionAtomically({
      action,
      expectedStatus: kind === 'BILLED' ? 'OPEN' : 'BILLED',
      expectedRemaining: receivable.remaining,
      ...(movement ? { movement } : {}),
      nextRemaining,
      nextStatus,
      updatedAt: now,
    });
    if (!applied) throw new SettlementProblem('receivable-action-conflict', 409, '다른 요청이 먼저 미수금을 바꿨습니다');
    return applied;
  }

  /** 같은 멱등 키의 재요청. 같은 요청이면 처음 기록과 지금 미수금을 주고, 다르면 422다 */
  async #replayedReceivableAction(
    existing: ReceivableActionRecord,
    requested: { receivableId: string; kind: ReceivableActionRecord['kind']; amount: number | undefined },
  ): Promise<{ action: ReceivableActionRecord; receivable: ReceivableRecord }> {
    const current = await this.d.store.findReceivable(existing.receivableId);
    if (!current) throw notFound();
    const same = existing.receivableId === requested.receivableId && existing.kind === requested.kind && (requested.kind !== 'COLLECTED' || existing.amount === requested.amount);
    if (!same) throw new SettlementProblem('idempotency-key-reused', 422, '같은 멱등 키에 다른 요청을 보냈습니다');
    return { action: existing, receivable: current };
  }
}
