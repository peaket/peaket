'use client';
// 보낼 수 없는 상품 취소(품절·공급 곤란, 전자상거래법 제15조 제2항, openapi createPartnerMerchOrderCancellation, ADR-0674 결정 7).
import { cancelUnavailableItem, type MerchOrderItem } from '@/shared/api/partner-live';
import { isAnswerLost, isProblem } from '@/shared/api/problem';
import { useSending } from '@/shared/lib/use-sending';
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog';
import { itemText, lostText, refusalText } from '../../../model/shipping-live';
import type { Notice } from '../NoticeBanner';

export interface UnavailableDialogProps {
  item: MerchOrderItem;
  refresh: () => Promise<unknown>;
  say: (notice: Notice | null) => void;
  onClose: () => void;
}

const DONE: Notice = { kind: 'ok', text: '주문을 취소했습니다. 구매자에게 결제한 수단으로 돌려줍니다.' };

function refusal(e: unknown): string {
  if (isAnswerLost(e)) return lostText(e, '주문 취소');
  if (isProblem(e) && e.type === 'escrow-partial-not-allowed') return '결제대금예치로 산 주문은 상품을 나눠 취소할 수 없습니다. PEAKET 고객센터에 알려 주세요.';
  if (isProblem(e) && e.type === 'merch-cancel-not-allowed') return '그사이 보냈거나 구매자가 먼저 취소한 상품입니다. 목록을 다시 확인해 주세요.';
  return refusalText(e, '주문을 취소하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
}

export function UnavailableDialog({ item, refresh, say, onClose }: UnavailableDialogProps) {
  const { isSending, send } = useSending();

  async function confirm() {
    say(null);
    try {
      await cancelUnavailableItem(item.orderId, item.itemId);
      say(DONE);
    } catch (e) {
      say({ kind: 'error', text: refusal(e) });
    }
    onClose();
    void refresh();
  }

  return (
    <ConfirmDialog title="이 상품을 보낼 수 없습니까?" confirmLabel="취소하고 환급하기" isBusy={isSending} onConfirm={() => void send(confirm)} onCancel={onClose}>
      <p className="fw-b">{itemText(item)}</p>
      <p className="muted">주문 {item.orderNumber}</p>
      <p>확인하면 이 상품의 주문을 취소하고 구매자에게 전액 돌려줍니다. 주문의 마지막 상품이면 처음 배송비도 돌려줍니다. 되돌릴 수 없고, 한정 수량은 늘어나지 않습니다.</p>
    </ConfirmDialog>
  );
}
