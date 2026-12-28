// 로컬 관리 화면을 시험용 패스키와 함께 여는 명령(LCH-150). 창을 실제로 여는 일은 사람이 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browserPath, originOf, virtualCredential } from './dev-browser.mjs';

test('LCH-150 dev-browser ① 파트너 계정은 파트너 화면, 나머지는 관제 화면을 연다. 둘 다 이 PC다', () => {
  assert.deepEqual(['stella-admin', 'stella-member', 'sujin'].map(originOf), ['http://localhost:3001', 'http://localhost:3001', 'http://localhost:3002']);
});

test('LCH-150 dev-browser ② 서명 횟수는 창을 새로 열 때마다 커지고, 패스키는 localhost에만 쓰인다', () => {
  const passkey = { credentialId: Buffer.from('id').toString('base64url'), userHandle: Buffer.from('user').toString('base64url'), privateKey: 'pk', rpId: 'partner.peaket.example' };
  const first = virtualCredential(passkey, 1_000_000);
  assert.equal(first.rpId, 'localhost');
  assert.equal(Buffer.from(first.userHandle, 'base64').toString(), 'user');
  assert.ok(virtualCredential(passkey, 1_060_000).signCount > first.signCount);
  assert.ok(virtualCredential(passkey, Date.now()).signCount < 2 ** 32);
});

test('LCH-150 dev-browser ③ 크롬을 먼저 찾고 없으면 엣지, 둘 다 없으면 없다고 한다', () => {
  const env = { ProgramFiles: 'P', 'ProgramFiles(x86)': 'X' };
  assert.match(browserPath(env, () => true), /chrome\.exe$/);
  assert.match(browserPath(env, (p) => p.includes('msedge')), /msedge\.exe$/);
  assert.equal(browserPath(env, () => false), undefined);
});
