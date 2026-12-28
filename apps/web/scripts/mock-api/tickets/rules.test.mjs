// 입장용 휴대폰 등록 규칙(offline-gate §2 '같은 키 다시 등록', ADR-0363 결정 2). 경로·상태 바꾸기는 ../../mock-api.test.mjs의 GAT-010이 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createDeviceKeys } from './rules.ts';

const publicKey = () => generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'jwk' });
const refusal = (reason) => ({ name: 'Error', reason });
const registration = (over = {}) => ({ ticketId: 't-1', publicKey: publicKey(), reason: 'ISSUE', reauthenticated: false, ...over });

test('GAT-010 다시 로그인하면 다른 키로 한 번 바꿀 수 있고, 24시간 안의 두 번째 교체는 거절한다', () => {
  const keys = createDeviceKeys();
  const first = keys.register(registration());
  const second = keys.register(registration({ reauthenticated: true }));
  assert.equal(Buffer.from(second, 'base64url').length, 8);
  assert.notEqual(second, first);
  assert.throws(() => keys.register(registration({ reauthenticated: true })), refusal('too-many-requests'));
});

test('GAT-010 거절한 등록은 지금 키를 바꾸지 않는다', () => {
  const keys = createDeviceKeys();
  const mine = registration();
  const keyId = keys.register(mine);
  assert.throws(() => keys.register(registration()), refusal('reissue-required'));
  assert.equal(keys.register(mine), keyId);
});

test('GAT-010 곡선 밖의 점과 부스 재발급은 거절한다', () => {
  const keys = createDeviceKeys();
  const x = Buffer.alloc(32, 1).toString('base64url');
  assert.throws(() => keys.register(registration({ publicKey: { x, y: x } })), refusal('invalid-device-key'));
  assert.throws(() => keys.register(registration({ reason: 'BOOTH' })), refusal('booth-not-authorized'));
});
