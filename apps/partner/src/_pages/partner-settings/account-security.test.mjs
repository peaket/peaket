// 내 계정의 다른 보안 줄(인증 앱·복구 코드·로그인 기기)이 비밀번호·패스키를 이은 뒤에도 그대로인지 본다(SCR-020 ⑦, F-07-13, I-T53 ③).
// 계획 FEAT-partner-account-security-2026-12-23 AS-18. 화면을 실제로 열어 누른다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isOff, ok, status, textOf } from '../../shared/lib/render.test.harness.mjs';
import { consoleServer, openConsole } from '../../shared/lib/render.test.console.mjs';
import { alertsShown, button, dialog, dialogs, fill, forgets, leavesNoTrace, press, REFRESH, says } from '../../shared/lib/render.test.auth.mjs';

const REAUTH = 'POST /v1/partner/auth/reauthentications';
const PASSWORD = '재인증-비밀번호 lantern';
const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const CODES = Array.from({ length: 10 }, (_, i) => `ABCD-EFGH-JKMN-PQR${i}`);

async function openAccount(t, routes = {}) {
  const state = { codes: 9, devices: [{ sessionId: 'here', deviceName: 'Chrome · Windows', lastActiveAt: '2026-12-22T02:00:00.000Z', current: true, otherSessions: 0 }, { sessionId: 'ipad', deviceName: 'Safari · iPad', lastActiveAt: '2026-12-22T01:00:00.000Z', current: false, otherSessions: 0 }] };
  const renew = () => ((state.codes = 10), ok({ recoveryCodes: CODES })());
  const s = await openConsole(t, {
    server: consoleServer({
      'GET /v1/partner/auth/security-settings': () => ok({ totpRegistered: true, recoveryCodesRemaining: state.codes, passkeyCount: 0, sessionLimit: 2 })(),
      'GET /v1/partner/auth/sessions': () => ok({ items: state.devices })(),
      'GET /v1/partner/auth/passkeys': ok({ items: [] }),
      [REAUTH]: ok({ next: 'DONE', reauthToken: 'reauth-token-1', factors: ['password', 'totp'], expiresInSeconds: 300 }),
      'POST /v1/partner/auth/recovery-codes': renew,
      'POST /v1/partner/auth/totp-enrollments': ok({ otpauthUri: `otpauth://totp/PEAKET:x?secret=${SECRET}&issuer=PEAKET` }),
      'POST /v1/partner/auth/totp-confirmations': renew,
      'DELETE /v1/partner/auth/sessions/ipad': () => (state.devices.pop(), status(204)()),
      ...routes,
    }),
  });
  await says(s, '남은 코드 9개');
  return s;
}
async function reauthenticate(s) {
  await fill(s, '비밀번호', PASSWORD, dialog(s));
  await fill(s, '인증 앱의 6자리 코드', '481516', dialog(s));
  await press(s, '다시 인증', dialog(s));
}
async function keepsCodes(s) {
  await says(s, CODES[9]);
  assert.ok(isOff(button(s, '닫기', dialog(s))), '저장했다고 하기 전에 닫을 수 있다');
  await s.change(s.shown((n) => n.tag === 'input' && n.getAttribute('type') === 'checkbox')[0], true);
  await press(s, '닫기', dialog(s));
  assert.equal(dialogs(s).length, 0);
  await says(s, '남은 코드 10개');
  forgets(s, [PASSWORD, CODES[0], 'reauth-token-1']);
  leavesNoTrace(s, [PASSWORD, CODES[0], 'reauth-token-1', SECRET]);
}

test('AS-18 ① I-T53 ③ 복구 코드 다시 만들기: 재인증 뒤 한 번 보이고, 저장했다고 해야 닫히며, 남은 코드를 다시 읽는다 [ASVS v5.0.0-6.4.4]', async (t) => {
  const s = await openAccount(t);
  await press(s, /다시 만들기/);
  await reauthenticate(s);
  await keepsCodes(s);
  assert.equal(s.server.calls.find((c) => c.path.endsWith('/recovery-codes')).headers['x-reauth-token'], 'reauth-token-1');
});

