import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { canEnterQueue, demoPhoneOf, demoVerificationResult } from './demo-verify.mjs';

test('ADR-0631 데모 본인확인 결과는 비밀로 서명되고 사람마다 같은 합성 번호를 담는다', () => {
  const secret = Buffer.alloc(32, 7);
  const { providerResult: r } = demoVerificationResult({ verificationId: 'v-1', person: 'demo-jimin', idvSecret: secret.toString('base64'), nowMs: 1 });
  assert.equal(r.mac, createHmac('sha256', secret).update(`peaket-test-idv-result:v1:${r.result}`).digest('base64url'));
  const value = JSON.parse(Buffer.from(r.result, 'base64url').toString('utf8'));
  assert.deepEqual(value, { v: 1, tx: 'v-1', outcome: 'VERIFIED', person: 'demo-jimin', birth: '2000-01-01', phone: demoPhoneOf('demo-jimin'), iat: 1 });
  assert.match(value.phone, /^0100000[0-9]{4}$/);
});

test('ADR-0631 유효기간이 끝난 표시가 있으면 다시 본인확인한다', () => {
  assert.equal(canEnterQueue('ticket:buy'), true);
  assert.equal(canEnterQueue('ticket:buy idv:expired'), false);
  assert.equal(canEnterQueue(undefined), false);
});
