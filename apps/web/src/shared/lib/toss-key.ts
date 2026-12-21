// 토스페이먼츠 클라이언트 키 종류 판별(토스페이먼츠 V2 SDK 문서).
// 주문서형·결제창형 위젯은 test_gck_·live_gck_(짝: test_gsk_·live_gsk_)이고,
// API 개별 연동 키는 test_ck_·live_ck_(짝: test_sk_·live_sk_)라 결제창(payment().requestPayment)으로 연다.
export type TossKeyMode = 'widget' | 'payment-window';

export function tossKeyMode(clientKey: string): TossKeyMode {
  return /^(?:test|live)_gck_/.test(clientKey) ? 'widget' : 'payment-window';
}

export function isTossWidgetKey(clientKey: string): boolean {
  return /^(?:test|live)_gck_/.test(clientKey);
}
