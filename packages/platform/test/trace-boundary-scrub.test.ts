// 추적 글자 속 주소의 쿼리 지우기(docs/observability.md §7 '서버 span', BAT-055 RV-30)
import { expect, test } from 'vitest';
import { scrubUrls } from '../src/trace-boundary.js';

test('V-T31 ② RV-30 =·:·쉼표 바로 뒤에 붙은 경로의 쿼리도 지운다', () => {
  expect(scrubUrls('next=/login/callback?code=secret')).toBe('next=/login/callback');
  expect(scrubUrls('redirect:/my?token=secret')).toBe('redirect:/my');
  expect(scrubUrls('a,/b?c=secret d')).toBe('a,/b d');
  expect(scrubUrls('GET /v1/events/1#frag')).toBe('GET /v1/events/1');
  expect(scrubUrls('fetch GET https://api.example:8443/v1/me?x=secret')).toBe('fetch GET https://api.example:8443');
  expect(scrubUrls('쿼리가 없는 글 /a/b')).toBe('쿼리가 없는 글 /a/b');
});
