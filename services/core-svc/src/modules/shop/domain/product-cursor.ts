// 상품 목록 커서(guidelines §3). 파트너 목록과 팬 목록이 같은 (수정 시각, ID) 차례를 쓴다.
// 불투명한 base64url 글자라 화면은 이전 응답의 nextCursor를 그대로 돌려보낸다. 모양이 틀린 커서는 처음부터 읽는다.
export interface ProductCursor {
  at: number;
  id: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encodeProductCursor(p: { updatedAt: Date; productId: string }): string {
  return Buffer.from(`${p.updatedAt.getTime()}:${p.productId}`).toString('base64url');
}

export function decodeProductCursor(cursor: string): ProductCursor | undefined {
  try {
    const [at, id] = Buffer.from(cursor, 'base64url').toString('utf8').split(':');
    const n = Number(at);
    // Date가 받는 범위(±8.64e15ms) 밖이거나 ID가 UUID가 아니면 저장소에 넘기지 않는다. 조작된 커서가 500을 만들지 않게 한다
    if (!Number.isSafeInteger(n) || n < 0 || Number.isNaN(new Date(n).getTime()) || !id || !UUID.test(id)) return undefined;
    return { at: n, id };
  } catch {
    return undefined;
  }
}
