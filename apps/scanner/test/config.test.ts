// 스캐너 실제 연결 스위치(SCR-033~036·052, offline-gate §6.1).
// 배포 이미지는 VITE_SCANNER_LIVE=1로 굽고, 퍼블리싱 미리보기는 ?live=0으로 켠다. ?live=1은 빌드 값과 무관하게 켠다.
// 실행(저장소 뿌리): pnpm --filter @peaket/scanner test test/config.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';

const CONFIG = '../src/shared/api/config.ts';
const config = (await import(CONFIG)) as { liveRequested(search: string): boolean };

test('S-UI5 ① 주소의 live 값이 빌드 값보다 우선한다(?live=1 켬, ?live=0 미리보기)', () => {
  assert.equal(config.liveRequested('?live=1'), true, '?live=1은 실제 연결이어야 한다');
  assert.equal(config.liveRequested('?live=0'), false, '?live=0은 퍼블리싱 미리보기여야 한다');
  assert.equal(config.liveRequested('?state=scan&live=0'), false, '다른 질의와 함께 와도 미리보기다');
  assert.equal(config.liveRequested('?live=1&state=scan'), true);
});

test('[ASVS v5.0.0-13.4.2] [ASVS v5.0.0-15.2.3] 배포 이미지(VITE_SCANNER_LIVE=1)에서는 ?live=0을 붙여도 고정 데이터 미리보기가 열리지 않는다', () => {
  for (const search of ['?live=0', '?state=scan&live=0', '', '%']) assert.equal(config.liveRequested(search, { DEV: false, VITE_SCANNER_LIVE: '1' }), true, search);
  // 개발 서버에서는 지금처럼 미리보기를 켤 수 있다
  assert.equal(config.liveRequested('?live=0', { DEV: true, VITE_SCANNER_LIVE: '1' }), false);
});

test('S-UI5 ② 값이 없거나 이상하면 빌드 값을 따르고 던지지 않는다', () => {
  // 시험 환경에는 VITE_SCANNER_LIVE가 없으므로 기본은 미리보기다(배포 이미지는 Dockerfile이 1로 굽는다)
  assert.equal(config.liveRequested(''), false);
  assert.equal(config.liveRequested('?state=scan'), false);
  assert.equal(config.liveRequested('%'), false, '깨진 질의 문자열에도 던지지 않는다');
});
