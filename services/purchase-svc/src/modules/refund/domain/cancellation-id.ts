// 취소 ID를 정해진 글에서 만든다. 같은 글이면 늘 같은 값이라, 다시 불러도 결제사 멱등키(cancel-{취소 ID})가 같아 두 번 환급하지 않는다.
import { createHash } from 'node:crypto';

/** SHA-256 앞 16바이트를 UUID 버전 8(RFC 9562 사용자 정의) 모양으로 바꾼다 */
export function fixedCancellationId(name: string): string {
  const b = Buffer.from(createHash('sha256').update(name).digest().subarray(0, 16));
  b[6] = (b[6]! & 0x0f) | 0x80;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = b.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
