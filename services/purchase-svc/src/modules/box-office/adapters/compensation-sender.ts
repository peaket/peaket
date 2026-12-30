// 종이 표 배상을 온라인 주문과 같은 송금 길(payment-svc 배상 송금, ADR-0317)로 보낸다. 배상 번호가 중복 방지 키다.
import { accountLast4Of, type CompensationTransfer, CompensationTransferUnavailable } from '../../refund/index.js';
import type { CompensationSender, EventOwners } from '../domain/ports.js';
import { BoxOfficeProblem } from '../domain/problems.js';

export class PaperCompensationSender implements CompensationSender {
  constructor(
    private readonly transfer: CompensationTransfer,
    private readonly owners: Pick<EventOwners, 'promoterOf'>,
  ) {}

  async send({ compensation: c, account }: Parameters<CompensationSender['send']>[0]): ReturnType<CompensationSender['send']> {
    // 보낸 배상금은 그 회차의 파트너에게서 돌려받는다(docs/features/settlement.md §7)
    const promoterId = await this.owners.promoterOf(c.eventId);
    try {
      const { transferId, accountLast4, ...sent } = await this.transfer.request({ compensationId: c.compensationId, orderId: c.saleId, eventId: c.eventId, ...(promoterId !== undefined ? { promoterId } : {}), amount: c.amount, account });
      return { ...sent, ...(transferId !== '' ? { transferId } : {}), accountLast4: accountLast4 ?? accountLast4Of(account.accountNumber) };
    } catch (e) {
      if (e instanceof CompensationTransferUnavailable) throw new BoxOfficeProblem('compensation-transfer-unavailable');
      throw e;
    }
  }
}
