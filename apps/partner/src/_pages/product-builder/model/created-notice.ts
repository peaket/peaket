// 상품을 만든 화면이 고치기 화면에 '저장했다'는 말을 한 번 넘긴다. 주소에 싣지 않아 새로 열거나 돌아왔을 때 되풀이되지 않는다.
import type { ProductStatus } from '@/shared/api/partner-live';

let created: { productId: string; status: ProductStatus } | null = null;

export function leaveCreated(productId: string, status: ProductStatus): void {
  created = { productId, status };
}

/** 방금 만든 그 상품이면 저장된 상태를, 아니면 null을 준다. 그린 뒤에는 forgetCreated로 지운다 */
export function readCreated(productId: string): ProductStatus | null {
  return created?.productId === productId ? created.status : null;
}

export function forgetCreated(): void {
  created = null;
}
