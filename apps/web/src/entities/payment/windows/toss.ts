// 토스페이먼츠 V2 결제창(docs/frontend.md §5.3, ADR-0253). 결제 화면에서만 동적 import된다.
// SDK V2는 키 종류에 따라 초기화 방법이 다르다:
// - 주문서형·결제창형 위젯 키(test_gck_·live_gck_): widgets()로 결제수단·약관 위젯을 그린 뒤 widgets.requestPayment를 부른다.
// - API 개별 연동 키(test_ck_·live_ck_): payment({ customerKey }).requestPayment({ method, amount: { value, currency: 'KRW' }, ... })로 결제창을 연다.
//   레거시 결제창(구버전)의 V2 통합 서명이다. V1 서명 requestPayment('CARD', {...})를 쓰지 않는다.
// 금액은 항상 서버가 준 checkout.amount를 쓰고, 복귀 뒤 서버가 저장된 주문 금액과 대조한다(토스 문서 §2.2).
import { loadTossPayments } from '@tosspayments/tosspayments-sdk';
import { tossKeyMode } from '../../../shared/lib/toss-key';
import { PaymentWindowError, tossMethodAllowed, type PaymentWindow, type WindowAttempt, type WindowPayMethod, type WindowTossCheckout } from './index';

export interface TossWidgets {
  setAmount(a: { currency: 'KRW'; value: number }): Promise<void>;
  renderPaymentMethods(p: { selector: string; variantKey: string }): Promise<{ getSelectedPaymentMethod(): Promise<{ method: string }> }>;
  renderAgreement(p: { selector: string; variantKey: string }): Promise<unknown>;
  requestPayment(p: { orderId: string; orderName: string; successUrl: string; failUrl: string }): Promise<unknown>;
}

export interface TossPayment {
  requestPayment(p: Record<string, unknown>): Promise<unknown>;
}

export interface TossSdk {
  widgets?(p: { customerKey: string }): TossWidgets;
  payment?(p: { customerKey: string }): TossPayment;
}

/** 화면의 결제 수단을 토스 결제창 V2 메서드로 옮긴다. 간편결제는 카드/간편결제 통합 결제창(CARD)에서 고른다 */
const TOSS_WINDOW_METHOD: Readonly<Record<WindowPayMethod, 'CARD' | 'TRANSFER' | 'VIRTUAL_ACCOUNT' | 'MOBILE_PHONE'>> = {
  CARD: 'CARD',
  EASY_PAY: 'CARD',
  TRANSFER: 'TRANSFER',
  VIRTUAL_ACCOUNT: 'VIRTUAL_ACCOUNT',
  MOBILE: 'MOBILE_PHONE',
};

const CANCELLED_CODES: ReadonlySet<string> = new Set(['USER_CANCEL', 'PAY_PROCESS_CANCELED', 'PAY_PROCESS_ABORTED']);

/** 시험에서 SDK를 바꿔 끼운다 */
export function tossWindow(a: WindowAttempt, load: (clientKey: string) => Promise<TossSdk> = (k) => loadTossPayments(k) as unknown as Promise<TossSdk>): PaymentWindow {
  const c = a.checkout as WindowTossCheckout;
  const mode = tossKeyMode(c.clientKey);
  let widgets: TossWidgets | undefined;
  let methods: { getSelectedPaymentMethod(): Promise<{ method: string }> } | undefined;
  let payment: TossPayment | undefined;
  return {
    async mount(container) {
      try {
        const sdk = await load(c.clientKey);
        if (mode === 'widget') {
          if (!sdk.widgets) throw new Error('widgets unavailable');
          widgets = sdk.widgets({ customerKey: c.customerKey });
          await widgets.setAmount({ currency: 'KRW', value: c.amount });
          [methods] = await Promise.all([
            widgets.renderPaymentMethods({ selector: container.methods, variantKey: 'DEFAULT' }),
            widgets.renderAgreement({ selector: container.agreement, variantKey: 'AGREEMENT' }),
          ]);
        } else {
          if (!sdk.payment) throw new Error('payment unavailable');
          payment = sdk.payment({ customerKey: c.customerKey });
        }
      } catch {
        throw new PaymentWindowError('failed');
      }
    },
    async pay(o = {}) {
      if (mode === 'widget') {
        if (!widgets || !methods) throw new PaymentWindowError('not-opened');
        let picked: { method: string };
        try {
          picked = await methods.getSelectedPaymentMethod();
        } catch {
          throw new PaymentWindowError('not-opened');
        }
        // 서버가 막은 수단(가상계좌 등)을 위젯에서 골랐으면 결제를 시작하지 않는다(BUILD_ORDER PRF-190)
        if (!tossMethodAllowed(picked.method, a.allowedPayMethods)) throw new PaymentWindowError('method-not-allowed');
        try {
          await widgets.requestPayment({ orderId: c.orderId, orderName: c.orderName, successUrl: c.successUrl, failUrl: c.failUrl });
        } catch (e) {
          throw new PaymentWindowError(CANCELLED_CODES.has(String((e as { code?: unknown }).code ?? '')) ? 'cancelled' : 'failed');
        }
        return;
      }
      if (!payment) throw new PaymentWindowError('not-opened');
      const picked = o.payMethod ?? a.allowedPayMethods?.[0];
      if (!picked || !a.allowedPayMethods?.includes(picked)) throw new PaymentWindowError('method-not-allowed');
      const method = TOSS_WINDOW_METHOD[picked];
      try {
        await payment.requestPayment({
          method,
          amount: { currency: 'KRW', value: c.amount },
          orderId: c.orderId,
          orderName: c.orderName,
          successUrl: c.successUrl,
          failUrl: c.failUrl,
        });
      } catch (e) {
        throw new PaymentWindowError(CANCELLED_CODES.has(String((e as { code?: unknown }).code ?? '')) ? 'cancelled' : 'failed');
      }
    },
  };
}
