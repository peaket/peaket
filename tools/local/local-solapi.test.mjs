// 로컬 Solapi 흉내 연결의 설정 시험. 바깥으로 보내지 않는다. 실행: node --test tools/local/local-solapi.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { FALLBACK_LAST_DIGITS, LOCAL_SOLAPI_PHONES, localSolapiEnv, outsideSendingRisk } from './local-solapi.mjs';

const settings = () => localSolapiEnv({ simulatorPort: 28_924, coreUrl: 'http://127.0.0.1:28081' });
const coreEnv = (change = {}) => ({ PEAKET_ENV: 'local', PEAKET_NOTIFY_MAIL_PROVIDER: 'file', ...settings().core, ...change });

test('FR-040 로컬 Solapi 연결: 이 PC의 흉내로만 보내고, 두 쪽이 같은 키를 쓰며, 켤 때마다 키가 바뀐다', () => {
  const { core, simulator } = settings();
  assert.equal(outsideSendingRisk(coreEnv()), undefined);
  assert.equal(new URL(core.PEAKET_SOLAPI_BASE_URL).hostname, '127.0.0.1');
  assert.deepEqual([simulator.SOLAPI_SIM_API_KEY, simulator.SOLAPI_SIM_API_SECRET, simulator.SOLAPI_SIM_WEBHOOK_KEY_HEX], [core.PEAKET_SOLAPI_API_KEY, core.PEAKET_SOLAPI_API_SECRET, core.PEAKET_NOTIFY_SMS_WEBHOOK_SECRET]);
  assert.match(simulator.SOLAPI_SIM_WEBHOOK_KEY_HEX, /^[0-9a-f]{40}$/);
  assert.notEqual(core.PEAKET_SOLAPI_API_SECRET, settings().core.PEAKET_SOLAPI_API_SECRET);
});

test('FR-040 로컬 Solapi 연결: 밖으로 나갈 수 있는 설정은 까닭을 말한다', () => {
  const risky = [
    { PEAKET_ENV: 'staging' },
    { PEAKET_NOTIFY_MAIL_PROVIDER: 'ses' },
    { PEAKET_NOTIFY_SMS_PROVIDER: undefined },
    { PEAKET_SOLAPI_BASE_URL: undefined },
    { PEAKET_SOLAPI_BASE_URL: 'https://api.solapi.com/messages/v4/send-many/detail' },
    { PEAKET_SOLAPI_BASE_URL: 'http://127.0.0.1.example.com/messages' },
    { PEAKET_NOTIFY_TEST_ALLOWLIST: '' },
    { PEAKET_NOTIFY_TEST_ALLOWLIST: '01000009500,01012345678' },
  ];
  for (const change of risky) assert.equal(typeof outsideSendingRisk(coreEnv(change)), 'string', JSON.stringify(change));
});

test('FR-040 로컬 Solapi 번호: 모두 배정하지 않는 국번이고 겹치지 않으며, 두 끝자리 갈래가 다 있다', () => {
  assert.ok(LOCAL_SOLAPI_PHONES.every((phone) => /^0100000\d{4}$/.test(phone)));
  assert.equal(new Set(LOCAL_SOLAPI_PHONES).size, LOCAL_SOLAPI_PHONES.length);
  const fallback = LOCAL_SOLAPI_PHONES.filter((phone) => FALLBACK_LAST_DIGITS.includes(phone.at(-1)));
  assert.ok(fallback.length > 0 && fallback.length < LOCAL_SOLAPI_PHONES.length);
});

test('FR-040 dev 스택은 --solapi-sim일 때만 문자·알림톡을 켠다', () => {
  const stack = readFileSync(new URL('./dev-stack.mjs', import.meta.url), 'utf8');
  assert.match(stack, /const solapi = solapiSim \? localSolapiEnv\(/);
  assert.match(stack, /if \(envs\.solapiSim\) start\('solapi-sim'/);
  assert.match(stack, /const solapiSim = argv\.includes\('--solapi-sim'\)/);
});
