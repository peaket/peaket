// SCR-027 정산서마다의 설명과 할 일(d5 §6.10, ADR-0673): 이의 결과, 지급이 멈춘 까닭과 할 일, 상계의 까닭, 계산에서 뺀 결제.
import { type EventStatementRaw, type HoldReason, type OffsetCause, wonText } from './settle-live.ts';

export interface SettleNote {
  text: string;
  /** 정산 계좌 화면에서 풀 수 있다 */
  opensPayoutAccount?: true;
}

const HOLD_NOTE: Readonly<Record<HoldReason, SettleNote>> = {
  KYC: { text: '결제사가 고객확인을 요청해 지급을 멈췄습니다. 판매자 등록 이메일로 온 신청서를 내 주세요. 승인되면 다음 지급 묶음으로 지급합니다.' },
  ACCOUNT_CHANGE: { text: '정산 계좌를 바꿔 3영업일 동안 지급을 멈췄습니다. 기간이 지나면 저절로 지급합니다.' },
  BALANCE: { text: '결제사에 정산할 돈이 아직 들어오지 않아 지급을 미뤘습니다. 들어오면 저절로 지급합니다.' },
  ACCOUNT_MISMATCH: { text: '결제사에 등록된 계좌가 정산 계좌와 달라 지급을 멈췄습니다. 정산 계좌를 다시 저장해 주세요.', opensPayoutAccount: true },
  SALE_SUSPENDED: { text: '판매가 중지된 공연이라 지급을 멈췄습니다. 판매가 다시 열리면 지급합니다.' },
  RECALCULATION: { text: '회차 취소나 연기에 따른 환급을 넣어 다시 계산하고 있습니다. 끝나면 새 정산서를 알립니다.' },
};

const OFFSET_CAUSE: Readonly<Record<OffsetCause, string>> = {
  REFUND_AFTER_PAYOUT: '정산 뒤 환급',
  CHARGEBACK: '카드 이의제기',
  COMPENSATION_ADVANCE: '먼저 보낸 배상금',
  NEGATIVE_STATEMENT: '앞 정산서의 모자란 금액',
};

function disputeNote({ status, lastDispute }: EventStatementRaw): SettleNote[] {
  // 다시 알린 정산서만 이의 기간이 있다. 그 뒤에는 결과만 남긴다
  const again = status === 'NOTIFIED' ? ' 이의 기간은 1영업일입니다.' : '';
  if (lastDispute?.result === 'ADJUSTED') return [{ text: `이의를 반영해 조정한 정산서를 다시 알렸습니다.${again}` }];
  if (lastDispute?.result === 'DISMISSED') return [{ text: `이의를 받아들이지 않았습니다${lastDispute.resolutionNote ? `: ${lastDispute.resolutionNote}` : '.'}${again}` }];
  return [];
}

export function settleNotesOf(s: EventStatementRaw): SettleNote[] {
  const notes = disputeNote(s);
  if (s.status === 'HELD' && s.holdReason) notes.push(HOLD_NOTE[s.holdReason]);
  if (s.status === 'FAILED') notes.push({ text: '결제사가 지급하지 못했습니다. 정산 계좌가 맞는지 확인해 주세요. PEAKET도 확인하고 있습니다.', opensPayoutAccount: true });
  if (s.offsets && s.offsets.length > 0) {
    notes.push({ text: `미수금 상계: ${s.offsets.map((o) => `${OFFSET_CAUSE[o.cause]} ${o.count}건 ${wonText(o.amount)}`).join(', ')}` });
  }
  const excluded = s.excludedPayments?.length ?? 0;
  if (excluded > 0) notes.push({ text: `결제 ${excluded}건은 결제사 기록과 맞지 않아 확인하는 중이라 이번 계산에서 뺐습니다. 확인이 끝나면 조정으로 더합니다.` });
  return notes;
}
