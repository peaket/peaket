// 바깥에 보이는 주소 설정의 시작 검사(FIX-public-origin-2026-12-25). 자리 표시 주소로 조용히 도는 것을 막는다.
import { describe, expect, test } from 'vitest';
import { isPlaceholderHost, publicAddressFromEnv, publicHostFromEnv, publicOriginFromEnv, scannerPwaOriginFromEnv } from '../src/index.js';

const N = 'PEAKET_PUBLIC_ORIGIN';
const of = (env: Record<string, string>, o?: { path?: boolean }) => publicAddressFromEnv(env, N, 'https://peaket.example/', o);

describe('N-T20 바깥 주소의 시작 검사', () => {
  test('N-T20 ⑤ staging·prod는 없거나, https가 아니거나, 자리 표시 도메인이면 이름을 밝히고 던진다', () => {
    for (const PEAKET_ENV of ['staging', 'prod', 'production']) {
      for (const bad of [undefined, '', '  ', 'http://www.peaket.site', 'https://peaket.example', 'https://www.peaket.example', 'https://example.com', 'https://a.example.org', 'https://web.test', 'https://localhost', 'https://10.0.0.1', 'https://web', 'peaket.site']) {
        expect(() => of({ PEAKET_ENV, ...(bad === undefined ? {} : { [N]: bad }) }), `${PEAKET_ENV} ${bad}`).toThrow(N);
      }
      expect(of({ PEAKET_ENV, [N]: ' https://www.peaket.site/ ' })).toBe('https://www.peaket.site');
    }
  });

  test('N-T20 ⑤ local·ci·demo와 시험은 없으면 기본값이고 자리 표시 도메인과 http를 받는다', () => {
    const envs: Record<string, string>[] = [{}, { PEAKET_ENV: 'local' }, { PEAKET_ENV: 'ci' }, { PEAKET_ENV: 'demo', NODE_ENV: 'production' }];
    for (const env of envs) {
      expect(of(env)).toBe('https://peaket.example');
      expect(of({ ...env, [N]: 'http://localhost:3000' })).toBe('http://localhost:3000');
    }
    // 환경 이름 없이 운영 이미지로 뜨면 진짜 주소를 요구한다
    expect(() => of({ NODE_ENV: 'production' })).toThrow(N);
  });

  test('N-T20 ⑤ 어느 환경에서도 쿼리·조각·사용자 정보를 받지 않고, 경로는 허락한 값만 받는다', () => {
    for (const bad of ['https://a.peaket.site/?x=1', 'https://a.peaket.site/#x', 'https://u:p@a.peaket.site', 'ftp://a.peaket.site', 'https://a.peaket.site/path']) expect(() => of({ PEAKET_ENV: 'local', [N]: bad }), bad).toThrow(N);
    expect(of({ PEAKET_ENV: 'prod', [N]: 'https://a.peaket.site/staff/approve' }, { path: true })).toBe('https://a.peaket.site/staff/approve');
  });

  test('N-T20 ⑤ 자리 표시 도메인을 가린다: 비슷하지만 진짜인 이름은 통과한다', () => {
    expect(['peaket.example', 'EXAMPLE.com', 'x.invalid', 'app.localhost', '[::1]', ''].map(isPlaceholderHost)).toEqual(Array(6).fill(true));
    expect(['example.kr', 'myexample.com', 'peaket.site', 'test.peaket.site'].map(isPlaceholderHost)).toEqual(Array(4).fill(false));
  });

  test('N-T20 ⑤ 사람 확인 호스트, 스캐너 출처, 기기 증명 출처도 같은 규칙이다', () => {
    expect(() => publicHostFromEnv({ PEAKET_ENV: 'prod' }, 'HOST_X', 'www.peaket.example')).toThrow('HOST_X');
    expect(() => publicHostFromEnv({ PEAKET_ENV: 'prod', HOST_X: 'www.peaket.example' }, 'HOST_X', '')).toThrow('HOST_X');
    expect(publicHostFromEnv({ PEAKET_ENV: 'ci' }, 'HOST_X', 'www.peaket.example')).toBe('www.peaket.example');
    expect(() => scannerPwaOriginFromEnv({ PEAKET_ENV: 'prod' })).toThrow('PEAKET_SCANNER_PWA_ORIGIN');
    expect(scannerPwaOriginFromEnv({ PEAKET_ENV: 'ci' })).toBe('https://scanner.peaket.example');
    // 없으면 요청 머리(Forwarded·Host)를 믿게 되므로 운영에서는 던진다
    expect(() => publicOriginFromEnv({ PEAKET_ENV: 'prod' })).toThrow(N);
    expect(publicOriginFromEnv({ PEAKET_ENV: 'ci' })).toBeUndefined();
  });
});
