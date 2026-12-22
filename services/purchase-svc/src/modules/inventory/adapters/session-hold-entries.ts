// 구매 세션의 홀드 좌석 목록 s:{event:E}:holds:{jti}의 답을 항목으로 바꾼다(BUILD_ORDER HOT-070, ADR-0512). 망가진 칸은 건너뛴다(그 홀드는 만료로 풀린다).
import { parseHeldSeatIds } from '../domain/hold.js';
import type { SessionHoldEntry } from '../domain/hold-lifecycle.js';

const text = (v: unknown): string => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v));

/** 닫기 Lua의 평평한 답(holdId, 좌석 글, holdId, 좌석 글, …) */
export function sessionHoldEntries(raw: readonly unknown[]): SessionHoldEntry[] {
  const out: SessionHoldEntry[] = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const seatIds = parseHeldSeatIds(text(raw[i + 1]));
    if (seatIds) out.push({ holdId: text(raw[i]), seatIds });
  }
  return out;
}

/** 목록 키의 HGETALL 답(클라이언트에 따라 평평한 배열·Map·객체)에서 h:{holdId} 칸만 */
export function sessionHoldEntriesOfHash(r: unknown): SessionHoldEntry[] {
  const flat: unknown[] = [];
  if (Array.isArray(r)) flat.push(...r);
  else if (r instanceof Map) for (const [k, v] of r) flat.push(k, v);
  else if (r && typeof r === 'object') for (const [k, v] of Object.entries(r)) flat.push(k, v);
  const held: unknown[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const name = text(flat[i]);
    if (name.startsWith('h:')) held.push(name.slice(2), flat[i + 1]);
  }
  return sessionHoldEntries(held);
}
