import { createHash } from 'node:crypto';

/** 부른 계정과 멱등 키에서 정한 승인 업무 ID(UUID 판 8). 같은 작업·계정·키는 늘 같은 ID라 두 번 만들어지지 않는다 */
export function keyedApprovalId(operation: string, accountId: string, idempotencyKey: string): string {
  const b = createHash('sha256').update(`${operation}:${accountId}:${idempotencyKey}`, 'utf8').digest().subarray(0, 16);
  b[6] = (b[6]! & 0x0f) | 0x80;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
