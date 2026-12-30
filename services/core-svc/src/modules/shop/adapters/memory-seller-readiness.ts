// 판매자 준비의 메모리 대역(단위 시험·개발). 없는 것을 정하지 않은 파트너는 모두 갖춘 것으로 본다.
import type { SellerMissing, SellerReadiness } from '../domain/ports.js';

export class MemorySellerReadiness implements SellerReadiness {
  readonly missing = new Map<string, readonly SellerMissing[]>();

  async prepareToSell(promoterId: string): Promise<readonly SellerMissing[]> {
    return this.missing.get(promoterId) ?? [];
  }
}
