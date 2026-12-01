'use client';
// 결제창의 브라우저 공개 입구(entities/payment 조각의 browser.ts). 티켓·굿즈 결제 화면은 이 파일만 가져온다.
// 결제사 SDK는 loadPaymentWindow가 pg에 따라 동적으로 가져오므로 이 파일은 SDK를 첫 묶음에 싣지 않는다.
export {
  PaymentWindowError,
  loadPaymentWindow,
  tossMethodAllowed,
  type PaymentWindow,
  type PaymentWindowFailure,
  type WindowAttempt,
  type WindowPayMethod,
  type WindowPortoneCheckout,
  type WindowTossCheckout,
} from './windows';