/** 왼쪽 위 7×7 찾기 무늬. 실제 QR이면 늘 이 모양이다 */
const FINDER = ['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111'];
const qrIn = (s) => s.shown((n) => n.getAttribute('role') === 'img' && n.getAttribute('aria-label') === '인증 앱 등록 QR' && dialog(s).contains(n));

test('AS-18 ② I-T53 ③ 인증 앱 다시 등록: 재인증 → QR → 코드 확인 → 새 복구 코드. 설정 키는 펼칠 때만 보이고 등록 주소 원문은 보이지 않는다', async (t) => {
  const s = await openAccount(t);
  await press(s, '인증 앱 다시 등록');
  await reauthenticate(s);
  await s.until(() => qrIn(s).length === 1, 'QR');
  const cells = s.all((n) => n.tag === 'i' && qrIn(s)[0].contains(n)).map((n) => (n.getAttribute('class') === 'on' ? '1' : '0'));
  const size = Math.sqrt(cells.length);
  assert.deepEqual(FINDER.map((_, r) => cells.slice(r * size, r * size + 7).join('')), FINDER, '실제 QR 무늬가 아니다');
  const shownKey = () => textOf(dialog(s)).replace(/\s/g, '').includes(SECRET);
  assert.equal(shownKey(), false, '설정 키가 처음부터 보인다');
  await press(s, 'QR을 찍을 수 없나요?', dialog(s));
  assert.equal(shownKey(), true);
  assert.ok(!textOf(dialog(s)).includes('otpauth:'), '등록 주소를 글로 보인다');
  await fill(s, '새로 등록한 인증 앱의 6자리 코드', '123456', dialog(s));
  await press(s, '인증 앱 등록을 마칩니다', dialog(s));
  await keepsCodes(s);
});

test('AS-18 ⑤ 새 복구 코드는 한 번에 모두 복사한다', async (t) => {
  const s = await openAccount(t);
  const copied = [];
  Object.defineProperty(globalThis.navigator, 'clipboard', { value: { writeText: async (text) => void copied.push(text) }, configurable: true });
  t.after(() => delete globalThis.navigator.clipboard);
  await press(s, /다시 만들기/);
  await reauthenticate(s);
  await says(s, CODES[9]);
  await press(s, '복구 코드 모두 복사', dialog(s));
  await says(s, '복사했습니다');
  assert.deepEqual(copied, [CODES.join('\n')]);
});

test('AS-18 ③ I-T53 ③ 다른 기기 로그아웃: 재인증 토큰을 머리로 보내고 목록에서 사라진다 [ASVS v5.0.0-7.5.2]', async (t) => {
  const s = await openAccount(t);
  await press(s, /로그아웃$/, s.shown((n) => n.tag === 'section' && textOf(n).includes('Safari · iPad'))[0]);
  await reauthenticate(s);
  await s.until(() => !s.shownText().includes('Safari · iPad'), '목록에서 사라짐');
  assert.deepEqual(s.server.writes(), [REAUTH, 'DELETE /v1/partner/auth/sessions/ipad']);
  assert.equal(s.server.calls.find((c) => c.method === 'DELETE').headers['x-reauth-token'], 'reauth-token-1');
});

test('AS-18 ④ 재인증의 401은 지금처럼 토큰을 갱신하지 않는다', async (t) => {
  const s = await openAccount(t, { [REAUTH]: status(401, 'unauthorized'), [REFRESH]: status(204) });
  await press(s, /다시 만들기/);
  await reauthenticate(s);
  await s.until(() => alertsShown(s) !== '', '실패 글');
  assert.deepEqual(s.server.writes(), [REAUTH]);
  assert.deepEqual(s.moves, []);
});
