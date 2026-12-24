// 관제 콘솔 출처 설정(ADR-0544). 비면 닫힌 쪽이고, 틀린 값이면 시작하지 않는다.
import { describe, expect, test } from 'vitest';
import { consoleOriginFromEnv } from '../src/modules/investigations/index.js';

const read = (v?: string) => consoleOriginFromEnv(v === undefined ? {} : { PEAKET_OPS_CONSOLE_ORIGIN: v });

describe('PEAKET_OPS_CONSOLE_ORIGIN [ASVS v5.0.0-3.5.3]', () => {
  test('FX-T21 ⑧ 비면 콘솔 출처가 없고, https 출처와 이 PC의 http 출처는 그대로 받는다', () => {
    expect(read()).toBeUndefined();
    expect(read('  ')).toBeUndefined();
    expect(read('https://console.peaket.example')).toBe('https://console.peaket.example');
    expect(read('http://localhost:4280')).toBe('http://localhost:4280');
  });

  test.each(['*', 'null', 'console.peaket.example', 'https://console.peaket.example/', 'https://console.peaket.example/login', 'http://console.peaket.example', 'https://a.example,https://b.example'])(
    'FX-T21 ⑧ 출처 꼴이 아닌 %s이면 시작하지 않는다',
    (v) => {
      expect(() => read(v)).toThrow(/PEAKET_OPS_CONSOLE_ORIGIN/);
    },
  );
});
