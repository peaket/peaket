import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browserSupportOf } from './support.ts';

const UA = {
  iosSafari164: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.4 Mobile/15E148 Safari/604.1',
  iosSafari163: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.3 Mobile/15E148 Safari/604.1',
  macSafari164: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.4 Safari/605.1.15',
  macSafari163: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.3 Safari/605.1.15',
  chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
  edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0',
  firefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:145.0) Gecko/20100101 Firefox/145.0',
  samsung: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36',
  iosChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/142.0.0.0 Mobile/15E148 Safari/604.1',
  kakao: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1 KAKAOTALK 10.5.0',
  opera: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 OPR/120.0.0.0',
  unknown: 'curl/8.7.1',
};

test('지원 브라우저 판정: 목표 계열과 Safari/iOS 16.4 이상만 통과하고 인앱·미지원 엔진은 사유를 돌려준다', () => {
  for (const key of ['iosSafari164', 'macSafari164', 'chrome', 'edge', 'firefox', 'samsung', 'iosChrome']) {
    assert.equal(browserSupportOf(UA[key]).ok, true, key);
  }
  assert.equal(browserSupportOf(UA.iosSafari163).ok, false);
  assert.equal(browserSupportOf(UA.macSafari163).ok, false);
  assert.equal(browserSupportOf(UA.iosSafari163).reason, 'unsupported-browser');
  assert.deepEqual(browserSupportOf(UA.kakao), { ok: false, reason: 'in-app', canOpenInApp: true });
  assert.equal(browserSupportOf(UA.opera).ok, false);
  assert.equal(browserSupportOf(UA.unknown).reason, 'unsupported-browser');
  assert.equal(browserSupportOf('').ok, false);
});
