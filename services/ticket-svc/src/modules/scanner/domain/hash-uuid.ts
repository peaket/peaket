import { createHash } from 'node:crypto';

/**
 * 글에서 정해지는 UUID(RFC 9562 판 8. SHA-256 앞 16바이트). 같은 글이면 늘 같은 값이라 다시 보내도 받는 쪽이 하나로 친다.
 * 해시를 그대로 잘라 붙이면 판과 변형이 맞지 않아 받는 쪽의 UUID 검사가 여덟에 일곱을 거절한다(tools/ci/hash-uuid.test.mjs)
 */
export function hashUuid(text: string): string {
  const b = createHash('sha256').update(text, 'utf8').digest().subarray(0, 16);
  b[6] = (b[6]! & 0x0f) | 0x80;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
