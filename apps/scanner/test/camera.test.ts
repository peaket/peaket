// O-T54 SW-05 카메라 실패 가르기(계획 FIX-scanner-web-2026-12-23 §2 app/camera.ts). 정본: docs/design/d5 §8.3 상태 표(권한 대기, 카메라 고장).
// 오류 이름은 W3C Media Capture의 getUserMedia가 내는 DOMException 이름이다.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const MODULE = '../src/features/ticket-scan/model/camera.ts';
test('O-T54 SW-05 ① 권한 거부(NotAllowedError)만 denied이고 장치 오류와 모르는 값은 broken이다', async () => {
  const m = (await import(MODULE).catch(() => ({}))) as { cameraFailureOf?: (e: unknown) => 'denied' | 'broken' };
  assert.equal(typeof m.cameraFailureOf, 'function', `${MODULE}의 cameraFailureOf가 없다`);
  assert.equal(m.cameraFailureOf!(new DOMException('거부', 'NotAllowedError')), 'denied');
  for (const name of ['NotFoundError', 'NotReadableError', 'OverconstrainedError', 'AbortError']) {
    assert.equal(m.cameraFailureOf!(new DOMException('장치', name)), 'broken', name);
  }
  assert.equal(m.cameraFailureOf!(new TypeError('mediaDevices 없음')), 'broken');
  assert.equal(m.cameraFailureOf!(undefined), 'broken');
});
