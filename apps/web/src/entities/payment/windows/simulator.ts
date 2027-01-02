// 데모 SIMULATOR 결제창(운영 묶음에 들지 않는다, FE-T21, ADR-0253). 시뮬레이터 비밀 키는 브라우저에 없고 데모 전용 서버 경로가 인증을 대신 부른다.
import type { WindowAttempt, WindowPayMethod, WindowTossCheckout } from './index';
import { PaymentWindowError, type PaymentWindow } from './index';

const ROUTE = '/demo/pg-simulator/authenticate';

/**
 * 시뮬레이터에는 결제사 SDK 스크립트가 없어 mount가 할 일이 없다. pay가 서버 경로로 시험 인증을 받고, 받은 paymentKey를 붙여 복귀 주소로 보낸다.
 * nav·f를 받는 까닭은 시험이 페이지 이동과 네트워크를 가짜로 바꾸기 위해서다.
 */
export function simulatorWindow(a: WindowAttempt, nav: (url: string) => void = (u) => window.location.assign(u), f: typeof fetch = fetch): PaymentWindow {
  const c = a.checkout as WindowTossCheckout;
  return {
    async mount() {},
    async pay({ payMethod }: { payMethod?: WindowPayMethod } = {}) {
      let paymentKey: unknown;
      try {
        const r = await f(ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ orderId: c.orderId, amount: c.amount, orderName: c.orderName, ...(payMethod ? { payMethod } : {}) }) });
        if (!r.ok) throw new Error(String(r.status));
        paymentKey = ((await r.json()) as { paymentKey?: unknown }).paymentKey;
      } catch {
        throw new PaymentWindowError('not-opened');
      }
      if (typeof paymentKey !== 'string' || paymentKey === '') throw new PaymentWindowError('not-opened');
      const back = new URL(c.successUrl);
      back.searchParams.set('paymentKey', paymentKey);
      back.searchParams.set('amount', String(c.amount));
      back.searchParams.set('orderId', c.orderId);
      nav(back.toString());
    },
  };
}
