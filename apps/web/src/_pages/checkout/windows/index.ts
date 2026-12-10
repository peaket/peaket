// 티켓 결제 화면의 결제창 입구. 실제 구현은 굿즈 결제와 함께 쓰는 공통 결제창(entities/payment/windows)으로 옮겼다.
// 이 파일은 기존 티켓 화면의 import 경로(../windows)를 그대로 두기 위한 얇은 다시 내보내기다.
export { PaymentWindowError, loadPaymentWindow, type PaymentWindow, type PaymentWindowFailure } from '../../../entities/payment/browser.ts';
