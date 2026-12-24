// 알림 채널 선택·마이페이지 알림 설정 저장 시험(ADR-0489).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALERT_PREFERENCE_KEY, DEFAULT_ALERT_CHANNELS, alertChannelsFromApi, alertChannelsToApi, readAlertChannelPreference, writeAlertChannelPreference } from './model.ts';

const memory = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), m };
};

test('ADR-0489 알림 수신 방법은 저장한 값을 읽고, 없거나 틀리면 기본값이다', () => {
  const s = memory();
  assert.deepEqual(readAlertChannelPreference(s), DEFAULT_ALERT_CHANNELS);
  writeAlertChannelPreference({ browser: false, account: true, phone: true }, s);
  assert.deepEqual(readAlertChannelPreference(s, true), { browser: false, account: true, phone: true });
  // 문자를 보내지 않는 동안에는 전에 고른 휴대폰 알림을 쓰지 않는다(ADR-0557)
  assert.deepEqual(readAlertChannelPreference(s), { browser: false, account: true, phone: false });
  writeAlertChannelPreference({ browser: false, account: false, phone: true }, s);
  assert.deepEqual(readAlertChannelPreference(s), DEFAULT_ALERT_CHANNELS);
  assert.equal(s.m.has(ALERT_PREFERENCE_KEY), true);
  s.setItem(ALERT_PREFERENCE_KEY, '{broken');
  assert.deepEqual(readAlertChannelPreference(s), DEFAULT_ALERT_CHANNELS);
  s.setItem(ALERT_PREFERENCE_KEY, JSON.stringify({ browser: true, account: 'yes', phone: false }));
  assert.deepEqual(readAlertChannelPreference(s), DEFAULT_ALERT_CHANNELS);
});

test('계약 채널 이름과 화면 선택을 서로 바꾼다', () => {
  assert.deepEqual(alertChannelsToApi({ browser: true, account: false, phone: true }), ['WEB_PUSH', 'PHONE']);
  assert.deepEqual(alertChannelsFromApi(['INBOX']), { browser: false, account: true, phone: false });
  assert.deepEqual(alertChannelsFromApi(undefined), DEFAULT_ALERT_CHANNELS);
});
