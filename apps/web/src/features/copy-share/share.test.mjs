// 공유하기 창의 규칙(d5 §5.2 ⑫, 소유자 결정 2026-12-14)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canSendSms, shareLink, shareUrlOf, smsHref } from './share.ts';

const data = { title: '공연', url: 'https://www.peaket.example/events/1' };
const env = (o = {}) => {
  const copied = [];
  return { copied, copy: async (t) => (copied.push(t), true), ...o };
};

test('SHARE ① 주소의 쿼리와 해시는 공유하지 않는다', () => {
  assert.equal(shareUrlOf('https://a.example/events/1?review=new#sec-venue'), 'https://a.example/events/1');
});

test('SHARE ② 문자는 휴대폰에서만 쓴다', () => {
  assert.equal(canSendSms('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)'), true);
  assert.equal(canSendSms('Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 Mobile Safari/537.36'), true);
  assert.equal(canSendSms('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/150'), false);
  assert.equal(canSendSms('Mozilla/5.0 (Linux; Android 16; SM-X910) AppleWebKit/537.36 Safari/537.36'), false);
});

test('SHARE ③ 문자 본문의 &와 줄바꿈은 주소를 깨지 않는다', () => {
  assert.equal(decodeURIComponent(smsHref('A&B', 'https://x.example/1').split('body=')[1]), 'A&B\nhttps://x.example/1');
});

test('SHARE ④ 기기 공유 창이 있으면 그것을 열고 복사하지 않는다', async () => {
  const e = env({ share: async () => undefined, canShare: () => true });
  assert.equal(await shareLink(e, data), 'shared');
  assert.deepEqual(e.copied, []);
});

test('SHARE ⑤ 지원하지 않는 브라우저는 주소를 복사한다', async () => {
  for (const o of [{}, { share: async () => undefined, canShare: () => false }]) {
    const e = env(o);
    assert.equal(await shareLink(e, data), 'copied');
    assert.deepEqual(e.copied, [data.url]);
  }
});

test('SHARE ⑥ 사람이 공유 창을 닫으면 조용히 끝나고, 열지 못한 오류면 복사로 넘어간다', async () => {
  const reject = (name) => async () => {
    throw Object.assign(new Error('x'), { name });
  };
  const closed = env({ share: reject('AbortError') });
  assert.equal(await shareLink(closed, data), 'cancelled');
  assert.deepEqual(closed.copied, []);
  const blocked = env({ share: reject('NotAllowedError') });
  assert.equal(await shareLink(blocked, data), 'copied');
  assert.deepEqual(blocked.copied, [data.url]);
});
