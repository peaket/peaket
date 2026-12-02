// F-06-5 identity 팬 읽기의 가림·열람 칸 검사. 실제 개인정보가 아닌 가짜 값만 쓴다.
import { describe, expect, test } from 'vitest';
import { maskEmail, maskName, maskPhone, unmaskFieldsOf } from '../src/modules/fan-read/index.js';

describe('F-06-5 identity 팬 읽기', () => {
  test('이름·전화·이메일 가림은 ops-svc fan-lookup과 같은 규칙이다', () => {
    expect(maskName('김테스트')).toBe('김**트');
    expect(maskName('가')).toBe('*');
    expect(maskName('가온')).toBe('가*');
    expect(maskName(null)).toBeNull();
    expect(maskPhone('+82 10-0000-5678')).toBe('****5678');
    expect(maskPhone('12')).toBe('****');
    expect(maskEmail('fan-looking@example.test')).toBe('f***@example.test');
    expect(maskEmail(null)).toBeNull();
  });

  test('열람 칸은 NAME·PHONE·EMAIL만, 중복·빈 값·모르는 값은 거절한다', () => {
    expect(unmaskFieldsOf(['NAME', 'PHONE'])).toEqual(['NAME', 'PHONE']);
    expect(unmaskFieldsOf(['EMAIL'])).toEqual(['EMAIL']);
    expect(unmaskFieldsOf([])).toBeUndefined();
    expect(unmaskFieldsOf(['NAME', 'NAME'])).toBeUndefined();
    expect(unmaskFieldsOf(['NAME', 'ADDRESS'])).toBeUndefined();
    expect(unmaskFieldsOf(['NAME', 'PHONE', 'EMAIL', 'NAME'])).toBeUndefined();
  });
});
