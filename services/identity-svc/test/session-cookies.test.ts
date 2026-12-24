// 팬·스태프 세션 쿠키의 이름과 속성(CLEANUP-ops 2026-12-24). 문의 화면처럼 스스로 쿠키를 만들지 않는 기능의 행도 이 시험이 증거다.
// 정본: docs/features/identity.md §3 '쿠키 이름과 속성', docs/security/asvs/auth.md V3, docs/security/asvs/support.md V3(auth.md 판정을 따른다).
import { describe, expect, test } from 'vitest';
import { clearSessionCookies, clearStaffSessionCookies, sessionCookies, staffSessionCookies } from '../src/modules/session/inbound/session-cookies.js';

const NOW = Date.parse('2026-12-24T00:00:00.000Z');
const S = { accessToken: 'at', refreshToken: 'rt', refreshTokenExpiresAt: NOW + 60_000 };

describe('세션 쿠키', () => {
  test('COOKIE ① [ASVS v5.0.0-3.3.1] [ASVS v5.0.0-3.3.2] [ASVS v5.0.0-3.3.4] 만들 때도 지울 때도 모두 Secure·HttpOnly·SameSite=Strict이고 이름이 __Secure-로 시작한다', () => {
    const all = [...sessionCookies(S, NOW, 'peaket.example'), ...clearSessionCookies('peaket.example'), ...staffSessionCookies(S, NOW), ...clearStaffSessionCookies()];
    expect(all).toHaveLength(8);
    for (const c of all) {
      expect(c).toMatch(/^__Secure-peaket_\w+=/);
      const attrs = c.split('; ').slice(1);
      expect(attrs, c).toEqual(expect.arrayContaining(['HttpOnly', 'Secure', 'SameSite=Strict']));
    }
  });

  test('COOKIE ② [ASVS v5.0.0-3.3.3] 여러 호스트가 함께 쓰는 팬 쿠키만 Domain이 있고, 스태프 쿠키는 그 호스트에만 실린다', () => {
    for (const c of sessionCookies(S, NOW, 'peaket.example')) expect(c).toContain('; Domain=peaket.example');
    for (const c of [...staffSessionCookies(S, NOW), ...clearStaffSessionCookies()]) expect(c).not.toMatch(/Domain=/i);
  });
});
