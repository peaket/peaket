// 결제 버튼의 이유 있는 비활성 문구(SCR-011, d2 §3.6·d5 §5.11).
// 예매자 필수 입력이나 필수 동의가 맞지 않거나 판매·결제가 멈춘 상태면 누를 수 없고, 그 이유를 버튼에 붙인다.
import type { PayMode } from './view.ts';

export interface PayBlockReason {
  text: string;
  tone?: 'danger';
  role?: 'status' | 'alert';
}

export interface PayBlockInput {
  /** 필수 동의 두 개를 모두 체크했는가 */
  consentOk: boolean;
  /** 예매자 입력 오류 첫 줄(없으면 null). 동의보다 먼저 알린다 */
  formReason: string | null;
  /** 결제수단을 고르지 않았을 때의 이유(없으면 null). 입력 오류 다음, 필수 동의 전에 알린다 */
  methodReason?: string | null;
}

export function payBlockReason(mode: PayMode, input: PayBlockInput): PayBlockReason | null {
  switch (mode) {
    case 'consent':
      if (input.formReason) return { text: input.formReason };
      if (input.methodReason) return { text: input.methodReason };
      return input.consentOk ? null : { text: '필수 동의가 필요합니다' };
    case 'sale-paused':
      return { text: '판매가 잠시 멈췄습니다. 고른 좌석은 홀드 시간 동안 유지됩니다', tone: 'danger' };
    case 'pay-paused':
      return { text: '결제가 잠시 멈췄습니다. 홀드 시간을 늘려 두었습니다', role: 'status' };
    case 'exceeded':
      return {
        text: '이 주문으로는 더 결제할 수 없습니다. 홀드 시간이 끝나면 좌석이 풀립니다. 요금은 청구되지 않았습니다',
        tone: 'danger',
        role: 'alert',
      };
    case 'expired':
      return { text: '홀드 시간이 끝났습니다' };
    case 'sale-ended':
      return { text: '판매 시간이 끝났습니다', tone: 'danger' };
    case 'ordered':
      return { text: '주문을 만들었습니다', role: 'status' };
    default:
      return null;
  }
}
