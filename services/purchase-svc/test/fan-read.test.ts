// F-06-5 purchase 팬 주문 읽기의 가림·커서 검사. 실제 개인정보가 아닌 가짜 값만 쓴다.
import { describe, expect, test } from 'vitest';
import { decodeCursor, encodeCursor, maskName, maskPhone } from '../src/modules/fan-read/index.js';

const ORDER = '0194f065-0000-7000-8000-0000000000a1';

describe('F-06-5 purchase 팬 주문 읽기', () => {
  test('예매자 이름·전화번호 가림은 ops-svc fan-lookup과 같은 규칙이다', () => {
    expect(maskName('김테스트')).toBe('김**트');
    expect(maskName('가온')).toBe('가*');
    expect(maskName(null)).toBeNull();
    expect(maskPhone('+821000005678')).toBe('****5678');
    expect(maskPhone('')).toBeNull();
  });

  test('커서는 createdAtMs|orderId이고, 모양이 틀리면 undefined다', () => {
    const cursor = encodeCursor(Date.parse('2026-12-01T10:00:00.000Z'), ORDER);
    expect(cursor).toBe(`${Date.parse('2026-12-01T10:00:00.000Z')}|${ORDER}`);
    expect(decodeCursor(cursor)).toEqual({ createdAtMs: Date.parse('2026-12-01T10:00:00.000Z'), orderId: ORDER });
    expect(decodeCursor(undefined)).toBeNull();
    expect(decodeCursor('nope')).toBeUndefined();
    expect(decodeCursor('1|not-a-uuid')).toBeUndefined();
  });
});
