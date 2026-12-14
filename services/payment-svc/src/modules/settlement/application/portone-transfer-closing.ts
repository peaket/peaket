// 답을 모르는 포트원 수기 정산건 닫기(FIX-payout-cancel-race 계획 §2.4, ADR-0466 결정 3, settlement §5.3 '보내는 중인 정산건').
// 포트원 정산서에만 쓴다. 토스는 답을 잃으면 결제사 지급 ID를 몰라 조회할 수 없으므로 이 길로 닫지 않는다.
// 이 함수는 포트원만 부르고 DB에는 쓰지 않는다. GONE을 받은 쪽이 지급 건을 닫는 쓰기를 자기 트랜잭션에 넣는다(조건: 보내는 중이고 읽은 updated_at 그대로).
import type { PayoutWrite, PortonePlatformTransport } from '../domain/ports.js';
import type { PayoutRecord } from '../domain/settlement.js';

/** 마지막으로 보낸 뒤 이만큼 지나야 조회한다(호출 한도 10초를 넘겨 늦게 닿는 요청을 기다린다, 10분 [가정]) */
export const PORTONE_UNKNOWN_FOR_MS = 10 * 60_000;

export interface PortoneTransferClosingDeps {
  readonly portone: Pick<PortonePlatformTransport, 'getManualTransfer' | 'cancelManualTransfer'>;
  /** 조회나 취소가 실패했다(부르는 쪽이 종류만 로그로 남긴다) */
  readonly onFailed?: (e: unknown) => void;
}

/** 아직 요청이 닿을 수 있어 조회해도 답을 믿을 수 없는 때 */
export const mayStillArrive = (intent: Pick<PayoutRecord, 'updatedAt'>, nowMs: number): boolean => nowMs - intent.updatedAt.getTime() < PORTONE_UNKNOWN_FOR_MS;

/**
 * 정산건이 없거나 취소된 것을 확인하면 GONE, 확인하지 못했으면 UNKNOWN이다.
 * intents는 그 정산서의 보내는 중인 지급 건이다(없으면 옛 서버가 흔적 없이 남겼을 수 있어 바로 조회한다)
 */
export async function closePortoneTransfer(d: PortoneTransferClosingDeps, input: { statementId: string; intents: readonly PayoutRecord[] }, nowMs: number): Promise<'GONE' | 'UNKNOWN'> {
  if (input.intents.some((p) => mayStillArrive(p, nowMs))) return 'UNKNOWN';
  try {
    const transfer = await d.portone.getManualTransfer(input.statementId);
    if (transfer !== null && transfer.status !== 'CANCELLED') await d.portone.cancelManualTransfer(input.statementId);
    return 'GONE';
  } catch (e) {
    d.onFailed?.(e);
    return 'UNKNOWN';
  }
}

/** 닫은 지급 건의 조건부 쓰기. 그 사이 다시 보내기가 잡았으면(updated_at이 바뀜) 쓰기 전체가 진다 */
export const closedPayoutUpdates = (intents: readonly PayoutRecord[], at: Date): NonNullable<PayoutWrite['payoutUpdates']> =>
  intents.map((p) => ({ payoutId: p.payoutId, from: ['REQUESTED'], expect: { unsent: true, updatedAt: p.updatedAt }, set: { status: 'CANCELED', updatedAt: at } }));
