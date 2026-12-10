// SCR-015 굿즈 결제창 복귀·결과(/shop/checkout/return). 결제사가 보낸 값을 접수하고 결제 상태를 폴링해 결과를 보인다.
// 서버(payment-svc)가 정하는 복귀 주소와 같은 경로다(merchCheckoutReturnUrls: {출처}/shop/checkout/return?order=…&pg=…).
import { ShopCheckoutReturnLive } from './ShopCheckoutReturnLive';

export function ShopCheckoutReturnPage() {
  return <ShopCheckoutReturnLive />;
}
