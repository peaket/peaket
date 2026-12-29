// 명령 4의 IP 대역·통신망 번호 칸 검사(SCR-030). 규칙은 ops-svc block-ranges.ts와 같다.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
const { asnProblems, cidrProblems } = await import('./block-list.ts');
const { commandBodyOf } = await import('./command-form.ts');

test('SCR-030 ⑭ 맞는 대역은 IPv4·IPv6 모두 받고, 쉼표·줄바꿈으로 나눈다', () => {
  for (const ok of ['', '203.0.113.0/24', '203.0.113.7/32', '10.0.0.0/8, 198.51.100.0/24\n192.0.2.128/25', '2001:db8::/32', '2001:db8::1/128']) assert.deepEqual(cidrProblems(ok), [], ok);
});

test('SCR-030 ⑭-2 틀린 대역은 무엇을 어떻게 고칠지 알린다', () => {
  for (const [text, expected] of [
    ['abc', /IP 대역이 아닙니다/],
    ['256.0.0.0/24', /IP 대역이 아닙니다/],
    ['010.0.0.0/8', /IP 대역이 아닙니다/],
    ['1.2.3.0/24/8', /IP 대역이 아닙니다/],
    ['2001:db8:::/32', /IP 대역이 아닙니다/],
    ['203.0.113.7', /203\.0\.113\.7\/32로 적어/],
    ['2001:db8::1', /2001:db8::1\/128로 적어/],
    ['203.0.113.0/33', /1~32이어야/],
    ['203.0.113.0/0', /1~32이어야/],
    ['203.0.113.0/', /1~32이어야/],
    ['2001:db8::/129', /1~128이어야/],
    ['203.0.113.7/24', /203\.0\.113\.0\/24로 적어/],
    ['2001:db8::1/32', /2001:db8::\/32로 적어/],
    ['203.0.113.0/24, 203.0.113.0/24', /두 번 적었습니다/],
    ['2001:DB8::/32 2001:db8:0::/32', /두 번 적었습니다/],
  ]) {
    assert.equal(cidrProblems(text).length, 1, text);
    assert.match(cidrProblems(text)[0], expected);
  }
  assert.equal(cidrProblems('abc, 203.0.113.0/24, 1.2.3').length, 2, '틀린 것만 모두 알린다');
});

test('SCR-030 ⑭-3 통신망 번호는 AS를 붙여도 받고, 숫자가 아니거나 범위 밖이거나 겹치면 알린다', () => {
  for (const ok of ['', '64500', 'AS64500, as64501', '4294967295']) assert.deepEqual(asnProblems(ok), [], ok);
  for (const [text, expected] of [
    ['abc', /통신망 번호가 아닙니다/],
    ['1e3', /통신망 번호가 아닙니다/],
    ['-1', /통신망 번호가 아닙니다/],
    ['0', /쓸 수 없는 번호/],
    ['4294967296', /쓸 수 없는 번호/],
    ['64500 AS64500', /두 번 적었습니다/],
  ]) assert.match(asnProblems(text)[0], expected, text);
});

test('SCR-030 ⑭-4 형식이 틀리면 보내지 않는다', () => {
  const body = (over) => commandBodyOf({ kind: 'BLOCK_ASN_IP', cidrsText: '', asnsText: '', expiresAt: '2026-11-24T11:00:00.000Z', reason: '사유', ...over });
  assert.equal(body({ cidrsText: '203.0.113.7/24' }), null);
  assert.equal(body({ cidrsText: '203.0.113.0/24', asnsText: '1e3' }), null);
  assert.ok(body({ cidrsText: '203.0.113.0/24' }));
});
